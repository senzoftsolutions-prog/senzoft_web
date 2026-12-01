import { useState } from "react";
import { Link } from "react-router-dom";
import { AdminState, formatDate, StatusBadge } from "../AdminUI";
import { useAdminList } from "../useAdminList";
import type { AdminApplication } from "../../services/api/admin";

export default function AdminSelectedCandidatesPage() {
  const [page, setPage] = useState(1);
  const list = useAdminList<AdminApplication>("applications/selected-candidates", {
    ordering: "-updated_at",
    page,
  });

  return (
    <div className="admin-page">
      <header className="admin-page-header">
        <div>
          <span className="admin-kicker">Recruitment</span>
          <h1>Selected candidates</h1>
          <p>Selected candidates and everyone progressing through document review, offers, and joining.</p>
        </div>
      </header>
      <AdminState loading={list.loading} error={list.error} empty={!list.data.results.length} onRetry={list.reload}>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Candidate</th><th>Role</th><th>Selected / updated</th><th>Stage</th><th>Candidate files</th></tr></thead>
            <tbody>
              {list.data.results.map((application) => (
                <tr key={application.id}>
                  <td data-label="Candidate"><Link to={`/admin/candidates/${application.candidate_id}`}><strong>{application.candidate_name}</strong><span>{application.candidate_email}</span></Link></td>
                  <td data-label="Role">{application.job_title}</td>
                  <td data-label="Selected / updated">{formatDate(application.updated_at)}</td>
                  <td data-label="Stage"><StatusBadge value={application.current_status} /></td>
                  <td data-label="Candidate files"><Link className="admin-table-link" to={`/admin/candidates/${application.candidate_id}`}>View documents</Link><span><Link to={`/admin/applications/${application.id}`}>Open application</Link></span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="admin-pagination">
          <button disabled={page === 1} onClick={() => setPage((current) => current - 1)}>Previous</button>
          <span>Page {page} · {list.data.count} selected and progressing applications</span>
          <button disabled={!list.data.next} onClick={() => setPage((current) => current + 1)}>Next</button>
        </div>
      </AdminState>
    </div>
  );
}
