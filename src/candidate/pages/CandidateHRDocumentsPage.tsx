import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { HRDocumentPreview } from "../../components/HRDocumentPreview";
import { apiRequest } from "../../services/api/client";
import { actOnHRDocument, getHRDocument, type HRDocument, type IDDetails } from "../../services/api/hrDocuments";
import "../../components/offer-letter.css";

export default function CandidateHRDocumentsPage() {
  const { id } = useParams();
  return <Documents key={id ?? "list"} id={id} />;
}

function Documents({ id }: { id?: string }) {
  const [records, setRecords] = useState<HRDocument[]>([]);
  const [record, setRecord] = useState<HRDocument>();
  const [page, setPage] = useState(1);
  const [next, setNext] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [signedName, setSignedName] = useState("");
  const [consent, setConsent] = useState(false);
  const [details, setDetails] = useState<IDDetails>({ name: "", phone: "", blood_group: "", emergency_contact: "", photo: "" });
  useEffect(() => {
    let active = true;
    if (id) {
      void getHRDocument(id).then(data => { if (active) { setRecord(data); setDetails(data.details.id_details ?? { name: data.candidate_name, phone: "", blood_group: "", emergency_contact: "", photo: "" }); } }).catch(reason => { if (active) setError(reason.message); });
    } else {
      void apiRequest<{ results: HRDocument[]; next: boolean }>(`hr-documents/?page=${page}`).then(data => { if (active) { setRecords(data.results); setNext(data.next); } }).catch(reason => { if (active) setError(reason.message); });
    }
    return () => { active = false; };
  }, [id, page]);

  async function submit(event: FormEvent, action: string) {
    event.preventDefault();
    if (!record || busy) return;
    setBusy(true); setError("");
    try {
      const result = await actOnHRDocument(record.id, action, action === "sign" ? { signed_name: signedName, consent } : { details });
      setRecord(result); setMessage(action === "sign" ? "Your confirmation and signature have been recorded." : "Your details have been submitted to HR.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not submit."); }
    finally { setBusy(false); }
  }

  async function photograph(file?: File) {
    if (!file) return;
    if (file.size > 1000000 || !["image/jpeg", "image/png"].includes(file.type)) { setError("Choose a JPEG or PNG photograph under 1 MB."); return; }
    const reader = new FileReader();
    reader.onload = () => { setDetails(current => ({ ...current, photo: String(reader.result) })); setError(""); };
    reader.onerror = () => setError("Could not read this photograph.");
    reader.readAsDataURL(file);
  }

  return <section className="candidate-card">
    <h1>HR documents</h1>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {!id && <><div>{records.map(item => <p key={item.id}><Link to={`/candidate/hr-documents/${item.id}`}>{item.kind.replaceAll("_", " ")} · {item.job_title} · {item.status.replaceAll("_", " ")}</Link></p>)}</div>{!records.length && <p>No HR documents available.</p>}<button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button> <button disabled={!next} onClick={() => setPage(page + 1)}>Next</button></>}
    {record && <><Link to="/candidate/hr-documents">All HR documents</Link><h2>{record.kind.replaceAll("_", " ")}</h2><p>Status · {record.status.replaceAll("_", " ")}</p>
      {record.status === "REQUESTED" && record.kind === "ID_CARD" ? <form className="hr-candidate-form" onSubmit={event => void submit(event, "submit-details")}>
        <p>Provide the details and photograph you want HR to use on your employee ID card.</p>
        {([['name','Full name'],['phone','Mobile number'],['emergency_contact','Emergency contact name and phone']] as const).map(([key,label]) => <label key={key}>{label}<input required maxLength={key === "name" ? 160 : key === "phone" ? 30 : 100} value={details[key]} onChange={event => setDetails({ ...details, [key]: event.target.value })} /></label>)}
        <label>Blood group<select value={details.blood_group} onChange={event => setDetails({ ...details, blood_group: event.target.value })}>{['','A+','A-','B+','B-','AB+','AB-','O+','O-'].map(value => <option key={value} value={value}>{value || "Prefer not to provide"}</option>)}</select></label>
        <label>Photograph (JPEG or PNG, under 1 MB)<input type="file" accept="image/jpeg,image/png" onChange={event => void photograph(event.target.files?.[0])} /></label>
        {details.photo && <img src={details.photo} width={120} alt="Your selected photograph" />}
        <button className="candidate-btn primary" disabled={busy || !details.photo}>Submit details to HR</button>
      </form> : record.status === "SUBMITTED" ? <p>Your details are with HR. Your ID card will appear here when it is issued.</p> : record.status !== "CANCELLED" && <HRDocumentPreview record={record} />}
      {record.status === "ISSUED" && <form className="hr-candidate-form" onSubmit={event => void submit(event, "sign")}>
        <label>Your full legal name<input required maxLength={160} value={signedName} onChange={event => setSignedName(event.target.value)} /></label>
        <label><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} required /> I have reviewed this document and confirm my acceptance. Typing my name records my electronic signature.</label>
        <button className="candidate-btn primary" disabled={busy || !consent || !signedName.trim()}>Sign and confirm</button>
      </form>}
      {record.signed_name && <p>Confirmed by {record.signed_name} · {record.signed_at && new Date(record.signed_at).toLocaleString()}</p>}
    </>}
  </section>;
}
