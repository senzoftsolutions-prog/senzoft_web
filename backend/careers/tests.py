from unittest.mock import patch
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User
from .models import CandidateProfile, ContactEnquiry, Job


class JobApiTests(TestCase):
    def setUp(self):
        self.recruiter = User.objects.create_user(username="recruiter", email="recruiter@example.com", password="safe-test-password", role=User.Role.RECRUITER)

    def create_job(self, slug, status):
        return Job.objects.create(title=slug.replace("-", " ").title(), slug=slug, department="Engineering", location="Bengaluru", work_mode=Job.WorkMode.ONSITE, employment_type="FULL_TIME", description="Description", status=status, created_by=self.recruiter, updated_by=self.recruiter)

    def test_only_published_jobs_are_public(self):
        published = self.create_job("published-role", Job.Status.PUBLISHED)
        draft = self.create_job("draft-role", Job.Status.DRAFT)
        client = APIClient()
        response = client.get("/api/v1/jobs/")
        ids = [item["id"] for item in response.data["results"]]
        self.assertIn(published.public_id, ids)
        self.assertNotIn(draft.public_id, ids)

    @patch("careers.views.submit_hrms_application")
    @patch("careers.views.list_hrms_jobs")
    def test_public_hrms_job_can_receive_an_application_with_resume(self, list_jobs, submit):
        job_id = str(uuid4())
        list_jobs.return_value = [{"id": job_id, "title": "Test Engineer"}]
        def receive_application(payload, resume):
            self.assertEqual(payload["jobId"], job_id)
            self.assertEqual(resume.name, "resume.pdf")
            self.assertEqual(resume.read(), b"%PDF-test")
            return {"ok": True, "id": "test-application"}, 201

        submit.side_effect = receive_application
        client = APIClient()

        jobs = client.get("/api/v1/jobs/").data["results"]
        self.assertEqual([(job["id"], job["source"]) for job in jobs], [(job_id, "HRMS")])
        self.assertEqual(client.get(f"/api/v1/jobs/{job_id}/").data["source"], "HRMS")

        response = client.post("/api/v1/careers/applications/", {
            "source_reference": str(uuid4()),
            "job_id": job_id,
            "candidate_name": "Test Candidate",
            "candidate_email": "candidate@example.com",
            "resume_file": SimpleUploadedFile("resume.pdf", b"%PDF-test", content_type="application/pdf"),
        }, format="multipart")

        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["id"], "test-application")
        submit.assert_called_once()

    def test_recruiter_can_create_job_and_candidate_cannot(self):
        payload = {"title": "API Engineer", "slug": "api-engineer", "department": "Engineering", "location": "Bengaluru", "work_mode": "HYBRID", "employment_type": "FULL_TIME", "description": "Build APIs", "responsibilities": [], "required_skills": []}
        client = APIClient()
        client.force_authenticate(self.recruiter)
        self.assertEqual(client.post("/api/v1/admin/jobs/", payload, format="json").status_code, 201)
        candidate = User.objects.create_user(username="candidate", email="candidate@example.com", password="safe-test-password")
        client.force_authenticate(candidate)
        self.assertEqual(client.post("/api/v1/admin/jobs/", {**payload, "slug": "blocked"}, format="json").status_code, 403)

    def test_job_lifecycle_actions_and_server_filters(self):
        job = self.create_job("lifecycle-role", Job.Status.DRAFT)
        client = APIClient()
        client.force_authenticate(self.recruiter)
        self.assertEqual(client.post(f"/api/v1/admin/jobs/{job.public_id}/publish/").status_code, 200)
        self.assertEqual(client.get("/api/v1/admin/jobs/?status=PUBLISHED&search=lifecycle").data["count"], 1)
        self.assertEqual(client.post(f"/api/v1/admin/jobs/{job.public_id}/pause/").status_code, 200)
        self.assertEqual(client.post(f"/api/v1/admin/jobs/{job.public_id}/close/").status_code, 200)
        self.assertEqual(client.post(f"/api/v1/admin/jobs/{job.public_id}/archive/").status_code, 200)
        job.refresh_from_db()
        self.assertEqual(job.status, Job.Status.ARCHIVED)

    def test_candidate_profile_normalizes_skills_and_validates_history(self):
        candidate_user = User.objects.create_user(username="profile", email="profile@example.com", password="safe-test-password")
        CandidateProfile.objects.create(user=candidate_user, name="Profile Candidate", email=candidate_user.email)
        client = APIClient()
        client.force_authenticate(candidate_user)
        valid = client.patch("/api/v1/candidates/me/", {"skills": ["Python", " python ", "Django"], "experience": [{"company": "SENZOFT", "role": "Engineer"}], "education": [{"degree": "B.Tech", "institution": "University"}]}, format="json")
        self.assertEqual(valid.status_code, 200)
        self.assertEqual(valid.data["skills"], ["Python", "Django"])
        invalid = client.patch("/api/v1/candidates/me/", {"experience": [{"company": "SENZOFT"}]}, format="json")
        self.assertEqual(invalid.status_code, 400)

    @patch("careers.contact_email.send_transactional_email", return_value=1)
    def test_contact_email_requires_code_and_preserves_login(self, send):
        user = User.objects.create_user(username="contact", email="login@example.com")
        profile = CandidateProfile.objects.create(user=user, name="Test User", email=user.email, country="India")
        client = APIClient()
        client.force_authenticate(user)
        url = "/api/v1/candidates/me/"
        missing = client.get(url).data["missing_application_fields"]
        self.assertIn("aadhaar_number", missing)
        self.assertIn("pan_number", missing)
        self.assertIn("permanent_city", missing)
        data = {"email": "contact@example.com"}
        self.assertEqual(client.patch(url, data, format="json").status_code, 400)
        challenge = client.post(url + "contact-code/", data, format="json")
        self.assertEqual(challenge.status_code, 200)
        data["email_challenge"] = challenge.data["challenge"]
        data["email_code"] = send.call_args.kwargs["highlight"]
        self.assertEqual(client.patch(url, {**data, "email": "different@example.com"}, format="json").status_code, 400)
        self.assertEqual(client.patch(url, data, format="json").status_code, 200)
        user.refresh_from_db()
        profile.refresh_from_db()
        self.assertEqual(profile.email, data["email"])
        self.assertEqual(user.email, "login@example.com")


class CandidateSupportRequestTests(TestCase):
    def test_guest_can_submit_and_only_admin_can_read_the_request(self):
        client = APIClient()
        payload = {
            "email": "candidate@example.com",
            "category": "APPLICATION",
            "subject": "Resume upload stopped",
            "reference": "JOB-TEST",
            "message": "The upload stopped after I selected a file.",
        }
        endpoint = "/api/v1/careers/support/"
        inbox = "/api/v1/admin/candidate-support/"
        invalid = client.post(endpoint, {**payload, "message": "   "}, format="json")
        self.assertEqual(invalid.status_code, 400)

        submitted = client.post(endpoint, payload, format="json")
        self.assertEqual(submitted.status_code, 201, submitted.data)
        self.assertEqual(set(submitted.data), {"id"})
        detail_url = f"{inbox}{submitted.data['id']}/"
        self.assertEqual(client.get(detail_url).status_code, 401)

        candidate = User.objects.create_user(username="support-candidate", email="candidate@example.com")
        client.force_authenticate(candidate)
        self.assertEqual(client.get(inbox).status_code, 403)
        self.assertEqual(client.get(detail_url).status_code, 403)

        admin = User.objects.create_superuser(username="support-admin", email="admin@example.com", password="test-password")
        client.force_authenticate(admin)
        listed = client.get(inbox, {"search": "JOB-TEST"})
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.data["count"], 1)
        detail = client.get(detail_url)
        self.assertEqual(detail.status_code, 200)
        for key, value in payload.items():
            self.assertEqual(detail.data[key], value)


class ContactEnquiryTests(TestCase):
    @patch("careers.views.send_transactional_email", side_effect=RuntimeError("Mail provider unavailable"))
    def test_appointment_is_saved_and_visible_to_admin_when_email_fails(self, send):
        payload = {
            "name": "Example Contact", "email": "contact@example.com", "company": "Example Company",
            "country": "IN", "phone": "+919999999999", "enquiryType": "Appointment",
            "message": "I would like to arrange a consultation.", "consent": True,
        }
        client = APIClient()
        self.assertEqual(client.post("/api/v1/contact/", payload, format="json").status_code, 201)
        enquiry = ContactEnquiry.objects.get()
        self.assertEqual(enquiry.enquiry_type, "Appointment")
        self.assertIsNone(enquiry.email_sent_at)
        self.assertEqual(send.call_args.kwargs["reply_to"], payload["email"])
        self.assertIn(payload["message"], send.call_args.kwargs["message"])
        candidate = User.objects.create_user(username="contact-candidate")
        client.force_authenticate(candidate)
        self.assertEqual(client.get("/api/v1/admin/contact-enquiries/").status_code, 403)
        client.force_authenticate(User.objects.create_superuser(username="contact-owner", email="contact-owner@example.com"))
        listed = client.get("/api/v1/admin/contact-enquiries/?search=Appointment")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.data["results"][0]["message"], payload["message"])
