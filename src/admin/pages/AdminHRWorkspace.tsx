import { Search } from "lucide-react";
import { CreatedOfferCard } from "./CreatedOfferCard";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { OfferNavigation } from "../../components/OfferNavigation";
import { HRDocumentPreview } from "../../components/HRDocumentPreview";
import { getAdminResource, type Page } from "../../services/api/admin";
import { apiRequest } from "../../services/api/client";
import { actOnHRDocument, getHRDocument, type HRDetails, type HRDocument, type HRKind, type SavedOffer } from "../../services/api/hrDocuments";
import { OfferStudioHeader } from "./OfferStudioHeader";
import "./offer-workspace.css";

const titles: Record<string, string> = { "created-offers": "Created Offers", "signed-offers": "Signed Offers", onboarding: "Onboarding Confirmation", "id-cards": "ID Cards", "create-appointment": "Create Appointment", "created-appointments": "Created Appointments", "signed-appointments": "Signed Appointments" };
const detailFields: [keyof HRDetails, string, string?][] = [["reference", "Reference number"], ["employee_id", "Employee ID"], ["issue_date", "Issue date", "date"], ["joining_date", "Joining date", "date"], ["location", "Reporting location"], ["reporting_time", "Reporting time (IST)"], ["meeting_url", "Online meeting link", "url"], ["manager", "Reporting manager"], ["notes", "Instructions / additional terms"]];

export default function AdminHRWorkspace() {
  const { section = "created-offers", documentId } = useParams();
  return <HRWorkspace key={`${section}/${documentId ?? ""}`} section={section} documentId={documentId} />;
}

function HRWorkspace({ section, documentId }: { section: string; documentId?: string }) {
  const navigate = useNavigate();
  const created = section === "created-offers";
  const offerHistory = section === "created-offers" || section === "signed-offers";
  const kind: HRKind = section === "onboarding" ? "ONBOARDING" : section === "id-cards" ? "ID_CARD" : "APPOINTMENT";
  const [offers, setOffers] = useState<SavedOffer[]>([]);
  const [records, setRecords] = useState<HRDocument[]>([]);
  const [record, setRecord] = useState<HRDocument>();
  const [details, setDetails] = useState<HRDetails>();
  const [selection, setSelection] = useState<SavedOffer>();
  const [creating, setCreating] = useState(section === "create-appointment");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [next, setNext] = useState(false);
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (documentId) {
      void getHRDocument(documentId).then(data => { if (active) { setRecord(data); setDetails(data.details); } }).catch(reason => { if (active) setError(reason.message); });
      return () => { active = false; };
    }
    const timer = window.setTimeout(() => {
      const query = { search, page, page_size: 25, ...(section === "signed-offers" || creating ? { status: "ACCEPTED" } : {}) };
      const request = offerHistory || creating
        ? getAdminResource<SavedOffer>("offers", query)
        : apiRequest<Page<HRDocument>>(`hr-documents/?${new URLSearchParams({ kind, search, page: String(page), ...(section === "signed-appointments" ? { status: "SIGNED" } : {}) })}`);
      void request.then(data => {
        if (!active) return;
        setCount(data.count); setNext(Boolean(data.next));
        if (offerHistory || creating) setOffers(current => page === 1 ? data.results as SavedOffer[] : current.concat(data.results as SavedOffer[]));
        else setRecords(data.results as HRDocument[]);
      }).catch(reason => { if (active) setError(reason.message); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [section, documentId, search, page, creating, offerHistory, kind]);

  function choose(offer: SavedOffer) {
    setSelection(offer);
    const letter = offer.letter_terms;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    setDetails({ reference: `SZ/HR/${kind}/${offer.application_id}`, issue_date: today, joining_date: letter.joining_date || today, employee_id: "", location: letter.workplace || "Chennai, Tamil Nadu", reporting_time: "09:00 AM", meeting_url: "", manager: letter.manager || "Human Resources", notes: "" });
  }

  async function save() {
    if (!details || busy) return;
    setBusy(true); setError("");
    try {
      const data = record
        ? await actOnHRDocument(record.id, "save", { details })
        : await apiRequest<HRDocument>("hr-documents/", { method: "POST", body: JSON.stringify({ application_id: selection?.application_id, kind, details }) });
      setRecord(data); setDetails(data.details); setMessage("Draft saved.");
      if (!documentId) navigate(`/offer-app/workflows/${section}/${data.id}`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save."); }
    finally { setBusy(false); }
  }

  async function action(name: string) {
    if (!record || busy) return;
    if (["issue", "request-details", "resend"].includes(name) && !window.confirm(`Send this ${kind.toLowerCase().replace("_", " ")} update to ${record.candidate_email}?`)) return;
    if (name === "cancel" && !window.confirm("Cancel this document?")) return;
    setBusy(true); setError("");
    try {
      const result = await actOnHRDocument(record.id, name);
      setRecord(result); setDetails(result.details);
      setMessage(name === "cancel" ? "Document cancelled." : result.email_sent ? "Document updated and email sent." : "Document updated. Email delivery was unsuccessful; use Resend email to retry.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update document."); }
    finally { setBusy(false); }
  }

  const editing = !!details;
  const locked = !!record && !["DRAFT", "SUBMITTED"].includes(record.status);
  const dirty = !!record && JSON.stringify(details) !== JSON.stringify(record.details);
  return <section className={`offer-workspace${editing ? " offer-workspace-editing" : ""}`}>
    <OfferStudioHeader />
    <OfferNavigation createdCount={created && !search ? count : undefined} />
    {error && <p className="offer-error" role="alert">{error}</p>}{message && <p className="offer-success" role="status">{message}</p>}
    {editing ? <div className="offer-workspace-grid">
      <aside className="offer-editor"><div className="offer-form-card">
        <Link to={`/offer-app/workflows/${section}`}>Back to list</Link><h2>{record?.candidate_name || selection?.candidate_name}</h2>
        {record && <p>Status · {record.status.replaceAll("_", " ")}</p>}
        <div className="offer-fields">{detailFields.map(([key, label, type]) => <label key={key} className={key === "notes" || key === "location" || key === "meeting_url" ? "offer-span" : undefined}>{label}{key === "notes" ? <textarea rows={5} value={details[key]} disabled={locked || busy} onChange={event => setDetails({ ...details, [key]: event.target.value })} /> : <input type={type || "text"} value={details[key]} disabled={locked || busy} onChange={event => setDetails({ ...details, [key]: event.target.value })} />}</label>)}</div>
        {record?.details.id_details && <section><h2>Candidate-submitted details</h2><p>{record.details.id_details.name}<br />{record.details.id_details.phone}<br />Emergency contact · {record.details.id_details.emergency_contact}<br />Blood group · {record.details.id_details.blood_group || "Not provided"}</p><img className="hr-photo" src={record.details.id_details.photo} alt="Candidate-submitted photograph" /></section>}
        <div className="offer-actions">
          {!locked && <button className="offer-button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save draft and preview"}</button>}
          {record?.status === "DRAFT" && kind === "ID_CARD" && <button className="offer-button" disabled={busy || dirty} onClick={() => void action("request-details")}>Request candidate details</button>}
          {record && ((record.status === "DRAFT" && kind !== "ID_CARD") || record.status === "SUBMITTED") && <button className="offer-button" disabled={busy || dirty} onClick={() => void action("issue")}>Issue and send email</button>}
          {record && ["REQUESTED", "ISSUED"].includes(record.status) && <button className="offer-button secondary" disabled={busy} onClick={() => void action("resend")}>Resend email</button>}
          {record && !["SIGNED", "CANCELLED"].includes(record.status) && <button className="offer-button secondary" disabled={busy} onClick={() => void action("cancel")}>Cancel document</button>}
        </div>{dirty && <p>Save your changes before issuing.</p>}
      </div></aside>
      <main className="offer-preview-pane"><div className="offer-preview-heading"><h2>Document preview</h2><span>{dirty ? "Save changes to update the preview" : "Scroll to review"}</span></div>{record ? <HRDocumentPreview record={record} /> : <p>Save the draft to preview the document.</p>}</main>
    </div> : <section className={offerHistory ? "created-list" : "offer-form-card hr-dashboard"}>
      <div className="hr-dashboard-heading">
        <h2>{creating ? "Select an accepted offer" : titles[section]}</h2>
        <span className="hr-result-count" aria-live="polite">{count} {count === 1 ? "record" : "records"}</span>
        <label className="hr-candidate-search">
          <Search size={17} aria-hidden="true" />
          <input type="search" aria-label="Search candidates" placeholder="Search candidates"
            value={search} onChange={event => { setSearch(event.target.value); setPage(1); setNext(false); }} />
        </label>
        {!offerHistory && !creating && <button className="offer-button" onClick={() => { setCreating(true); setPage(1); setSearch(""); }}>Create {kind.toLowerCase().replace("_", " ")}</button>}
      </div>
      {offerHistory ? <div className="created-grid">{offers.map(offer => <CreatedOfferCard key={offer.id} offer={offer}
        onIssued={issued => setOffers(current => current.map(item => item.id === issued.id ? issued : item))} />)}</div> : <div className="hr-record-grid">{offerHistory || creating ? offers.map(offer => <article className="hr-record-card" key={offer.id}><h3>{offer.candidate_name}</h3><p>{offer.job_title}</p><p>{offer.status.replaceAll("_", " ")}</p>{creating ? <button className="offer-button secondary" onClick={() => choose(offer)}>Use this offer</button> : <Link className="offer-button secondary" to={`/offer-app/${offer.application_id}`}>Open offer</Link>}</article>) : records.map(item => <article className="hr-record-card" key={item.id}><h3>{item.candidate_name}</h3><p>{item.job_title}</p><p>{item.status.replaceAll("_", " ")}</p><p>{item.details.reference}</p><Link className="offer-button secondary" to={`/offer-app/workflows/${section}/${item.id}`}>Open document</Link></article>)}</div>}
      {!count && <p>No matching records.</p>}
      {offerHistory ? next && (
        <button className="offer-button secondary" onClick={() => { setNext(false); setPage(page + 1); }}>Load more offers</button>
      ) : (page > 1 || next) && (
        <div className="offer-actions"><button className="offer-button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page}</span><button className="offer-button secondary" disabled={!next} onClick={() => setPage(page + 1)}>Next</button></div>
      )}
    </section>}
  </section>;
}
