import { useState } from "react";
import { Link } from "react-router-dom";
import { Ban, Download, Eye, FilePenLine, Mail, MapPin, Send, Trash2 } from "lucide-react";
import { apiRequest } from "../../services/api/client";
import { downloadDocument, type SavedOffer } from "../../services/api/hrDocuments";

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
function money(value?: string | number) {
  return value && Number.isFinite(Number(value)) ? currency.format(Number(value)) : "—";
}
const dateOptions = { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" } as const;

export function CreatedOfferCard({ offer, onIssued }: { offer: SavedOffer; onIssued: (issued: SavedOffer) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const letter = offer.letter_terms;
  const name = letter.name || offer.candidate_name;
  const joining = letter.joining_date || offer.joining_date;
  const monthly = (label: string) => letter.compensation?.rows?.find(row => row.label === label)?.monthly;
  const fields = [
    ["Email address", letter.email],
    ["Joining date", joining && new Date(joining).toLocaleDateString("en-IN", dateOptions)],
    ["Reporting officer", letter.manager],
    ["Office / Location", [letter.workplace, letter.arrangement].filter(Boolean).join(" · ")],
    ["Annual CTC", money(letter.annual_ctc)],
    ["Monthly CTC", money(monthly("Annual CTC") || Number(letter.annual_ctc) / 12)],
    ["Gross pay / month", money(monthly("Gross pay"))],
    ["Net pay / month", money(monthly("Estimated take-home"))],
    ["Department", letter.department], ["Reference", letter.reference], ["Mobile number", letter.phone],
  ];
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  async function sendNotice() {
    const draft = offer.status === "DRAFT";
    const action = draft ? "Release this saved offer and email" : "Resend the released offer details to";
    if (busy || !window.confirm(`${action} ${name} (${letter.email || "registered email"})?`)) return;
    setBusy(true);
    setSending(true);
    setSent(false);
    setError("");
    try {
      let delivered: boolean;
      if (draft) {
        const issued = await apiRequest<SavedOffer & { email_sent: boolean }>(`admin/applications/${offer.application_id}/issue-offer/`, {
          method: "POST", body: JSON.stringify({ saved_offer_id: offer.id, letter_terms: letter }),
        });
        onIssued(issued);
        delivered = issued.email_sent;
      } else {
        const result = await apiRequest<{ email_sent: boolean }>(`admin/offers/${offer.id}/send-notice/`, { method: "POST" });
        delivered = result.email_sent;
      }
      setSent(delivered);
      if (!delivered) setError("The offer is released in the portal. Email failed. Use Resend to try again.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Email delivery failed.");
    } finally {
      setSending(false);
      setBusy(false);
    }
  }
  async function download(scan = false) {
    setBusy(true);
    setError("");
    try {
      const { pdf } = await apiRequest<{ pdf: string }>(scan ? `admin/offers/${offer.id}/signed-copy/` : "offer-document/", { method: "POST", body: JSON.stringify({ offer_id: offer.id }) });
      downloadDocument(pdf, (scan ? "Signed_Offer_" : "Senzoft_Offer_") + name);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Download failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return <article className="created-card">
    <header>
      <span className="created-avatar" aria-hidden="true">{name.charAt(0).toUpperCase()}</span>
      <div><h3>{letter.salutation} {name} {letter.template_version && <small title="Template version">{letter.template_version.toUpperCase()}</small>}</h3>
      <span>{letter.role || offer.job_title}</span></div>
      <strong data-status={offer.status}><Mail />{offer.status.toLowerCase().replaceAll("_", " ")}</strong>
    </header>
    <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{label === "Office / Location" && value && <MapPin />}{value || "—"}</dd></div>)}</dl>
    {letter.revision && <p className="studio-revision">Revision {letter.revision}</p>}
    {offer.scan_uploaded_at && <button className="offer-button secondary signed-scan" disabled={busy} onClick={() => void download(true)}>
      <Download /> Signed PDF received {new Date(offer.scan_uploaded_at).toLocaleDateString("en-IN", dateOptions)}
    </button>}
    <time dateTime={offer.created_at}>Saved {new Date(offer.created_at).toLocaleString("en-IN", { ...dateOptions, hour: "numeric", minute: "2-digit" })}</time>
    {sent && <p role="status">Offer details emailed.</p>}
    {error && <p role="alert">{error} {offer.status === "DRAFT" &&
      <a target="_blank" rel="noopener noreferrer" href={`/admin/applications/${offer.application_id}`}>Open application</a>}</p>}
    <footer>
      <Link to={"/offer-app/" + offer.application_id}><Eye />View</Link>
      {["DRAFT", "ISSUED", "VIEWED"].includes(offer.status) && letter.compensation ? <Link to={"/offer-app/" + offer.application_id + "?revise=1"}><FilePenLine />Revise</Link> :
        <button disabled title="This offer cannot be revised"><FilePenLine />Revise</button>}
      <button disabled={busy || !letter.compensation} onClick={() => void download()}><Download />{busy && !sending ? "Preparing…" : "Download"}</button>
      <button type="button" disabled={busy || !["DRAFT", "ISSUED", "VIEWED"].includes(offer.status)} onClick={() => void sendNotice()}>
        <Send />{sending ? "Sending..." : ["ISSUED", "VIEWED"].includes(offer.status) ? "Resend" : "Send"}
      </button>
      <button disabled title="Revocation is unavailable"><Ban />Revoke</button>
      <button disabled title="Deletion is unavailable" aria-label="Delete offer"><Trash2 /></button>
    </footer>
  </article>;
}
