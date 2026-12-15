from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch

from django.core import mail
from django.test import TestCase, override_settings

from .email import send_interview_update, send_transactional_email


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    EMAIL_PROVIDER="console",
    FRONTEND_URL="https://careers.example.com",
    TIME_ZONE="Asia/Kolkata",
)
class TransactionalEmailTests(TestCase):
    def test_sends_plain_text_and_html_versions(self):
        sent = send_transactional_email(
            recipient="candidate@example.com",
            recipient_name="Ada Lovelace",
            subject="Test subject",
            heading="Test heading",
            message="First line\nSecond line",
            highlight="123456",
            notice="Never share this code.",
        )

        self.assertEqual(sent, 1)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ["candidate@example.com"])
        self.assertEqual(mail.outbox[0].subject, "Test subject")
        self.assertEqual(mail.outbox[0].alternatives[0][1], "text/html")
        html = mail.outbox[0].alternatives[0][0]
        self.assertIn("Hello Ada Lovelace,", html)
        self.assertIn("Senzoft Software Solutions", html)
        self.assertIn("senzoftweblogo-transparent.png", html)
        self.assertIn("123456", html)
        self.assertIn("Never share this code.", html)
        self.assertIn("First line<br>Second line", html)
        self.assertNotIn("Hiring terms and guidance", html)
        self.assertNotIn("No recruitment fees", mail.outbox[0].body)

    def test_hiring_guidance_in_both_formats_and_safe_content(self):
        send_transactional_email(
            recipient="candidate@example.com", recipient_name="Ada <Example>",
            subject="Your application", heading="Application received",
            message="Review <details> & next steps.", hiring=True,
            action=("Open application", "javascript:alert(1)"),
        )
        email = mail.outbox[0]
        html = email.alternatives[0][0]
        for body in (email.body, html):
            self.assertIn("No recruitment fees", body)
            self.assertIn("independent hiring partners", body)
            self.assertIn("careers@senzoft.com", body)
            self.assertIn("https://careers.example.com/terms-of-use", body)
            self.assertIn("https://careers.example.com/privacy-policy", body)
            self.assertNotIn("javascript:", body)
        self.assertIn("Ada &lt;Example&gt;", html)
        self.assertIn("Review &lt;details&gt; &amp; next steps.", html)

    @patch("notifications.models.Notification.objects.create")
    def test_scheduled_interview_email_contains_local_time_and_portal_link(self, create_notification):
        interview = SimpleNamespace(
            application=SimpleNamespace(
                public_id="APP1",
                candidate=SimpleNamespace(email="candidate@example.com", name="Ada Lovelace"),
                job=SimpleNamespace(title="Software Engineer"),
            ),
            public_id="INT1",
            interview_type="TECHNICAL",
            status="SCHEDULED",
            scheduled_at=datetime(2026, 11, 26, 8, 26, tzinfo=timezone.utc),
            configuration={"round": 3, "duration_minutes": 45, "interview_format": "ONLINE"},
            notes="Bring a sample of your work.",
            get_interview_type_display=lambda: "Technical",
        )

        self.assertEqual(send_interview_update(interview=interview), 1)
        email = mail.outbox[0]
        self.assertEqual(email.subject, "Technical interview scheduled — Software Engineer")
        self.assertIn("No recruitment fees", email.body)
        self.assertIn("Round 3 · Technical interview", email.body)
        self.assertIn("26 Nov 2026 at 01:56 PM IST (UTC+0530)", email.body)
        self.assertIn("Duration: 45 minutes", email.body)
        self.assertIn("Bring a sample of your work.", email.body)
        self.assertIn("https://careers.example.com/candidate/applications/APP1", email.body)
        self.assertIn('href="https://careers.example.com/candidate/applications/APP1"', email.alternatives[0][0])
        self.assertIn("Format: Online", create_notification.call_args.kwargs["payload"]["message"])
