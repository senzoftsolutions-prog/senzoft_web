import { apiRequest } from "./client";

export type Page<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};
export type StatusCount = { current_status: string; count: number };
export type AdminJob = {
  id: string;
  title: string;
  slug: string;
  department: string;
  business_unit: string;
  location: string;
  additional_locations: string[];
  work_mode: string;
  employment_type: string;
  experience_level: string;
  minimum_experience: number;
  maximum_experience: number | null;
  description: string;
  responsibilities: string[];
  required_skills: string[];
  preferred_skills: string[];
  qualifications: string[];
  benefits: string[];
  reporting_to: string;
  travel_requirement: string;
  hiring_eligibility: string;
  relocation_assistance: string;
  about_company: string;
  seo_title: string;
  seo_description: string;
  number_of_openings: number;
  application_deadline: string | null;
  status: string;
  applications_count: number;
  published_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
};
export type AdminApplication = {
  id: string;
  candidate_id: string;
  candidate_name: string;
  candidate_email: string;
  job_id: string;
  job_title: string;
  applied_at: string;
  current_status: string;
  source: string;
  resume_version: Record<string, unknown>;
  profile_snapshot: Record<string, unknown>;
  recruiter_name: string | null;
  hiring_manager_name: string | null;
  status_history: Array<{
    previous_status: string;
    new_status: string;
    changed_by: string;
    reason: string;
    timestamp: string;
  }>;
  attachments: ApplicationAttachment[];
  updated_at: string;
};
export type ApplicationAttachment = {
  id: string;
  attachment_type: string;
  title: string;
  url: string;
  file_url: string;
  note: string;
  visible_to_candidate: boolean;
  uploaded_by_name: string;
  created_at: string;
};
export type AdminCandidate = {
  id: string;
  name: string;
  email: string;
  phone: string;
  location: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  permanent_address_line1: string;
  permanent_address_line2: string;
  permanent_city: string;
  permanent_state: string;
  permanent_postal_code: string;
  permanent_country: string;
  experience_type: "FRESHER" | "EXPERIENCED" | "";
  years_of_experience: number | null;
  relevant_years_experience: number | null;
  relevant_experience_summary: string;
  aadhaar_number: string;
  pan_number: string;
  passport_available: boolean;
  passport_number: string;
  professional_summary: string;
  skills: string[];
  experience: unknown[];
  education: unknown[];
  certifications: unknown[];
  resume_metadata: Record<string, unknown>;
  applications_count: number;
  latest_application_at: string | null;
  latest_status: string | null;
  created_at: string;
  updated_at: string;
};
export type AdminDocument = {
  id: string;
  candidate_id: string;
  candidate_name: string;
  application_id: string | null;
  document_type: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  upload_status: string;
  uploaded_at: string | null;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
};
export type AdminInterview = {
  id: string;
  application_id: string;
  candidate_id: string;
  candidate_name: string;
  job_id: string;
  job_title: string;
  interview_type: string;
  status: string;
  expires_at?: string | null;
  scheduled_at: string | null;
  interviewer_name: string | null;
  result: Record<string, unknown>;
  configuration?: Record<string, unknown>;
};
export type DashboardData = {
  counts: Record<
    | "jobs"
    | "applications"
    | "candidates"
    | "interviews"
    | "pending_bgv"
    | "offers",
    number
  >;
  recent_applications: AdminApplication[];
  recent_jobs: AdminJob[];
  upcoming_interviews: AdminInterview[];
  status_distribution: StatusCount[];
};

const queryString = (params: Record<string, string | number | undefined>) => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "") query.set(key, String(value));
  });
  const text = query.toString();
  return text ? `?${text}` : "";
};

export const getDashboard = () => apiRequest<DashboardData>("admin/dashboard/");
export const getAdminResource = <T>(
  resource: string,
  params: Record<string, string | number | undefined> = {},
) => apiRequest<Page<T>>(`admin/${resource}/${queryString(params)}`);
export const getAdminRecord = <T>(resource: string, id: string) =>
  apiRequest<T>(`admin/${resource}/${encodeURIComponent(id)}/`);
export const getAdminApplicationStatusDraft = (id: string, status: string) =>
  apiRequest<{ message: string }>(`admin/applications/${encodeURIComponent(id)}/status-draft/?status=${encodeURIComponent(status)}`);
export const deleteAdminApplication = (id: string) =>
  apiRequest<void>(`admin/applications/${encodeURIComponent(id)}/`, { method: "DELETE" });
export const createAdminRecord = <T>(resource: string, body: unknown) =>
  apiRequest<T>(`admin/${resource}/`, {
    method: "POST",
    body: JSON.stringify(body),
  });
export const updateAdminRecord = <T>(
  resource: string,
  id: string,
  body: unknown,
) =>
  apiRequest<T>(`admin/${resource}/${encodeURIComponent(id)}/`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
export const runAdminAction = <T>(
  resource: string,
  id: string,
  action: string,
  body: unknown = {},
) =>
  apiRequest<T>(`admin/${resource}/${encodeURIComponent(id)}/${action}/`, {
    method: "POST",
    body: JSON.stringify(body),
  });
export const getAdminAction = <T>(resource: string, id: string, action: string, preview = false) =>
  apiRequest<T>(`admin/${resource}/${encodeURIComponent(id)}/${action}/${preview ? "?preview=1" : ""}`);
export const getAdminApplicationResume = (applicationId: string, preview = false) =>
  apiRequest<{ download_url: string; expires_in: number; file_name: string }>(
    `admin/applications/${encodeURIComponent(applicationId)}/resume-download/${preview ? "?preview=1" : ""}`,
  );
export const uploadApplicationAttachment = (
  applicationId: string,
  body: FormData,
) =>
  apiRequest<ApplicationAttachment>(
    `admin/applications/${encodeURIComponent(applicationId)}/attachments/`,
    { method: "POST", body },
  );
export const deleteApplicationAttachment = (
  applicationId: string,
  attachmentId: string,
) =>
  apiRequest<void>(
    `admin/applications/${encodeURIComponent(applicationId)}/attachments/${encodeURIComponent(attachmentId)}/`,
    { method: "DELETE" },
  );
export const getAdminDocumentDownload = (id: string) =>
  apiRequest<{ download_url: string; expires_in: number }>(
    `admin/documents/${encodeURIComponent(id)}/download/`,
  );
