import "./offer-letter.css";
import { TemplateOfferLetter } from "./TemplateOfferLetter";

export type OfferTerms = {
  email?: string; phone?: string;
  salutation?: string; consultancy?: string; name: string; aadhaar_number?: string; aadhaar_last4?: string; address: string; role: string; department: string;
  reference: string; offer_date: string; joining_date: string; annual_ctc: string;
  pf: "capped" | "uncapped" | "exempt"; esi: "outside" | "covered" | "employee-exempt"; manager: string;
  workplace: string; arrangement: string; notes: string;
};
export type OfferLetterData = OfferTerms & {
  revision?: number;
  template_version?: "v2" | "v3";
  accept_by?: string;
  policy_version: "v1";
  compensation: {
    profession_tax_half_year: string;
    wage_basis: string;
    rows: { label: string; monthly: string; annual: string }[];
  };
};

const rupees = (amount: string) => Number(amount).toLocaleString("en-IN", { style: "currency", currency: "INR" });
export function CompensationTable({ data }: { data: OfferLetterData["compensation"] }) {
  return <table className="offer-pay-table"><thead><tr><th scope="col">Component</th><th scope="col">Monthly average</th><th scope="col">Annual</th></tr></thead>
    <tbody>{data.rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{rupees(row.monthly)}</td><td>{rupees(row.annual)}</td></tr>)}</tbody></table>;
}

export function OfferLetter({ letter, signedName, offerId }: { letter: OfferLetterData; signedName?: string; offerId?: string }) {
  return <TemplateOfferLetter letter={letter} signedName={signedName} offerId={offerId} />;
}
