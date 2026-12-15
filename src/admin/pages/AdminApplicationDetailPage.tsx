import { HiringProgress } from "../../components/HiringProgress";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, CalendarClock, ExternalLink, Files, UserRound } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { deleteAdminApplication, getAdminAction, getAdminApplicationResume, getAdminApplicationStatusDraft, getAdminRecord, getAdminResource, runAdminAction, type AdminApplication, type AdminDocument, type AdminInterview } from "../../services/api/admin";
import { PrivateFileActions } from "../../components/ui/PrivateFileActions";
import { AdminState, ConfirmDialog, formatDate, label, StatusBadge } from "../AdminUI";

const documentReviewStatuses = new Set([
  "SELECTED", "DOCUMENTS_REQUESTED", "DOCUMENTS_SUBMITTED", "BACKGROUND_VERIFICATION",
  "BGV_COMPLETED", "OFFER_ISSUED", "OFFER_ACCEPTED", "JOINING_PROCESS", "JOINED",
]);
const recommendedTransitions: Record<string, string> = {
  APPLIED: "TALENT_REVIEW",
  TALENT_REVIEW: "SHORTLISTED",
  TECHNICAL_INTERVIEW: "ROUND_2_SHORTLISTED",
  HR_INTERVIEW: "SELECTED",
  SELECTED: "DOCUMENTS_REQUESTED",
  OFFER_ACCEPTED: "JOINING_PROCESS",
  JOINING_PROCESS: "JOINED",
};
const workflowLinks: Record<string, [string, string]> = {
  SHORTLISTED: ["interview-planning", "Schedule interview"],
  AI_INTERVIEW_COMPLETED: ["interview-planning", "Schedule technical interview"],
  ROUND_2_SHORTLISTED: ["interview-planning", "Schedule second interview"],
  DOCUMENTS_REQUESTED: ["application-documents", "Check for uploads"],
  DOCUMENTS_SUBMITTED: ["application-documents", "Review documents"],
  BACKGROUND_VERIFICATION: ["application-documents", "Review documents"],
  BGV_COMPLETED: ["application-offer", "Prepare offer"],
};
const resultStatuses = [
  { value: "APPLIED", label: "New" },
  { value: "TALENT_REVIEW", label: "Reviewing" },
  { value: "SHORTLISTED", label: "Shortlisted", quickLabel: "Resume shortlisted" },
  { value: "ROUND_2_SHORTLISTED", label: "Second round", quickLabel: "Second round selected" },
  { value: "SELECTED", label: "Selected", quickLabel: "Interview selected" },
  { value: "ON_HOLD", label: "Hold", quickLabel: "Hold / next review" },
  { value: "REJECTED", label: "Rejected", quickLabel: "Not selected" },
  { value: "JOINED", label: "Hired" },
];
const quickResultStatuses = resultStatuses.slice(2);
const shortlistInterviewTypes: Partial<Record<string, ScheduleType>> = {
  SHORTLISTED: "TECHNICAL",
  ROUND_2_SHORTLISTED: "HR",
};

const showSnapshotValue = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map(showSnapshotValue).filter(Boolean).join(", ");
  if (typeof value === "object") return Object.entries(value as Record<string, unknown>)
    .filter(([, nested]) => nested !== null && nested !== undefined && nested !== "")
    .map(([key, nested]) => `${label(key)}: ${showSnapshotValue(nested)}`).join(" · ");
  return String(value);
};

const historyDateFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
});
const formatHistoryDate = (value: string) => historyDateFormatter.format(new Date(value));

function localDateTimeMinimum() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

type ScheduleType = "AI_SCREENING" | "ONLINE_ASSESSMENT" | "TECHNICAL" | "HR" | "MANAGERIAL" | "OTHER";

export default function AdminApplicationDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [item, setItem] = useState<AdminApplication | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [reviewing, setReviewing] = useState("");
  const [next, setNext] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [draftError, setDraftError] = useState("");
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [inviteTest, setInviteTest] = useState(false);
  const [statusOutcome, setStatusOutcome] = useState<{ status: string; emailSent: boolean; assessment: boolean; at: string } | null>(null);
  const statusEditorRef = useRef<HTMLElement>(null);
  const interviewPlanningRef = useRef<HTMLElement>(null);
  const [documentsOpen, setDocumentsOpen] = useState(() => window.location.hash === "#application-documents");
  const [interviewType, setInterviewType] = useState<ScheduleType>("AI_SCREENING");
  const [scheduledAt, setScheduledAt] = useState("");
  const [scheduleNote, setScheduleNote] = useState("");
  const [scheduling, setScheduling] = useState(false);
  const [scheduleError, setScheduleError] = useState("");
  const [scheduleOutcome, setScheduleOutcome] = useState<{ emailSent: boolean; isAssessment: boolean } | null>(null);
  const [interviews, setInterviews] = useState<AdminInterview[]>([]);
  const [interviewFormat, setInterviewFormat] = useState<"ONLINE" | "FACE_TO_FACE">("ONLINE");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [meetingLink, setMeetingLink] = useState("");
  const [locationAddress, setLocationAddress] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [documents, setDocuments] = useState<AdminDocument[]>([]);
  const [hasOffer, setHasOffer] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const filters = { "application__public_id": id };
      const [application, interviewPage, documentPage, offerPage] = await Promise.all([
        getAdminRecord<AdminApplication>("applications", id),
        getAdminResource<AdminInterview>("interviews", { ...filters, compact: 1 }),
        getAdminResource<AdminDocument>("documents", filters),
        getAdminResource<{ id: string }>("offers", { ...filters, page_size: 1 }),
      ]);
      setItem(application);
      setInterviews(interviewPage.results);
      setDocuments(documentPage.results);
      setHasOffer(offerPage.results.length > 0);
      if (application.current_status === "ROUND_2_SHORTLISTED" || application.current_status === "HR_INTERVIEW" || interviewPage.results.some((entry) => entry.interview_type === "TECHNICAL" && entry.status === "COMPLETED")) setInterviewType("HR");
      else if (["SHORTLISTED", "AI_INTERVIEW_COMPLETED", "TECHNICAL_INTERVIEW"].includes(application.current_status)) setInterviewType("TECHNICAL");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load application.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!next) return;
    if (shortlistInterviewTypes[next]) {
      interviewPlanningRef.current?.focus({ preventScroll: true });
      interviewPlanningRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    let active = true;
    statusEditorRef.current?.focus({ preventScroll: true });
    statusEditorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    void getAdminApplicationStatusDraft(id, next)
      .then(({ message }) => { if (active) setStatusMessage(message); })
      .catch((reason: unknown) => {
        if (active) setDraftError(reason instanceof Error ? reason.message : "Unable to load the default message. You can write your own.");
      })
      .finally(() => { if (active) setLoadingDraft(false); });
    return () => { active = false; };
  }, [id, next]);

  const test = interviews.find(entry => entry.interview_type === "ONLINE_ASSESSMENT" && (
    entry.status === "COMPLETED" || (["CREATED", "READY", "SCHEDULED", "IN_PROGRESS"].includes(entry.status)
      && (!entry.expires_at || Date.parse(entry.expires_at) > Date.now()))));
  const sendTest = next === "TALENT_REVIEW" && inviteTest && !test;

  function selectStatus(status: string) {
    if (updatingStatus || scheduling) return;
    const scheduleType = shortlistInterviewTypes[status];
    if (status === next) {
      (scheduleType ? interviewPlanningRef : statusEditorRef).current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setStatusOutcome(null);
    setDraftError("");
    setStatusMessage("");
    setInviteTest(status === "TALENT_REVIEW" && /developer|software|frontend|backend|full.stack|programmer/i.test(item?.job_title || ""));
    setLoadingDraft(!scheduleType);
    setNext(status);
    if (scheduleType) {
      setInterviewType(scheduleType);
      setScheduleError("");
      setScheduleOutcome(null);
    }
  }

  async function updateStatus(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!next || shortlistInterviewTypes[next] || !statusMessage.trim() || updatingStatus || loadingDraft || scheduling) return;
    setUpdatingStatus(true);
    setDraftError("");
    try {
      const updated = await runAdminAction<AdminApplication & { email_sent: boolean; status_changed_at: string; assessment?: AdminInterview }>(
        "applications", id, "transition", { status: next, message: statusMessage.trim(), invite_assessment: sendTest },
      );
      setItem(updated);
      const assessment = updated.assessment;
      if (assessment) setInterviews(rows => [assessment, ...rows]);
      setStatusOutcome({ assessment: Boolean(assessment), status: updated.current_status, emailSent: updated.email_sent, at: updated.status_changed_at });
      setNext(null);
    } catch (reason) {
      setDraftError(reason instanceof Error ? reason.message : "Unable to update this application.");
    } finally {
      setUpdatingStatus(false);
    }
  }

  const snapshot = item?.profile_snapshot ?? {};
  const canSchedule = Boolean(item);
  const canReviewDocuments = Boolean(item && documentReviewStatuses.has(item.current_status));

  const recommended = item && recommendedTransitions[item.current_status];
  const workflowLink = item && workflowLinks[item.current_status];
  const shortlistPending = Boolean(next && shortlistInterviewTypes[next]);
  const isAssessment = interviewType === "ONLINE_ASSESSMENT";
  const isSelfGuided = isAssessment || interviewType === "AI_SCREENING";

  const scheduleInterview = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!scheduledAt || scheduling || updatingStatus) return;
    setScheduling(true);
    setScheduleError("");
    setScheduleOutcome(null);
    try {
      const interview = await runAdminAction<AdminInterview & { email_sent: boolean }>("applications", id, "schedule-interview", {
        interview_type: interviewType,
        ...(shortlistPending && { shortlist_status: next }),
        scheduled_at: new Date(scheduledAt).toISOString(),
        duration_minutes: durationMinutes,
        notes: scheduleNote,
        interview_format: isSelfGuided ? "ONLINE" : interviewFormat,
        meeting_link: isSelfGuided ? "" : meetingLink,
        location_address: isSelfGuided ? "" : locationAddress,
        contact_person: isSelfGuided ? "" : contactPerson,
        contact_phone: isSelfGuided ? "" : contactPhone,
      });
      setScheduleOutcome({ emailSent: interview.email_sent, isAssessment });
      if (shortlistPending) setNext(null);
      setScheduledAt("");
      setScheduleNote("");
      setMeetingLink(""); setLocationAddress(""); setContactPerson(""); setContactPhone("");
      await load();
    } catch (reason) {
      setScheduleError(reason instanceof Error ? reason.message : "Unable to schedule interview.");
    } finally {
      setScheduling(false);
    }
  };

  const googleCalendarUrl = (start: string, type: string, location: string, description: string) => {
    const from = new Date(start); const to = new Date(from.getTime() + durationMinutes * 60 * 1000);
    const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const title = type === "HR" ? "Round 2 · HR interview" : type === "TECHNICAL" ? "Round 1 · Technical interview" : `${label(type)} interview`;
    const params = new URLSearchParams({ action: "TEMPLATE", text: `${title} — ${item?.candidate_name ?? "Candidate"}`, dates: `${stamp(from)}/${stamp(to)}`, details: description, location, add: item?.candidate_email ?? "" });
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  };

  const reviewDocument = async (documentId: string, decision: "REVIEWED" | "REJECTED") => {
    setReviewing(documentId);
    setActionError("");
    try {
      await runAdminAction("documents", documentId, "review", { decision });
      await load();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Unable to review document.");
    } finally {
      setReviewing("");
    }
  };

  return (
    <div className="admin-page hiring-workspace">
      <header className="admin-page-header">
        <div>
          <Link className="admin-back" to="/admin/applications"><ArrowLeft /> Applications</Link>
          <span className="admin-kicker">Application review</span>
          <h1>{item?.candidate_name ?? "Application"}</h1>
          <p>{item && `${item.job_title} · ${item.id}`}</p>
        </div>
        {item && <StatusBadge value={item.current_status} />}
      </header>
      {actionError && <p className="admin-form-error" role="alert">{actionError}</p>}
      <AdminState loading={loading} error={error} empty={!item} onRetry={load}>
        {item && (
          <div className="admin-detail-grid">
            <HiringProgress status={item.current_status} />
            <section className="admin-card admin-card-full admin-hiring-next">
              <div>
                <span className="admin-kicker">Hiring workflow</span>
                <h2>{item.current_status === "TALENT_REVIEW" && test ? "Online assessment" : "Next step"}</h2>
                {item.current_status === "TALENT_REVIEW" && test ?
                  <p>{test.status === "COMPLETED" ? "Answers are ready for recruiter review." : "Waiting for the candidate to submit their answers."}</p> :
                  recommended ? <p>Move this application to {label(recommended).toLowerCase()}.</p> :
                  workflowLink ? <p>{workflowLink[1]} for this application.</p> :
                  <p>{item.current_status === "OFFER_ISSUED" ? "Waiting for the candidate’s offer decision." : "Current status: " + label(item.current_status)}</p>}
              </div>
              {item.current_status === "TALENT_REVIEW" && test ?
                <Link className="admin-btn admin-btn-primary" to={`/admin/interviews/${test.id}`}>{test.status === "COMPLETED" ? "Review answers" : "View assessment"}</Link>
                : recommended && <button type="button" className="admin-btn admin-btn-primary" onClick={() => selectStatus(recommended)}>{label(recommended)}</button>}
              {workflowLink && <a className="admin-btn admin-btn-primary" href={`#${workflowLink[0]}`}>{workflowLink[1]}</a>}
              <nav className="admin-hiring-links" aria-label="Application sections">
                <a href="#interview-planning">Schedule</a>
                <a href="#interview-rounds">Interview rounds</a>
                <a href="#application-documents" onClick={() => setDocumentsOpen(true)}>Documents</a>
                <a href="#recruitment-history">History</a>
              </nav>
            </section>
            <section className="admin-card admin-card-full admin-candidate-review">
              <div className="admin-card-header admin-candidate-review-header">
                <div>
                  <span className="admin-kicker"><UserRound size={14} /> Candidate profile</span>
                  <h2>{item.candidate_name}</h2>
                  <p>{item.job_title} · {item.id}</p>
                </div>
                {Boolean(item.resume_version.document_id) && <PrivateFileActions load={(preview) => getAdminApplicationResume(id, preview)} buttonClass="admin-btn admin-btn-secondary" mimeType={String(item.resume_version.mime_type ?? "")} previewLabel="Open resume" />}
              </div>
              <dl className="admin-definition admin-candidate-review-fields">
                <div><dt>Email</dt><dd>{item.candidate_email}</dd></div>
                {Object.entries(snapshot).filter(([key, value]) => !["name", "email", "address", "permanent_address", "relevant_experience_summary"].includes(key) && value !== "" && value != null).map(([key, value]) => (
                  <div key={key}><dt>{label(key)}</dt><dd>{showSnapshotValue(value)}</dd></div>
                ))}
                <div><dt>Applied</dt><dd>{formatDate(item.applied_at)}</dd></div>
                <div><dt>Recruiter</dt><dd>{item.recruiter_name || "Unassigned"}</dd></div>
                <div><dt>Hiring manager</dt><dd>{item.hiring_manager_name || "Unassigned"}</dd></div>
                {Boolean(snapshot.address) && <div><dt>Current address</dt><dd>{showSnapshotValue(snapshot.address)}</dd></div>}
                {Boolean(snapshot.permanent_address) && <div><dt>Permanent address</dt><dd>{showSnapshotValue(snapshot.permanent_address)}</dd></div>}
              </dl>
              <div className="admin-candidate-review-results">
                <h3>Hiring decision</h3>
                <div className="admin-inline-actions">
                  {quickResultStatuses.filter(option => option.value !== "JOINED" || item.current_status === "JOINING_PROCESS").map((option) => (
                    <button type="button" key={option.value} className={`admin-btn ${option.value === next ? "admin-btn-primary" : "admin-btn-secondary"}`} aria-pressed={option.value === next} disabled={updatingStatus || scheduling || option.value === item.current_status} onClick={() => selectStatus(option.value)}>{option.quickLabel ?? option.label}</button>
                  ))}
                </div>
              </div>
              <div className="admin-candidate-review-controls">
                <label className="admin-status-select">Application status
                  <select disabled={updatingStatus || scheduling} value={resultStatuses.some((option) => option.value === (next ?? item.current_status)) ? (next ?? item.current_status) : ""} onChange={(event) => event.target.value === item.current_status ? setNext(null) : selectStatus(event.target.value)}>
                    <option hidden disabled value="">{label(item.current_status)}</option>
                    {resultStatuses.map((option) => <option key={option.value} disabled={option.value === "JOINED" && item.current_status !== "JOINING_PROCESS"} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <Link to={`/admin/candidates/${item.candidate_id}`}>Full profile</Link>
              </div>
              {Boolean(snapshot.relevant_experience_summary) && <p className="admin-candidate-review-summary">{showSnapshotValue(snapshot.relevant_experience_summary)}</p>}
            </section>
            {((next && !shortlistPending) || statusOutcome) && <section id="status-update" ref={statusEditorRef} tabIndex={-1} className="admin-card admin-card-full">
              <div className="admin-card-header"><h2>{next ? `Update status to ${resultStatuses.find((option) => option.value === next)?.label ?? label(next)}` : "Status update"}</h2></div>
              {statusOutcome && <p className={statusOutcome.emailSent ? "admin-form-success" : "admin-form-error"} role="status">
                {statusOutcome.assessment && "Assessment available in the candidate portal. "}Status updated to {label(statusOutcome.status)} on {formatHistoryDate(statusOutcome.at)}. {statusOutcome.emailSent ? "Email sent to the candidate." : "Email could not be sent. The status change and message were saved."}
              </p>}
              {next && <form className="admin-form admin-status-editor" onSubmit={(event) => void updateStatus(event)}>
                <p>To {item.candidate_email}</p>
                {next === "TALENT_REVIEW" && (test ?
                  <p>An assessment is already attached to this application.</p> :
                  <label className="hiring-test-option">
                    <input type="checkbox" checked={inviteTest} disabled={updatingStatus} onChange={event => setInviteTest(event.target.checked)} />
                    <span><strong>Include software development assessment</strong>
                    <small>The 30-question test opens immediately. The invitation includes your message and a link to the test.</small></span>
                  </label>)}
                <label>Candidate email message
                  <textarea rows={5} maxLength={2000} required disabled={loadingDraft || updatingStatus} value={statusMessage} onChange={(event) => setStatusMessage(event.target.value)} placeholder={loadingDraft ? "Loading default message..." : "Write a message to the candidate"} />
                </label>
                {draftError && <p className="admin-form-error" role="alert">{draftError}</p>}
                <div className="admin-inline-actions">
                  <button type="button" className="admin-btn admin-btn-secondary" disabled={updatingStatus} onClick={() => setNext(null)}>Cancel</button>
                  <button type="submit" className="admin-btn admin-btn-primary" disabled={loadingDraft || updatingStatus || scheduling || !statusMessage.trim()}>{updatingStatus ? "Saving..." : sendTest ? "Save and send assessment" : "Save status and send email"}</button>
                </div>
              </form>}
            </section>}
            <section id="application-documents" className="admin-card admin-card-full">
              <div className="admin-card-header">
                <h2>Verification documents</h2>
                <button type="button" className="admin-btn admin-btn-secondary" aria-expanded={documentsOpen} aria-controls="verification-document-list" onClick={() => setDocumentsOpen(!documentsOpen)}><Files /> {documentsOpen ? "Hide documents" : "View documents"}</button>
              </div>
              <div id="verification-document-list" hidden={!documentsOpen}>
              {documentsOpen && (!documents.length ? <p className="admin-empty-inline">No documents uploaded for this application.</p> : <ul className="admin-application-documents">
                {documents.map((document) => <li className="admin-application-document" key={document.id}>
                  <div className="admin-document-item">
                    <strong>{document.file_name}</strong>
                    <span>{label(document.document_type)}{document.reviewed_by_name ? ` · Reviewed by ${document.reviewed_by_name}` : ""}</span>
                  </div>
                  <StatusBadge value={document.upload_status} />
                  <div className="admin-inline-actions">
                    {document.upload_status !== "PENDING" && <PrivateFileActions load={(preview) => getAdminAction<{ download_url: string }>("documents", document.id, "download", preview)} buttonClass="admin-btn admin-btn-secondary" mimeType={document.mime_type} />}
                    {canReviewDocuments && ["UPLOADED", "REJECTED"].includes(document.upload_status) && <>
                      <button type="button" className="admin-btn admin-btn-primary" disabled={Boolean(reviewing)} onClick={() => void reviewDocument(document.id, "REVIEWED")}>Approve</button>
                      {document.upload_status === "UPLOADED" && <button type="button" className="admin-btn admin-btn-danger-outline" disabled={Boolean(reviewing)} onClick={() => void reviewDocument(document.id, "REJECTED")}>Reject</button>}
                    </>}
                  </div>
                </li>)}
              </ul>)}
              </div>
            </section>
            {canSchedule && <section id="interview-planning" ref={interviewPlanningRef} tabIndex={-1} className="admin-card admin-card-full admin-interview-planning">
              <div className="admin-card-header"><div><span className="admin-kicker">Interview planning</span><h2><CalendarClock /> {isAssessment ? "Schedule online assessment" : "Schedule interview"}</h2></div>{!isSelfGuided && scheduledAt && <button type="button" className="admin-calendar-action" onClick={() => window.open(googleCalendarUrl(scheduledAt, interviewType, interviewFormat === "FACE_TO_FACE" ? locationAddress : meetingLink, scheduleNote), "_blank", "noopener,noreferrer")}>Open in Google Calendar <ExternalLink /></button>}</div>
              {item && (
                <form className="admin-form admin-form-grid" onSubmit={(event) => void scheduleInterview(event)}>
                  <p className="admin-field-wide">{shortlistPending ? "The shortlist decision will be saved when you schedule the interview." : `Send the confirmed interview details to ${item.candidate_email}.`}</p>
                  <label>Interview type<select disabled={next === "ROUND_2_SHORTLISTED" || scheduling} value={interviewType} onChange={(event) => setInterviewType(event.target.value as ScheduleType)}>
                    {!shortlistPending && <option value="AI_SCREENING">AI pre-screen</option>}
                    {next !== "ROUND_2_SHORTLISTED" && <option value="ONLINE_ASSESSMENT">Online assessment</option>}
                    {next !== "ROUND_2_SHORTLISTED" && <option value="TECHNICAL">Technical interview</option>}
                    {next !== "SHORTLISTED" && <option value="HR">HR interview</option>}
                    {!shortlistPending && <option value="MANAGERIAL">Managerial interview</option>}
                    {!shortlistPending && <option value="OTHER">Other interview</option>}
                  </select></label>
                  {!isSelfGuided && <>
                    <label>Interview mode<select value={interviewFormat} onChange={(event) => setInterviewFormat(event.target.value as "ONLINE" | "FACE_TO_FACE")}><option value="ONLINE">Virtual / Google Meet</option><option value="FACE_TO_FACE">Face to face</option></select></label>
                    <label>Date and time<input type="datetime-local" required value={scheduledAt} min={localDateTimeMinimum()} onChange={(event) => setScheduledAt(event.target.value)} /></label>
                    <label>Duration<select value={durationMinutes} onChange={(event) => setDurationMinutes(Number(event.target.value))}><option value={30}>30 minutes</option><option value={45}>45 minutes</option><option value={60}>60 minutes</option><option value={90}>90 minutes</option></select></label>
                    {interviewFormat === "ONLINE" ? <label>Google Meet link<input type="url" value={meetingLink} onChange={(event) => setMeetingLink(event.target.value)} placeholder="https://meet.google.com/..." /></label> : <>
                      <label className="admin-field-wide">Location address<input required value={locationAddress} onChange={(event) => setLocationAddress(event.target.value)} /></label>
                      <label>Location link<input type="url" value={meetingLink} onChange={(event) => setMeetingLink(event.target.value)} placeholder="Map link (optional)" /></label>
                      <label>Contact person<input value={contactPerson} onChange={(event) => setContactPerson(event.target.value)} /></label>
                      <label>Contact number<input type="tel" value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} /></label>
                    </>}
                  </>}
                  {isSelfGuided && <label>{isAssessment ? "Assessment opens" : "Date and time"}<input type="datetime-local" required value={scheduledAt} min={localDateTimeMinimum()} onChange={(event) => setScheduledAt(event.target.value)} /></label>}
                  {isAssessment && <p className="admin-field-wide">The candidate receives a private link to 30 software development questions matched to the job level.</p>}
                  <label className="admin-field-wide">Candidate instructions<textarea rows={3} value={scheduleNote} onChange={(event) => setScheduleNote(event.target.value)} placeholder={isAssessment ? "Optional preparation instructions." : interviewType === "AI_SCREENING" ? "Camera access is required; video is not recorded or uploaded." : "Meeting link or preparation instructions."} /></label>
                  {scheduleError && <p className="admin-field-wide admin-form-error" role="alert">{scheduleError}</p>}
                  {scheduleOutcome && <p className={`admin-field-wide ${scheduleOutcome.emailSent ? "admin-form-success" : "admin-form-error"}`} role="status">
                    {scheduleOutcome.isAssessment ? "Online assessment scheduled." : "Interview scheduled."} {scheduleOutcome.emailSent ? "Invitation emailed to the candidate." : "The invitation email could not be sent."}
                  </p>}
                  <div className="admin-inline-actions admin-field-wide">
                    {shortlistPending && <button type="button" className="admin-btn admin-btn-secondary" disabled={scheduling} onClick={() => { setNext(null); setScheduleError(""); }}>Cancel shortlist</button>}
                    <button type="submit" className="admin-btn admin-btn-primary" disabled={scheduling || updatingStatus || !scheduledAt}>{scheduling ? "Scheduling…" : "Schedule and send email"}</button>
                  </div>
                </form>
              )}
            </section>}
            <section id="interview-rounds" className="admin-card admin-card-full">
              <div className="admin-card-header"><h2>Interview rounds</h2></div>
              {!interviews.length ? <p className="admin-empty-inline">No interviews scheduled yet.</p> : interviews.map((interview) => <div className="admin-interview-notice" key={interview.id}>
                <strong>{interview.interview_type === "AI_SCREENING" ? "AI pre-screen" : interview.interview_type === "ONLINE_ASSESSMENT" ? "Online assessment" : `Round ${String(interview.configuration?.round ?? "—")} · ${label(interview.interview_type)}`} · {label(interview.status)}</strong>
                <p>{interview.scheduled_at ? formatDate(interview.scheduled_at) : "Time not set"} · {String(interview.configuration?.interview_format ?? "Online").replace("FACE_TO_FACE", "Face to face")}</p>
                {["AI_SCREENING", "ONLINE_ASSESSMENT"].includes(interview.interview_type) && interview.status === "COMPLETED" && <Link className="admin-btn admin-btn-secondary" to={`/admin/interviews/${interview.id}`}>{interview.interview_type === "ONLINE_ASSESSMENT" ? "Review assessment answers" : "Review pre-screen answers"}</Link>}
                {interview.status === "SCHEDULED" && <button className="admin-btn admin-btn-secondary" onClick={async () => {
                  setActionError("");
                  try {
                    await runAdminAction("interviews", interview.id, "mark-no-show");
                    await load();
                  } catch (reason) {
                    setActionError(reason instanceof Error ? reason.message : "Unable to mark this interview as missed.");
                  }
                }}>Mark candidate as missed</button>}
              </div>)}
            </section>
            {canReviewDocuments && <section id="application-offer" className="admin-card admin-card-full">
              <div className="admin-card-header"><h2>Offer</h2></div>
              {hasOffer || (documents.length > 0 && documents.every(document => document.upload_status === "REVIEWED")) ?
                <Link className="admin-btn admin-btn-primary" to={`/offer-app/${id}`} reloadDocument target="_blank" rel="noopener">{hasOffer ? "Open issued offer" : "Create offer letter"} <ExternalLink /></Link> :
                <p>Approve all uploaded documents before preparing an offer.</p>}
            </section>}
            <section id="recruitment-history" className="admin-card admin-card-full">
              <div className="admin-card-header"><h2>Recruitment timeline</h2></div>
              {item.status_history.length ? <ol className="admin-status-history">
                {[...item.status_history].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)).reverse().map((entry, index) => (
                  <li key={`${entry.timestamp}-${index}`}>
                    <strong>{label(entry.new_status)}</strong>
                    <div><time dateTime={entry.timestamp}>{formatHistoryDate(entry.timestamp)}</time>{entry.changed_by && <span>{entry.changed_by}</span>}</div>
                    {entry.reason && <p>{entry.reason}</p>}
                  </li>
                ))}
              </ol> : <p className="admin-empty-inline">No status changes yet.</p>}
            </section>
            <section className="admin-card admin-card-full">
              <div className="admin-card-header"><h2>Delete application</h2></div>
              <p>Permanently remove this application from the admin and candidate portals.</p>
              <button type="button" className="admin-btn admin-btn-danger-outline" onClick={() => setConfirmDelete(true)}>Delete application</button>
            </section>
          </div>
        )}
      </AdminState>
      <ConfirmDialog
        open={confirmDelete}
        title="Permanently delete this application?"
        description={`This will remove ${item?.candidate_name ?? "the candidate"}’s application for ${item?.job_title ?? "this role"}, including its history, interviews, and any offer. The candidate profile and uploaded documents will remain. This cannot be undone.`}
        confirmLabel="Delete application"
        destructive
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => {
          await deleteAdminApplication(id);
          navigate("/admin/applications", { replace: true, state: { applicationDeleted: true } });
        }}
      />

    </div>
  );
}
