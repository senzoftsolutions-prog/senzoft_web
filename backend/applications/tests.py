from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient
from unittest.mock import MagicMock, patch
from datetime import datetime, timedelta, timezone as utc_timezone
from decimal import Decimal
from pathlib import Path
from io import StringIO
from urllib.parse import urlsplit
import tempfile

from accounts.models import User
from audit.models import AuditLog
from careers.models import CandidateProfile, Job
from .models import Application, ApplicationStatusHistory, BackgroundVerification, Document, Interview, InterviewQuestion, InterviewResponse, Joining, Offer
from .offer_terms import annual_income_tax, chennai_profession_tax, compensation
from notifications.models import Notification


class RecruitmentFoundationTests(TestCase):
    def test_gratuity_is_reserved_once_within_ctc(self):
        result = compensation(Decimal("300000"), "uncapped", "outside")
        rows = {row["label"]: row for row in result["rows"]}
        self.assertEqual(rows["Gross pay"]["monthly"], "22934.83")
        self.assertEqual(rows["Gratuity provision"]["monthly"], "565.18")
        self.assertEqual(rows["Net pay before TDS"]["monthly"], "21316.49")
        self.assertEqual(rows["Estimated take-home"]["annual"], "255797.90")

    def test_offer_compensation_uses_separate_pf_bases_and_chennai_deductions(self):
        result = compensation(Decimal("450000"), "uncapped", "outside")
        rows = {row["label"]: Decimal(row["annual"]) for row in result["rows"]}
        self.assertEqual(rows["Employer provident fund"], 27000)
        self.assertEqual(rows["Employee provident fund"], 25380)
        self.assertEqual(rows["Gross pay"], Decimal("412826.85"))
        self.assertEqual(rows["Basic salary"], 211500)
        self.assertEqual(rows["House rent allowance"], 105750)
        self.assertEqual(rows["Special allowance"], Decimal("95576.85"))
        self.assertEqual(rows["Gratuity provision"], Decimal("10173.15"))
        self.assertEqual(rows["Gross pay"] + rows["Employer provident fund"] + rows["Gratuity provision"], rows["Annual CTC"])
        self.assertEqual(rows["Chennai profession tax"], 2500)
        self.assertEqual(rows["Estimated take-home"], Decimal("384946.85"))
        capped = compensation(Decimal("1200000"), "capped", "outside")
        capped_rows = {row["label"]: row["monthly"] for row in capped["rows"]}
        self.assertEqual(capped_rows["Employer provident fund"], "3000.00")
        self.assertEqual(capped_rows["Employee provident fund"], "3000.00")
        self.assertEqual(chennai_profession_tax(45001), 930)
        self.assertEqual(annual_income_tax(Decimal("1275000")), 0)
        self.assertEqual(annual_income_tax(Decimal("1280000")), 5200)
        self.assertEqual(annual_income_tax(Decimal("2000000")), 192400)

    @patch("config.admin_api.send_offer_notice", return_value=1)
    @patch("applications.views.send_application_update")
    @patch("django.utils.timezone.now", return_value=datetime(2026, 12, 1, 10, tzinfo=utc_timezone.utc))
    def test_structured_offer_preview_and_issue(self, _now, _status_email, email):
        application = Application.objects.create(
            candidate=self.candidate, job=self.job, current_status=Application.Status.BGV_COMPLETED,
        )
        payload = {
            "name": "Example Candidate", "aadhaar_last4": "4321", "address": "Chennai",
            "role": "Software Engineer", "department": "Engineering", "reference": "SZ/HR/OL/TEST",
            "offer_date": "2026-12-01", "joining_date": "2026-12-03", "annual_ctc": "450000",
            "pf": "capped", "esi": "outside", "manager": "HR", "workplace": "Chennai",
            "arrangement": "On-site", "notes": "",
        }
        admin = APIClient()
        admin.force_authenticate(self.superadmin)
        url = f"/api/v1/admin/applications/{application.public_id}"
        incomplete = admin.post(f"{url}/preview-offer/", payload, format="json")
        self.assertEqual(incomplete.status_code, 200)
        self.assertIn("review_message", incomplete.data)
        self.assertEqual(admin.post(f"{url}/issue-offer/", {"letter_terms": payload}, format="json").status_code, 400)
        document = Document.objects.create(
            candidate=self.candidate, application=application, document_type=Document.Type.PAN,
            file_name="pan.pdf", file_size=100, mime_type="application/pdf", storage_key="test/pan.pdf",
            upload_status=Document.UploadStatus.UPLOADED,
        )
        preview = admin.post(f"{url}/preview-offer/", payload, format="json")
        self.assertEqual(preview.status_code, 200, preview.data)
        self.assertFalse(Offer.objects.filter(application=application).exists())
        email.assert_not_called()
        saved = admin.post(f"{url}/save-offer/", {"letter_terms": payload}, format="json")
        self.assertEqual(saved.status_code, 200, saved.data)
        self.assertEqual(saved.data["status"], "DRAFT")
        self.assertIsNone(saved.data["issued_at"])
        draft_id = saved.data["id"]
        self.assertIn("review_message", preview.data)
        self.assertNotIn("review_message", saved.data["letter_terms"])
        self.assertEqual(admin.post("/api/v1/offer-document/", {"offer_id": draft_id}, format="json").status_code, 200)
        self.assertEqual(admin.post(f"{url}/issue-offer/", {"letter_terms": payload}, format="json").status_code, 400)
        document.upload_status = Document.UploadStatus.REVIEWED
        document.save()
        preview = admin.post(f"{url}/preview-offer/", payload, format="json")
        self.assertNotIn("review_message", preview.data)
        self.assertEqual(admin.get("/api/v1/admin/offers/").data["results"][0]["id"], draft_id)
        candidate = APIClient()
        candidate.force_authenticate(self.candidate_user)
        self.assertEqual(candidate.get("/api/v1/candidates/me/offers/").data["count"], 0)
        self.assertEqual(candidate.get(f"/api/v1/candidates/me/offers/{draft_id}/").status_code, 404)
        self.assertEqual(candidate.post("/api/v1/offer-document/", {"offer_id": draft_id}, format="json").status_code, 404)
        revised = admin.post(f"{url}/save-offer/", {"letter_terms": {**payload, "notes": "Revised"}}, format="json")
        self.assertEqual(revised.data["id"], draft_id)
        self.assertEqual(revised.data["letter_terms"]["notes"], "Revised")
        email.assert_not_called()
        stale = admin.post(f"{url}/issue-offer/", {"saved_offer_id": draft_id, "letter_terms": saved.data["letter_terms"]}, format="json")
        self.assertEqual(stale.status_code, 400)
        email.assert_not_called()
        response = admin.post(f"{url}/issue-offer/", {"saved_offer_id": draft_id, "letter_terms": revised.data["letter_terms"]}, format="json")
        preview.data["notes"] = "Revised"
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["id"], draft_id)
        self.assertEqual(admin.post(f"{url}/save-offer/", {"letter_terms": payload}, format="json").status_code, 400)
        self.assertEqual(response.data["letter_terms"], preview.data)
        self.assertEqual(response.data["joining_date"], "2026-12-03")
        self.assertEqual(response.data["letter_terms"]["accept_by"], "2026-12-03")
        self.assertTrue(response.data["email_sent"])
        self.assertEqual(admin.post(f"{url}/issue-offer/", {"letter_terms": payload}, format="json").status_code, 400)
        email.assert_called_once()
        candidate = APIClient()
        candidate.force_authenticate(self.candidate_user)
        self.assertEqual(candidate.get("/api/v1/offer-policy/v1/").status_code, 404)
        policy = candidate.get("/api/v1/offer-policy/v1/", {"offer": response.data["id"]})
        self.assertEqual(policy.status_code, 200)
        self.assertEqual(len(policy.data["pages"]), 6)
        detail = candidate.get(f"/api/v1/candidates/me/offers/{response.data['id']}/")
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data["letter_terms"], preview.data)
        accept_url = f"/api/v1/candidates/me/offers/{response.data['id']}/accept/"
        self.assertEqual(candidate.post(accept_url, {"signed_name": payload["name"]}, format="json").status_code, 400)
        accepted = candidate.post(accept_url, {"signed_name": payload["name"], "signed_place": " Chennai ",
                                              "signed_date": "1990-01-01"}, format="json")
        self.assertEqual(accepted.data["signed_place"], "Chennai")
        self.assertEqual(accepted.status_code, 200, accepted.data)
        self.assertEqual(accepted.data["signed_name"], payload["name"])
        self.assertEqual(accepted.data["status"], Offer.Status.ACCEPTED)
        from base64 import b64decode
        import pymupdf
        document = candidate.post("/api/v1/offer-document/", {"offer_id": response.data["id"]}, format="json")
        self.assertEqual(document.status_code, 200, document.data.keys())
        with pymupdf.open(stream=b64decode(document.data["pdf"]), filetype="pdf") as pdf:
            self.assertEqual(len(pdf), 10)
            for page in pdf:
                footer = page.get_text(clip=(0, 778, page.rect.width, page.rect.height))
                self.assertIn("U62013TN2026PTC200833", footer)
                self.assertIn("044-48265624", footer)
            text = "".join(page.get_text() for page in pdf)
            self.assertNotIn("Archa", text)
            self.assertNotIn("archasatheesh21", text)
            self.assertIn("Example Candidate", pdf[7].get_text())
            self.assertIn("Candidate Signature: Example Candidate", pdf[9].get_text())
            self.assertIn("Date: 01 December 2026", pdf[9].get_text())
            self.assertIn("Place: Chennai", pdf[9].get_text())
            salary_page = pdf[2].get_text()
            self.assertNotIn("18. Abandonment.", pdf[4].get_text())
            page_six = " ".join(pdf[5].get_text(clip=(0, 100, 595, 755), sort=True).split())
            self.assertTrue(page_six.startswith("18. Abandonment."))
            self.assertIn("continuous working days, or stop work", page_six)
            self.assertIn("until dues are settled. 19. Termination.", page_six)
            self.assertIn("1. Summary of Benefits", pdf[6].get_text())
            self.assertIn("Professional Tax", salary_page)
            self.assertIn("Net Take-home Pay", salary_page)
            self.assertNotIn("Estimated TDS", salary_page)
            self.assertNotIn("(estimated average)", salary_page)
            self.assertNotIn("(before TDS)", salary_page)
            self.assertIn("Gratuity Provision", pdf[2].get_text())
            self.assertIn("Employer Contributions and Retirals", pdf[2].get_text())
            self.assertIn("Annual (₹)", pdf[2].get_text())
            self.assertIn("4,50,000", pdf[2].get_text())
        self.assertEqual(candidate.post("/api/v1/offer-document/", {"letter": payload}, format="json").status_code, 404)
        candidate.force_authenticate(self.recruiter)
        self.assertEqual(candidate.post("/api/v1/offer-document/", {"offer_id": response.data["id"]}, format="json").status_code, 404)

    def setUp(self):
        self.candidate_user = User.objects.create_user(username="candidate", email="candidate@example.com", password="safe-test-password")
        self.recruiter = User.objects.create_user(username="recruiter", email="recruiter@example.com", password="safe-test-password", role=User.Role.RECRUITER)
        self.superadmin = User.objects.create_superuser(username="owner", email="owner@example.com", password="safe-test-password")
        self.candidate = CandidateProfile.objects.create(user=self.candidate_user, name="Candidate", email="candidate@example.com")
        self.job = Job.objects.create(title="Backend Engineer", slug="backend-engineer", department="Engineering", location="Bengaluru", work_mode=Job.WorkMode.HYBRID, employment_type="FULL_TIME", description="Build dependable services.", status=Job.Status.PUBLISHED, created_by=self.recruiter, updated_by=self.recruiter)

    def add_uploaded_resume(self):
        document = Document.objects.create(
            candidate=self.candidate,
            document_type=Document.Type.RESUME,
            file_name="candidate-resume.pdf",
            file_size=512,
            mime_type="application/pdf",
            storage_key="candidates/test/resume.pdf",
            upload_status=Document.UploadStatus.UPLOADED,
            uploaded_at=timezone.now(),
        )
        self.candidate.resume_metadata = {
            "document_id": document.public_id,
            "file_name": document.file_name,
        }
        self.candidate.save(update_fields=("resume_metadata", "updated_at"))
        return document

    def test_public_ids_are_non_sequential_and_prefixed(self):
        self.assertTrue(self.candidate.public_id.startswith("CAN-"))
        self.assertTrue(self.job.public_id.startswith("JOB-"))

    def test_duplicate_application_is_prevented(self):
        Application.objects.create(candidate=self.candidate, job=self.job)
        with self.assertRaises(IntegrityError):
            Application.objects.create(candidate=self.candidate, job=self.job)

    def test_transition_creates_history_and_rejects_illegal_transition(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        application.transition_to(Application.Status.TALENT_REVIEW, self.recruiter, "Review started")
        self.assertEqual(application.status_history.count(), 1)
        with self.assertRaises(ValidationError):
            application.transition_to(Application.Status.JOINED, self.recruiter)

    def test_admin_can_delete_application_with_related_records(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        application.transition_to(Application.Status.TALENT_REVIEW, self.superadmin)
        interview = Interview.objects.create(application=application, interview_type=Interview.Type.TECHNICAL)
        question = InterviewQuestion.objects.create(
            interview=interview, sequence=1, question="Describe your experience.", category=InterviewQuestion.Category.EXPERIENCE,
        )
        InterviewResponse.objects.create(interview=interview, question_record=question, question=question.question)
        offer = Offer.objects.create(application=application, candidate=self.candidate, created_by=self.superadmin, updated_by=self.superadmin)
        Joining.objects.create(application=application, candidate=self.candidate, offer=offer, joining_date=timezone.localdate())
        BackgroundVerification.objects.create(application=application, candidate=self.candidate)
        Notification.objects.create(application=application, candidate=self.candidate, notification_type="APPLICATION_SUBMITTED", recipient=self.candidate.email)
        document = self.add_uploaded_resume()
        document.application = application
        document.save(update_fields=["application"])

        client = APIClient()
        url = f"/api/v1/admin/applications/{application.public_id}/"
        client.force_authenticate(self.candidate_user)
        self.assertEqual(client.delete(url).status_code, 403)

        client.force_authenticate(self.superadmin)
        self.assertEqual(client.delete(url).status_code, 204)
        self.assertEqual(client.get(url).status_code, 404)
        self.assertFalse(InterviewResponse.objects.filter(interview=interview).exists())
        self.assertFalse(Offer.objects.filter(pk=offer.pk).exists())
        document.refresh_from_db()
        self.assertIsNone(document.application_id)
        self.assertEqual(document.candidate_id, self.candidate.pk)
        self.assertTrue(AuditLog.objects.filter(action="APPLICATION_DELETED", entity_id=application.public_id).exists())
        Application.objects.create(candidate=self.candidate, job=self.job)

    def test_candidate_can_only_read_own_application(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        response = client.get(f"/api/v1/applications/{application.public_id}/")
        self.assertEqual(response.status_code, 200)
        other = User.objects.create_user(username="other", email="other@example.com", password="safe-test-password")
        CandidateProfile.objects.create(user=other, name="Other", email="other@example.com")
        client.force_authenticate(other)
        self.assertEqual(client.get(f"/api/v1/applications/{application.public_id}/").status_code, 404)

    def test_candidate_cannot_access_admin_jobs(self):
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        self.assertEqual(client.get("/api/v1/admin/jobs/").status_code, 403)

    @patch("applications.views.send_application_submitted")
    def test_application_api_requires_resume_and_waits_for_admin_scheduling(self, send_confirmation):
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        missing = client.post("/api/v1/applications/", {"job_id": self.job.public_id}, format="json")
        self.assertEqual(missing.status_code, 400)
        resume = self.add_uploaded_resume()
        incomplete = client.post("/api/v1/applications/", {"job_id": self.job.public_id}, format="json")
        self.assertEqual(incomplete.status_code, 400)
        self.assertIn("profile", incomplete.data["error"]["details"])
        self.candidate.phone = "+919876543210"
        self.candidate.location = self.candidate.city = "Chennai"
        self.candidate.address_line1 = "1 Test Street"
        self.candidate.state = "Tamil Nadu"
        self.candidate.country = "India"
        self.candidate.postal_code = "600001"
        self.candidate.aadhaar_number = "123456789012"
        self.candidate.pan_number = "ABCDE1234F"
        for field in ("address_line1", "city", "state", "postal_code", "country"):
            setattr(self.candidate, "permanent_" + field, getattr(self.candidate, field))
        self.candidate.professional_summary = "Junior developer"
        self.candidate.skills = ["Python"]
        self.candidate.education = [{"degree": "BSc", "institution": "Test College"}]
        self.candidate.experience_type = "FRESHER"
        self.candidate.save()
        response = client.post("/api/v1/applications/", {"job_id": self.job.public_id}, format="json")
        self.assertEqual(response.status_code, 201)
        application = Application.objects.get(public_id=response.data["id"])
        self.assertEqual(application.current_status, Application.Status.APPLIED)
        self.assertEqual(application.resume_version["document_id"], resume.public_id)
        self.assertEqual(ApplicationStatusHistory.objects.filter(application=application).count(), 1)
        self.assertFalse(application.interviews.exists())
        send_confirmation.assert_called_once_with(application=application)

    @patch("config.admin_api.send_interview_update")
    @patch("config.admin_api.send_application_update")
    def test_admin_can_schedule_ai_and_technical_interviews(self, send_status, send_interview):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        client = APIClient()
        client.force_authenticate(self.superadmin)
        scheduled = timezone.now() + timedelta(days=1)
        ai = client.post(
            f"/api/v1/admin/applications/{application.public_id}/schedule-interview/",
            {"interview_type": "AI_SCREENING", "scheduled_at": scheduled.isoformat()},
            format="json",
        )
        self.assertEqual(ai.status_code, 201)
        application.refresh_from_db()
        self.assertEqual(application.current_status, Application.Status.AI_INTERVIEW_INVITED)
        self.assertTrue(ai.data["configuration"]["camera_required"])
        self.assertEqual(ai.data["configuration"]["duration_minutes"], 10)
        self.assertEqual(ai.data["status"], Interview.Status.SCHEDULED)
        send_status.assert_called_once()
        send_interview.assert_called_once()

        technical_application = Application.objects.create(
            candidate=self.candidate,
            job=Job.objects.create(
                title="Platform Engineer", slug="platform-engineer", department="Engineering",
                location="Bengaluru", work_mode=Job.WorkMode.HYBRID,
                employment_type="FULL_TIME", description="Build platforms.",
                status=Job.Status.PUBLISHED, created_by=self.recruiter, updated_by=self.recruiter,
            ),
            current_status=Application.Status.SHORTLISTED,
        )
        technical = client.post(
            f"/api/v1/admin/applications/{technical_application.public_id}/schedule-interview/",
            {"interview_type": "TECHNICAL", "scheduled_at": scheduled.isoformat()},
            format="json",
        )
        self.assertEqual(technical.status_code, 201)
        self.assertEqual(technical.data["interview_type"], Interview.Type.TECHNICAL)

    @patch("config.admin_api.send_application_update")
    @patch("notifications.email.send_transactional_email", side_effect=[1, RuntimeError("Provider unavailable")])
    def test_schedule_email_contains_online_and_in_person_details(self, send, _send_status):
        application = Application.objects.create(candidate=self.candidate, job=self.job, current_status=Application.Status.SHORTLISTED)
        client = APIClient()
        client.force_authenticate(self.superadmin)
        endpoint = f"/api/v1/admin/applications/{application.public_id}/schedule-interview/"
        scheduled = timezone.now() + timedelta(days=1)

        online = client.post(endpoint, {
            "interview_type": "TECHNICAL", "scheduled_at": scheduled.isoformat(),
            "duration_minutes": 45, "meeting_link": "https://meet.example.com/interview", "notes": "Bring a project example.",
        }, format="json")
        self.assertEqual(online.status_code, 201, online.data)
        self.assertTrue(online.data["email_sent"])
        email = send.call_args.kwargs
        self.assertEqual(email["recipient"], self.candidate.email)
        for text in ("When:", "45 minutes", "https://meet.example.com/interview", "Bring a project example."):
            self.assertIn(text, email["message"])
        self.assertEqual(email["action"], ("Join online interview", "https://meet.example.com/interview"))

        onsite = client.post(endpoint, {
            "interview_type": "HR", "scheduled_at": scheduled.isoformat(), "interview_format": "FACE_TO_FACE",
            "location_address": "SENZOFT office", "meeting_link": "https://maps.example.com/office",
            "contact_person": "Recruitment team", "contact_phone": "1234567890",
        }, format="json")
        self.assertEqual(onsite.status_code, 201, onsite.data)
        self.assertFalse(onsite.data["email_sent"])
        email = send.call_args.kwargs
        for text in ("Format: In person", "SENZOFT office", "https://maps.example.com/office", "Recruitment team", "1234567890"):
            self.assertIn(text, email["message"])
        self.assertEqual(onsite.data["configuration"]["interview_format"], "FACE_TO_FACE")

    @patch("config.admin_api.send_application_update")
    @patch("config.admin_api.send_interview_update", return_value=1)
    def test_shortlist_is_saved_with_valid_interview_schedule(self, send_interview, send_status):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        client = APIClient()
        client.force_authenticate(self.superadmin)
        endpoint = f"/api/v1/admin/applications/{application.public_id}/schedule-interview/"
        payload = {
            "shortlist_status": Application.Status.SHORTLISTED,
            "interview_type": Interview.Type.TECHNICAL,
            "scheduled_at": (timezone.now() - timedelta(days=1)).isoformat(),
        }
        self.assertEqual(client.post(endpoint, payload, format="json").status_code, 400)
        application.refresh_from_db()
        self.assertEqual(application.current_status, Application.Status.APPLIED)
        self.assertFalse(application.status_history.exists())
        self.assertFalse(application.interviews.exists())
        send_interview.assert_not_called()

        payload["scheduled_at"] = (timezone.now() + timedelta(days=1)).isoformat()
        scheduled = client.post(endpoint, payload, format="json")
        self.assertEqual(scheduled.status_code, 201, scheduled.data)
        application.refresh_from_db()
        self.assertEqual(application.current_status, Application.Status.TECHNICAL_INTERVIEW)
        self.assertEqual(list(application.status_history.values_list("new_status", flat=True)), [
            Application.Status.SHORTLISTED, Application.Status.TECHNICAL_INTERVIEW,
        ])
        self.assertEqual(client.post(endpoint, payload, format="json").status_code, 400)
        self.assertEqual(application.status_history.count(), 2)
        send_interview.assert_called_once()
        send_status.assert_not_called()

    @patch("notifications.email.send_transactional_email", return_value=1)
    def test_online_assessment_invitation_and_completion(self, send):
        from applications.assessment import assessment_questions

        self.job.experience_level = "Associate"
        self.job.save(update_fields=("experience_level",))
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        admin = APIClient()
        admin.force_authenticate(self.superadmin)
        candidate = APIClient()
        candidate.force_authenticate(self.candidate_user)
        scheduled_at = timezone.now() + timedelta(hours=1)
        invitation = admin.post(
            f"/api/v1/admin/applications/{application.public_id}/schedule-interview/",
            {"interview_type": "ONLINE_ASSESSMENT", "scheduled_at": scheduled_at.isoformat(), "shortlist_status": "SHORTLISTED"},
            format="json",
        )
        self.assertEqual(invitation.status_code, 201, invitation.data)
        self.assertTrue(invitation.data["email_sent"])
        interview_id = invitation.data["id"]
        send.assert_called_once()
        text, url = send.call_args.kwargs["action"]
        self.assertEqual(text, "Open online assessment")
        self.assertTrue(url.endswith(f"/candidate/assessments/{interview_id}"))

        base = f"/api/v1/candidates/me/interviews/{interview_id}/"
        self.assertEqual(candidate.post(f"{base}start/", {"consent": True}, format="json").status_code, 409)
        with patch("applications.interview_views.timezone.now", return_value=scheduled_at):
            started = candidate.post(f"{base}start/", {"consent": True}, format="json")
        self.assertEqual(started.status_code, 200, started.data)
        questions = started.data["questions"]
        self.assertEqual(len(questions), 30)
        self.assertEqual(len({question["question"] for question in questions}), 30)
        self.assertEqual({question["difficulty"] for question in questions}, {"MEDIUM"})
        self.assertEqual(candidate.get(f"{base}session/").data["questions"], questions)
        another = Interview(application=application, configuration={"level": "Associate"})
        self.assertNotEqual({question.question for question in assessment_questions(another)}, {question["question"] for question in questions})
        self.assertEqual(candidate.post(f"{base}complete/", {}, format="json").status_code, 409)
        for question in questions:
            answer = candidate.post(f"{base}responses/", {"question_id": question["id"], "transcript": "An example solution."}, format="json")
            self.assertEqual(answer.status_code, 201, answer.data)
        completed = candidate.post(f"{base}complete/", {}, format="json")
        self.assertEqual(completed.status_code, 200, completed.data)
        self.assertEqual(completed.data["status"], Interview.Status.COMPLETED)
        self.assertEqual(completed.data["final_result"]["answers_submitted"], 30)
        self.assertTrue(completed.data["final_result"]["requires_human_review"])

    @patch("notifications.email.send_transactional_email", side_effect=[1, RuntimeError("Provider unavailable")])
    def test_admin_status_draft_persists_edited_message_and_reports_email_delivery(self, send):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        client = APIClient()
        client.force_authenticate(self.superadmin)
        url = f"/api/v1/admin/applications/{application.public_id}/"
        draft = client.get(f"{url}status-draft/?status=SHORTLISTED")
        self.assertEqual(draft.status_code, 200)
        self.assertIn("shortlisted", draft.data["message"])
        new_draft = client.get(f"{url}status-draft/?status=APPLIED")
        self.assertIn(self.job.title, new_draft.data["message"])

        message = "You are shortlisted for our engineering team. We will share the interview time soon."
        updated = client.post(f"{url}transition/", {"status": "SHORTLISTED", "message": message}, format="json")
        self.assertEqual(updated.status_code, 200)
        self.assertTrue(updated.data["email_sent"])
        self.assertEqual(send.call_args.kwargs["message"], message)
        self.assertEqual(updated.data["status_history"][-1]["reason"], message)
        self.assertEqual(datetime.fromisoformat(updated.json()["status_history"][-1]["timestamp"]), datetime.fromisoformat(updated.json()["status_changed_at"]))
        self.assertEqual(Notification.objects.get(application=application).payload["message"], message)

        saved = client.post(f"{url}transition/", {"status": "APPLIED", "message": new_draft.data["message"]}, format="json")
        self.assertEqual(saved.status_code, 200)
        self.assertFalse(saved.data["email_sent"])
        self.assertEqual(saved.data["current_status"], "APPLIED")

    @patch("notifications.email.send_transactional_email", return_value=1)
    def test_review_invites_once_and_keeps_active_assessment_visible(self, send):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        admin = APIClient()
        admin.force_authenticate(self.superadmin)
        url = f"/api/v1/admin/applications/{application.public_id}/transition/"
        payload = {"status": "TALENT_REVIEW", "invite_assessment": True, "message": "Please complete this assessment."}
        response = admin.post(url, payload, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["current_status"], "TALENT_REVIEW")
        assessment = response.data["assessment"]
        from notifications.serializers import NotificationSerializer
        notice = Notification.objects.get(application=application)
        self.assertEqual(NotificationSerializer(notice).data["assessment_id"], assessment["id"])
        self.assertTrue(send.call_args.kwargs["action"][1].endswith("/assessments/" + assessment["id"]))
        self.assertEqual(admin.post(url, payload, format="json").status_code, 400)
        self.assertEqual(application.interviews.count(), 1)
        send.assert_called_once()
        candidate = APIClient()
        candidate.force_authenticate(self.candidate_user)
        dashboard = "/api/v1/candidates/me/dashboard/"
        self.assertEqual(candidate.get(dashboard).data["next_interview"]["id"], assessment["id"])
        started = candidate.post(f"/api/v1/candidates/me/interviews/{assessment['id']}/start/", {"consent": True}, format="json")
        self.assertEqual(started.status_code, 200, started.data)
        self.assertEqual(len(started.data["questions"]), 30)
        self.assertEqual(candidate.get(dashboard).data["next_interview"]["status"], "IN_PROGRESS")
        application.interviews.update(expires_at=timezone.now() - timedelta(minutes=1))
        self.assertIsNone(candidate.get(dashboard).data["next_interview"])

    def test_admin_transition_endpoint_and_unauthorized_transition(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        client = APIClient()
        client.force_authenticate(self.superadmin)
        response = client.post(f"/api/v1/admin/applications/{application.public_id}/transition/", {"status": "TALENT_REVIEW", "reason": "Initial review"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["current_status"], "TALENT_REVIEW")
        illegal = client.post(f"/api/v1/admin/applications/{application.public_id}/transition/", {"status": "JOINED"}, format="json")
        self.assertEqual(illegal.status_code, 400)
        client.force_authenticate(self.candidate_user)
        self.assertEqual(client.post(f"/api/v1/admin/applications/{application.public_id}/transition/", {"status": "SHORTLISTED"}, format="json").status_code, 403)

    def test_dashboard_uses_real_counts(self):
        Application.objects.create(candidate=self.candidate, job=self.job)
        client = APIClient()
        client.force_authenticate(self.superadmin)
        response = client.get("/api/v1/admin/dashboard/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["counts"]["jobs"], 1)
        self.assertEqual(response.data["counts"]["applications"], 1)

    def test_candidate_portal_resources_are_owned_and_dashboard_is_real(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        Interview.objects.create(application=application, interview_type=Interview.Type.TECHNICAL)
        Document.objects.create(candidate=self.candidate, application=application, document_type=Document.Type.IDENTITY, file_name="identity.pdf", file_size=10, mime_type="application/pdf", storage_key="test/identity.pdf")
        BackgroundVerification.objects.create(candidate=self.candidate, application=application)
        offer = Offer.objects.create(candidate=self.candidate, application=application, status=Offer.Status.ISSUED, created_by=self.recruiter, updated_by=self.recruiter)
        Joining.objects.create(candidate=self.candidate, application=application, offer=offer, joining_date="2027-01-10", location="Chennai", department="Engineering")
        notification = Notification.objects.create(candidate=self.candidate, application=application, notification_type="APPLICATION_SUBMITTED", channel=Notification.Channel.IN_APP, recipient=self.candidate.email)
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        self.assertEqual(client.get("/api/v1/candidates/me/dashboard/").data["active_applications"], 1)
        self.assertEqual(client.get("/api/v1/candidates/me/interviews/").data["count"], 1)
        self.assertEqual(client.get("/api/v1/candidates/me/documents/").data["count"], 0)
        self.assertEqual(client.get("/api/v1/candidates/me/background-verifications/").data["count"], 1)
        self.assertEqual(client.get("/api/v1/candidates/me/offers/").data["count"], 1)
        self.assertEqual(client.get("/api/v1/candidates/me/joining/").data["count"], 1)
        self.assertEqual(client.post(f"/api/v1/candidates/me/notifications/{notification.public_id}/read/").status_code, 200)
        notification.refresh_from_db()
        self.assertIsNotNone(notification.read_at)

    def test_dashboard_enables_documents_only_after_bgv_starts(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        bgv = BackgroundVerification.objects.create(candidate=self.candidate, application=application)
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        self.assertFalse(client.get("/api/v1/candidates/me/dashboard/").data["documents_enabled"])
        bgv.status = BackgroundVerification.Status.REQUESTED
        bgv.save(update_fields=("status", "updated_at"))
        response = client.get("/api/v1/candidates/me/dashboard/")
        self.assertTrue(response.data["documents_enabled"])
        self.assertEqual(response.data["bgv_status"], BackgroundVerification.Status.REQUESTED)

    def test_application_list_includes_latest_interview(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        interview = Interview.objects.create(application=application, interview_type=Interview.Type.HR, status=Interview.Status.SCHEDULED)
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        item = client.get("/api/v1/candidates/me/applications/").data["results"][0]
        self.assertEqual(item["latest_interview"]["id"], interview.public_id)
        self.assertEqual(item["latest_interview"]["status"], Interview.Status.SCHEDULED)

    def test_application_list_query_count_is_constant(self):
        def add_application(job):
            application = Application.objects.create(candidate=self.candidate, job=job)
            application.transition_to(Application.Status.TALENT_REVIEW, self.recruiter)
            Interview.objects.create(application=application, interview_type=Interview.Type.HR)

        client = APIClient()
        client.force_authenticate(self.candidate_user)
        url = "/api/v1/candidates/me/applications/"
        add_application(self.job)
        with CaptureQueriesContext(connection) as single:
            self.assertEqual(client.get(url).data["count"], 1)

        for index in range(5):
            job = Job.objects.create(
                title=f"Engineer {index}", slug=f"engineer-{index}",
                created_by=self.recruiter, updated_by=self.recruiter,
            )
            add_application(job)
        with self.assertNumQueries(len(single)):
            results = client.get(url).data["results"]
            self.assertEqual(len(results), 6)
            for item in results:
                self.assertEqual(item["interviews"][0]["job_title"], item["job_title"])
                self.assertEqual(item["status_history"][0]["changed_by"], self.recruiter.username)

    def test_compact_admin_interviews_preserve_full_detail(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        interview = Interview.objects.create(application=application, interview_type=Interview.Type.HR)
        client = APIClient()
        client.force_authenticate(self.superadmin)
        url = "/api/v1/admin/interviews/"
        response = client.get(url, {"compact": "1"})
        self.assertEqual(response.status_code, 200)
        item = response.data["results"][0]
        self.assertEqual(item["id"], interview.public_id)
        self.assertNotIn("questions", item)
        detail = client.get(f"{url}{interview.public_id}/", {"compact": "1"})
        self.assertEqual(detail.status_code, 200)
        self.assertIn("questions", detail.data)

    @patch("applications.views.storage_client")
    @patch.dict("os.environ", {"BLOB_READ_WRITE_TOKEN": ""})
    def test_bgv_documents_are_hidden_until_requested_and_can_be_uploaded(self, storage_client):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        bgv = BackgroundVerification.objects.create(candidate=self.candidate, application=application)
        storage = MagicMock()
        storage.generate_presigned_post.return_value = {"url": "https://storage.example/upload", "fields": {"key": "test"}}
        storage_client.return_value = storage
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        payload = {"file_name": "identity.pdf", "file_size": 1024, "mime_type": "application/pdf", "document_type": "IDENTITY"}
        self.assertEqual(client.post("/api/v1/candidates/me/bgv-documents/upload-request/", payload, format="json").status_code, 403)
        self.assertEqual(client.get("/api/v1/candidates/me/documents/").data["count"], 0)
        bgv.status = BackgroundVerification.Status.REQUESTED
        bgv.save(update_fields=("status", "updated_at"))
        requested = client.post("/api/v1/candidates/me/bgv-documents/upload-request/", payload, format="json")
        self.assertEqual(requested.status_code, 200)
        with patch("applications.storage.storage_client", return_value=storage):
            storage.head_object.return_value = {"ContentLength": 1024}
            completed = client.post("/api/v1/candidates/me/bgv-documents/complete/", {"document_id": requested.data["document_id"]}, format="json")
        self.assertEqual(completed.status_code, 200)
        self.assertEqual(client.get("/api/v1/candidates/me/documents/").data["count"], 1)

    @patch("applications.views.missing_storage_configuration", return_value=[])
    @patch("applications.views.storage_client")
    @patch.dict("os.environ", {"BLOB_READ_WRITE_TOKEN": ""})
    def test_candidate_resume_upload_request_and_completion(self, storage_client, _missing_storage):
        storage = MagicMock()
        storage.generate_presigned_post.return_value = {"url": "https://storage.example/upload", "fields": {"key": "test"}}
        storage_client.return_value = storage
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        requested = client.post("/api/v1/candidates/me/resume/upload-request/", {"file_name": "resume.pdf", "file_size": 512, "mime_type": "application/pdf"}, format="json")
        self.assertEqual(requested.status_code, 200)
        with patch("applications.storage.storage_client", return_value=storage):
            storage.head_object.return_value = {"ContentLength": 512}
            completed = client.post("/api/v1/candidates/me/resume/complete/", {"document_id": requested.data["document_id"]}, format="json")
        self.assertEqual(completed.status_code, 200)
        self.candidate.refresh_from_db()
        self.assertEqual(self.candidate.resume_metadata["file_name"], "resume.pdf")

    @patch("applications.views.vercel_blob_configured", return_value=True)
    @patch("applications.storage._blob_api", return_value={"size": 512})
    @patch("applications.storage._signed_blob_url", return_value="https://storage.example/signed")
    def test_private_blob_resume_upload_and_named_download(self, signed_url, _blob_api, _configured):
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        requested = client.post("/api/v1/candidates/me/resume/upload-request/", {
            "file_name": "resume.pdf", "file_size": 512, "mime_type": "application/pdf",
        }, format="json")
        self.assertEqual(requested.status_code, 200)
        self.assertEqual(requested.data["upload_mode"], "blob")
        self.assertEqual(requested.data["upload_fields"]["x-vercel-blob-access"], "private")
        document = Document.objects.get(public_id=requested.data["document_id"])
        self.assertTrue(document.storage_key.startswith("vercel-blob:"))
        key = document.storage_key.removeprefix("vercel-blob:")
        signed_url.assert_called_once_with(key, "put", 600, "application/pdf", 512)

        completed = client.post("/api/v1/candidates/me/resume/complete/", {
            "document_id": document.public_id,
        }, format="json")
        self.assertEqual(completed.status_code, 200)
        download = client.get("/api/v1/candidates/me/resume/download/")
        self.assertEqual(download.status_code, 200)
        self.assertEqual(download.data["download_mode"], "blob")
        self.assertEqual(download.data["file_name"], "Candidate - Resume.pdf")
        signed_url.assert_called_with(key, "get", 300)

    @patch("applications.views.missing_storage_configuration", return_value=[])
    @patch("applications.views.storage_client")
    def test_resume_upload_rejects_invalid_type_and_is_owner_scoped(self, storage_client, _missing_storage):
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        invalid = client.post("/api/v1/candidates/me/resume/upload-request/", {"file_name": "resume.exe", "file_size": 50, "mime_type": "application/octet-stream"}, format="json")
        self.assertEqual(invalid.status_code, 400)
        other = User.objects.create_user(username="resume-other", email="resume-other@example.com", password="safe-test-password")
        other_profile = CandidateProfile.objects.create(user=other, name="Other", email=other.email)
        document = Document.objects.create(candidate=other_profile, document_type=Document.Type.RESUME, file_name="other.pdf", file_size=10, mime_type="application/pdf", storage_key="other/resume.pdf")
        denied = client.post("/api/v1/candidates/me/resume/complete/", {"document_id": document.public_id}, format="json")
        self.assertEqual(denied.status_code, 404)

    @patch("applications.views.missing_storage_configuration", return_value=["AWS_ACCESS_KEY_ID"])
    @patch.dict("os.environ", {"BLOB_READ_WRITE_TOKEN": ""})
    def test_local_private_resume_fallback_upload_and_signed_download(self, _missing_storage):
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        with tempfile.TemporaryDirectory() as upload_root, self.settings(PRIVATE_UPLOAD_ROOT=Path(upload_root), DEBUG=True):
            requested = client.post(
                "/api/v1/candidates/me/resume/upload-request/",
                {"file_name": "resume.pdf", "file_size": 12, "mime_type": "application/pdf"},
                format="json",
            )
            self.assertEqual(requested.status_code, 200)
            self.assertEqual(requested.data["upload_mode"], "api")
            uploaded = client.post(
                "/api/v1/candidates/me/resume/upload-object/",
                {
                    "document_id": requested.data["document_id"],
                    "file": SimpleUploadedFile("resume.pdf", b"resume bytes", content_type="application/pdf"),
                },
                format="multipart",
            )
            self.assertEqual(uploaded.status_code, 200)
            completed = client.post(
                "/api/v1/candidates/me/resume/complete/",
                {"document_id": requested.data["document_id"]},
                format="json",
            )
            self.assertEqual(completed.status_code, 200)
            link = client.get("/api/v1/candidates/me/resume/download/")
            self.assertEqual(link.data["file_name"], "Candidate - Resume.pdf")
            response = client.get(urlsplit(link.data["download_url"]).path)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response["Content-Type"], "application/pdf")
            self.assertEqual(response["Content-Disposition"], 'attachment; filename="Candidate - Resume.pdf"')
            response.close()

            preview = client.get("/api/v1/candidates/me/resume/download/?preview=1")
            response = client.get(urlsplit(preview.data["download_url"]).path)
            self.assertEqual(response.status_code, 200)
            self.assertTrue(response["Content-Disposition"].startswith("inline"))
            self.assertEqual(response["Cache-Control"], "private, no-store")
            response.close()

            for path in Path(upload_root).rglob("*.pdf"):
                path.unlink()
            missing = client.get("/api/v1/candidates/me/resume/download/")
            self.assertEqual(missing.status_code, 400)
            self.assertEqual(missing.data["error"]["message"], "The stored file is unavailable. Please upload it again.")
            self.assertNotIn("download_url", missing.data)

    def test_local_file_recovery_keeps_the_application_document_reference(self):
        document = self.add_uploaded_resume()
        document.storage_key = "local:candidates/test/resume.pdf"
        document.file_size = 12
        document.save(update_fields=["storage_key", "file_size"])
        application = Application.objects.create(
            candidate=self.candidate, job=self.job, resume_version={"document_id": document.public_id},
        )
        with tempfile.TemporaryDirectory() as upload_root, self.settings(PRIVATE_UPLOAD_ROOT=Path(upload_root)):
            local_file = Path(upload_root) / "candidates" / "test" / "resume.pdf"
            local_file.parent.mkdir(parents=True)
            local_file.write_bytes(b"resume bytes")

            output = StringIO()
            call_command("recover_local_documents", stdout=output)
            self.assertIn("'recoverable': 1", output.getvalue())
            document.refresh_from_db()
            self.assertTrue(document.storage_key.startswith("local:"))

            with patch("applications.management.commands.recover_local_documents.check_blob_recovery_access"), patch(
                "applications.management.commands.recover_local_documents.restore_local_document_to_blob",
                return_value="vercel-blob:candidates/test/resume.pdf",
            ) as restore:
                call_command("recover_local_documents", "--apply", stdout=output)
                restore.assert_called_once_with("local:candidates/test/resume.pdf", "application/pdf", b"resume bytes")

            document.refresh_from_db()
            application.refresh_from_db()
            self.assertEqual(document.storage_key, "vercel-blob:candidates/test/resume.pdf")
            self.assertEqual(application.resume_version["document_id"], document.public_id)
            self.assertTrue(local_file.is_file())

    @patch("applications.storage.storage_client")
    def test_admin_document_download_uses_candidate_name_and_document_label(self, storage):
        document = self.add_uploaded_resume()
        document.document_type = Document.Type.DEGREE_CERTIFICATE
        document.save(update_fields=["document_type"])
        storage.return_value.generate_presigned_url.return_value = "https://storage.example/private-file"
        client = APIClient()
        client.force_authenticate(self.superadmin)

        response = client.get(f"/api/v1/admin/documents/{document.public_id}/download/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["file_name"], "Candidate - Degree certificate.pdf")
        self.assertEqual(
            storage.return_value.generate_presigned_url.call_args.kwargs["Params"]["ResponseContentDisposition"],
            'attachment; filename="Candidate - Degree certificate.pdf"',
        )
        storage.return_value.head_object.assert_called_once()

    def test_candidate_cannot_access_another_candidates_resources(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        interview = Interview.objects.create(application=application, interview_type=Interview.Type.HR)
        offer = Offer.objects.create(candidate=self.candidate, application=application, status=Offer.Status.ISSUED, created_by=self.recruiter, updated_by=self.recruiter)
        other = User.objects.create_user(username="other-portal", email="other-portal@example.com", password="safe-test-password")
        CandidateProfile.objects.create(user=other, name="Other", email=other.email)
        client = APIClient()
        client.force_authenticate(other)
        self.assertEqual(client.get(f"/api/v1/candidates/me/interviews/{interview.public_id}/").status_code, 404)
        self.assertEqual(client.get(f"/api/v1/candidates/me/offers/{offer.public_id}/").status_code, 404)
        self.assertEqual(client.post(f"/api/v1/candidates/me/offers/{offer.public_id}/accept/").status_code, 404)

    @patch("applications.views.send_application_update")
    @patch("notifications.email.send_transactional_email", return_value=1)
    @patch("django.utils.timezone.now", return_value=datetime(2026, 12, 1, 10, tzinfo=utc_timezone.utc))
    def test_offer_revision_and_scanned_acceptance(self, _now, mail, _update):
        from base64 import b64decode
        import pymupdf
        from .models import OfferRevision
        app = Application.objects.create(candidate=self.candidate, job=self.job, current_status=Application.Status.SELECTED)
        terms = dict(name="Example Candidate", address="Chennai", role="Engineer", department="Engineering",
                     reference="SZ/HR/OL/101", offer_date="2026-12-01", joining_date="2026-12-15",
                     annual_ctc="300000", pf="uncapped", esi="outside", manager="HR", workplace="Chennai",
                     arrangement="On-site", notes="")
        admin, candidate = APIClient(), APIClient()
        admin.force_authenticate(self.superadmin)
        candidate.force_authenticate(self.candidate_user)
        url = f"/api/v1/admin/applications/{app.public_id}"
        self.assertEqual(admin.post(f"{url}/issue-offer/", {"letter_terms": terms}, format="json").status_code, 400)
        Document.objects.create(candidate=self.candidate, application=app, document_type=Document.Type.PAN,
                                file_name="pan.pdf", file_size=100, mime_type="application/pdf", storage_key="test/pan",
                                upload_status=Document.UploadStatus.REVIEWED)
        issued = admin.post(f"{url}/issue-offer/", {"letter_terms": terms}, format="json")
        self.assertEqual(issued.status_code, 201, issued.data)
        oid = issued.data["id"]
        self.assertIn("Careers portal", mail.call_args.kwargs["message"])
        self.assertIn("300000", mail.call_args.kwargs["message"])
        self.assertTrue(mail.call_args.kwargs["action"][1].endswith(f"/candidate/offers/{oid}"))
        revision = {"letter_terms": {**terms, "annual_ctc": "350000"}, "revise_version": 1}
        result = admin.post(f"{url}/revise-offer/", revision, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(OfferRevision.objects.get().revision, 1)
        self.assertEqual(mail.call_count, 1)
        detail = f"/api/v1/candidates/me/offers/{oid}/"
        self.assertEqual(candidate.get(detail).data["letter_terms"]["revision"], 2)
        self.assertEqual(admin.post(f"{url}/revise-offer/", revision, format="json").status_code, 400)
        self.assertEqual(candidate.post(detail + "accept/", {"signed_name": "Candidate"}).status_code, 409)
        download = f"/api/v1/admin/offers/{oid}/signed-copy/"
        self.assertEqual(candidate.post(download).status_code, 403)
        self.assertEqual(admin.post(download).status_code, 404)
        def upload(data):
            return candidate.post(detail + "accept/", {"signed_name": "Example Candidate", "signed_place": "Chennai", "revision": 2,
                "file": SimpleUploadedFile("signed.pdf", data, content_type="application/pdf")})
        self.assertEqual(upload(b"not a pdf").status_code, 400)
        with pymupdf.open() as doc:
            doc.new_page().insert_text((20, 50), "Signed copy")
            data = doc.tobytes()
        accepted = upload(data)
        self.assertEqual(accepted.status_code, 200, accepted.data)
        self.assertTrue(accepted.data["scan_uploaded_at"])
        self.assertEqual(accepted.data["status"], "ACCEPTED")
        self.assertEqual(upload(data).status_code, 409)
        self.assertTrue(admin.get("/api/v1/admin/offers/?status=ACCEPTED").data["results"][0]["scan_uploaded_at"])
        self.assertEqual(b64decode(admin.post(download).data["pdf"]), data)
        self.assertEqual(admin.post(f"{url}/revise-offer/", {**revision, "revise_version": 2}, format="json").status_code, 400)

    def test_candidate_can_accept_issued_offer(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job, current_status=Application.Status.OFFER_ISSUED)
        offer = Offer.objects.create(candidate=self.candidate, application=application, status=Offer.Status.ISSUED, created_by=self.recruiter, updated_by=self.recruiter)
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        response = client.post(f"/api/v1/candidates/me/offers/{offer.public_id}/accept/", {"signed_name": self.candidate.name, "signed_place": "Chennai"})
        self.assertEqual(response.status_code, 200)
        application.refresh_from_db()
        self.assertEqual(application.current_status, Application.Status.OFFER_ACCEPTED)

    def test_ai_interview_complete_native_workflow(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job, current_status=Application.Status.AI_INTERVIEW_INVITED)
        interview = Interview.objects.create(application=application, interview_type=Interview.Type.AI_SCREENING, status=Interview.Status.READY, configuration={"minimum_questions": 2, "maximum_questions": 3})
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        started = client.post(f"/api/v1/candidates/me/interviews/{interview.public_id}/start/", {"consent": True}, format="json")
        self.assertEqual(started.status_code, 200)
        self.assertEqual(started.data["status"], Interview.Status.IN_PROGRESS)
        gate = started.data["questions"][0]
        self.assertEqual(gate["metadata"]["screening_gate"], "role_experience")
        base = f"/api/v1/candidates/me/interviews/{interview.public_id}/"
        selected = client.post(base + "responses/", {"question_id": gate["id"], "transcript": "YES"}, format="json")
        self.assertEqual(selected.status_code, 201, selected.data)
        questions = client.get(base + "session/").data["questions"][1:]
        self.assertGreaterEqual(len(questions), 2)
        self.assertEqual(questions[0]["metadata"]["provider"], "native")
        for question in questions[:2]:
            response = client.post(f"/api/v1/candidates/me/interviews/{interview.public_id}/responses/", {"question_id": question["id"], "transcript": "I solved a production problem by measuring the issue, collaborating with the team, and validating the result with monitoring."}, format="json")
            self.assertEqual(response.status_code, 201)
        event = client.post(f"/api/v1/candidates/me/interviews/{interview.public_id}/integrity-events/", {"event_type": "TAB_HIDDEN", "severity": "WARNING"}, format="json")
        self.assertEqual(event.status_code, 201)
        completed = client.post(f"/api/v1/candidates/me/interviews/{interview.public_id}/complete/")
        self.assertEqual(completed.status_code, 200)
        self.assertEqual(completed.data["status"], Interview.Status.COMPLETED)
        self.assertEqual(completed.data["final_result"]["provider"], "native")
        self.assertTrue(completed.data["evaluation_summary"]["structured_result"]["requires_human_review"])
        application.refresh_from_db()
        self.assertEqual(application.current_status, Application.Status.AI_INTERVIEW_COMPLETED)

    def test_ai_interview_rejects_duplicate_response_and_cross_candidate_access(self):
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        interview = Interview.objects.create(application=application, interview_type=Interview.Type.AI_SCREENING, status=Interview.Status.READY, configuration={"minimum_questions": 1, "maximum_questions": 1})
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        denied = client.post(f"/api/v1/candidates/me/interviews/{interview.public_id}/start/", {"consent": False}, format="json")
        self.assertEqual(denied.status_code, 400)
        started = client.post(f"/api/v1/candidates/me/interviews/{interview.public_id}/start/", {"consent": True}, format="json")
        question_id = started.data["questions"][0]["id"]
        payload = {"question_id": question_id, "transcript": "NO"}
        self.assertEqual(client.post(f"/api/v1/candidates/me/interviews/{interview.public_id}/responses/", payload, format="json").status_code, 201)
        self.assertEqual(client.post(f"/api/v1/candidates/me/interviews/{interview.public_id}/responses/", payload, format="json").status_code, 409)
        other = User.objects.create_user(username="interview-other", email="interview-other@example.com", password="safe-test-password")
        CandidateProfile.objects.create(user=other, name="Other", email=other.email)
        client.force_authenticate(other)
        self.assertEqual(client.get(f"/api/v1/candidates/me/interviews/{interview.public_id}/session/").status_code, 404)

    def test_candidate_cannot_start_expired_interview(self):
        from django.utils import timezone
        from datetime import datetime, timedelta
        application = Application.objects.create(candidate=self.candidate, job=self.job)
        interview = Interview.objects.create(application=application, interview_type=Interview.Type.AI_SCREENING, status=Interview.Status.READY, expires_at=timezone.now() - timedelta(minutes=1))
        client = APIClient()
        client.force_authenticate(self.candidate_user)
        self.assertEqual(client.post(f"/api/v1/candidates/me/interviews/{interview.public_id}/start/").status_code, 410)
