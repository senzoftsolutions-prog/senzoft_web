import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { completeInterview, getInterviewSession, startInterview, submitInterviewResponse, type InterviewSession } from "../../services/api/candidate";

export default function CandidateAssessmentPage() {
  const { id = "" } = useParams();
  const [session, setSession] = useState<InterviewSession>();
  const [answer, setAnswer] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let active = true;
    getInterviewSession(id).then((result) => {
      if (!active) return;
      if (result.interview_type === "ONLINE_ASSESSMENT") setSession(result);
      else setError("This link does not open an online assessment.");
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Unable to load the assessment.");
    });
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [id]);

  const current = session?.questions.find((question) => !question.answered);
  const total = Number(session?.configuration.question_count ?? 30);
  const opens = session?.scheduled_at ? new Date(session.scheduled_at) : null;
  const closes = session?.expires_at ? new Date(session.expires_at) : null;
  const tooEarly = opens !== null && opens.getTime() > now;
  const closed = closes !== null && closes.getTime() <= now;
  const canStart = session && ["CREATED", "SCHEDULED", "READY"].includes(session.status);
  const inProgress = session?.status === "IN_PROGRESS";

  async function save(action: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="candidate-card">
      <Link to="/candidate/events">Back to events</Link>
      <h1>Online assessment</h1>
      {error && <p role="alert">{error}</p>}
      {!session && !error && <p role="status">Loading assessment…</p>}
      {session && <>
        <p>{session.job_title} · {String(session.configuration.level)} · {total} questions</p>
        {session.instructions && <p>{session.instructions}</p>}
        {session.status === "COMPLETED" ? (
          <p role="status">Assessment submitted. The recruitment team will review your answers.</p>
        ) : closed ? (
          <p>The assessment window has closed.</p>
        ) : tooEarly ? (
          <p>Opens {opens?.toLocaleString()}. Return to this link at the scheduled time.</p>
        ) : canStart ? (
          <>
            <p>Answer each question in writing. Your progress is saved after each answer.</p>
            {closes && <p>Submit by {closes.toLocaleString()}.</p>}
            <button type="button" className="candidate-btn primary" disabled={saving} onClick={() => void save(async () => setSession(await startInterview(id)))}>Start assessment</button>
          </>
        ) : inProgress && current ? (
          <form className="candidate-form" onSubmit={(event) => {
            event.preventDefault();
            if (!answer.trim()) return;
            void save(async () => {
              await submitInterviewResponse(id, current.id, answer.trim());
              setSession({ ...session, questions: session.questions.map((question) => question.id === current.id ? { ...question, answered: true } : question) });
              setAnswer("");
            });
          }}>
            <p>Question {current.sequence} of {total}</p>
            <h2>{current.question}</h2>
            <label>Your answer<textarea required rows={7} maxLength={12000} value={answer} onChange={(event) => setAnswer(event.target.value)} /></label>
            <button className="candidate-btn primary" type="submit" disabled={saving || !answer.trim()}>{saving ? "Saving…" : "Save answer"}</button>
          </form>
        ) : inProgress ? (
          <>
            <p>All {total} answers are saved. Submit your assessment for review.</p>
            <button type="button" className="candidate-btn primary" disabled={saving} onClick={() => void save(async () => setSession(await completeInterview(id)))}>Submit assessment</button>
          </>
        ) : (
          <p>This assessment is {session.status.toLowerCase().replaceAll("_", " ")}.</p>
        )}
      </>}
    </section>
  );
}
