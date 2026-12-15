import { HiringProgress } from "../../components/HiringProgress";
import { ProfileChecklist } from "../ProfileGuide";
import { useCandidateAuth } from "../CandidateAuth";
import { CandidateForm } from "./CandidateForm";
import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useSearchParams, useNavigate, useParams } from "react-router-dom";
import { OfferLetter, type OfferLetterData } from "../../components/OfferLetter";
import {
  ArrowRight,
  LockKeyhole,
  Bell,
  BriefcaseBusiness,
  CalendarDays,
  FileText,
  Pencil,
  Plus,
  Trash2,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import {
  completeResumeUpload,
  completeBgvDocumentUpload,
  deleteBgvDocument,
  deleteResume,
  decideOffer,
  uploadSignedOffer,
  getCandidateApplication,
  getCandidateDashboard,
  getOffer,
  getProfile,
  requestContactCode,
  getResumeDownload,
  getBgvDocumentDownload,
  listApplications,
  listInterviews,
  listJoining,
  listNotifications,
  listDocuments,
  listOffers,
  markNotificationRead,
  requestResumeUpload,
  requestBgvDocumentUpload,
  updateProfile,
  uploadResumeObject,
  uploadBgvDocumentObject,
  type CandidateApplication,
  type CandidateDashboard,
  type CandidateInterview,
  type CandidateNotification,
  type CandidateProfile,
  type BgvDocumentType,
  type CandidateDocument,
} from "../../services/api/candidate";
import {
  CandidateState,
  CandidateStatus,
  formatDate,
  label,
} from "../CandidateUI";
import { PrivateFileActions } from "../../components/ui/PrivateFileActions";
import CandidateInterviewRoomPage from "./CandidateInterviewRoomPage";
import { getPublishedJobs, type ApiJob } from "../../services/api/jobs";

function useLoad<T>(loader: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = async () => {
    setLoading(true);
    setError("");
    try {
      setData(await loader());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  return { data, loading, error, load, setData };
}
const heading = (kicker: string, title: string, copy: string) => (
  <header className="candidate-page-header">
    <p className="candidate-kicker">{kicker}</p>
    <h1>{title}</h1>
    <p>{copy}</p>
  </header>
);

function candidateCalendarUrl(interview: CandidateInterview) {
  if (!interview.scheduled_at) return "";
  const start = new Date(interview.scheduled_at);
  const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const config = interview.configuration ?? {};
  const duration = typeof config.duration_minutes === "number" ? config.duration_minutes : 60;
  const end = new Date(start.getTime() + duration * 60 * 1000);
  const faceToFace = config.interview_format === "FACE_TO_FACE";
  const location = faceToFace ? String(config.location_address || "") : "";
  const details = [
    interview.instructions,
    config.meeting_link ? `${faceToFace ? "Location map" : "Meeting link"}: ${String(config.meeting_link)}` : "",
    config.contact_person ? `Contact: ${String(config.contact_person)}${config.contact_phone ? ` · ${String(config.contact_phone)}` : ""}` : "",
  ].filter(Boolean).join("\n");
  const round = config.round ? `Round ${String(config.round)} · ` : "";
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${round}${label(interview.interview_type)} interview · ${interview.job_title}`,
    dates: `${stamp(start)}/${stamp(end)}`,
    details,
    location,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
const terminal = new Set([
  "JOINED",
  "REJECTED",
  "WITHDRAWN",
  "CANCELLED",
  "OFFER_DECLINED",
  "NO_SHOW",
]);

function ProfileHero({
  profile,
  completion,
}: {
  profile: CandidateProfile;
  completion?: number;
}) {
  const initials = profile.name
    .split(/\s+/)
    .slice(0, 2)
    .map((x) => x[0])
    .join("")
    .toUpperCase();
  return (
    <section className="candidate-profile-hero">
      <div className="candidate-avatar" aria-hidden="true">
        {initials || <UserRound />}
      </div>
      <div>
        <p className="candidate-kicker">Candidate profile</p>
        <h1>{profile.name}</h1>
        <p>
          {profile.email}
          {profile.phone && <> · {profile.phone}</>}
        </p>
      </div>
      {completion !== undefined && (
        <div className="candidate-completion">
          <strong>{completion}%</strong>
          <span>{completion === 100 ? "Profile complete" : "Profile completion"}</span>
        </div>
      )}
    </section>
  );
}

export function CandidateDashboardPage() {
  const dashboard = useLoad<CandidateDashboard>(getCandidateDashboard);
  const profile = useLoad<CandidateProfile>(getProfile);
  const openings = useLoad(async () => {
    let page = await getPublishedJobs();
    const allJobs = [...page.results];
    while (page.next) {
      const nextPage = new URL(page.next, window.location.origin);
      page = await getPublishedJobs(nextPage.searchParams.toString());
      allJobs.push(...page.results);
    }
    return allJobs;
  });
  return (
    <section className="candidate-overview">
      <CandidateState
        loading={dashboard.loading || profile.loading}
        error={dashboard.error || profile.error}
        empty={!dashboard.data || !profile.data}
        onRetry={() => {
          void dashboard.load();
          void profile.load();
        }}
      >
        {dashboard.data && profile.data && (
          <>
            <ProfileHero
              profile={profile.data}
              completion={dashboard.data.profile_completion}
            />
            <div className="candidate-overview-grid">
              <article>
                <BriefcaseBusiness />
                <strong>{dashboard.data.active_applications}</strong>
                <span>Active applications</span>
              </article>
              <article>
                <CalendarDays />
                <strong>{dashboard.data.upcoming_interviews}</strong>
                <span>Upcoming interviews</span>
              </article>
              <article>
                <Bell />
                <strong>{dashboard.data.unread_notifications}</strong>
                <span>Unread updates</span>
              </article>
            </div>
            <section className="candidate-card candidate-openings">
              <div className="candidate-section-title">
                <div>
                  <p className="candidate-kicker">Explore opportunities</p>
                  <h2>Current openings</h2>
                  <p>Browse every role currently open at SENZOFT.</p>
                </div>
                <Link className="candidate-text-link" to="/careers/openings">View careers page <ArrowRight /></Link>
              </div>
              {dashboard.data.profile_completion < 100 && (
                <p className="candidate-warning">
                  <Link className="candidate-text-link" to="/candidate/profile">Complete your profile</Link> and upload your resume before submitting an application.
                </p>
              )}
              {openings.loading && <p>Loading current openings…</p>}
              {openings.error && <div role="alert"><p>{openings.error}</p><button className="candidate-btn secondary" onClick={() => void openings.load()}>Try again</button></div>}
              {openings.data && (openings.data.length ? <div className="candidate-openings-list">{openings.data.map((job) => <CandidateOpeningCard key={job.id} job={job} />)}</div> : <p>There are no current openings right now. Check back soon.</p>)}
            </section>
            <div className="candidate-dashboard-columns">
              <section className="candidate-card">
                <div className="candidate-section-title">
                  <div>
                    <p className="candidate-kicker">Latest application</p>
                    <h2>
                      {dashboard.data.latest_application?.job_title ||
                        "No applications yet"}
                    </h2>
                  </div>
                  {dashboard.data.latest_application && (
                    <CandidateStatus
                      value={dashboard.data.latest_application.current_status}
                    />
                  )}
                </div>
                {dashboard.data.latest_application ? (
                  <>
                    <p>
                      Updated{" "}
                      {formatDate(dashboard.data.latest_application.updated_at)}
                    </p>
                    <Link
                      className="candidate-text-link"
                      to={`/candidate/applications/${dashboard.data.latest_application.id}`}
                    >
                      View application <ArrowRight />
                    </Link>
                  </>
                ) : (
                  <>
                    <p>
                      Explore open positions and apply when you find the right
                      fit.
                    </p>
                    <Link
                      className="candidate-btn primary"
                      to="/careers/openings"
                    >
                      Browse open positions
                    </Link>
                  </>
                )}
              </section>
              <section className="candidate-card">
                <p className="candidate-kicker">Next event</p>
                {dashboard.data.next_interview ? (
                  <>
                    <h2>
                      {dashboard.data.next_interview.interview_type === "ONLINE_ASSESSMENT" ? "Online assessment" : `${label(dashboard.data.next_interview.interview_type)} interview`}
                    </h2>
                    <p>{dashboard.data.next_interview.job_title}</p>
                    <strong>
                      {formatDate(dashboard.data.next_interview.scheduled_at)}
                    </strong>
                    <Link
                      className="candidate-text-link"
                      to={`/candidate/${dashboard.data.next_interview.interview_type === "ONLINE_ASSESSMENT" ? "assessments" : "interviews"}/${dashboard.data.next_interview.id}`}
                    >
                      {dashboard.data.next_interview.interview_type === "ONLINE_ASSESSMENT" ? "Open assessment" : "View interview"} <ArrowRight />
                    </Link>
                  </>
                ) : (
                  <>
                    <h2>No interview scheduled</h2>
                    <p>
                      Confirmed interview updates will appear here and be sent
                      by email.
                    </p>
                  </>
                )}
              </section>
            </div>
            <section className="candidate-card candidate-recent">
              <div className="candidate-section-title">
                <h2>Recent updates</h2>
                <Link to="/candidate/notifications">All updates</Link>
              </div>
              {dashboard.data.recent_updates.length ? (
                dashboard.data.recent_updates.map((item) => (
                  <div className="candidate-update-row" key={item.public_id}>
                    <div>
                      <Link to={`/candidate/applications/${item.public_id}`}><strong>{item.job__title}</strong></Link>
                      <span>Updated {formatDate(item.updated_at)}</span>
                    </div>
                    <CandidateStatus value={item.current_status} />
                  </div>
                ))
              ) : (
                <p>No recruitment updates yet.</p>
              )}
            </section>
          </>
        )}
      </CandidateState>
    </section>
  );
}

function CandidateOpeningCard({ job }: { job: ApiJob }) {
  const experience = `${job.minimum_experience}–${job.maximum_experience ?? `${job.minimum_experience}+`} years`;
  return (
    <article className="candidate-opening-row">
      <div>
        <h3><Link to={`/careers/openings/${job.id}`}>{job.title}</Link></h3>
        <p>{job.department} · {job.location} · {label(job.work_mode)} · {experience}</p>
        {job.application_deadline && <small>Apply by {formatDate(job.application_deadline)}</small>}
      </div>
      <div className="candidate-role-actions">
        <Link className="candidate-btn secondary" to={`/careers/openings/${job.id}`}>View role</Link>
        <Link className="candidate-btn primary" aria-label={`Apply for ${job.title}`} to={`/candidate/apply/${job.id}`}>Apply</Link>
      </div>
    </article>
  );
}

export function CandidateApplicationsPage() {
  const state = useLoad(listApplications);
  const active =
    state.data?.results.filter((x) => !terminal.has(x.current_status)) || [];
  const inactive =
    state.data?.results.filter((x) => terminal.has(x.current_status)) || [];
  const group = (title: string, items: CandidateApplication[]) => (
    <section className="candidate-application-group">
      <h2>{title}</h2>
      {items.length ? (
        items.map((app) => (
          <Link
            className="candidate-application-row"
            key={app.id}
            to={`/candidate/applications/${app.id}`}
          >
            <div>
              <span>{app.id}</span>
              <h3>{app.job_title}</h3>
              <p>
                {app.job_department} · Applied {formatDate(app.applied_at)}
              </p>
              {app.latest_interview && (
                <small>
                  Interview: {label(app.latest_interview.interview_type)} ·{" "}
                  {label(app.latest_interview.status)}
                  {app.latest_interview.scheduled_at
                    ? ` · ${formatDate(app.latest_interview.scheduled_at)}`
                    : ""}
                </small>
              )}
            </div>
            <div>
              <CandidateStatus value={app.current_status} />
              <small>Updated {formatDate(app.updated_at)}</small>
            </div>
          </Link>
        ))
      ) : (
        <p className="candidate-empty-inline">None</p>
      )}
    </section>
  );
  return (
    <section>
      {heading(
        "Applications",
        "My applications",
        "Track every confirmed recruitment and interview stage in one place.",
      )}
      <CandidateState
        {...state}
        empty={!state.data?.results.length}
        emptyAction={
          <Link className="candidate-btn primary" to="/careers/openings">
            View open positions
          </Link>
        }
        onRetry={state.load}
      >
        {state.data && (
          <>
            {group("Active applications", active)}
            {group("Previous applications", inactive)}
          </>
        )}
      </CandidateState>
    </section>
  );
}

function AssessmentAction({ interview }: { interview: CandidateInterview }) {
  if (interview.status === "COMPLETED") return <span>Submitted for recruiter review</span>;
  if (interview.expires_at && Date.parse(interview.expires_at) <= Date.now()) return <span>Assessment closed</span>;
  if (!["SCHEDULED", "READY", "CREATED", "IN_PROGRESS"].includes(interview.status)) return null;
  const upcoming = interview.scheduled_at && Date.parse(interview.scheduled_at) > Date.now();
  return <div className="candidate-test-action">
    {interview.expires_at && <span>Submit by {formatDate(interview.expires_at)}</span>}
    <Link className="candidate-btn primary" to={`/candidate/assessments/${interview.id}`}>
      {upcoming ? "View assessment" : interview.status === "IN_PROGRESS" ? "Resume assessment" : "Start assessment"} <ArrowRight size={16}/>
    </Link>
  </div>;
}

export function CandidateEventsPage() {
  const state = useLoad(async () => {
    const [interviews, offers, joining] = await Promise.all([
      listInterviews(),
      listOffers(),
      listJoining(),
    ]);
    return {
      interviews: interviews.results,
      offers: offers.results,
      joining: joining.results,
    };
  });
  return (
    <section>
      {heading(
        "Schedule",
        "Events",
        "Interview, offer, and joining updates are also sent to your registered email.",
      )}
      <CandidateState {...state} empty={!state.data} onRetry={state.load}>
        {state.data && (
          <div className="candidate-event-sections">
            <section>
              <h2>Assessments and interviews</h2>
              {state.data.interviews.length ? (
                state.data.interviews.map((item) => (
                  <article
                    className="candidate-event-row"
                    key={item.id}
                  >
                    <CalendarDays />
                    <div>
                      <Link to={item.interview_type === "ONLINE_ASSESSMENT" ? `/candidate/assessments/${item.id}` : item.interview_type === "AI_SCREENING" ? `/candidate/interviews/${item.id}` : `/candidate/applications/${item.application_id}`}><strong>
                        {item.interview_type === "AI_SCREENING"
                          ? "First-round AI pre-screening"
                          : item.interview_type === "ONLINE_ASSESSMENT" ? "Online assessment"
                          : `${item.configuration?.round ? `Round ${String(item.configuration.round)} · ` : ""}${label(item.interview_type)} interview`}
                      </strong></Link>
                      <span>{item.job_title}</span>
                      <span><strong>Date and time:</strong> {item.scheduled_at ? formatDate(item.scheduled_at) : "To be confirmed"}</span>
                      {typeof item.configuration?.interview_format === "string" && <span><strong>Format:</strong> {item.configuration.interview_format === "FACE_TO_FACE" ? `Face to face · ${String(item.configuration.location_address || "")}` : "Online"}</span>}
                      {typeof item.configuration?.meeting_link === "string" && item.configuration.meeting_link && <>
                        <span className="candidate-meeting-url"><strong>{item.configuration.interview_format === "FACE_TO_FACE" ? "Location link:" : "Meeting link:"}</strong> {item.configuration.meeting_link}</span>
                        <a className="candidate-btn primary candidate-interview-action" href={item.configuration.meeting_link} target="_blank" rel="noreferrer">{item.configuration.interview_format === "FACE_TO_FACE" ? "Open location" : "Open meeting"}</a>
                      </>}
                      {typeof item.configuration?.contact_person === "string" && item.configuration.contact_person && <span>Contact: {item.configuration.contact_person}{item.configuration.contact_phone ? ` · ${String(item.configuration.contact_phone)}` : ""}</span>}
                      {item.instructions && <span>{item.instructions}</span>}
                      {item.interview_type === "ONLINE_ASSESSMENT" && <AssessmentAction interview={item} />}
                      {!["AI_SCREENING", "ONLINE_ASSESSMENT"].includes(item.interview_type) && item.scheduled_at && <button className="candidate-btn secondary candidate-interview-action" onClick={() => window.open(candidateCalendarUrl(item), "_blank", "noopener,noreferrer")}>Add to Google Calendar</button>}
                    </div>
                    <CandidateStatus value={item.status} />
                  </article>
                ))
              ) : (
                <p>No interviews scheduled.</p>
              )}
            </section>
            <section>
              <h2>Offers</h2>
              {state.data.offers.length ? (
                state.data.offers.map((item) => (
                  <Link className="candidate-event-row" to={`/candidate/offers/${item.id}`} key={item.id}>
                    <FileText />
                    <div>
                      <strong>{item.job_title}</strong>
                      <span>
                        Review and sign by {item.expires_at ? formatDate(item.expires_at) : "the stated expiry date"}.
                      </span>
                    </div>
                    <CandidateStatus value={item.status} />
                  </Link>
                ))
              ) : (
                <p>No offer updates.</p>
              )}
            </section>
            <section>
              <h2>Joining</h2>
              {state.data.joining.length ? (
                state.data.joining.map((item) => (
                  <article className="candidate-event-row" key={item.id}>
                    <BriefcaseBusiness />
                    <div>
                      <strong>{item.job_title}</strong>
                      <span>
                        {item.location} · {formatDate(item.joining_date)}
                      </span>
                    </div>
                    <CandidateStatus value={item.status} />
                  </article>
                ))
              ) : (
                <p>No joining events.</p>
              )}
            </section>
          </div>
        )}
      </CandidateState>
    </section>
  );
}

export function CandidateProfilePage() {
  const state = useLoad<CandidateProfile>(getProfile);
  const dashboard = useLoad<CandidateDashboard>(getCandidateDashboard);
  const [params] = useSearchParams();
  const jobId = params.get("apply");
  const step = params.get("step");
  const [editing, setEditing] = useState(step === "edit" || (Boolean(jobId) && step !== "resume"));
  const loaded = Boolean(state.data && dashboard.data);
  useEffect(() => {
    if (loaded && step === "resume") document.getElementById("profile-resume")?.scrollIntoView({block:"center"});
  }, [loaded, step]);
  return (
    <section>
      <CandidateState
        loading={state.loading || dashboard.loading}
        error={state.error || dashboard.error}
        empty={!state.data || !dashboard.data}
        onRetry={() => {
          void state.load();
          void dashboard.load();
        }}
      >
        {state.data && dashboard.data && (
          <>
            <ProfileHero
              profile={state.data}
              completion={dashboard.data.profile_completion}
            />
            {state.data.missing_application_fields.length > 0 && (
              <section className="candidate-card">
                <h2>Complete your profile before applying</h2>
                <ProfileChecklist missing={state.data.missing_application_fields} />
                {state.data.missing_application_fields.includes("resume") && <a className="candidate-text-link" href="#profile-resume">Go to resume upload</a>}
              </section>
            )}
            <div className="candidate-profile-actions">
              <button
                className="candidate-btn primary"
                onClick={() => setEditing(true)}
              >
                <Pencil />
                Edit profile
              </button>
              {jobId ? <Link className="candidate-btn secondary" to={`/candidate/apply/${encodeURIComponent(jobId)}`}>Return to application</Link>
                : <Link className="candidate-btn secondary" to="/careers/openings">Browse open positions</Link>}
            </div>
            <ProfileSummary profile={state.data} />
            <ResumePanel profile={state.data} onChanged={state.load} />
            {editing && (
              <ProfileEditor
                profile={state.data}
                onClose={() => setEditing(false)}
                onSaved={(profile) => {
                  state.setData(profile);
                  setEditing(false);
                  void dashboard.load();
                }}
              />
            )}
          </>
        )}
      </CandidateState>
    </section>
  );
}

function ProfileSummary({ profile }: { profile: CandidateProfile }) {
  return (
    <div className="candidate-profile-sections">
      <section className="candidate-card">
        <h2>Professional profile</h2>
        <dl className="candidate-profile-dl">
          <div>
            <dt>Current role</dt>
            <dd>{profile.current_role || "Not provided"}</dd>
          </div>
          <div>
            <dt>Experience level</dt>
            <dd>
              {profile.experience_type === "FRESHER"
                ? "Fresher"
                : profile.experience_type === "EXPERIENCED"
                  ? `${profile.years_of_experience ?? 0} years total · ${profile.relevant_years_experience ?? 0} years relevant`
                  : "Not provided"}
            </dd>
          </div>
          {profile.experience_type === "EXPERIENCED" && <div className="wide"><dt>Relevant work experience</dt><dd>{profile.relevant_experience_summary || "Not provided"}</dd></div>}
          <div className="wide">
            <dt>Summary</dt>
            <dd>{profile.professional_summary || "Not provided"}</dd>
          </div>
        </dl>
        <div className="candidate-chips">
          {profile.skills.length ? (
            profile.skills.map((skill) => <span key={skill}>{skill}</span>)
          ) : (
            <p>No skills added.</p>
          )}
        </div>
      </section>
      <section className="candidate-card">
        <h2>Current address</h2>
        <p>
          {[
            profile.address_line1,
            profile.address_line2,
            profile.city,
            profile.state,
            profile.postal_code,
            profile.country,
          ]
            .filter(Boolean)
            .join(", ") || "Not provided"}
        </p>
        <small>Used as your current contact address.</small>
      </section>
      <section className="candidate-card">
        <h2>Permanent address (Aadhaar)</h2>
        <p>{[
          profile.permanent_address_line1,
          profile.permanent_address_line2,
          profile.permanent_city,
          profile.permanent_state,
          profile.permanent_postal_code,
          profile.permanent_country,
        ].filter(Boolean).join(", ") || "Not provided"}</p>
      </section>
      <section className="candidate-card">
        <h2>Identity documents</h2>
        <dl className="candidate-profile-dl">
          <div><dt>Aadhaar</dt><dd>{profile.aadhaar_number ? `•••• •••• ${profile.aadhaar_number.slice(-4)}` : "Not provided"}</dd></div>
          <div><dt>PAN</dt><dd>{profile.pan_number ? `••••••${profile.pan_number.slice(-4)}` : "Not provided"}</dd></div>
          <div><dt>Passport</dt><dd>{profile.passport_available ? `Available${profile.passport_number ? ` · •••••${profile.passport_number.slice(-3)}` : " · number not provided"}` : "Not available"}</dd></div>
        </dl>
        <small>Identity numbers are masked in this profile view. You can update them using Edit profile.</small>
      </section>
      <section className="candidate-card">
        <h2>Work experience</h2>
        {profile.experience.length ? (
          profile.experience.map((row, index) => (
            <HistoryRow
              key={String(row.id || index)}
              row={row}
              title={String(row.role || "Role")}
              subtitle={String(row.company || "")}
            />
          ))
        ) : (
          <p>No experience added.</p>
        )}
      </section>
      <section className="candidate-card">
        <h2>Education</h2>
        {profile.education.length ? (
          profile.education.map((row, index) => (
            <HistoryRow
              key={String(row.id || index)}
              row={row}
              title={String(row.degree || "Education")}
              subtitle={String(row.institution || "")}
            />
          ))
        ) : (
          <p>No education added.</p>
        )}
      </section>
    </div>
  );
}
function HistoryRow({
  row,
  title,
  subtitle,
}: {
  row: Record<string, string>;
  title: string;
  subtitle: string;
}) {
  return (
    <article className="candidate-history-row">
      <strong>{title}</strong>
      <span>{subtitle}</span>
      <small>
        {[row.start_date, row.end_date || row.year, row.location]
          .filter(Boolean)
          .join(" · ")}
      </small>
      {row.description && <p>{row.description}</p>}
    </article>
  );
}

function ProfileEditor({
  profile,
  onClose,
  onSaved,
}: {
  profile: CandidateProfile;
  onClose: () => void;
  onSaved: (profile: CandidateProfile) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(profile);
  const { user } = useCandidateAuth();
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [contactError, setContactError] = useState("");
  const changed = draft.email.trim() !== profile.email && draft.email.trim() !== user?.email;
  async function sendCode() {
    setSending(true);
    setContactError("");
    try {
      const result = await requestContactCode(draft.email.trim());
      setChallenge(result.challenge);
      setCode("");
    } catch (reason) {
      setContactError(reason instanceof Error ? reason.message : "Could not send the code.");
    } finally { setSending(false); }
  }
  const [attempted, setAttempted] = useState(false);
  const [skill, setSkill] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const modal = dialog.current!;
    const viewport = window.visualViewport;
    const fitViewport = () => {
      if (!viewport || viewport.scale !== 1) return;
      modal.style.setProperty("--editor-height", `${viewport.height}px`);
      modal.style.setProperty("--editor-top", `${viewport.offsetTop}px`);
    };
    fitViewport();
    modal.showModal();
    viewport?.addEventListener("resize", fitViewport);
    viewport?.addEventListener("scroll", fitViewport);
    return () => {
      viewport?.removeEventListener("resize", fitViewport);
      viewport?.removeEventListener("scroll", fitViewport);
      modal.close();
    };
  }, []);
  const set = (key: keyof CandidateProfile, value: unknown) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const updateRow = (
    kind: "experience" | "education",
    index: number,
    key: string,
    value: string,
  ) =>
    set(
      kind,
      draft[kind].map((row, i) =>
        i === index ? { ...row, [key]: value } : row,
      ),
    );
  const addRow = (kind: "experience" | "education") =>
    set(kind, [
      ...draft[kind],
      kind === "experience"
        ? {
            company: "",
            role: "",
            start_date: "",
            end_date: "",
            location: "",
            description: "",
          }
        : { degree: "", institution: "", year: "", major: "", country: "" },
    ]);
  const removeRow = (kind: "experience" | "education", index: number) =>
    set(
      kind,
      draft[kind].filter((_, i) => i !== index),
    );
  const needsWork = draft.experience_type === "EXPERIENCED" && !draft.experience.length;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (changed && !challenge) {
      setContactError("Send a code to verify your new contact email.");
      dialog.current?.querySelector<HTMLInputElement>('input[type="email"]')?.focus();
      return;
    }
    if (needsWork || !draft.education.length || (!draft.skills.length && !skill.trim())) {
      setError("Add the missing entries highlighted below.");
      dialog.current?.querySelector<HTMLElement>(".candidate-field-error")?.scrollIntoView({ block: "center" });
      return;
    }
    setSaving(true);
    setError("");
    try {
      onSaved(
        await updateProfile({
          name: draft.name,
          email: draft.email.trim(),
          email_code: changed ? code : undefined,
          email_challenge: changed ? challenge : undefined,
          phone: draft.phone,
          location: draft.location,
          address_line1: draft.address_line1,
          address_line2: draft.address_line2,
          city: draft.city,
          state: draft.state,
          postal_code: draft.postal_code,
          country: draft.country,
          permanent_address_line1: draft.permanent_address_line1,
          permanent_address_line2: draft.permanent_address_line2,
          permanent_city: draft.permanent_city,
          permanent_state: draft.permanent_state,
          permanent_postal_code: draft.permanent_postal_code,
          permanent_country: draft.permanent_country,
          aadhaar_number: draft.aadhaar_number,
          pan_number: draft.pan_number,
          passport_available: draft.passport_available,
          passport_number: draft.passport_available ? draft.passport_number : "",
          current_role: draft.current_role,
          years_of_experience: draft.years_of_experience,
          experience_type: draft.experience_type,
          relevant_years_experience: draft.relevant_years_experience,
          relevant_experience_summary: draft.relevant_experience_summary,
          professional_summary: draft.professional_summary,
          skills: skill.trim() ? [...draft.skills, skill.trim()] : draft.skills,
          experience: draft.experience,
          education: draft.education,
          linkedin_url: draft.linkedin_url,
          portfolio_url: draft.portfolio_url,
        }),
      );
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Unable to save profile.";
      if (changed && message.includes("verification code")) {
        setContactError(message);
        dialog.current?.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]')?.select();
      } else {
        setError(message);
        dialog.current?.querySelector("form")?.scrollTo({top: 0});
      }
    } finally {
      setSaving(false);
    }
  };
  return (
    <dialog
      className="candidate-profile-modal"
      aria-labelledby="profile-editor-title"
      ref={dialog}
      onCancel={onClose}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      }}
    >
        <header>
          <div>
            <p className="candidate-kicker">Candidate profile</p>
            <h2 id="profile-editor-title">Edit profile</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </header>
        <CandidateForm id="candidate-profile-form" onSubmitCapture={() => setAttempted(true)} onSubmit={save}>
          <p className="profile-editor-note">Fields marked * are required. Read our <Link to="/privacy-policy" target="_blank" rel="noopener" className="underline">privacy policy</Link> before saving.</p>
          {error && (
            <p className="candidate-form-error" role="alert">
              {error}
            </p>
          )}
          <ProfileFields draft={draft} set={set} emailField={<div className="wide candidate-contact-email">
            <label>Contact email
              <input type="email" required maxLength={254} disabled={sending} value={draft.email} onChange={e => {
                set("email", e.target.value); setChallenge(""); setContactError(""); setCode("");
              }} />
            </label>
            <small>Your sign-in email stays {user?.email}.</small>
            {changed && <button type="button" className="candidate-btn secondary" disabled={sending || saving} onClick={sendCode}>
              {sending ? "Sending..." : challenge ? "Resend code" : "Send verification code"}
            </button>}
            {changed && challenge && <label>Enter the six-digit code sent to your new email
              <input required pattern="[0-9]{6}" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={e => { setContactError(""); setCode(e.target.value.replace(/\D/g,"")); }} />
            </label>}
            {contactError && <p role="alert" className="candidate-field-error">{contactError}</p>}
          </div>} />
          <EditorSection title="Skills">
            {attempted && !draft.skills.length && !skill.trim() && <p role="alert" className="candidate-field-error">Add at least one skill.</p>}
            <div className="candidate-skill-editor">
              <div className="candidate-chips">
                {draft.skills.map((item) => (
                  <button
                    type="button"
                    key={item}
                    onClick={() =>
                      set(
                        "skills",
                        draft.skills.filter((x) => x !== item),
                      )
                    }
                  >
                    {item}
                    <X />
                  </button>
                ))}
              </div>
              <div className="candidate-inline-add">
                <input
                  value={skill}
                  onChange={(e) => setSkill(e.target.value)}
                  placeholder="Add a skill"
                />
                <button
                  type="button"
                  className="candidate-btn secondary"
                  onClick={() => {
                    const value = skill.trim();
                    if (
                      value &&
                      !draft.skills.some(
                        (x) => x.toLowerCase() === value.toLowerCase(),
                      )
                    )
                      set("skills", [...draft.skills, value]);
                    setSkill("");
                  }}
                >
                  <Plus />
                  Add
                </button>
              </div>
            </div>
          </EditorSection>
          <EditorSection
            title="Work experience"
            action={() => addRow("experience")}
          >
            {attempted && needsWork && <p role="alert" className="candidate-field-error">Add your work experience.</p>}
            {draft.experience.map((row, index) => (
              <HistoryEditor
                key={index}
                kind="experience"
                row={row}
                onChange={(key, value) =>
                  updateRow("experience", index, key, value)
                }
                onRemove={() => removeRow("experience", index)}
              />
            ))}
          </EditorSection>
          <EditorSection title="Education" action={() => addRow("education")}>
            {attempted && !draft.education.length && <p role="alert" className="candidate-field-error">Add your education.</p>}
            {draft.education.map((row, index) => (
              <HistoryEditor
                key={index}
                kind="education"
                row={row}
                onChange={(key, value) =>
                  updateRow("education", index, key, value)
                }
                onRemove={() => removeRow("education", index)}
              />
            ))}
          </EditorSection>
        </CandidateForm>
        <footer>
            <button
              type="button"
              className="candidate-btn secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button type="submit" form="candidate-profile-form" className="candidate-btn primary" disabled={saving || sending}>
              {saving ? "Saving…" : "Save profile"}
            </button>
        </footer>
    </dialog>
  );
}
function EditorSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="candidate-editor-section">
      <div className="candidate-section-title">
        <h3>{title}</h3>
        {action && (
          <button type="button" onClick={action}>
            <Plus />
            Add
          </button>
        )}
      </div>
      {children}
    </section>
  );
}
const isIndia = (country: string) => ["india", "ind", "in"].includes((country || "").trim().toLowerCase());

function ProfileFields({
  emailField,
  draft,
  set,
}: {
  emailField: React.ReactNode;
  draft: CandidateProfile;
  set: (key: keyof CandidateProfile, value: unknown) => void;
}) {
  return (
    <>
      <EditorSection title="Contact and professional information">
        <div className="candidate-editor-grid">
          <label>
            Full name
            <input
              required
              maxLength={200} minLength={2} pattern=".*[^ ].*[^ ].*" title="Enter at least two characters." value={draft.name}
              onChange={(e) => set("name", e.target.value)}
            />
          </label>
          {emailField}
          <label>
            Mobile number
            <input
              type="tel"
              required
              pattern="[+]?[0-9]{7,15}" title="Enter 7 to 15 digits, optionally starting with +." value={draft.phone}
              onChange={(e) => set("phone", e.target.value.replace(/[ ()-]/g, ""))}
            />
          </label>
          <label>
            Location
            <input
              required maxLength={160} value={draft.location}
              onChange={(e) => set("location", e.target.value)}
            />
          </label>
          <label>
            Experience level
            <select required value={draft.experience_type} onChange={(e) => {
              const level = e.target.value as CandidateProfile["experience_type"];
              set("experience_type", level);
              if (level === "FRESHER") {
                set("years_of_experience", null);
                set("relevant_years_experience", null);
                set("relevant_experience_summary", "");
              }
            }}>
              <option value="">Choose experience level</option>
              <option value="FRESHER">Fresher</option>
              <option value="EXPERIENCED">Experienced</option>
            </select>
          </label>
          <label>
            Current role
            <input
              required={draft.experience_type === "EXPERIENCED"} maxLength={160} value={draft.current_role}
              onChange={(e) => set("current_role", e.target.value)}
            />
          </label>
          {draft.experience_type === "EXPERIENCED" && <>
            <label>
              Total years of experience
              <input type="number" required min="0" max="70" step=".5" value={draft.years_of_experience ?? ""} onChange={(e) => set("years_of_experience", e.target.value ? Number(e.target.value) : null)} />
            </label>
            <label>
              Relevant years of experience
              <input type="number" required min="0" max={draft.years_of_experience ?? 70} step=".5" value={draft.relevant_years_experience ?? ""} onChange={(e) => set("relevant_years_experience", e.target.value ? Number(e.target.value) : null)} />
            </label>
            <label className="wide">
              Work experience relevant to this role
              <textarea rows={4} required value={draft.relevant_experience_summary} onChange={(e) => set("relevant_experience_summary", e.target.value)} placeholder="Summarize your relevant responsibilities, skills and outcomes." />
            </label>
          </>}
          <label className="wide">
            Professional summary
            <textarea
              rows={4}
              required
              value={draft.professional_summary}
              onChange={(e) => set("professional_summary", e.target.value)}
            />
          </label>
          <label>
            LinkedIn URL
            <input
              type="url"
              pattern="https?://.+" title="Use a URL starting with https:// or http://." maxLength={200} value={draft.linkedin_url}
              onChange={(e) => set("linkedin_url", e.target.value)}
            />
          </label>
          <label>
            Portfolio URL
            <input
              type="url"
              pattern="https?://.+" title="Use a URL starting with https:// or http://." maxLength={200} value={draft.portfolio_url}
              onChange={(e) => set("portfolio_url", e.target.value)}
            />
          </label>
        </div>
      </EditorSection>
      <EditorSection title="Current address">
        <div className="candidate-editor-grid">
          <label className="wide">
            Address line 1
            <input
              autoComplete="address-line1"
              required
              maxLength={255} value={draft.address_line1}
              onChange={(e) => set("address_line1", e.target.value)}
            />
          </label>
          <label className="wide">
            Address line 2
            <input
              autoComplete="address-line2"
              maxLength={255} value={draft.address_line2}
              onChange={(e) => set("address_line2", e.target.value)}
            />
          </label>
          <label>
            City
            <input
              autoComplete="address-level2"
              required
              maxLength={120} value={draft.city}
              onChange={(e) => set("city", e.target.value)}
            />
          </label>
          <label>
            State / province
            <input
              autoComplete="address-level1"
              required
              maxLength={120} value={draft.state}
              onChange={(e) => set("state", e.target.value)}
            />
          </label>
          <label>
            Postal code
            <input
              autoComplete="postal-code"
              required
              pattern={isIndia(draft.country) ? "[1-9][0-9]{5}" : undefined} title="Enter a six-digit PIN code." maxLength={24} value={draft.postal_code}
              onChange={(e) => set("postal_code", e.target.value)}
            />
          </label>
          <label>
            Country
            <input
              autoComplete="country-name"
              required
              maxLength={120} value={draft.country}
              onChange={(e) => set("country", e.target.value)}
            />
          </label>
        </div>
      </EditorSection>
      <EditorSection title="Permanent address">
        <button type="button" className="candidate-btn secondary" onClick={() => {
          for (const key of ["address_line1", "address_line2", "city", "state", "postal_code", "country"] as const)
            set(`permanent_${key}`, draft[key]);
        }}>Copy current address</button>
        <div className="candidate-editor-grid">
          <label className="wide">
            Address line 1
            <input maxLength={255} required value={draft.permanent_address_line1} onChange={(e) => set("permanent_address_line1", e.target.value)} />
          </label>
          <label className="wide">
            Address line 2
            <input maxLength={255} value={draft.permanent_address_line2} onChange={(e) => set("permanent_address_line2", e.target.value)} />
          </label>
          <label>City<input maxLength={120} required value={draft.permanent_city} onChange={(e) => set("permanent_city", e.target.value)} /></label>
          <label>State / province<input maxLength={120} required value={draft.permanent_state} onChange={(e) => set("permanent_state", e.target.value)} /></label>
          <label>Postal code<input maxLength={24} required pattern={isIndia(draft.permanent_country) ? "[1-9][0-9]{5}" : undefined} title="Enter a six-digit PIN code." value={draft.permanent_postal_code} onChange={(e) => set("permanent_postal_code", e.target.value)} /></label>
          <label>Country<input maxLength={120} required value={draft.permanent_country} onChange={(e) => set("permanent_country", e.target.value)} /></label>
        </div>
      </EditorSection>
      <EditorSection title="Identity information">
        <p>{isIndia(draft.country) ? "Aadhaar and PAN are required for candidates based in India." : "Aadhaar and PAN are optional outside India."}</p>
        <div className="candidate-editor-grid">
          <label>
            Aadhaar number
            <input inputMode="numeric" autoComplete="off" maxLength={12} pattern="[0-9]{12}" title="Enter a 12-digit Aadhaar number." required={isIndia(draft.country)} value={draft.aadhaar_number} onChange={(e) => set("aadhaar_number", e.target.value)} />
          </label>
          <label>
            PAN number
            <input autoComplete="off" maxLength={10} pattern="[A-Z]{5}[0-9]{4}[A-Z]" title="Enter a PAN like ABCDE1234F." required={isIndia(draft.country)} value={draft.pan_number} onChange={(e) => set("pan_number", e.target.value.toUpperCase())} />
          </label>
          <label className="candidate-checkbox-field">
            <input type="checkbox" checked={draft.passport_available} onChange={(e) => set("passport_available", e.target.checked)} />
            I have a valid passport
          </label>
          {draft.passport_available && (
            <label>
              Passport number
              <input autoComplete="off" required maxLength={20} value={draft.passport_number} onChange={(e) => set("passport_number", e.target.value.toUpperCase())} />
            </label>
          )}
        </div>
      </EditorSection>
    </>
  );
}
function HistoryEditor({
  kind,
  row,
  onChange,
  onRemove,
}: {
  kind: "experience" | "education";
  row: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onRemove: () => void;
}) {
  const fields =
    kind === "experience"
      ? [
          ["company", "Employer"],
          ["role", "Job title"],
          ["start_date", "Start date"],
          ["end_date", "End date"],
          ["location", "Location"],
          ["description", "Responsibilities"],
        ]
      : [
          ["degree", "Degree"],
          ["institution", "School or institution"],
          ["major", "Major"],
          ["year", "Graduation year"],
          ["country", "Country"],
        ];
  return (
    <div className="candidate-history-editor">
      {fields.map(([key, text]) => (
        <label key={key} className={key === "description" ? "wide" : ""}>
          {text}
          {key === "description" ? (
            <textarea
              rows={3}
              value={row[key] || ""}
              onChange={(e) => onChange(key, e.target.value)}
            />
          ) : (
            <input
              required={["company", "role", "degree", "institution"].includes(
                key,
              )}
              value={row[key] || ""}
              onChange={(e) => onChange(key, e.target.value)}
            />
          )}
        </label>
      ))}
      <button type="button" className="candidate-remove-row" onClick={onRemove}>
        <Trash2 />
        Remove
      </button>
    </div>
  );
}

function ResumePanel({
  profile,
  onChanged,
}: {
  profile: CandidateProfile;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const upload = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setMessage("");
    try {
      const request = await requestResumeUpload(file);
      await uploadResumeObject(request, file);
      await completeResumeUpload(request.document_id);
      await onChanged();
      setMessage("Résumé uploaded successfully.");
    } catch (reason) {
      setMessage(
        reason instanceof Error ? reason.message : "Unable to upload résumé.",
      );
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm("Remove your stored résumé?")) return;
    setBusy(true);
    try {
      await deleteResume();
      await onChanged();
      setMessage("Résumé removed.");
    } catch (reason) {
      setMessage(
        reason instanceof Error ? reason.message : "Unable to remove résumé.",
      );
    } finally {
      setBusy(false);
    }
  };
  const exists = Object.keys(profile.resume_metadata).length > 0;
  return (
    <section id="profile-resume" className="candidate-card candidate-resume-panel">
      <div>
        <p className="candidate-kicker">Supporting document</p>
        <h2>Résumé</h2>
        <p>
          {exists
            ? String(profile.resume_metadata.file_name || "Résumé on file")
            : "Upload a PDF, DOC, or DOCX file up to 10 MB."}
        </p>
        {message && <span role="status">{message}</span>}
      </div>
      <div>
        {exists && <PrivateFileActions load={getResumeDownload} buttonClass="candidate-btn secondary" mimeType={String(profile.resume_metadata.mime_type ?? "")} disabled={busy} />}
        <label className="candidate-btn primary">
          <Upload />
          {busy ? "Working…" : exists ? "Upload new résumé" : "Upload résumé"}
          <input
            type="file"
            hidden
            disabled={busy}
            accept=".pdf,.doc,.docx"
            onChange={(e) => void upload(e.target.files?.[0])}
          />
        </label>
        {exists && (
          <button
            className="candidate-btn danger"
            disabled={busy}
            onClick={() => void remove()}
          >
            <Trash2 />
            Remove
          </button>
        )}
      </div>
    </section>
  );
}
const bgvUploadTypes: { type: BgvDocumentType; title: string }[] = [
  { type: "AADHAAR", title: "Aadhaar card" },
  { type: "PAN", title: "PAN card" },
  { type: "TENTH_CERTIFICATE", title: "10th certificate" },
  { type: "TWELFTH_CERTIFICATE", title: "12th certificate" },
  { type: "DEGREE_CERTIFICATE", title: "Degree certificate" },
  { type: "ADDRESS_PROOF", title: "Address proof" },
  { type: "IDENTITY", title: "Other identity document" },
  { type: "EDUCATION", title: "Other education document" },
  { type: "EXPERIENCE", title: "Experience document" },
  { type: "OTHER", title: "Other requested document" },
];

function BgvPanel({ dashboard }: { dashboard: CandidateDashboard }) {
  const documents = useLoad(listDocuments);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const completed = dashboard.bgv_status === "COMPLETED";
  const rows = documents.data?.results || [];

  const upload = async (file: File | undefined, documentType: BgvDocumentType) => {
    if (!file) return;
    setBusy(true);
    setMessage("");
    try {
      const request = await requestBgvDocumentUpload(file, documentType);
      await uploadBgvDocumentObject(request, file);
      await completeBgvDocumentUpload(request.document_id);
      await documents.load();
      setMessage("Document uploaded successfully. The recruitment team will review your documents before releasing an offer.");
    } catch (reason) {
      setMessage(
        reason instanceof Error ? reason.message : "Unable to upload document.",
      );
    } finally {
      setBusy(false);
    }
  };
  const remove = async (document: CandidateDocument) => {
    if (!window.confirm(`Remove ${document.file_name}?`)) return;
    setBusy(true);
    try {
      await deleteBgvDocument(document.id);
      await documents.load();
      setMessage("Document removed.");
    } catch (reason) {
      setMessage(
        reason instanceof Error ? reason.message : "Unable to remove document.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="candidate-card candidate-bgv-panel enabled">
      <div>
        <p className="candidate-kicker">Background verification</p>
        <h2>Documents</h2>
      </div>
      <CandidateStatus value={dashboard.bgv_status || "REQUESTED"} />
      <p>
        Upload each requested document in its own section. Add your Aadhaar card, PAN card, education certificates, and any other requested files. For
        questions, contact{" "}
        <a href={`mailto:${dashboard.recruitment_email}`}>
          {dashboard.recruitment_email}
        </a>
        .
      </p>
      {message && <p role="status">{message}</p>}
      <p>Upload only requested documents. Ask recruitment about an alternative or masked copy before sharing an identity document. <Link to="/privacy-policy" target="_blank" rel="noopener" className="underline">How we use your documents</Link></p>
      <Link className="candidate-btn secondary" to="/candidate/offers">Check offer status</Link>
      {documents.loading && <p>Loading documents…</p>}
      {documents.error && <p role="alert">{documents.error}</p>}
      <div className="candidate-bgv-upload-grid">
        {bgvUploadTypes.map(({ type, title }) => {
          const matchingDocuments = rows.filter((document) => document.document_type === type);
          return <article key={type} className="candidate-bgv-upload-card">
            <header><div><strong>{title}</strong><span>{matchingDocuments.length ? `${matchingDocuments.length} file${matchingDocuments.length === 1 ? "" : "s"} uploaded` : "No file uploaded"}</span></div></header>
            {matchingDocuments.map((document) => <div key={document.id} className="candidate-document-row">
              <FileText />
              <div><strong>{document.file_name}</strong><span>{label(document.upload_status)}{document.uploaded_at ? ` · ${formatDate(document.uploaded_at)}` : ""}</span></div>
              {document.upload_status !== "PENDING" && <PrivateFileActions load={(preview) => getBgvDocumentDownload(document.id, preview)} buttonClass="candidate-btn secondary" mimeType={document.mime_type} disabled={busy} />}
              {!completed && <button type="button" className="candidate-btn danger" disabled={busy} onClick={() => void remove(document)}><Trash2 />Remove</button>}
            </div>)}
            {!completed && <label className="candidate-btn primary">
              <Upload />{busy ? "Uploading…" : matchingDocuments.length ? "Upload another" : "Upload file"}
              <input type="file" hidden disabled={busy} accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void upload(file, type); }} />
            </label>}
          </article>;
        })}
      </div>
      <small className="candidate-bgv-file-note">PDF, JPG, PNG, DOC, or DOCX; maximum 10 MB per file.</small>
    </section>
  );
}

export function CandidateApplicationDetailPage() {
  const { id = "" } = useParams();
  const state = useLoad(() => getCandidateApplication(id));
  return (
    <section>
      {heading(
        "Application",
        state.data?.job_title || "Application detail",
        id,
      )}
      <CandidateState {...state} empty={!state.data} onRetry={state.load}>
        {state.data && (
          <>
            <HiringProgress status={state.data.current_status} />
            <article className="candidate-card candidate-current-update">
              <div>
                <p className="candidate-kicker">Current status</p>
                <CandidateStatus value={state.data.current_status} />
                <p>Applied {formatDate(state.data.applied_at)}</p>
              </div>
              {["SELECTED", "DOCUMENTS_REQUESTED", "DOCUMENTS_SUBMITTED", "BACKGROUND_VERIFICATION", "BGV_COMPLETED"].includes(state.data.current_status) &&
                <Link className="candidate-btn primary" to="/candidate/documents">View documents</Link>}
              {["OFFER_ISSUED", "OFFER_ACCEPTED", "JOINING_PROCESS"].includes(state.data.current_status) &&
                <Link className="candidate-btn primary" to="/candidate/offers">View offer letters</Link>}
            </article>
            {state.data.latest_interview?.interview_type === "AI_SCREENING" &&
              ["READY", "SCHEDULED", "CREATED", "IN_PROGRESS"].includes(
                state.data.latest_interview.status,
              ) && (
                <section className="candidate-card candidate-screening-callout">
                  <div>
                    <p className="candidate-kicker">First round</p>
                    <h2>AI pre-screening</h2>
                    <p>
                      Complete the role-related questions for human recruiter
                      review.
                    </p>
                  </div>
                  <Link
                    className="candidate-btn primary"
                    to={`/candidate/interviews/${state.data.latest_interview.id}`}
                  >
                    {state.data.latest_interview.status === "IN_PROGRESS"
                      ? "Continue screening"
                      : "Start screening"}
                  </Link>
                </section>
              )}
            <section className="candidate-card">
              <h2>Application updates</h2>
              {state.data.status_history.length ? (
                <ol className="candidate-timeline">
                  {[...state.data.status_history].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).map((item, index) => (
                    <li key={`${item.new_status}-${item.timestamp}-${index}`} className={index === 0 ? "current" : ""}>
                      <strong>{label(item.new_status)}</strong>
                      <time dateTime={item.timestamp}>{formatDate(item.timestamp)}</time>
                      {item.reason && <p>{item.reason}</p>}
                    </li>
                  ))}
                </ol>
              ) : <p>No status changes yet.</p>}
            </section>
            <section className="candidate-card">
              <h2>Interview details</h2>
              {state.data.interviews.length ? (
                <ol className="candidate-timeline candidate-interview-timeline">
                  {state.data.interviews.map((interview) => {
                    const { configuration, scheduled_at, status, interview_type } = interview;
                    const faceToFace = configuration?.interview_format === "FACE_TO_FACE";
                    const meetingLink = typeof configuration?.meeting_link === "string" ? configuration.meeting_link : "";
                    const isAssessment = interview_type === "ONLINE_ASSESSMENT";
                    const calendarUrl = !isAssessment && interview_type !== "AI_SCREENING" && scheduled_at ? candidateCalendarUrl(interview) : "";
                    const title = interview_type === "AI_SCREENING" ? "AI pre-screen" :
                      isAssessment ? "Online assessment" : interview_type === "HR" ? "HR interview" : `${label(interview_type.toLowerCase())} interview`;
                    const marker = status === "COMPLETED" ? "complete" : status === "SCHEDULED" ? "current" : "";
                    return (
                      <li key={interview.id} className={marker}>
                        <div className="candidate-interview-heading">
                          <h3>{configuration?.round ? `Round ${String(configuration.round)} · ` : ""}{title}</h3>
                          <CandidateStatus value={status} />
                        </div>
                        {scheduled_at ? <time dateTime={scheduled_at}>{formatDate(scheduled_at)}</time> :
                          status === "SCHEDULED" && <p>Date and time to be confirmed</p>}
                        {!isAssessment && typeof configuration?.interview_format === "string" && (
                          <p>{faceToFace ? `Face to face${configuration.location_address ? ` · ${String(configuration.location_address)}` : ""}` : "Online interview"}</p>
                        )}
                        {typeof configuration?.contact_person === "string" && <p>Contact {configuration.contact_person}{configuration.contact_phone ? ` · ${String(configuration.contact_phone)}` : ""}</p>}
                        {interview.instructions && <p className="candidate-interview-instructions">{interview.instructions}</p>}
                        {isAssessment && <AssessmentAction interview={interview} />}
                        {(meetingLink || calendarUrl) && (
                          <div className="candidate-interview-actions">
                            {meetingLink && <a className="candidate-btn primary" href={meetingLink} target="_blank" rel="noreferrer">{faceToFace ? "Open location" : "Open meeting"}</a>}
                            {calendarUrl && <a className="candidate-btn secondary" href={calendarUrl} target="_blank" rel="noreferrer">Add to Google Calendar</a>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              ) : <p>Interview details will appear here when scheduled.</p>}
            </section>
          </>
        )}
      </CandidateState>
    </section>
  );
}
export function CandidateInterviewDetailPage() {
  return <CandidateInterviewRoomPage />;
}
export function CandidateInterviewsPage() {
  return <CandidateEventsPage />;
}
export function CandidateDocumentsPage() {
  const dashboard = useLoad(getCandidateDashboard);
  return (
    <section>
      {heading("Candidate documents", "Documents", "Upload requested documents securely and track their review status.")}
      <CandidateState {...dashboard} empty={!dashboard.data} onRetry={dashboard.load}>
        {dashboard.data && (dashboard.data.documents_enabled ? <BgvPanel dashboard={dashboard.data} /> : (
          <section className="candidate-card candidate-documents-locked">
            <FileText />
            <h2>Document upload is locked</h2>
            <p>The recruitment team unlocks uploads when your application is selected. You can then submit your Aadhaar card, PAN card, 12th marksheet or certificate, and degree certificate.</p>
            <p>When documents are requested, you can upload and track them here. We’ll also notify you by email.</p>
          </section>
        ))}
      </CandidateState>
    </section>
  );
}
export function CandidateBgvPage() {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate("/candidate/profile", { replace: true });
  }, [navigate]);
  return null;
}
export function CandidateOffersPage() {
  const state = useLoad(async () => {
    const [offers, applications, documents] = await Promise.all([listOffers(), listApplications(), listDocuments()]);
    return { offers: offers.results, applications: applications.results, documents: documents.results };
  });
  const locked = state.data?.applications.filter(app =>
    !state.data?.offers.some(offer => offer.application_id === app.id) &&
    !["REJECTED", "WITHDRAWN", "CANCELLED"].includes(app.current_status));
  return <section>
    {heading("Careers portal", "Offer letters", "Download your latest offer and return your signed copy here.")}
    <CandidateState {...state} empty={!state.data} onRetry={state.load}>
      {state.data?.offers.map(offer => <article key={offer.id} className="candidate-card candidate-offer-stage">
        <CandidateStatus value={offer.status} />
        <h2>{offer.letter_terms.role || offer.job_title}</h2>
        <p>{offer.letter_terms.reference} {offer.letter_terms.revision && " | Revision " + offer.letter_terms.revision}</p>
        <p>{offer.scan_uploaded_at ? "Signed PDF received." : offer.status === "ACCEPTED" ? "Offer accepted. You can also upload your signed PDF." : "Open the latest letter to review your offer."}</p>
        <Link className="candidate-btn primary" to={`/candidate/offers/${offer.id}`}>Open offer letter</Link>
      </article>)}
      {locked?.map(app => {
        const files = state.data?.documents.filter(file => file.application_id === app.id) ?? [];
        const uploaded = files.length ? files.every(file => ["UPLOADED", "REVIEWED"].includes(file.upload_status)) :
          ["DOCUMENTS_SUBMITTED", "BACKGROUND_VERIFICATION", "BGV_COMPLETED"].includes(app.current_status);
        return <article className="candidate-card candidate-offer-stage" key={app.id}>
          <h2>{app.job_title}</h2>
          <p>{uploaded ? "Your documents were uploaded successfully. The recruitment team will review them and notify you when your offer is released."
            : files.some(file => file.upload_status === "REJECTED") ? "Please replace the rejected documents before review."
            : ["SELECTED", "DOCUMENTS_REQUESTED"].includes(app.current_status) ? "Upload your requested documents for recruitment review."
            : "Document upload opens after selection. Your offer will appear here once released."}</p>
          {(["SELECTED", "DOCUMENTS_REQUESTED"].includes(app.current_status) || files.length > 0) && <Link to="/candidate/documents">View documents</Link>}
          <LockedOfferActions />
        </article>;
      })}
      {state.data && !state.data.offers.length && !locked?.length && <article className="candidate-card candidate-offer-stage">
        <p>Offer letters become available after selection, document review and release by the recruitment team.</p>
        <LockedOfferActions />
      </article>}
    </CandidateState>
  </section>;
}

function LockedOfferActions() {
  return <div className="candidate-offer-actions">
    <button className="candidate-btn secondary" disabled><LockKeyhole size={16} /> Download offer</button>
    <button className="candidate-btn secondary" disabled><LockKeyhole size={16} /> Upload signed offer</button>
  </div>;
}
const signingDate = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Kolkata",
});

export function CandidateOfferDetailPage() {
  const { id = "" } = useParams();
  const state = useLoad(() => getOffer(id));
  const [signedName, setSignedName] = useState("");
  const [signedPlace, setSignedPlace] = useState("");
  const [today, setToday] = useState(() => signingDate.format(new Date()));
  useEffect(() => {
    const refresh = () => setToday(signingDate.format(new Date()));
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  const readyToSign = Boolean(signedName.trim() && signedPlace.trim());
  const [scan, setScan] = useState<File>();
  const scanInput = useRef<HTMLInputElement>(null);
  const [scanError, setScanError] = useState("");
  const revision = state.data?.letter_terms.revision ?? 1;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const decide = async (decision: "accept" | "decline") => {
    setBusy(true); setMessage("");
    try { await decideOffer(id, decision, signedName, revision, signedPlace.trim()); await state.load(); setMessage(decision === "accept" ? "Offer accepted and signed." : "Offer declined."); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Unable to update the offer."); }
    finally { setBusy(false); }
  };
  const submitScan = async () => {
    if (!scan || busy) return;
    setScanError("");
    setBusy(true);
    setMessage("");
    try {
      await uploadSignedOffer(id, scan, signedName, revision, signedPlace.trim());
      setScan(undefined);
      await state.load();
      setMessage("Signed offer uploaded successfully and shared with the recruitment team.");
    } catch (reason) {
      setScanError(reason instanceof Error ? reason.message : "Could not upload your signed offer.");
    } finally { setBusy(false); }
  };
  return (
    <section>
      {heading(
        "Offer",
        revision > 1 ? "Revised offer " + revision : "Offer letter",
        "Download the latest letter, review the terms and sign online or upload a signed PDF.",
      )}
      <CandidateState {...state} empty={!state.data} onRetry={state.load}>
        {state.data && (
          <article className="candidate-card">
            <h2>{state.data.job_title}</h2>
            <p style={{ overflowWrap: "anywhere" }}>Senzoft Software Solutions Private Limited · CIN U62013TN2026PTC200833</p>
            <CandidateStatus value={state.data.status} />
            {state.data.letter_terms && "compensation" in state.data.letter_terms
              ? <OfferLetter letter={state.data.letter_terms as OfferLetterData} offerId={state.data.id} signedName={state.data.signed_name} />
              : <p>{state.data.offer_details}</p>}
            <p>Accept by {state.data.expires_at ? formatDate(state.data.expires_at) : "the expiry date"}.</p>
            {state.data.signed_name && <p>Signed by {state.data.signed_name}{state.data.accepted_at ? ` on ${signingDate.format(new Date(state.data.accepted_at))}` : ""}{state.data.signed_place && ` in ${state.data.signed_place}`}</p>}
            {message && <p role="status">{message}</p>}
            {["ISSUED", "VIEWED"].includes(state.data.status) && <>
              <p>Accepting records your name, signing date, place and offer version. <Link to="/privacy-policy" target="_blank" rel="noopener" className="underline">Privacy policy</Link> ? <Link to="/terms-of-use" target="_blank" rel="noopener" className="underline">Terms of use</Link></p>
              <label className="candidate-signature-field">
                Type your full legal name to sign
                <input type="text" autoComplete="name" required placeholder="Enter your full legal name"
                  value={signedName} maxLength={160} disabled={busy} onChange={(event) => setSignedName(event.target.value)} />
              </label>
              <div className="candidate-signing-details">
                <label className="candidate-signature-field">Date of signing (IST)
                  <input type="text" readOnly value={today} />
                </label>
                <label className="candidate-signature-field">Place of signing
                  <input type="text" required placeholder="Enter city or town" maxLength={60}
                    disabled={busy} value={signedPlace} onChange={event => setSignedPlace(event.target.value)} />
                </label>
              </div>
              <div className="candidate-offer-actions">
              <button className="candidate-btn primary" disabled={busy || !readyToSign} onClick={() => void decide("accept")}>{busy ? "Submitting…" : "Sign and accept offer"}</button>
              <button className="candidate-btn secondary" disabled={busy} onClick={() => void decide("decline")}>Decline offer</button>
              </div>
            </>}
            {state.data.scan_uploaded_at ? <p>Signed PDF received on {formatDate(state.data.scan_uploaded_at)}.</p> :
              ["ISSUED", "VIEWED", "ACCEPTED"].includes(state.data.status) && <section className="candidate-offer-stage signed-upload">
                <h3>Upload signed offer</h3>
                <p>Scan all signed pages into one PDF up to 3 MB. {state.data.status !== "ACCEPTED" && "Enter your full legal name and place of signing above. Uploading confirms your acceptance of this offer."}</p>
                <input ref={scanInput} hidden aria-label="Signed offer PDF" type="file" accept="application/pdf,.pdf" disabled={busy} onChange={event => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  event.target.value = "";
                  const invalid = !file.size || file.size > 3 * 1024 * 1024 || !/\.pdf$/i.test(file.name);
                  setScanError(invalid ? "Choose a non-empty PDF up to 3 MB." : "");
                  setScan(invalid ? undefined : file);
                }} />
                <button type="button" className={scan ? "candidate-btn secondary" : "candidate-btn primary"} disabled={busy} onClick={() => scanInput.current?.click()}>
                  <FileText size={18} /> {scan ? "Change PDF" : "Choose signed PDF"}
                </button>
                {scanError && <p role="alert">{scanError}</p>}
                {scan && <>
                  <p role="status">{scan.name} · {Math.ceil(scan.size / 1024)} KB</p>
                  {state.data.status !== "ACCEPTED" && !readyToSign && <p>Enter your name and place above to continue.</p>}
                  <button type="button" className="candidate-btn primary" disabled={busy || (state.data.status !== "ACCEPTED" && !readyToSign)} onClick={() => void submitScan()}>
                    <Upload size={16} /> {busy ? "Uploading…" : state.data.status === "ACCEPTED" ? "Upload signed offer" : "Upload and accept offer"}
                  </button>
                </>}
              </section>}
          </article>
        )}
      </CandidateState>
    </section>
  );
}
export function CandidateJoiningPage() {
  return <CandidateEventsPage />;
}
export function CandidateNotificationsPage() {
  const state = useLoad(() => listNotifications());
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState("");
  const [actionError, setActionError] = useState("");

  async function changePage(next: number) {
    setPending("page");
    setActionError("");
    try {
      state.setData(await listNotifications(next));
      setPage(next);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Unable to load updates.");
    } finally {
      setPending("");
    }
  }

  async function mark(item: CandidateNotification) {
    setPending(item.id);
    setActionError("");
    try {
      const updated = await markNotificationRead(item.id);
      state.setData((current) => current && {
        ...current,
        results: current.results.map((entry) => entry.id === updated.id ? updated : entry),
      });
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Unable to mark this update as read.");
    } finally {
      setPending("");
    }
  }

  return (
    <section>
      {heading("Candidate portal", "Updates", "See messages from the recruitment team and open the related application.")}
      {actionError && <p className="candidate-card" role="alert">{actionError}</p>}
      <CandidateState {...state} empty={!state.data?.results.length} emptyAction={<p>No updates yet.</p>} onRetry={state.load}>
        {state.data && (
          <>
            <div className="candidate-list">
              {state.data.results.map((item) => (
                <article className={`candidate-card notification ${item.is_read ? "read" : "unread"}`} key={item.id}>
                  <Bell aria-hidden="true" />
                  <div>
                    <div className="candidate-update-meta">
                      {!item.is_read && <strong>Unread</strong>}
                      <time dateTime={item.created_at}>{formatDate(item.created_at)}</time>
                    </div>
                    <h2>{item.title}</h2>
                    <p>{item.message || label(item.notification_type)}</p>
                    {(item.application_id || !item.is_read) && <div className="candidate-update-actions">
                      {item.assessment_id && <Link className="candidate-btn primary" to={`/candidate/assessments/${item.assessment_id}`}>Open assessment</Link>}
                      {item.application_id && <Link className="candidate-btn secondary" to={`/candidate/applications/${item.application_id}`}>View application</Link>}
                      {!item.is_read && <button type="button" className="candidate-btn secondary" disabled={Boolean(pending)} onClick={() => void mark(item)}>{pending === item.id ? "Saving..." : "Mark as read"}</button>}
                    </div>}
                  </div>
                </article>
              ))}
            </div>
            {(state.data.previous || state.data.next) && <nav className="candidate-update-actions candidate-update-pagination" aria-label="Update pages">
              <button className="candidate-btn secondary" disabled={!state.data.previous || Boolean(pending)} onClick={() => void changePage(page - 1)}>Previous</button>
              <span aria-live="polite">Page {page}</span>
              <button className="candidate-btn secondary" disabled={!state.data.next || Boolean(pending)} onClick={() => void changePage(page + 1)}>Next</button>
            </nav>}
          </>
        )}
      </CandidateState>
    </section>
  );
}
