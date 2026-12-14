import CandidateAssessmentPage from "./pages/CandidateAssessmentPage";
import { lazy, useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { CandidateAuthProvider } from "./CandidateAuth";
import { CandidateProtected, CandidateSupportLayout } from "./CandidateLayout";
import { CandidateForgotPasswordPage, CandidateLoginPage } from "./pages/CandidateAuthPages";
import "../styles/candidate.css";

const CandidateHRDocumentsPage = lazy(() => import("./pages/CandidateHRDocumentsPage"));
const CandidateRegisterPage = lazy(() => import("./pages/CandidateRegisterPage"));
const CandidateApplyPage = lazy(() => import("./pages/CandidateApplyPage"));
const CandidateHelpPage = lazy(() => import("./pages/CandidateHelpPage"));
function lazyPortalPage(name: keyof typeof import("./pages/CandidatePortalPages")) {
  return lazy(async () => ({ default: (await import("./pages/CandidatePortalPages"))[name] }));
}
const CandidateApplicationDetailPage = lazyPortalPage("CandidateApplicationDetailPage");
const CandidateApplicationsPage = lazyPortalPage("CandidateApplicationsPage");
const CandidateBgvPage = lazyPortalPage("CandidateBgvPage");
const CandidateDashboardPage = lazyPortalPage("CandidateDashboardPage");
const CandidateDocumentsPage = lazyPortalPage("CandidateDocumentsPage");
const CandidateEventsPage = lazyPortalPage("CandidateEventsPage");
const CandidateInterviewDetailPage = lazyPortalPage("CandidateInterviewDetailPage");
const CandidateJoiningPage = lazyPortalPage("CandidateJoiningPage");
const CandidateNotificationsPage = lazyPortalPage("CandidateNotificationsPage");
const CandidateOfferDetailPage = lazyPortalPage("CandidateOfferDetailPage");
const CandidateOffersPage = lazyPortalPage("CandidateOffersPage");
const CandidateProfilePage = lazyPortalPage("CandidateProfilePage");

function PrivateMetadata() { useEffect(() => { let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]'); if (!meta) { meta=document.createElement("meta"); meta.name="robots"; document.head.appendChild(meta); } meta.content="noindex, nofollow"; }, []); return null; }
export default function CandidateApp() { return <CandidateAuthProvider><PrivateMetadata /><Routes><Route element={<CandidateSupportLayout />}><Route path="help" element={<CandidateHelpPage />} /></Route><Route path="login" element={<CandidateLoginPage />} /><Route path="register" element={<CandidateRegisterPage />} /><Route path="forgot-password" element={<CandidateForgotPasswordPage />} /><Route path="reset-password" element={<CandidateForgotPasswordPage />} /><Route element={<CandidateProtected />}><Route index element={<Navigate to="dashboard" replace />} /><Route path="dashboard" element={<CandidateDashboardPage />} /><Route path="profile" element={<CandidateProfilePage />} /><Route path="apply/:jobId" element={<CandidateApplyPage />} /><Route path="applications" element={<CandidateApplicationsPage />} /><Route path="applications/:id" element={<CandidateApplicationDetailPage />} /><Route path="events" element={<CandidateEventsPage />} /><Route path="interviews" element={<Navigate to="/candidate/events" replace />} /><Route path="interviews/:id" element={<CandidateInterviewDetailPage />} /><Route path="assessments/:id" element={<CandidateAssessmentPage />} /><Route path="documents" element={<CandidateDocumentsPage />} /><Route path="background-verification" element={<CandidateBgvPage />} /><Route path="offers" element={<CandidateOffersPage />} /><Route path="offers/:id" element={<CandidateOfferDetailPage />} /><Route path="hr-documents/:id?" element={<CandidateHRDocumentsPage />} /><Route path="joining" element={<CandidateJoiningPage />} /><Route path="notifications" element={<CandidateNotificationsPage />} /></Route><Route path="*" element={<Navigate to="dashboard" replace />} /></Routes></CandidateAuthProvider>; }
