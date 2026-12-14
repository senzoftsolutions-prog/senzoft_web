import { apiRequest } from "./client";
import type { OfferLetterData } from "../../components/OfferLetter";

export type HRKind = "APPOINTMENT" | "ONBOARDING" | "ID_CARD";
export type HRDetails = { reference: string; issue_date: string; joining_date: string; employee_id: string; location: string; reporting_time: string; meeting_url: string; manager: string; notes: string };
export type IDDetails = { name: string; phone: string; blood_group: string; emergency_contact: string; photo: string };
export type HRDocument = { id: string; kind: HRKind; status: string; application_id: string; candidate_name: string; candidate_email: string; job_title: string; details: HRDetails & { id_details?: IDDetails }; email_sent: boolean; signed_name: string; signed_at?: string };
export type SavedOffer = { scan_uploaded_at?: string | null; created_at: string; joining_date?: string; id: string; application_id: string; candidate_name: string; job_title: string; status: string; letter_terms: OfferLetterData };
export type PDFPreview = { pdf: string; pages: string[] };
export const getHRDocument = (id: string) => apiRequest<HRDocument>(`hr-documents/${id}/`);
export const actOnHRDocument = (id: string, action: string, values: object = {}) => apiRequest<HRDocument>(`hr-documents/${id}/`, { method: "POST", body: JSON.stringify({ action, ...values }) });

export function downloadDocument(pdf: string, name: string) {
  const bytes = Uint8Array.from(atob(pdf), character => character.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${name.replace(/[^\p{L}\p{N}_-]/gu, "_")}.pdf`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
