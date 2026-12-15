import { PrivateFileActions } from "../../components/ui/PrivateFileActions";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Search } from "lucide-react";
import { getAdminAction, getAdminRecord } from "../../services/api/admin";
import { AdminState, formatDate, label, StatusBadge } from "../AdminUI";
import { useAdminList, useDebouncedValue } from "../useAdminList";

type Row = Record<string, unknown> & { id: string; status?: string };
type Column = { key: string; title: string; render?: (row: Row) => ReactNode };

const definitions: Record<
  string,
  {
    title: string;
    kicker: string;
    description: string;
    columns: Column[];
    detail?: boolean;
  }
> = {
  "candidate-support": {
    title: "Candidate support",
    kicker: "Recruitment",
    description: "Review issues candidates report while applying or using the portal.",
    detail: true,
    columns: [
      { key: "created_at", title: "Received", render: (row) => formatDate(row.created_at as string) },
      { key: "subject", title: "Subject" },
      { key: "category_label", title: "Topic" },
      { key: "email", title: "Reply email" },
      { key: "reference", title: "Job or application reference" },
    ],
  },
  "contact-enquiries": {
    title: "Contact enquiries",
    kicker: "Website inbox",
    description: "Appointment requests and other messages from the Contact page.",
    detail: true,
    columns: [
      { key: "created_at", title: "Received", render: (row) => formatDate(row.created_at as string) },
      { key: "name", title: "Name" },
      { key: "company", title: "Company" },
      { key: "enquiry_type", title: "Enquiry" },
      { key: "email", title: "Email", render: (row) => <a href={`mailto:${String(row.email)}`}>{String(row.email)}</a> },
      { key: "email_sent_at", title: "Email notification", render: (row) => row.email_sent_at ? "Sent" : "Unavailable" },
    ],
  },
  interviews: {
    title: "Interviews",
    kicker: "Recruitment",
    description:
      "First-round AI pre-screenings and recruiter-reviewed interview evidence.",
    detail: true,
    columns: [
      { key: "id", title: "Interview" },
      { key: "candidate_name", title: "Candidate" },
      { key: "job_title", title: "Job" },
      { key: "interview_type", title: "Type" },
      {
        key: "status",
        title: "Status",
        render: (row) => <StatusBadge value={String(row.status ?? "")} />,
      },
      {
        key: "scheduled_at",
        title: "Scheduled",
        render: (row) => formatDate(row.scheduled_at as string | null),
      },
      { key: "interviewer_name", title: "Interviewer" },
    ],
  },
  documents: {
    title: "Documents",
    kicker: "HR operations",
    description: "Find candidate uploads and open or download individual files.",
    detail: true,
    columns: [
      { key: "id", title: "Document" },
      { key: "candidate_name", title: "Candidate" },
      { key: "document_type", title: "Type" },
      { key: "file_name", title: "File" },
      {
        key: "upload_status",
        title: "Status",
        render: (row) => (
          <StatusBadge value={String(row.upload_status ?? "")} />
        ),
      },
      {
        key: "uploaded_at",
        title: "Uploaded",
        render: (row) => formatDate(row.uploaded_at as string | null),
      },
      { key: "reviewed_by_name", title: "Reviewed by" },
    ],
  },
  bgv: {
    title: "Background verification",
    kicker: "HR operations",
    description:
      "Verification records without an external provider integration.",
    detail: true,
    columns: [
      { key: "id", title: "BGV" },
      { key: "candidate_name", title: "Candidate" },
      { key: "application_id", title: "Application" },
      {
        key: "status",
        title: "Status",
        render: (row) => <StatusBadge value={String(row.status ?? "")} />,
      },
      {
        key: "requested_at",
        title: "Requested",
        render: (row) => formatDate(row.requested_at as string | null),
      },
      {
        key: "completed_at",
        title: "Completed",
        render: (row) => formatDate(row.completed_at as string | null),
      },
      { key: "reviewer_name", title: "Reviewer" },
    ],
  },
  offers: {
    title: "Offers",
    kicker: "HR operations",
    description: "Review issued offers, candidate signatures, and the 15-day response window.",
    detail: true,
    columns: [
      { key: "id", title: "Offer" },
      { key: "candidate_name", title: "Candidate" },
      { key: "job_title", title: "Job" },
      {
        key: "status",
        title: "Status",
        render: (row) => <StatusBadge value={String(row.status ?? "")} />,
      },
      {
        key: "issued_at",
        title: "Issued",
        render: (row) => formatDate(row.issued_at as string | null),
      },
      {
        key: "expires_at",
        title: "Expires",
        render: (row) => formatDate(row.expires_at as string | null),
      },
      { key: "joining_date", title: "Joining date" },
    ],
  },
  joining: {
    title: "Joining",
    kicker: "HR operations",
    description: "Confirmed and pending joining records.",
    columns: [
      { key: "id", title: "Joining" },
      { key: "candidate_name", title: "Candidate" },
      { key: "job_title", title: "Job" },
      { key: "joining_date", title: "Joining date" },
      {
        key: "status",
        title: "Status",
        render: (row) => <StatusBadge value={String(row.status ?? "")} />,
      },
      { key: "location", title: "Location" },
      { key: "department", title: "Department" },
    ],
  },
};

const show = (value: unknown) =>
  value === null || value === undefined || value === ""
    ? "—"
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value).replaceAll("_", " ");

type InterviewResponseRow = {
  id: string;
  question: string;
  transcript: string;
  score: string | number | null;
  evaluation?: { strengths?: string[]; concerns?: string[] };
};

function InterviewReview({ row }: { row: Row }) {
  const isAssessment = row.interview_type === "ONLINE_ASSESSMENT";
  const evaluation = (row.evaluation_summary || {}) as Record<string, unknown>;
  const result = (evaluation.structured_result ||
    row.final_result ||
    {}) as Record<string, unknown>;
  const responses = (
    Array.isArray(row.responses) ? row.responses : []
  ) as InterviewResponseRow[];
  const events = Array.isArray(row.integrity_events)
    ? row.integrity_events
    : [];
  const scores: Array<[string, unknown]> = [
    ["Overall", evaluation.overall_score],
    ["Technical", evaluation.technical_score],
    ["Communication", evaluation.communication_score],
    ["Relevance", evaluation.relevance_score],
  ];
  return (
    <div className="admin-interview-review">
      <section className="admin-card admin-card-full">
        <div className="admin-card-header">
          <div>
            <span className="admin-kicker">{row.status === "COMPLETED" ? "Ready for review" : "Candidate activity"}</span>
            <h2>{isAssessment ? "Online assessment" : "First-round screening summary"}</h2>
          </div>
          <StatusBadge value={String(row.status ?? "")} />
        </div>
        {!isAssessment && <div className="admin-score-grid">
          {scores.map(([name, value]) => (
            <div key={String(name)}>
              <span>{name}</span>
              <strong>
                {value === null || value === undefined ? "—" : `${value}/10`}
              </strong>
            </div>
          ))}
        </div>}
        <dl className="admin-definition">
          <div>
            <dt>Candidate</dt>
            <dd>{show(row.candidate_name)}</dd>
          </div>
          <div>
            <dt>Role</dt>
            <dd>{show(row.job_title)}</dd>
          </div>
          {isAssessment ? <>
            <div><dt>Answers saved</dt><dd>{responses.length} of {String((row.configuration as {question_count?:number})?.question_count ?? 30)}</dd></div>
            <div><dt>Application</dt><dd><Link className="admin-table-link" to={`/admin/applications/${row.application_id}`}>Review application</Link></dd></div>
          </> : <>
          <div>
            <dt>Interview type</dt>
            <dd>{show(row.interview_type)}</dd>
          </div>
          <div>
            <dt>Recommendation</dt>
            <dd>{show(result.decision || "HUMAN_REVIEW_REQUIRED")}</dd>
          </div>
          </>}
          {!isAssessment && <div className="admin-field-wide">
            <dt>AI summary</dt>
            <dd>
              {show(
                result.summary ||
                  "Complete the interview to generate a summary.",
              )}
            </dd>
          </div>}
        </dl>
      </section>
      <section className="admin-card admin-card-full">
        <div className="admin-card-header">
          <h2>Questions and candidate answers</h2>
          <span>{responses.length} responses</span>
        </div>
        <div className="admin-answer-list">
          {responses.length ? (
            responses.map((response, index) => (
              <article key={response.id}>
                <span>
                  Question {index + 1}{!isAssessment && ` · Score ${response.score ?? "—"}/10`}
                </span>
                <h3>{response.question}</h3>
                <blockquote>{response.transcript}</blockquote>
                {response.evaluation?.strengths?.length ? (
                  <p>
                    <strong>Strengths:</strong>{" "}
                    {response.evaluation.strengths.join(" · ")}
                  </p>
                ) : null}
                {response.evaluation?.concerns?.length ? (
                  <p>
                    <strong>Review:</strong>{" "}
                    {response.evaluation.concerns.join(" · ")}
                  </p>
                ) : null}
              </article>
            ))
          ) : (
            <p className="admin-empty-inline">No answers submitted yet.</p>
          )}
        </div>
      </section>
      {!isAssessment && <section className="admin-card admin-card-full">
        <div className="admin-card-header">
          <h2>Integrity signals</h2>
          <span>{events.length} events</span>
        </div>
        <p>
          Signals require context and are never proof of misconduct or an
          automatic decision.
        </p>
      </section>}
    </div>
  );
}

export function AdminResourceListPage({
  resource,
}: {
  resource: keyof typeof definitions;
}) {
  const definition = definitions[resource];
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = useDebouncedValue(search);
  const list = useAdminList<Row>(resource, {
    search: query,
    compact: resource === "interviews" ? 1 : undefined,
    ordering: "-created_at",
    page,
  });
  return (
    <div className="admin-page">
      <header className="admin-page-header">
        <div>
          <span className="admin-kicker">{definition.kicker}</span>
          <h1>{definition.title}</h1>
          <p>{definition.description}</p>
        </div>
      </header>
      <div className="admin-toolbar">
        <label className="admin-search">
          <Search />
          <span className="sr-only">Search {definition.title}</span>
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder={`Search ${definition.title.toLowerCase()}`}
          />
        </label>
      </div>
      <AdminState
        loading={list.loading}
        error={list.error}
        empty={!list.data.results.length}
        onRetry={list.reload}
      >
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                {definition.columns.map((column) => (
                  <th key={column.key}>{column.title}</th>
                ))}
                {definition.detail && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {list.data.results.map((row) => (
                <tr key={row.id}>
                  {definition.columns.map((column) => (
                    <td key={column.key} data-label={column.title}>
                      {column.render
                        ? column.render(row)
                        : show(row[column.key])}
                    </td>
                  ))}
                  {definition.detail && (
                    <td data-label="Action">
                      <Link
                        className="admin-table-link"
                        to={`/admin/${resource}/${row.id}`}
                      >
                        View
                      </Link>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="admin-pagination">
          <button
            disabled={page === 1}
            onClick={() => setPage((value) => value - 1)}
          >
            Previous
          </button>
          <span>
            Page {page} · {list.data.count} records
          </span>
          <button
            disabled={!list.data.next}
            onClick={() => setPage((value) => value + 1)}
          >
            Next
          </button>
        </div>
      </AdminState>
    </div>
  );
}

export function AdminResourceDetailPage({
  resource,
}: {
  resource: keyof typeof definitions;
}) {
  const { id = "" } = useParams();
  const definition = definitions[resource];
  const [row, setRow] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  async function load() {
    setLoading(true);
    setError("");
    try {
      setRow(await getAdminRecord<Row>(resource, id));
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to load record.",
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [id, resource]);
  return (
    <div className="admin-page">
      <header className="admin-page-header">
        <div>
          <Link className="admin-back" to={`/admin/${resource}`}>
            ← {definition.title}
          </Link>
          <span className="admin-kicker">{definition.kicker}</span>
          <h1>{row ? show(resource === "candidate-support" ? row.subject : row.candidate_name ?? row.name ?? row.id) : definition.title}</h1>
          <p>{id}</p>
        </div>
        {row?.status && <StatusBadge value={row.status} />}
      </header>
      <AdminState loading={loading} error={error} empty={!row} onRetry={load}>
        {row && resource === "interviews" ? (
          <InterviewReview row={row} />
        ) : row && resource === "candidate-support" ? (
          <section className="admin-card">
            <dl className="admin-definition">
              <div><dt>Received</dt><dd>{formatDate(row.created_at as string)}</dd></div>
              <div><dt>Topic</dt><dd>{String(row.category_label)}</dd></div>
              <div><dt>Reply email</dt><dd><a href={`mailto:${String(row.email)}`}>{String(row.email)}</a></dd></div>
              {Boolean(row.reference) && <div><dt>Job or application reference</dt><dd>{String(row.reference)}</dd></div>}
              <div><dt>Message</dt><dd className="admin-enquiry-message">{String(row.message)}</dd></div>
            </dl>
          </section>
        ) : row ? (
          <section className="admin-card">
            {resource === "documents" && row.upload_status !== "PENDING" && <PrivateFileActions load={(preview) => getAdminAction<{ download_url: string }>("documents", row.id, "download", preview)} buttonClass="admin-btn admin-btn-secondary" mimeType={String(row.mime_type ?? "")} />}
            <dl className="admin-definition">
              {Object.entries(row)
                .filter(
                  ([key]) => !["id", "candidate", "application"].includes(key),
                )
                .map(([key, value]) => (
                  <div key={key}>
                    <dt>{label(key)}</dt>
                    <dd className={resource === "contact-enquiries" && key === "message" ? "admin-enquiry-message" : undefined}>{resource === "contact-enquiries" && key.endsWith("_at") ? formatDate(value as string | null) : show(value)}</dd>
                  </div>
                ))}
            </dl>
          </section>
        ) : null}
      </AdminState>
    </div>
  );
}
