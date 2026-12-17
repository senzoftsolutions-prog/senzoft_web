import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { CompensationTable, OfferLetter, type OfferLetterData, type OfferTerms } from "../../components/OfferLetter";
import { getAdminRecord, getAdminResource, runAdminAction, type AdminApplication, type AdminCandidate, type AdminJob } from "../../services/api/admin";
import "./offer-workspace.css";
import { OfferNavigation } from "../../components/OfferNavigation";
import { TemplateOfferLetter } from "../../components/TemplateOfferLetter";
import { UserRound, BriefcaseBusiness, Save, Send } from "lucide-react";
import { OfferStudioHeader } from "./OfferStudioHeader";
import { apiRequest } from "../../services/api/client";

const workspace = "/offer-app";
type IssuedOffer = { status: string; id: string; letter_terms: OfferLetterData | Record<string, never>; email_sent?: boolean };
const today = () => {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
};

const fields = [
  ["name", "Full name"], ["aadhaar_number", "Aadhaar number (12 digits)"],
  ["role", "Designation"], ["department", "Department"],
  ["offer_date", "Offer date", "date"], ["joining_date", "Joining date", "date"],
  ["annual_ctc", "Annual CTC (₹)", "number"], ["manager", "Reporting to"],
  ["workplace", "Place of work"], ["arrangement", "Work arrangement"],
] as const;

export default function AdminOfferWorkspace() {
  const { id } = useParams();
  return <OfferWorkspace key={id || "index"} id={id} />;
}

function OfferWorkspace({ id }: { id?: string }) {
  const referenceBase = id?.replace(/^APP-/i, "").toUpperCase() ?? "";
  const referencePrefix = `SZ/HR/OL/${referenceBase}`;
  const [params] = useSearchParams();
  const revising = params.get("revise") === "1";
  const [version, setVersion] = useState<number>();
  const [draft, setDraft] = useState<OfferTerms>();
  const [preview, setPreview] = useState<OfferLetterData>();
  const [reviewMessage, setReviewMessage] = useState("");
  const [reviewCheck, setReviewCheck] = useState(0);
  const [pay, setPay] = useState<OfferLetterData["compensation"]>();
  const [payError, setPayError] = useState("");
  const [calculating, setCalculating] = useState(false);
  const [issued, setIssued] = useState<IssuedOffer>();
  const [contact, setContact] = useState<Pick<AdminCandidate, "email" | "phone">>();
  const [loading, setLoading] = useState(Boolean(id));
  const [action, setAction] = useState<"save" | "send">();
  const [saved, setSaved] = useState(false);
  const [downloadSlot, setDownloadSlot] = useState<HTMLDivElement | null>(null);
  const issuing = Boolean(action);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [applications, setApplications] = useState<AdminApplication[]>([]);

  const annualCtc = draft?.annual_ctc ?? "";
  const pf = draft?.pf ?? "uncapped";
  const esi = draft?.esi ?? "outside";

  useEffect(() => {
    setPay(undefined);
    setPayError("");
    if (!annualCtc) { setCalculating(false); return; }
    if (!Number.isFinite(Number(annualCtc)) || Number(annualCtc) < 12) {
      setCalculating(false);
      setPayError("Enter an annual CTC of at least ₹12.");
      return;
    }
    let active = true;
    setCalculating(true);
    const timer = window.setTimeout(() => {
      void apiRequest<OfferLetterData["compensation"]>("offer-compensation/", {
        method: "POST", body: JSON.stringify({ annual_ctc: annualCtc, pf, esi }),
      }).then(data => { if (active) setPay(data); })
        .catch(reason => { if (active) setPayError(reason instanceof Error ? reason.message : "Could not calculate the salary breakdown."); })
        .finally(() => { if (active) setCalculating(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [annualCtc, pf, esi]);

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
        const existing = offers.results[0];
        const editable = revising && existing && ["ISSUED", "VIEWED"].includes(existing.status) && existing.letter_terms.compensation;
        if (existing && existing.status !== "DRAFT" && !editable) { setIssued(existing); return; }
        if (existing?.letter_terms.compensation) {
          if (editable) setVersion(existing.letter_terms.revision ?? 1);
          const terms = existing.letter_terms as OfferLetterData;
          const aadhaar_number = terms.aadhaar_number ??
            (await getAdminRecord<AdminCandidate>("candidates", application.candidate_id)).aadhaar_number;
          if (ignore) return;
          setDraft({ ...terms, aadhaar_number, aadhaar_last4: undefined });
          setContact({ email: existing.letter_terms.email ?? "", phone: existing.letter_terms.phone ?? "" });
          setSaved(true);
          return;
        }
        const [candidate, job] = await Promise.all([
          getAdminRecord<AdminCandidate>("candidates", application.candidate_id),
          getAdminRecord<AdminJob>("jobs", application.job_id),
        ]);
        if (ignore) return;
        setContact({ email: candidate.email, phone: candidate.phone });
        setDraft({
          email: candidate.email, phone: candidate.phone,
          salutation: "", consultancy: "Direct", name: application.candidate_name, aadhaar_number: candidate.aadhaar_number.replace(/\D/g, ""),
          address: [candidate.address_line1, candidate.address_line2, candidate.city, candidate.state, candidate.postal_code].filter(Boolean).join(", "),
          role: job.title, department: job.department, reference: "",
          offer_date: today(), joining_date: "", annual_ctc: "", pf: "uncapped", esi: "outside",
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
  }, [id, revising]);

  useEffect(() => {
    if (!id || !draft || issued || !draft.joining_date || Number(draft.annual_ctc) < 12 ||
        !draft.reference.startsWith(referencePrefix) || !/^\d{3}$/.test(draft.reference.slice(referencePrefix.length)) ||
        fields.some(([key]) => key !== "aadhaar_number" && !draft[key].trim()) ||
        (draft.aadhaar_number && draft.aadhaar_number.length !== 12)) return;
    let ignore = false;
    const timer = window.setTimeout(() => {
      void runAdminAction<OfferLetterData & { review_message?: string }>("applications", id, "preview-offer", { ...draft, revise_version: version })
        .then(({ review_message, ...letter }) => {
          if (!ignore) {
            setReviewMessage(review_message ?? "");
            setPreview(letter);
          }
        })
        .catch(reason => { if (!ignore) setError(reason instanceof Error ? reason.message : "Could not calculate compensation."); });
    }, 350);
    return () => { ignore = true; clearTimeout(timer); };
  }, [draft, id, issued, referencePrefix, reviewCheck, version]);

  const update = <K extends keyof OfferTerms>(key: K, value: OfferTerms[K]) => {
    if (key === "annual_ctc" || key === "pf" || key === "esi") setPay(undefined);
    setReviewMessage("");
    setSaved(false);
    setPreview(undefined);
    setError("");
    setDraft(current => current ? { ...current, [key]: value } : current);
  };
  async function submitOffer(mode: "save" | "send") {
    if (!id || !draft || !preview || issuing) return;
    if (version && !window.confirm(`Publish revision ${version + 1} to ${draft.name}'s portal${mode === "send" ? " and email them" : ""}?`)) return;
    if (!version && mode === "send" && !window.confirm(`Issue this offer to ${draft.name} and notify them by email?`)) return;
    setAction(mode);
    setError("");
    try {
      const endpoint = version ? "revise-offer" : mode === "save" ? "save-offer" : "issue-offer";
      const result = await runAdminAction<IssuedOffer>("applications", id, endpoint, {
        letter_terms: draft, revise_version: version, notify: mode === "send",
      });
      if (mode === "save" && !version) setSaved(true);
      else setIssued(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not complete the offer action.");
    } finally {
      setAction(undefined);
    }
  }

  const renderField = ([key, label, type]: readonly [typeof fields[number][0], string, string?]) => (
    <label key={key} className={key === "role" ? "offer-span" : undefined}>{label}<input type={type || "text"} value={draft?.[key] ?? ""} disabled={issuing}
          min={key === "annual_ctc" ? 12 : key === "joining_date" ? draft?.offer_date : undefined}
          step={key === "annual_ctc" ? "0.01" : undefined} maxLength={key === "aadhaar_number" ? 14 : undefined}
          inputMode={key === "aadhaar_number" ? "numeric" : undefined}
          onChange={event => update(key, key === "aadhaar_number" ? event.target.value.replace(/\D/g, "").slice(0, 12) : event.target.value)} /></label>
  );

  return <section className={draft && !issued ? "offer-workspace offer-workspace-editing" : "offer-workspace"}>
    <OfferStudioHeader />
    <OfferNavigation creating />
    {error && <p className="offer-error" role="alert">{error}</p>}
    {loading && <p role="status">Loading application…</p>}
    {!id && <section className="offer-form-card"><label>Search by candidate, role or application ID<input type="search" value={search} onChange={event => { setSearch(event.target.value); setError(""); }} /></label>
      <ul className="offer-result-list">{applications.map(item => <li key={item.id}><Link to={`${workspace}/${item.id}`}><strong>{item.candidate_name}</strong><span>{item.job_title} · {item.id}</span></Link></li>)}</ul>
    </section>}
    {issued && <p role="status" className="offer-success">{issued.email_sent === undefined ? version ? "Revision published to the candidate portal." : "Offer already issued." : issued.email_sent ? "Offer issued and email sent." : "Offer issued. Email delivery failed."}</p>}
    {issued && ("compensation" in issued.letter_terms ? <OfferLetter letter={issued.letter_terms as OfferLetterData} offerId={issued.id} /> : <p>This application has an offer created before the letter workspace was available.</p>)}
    {!issued && draft && <div className="offer-workspace-grid">
      <section className="offer-editor" aria-label="Offer details">
        <div className="offer-form-card">
          <h2><UserRound /> Candidate</h2>
          <div className="offer-fields">
            <label>Salutation<select value={draft.salutation ?? ""} disabled={issuing} onChange={event => update("salutation", event.target.value)}>
              <option value="">None</option>{["Mr.", "Ms.", "Mrs.", "Mx.", "Dr."].map(title => <option key={title}>{title}</option>)}
            </select></label>
            {renderField(fields[0])}
            <label className="offer-span">Candidate email<input type="email" value={contact?.email ?? ""} readOnly /></label>
            <label className="offer-span">Mobile number<input type="tel" value={contact?.phone ?? ""} readOnly /></label>
            <label className="offer-span">Consultancy name<input maxLength={120} value={draft.consultancy ?? ""} disabled={issuing} onChange={event => update("consultancy", event.target.value)} />
              <small>Use Direct for candidates who applied without a consultancy.</small>
            </label>
            <label className="offer-span">Address<textarea value={draft.address} disabled={issuing} onChange={event => update("address", event.target.value)} rows={3} /></label>
            {renderField(fields[2])}{renderField(fields[3])}{renderField(fields[7])}
          </div>
          <h2><BriefcaseBusiness /> Employment</h2>
          <div className="offer-fields">
            {fields.filter(([key]) => !["name", "role", "department", "manager"].includes(key)).map(renderField)}
            <label>Reference suffix
              <input inputMode="numeric" pattern="[0-9]{3}" maxLength={3} placeholder="000" disabled={issuing}
                value={draft.reference.slice(referencePrefix.length)}
                onChange={event => update("reference", referencePrefix + event.target.value.replace(/\D/g, "").slice(0, 3))} />
              <small>Enter three digits after {referenceBase}.</small>
            </label>
            <label>Offer reference number
              <input readOnly value={draft.reference || referencePrefix} />
            </label>
        <label>PF basis<select value={draft.pf} disabled={issuing} onChange={event => update("pf", event.target.value as OfferTerms["pf"])}><option value="capped">₹25,000 wage ceiling</option><option value="uncapped">12% of half CTC / basic</option><option value="exempt">Employee outside PF coverage</option></select></label>
        <label>ESI coverage<select value={draft.esi} disabled={issuing} onChange={event => update("esi", event.target.value as OfferTerms["esi"])}><option value="outside">Outside coverage</option><option value="covered">Covered within new-enrolment ceiling</option><option value="employee-exempt">Covered · employee contribution exempt</option></select></label>
        <label className="offer-span">Additional offer terms<textarea value={draft.notes} disabled={issuing} onChange={event => update("notes", event.target.value)} rows={3} /></label>
      </div>
      <h2>Compensation estimate</h2>
        <p>Gross pay equals CTC less employer PF and the gratuity provision. Employer ESI is shown separately. Monthly professional tax is a half-yearly deduction averaged over six months.</p>
        {calculating && <p role="status">Calculating salary breakdown…</p>}
        {payError && <p role="alert">{payError}</p>}
        {pay ? <><CompensationTable data={pay} /><p>FY 2026–27 · New income-tax regime · Full-year Chennai payroll estimate</p>
          </> : !calculating && !payError && <p>Enter annual CTC to calculate the monthly and annual salary breakdown automatically.</p>}
          {reviewMessage && <div className="offer-review-notice" role="status">
            <p>{reviewMessage} {!version && "You can still save and download the offer."}</p>
            <a href={`/admin/applications/${id}#application-documents`} target="_blank" rel="noopener noreferrer">Open documents</a>
            <button type="button" onClick={() => { setError(""); setReviewCheck(value => value + 1); }}>Recheck status</button>
          </div>}
          <div className="offer-controls">
            <button className="offer-button secondary" onClick={() => void submitOffer("save")} disabled={!preview || issuing || saved || !!(version && reviewMessage)}><Save />{action === "save" ? "Saving..." : version ? "Save revision" : "Save offer"}</button>
            <button className="offer-button secondary" onClick={() => void submitOffer("send")} disabled={!preview || issuing || !!reviewMessage || !!(version && saved)}><Send />{action === "send" ? "Sending..." : "Send email"}</button>
            <div ref={setDownloadSlot} className="offer-download-slot" />
            <small role="status">{version ? "Saving publishes the revised offer to the candidate portal." : saved ? <>Saved in <Link to="/offer-app/workflows/created-offers">Created Offers</Link>. No email sent.</> : preview ? "Save keeps this offer private until you send it." : "Complete the required fields to save, send or download."}</small>
          </div>
        </div>
      </section>
      <section className="offer-preview-pane" aria-label="Live offer letter preview">
        <div className="offer-preview-heading"><h2>Live preview</h2><span>10-page offer letter · Scroll to review</span></div>
        <TemplateOfferLetter downloadSlot={downloadSlot} letter={preview ?? (draft.aadhaar_number?.length === 12 ? draft : { ...draft, aadhaar_number: "" })} draft={!preview} />
      </section>
    </div>}
  </section>;
}
