import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiRequest } from "../../services/api/client";
import { useCandidateAuth } from "../CandidateAuth";
import { AuthShell } from "./CandidateAuthPages";

const categories = {
  APPLICATION: "Job application",
  ACCOUNT: "Sign-in or registration",
  PORTAL: "Candidate portal",
  OTHER: "Other",
};

export default function CandidateHelpPage() {
  const { user } = useCandidateAuth();
  const [params] = useSearchParams();
  const [requestId, setRequestId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const category = params.get("category") ?? "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    const fields = new FormData(event.currentTarget);
    try {
      const result = await apiRequest<{ id: string }>("careers/support/", {
        method: "POST",
        body: JSON.stringify(Object.fromEntries(fields)),
      }, null, false);
      setRequestId(result.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to send your request. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const form = requestId ? (
    <div className="candidate-form-message" role="status">
      <strong>Support request #{requestId} received</strong>
      <p>The recruitment team can use the email you provided to follow up.</p>
      <button type="button" className="candidate-btn secondary" onClick={() => setRequestId(null)}>Send another request</button>
    </div>
  ) : (
    <form className="candidate-form candidate-auth-form candidate-help-form" onSubmit={submit} aria-busy={saving}>
      <label>Email for replies<input name="email" type="email" autoComplete="email" defaultValue={user?.email} maxLength={254} required /></label>
      <label>Topic
        <select name="category" defaultValue={Object.hasOwn(categories, category) ? category : ""} required>
          <option value="" disabled>Select a topic</option>
          {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>Subject<input name="subject" maxLength={160} required /></label>
      <label>Job or application reference (optional)<input name="reference" maxLength={100} defaultValue={params.get("reference")?.slice(0, 100)} /></label>
      <label>What do you need help with?<textarea name="message" rows={5} maxLength={5000} required /><small>Leave out passwords, verification codes, and identity numbers.</small></label>
      {error && <p className="candidate-form-error" role="alert">{error}</p>}
      <button className="candidate-btn primary" disabled={saving}>{saving ? "Sending…" : "Send support request"}</button>
    </form>
  );

  const copy = "Tell us what happened while applying for a job or using the candidate portal.";
  if (!user) {
    return <AuthShell title="Candidate help" copy={copy} showHelp={false}>{form}<div className="candidate-auth-links"><Link to="/candidate/login">Back to sign in</Link><Link to="/careers/openings">Browse jobs</Link></div></AuthShell>;
  }
  return <section><header className="candidate-page-header"><h1>Candidate help</h1><p>{copy}</p></header><div className="candidate-card">{form}</div></section>;
}
