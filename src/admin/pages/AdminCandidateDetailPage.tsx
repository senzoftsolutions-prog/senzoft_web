import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import {
  getAdminRecord,
  getAdminResource,
  getAdminAction,
  type AdminApplication,
  type AdminCandidate,
  type AdminDocument,
} from "../../services/api/admin";
import { runAdminAction } from "../../services/api/admin";
import { PrivateFileActions } from "../../components/ui/PrivateFileActions";
import { AdminState, formatDate, label, StatusBadge } from "../AdminUI";

const displayValue = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map(displayValue).join(", ");
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .filter(([, nested]) => nested !== null && nested !== undefined && nested !== "")
      .map(([key, nested]) => `${label(key)}: ${displayValue(nested)}`)
      .join(" · ");
  }
  return String(value);
};

function ProfileEntries({
  title,
  entries,
}: {
  title: string;
  entries: unknown[];
}) {
  return (
    <div className="admin-profile-block">
      <h3>{title}</h3>
      {entries.length ? (
        <div className="admin-profile-entry-list">
          {entries.map((entry, index) => {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
              return <article className="admin-profile-entry" key={`${title}-${index}`}><strong>{displayValue(entry)}</strong></article>;
            }
            const values = entry as Record<string, unknown>;
            const headingKey = ["role", "degree", "name", "title", "certification"].find((key) => values[key]);
            const subheadingKey = ["company", "institution", "issuer"].find((key) => values[key]);
            return (
              <article className="admin-profile-entry" key={`${title}-${index}`}>
                <header>
                  <strong>{headingKey ? displayValue(values[headingKey]) : `${title} ${index + 1}`}</strong>
                  {subheadingKey && <span>{displayValue(values[subheadingKey])}</span>}
                </header>
                <dl>
                  {Object.entries(values)
                    .filter(([key, value]) => key !== headingKey && key !== subheadingKey && value !== "" && value !== null && value !== undefined)
                    .map(([key, value]) => <div key={key}><dt>{label(key)}</dt><dd>{displayValue(value)}</dd></div>)}
                </dl>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="admin-empty-inline">No {title.toLowerCase()} added.</p>
      )}
    </div>
  );
}

export default function AdminCandidateDetailPage() {
  const { id = "" } = useParams();
  const [candidate, setCandidate] = useState<AdminCandidate | null>(null);
  const [applications, setApplications] = useState<AdminApplication[]>([]);
  const [documents, setDocuments] = useState<AdminDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloadingResume, setDownloadingResume] = useState(false);
  async function load() {
    setLoading(true);
    setError("");
    try {
      const [profile, related, uploadedDocuments] = await Promise.all([
        getAdminRecord<AdminCandidate>("candidates", id),
        getAdminResource<AdminApplication>("applications", {
          candidate__public_id: id,
          ordering: "-applied_at",
        }),
        getAdminResource<AdminDocument>("documents", { candidate__public_id: id, ordering: "-created_at" }),
      ]);
      setCandidate(profile);
      setApplications(related.results);
      setDocuments(uploadedDocuments.results);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to load candidate.",
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [id]);
  const reviewDocument = async (documentId: string, decision: "REVIEWED" | "REJECTED") => {
    try {
      await runAdminAction("documents", documentId, "review", { decision });
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to review this document.");
    }
  };
  return (
    <div className="admin-page">
      <header className="admin-page-header">
        <div>
          <Link className="admin-back" to="/admin/candidates">
            <ArrowLeft /> Candidates
          </Link>
          <span className="admin-kicker">Candidate profile</span>
          <h1>{candidate?.name ?? "Candidate"}</h1>
          <p>{candidate?.id}</p>
        </div>
      </header>
      <AdminState
        loading={loading}
        error={error}
        empty={!candidate}
        onRetry={load}
      >
        {candidate && (
          <div className="admin-detail-grid">
            <section className="admin-card">
              <div className="admin-card-header">
                <h2>Profile</h2>
              </div>
              <dl className="admin-definition">
                <div>
                  <dt>Email</dt>
                  <dd>{candidate.email}</dd>
                </div>
                <div>
                  <dt>Phone</dt>
                  <dd>{candidate.phone || "—"}</dd>
                </div>
                <div>
                  <dt>Location</dt>
                  <dd>{candidate.location || "—"}</dd>
                </div>
                <div>
                  <dt>Experience level</dt>
                  <dd>{candidate.experience_type === "FRESHER" ? "Fresher" : candidate.experience_type === "EXPERIENCED" ? "Experienced" : "Not provided"}</dd>
                </div>
                {candidate.experience_type === "EXPERIENCED" && <>
                  <div><dt>Total experience</dt><dd>{candidate.years_of_experience ?? 0} years</dd></div>
                  <div><dt>Relevant experience</dt><dd>{candidate.relevant_years_experience ?? 0} years</dd></div>
                  <div><dt>Relevant work summary</dt><dd>{candidate.relevant_experience_summary || "Not provided"}</dd></div>
                </>}
                <div>
                  <dt>Current address</dt>
                  <dd>
                    {[
                      candidate.address_line1,
                      candidate.address_line2,
                      candidate.city,
                      candidate.state,
                      candidate.postal_code,
                      candidate.country,
                    ]
                      .filter(Boolean)
                      .join(", ") || "—"}
                  </dd>
                </div>
                <div>
                  <dt>Permanent address (Aadhaar)</dt>
                  <dd>{[candidate.permanent_address_line1, candidate.permanent_address_line2, candidate.permanent_city, candidate.permanent_state, candidate.permanent_postal_code, candidate.permanent_country].filter(Boolean).join(", ") || "—"}</dd>
                </div>
                <div>
                  <dt>Aadhaar number</dt>
                  <dd>{candidate.aadhaar_number || "—"}</dd>
                </div>
                <div>
                  <dt>PAN number</dt>
                  <dd>{candidate.pan_number || "—"}</dd>
                </div>
                <div>
                  <dt>Passport</dt>
                  <dd>{candidate.passport_available ? candidate.passport_number || "Available; number not provided" : "Not available"}</dd>
                </div>
                <div>
                  <dt>Created</dt>
                  <dd>{formatDate(candidate.created_at)}</dd>
                </div>
              </dl>
              <h3 className="admin-subheading">Professional summary</h3>
              <p>{candidate.professional_summary || "No data available"}</p>
              <div className="admin-profile-resume">
                <h3 className="admin-subheading">Résumé</h3>
                {Object.keys(candidate.resume_metadata || {}).length ? <>
                  <p>{String(candidate.resume_metadata.file_name || "R?sum? on file")}</p>
                  <PrivateFileActions load={(preview) => getAdminAction<{ download_url: string }>("candidates", id, "resume-download", preview)} buttonClass="admin-btn admin-btn-secondary" mimeType={String(candidate.resume_metadata.mime_type ?? "")} />
                </> : <p className="admin-empty-inline">No r?sum? uploaded to this candidate profile.</p>}
              </div>
              <h3 className="admin-subheading">Skills</h3>
              <div className="admin-tags">
                {candidate.skills.length ? (
                  candidate.skills.map((skill) => (
                    <span key={skill}>{skill}</span>
                  ))
                ) : (
                  <p>No data available</p>
                )}
              </div>
            </section>
            <section className="admin-card">
              <div className="admin-card-header">
                <h2>Experience and education</h2>
              </div>
              <ProfileEntries title="Experience" entries={candidate.experience} />
              <ProfileEntries title="Education" entries={candidate.education} />
              <ProfileEntries title="Certifications" entries={candidate.certifications} />
            </section>
            <section className="admin-card admin-card-full">
              <div className="admin-card-header">
                <h2>Candidate documents</h2>
                <span>{documents.length} files</span>
              </div>
              {documents.length ? <div className="admin-list">{documents.map((document) => <div className="admin-candidate-document" key={document.id}>
                <div><strong>{label(document.document_type)} · {document.file_name}</strong><span>{label(document.upload_status)}{document.uploaded_at ? ` · ${formatDate(document.uploaded_at)}` : ""}</span></div>
                <div className="admin-row-actions">
                  {document.upload_status !== "PENDING" && <PrivateFileActions load={(preview) => getAdminAction<{ download_url: string }>("documents", document.id, "download", preview)} buttonClass="admin-btn admin-btn-secondary" mimeType={document.mime_type} />}
                  {document.upload_status === "UPLOADED" && <><button onClick={() => void reviewDocument(document.id, "REVIEWED")}>Approve</button><button className="danger" onClick={() => void reviewDocument(document.id, "REJECTED")}>Reject</button></>}
                </div>
              </div>)}</div> : <p className="admin-empty-inline">No candidate documents have been uploaded yet.</p>}
            </section>
            <section className="admin-card admin-card-full">
              <div className="admin-card-header">
                <h2>Applications</h2>
              </div>
              {applications.length ? (
                <div className="admin-list">
                  {applications.map((item) => (
                    <Link to={`/admin/applications/${item.id}`} key={item.id}>
                      <div>
                        <strong>{item.job_title}</strong>
                        <span>{formatDate(item.applied_at)}</span>
                      </div>
                      <StatusBadge value={item.current_status} />
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="admin-empty-inline">No data available</p>
              )}
            </section>
          </div>
        )}
      </AdminState>
    </div>
  );
}
