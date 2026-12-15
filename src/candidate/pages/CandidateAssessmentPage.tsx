import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Clock3, FileText, Save } from "lucide-react";
import "./assessment.css";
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
  const total = Number(session?.configuration.question_count || session?.questions.length || 30);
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

  const saved = session?.questions.filter(question => question.answered).length ?? 0;
  const active = inProgress && !closed && !tooEarly;
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (moveFocus.current && heading.current) {
      heading.current.focus({ preventScroll: true });
      heading.current.scrollIntoView({ block: "nearest" });
      moveFocus.current = false;
    }
  }, [current?.id, session?.status]);

  return (
    <section className="assessment">
      <Link className="assessment-back" to="/candidate/events"><ArrowLeft size={16}/>Back to events</Link>
      <div className="assessment-heading">
        <div>
          <h1>Online assessment</h1>
          {session && <p>{[session.job_title, session.configuration.level, `${total} questions`].filter(Boolean).join("  ·  ")}</p>}
        </div>
        {active && <span className="assessment-status">In progress</span>}
      </div>
      {error && !session && <p className="candidate-form-error" role="alert">{error}</p>}
      {!session && !error && <p role="status">Loading assessment…</p>}
      {session && <div className={active ? "assessment-layout" : ""}>
        {active && <aside className="assessment-panel assessment-progress" aria-label="Assessment progress">
          <div className="assessment-row"><h2>Progress</h2><strong>{Math.round(saved / total * 100)}%</strong></div>
          <progress value={saved} max={total} aria-label="Answers saved" />
          <p aria-live="polite">{saved} of {total} answers saved</p>
          <div className="assessment-map" aria-hidden="true">
            {session.questions.map(question => <span key={question.id} className={question.answered ? "saved" : current?.id === question.id ? "current" : ""}>{question.sequence}</span>)}
          </div>
          <div className="assessment-key"><span>Saved</span><span>Current</span><span>Remaining</span></div>
          {closes && <div className="assessment-deadline"><Clock3 size={17}/><div>Submit by<br/><strong>{closes.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"})}</strong></div></div>}
        </aside>}
        <article className="assessment-panel assessment-content">
          {session.instructions && <p className="assessment-instructions">{session.instructions}</p>}
          {active && current ? (
            <form onSubmit={event => {
              event.preventDefault();
              if (!answer.trim()) return;
              void save(async () => {
                await submitInterviewResponse(id, current.id, answer.trim());
                moveFocus.current = true;
                setSession({ ...session, questions: session.questions.map(question => question.id === current.id ? { ...question, answered: true } : question) });
                setAnswer("");
              });
            }}>
              <div className="assessment-index"><FileText size={16}/>Question {current.sequence} of {total}</div>
              <h2 ref={heading} tabIndex={-1}>{current.question}</h2>
              <div className="assessment-row">
                <label htmlFor="assessment-answer">Your answer</label>
                <span id="assessment-count">{answer.length.toLocaleString()} / {Number(12000).toLocaleString()}</span>
              </div>
              <textarea id="assessment-answer" aria-describedby="assessment-count" required rows={8} maxLength={12000} readOnly={saving}
                placeholder="Type your answer here…" value={answer} onChange={event => setAnswer(event.target.value)} />
              {error && <p className="candidate-form-error" role="alert">{error}</p>}
              <div className="assessment-actions">
                <span><Save size={16}/>Save each answer to continue.</span>
                <button className="assessment-button" type="submit" disabled={saving || !answer.trim()}>
                  {saving ? "Saving…" : saved + 1 === total ? "Save answer" : "Save and continue"}<ArrowRight size={17}/>
                </button>
              </div>
            </form>
          ) : <div className="assessment-state">
            {error && <p className="candidate-form-error" role="alert">{error}</p>}
            {session.status === "COMPLETED" ? (
              <><CheckCircle2 color="#087657" size={36}/><h2 ref={heading} tabIndex={-1}>Assessment submitted</h2><p role="status">The recruitment team will review your answers.</p></>
            ) : closed ? <h2>The assessment window has closed.</h2>
            : tooEarly ? <><h2>Opens {opens?.toLocaleString()}</h2><p>Return to this link at the scheduled time.</p></>
            : canStart ? <>
              <h2>Before you begin</h2>
              <p>Answer each question in writing. Save each answer before moving to the next question.</p>
              {closes && <p>Submit by {closes.toLocaleString()}.</p>}
              <button type="button" className="assessment-button" disabled={saving} onClick={() => void save(async () => {
                const started = await startInterview(id);
                moveFocus.current = true;
                setSession(started);
              })}>{saving ? "Starting…" : "Start assessment"}<ArrowRight size={17}/></button>
            </> : inProgress ? <>
              <h2 ref={heading} tabIndex={-1}>All {total} answers are saved</h2>
              <p>Submit your assessment for review.</p>
              <button type="button" className="assessment-button" disabled={saving} onClick={() => void save(async () => {
                const completed = await completeInterview(id);
                moveFocus.current = true;
                setSession(completed);
              })}>{saving ? "Submitting…" : "Submit assessment"}</button>
            </> : <p>This assessment is {session.status.toLowerCase().replaceAll("_", " ")}.</p>}
          </div>}
        </article>
      </div>}
    </section>
  );
}
