import { FormEvent, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, MailCheck } from "lucide-react";
import { resendLoginCode, type AuthChallenge } from "../../services/api/auth";
import { useCandidateAuth } from "../CandidateAuth";

export function CandidateLoginPage() {
  const { user, login, verify } = useCandidateAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState<AuthChallenge | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [resending, setResending] = useState(false);
  const destination = () => (location.state as { returnTo?: string } | null)?.returnTo ||
    sessionStorage.getItem("candidate-return-to") || "/candidate/dashboard";

  if (user) return <Navigate to={destination()} replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      setChallenge(await login(email.trim()));
      void import("./CandidatePortalPages").catch(() => {});
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to send verification code.");
    } finally {
      setSaving(false);
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!challenge || saving || resending || code.length !== 6) return;
    setSaving(true);
    setError("");
    try {
      await verify(challenge.challenge_id, code);
      const target = destination();
      sessionStorage.removeItem("candidate-return-to");
      navigate(target, { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to verify code.");
    } finally {
      setSaving(false);
    }
  }

  async function resend() {
    if (!challenge || saving || resending) return;
    setResending(true);
    setError("");
    try {
      setChallenge(await resendLoginCode(challenge.challenge_id));
      setCode("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to resend code.");
    } finally {
      setResending(false);
    }
  }

  if (challenge) return (
    <AuthShell title="Check your email" copy={`Enter the six-digit code sent to ${challenge.email}.`}>
      <VerificationForm code={code} setCode={setCode} error={error} saving={saving} resending={resending}
        onSubmit={confirm} onResend={resend} onBack={() => { setChallenge(null); setCode(""); setError(""); }} />
    </AuthShell>
  );

  return (
    <AuthShell title="Welcome back" copy="Enter your registered email and we will send a secure one-time code.">
      <form onSubmit={submit} className="candidate-auth-form" aria-busy={saving}>
        {error && <p className="candidate-form-error" role="alert">{error}</p>}
        <label>Email<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <button className="candidate-btn primary" disabled={saving || !email.trim()}>
          {saving ? "Sending code..." : <>Email verification code <ArrowRight /></>}
        </button>
        <div className="candidate-auth-links"><span>New candidate? <Link to="/candidate/register" state={location.state}>Create an account</Link></span></div>
      </form>
    </AuthShell>
  );
}
export function VerificationForm({ code, setCode, error, saving, resending, onSubmit, onResend, onBack }: {
  code: string;
  setCode: (value: string) => void;
  error: string;
  saving: boolean;
  resending: boolean;
  onSubmit: (event: FormEvent) => void;
  onResend: () => void;
  onBack?: () => void;
}) {
  const busy = saving || resending;
  return (
    <form onSubmit={onSubmit} className="candidate-auth-form candidate-verification-form" aria-busy={busy}>
      <MailCheck className="verification-icon" aria-hidden="true" />
      {error && <p className="candidate-form-error" role="alert">{error}</p>}
      <label>Verification code
        <input autoFocus className="verification-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" />
      </label>
      <button className="candidate-btn primary" disabled={busy || code.length !== 6}>{saving ? "Verifying..." : "Verify and continue"}</button>
      <button className="candidate-btn secondary" type="button" disabled={busy} onClick={onResend}>{resending ? "Sending a new code..." : "Send a new code"}</button>
      {onBack && <button className="candidate-auth-back" type="button" disabled={busy} onClick={onBack}><ArrowLeft />Use another account</button>}
    </form>
  );
}

export function CandidateForgotPasswordPage() { return <AuthShell title="Reset your password" copy="Automated password-reset delivery is not enabled yet."><div className="candidate-auth-form"><p>Contact the SENZOFT recruitment team using the email address associated with your account. No reset email has been sent from this screen.</p><Link className="candidate-btn secondary" to="/candidate/login">Back to sign in</Link></div></AuthShell>; }
export function AuthShell({ title, copy, children, showHelp = true }: { title: string; copy: string; children: React.ReactNode; showHelp?: boolean }) { return <main className="candidate-auth-page"><section className="candidate-auth-brand"><Link to="/">SENZOFT</Link><div><p>Candidate portal</p><h1>Your next opportunity, clearly tracked.</h1><span>Explore roles, submit applications, and follow every confirmed hiring update.</span></div></section><section className="candidate-auth-panel"><div className="candidate-auth-card"><p className="candidate-kicker">Careers at SENZOFT</p><h2>{title}</h2><p>{copy}</p>{children}{showHelp && <div className="candidate-auth-links"><Link to="/candidate/help?category=ACCOUNT">Help</Link></div>}</div></section></main>; }