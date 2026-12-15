import { fieldLabel } from "../ProfileGuide";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, FileUp } from "lucide-react";
import {
  completeResumeUpload,
  getProfile,
  getResumeDownload,
  listApplications,
  requestResumeUpload,
  submitApplication,
  uploadResumeObject,
  type CandidateApplication,
  type CandidateProfile,
} from "../../services/api/candidate";
import { getPublishedJob, submitPublicApplication, type ApiJob } from "../../services/api/jobs";
import { CandidateState, CandidateStatus, formatDate } from "../CandidateUI";

export default function CandidateApplyPage() {
  const { jobId = "" } = useParams();
  const navigate = useNavigate();
  const [job, setJob] = useState<ApiJob | null>(null);
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [existing, setExisting] = useState<CandidateApplication | null>(null);
  const [submitted, setSubmitted] = useState<CandidateApplication | null>(null);
  const [externalId, setExternalId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingResume, setUploadingResume] = useState(false);
  const [error, setError] = useState("");
  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [jobData, profileData, apps] = await Promise.all([
        getPublishedJob(jobId),
        getProfile(),
        listApplications(),
      ]);
      setJob(jobData);
      setProfile(profileData);
      setExisting(apps.results.find((app) => app.job === jobId) || null);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Unable to prepare application.",
      );
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, [jobId]);
  const missing = profile?.missing_application_fields?.filter(key => key !== "resume")
    .map(fieldLabel) ?? ["profile verification"];
  const resume = profile?.resume_metadata;
  const external = job?.source === "HRMS";
  const oversized = external && Number(resume?.file_size) > 3 * 1024 * 1024;
  const blocked = saving || uploadingResume || missing.length > 0 || !resume?.document_id || oversized;
  const submit = async () => {
    if (!profile || !job || blocked) return;
    setSaving(true);
    setError("");
    try {
      if (external) {
        const { download_url } = await getResumeDownload();
        const response = await fetch(download_url);
        if (!response.ok) throw new Error("Unable to open your resume. Please upload it again.");
        const blob = await response.blob();
        const result = await submitPublicApplication({
          job_id: job.id, candidate_name: profile.name, candidate_email: profile.email,
          candidate_phone: profile.phone, cover_letter: profile.professional_summary,
          linkedin_url: profile.linkedin_url, portfolio_url: profile.portfolio_url,
          current_role: profile.current_role, current_company: profile.experience[0]?.company || "",
          website: "", resume_url: "",
          resume_file: new File([blob], String(profile.resume_metadata.file_name), {
            type: String(profile.resume_metadata.mime_type || blob.type),
          }),
        });
        setExternalId(result.id);
      } else {
        setSubmitted(await submitApplication(jobId, profile.resume_metadata));
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Unable to submit application.",
      );
    } finally {
      setSaving(false);
    }
  };
  const uploadResume = async (file: File | undefined) => {
    if (!file || !profile || uploadingResume) return;
    setUploadingResume(true);
    setError("");
    try {
      const upload = await requestResumeUpload(file);
      await uploadResumeObject(upload, file);
      const resumeMetadata = await completeResumeUpload(upload.document_id);
      setProfile({ ...profile, resume_metadata: resumeMetadata });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to upload resume.");
    } finally {
      setUploadingResume(false);
    }
  };
  if (externalId) return (
    <article className="candidate-card submitted" role="status">
      <h1>Application submitted</h1>
      <p>{job?.title}</p>
      <p>Application ID: {externalId}</p>
      <Link className="candidate-btn primary" to="/candidate/dashboard">Back to dashboard</Link>
    </article>
  );
  if (submitted)
    return (
      <section>
        <header className="candidate-page-header">
          <p className="candidate-kicker">Application submitted successfully</p>
          <h1>{submitted.job_title}</h1>
          <p>
            Your application is recorded. Sign in to the Careers portal to check
            status updates and scheduled interviews.
          </p>
        </header>
        <article className="candidate-card submitted">
          <CheckCircle2 />
          <dl>
            <div>
              <dt>Job ID</dt>
              <dd>{submitted.job}</dd>
            </div>
            <div>
              <dt>Application ID</dt>
              <dd>{submitted.id}</dd>
            </div>
            <div>
              <dt>Submitted</dt>
              <dd>{formatDate(submitted.applied_at)}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                <CandidateStatus value={submitted.current_status} />
              </dd>
            </div>
          </dl>
          <div className="candidate-form-message">
            <strong>Confirmation sent</strong>
            <p>We sent an application confirmation to your registered email address.</p>
          </div>
          <div>
            <Link
              className="candidate-btn secondary"
              to={`/candidate/applications/${submitted.id}`}
            >
              View application
            </Link>
            <Link
              className="candidate-btn secondary"
              to="/candidate/applications"
            >
              My applications
            </Link>
          </div>
        </article>
      </section>
    );
  return (
    <section>
      <header className="candidate-page-header">
        <p className="candidate-kicker">Review and submit</p>
        <h1>{job?.title || "Application"}</h1>
        <p>
          Confirm the job and profile information that will be snapshotted with
          this application.
        </p>
      </header>
      <CandidateState
        loading={loading}
        error={!job || !profile ? error : ""}
        empty={!job || !profile}
        onRetry={load}
      >
        {job &&
          profile &&
          (existing ? (
            <article className="candidate-card submitted">
              <h2>Already applied</h2>
              <p>
                Application ID: <strong>{existing.id}</strong>
              </p>
              <CandidateStatus value={existing.current_status} />
              <Link
                className="candidate-btn primary"
                to={`/candidate/applications/${existing.id}`}
              >
                View application
              </Link>
            </article>
          ) : (
            <div className="candidate-apply-review">
              <article className="candidate-card">
                <h2>Job</h2>
                <p>
                  <strong>{job.title}</strong>
                </p>
                <p>
                  {job.id} · {job.department} · {job.location}
                </p>
              </article>
              <article className="candidate-card">
                <h2>Candidate profile</h2>
                <p>
                  <strong>{profile.name}</strong> · {profile.email}
                </p>
                <p>
                  {profile.phone || "Phone missing"} ·{" "}
                  {profile.location || "Location missing"}
                </p>
                <p>
                  {profile.professional_summary ||
                    "Professional summary missing"}
                </p>
              </article>
              <article className="candidate-card">
                <h2>Resume and history</h2>
                <p>
                  Resume:{" "}
                  {resume?.document_id
                    ? String(
                        profile.resume_metadata.file_name || "Metadata on file",
                      )
                    : "No stored resume"}
                </p>
                <p>Skills: {profile.skills.join(", ") || "Not provided"}</p>
                <p>
                  Experience entries: {profile.experience.length} · Education
                  entries: {profile.education.length}
                </p>
                <label className="candidate-btn secondary candidate-file-button">
                  <FileUp />
                  {uploadingResume
                    ? "Uploading resume…"
                    : resume?.document_id
                      ? "Replace resume"
                      : "Upload resume (required)"}
                  <input
                    type="file"
                    hidden
                    accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    disabled={uploadingResume}
                    onChange={(event) => void uploadResume(event.target.files?.[0])}
                  />
                </label>
              </article>
              {oversized && <p className="candidate-form-error" role="alert">Replace your resume with a file up to 3 MB for this role.</p>}
              {!resume?.document_id && (
                <div className="candidate-warning" role="alert">
                  <strong>A resume is required before applying.</strong>
                  <p>Upload a PDF, DOC, or DOCX file up to {external ? 3 : 10} MB.</p>
                </div>
              )}
              {missing.length > 0 && (
                <div className="candidate-warning" role="alert">
                  <strong>Complete your profile before applying.</strong>
                  <p>Missing: {missing.join(", ")}.</p>
                  <Link
                    to={`/candidate/profile?apply=${encodeURIComponent(jobId)}`}
                    className="candidate-btn secondary"
                  >
                    Edit profile
                  </Link>
                </div>
              )}
              <p>Submitting shares your profile and CV with SENZOFT for recruitment. Read our <Link to="/privacy-policy" target="_blank" rel="noopener" className="underline">privacy policy</Link> and <Link to="/terms-of-use" target="_blank" rel="noopener" className="underline">terms of use</Link>.</p>
              {error && <p className="candidate-form-error" role="alert">{error}</p>}
              <div className="candidate-form-actions">
                <button
                  className="candidate-btn secondary"
                  onClick={() => navigate(-1)}
                >
                  Back
                </button>
                <Link
                  className="candidate-btn secondary"
                  to={`/candidate/profile?apply=${encodeURIComponent(jobId)}`}
                >
                  Edit profile
                </Link>
                <button
                  className="candidate-btn primary"
                  disabled={blocked}
                  onClick={() => void submit()}
                >
                  {saving ? "Submitting…" : "Submit application"}
                </button>
              </div>
            </div>
          ))}
      </CandidateState>
    </section>
  );
}
