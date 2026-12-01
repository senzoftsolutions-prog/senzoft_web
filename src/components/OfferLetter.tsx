import { useEffect, useState } from "react";
import { apiRequest } from "../services/api/client";
import "./offer-letter.css";

export type OfferTerms = {
  name: string; aadhaar_last4: string; address: string; role: string; department: string;
  reference: string; offer_date: string; joining_date: string; annual_ctc: string;
  pf: "capped" | "uncapped" | "exempt"; esi: "outside" | "covered" | "employee-exempt"; manager: string;
  workplace: string; arrangement: string; notes: string;
};
export type OfferLetterData = OfferTerms & {
  accept_by?: string;
  policy_version: "v1";
  compensation: {
    profession_tax_half_year: string;
    wage_basis: string;
    rows: { label: string; monthly: string; annual: string }[];
  };
};

const rupees = (amount: string) => Number(amount).toLocaleString("en-IN", { style: "currency", currency: "INR" });
const formatDate = (date: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" }).format(new Date(date));
const policyPages = [4, 5, 6, 7, 8, 9];
const policyLabels = [
  "Annexure B, employment terms, page 1", "Annexure B, employment terms, page 2",
  "Annexure B, employment terms, page 3", "Annexure C, benefits, leave and holidays",
  "Annexures D and E, joining documents and candidate declaration", "Annexures F and G, remote work and POSH",
];

function Letterhead() {
  return <header className="offer-letterhead">
    <img src="/media/senzoftweblogo-transparent.webp" alt="Senzoft" />
    <strong>Senzoft Software Solutions Private Limited</strong>
    <span>Sy. No. 203/10B, Featherlite, The Address, 200 Feet Radial Road, Zamin Pallavaram, Chennai, Tamil Nadu 600044</span>
    <span>senzoft.com · info@senzoft.com · +91 90472 11722</span>
  </header>;
}

export function CompensationTable({ data }: { data: OfferLetterData["compensation"] }) {
  return <table className="offer-pay-table"><thead><tr><th scope="col">Component</th><th scope="col">Monthly average</th><th scope="col">Annual</th></tr></thead>
    <tbody>{data.rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{rupees(row.monthly)}</td><td>{rupees(row.annual)}</td></tr>)}</tbody></table>;
}

export function OfferLetter({ letter, signedName, offerId }: { letter: OfferLetterData; signedName?: string; offerId?: string }) {
  const [printing, setPrinting] = useState(false);
  const [policyPagesData, setPolicyPagesData] = useState<string[]>([]);
  const [policyError, setPolicyError] = useState("");
  const [policyRetry, setPolicyRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setPolicyError("");
    setPolicyPagesData([]);
    const query = offerId ? `?offer=${encodeURIComponent(offerId)}` : "";
    void apiRequest<{ pages: string[] }>(`offer-policy/${letter.policy_version}/${query}`, { cache: "no-store" })
      .then(result => {
        if (result.pages.length !== policyPages.length) throw new Error("Incomplete annexures.");
        if (active) setPolicyPagesData(result.pages);
      })
      .catch(() => { if (active) setPolicyError("Could not load the annexures."); });
    return () => { active = false; };
  }, [letter.policy_version, offerId, policyRetry]);
  const print = async () => {
    setPrinting(true);
    try {
      const images = Array.from(document.querySelectorAll<HTMLImageElement>(".offer-letter img"));
      images.forEach(image => { image.loading = "eager"; });
      await Promise.all(images.map(image => image.decode()));
      const originalTitle = document.title;
      document.title = `Senzoft Offer - ${letter.name}`;
      try { window.print(); } finally { document.title = originalTitle; }
    } catch {
      window.alert("The offer pages could not be loaded. Check your connection and try again.");
    } finally {
      setPrinting(false);
    }
  };
  const deadline = letter.accept_by ? formatDate(letter.accept_by) : formatDate(letter.joining_date);
  const terms = [
    ["Designation", letter.role], ["Department", letter.department],
    ["Employment", "Full-time, permanent, subject to satisfactory probation"],
    ["Place of work", letter.workplace], ["Work arrangement", letter.arrangement],
    ["Date of joining", formatDate(letter.joining_date)], ["Reporting manager", letter.manager],
    ["Annual cost to company", rupees(letter.annual_ctc)], ["Variable pay", "Not applicable"],
    ["Probation", "Six months from joining"], ["Notice period", "30 days during probation and 90 days after confirmation"],
    ["Minimum service period", "Six months from joining, subject to Annexure B"],
  ];
  return <>
    <div className="offer-print-actions"><button type="button" className="offer-button secondary" onClick={() => void print()} disabled={printing || !policyPagesData.length}>{printing ? "Preparing pages…" : "Print / Save as PDF"}</button>
      {policyError && <p role="alert">{policyError} <button type="button" className="offer-button secondary" onClick={() => setPolicyRetry(count => count + 1)}>Retry</button></p>}
    </div>
    <article className="offer-letter">
      <section className="offer-paper"><Letterhead />
        <p className="offer-eyebrow">Private &amp; confidential</p>
        <p>Ref. {letter.reference} · {formatDate(letter.offer_date)}</p>
        <h2>Offer of employment</h2>
        <p><strong>{letter.name}</strong><br />{letter.address}{letter.aadhaar_last4 && <><br />Aadhaar ending {letter.aadhaar_last4}</>}</p>
        <p>Dear {letter.name},</p>
        <p>We are pleased to offer you employment as {letter.role} on the terms in this letter and Annexures A–G.</p>
        <h3>Principal terms of employment</h3>
        <dl className="offer-terms-list">{terms.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <h3>Governing documents</h3><p>This offer, its annexures, the appointment letter issued on joining and applicable company policies govern the employment. Annexure B governs any conflict with this summary, subject to law.</p>
      </section>
      <section className="offer-paper"><Letterhead />
        <h2>Conditions and next steps</h2>
        <p>This offer is conditional on satisfactory verification of credentials, the joining documents in Annexure D, a signed declaration and, where applicable, a relieving letter, medical fitness and proof of degree completion. Material misrepresentation may result in withdrawal or termination following due procedure.</p>
        <ol><li>Review the offer and Annexures A–G.</li><li>Accept and sign by {deadline}.</li><li>Complete the background verification and submit the joining documents.</li><li>Contact HR if you need to discuss a change to your joining date.</li><li>Report as instructed by HR. Your appointment letter will be issued after joining formalities.</li></ol>
        {letter.notes && <p className="offer-notes">{letter.notes}</p>}
        <p>For Senzoft Software Solutions Private Limited</p>
        <p><strong>A Firdous</strong><br />Managing Director · Authorised signatory</p>
      </section>
      <section className="offer-paper"><Letterhead />
        <h2>Annexure A · Compensation structure</h2>
        <p>{letter.name} · {letter.role} · Effective {formatDate(letter.joining_date)}</p>
        <CompensationTable data={letter.compensation} />
        <p className="offer-salary-note">Chennai profession tax is {rupees(letter.compensation.profession_tax_half_year)} per full half-year at this gross pay. Gratuity is an employer provision, with payment subject to statutory eligibility. Monthly amounts are rounded averages. TDS is a full-year salaried resident estimate under the FY 2026–27 new regime. Actual payroll can vary with date of joining, declarations, coverage and prior income.</p>
      </section>
      {policyPagesData.map((source, index) => <section key={policyLabels[index]} className="offer-policy-page"><img width={1191} height={1684} src={source} alt={policyLabels[index]} /></section>)}
      <section className="offer-paper"><Letterhead />
        <h2>Acceptance of offer</h2>
        <p>I, {letter.name}, confirm that I have read and accept this offer and Annexures A–G, including the candidate declaration, confidentiality, return of company property, minimum service period, notice period and POSH policy, subject to applicable law.</p>
        <p>I confirm my joining on {formatDate(letter.joining_date)}.</p>
        <p>Candidate signature: {signedName || "_____________________________"}</p>
        <p>Date: _____________________ &nbsp; Place: _____________________</p>
        <p>For Senzoft Software Solutions Private Limited<br /><strong>A Firdous</strong><br />Managing Director · Authorised signatory</p>
      </section>
    </article>
  </>;
}
