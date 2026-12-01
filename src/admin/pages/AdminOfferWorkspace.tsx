import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CompensationTable, OfferLetter, type OfferLetterData, type OfferTerms } from "../../components/OfferLetter";
import { getAdminRecord, getAdminResource, runAdminAction, type AdminApplication, type AdminCandidate, type AdminJob } from "../../services/api/admin";
import "./offer-workspace.css";
import { useAdminAuth } from "../AdminAuth";

const workspace = "/offer-app";
type IssuedOffer = { id: string; letter_terms: OfferLetterData | Record<string, never>; email_sent?: boolean };
type InstallEvent = Event & { prompt: () => Promise<unknown> };
const today = () => {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
};

export function InstallOfferApp() {
  const [install, setInstall] = useState<InstallEvent>();
  useEffect(() => {
    const existingManifest = document.querySelector('link[rel="manifest"]');
    const manifest = existingManifest ? null : document.createElement("link");
    if (manifest) {
      manifest.rel = "manifest";
      manifest.href = "/offer-app.webmanifest";
      document.head.appendChild(manifest);
    }
    const handleInstall = (event: Event) => { event.preventDefault(); setInstall(event as InstallEvent); };
    window.addEventListener("beforeinstallprompt", handleInstall);
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/offer-app-sw.js", { scope: workspace }).catch(() => {});
    }
    return () => { manifest?.remove(); window.removeEventListener("beforeinstallprompt", handleInstall); };
  }, []);
  if (window.matchMedia("(display-mode: standalone)").matches) return null;
  return install
    ? <button className="offer-button secondary" onClick={() => { void install.prompt(); setInstall(undefined); }}>Install app</button>
    : <details className="offer-install-help"><summary>Install app</summary><p>Use the browser’s install option. On iPhone or iPad, open in Safari, tap Share, then Add to Home Screen.</p></details>;
}

const fields = [
  ["name", "Candidate name"], ["aadhaar_last4", "Aadhaar last four digits"],
  ["role", "Designation"], ["department", "Department"], ["reference", "Reference number"],
  ["offer_date", "Offer date", "date"], ["joining_date", "Joining date", "date"],
  ["annual_ctc", "Annual CTC (₹)", "number"], ["manager", "Reporting manager"],
  ["workplace", "Place of work"], ["arrangement", "Work arrangement"],
] as const;

export default function AdminOfferWorkspace() {
  const { id } = useParams();
  return <OfferWorkspace key={id || "index"} id={id} />;
}

function OfferWorkspace({ id }: { id?: string }) {
  const [draft, setDraft] = useState<OfferTerms>();
  const [preview, setPreview] = useState<OfferLetterData>();
  const [issued, setIssued] = useState<IssuedOffer>();
  const [showLetter, setShowLetter] = useState(false);
  const [loading, setLoading] = useState(Boolean(id));
  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [applications, setApplications] = useState<AdminApplication[]>([]);

  const { logout } = useAdminAuth();

  useEffect(() => {
    if (id) return;
    let ignore = false;
    const timer = window.setTimeout(() => {
      void getAdminResource<AdminApplication>("applications", { search, page_size: 15 })
        .then(page => { if (!ignore) setApplications(page.results); })
        .catch(reason => { if (!ignore) setError(reason.message); });
    }, 250);
    return () => { ignore = true; clearTimeout(timer); };
  }, [id, search]);

  useEffect(() => {
    if (!id) return;
    let ignore = false;
    async function load() {
      try {
        const [application, offers] = await Promise.all([
          getAdminRecord<AdminApplication>("applications", id!),
          getAdminResource<IssuedOffer>("offers", { application__public_id: id, page_size: 1 }),
        ]);
        if (ignore) return;
        if (offers.results[0]) { setIssued(offers.results[0]); setShowLetter(true); return; }
        const [candidate, job] = await Promise.all([
          getAdminRecord<AdminCandidate>("candidates", application.candidate_id),
          getAdminRecord<AdminJob>("jobs", application.job_id),
        ]);
        if (ignore) return;
        setDraft({
          name: application.candidate_name, aadhaar_last4: candidate.aadhaar_number.replace(/\D/g, "").slice(-4),
          address: [candidate.address_line1, candidate.address_line2, candidate.city, candidate.state, candidate.postal_code].filter(Boolean).join(", "),
          role: job.title, department: job.department, reference: `SZ/HR/OL/${application.id.replace(/^APP-/, "")}/${today().slice(0, 4)}`,
          offer_date: today(), joining_date: "", annual_ctc: "", pf: "capped", esi: "outside",
          manager: job.reporting_to || "To be communicated by the Company",
          workplace: "Chennai, Tamil Nadu", arrangement: "On-site · Monday to Friday, 9:00 am to 6:00 pm", notes: "",
        });
      } catch (reason) {
        if (!ignore) setError(reason instanceof Error ? reason.message : "Could not load the application.");
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    void load();
    return () => { ignore = true; };
  }, [id]);

  useEffect(() => {
    if (!id || !draft || issued || !draft.joining_date || Number(draft.annual_ctc) < 12 ||
        fields.some(([key]) => key !== "aadhaar_last4" && !draft[key].trim()) ||
        (draft.aadhaar_last4 && draft.aadhaar_last4.length !== 4)) return;
    let ignore = false;
    const timer = window.setTimeout(() => {
      void runAdminAction<OfferLetterData>("applications", id, "preview-offer", draft)
        .then(data => { if (!ignore) setPreview(data); })
        .catch(reason => { if (!ignore) setError(reason instanceof Error ? reason.message : "Could not calculate compensation."); });
    }, 350);
    return () => { ignore = true; clearTimeout(timer); };
  }, [draft, id, issued]);

  const update = <K extends keyof OfferTerms>(key: K, value: OfferTerms[K]) => {
    setPreview(undefined);
    setShowLetter(false);
    setError("");
    setDraft(current => current ? { ...current, [key]: value } : current);
  };
  async function issue() {
    if (!id || !draft || !preview || issuing) return;
    if (!window.confirm(`Issue this offer to ${draft.name} and notify them by email?`)) return;
    setIssuing(true);
    setError("");
    try {
      setIssued(await runAdminAction<IssuedOffer>("applications", id, "issue-offer", { letter_terms: draft }));
      setShowLetter(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not issue the offer.");
    } finally {
      setIssuing(false);
    }
  }

  return <section className="offer-workspace">
    <header className="offer-toolbar"><div><Link to={workspace}>Senzoft HR</Link><h1>Offer letters</h1></div><div className="offer-toolbar-actions"><InstallOfferApp /><button className="offer-button secondary" onClick={logout}>Sign out</button></div></header>
    <nav className="offer-workspace-links"><a href={id ? `/admin/applications/${id}` : "/admin/applications"}>{id ? "Back to application" : "Admin applications"}</a>{id && <Link to={workspace}>Find another application</Link>}</nav>
    {error && <p className="offer-error" role="alert">{error}</p>}
    {loading && <p role="status">Loading application…</p>}
    {!id && <section className="offer-form-card"><label>Search by candidate, role or application ID<input type="search" value={search} onChange={event => { setSearch(event.target.value); setError(""); }} /></label>
      <ul className="offer-result-list">{applications.map(item => <li key={item.id}><Link to={`${workspace}/${item.id}`}><strong>{item.candidate_name}</strong><span>{item.job_title} · {item.id}</span></Link></li>)}</ul>
    </section>}
    {issued && <p role="status" className="offer-success">{issued.email_sent === undefined ? "Offer already issued." : issued.email_sent ? "Offer issued and email sent." : "Offer issued. Email delivery failed."}</p>}
    {issued && showLetter && ("compensation" in issued.letter_terms ? <OfferLetter letter={issued.letter_terms as OfferLetterData} /> : <p>This application has an offer created before the letter workspace was available.</p>)}
    {!issued && draft && <div className="offer-workspace-grid">
      <section className="offer-form-card"><h2>Offer details</h2><div className="offer-fields">
        {fields.map(([key, label, type]) => <label key={key}>{label}<input type={type || "text"} value={draft[key]} disabled={issuing}
          min={key === "annual_ctc" ? 12 : key === "joining_date" ? draft.offer_date : undefined}
          step={key === "annual_ctc" ? "0.01" : undefined} maxLength={key === "aadhaar_last4" ? 4 : undefined}
          inputMode={key === "aadhaar_last4" ? "numeric" : undefined}
          onChange={event => update(key, key === "aadhaar_last4" ? event.target.value.replace(/\D/g, "").slice(0, 4) : event.target.value)} /></label>)}
        <label>PF basis<select value={draft.pf} disabled={issuing} onChange={event => update("pf", event.target.value as OfferTerms["pf"])}><option value="capped">₹25,000 wage ceiling</option><option value="uncapped">Full applicable wages</option><option value="exempt">Employee outside PF coverage</option></select></label>
        <label>ESI coverage<select value={draft.esi} disabled={issuing} onChange={event => update("esi", event.target.value as OfferTerms["esi"])}><option value="outside">Outside coverage</option><option value="covered">Covered within new-enrolment ceiling</option><option value="employee-exempt">Covered · employee contribution exempt</option></select></label>
        <label className="offer-span">Candidate address<textarea value={draft.address} disabled={issuing} onChange={event => update("address", event.target.value)} rows={2} /></label>
        <label className="offer-span">Additional offer terms<textarea value={draft.notes} disabled={issuing} onChange={event => update("notes", event.target.value)} rows={3} /></label>
      </div></section>
      <section className="offer-form-card"><h2>Compensation estimate</h2>
        {preview ? <><CompensationTable data={preview.compensation} /><p>FY 2026–27 · New income-tax regime · Full-year Chennai payroll estimate</p>
          <div className="offer-actions"><button className="offer-button secondary" onClick={() => setShowLetter(!showLetter)}>{showLetter ? "Hide preview" : "Preview offer letter"}</button><button className="offer-button" onClick={() => void issue()} disabled={issuing}>{issuing ? "Issuing…" : "Issue and notify candidate"}</button></div></>
          : <p>Complete the offer details and enter annual CTC to calculate the salary breakdown.</p>}
      </section>
    </div>}
    {!issued && preview && showLetter && <OfferLetter letter={preview} />}
  </section>;
}
