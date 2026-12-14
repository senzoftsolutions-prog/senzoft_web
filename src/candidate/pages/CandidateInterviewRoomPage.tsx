import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { Link, useParams } from "react-router-dom";
import {
  Bot,
  Camera,
  CameraOff,
  CalendarDays,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Volume2,
} from "lucide-react";
import {
  completeInterview,
  getInterviewSession,
  startInterview,
  submitInterviewResponse,
  type InterviewQuestion,
  type InterviewSession,
} from "../../services/api/candidate";
import { CandidateStatus } from "../CandidateUI";

export default function CandidateInterviewRoomPage() {
  const { id = "" } = useParams();
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timeoutCompletionStarted = useRef(false);
  const [session, setSession] = useState<InterviewSession | null>(null);
  const [cameraPermission, setCameraPermission] = useState<
    "idle" | "checking" | "ready" | "denied" | "unavailable"
  >("idle");
  const [transcript, setTranscript] = useState("");
  const [remainingSeconds, setRemainingSeconds] = useState(600);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const load = async () => {
    try {
      const nextSession = await getInterviewSession(id);
      setSession(nextSession);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to load interview.",
      );
    }
  };
  useEffect(() => {
    void load();
    return () => {
      window.speechSynthesis?.cancel();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, [id]);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = cameraStream;
  }, [cameraStream]);
  const checkCamera = async () => {
    setCameraPermission("checking");
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "user" },
      });
      stream.getVideoTracks().forEach((track) => {
        track.addEventListener("ended", () => {
          setCameraPermission("unavailable");
          setError("The camera was turned off. Re-enable it to continue the pre-screen.");
        }, { once: true });
      });
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = stream;
      setCameraStream(stream);
      setCameraPermission("ready");
    } catch (reason) {
      const denied =
        reason instanceof DOMException && reason.name === "NotAllowedError";
      setCameraStream(null);
      setCameraPermission(denied ? "denied" : "unavailable");
      setError(
        denied
          ? "Camera permission was denied. Enable camera access in browser settings and retry."
          : "A camera is unavailable on this device.",
      );
    }
  };
  const begin = async () => {
    if (cameraPermission !== "ready" || !consent) return;
    setSaving(true);
    setError("");
    try {
      const activeSession = await startInterview(id);
      setSession(activeSession);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to start interview.",
      );
    } finally {
      setSaving(false);
    }
  };
  const current: InterviewQuestion | undefined = session?.questions.find(
    (question) => !question.answered,
  );
  const currentChoices = Array.isArray(current?.metadata?.options)
    ? current.metadata.options as Array<{ value: string; label: string }>
    : [];
  const spokenQuestion = currentChoices.length
    ? `${current?.question} Your options are ${currentChoices.map((option) => option.label).join(" or ")}.`
    : current?.question || "";
  const speak = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) {
      setError(
        "Speech playback is unavailable in this browser. The question remains visible on screen.",
      );
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-IN";
    utterance.rate = 0.94;
    utterance.pitch = 1;
    const voices = window.speechSynthesis.getVoices();
    utterance.voice =
      voices.find((voice) => voice.lang.toLowerCase() === "en-in") ||
      voices.find((voice) => voice.lang.toLowerCase().startsWith("en")) ||
      null;
    utterance.onstart = () => setAgentSpeaking(true);
    utterance.onend = () => setAgentSpeaking(false);
    utterance.onerror = () => setAgentSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }, []);
  useEffect(() => {
    if (session?.status !== "IN_PROGRESS" || !current) return;
    const introduction =
      current.sequence === 1
        ? `Hello ${session.candidate_name}. Welcome to your first-round interview for the ${session.job_title} role at Senzoft Software Solutions. `
        : "Here is your next question. ";
    const timer = window.setTimeout(
      () => speak(`${introduction}${spokenQuestion}`),
      350,
    );
    return () => window.clearTimeout(timer);
  }, [
    current,
    session?.candidate_name,
    session?.job_title,
    session?.status,
    spokenQuestion,
    speak,
  ]);
  const submit = async () => {
    if (!current || !transcript.trim() || saving) return;
    window.speechSynthesis?.cancel();
    setAgentSpeaking(false);
    setSaving(true);
    setError("");
    try {
      await submitInterviewResponse(id, current.id, transcript.trim());
      setTranscript("");
      await load();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to submit answer.",
      );
    } finally {
      setSaving(false);
    }
  };
  const complete = useCallback(async () => {
    setSaving(true);
    setError("");
    try {
      setSession(await completeInterview(id));
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setCameraStream(null);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Unable to complete interview.",
      );
    } finally {
      setSaving(false);
    }
  }, [id]);
  useEffect(() => {
    if (session?.status !== "IN_PROGRESS" || !session.started_at) return;
    const startedAt = new Date(session.started_at).getTime();
    const updateTime = () => {
      const seconds = Math.max(
        0,
        Math.ceil((startedAt + 10 * 60 * 1000 - Date.now()) / 1000),
      );
      setRemainingSeconds(seconds);
      if (seconds === 0 && !saving && !timeoutCompletionStarted.current) {
        timeoutCompletionStarted.current = true;
        void complete();
      }
    };
    updateTime();
    const interval = window.setInterval(updateTime, 1000);
    return () => window.clearInterval(interval);
  }, [complete, saving, session?.started_at, session?.status]);
  const warnAboutPaste = () => {
    const message =
      "Control V and pasting are not allowed. Please type your own answer for this pre-screen assessment.";
    setError(message);
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const notice = new SpeechSynthesisUtterance(message);
      notice.lang = "en-IN";
      notice.rate = 0.96;
      window.speechSynthesis.speak(notice);
    }
  };
  const blockPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    warnAboutPaste();
  };
  const blockPasteShortcut = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
      event.preventDefault();
      warnAboutPaste();
    }
  };
  const addDeadlineToCalendar = () => {
    if (!session?.expires_at) return;
    const deadline = new Date(session.expires_at);
    const start = new Date(deadline.getTime() - 2 * 24 * 60 * 60 * 1000);
    const formatGoogleDate = (date: Date) =>
      date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const query = new URLSearchParams({
      action: "TEMPLATE",
      text: `Complete your basic AI pre-screen for ${session.job_title}`,
      dates: `${formatGoogleDate(start)}/${formatGoogleDate(deadline)}`,
      details:
        "Complete this short first-round pre-screen by the deadline. A recruiter reviews your responses before any next round. Set a calendar reminder that works for you.",
    });
    window.open(
      `https://calendar.google.com/calendar/render?${query.toString()}`,
      "_blank",
      "noopener,noreferrer",
    );
  };
  if (!session && !error)
    return <div className="candidate-state">Loading interview…</div>;
  if (!session)
    return (
      <div className="candidate-state error">
        <p>{error}</p>
        <button onClick={() => void load()}>Retry</button>
      </div>
    );
  if (session.status === "COMPLETED")
    return (
      <section className="interview-complete">
        <CheckCircle2 />
        <h1>Interview completed</h1>
        <p>
          Your structured responses are available to the recruitment team for
          human review. AI output is not an automatic hiring decision.
        </p>
        <Link className="candidate-btn primary" to="/candidate/interviews">
          Back to interviews
        </Link>
      </section>
    );
  const answered = session.responses.length,
    total =
      session.questions.length ||
      Number(session.configuration.maximum_questions || 0);
  return (
    <section className="interview-room">
      <header className="interview-header">
        <div>
          <p className="candidate-kicker">Basic first-round pre-screen</p>
          <h1>{session.job_title}</h1>
          <p>{session.id}</p>
        </div>
        <div>
          <CandidateStatus value={session.status} />
          <strong>{answered} / {total} answered</strong>
          {session.status === "IN_PROGRESS" && (
            <strong className={remainingSeconds <= 60 ? "interview-time-remaining urgent" : "interview-time-remaining"}>
              Time left {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, "0")}
            </strong>
          )}
        </div>
      </header>
      <div className="interview-progress">
        <span
          style={{
            width: `${total ? Math.min(100, (answered / total) * 100) : 0}%`,
          }}
        />
      </div>
      {error && (
        <div className="candidate-form-error" role="alert">
          {error}
        </div>
      )}
      {session.expires_at && session.status !== "COMPLETED" && (
        <div className="candidate-interview-deadline">
          <p><strong>Complete by</strong> {new Date(session.expires_at).toLocaleString()}</p>
          <p>This short AI pre-screen is an initial step. A recruiter reviews your responses before any next round.</p>
          <button className="candidate-btn secondary" type="button" onClick={addDeadlineToCalendar}>
            <CalendarDays /> Add deadline to Google Calendar
          </button>
        </div>
      )}
      <div className="interview-grid">
        <aside className="interview-camera">
          <video ref={videoRef} autoPlay muted playsInline aria-label="Live camera preview" />
          <div className="camera-status">
            {cameraPermission === "ready" ? <Camera /> : <CameraOff />}
            <span>Camera: {cameraPermission === "ready" ? "on" : cameraPermission}</span>
          </div>
          {cameraPermission !== "ready" && (
            <div className="camera-overlay">
              <ShieldAlert />
              <p>
                Camera access keeps a live preview on your device during the 10-minute pre-screen. Video is not recorded or sent to Senzoft.
              </p>
              <button
                className="candidate-btn secondary"
                onClick={() => void checkCamera()}
                disabled={cameraPermission === "checking"}
              >
                <RefreshCw />{" "}
                {cameraPermission === "checking" ? "Checking camera…" : "Enable camera"}
              </button>
            </div>
          )}
        </aside>
        <main className="interview-question">
          {session.status !== "IN_PROGRESS" ? (
            <>
              <p className="candidate-kicker">Before you begin</p>
              <h2>System check and interview guidance</h2>
              <ul>
                <li>
                  This is a short, basic first-round pre-screen based on the role and your submitted profile.
                </li>
                <li>
                  This pre-screen takes up to 10 minutes. You will type each answer while the agent reads the question aloud.
                </li>
                <li>
                  Answer in your own words. Transcripts and AI evaluations are
                  retained for recruitment review.
                </li>
                <li>
                  AI results support a human recruiter and never make the final
                  hiring decision.
                </li>
                <li>
                  Camera access is required for the live preview. Video is not recorded or uploaded.
                </li>
              </ul>
              <p className="interview-privacy-note">
                Type your answers directly. Pasting text is disabled. Your responses, timing and session activity may be assessed automatically and reviewed by recruiters. Camera video stays on your device.
              </p>
              <label className="interview-consent">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                />
                <span>
                  I consent to the AI-assisted pre-screen and understand that the camera preview stays on during the 10-minute session. No video is recorded or uploaded.
                </span>
              </label>
              <button
                className="candidate-btn primary"
                disabled={cameraPermission !== "ready" || !consent || saving}
                onClick={() => void begin()}
              >
                {saving ? "Starting…" : "Start 10-minute pre-screen"}
              </button>
            </>
          ) : current ? (
              <div className="voice-interview-panel">
                <div className={`ai-speaking-orb ${agentSpeaking ? "live" : ""}`} aria-label={agentSpeaking ? "AI agent speaking" : "AI agent ready"}>
                  <span className="ai-orb-core"><Bot /></span>
                  <span className="ai-orb-ring ring-one" />
                  <span className="ai-orb-ring ring-two" />
                  <span className="ai-orb-ring ring-three" />
                </div>
                <p className="candidate-kicker">
                  Question {current.sequence} · {current.category} ·{" "}
                  {current.difficulty}
                </p>
                <h2>{current.question}</h2>
                <button
                  type="button"
                  className="candidate-btn secondary"
                  onClick={() => speak(spokenQuestion)}
                  disabled={agentSpeaking}
                >
                  <Volume2 />
                  {agentSpeaking ? "Agent speaking…" : "Repeat question"}
                </button>
                {currentChoices.length ? (
                  <fieldset className="interview-choice-field">
                    <legend>Select one option</legend>
                    {currentChoices.map((option) => (
                      <label key={option.value} className={transcript === option.value ? "selected" : ""}>
                        <input type="radio" name={`answer-${current.id}`} value={option.value} checked={transcript === option.value} onChange={() => setTranscript(option.value)} />
                        <span>{option.label}</span>
                      </label>
                    ))}
                  </fieldset>
                ) : (
                  <label className="voice-answer-field">
                    Type your answer
                    <textarea
                      rows={7}
                      maxLength={12000}
                      value={transcript}
                      onChange={(event) => setTranscript(event.target.value)}
                      onPaste={blockPaste}
                      onKeyDown={blockPasteShortcut}
                      placeholder="Type your answer here. Pasting is disabled."
                    />
                  </label>
                )}
                <div className="interview-actions">
                  <button
                    className="candidate-btn primary"
                    disabled={!(currentChoices.length ? currentChoices.some((option) => option.value === transcript) : transcript.trim()) || saving || remainingSeconds === 0 || cameraPermission !== "ready"}
                    onClick={() => void submit()}
                  >
                    {saving ? "Submitting…" : "Submit answer"}
                  </button>
                  {remainingSeconds === 0 && (
                    <button
                      className="candidate-btn secondary"
                      disabled={saving}
                      onClick={() => void complete()}
                    >
                      Submit available answers for recruiter review
                    </button>
                  )}
                </div>
              </div>
          ) : (
            <>
              <h2>All available questions answered</h2>
              <p>
                Complete the interview to submit the structured result for human
                review.
              </p>
              <button
                className="candidate-btn primary"
                disabled={saving}
                onClick={() => void complete()}
              >
                {saving ? "Completing…" : "Complete interview"}
              </button>
            </>
          )}
        </main>
      </div>
    </section>
  );
}
