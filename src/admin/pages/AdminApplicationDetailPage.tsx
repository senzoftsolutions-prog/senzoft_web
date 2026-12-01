import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CalendarClock, ExternalLink } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { deleteAdminApplication, getAdminAction, getAdminApplicationResume, getAdminRecord, getAdminResource, runAdminAction, type AdminApplication, type AdminDocument, type AdminInterview } from "../../services/api/admin";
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
  { value: "SHORTLISTED", label: "Shortlisted" },
  { value: "ROUND_2_SHORTLISTED", label: "Second round" },
  { value: "SELECTED", label: "Selected" },
  { value: "ON_HOLD", label: "Hold" },
  { value: "REJECTED", label: "Rejected" },
  { value: "JOINED", label: "Hired" },
  { value: "CANCELLED", label: "Cancelled" },
];

const showSnapshotValue = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map(showSnapshotValue).filter(Boolean).join(", ");
  if (typeof value === "object") return Object.entries(value as Record<string, unknown>)
    .filter(([, nested]) => nested !== null && nested !== undefined && nested !== "")
    .map(([key, nested]) => `${label(key)}: ${showSnapshotValue(nested)}`).join(" · ");
  return String(value);
};

function localDateTimeMinimum() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

type ScheduleType = "AI_SCREENING" | "TECHNICAL" | "HR" | "MANAGERIAL" | "OTHER";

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
  const [interviewType, setInterviewType] = useState<ScheduleType>("AI_SCREENING");
  const [scheduledAt, setScheduledAt] = useState("");
  const [scheduleNote, setScheduleNote] = useState("");
  const [scheduling, setScheduling] = useState(false);
  const [interviews, setInterviews] = useState<AdminInterview[]>([]);
  const [interviewFormat, setInterviewFormat] = useState<"ONLINE" | "FACE_TO_FACE">("ONLINE");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [meetingLink, setMeetingLink] = useState("");
  const [locationAddress, setLocationAddress] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [documents, setDocuments] = useState<AdminDocument[]>([]);
  const [offerDetails, setOfferDetails] = useState("");
  const [issuingOffer, setIssuingOffer] = useState(false);
  const [hasOffer, setHasOffer] = useState(false);
  const [focusSchedulerAfterLoad, setFocusSchedulerAfterLoad] = useState(false);
  const schedulerRef = useRef<HTMLElement>(null);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const filters = { "application__public_id": id };
      const [application, interviewPage, documentPage, offerPage] = await Promise.all([
        getAdminRecord<AdminApplication>("applications", id),
        getAdminResource<AdminInterview>("interviews", filters),
        getAdminResource<AdminDocument>("documents", filters),
        getAdminResource<{ id: string }>("offers", filters),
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
  }

  useEffect(() => { void load(); }, [id]);

  useEffect(() => {
    if (loading || !focusSchedulerAfterLoad || !item || !["SHORTLISTED", "ROUND_2_SHORTLISTED"].includes(item.current_status)) return;
    window.requestAnimationFrame(() => {
      schedulerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      setFocusSchedulerAfterLoad(false);
    });
  }, [loading, focusSchedulerAfterLoad, item]);

  const snapshot = item?.profile_snapshot ?? {};
  const canSchedule = Boolean(item);
  const canReviewDocuments = Boolean(item && documentReviewStatuses.has(item.current_status));

  const recommended = item && recommendedTransitions[item.current_status];
  const workflowLink = item && workflowLinks[item.current_status];

  const scheduleInterview = async () => {
    if (!scheduledAt || scheduling) return;
    setScheduling(true);
    setActionError("");
    try {
      await runAdminAction("applications", id, "schedule-interview", {
        interview_type: interviewType,
        scheduled_at: new Date(scheduledAt).toISOString(),
        duration_minutes: durationMinutes,
        notes: scheduleNote,
        interview_format: interviewType === "AI_SCREENING" ? "ONLINE" : interviewFormat,
        meeting_link: meetingLink,
        location_address: locationAddress,
        contact_person: contactPerson,
        contact_phone: contactPhone,
      });
      setScheduledAt("");
      setScheduleNote("");
      setMeetingLink(""); setLocationAddress(""); setContactPerson(""); setContactPhone("");
      await load();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Unable to schedule interview.");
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

  const issueOffer = async () => {
    setIssuingOffer(true);
    setActionError("");
    try {
      await runAdminAction("applications", id, "issue-offer", { offer_details: offerDetails });
      setOfferDetails("");
      await load();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Unable to issue offer.");
    } finally {
      setIssuingOffer(false);
    }
  };

  return (
    <div className="admin-page">
      <header className="admin-page-header">
        <div>
          <Link className="admin-back" to="/admin/applications"><ArrowLeft /> Applications</Link>
          <span className="admin-kicker">Application review</span>
          <h1>{item?.candidate_name ?? "Application"}</h1>
          <p>{item && `${item.job_title} ? ${item.id}`}</p>
        </div>
        {item && <StatusBadge value={item.current_status} />}
      </header>
      {actionError && <p className="admin-form-error" role="alert">{actionError}</p>}
      <AdminState loading={loading} error={error} empty={!item} onRetry={load}>
        {item && (
          <div className="admin-detail-grid">
            <section className="admin-card admin-card-full admin-hiring-next">
              <div>
                <span className="admin-kicker">Hiring workflow</span>
                <h2>Next step</h2>
                {recommended ? <p>Move this application to {label(recommended).toLowerCase()}.</p> :
                  workflowLink ? <p>{workflowLink[1]} for this application.</p> :
                  <p>{item.current_status === "OFFER_ISSUED" ? "Waiting for the candidate?s offer decision." : "Current status: " + label(item.current_status)}</p>}
              </div>
              {recommended && <button type="button" className="admin-btn admin-btn-primary" onClick={() => setNext(recommended)}>{label(recommended)}</button>}
              {workflowLink && <a className="admin-btn admin-btn-primary" href={`#${workflowLink[0]}`}>{workflowLink[1]}</a>}
              <nav className="admin-hiring-links" aria-label="Application sections">
                <a href="#interview-planning">Schedule</a>
                <a href="#interview-rounds">Interview rounds</a>
                <a href="#application-documents">Documents</a>
                <a href="#recruitment-history">History</a>
              </nav>
            </section>
            <section className="admin-card">
              <div className="admin-card-header"><h2>Candidate profile</h2><Link to={`/admin/candidates/${item.candidate_id}`}>Full profile</Link></div>
              <dl className="admin-definition">
                <div><dt>Name</dt><dd>{item.candidate_name}</dd></div>
                <div><dt>Email</dt><dd>{item.candidate_email}</dd></div>
                {Object.entries(snapshot).filter(([key]) => !["name", "email"].includes(key)).map(([key, value]) => (
                  <div key={key}><dt>{label(key)}</dt><dd>{showSnapshotValue(value)}</dd></div>
                ))}
              </dl>
              {Boolean(item.resume_version.document_id) && <PrivateFileActions load={(preview) => getAdminApplicationResume(id, preview)} buttonClass="admin-btn admin-btn-secondary" mimeType={String(item.resume_version.mime_type ?? "")} />}
            </section>
            <section className="admin-card">
              <div className="admin-card-header"><h2>Application</h2></div>
              <dl className="admin-definition">
                <div><dt>Job</dt><dd>{item.job_title}</dd></div>
                <div><dt>Applied</dt><dd>{formatDate(item.applied_at)}</dd></div>
                <div><dt>Recruiter</dt><dd>{item.recruiter_name || "Unassigned"}</dd></div>
                <div><dt>Hiring manager</dt><dd>{item.hiring_manager_name || "Unassigned"}</dd></div>
              </dl>
              <details className="admin-more-statuses">
                <summary>Other status changes</summary>
                <label className="admin-status-select">Choose a status
                  <select value="" onChange={(event) => event.target.value && setNext(event.target.value)}>
                    <option value="">Select a status</option>
                    {[...resultStatuses, ...["DOCUMENTS_REQUESTED", "JOINING_PROCESS"].map((value) => ({ value, label: label(value) }))]
                      .filter((option) => option.value !== item.current_status)
                      .map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
              </details>
            </section>
            {canSchedule && <section id="interview-planning" ref={schedulerRef} className="admin-card admin-card-full admin-interview-planning">
              <div className="admin-card-header"><div><span className="admin-kicker">Interview planning</span><h2><CalendarClock /> Schedule interview</h2></div>{interviewType !== "AI_SCREENING" && scheduledAt && <button type="button" className="admin-calendar-action" onClick={() => window.open(googleCalendarUrl(scheduledAt, interviewType, interviewFormat === "FACE_TO_FACE" ? locationAddress : meetingLink, scheduleNote), "_blank", "noopener,noreferrer")}>Open in Google Calendar <ExternalLink /></button>}</div>
              {item && (
                <div className="admin-form admin-form-grid">
                  <label>Interview type<select value={interviewType} onChange={(event) => setInterviewType(event.target.value as ScheduleType)}>
                    <option value="AI_SCREENING">AI pre-screen</option>
                    <option value="TECHNICAL">Technical interview</option>
                    <option value="HR">HR interview</option>
                    <option value="MANAGERIAL">Managerial interview</option>
                    <option value="OTHER">Other interview</option>
                  </select></label>
                  {interviewType !== "AI_SCREENING" && <>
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
                  {interviewType === "AI_SCREENING" && <label>Date and time<input type="datetime-local" required value={scheduledAt} min={localDateTimeMinimum()} onChange={(event) => setScheduledAt(event.target.value)} /></label>}
                  <label className="admin-field-wide">Candidate instructions<textarea rows={3} value={scheduleNote} onChange={(event) => setScheduleNote(event.target.value)} placeholder={interviewType === "AI_SCREENING" ? "Camera access is required; video is not recorded or uploaded." : "Meeting link or preparation instructions."} /></label>
                  <div className="admin-form-actions admin-field-wide"><button className="admin-btn admin-btn-primary" disabled={scheduling || !scheduledAt || (interviewType !== "AI_SCREENING" && interviewFormat === "FACE_TO_FACE" && !locationAddress)} onClick={() => void scheduleInterview()}>{scheduling ? "Scheduling…" : "Schedule interview"}</button></div>
                </div>
              )}
            </section>}
            <section id="interview-rounds" className="admin-card admin-card-full">
              <div className="admin-card-header"><h2>Interview rounds</h2></div>
              {!interviews.length ? <p className="admin-empty-inline">No interviews scheduled yet.</p> : interviews.map((interview) => <div className="admin-interview-notice" key={interview.id}>
                <strong>{interview.interview_type === "AI_SCREENING" ? "AI pre-screen" : `Round ${String(interview.configuration?.round ?? "—")} · ${label(interview.interview_type)}`} · {label(interview.status)}</strong>
                <p>{interview.scheduled_at ? formatDate(interview.scheduled_at) : "Time not set"} · {String(interview.configuration?.interview_format ?? "Online").replace("FACE_TO_FACE", "Face to face")}</p>
                {interview.interview_type === "AI_SCREENING" && interview.status === "COMPLETED" && <Link className="admin-btn admin-btn-secondary" to={`/admin/interviews/${interview.id}`}>Review pre-screen answers</Link>}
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
            <section id="application-documents" className="admin-card admin-card-full">
              <div className="admin-card-header"><h2>Candidate documents</h2></div>
              {!documents.length ? <p className="admin-empty-inline">Documents appear here after you move the application to Documents Requested and the candidate uploads them.</p> : documents.map((document) => <div className="admin-interview-notice" key={document.id}>
                <strong>{document.file_name}</strong><p>{label(document.document_type)} · {label(document.upload_status)}{document.reviewed_by_name ? ` · Reviewed by ${document.reviewed_by_name}` : ""}</p>
                {document.upload_status !== "PENDING" && <PrivateFileActions load={(preview) => getAdminAction<{ download_url: string }>("documents", document.id, "download", preview)} buttonClass="admin-btn admin-btn-secondary" mimeType={document.mime_type} />}
                {canReviewDocuments && ["UPLOADED", "REJECTED"].includes(document.upload_status) && <div className="admin-form-actions">
                  <button className="admin-btn admin-btn-primary" disabled={Boolean(reviewing)} onClick={() => void reviewDocument(document.id, "REVIEWED")}>Approve document</button>
                  {document.upload_status === "UPLOADED" && <button className="admin-btn admin-btn-danger-outline" disabled={Boolean(reviewing)} onClick={() => void reviewDocument(document.id, "REJECTED")}>Reject document</button>}
                </div>}
              </div>)}
            </section>
            {canReviewDocuments && <section id="application-offer" className="admin-card admin-card-full">
              <div className="admin-card-header"><h2>Offer</h2></div>
              {hasOffer ? <p>An offer is already on file for this application.</p> :
                !documents.length || documents.some((document) => document.upload_status !== "REVIEWED") ?
                <p>Approve all uploaded documents before preparing an offer.</p> :
                <div className="admin-form admin-form-grid">
                <label className="admin-field-wide">Offer details<textarea rows={5} value={offerDetails} onChange={(event) => setOfferDetails(event.target.value)} placeholder="Add the offer terms and next steps that should appear in the candidate email and portal." /></label>
                <div className="admin-form-actions admin-field-wide"><button className="admin-btn admin-btn-primary" disabled={issuingOffer || !offerDetails.trim() || !documents.length || documents.some((document) => document.upload_status !== "REVIEWED")} onClick={() => void issueOffer()}>{issuingOffer ? "Issuing…" : "Issue offer · 15-day acceptance window"}</button></div>
              </div>}
            </section>}
            <section id="recruitment-history" className="admin-card admin-card-full">
              <div className="admin-card-header"><h2>Recruitment timeline</h2></div>
              <ol className="admin-timeline">{[...item.status_history].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).map((entry, index) => <li key={`${entry.timestamp}-${index}`}><span /><div><strong>{label(entry.new_status)}</strong><p>{formatDate(entry.timestamp)} · {entry.changed_by}</p>{entry.reason && <blockquote>{entry.reason}</blockquote>}</div></li>)}</ol>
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
      <ConfirmDialog open={Boolean(next)} title={`${next ? label(next) : "Update application"}?`} description="This change is recorded in the recruitment history and sent to the candidate." confirmLabel={next ? label(next) : "Confirm"} destructive={Boolean(next && ["REJECTED", "CANCELLED", "NO_SHOW", "OFFER_DECLINED"].includes(next))} requireReason={Boolean(next && ["REJECTED", "CANCELLED", "ON_HOLD", "NO_SHOW", "OFFER_DECLINED"].includes(next))} onClose={() => setNext(null)} onConfirm={async (reason) => { if (!next) return; const targetStatus = next; await runAdminAction("applications", id, "transition", { status: targetStatus, reason }); if (targetStatus === "SHORTLISTED") { setInterviewType("TECHNICAL"); } else if (targetStatus === "ROUND_2_SHORTLISTED") { setInterviewType("HR"); } if (["SHORTLISTED", "ROUND_2_SHORTLISTED"].includes(targetStatus)) setFocusSchedulerAfterLoad(true); await load(); }} />
    </div>
  );
}
