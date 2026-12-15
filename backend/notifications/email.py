import json
from html import escape
from email.utils import parseaddr
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.utils import timezone


COMPANY_NAME = "Senzoft Software Solutions"
SUPPORT_EMAIL = "careers@senzoft.com"


def _candidate_url(path):
    return f"{settings.FRONTEND_URL.rstrip('/')}/candidate/{path}"


def _email_datetime(value):
    local = timezone.localtime(value, timezone.get_default_timezone())
    return f"{local:%d %b %Y at %I:%M %p %Z} (UTC{local:%z})"


def transactional_email_health():
    if settings.EMAIL_PROVIDER == "zeptomail_api":
        return {"configured": bool(settings.ZEPTOMAIL_API_KEY.strip()), "mode": "zeptomail_api"}
    if settings.EMAIL_BACKEND == "django.core.mail.backends.smtp.EmailBackend":
        return {"configured": bool(settings.EMAIL_HOST.strip() and settings.EMAIL_HOST_PASSWORD.strip()), "mode": "smtp"}
    return {"configured": False, "mode": "disabled"}


def _send_with_zeptomail_api(email: EmailMultiAlternatives) -> int:
    api_key = getattr(settings, "ZEPTOMAIL_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("ZeptoMail API delivery is not configured.")

    authorization = api_key if api_key.lower().startswith("zoho-enczapikey ") else f"Zoho-enczapikey {api_key}"
    from_name, from_address = parseaddr(email.from_email or settings.DEFAULT_FROM_EMAIL)
    recipient_name, recipient_address = parseaddr(email.to[0])
    html_body = next((content for content, mimetype in email.alternatives if mimetype == "text/html"), "")
    payload = {
        "from": {"address": from_address, "name": from_name or COMPANY_NAME},
        "to": [{"email_address": {"address": recipient_address, "name": recipient_name}}],
        "subject": email.subject,
        "textbody": email.body,
        "htmlbody": html_body,
        **({"reply_to": [{"address": parseaddr(address)[1]} for address in email.reply_to]} if email.reply_to else {}),
    }
    request = Request(
        getattr(settings, "ZEPTOMAIL_API_URL", "https://cpaas.zoho.in/v1.1/email"),
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Accept": "application/json",
            "Authorization": authorization,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=settings.EMAIL_TIMEOUT) as response:
            response.read()
        return 1
    except HTTPError as exc:
        raise RuntimeError(f"ZeptoMail API rejected the email (HTTP {exc.code}).") from exc
    except URLError as exc:
        raise RuntimeError("Could not connect to the ZeptoMail API.") from exc


def send_transactional_email(
    *,
    recipient: str,
    subject: str,
    heading: str,
    message: str,
    recipient_name: str = "",
    highlight: str = "",
    notice: str = "",
    action: tuple[str, str] | None = None,
    reply_to: str = "",
    from_email: str = "",
) -> int:
    """Send a personalized, branded transactional email through Django."""
    safe_heading = escape(heading)
    safe_message = escape(message).replace("\n", "<br>")
    safe_name = escape(recipient_name.strip())
    safe_highlight = escape(highlight.strip())
    safe_notice = escape(notice.strip()).replace("\n", "<br>")
    safe_logo_url = escape(settings.EMAIL_LOGO_URL, quote=True)
    greeting = f"Hello {safe_name}," if safe_name else "Hello,"
    plain_greeting = f"Hello {recipient_name.strip()}," if safe_name else "Hello,"

    highlight_html = ""
    if safe_highlight:
        highlight_html = f"""
          <div style="margin:24px 0;padding:18px 20px;border:1px solid #ffd1b8;border-radius:12px;background:#fff5ef;text-align:center">
            <div style="margin-bottom:6px;color:#6b7280;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase">Verification code</div>
            <div style="color:#13233f;font-size:32px;font-weight:800;letter-spacing:.18em">{safe_highlight}</div>
          </div>
        """

    notice_html = ""
    if safe_notice:
        notice_html = f"""
          <div style="margin-top:24px;padding:16px 18px;border-left:4px solid #f56b22;border-radius:8px;background:#fff7ed;color:#7c2d12;font-size:14px;line-height:1.6">
            <strong style="display:block;margin-bottom:4px;color:#9a3412">Important security notice</strong>
            {safe_notice}
          </div>
        """

    action_html = ""
    plain_parts = [plain_greeting, heading, message]
    if action:
        action_label, action_url = action
        parsed_url = urlsplit(action_url)
        if parsed_url.scheme in {"http", "https"} and parsed_url.netloc:
            plain_parts.append(f"{action_label}: {action_url}")
            action_html = f"""
                <p style="margin:24px 0 0">
                  <a href="{escape(action_url, quote=True)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#b83e12;color:#fff;font-size:16px;font-weight:700;text-decoration:none">{escape(action_label)}</a>
                </p>
            """
    if highlight:
        plain_parts.append(f"Verification code: {highlight}")
    if notice:
        plain_parts.append(f"Important security notice: {notice}")
    plain_parts.extend([
        f"Need help? Contact {SUPPORT_EMAIL}.",
        f"This transactional email was sent by {COMPANY_NAME}.",
    ])
    plain_body = "\n\n".join(plain_parts)

    html_body = f"""
    <!doctype html>
    <html lang="en">
      <body style="margin:0;padding:0;background:#f3f6fa;font-family:Arial,Helvetica,sans-serif;color:#13233f">
        <div style="display:none;max-height:0;overflow:hidden;opacity:0">{safe_heading} from {COMPANY_NAME}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f3f6fa">
          <tr><td align="center" style="padding:28px 12px">
            <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;border:1px solid #e5eaf1;border-radius:16px;background:#ffffff;box-shadow:0 12px 32px rgba(19,35,63,.08)">
              <tr><td style="padding:28px 32px 22px;border-bottom:1px solid #eef1f5;text-align:center">
                <img src="{safe_logo_url}" width="280" alt="{COMPANY_NAME}" style="display:block;width:100%;max-width:280px;height:auto;margin:0 auto;border:0">
                <div style="margin-top:12px;color:#f05620;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase">{COMPANY_NAME}</div>
              </td></tr>
              <tr><td style="padding:32px">
                <p style="margin:0 0 18px;color:#36445d;font-size:16px;line-height:1.6">{greeting}</p>
                <h1 style="margin:0 0 16px;color:#13233f;font-size:26px;line-height:1.25">{safe_heading}</h1>
                <div style="color:#36445d;font-size:16px;line-height:1.7">{safe_message}</div>
                {action_html}
                {highlight_html}
                {notice_html}
                <p style="margin:26px 0 0;color:#566176;font-size:14px;line-height:1.6">Need help? Contact our careers team at <a href="mailto:{SUPPORT_EMAIL}" style="color:#d94f16;font-weight:700;text-decoration:none">{SUPPORT_EMAIL}</a>.</p>
              </td></tr>
              <tr><td style="padding:20px 32px;border-top:1px solid #eef1f5;background:#f8fafc;color:#6b7280;font-size:12px;line-height:1.6;text-align:center">
                This transactional email was sent by <strong>{COMPANY_NAME}</strong>.<br>
                Please do not forward security codes or confidential recruitment information.
              </td></tr>
            </table>
          </td></tr>
        </table>
      </body>
    </html>
    """

    email = EmailMultiAlternatives(
        subject=subject,
        body=plain_body,
        from_email=from_email or settings.DEFAULT_FROM_EMAIL,
        reply_to=[reply_to] if reply_to else None,
        to=[recipient],
    )
    email.attach_alternative(html_body, "text/html")
    if settings.EMAIL_PROVIDER == "zeptomail_api":
        return _send_with_zeptomail_api(email)
    return email.send(fail_silently=False)


def send_login_verification_code(
    *,
    recipient: str,
    code: str,
    expires_minutes: int,
    recipient_name: str = "",
) -> int:
    return send_transactional_email(
        recipient=recipient,
        recipient_name=recipient_name,
        subject=f"{code} is your {COMPANY_NAME} verification code",
        heading="Confirm your sign-in",
        message="Use the secure six-digit code below to complete your sign-in.",
        highlight=code,
        notice=(
            f"This code expires in {expires_minutes} minutes. Never share it with anyone, including Senzoft staff. "
            "If you did not attempt to sign in, ignore this email and do not disclose the code."
        ),
    )


def application_update_message(application, status, status_label):
    messages = {
        "APPLIED": f"We have received your application for {application.job.title}. The recruitment team will review it and share any next steps here.",
        "ROUND_2_SHORTLISTED": f"You have been shortlisted for the next interview round for {application.job.title}. We will share the schedule when it is confirmed.",
        "ON_HOLD": "Your application is currently on hold while our hiring team completes its review.",
        "REJECTED": "Thank you for your interest. After careful review, we will not be moving forward with this application.",
        "SHORTLISTED": "Your application has been shortlisted. We'll send you the next steps when they are confirmed.",
        "OFFER_ISSUED": "Your offer is ready to review in the candidate portal. You'll also receive an email with the response deadline.",
    }
    return messages.get(status, f"The status of your application for {application.job.title} is now {status_label.lower()}.")


def send_application_update(*, application, status_label: str, reason: str = "", message: str | None = None) -> int:
    from .models import Notification

    candidate = application.candidate
    if message is None:
        message = application_update_message(application, application.current_status, status_label)
        if reason:
            message += f"\n\nRecruitment team note: {reason}"
    notification = Notification.objects.create(
        candidate=candidate,
        application=application,
        notification_type="APPLICATION_STATUS_CHANGED",
        channel=Notification.Channel.EMAIL,
        recipient=candidate.email,
        payload={"title": f"Application update: {application.job.title}", "message": message, "status": application.current_status},
    )
    try:
        sent = send_transactional_email(
            recipient=candidate.email,
            recipient_name=candidate.name,
            subject=f"{application.job.title} application update — {status_label}",
            heading=status_label,
            message=message,
            action=("View application", _candidate_url(f"applications/{application.public_id}")),
        )
        notification.status = Notification.Status.SENT if sent else Notification.Status.FAILED
        notification.sent_at = timezone.now() if sent else None
        notification.attempts = 1
    except Exception as exc:
        notification.status = Notification.Status.FAILED
        notification.attempts = 1
        notification.failure_reason = str(exc)[:2000]
    notification.save(update_fields=("status", "sent_at", "attempts", "failure_reason"))
    return 1 if notification.status == Notification.Status.SENT else 0


def send_application_submitted(*, application) -> int:
    from .models import Notification

    candidate = application.candidate
    message = (
        f"Thank you for applying for the {application.job.title} role at Senzoft. We've received your application.\n\n"
        f"Application ID: {application.public_id}\n"
        "We'll email you when there's an update. You can also track your application in the candidate portal."
    )
    notification = Notification.objects.create(
        candidate=candidate,
        application=application,
        notification_type="APPLICATION_SUBMITTED",
        channel=Notification.Channel.EMAIL,
        recipient=candidate.email,
        payload={
            "title": f"Application submitted: {application.job.title}",
            "message": message,
            "status": application.current_status,
        },
    )
    try:
        sent = send_transactional_email(
            recipient=candidate.email,
            recipient_name=candidate.name,
            subject=f"Application received – {application.job.title}",
            heading="We received your application",
            message=message,
            action=("View application", _candidate_url(f"applications/{application.public_id}")),
        )
        notification.status = Notification.Status.SENT if sent else Notification.Status.FAILED
        notification.sent_at = timezone.now() if sent else None
    except Exception as exc:
        notification.status = Notification.Status.FAILED
        notification.failure_reason = str(exc)[:2000]
    notification.attempts = 1
    notification.save(update_fields=("status", "sent_at", "attempts", "failure_reason"))
    return int(notification.status == Notification.Status.SENT)


def send_interview_update(*, interview) -> int:
    from .models import Notification

    application = interview.application
    candidate = application.candidate
    job_title = application.job.title
    config = interview.configuration or {}
    is_ai = interview.interview_type == "AI_SCREENING"
    is_assessment = interview.interview_type == "ONLINE_ASSESSMENT"
    round_label = f"Round {config['round']} · " if config.get("round") else ""
    interview_name = "AI pre-screen" if is_ai else ("Online assessment" if is_assessment else f"{interview.get_interview_type_display()} interview")
    interview_label = f"{round_label}{interview_name}"
    action = ("View interview details", _candidate_url(f"applications/{application.public_id}"))

    if is_assessment and interview.status == "SCHEDULED":
        heading = "Online assessment scheduled"
        lines = [
            f"We've scheduled your software development assessment for {job_title}.",
            f"Opens: {_email_datetime(interview.scheduled_at)}",
            f"Questions: {config['question_count']} · Level: {config['level']}",
        ]
        if interview.expires_at:
            lines.append(f"Complete by: {_email_datetime(interview.expires_at)}")
        lines.append("Sign in to your candidate account using the link below. Your answers are saved as you go.")
        if interview.notes.strip():
            lines.append(f"Recruitment team note: {interview.notes.strip()}")
        action = ("Open online assessment", _candidate_url(f"assessments/{interview.public_id}"))
        message = "\n\n".join(lines)
    elif is_ai and interview.status == "READY":
        heading = "Your AI pre-screen is ready"
        lines = [
            f"You can now complete the first-round pre-screen for {job_title}.",
            "The questions relate to the role. The recruitment team reviews your answer transcripts.",
        ]
        if interview.expires_at:
            lines.insert(1, f"Complete by: {_email_datetime(interview.expires_at)}")
        action = ("Start pre-screen", _candidate_url(f"interviews/{interview.public_id}"))
        message = "\n\n".join(lines)
    elif interview.status == "SCHEDULED":
        heading = f"{interview_name} scheduled"
        details = [f"Interview: {interview_label}"]
        details.append(f"When: {_email_datetime(interview.scheduled_at)}" if interview.scheduled_at else "Date and time to be confirmed.")
        if config.get("duration_minutes"):
            details.append(f"Duration: {config['duration_minutes']} minutes")
        if config.get("interview_format") == "FACE_TO_FACE":
            details.append("Format: In person")
            if config.get("location_address"):
                details.append(f"Location: {config['location_address']}")
            if config.get("meeting_link"):
                details.append(f"Directions: {config['meeting_link']}")
            contact = " · ".join(str(config[key]) for key in ("contact_person", "contact_phone") if config.get(key))
            if contact:
                details.append(f"On-site contact: {contact}")
            next_step = "Open your interview details for directions and the latest information."
        elif is_ai:
            next_step = "Sign in to the candidate portal to open the pre-screen when it becomes available."
        else:
            details.append("Format: Online")
            if config.get("meeting_link"):
                details.append(f"Meeting link: {config['meeting_link']}")
                action = ("Join online interview", config["meeting_link"])
                next_step = "Use the meeting link at the scheduled time."
            else:
                next_step = "Check your candidate portal for updates to the meeting details."
        parts = [f"We'd like to invite you to an interview for {job_title}." if not is_ai else f"We've scheduled your AI pre-screen for {job_title}.", "\n".join(details)]
        if interview.notes.strip():
            parts.append(f"Recruitment team note: {interview.notes.strip()}")
        parts.append(next_step)
        if not is_ai:
            parts.append("If you need to reschedule, please contact our careers team.")
        message = "\n\n".join(parts)
    else:
        heading, update = {
            "CANCELLED": ("Interview cancelled", "You can disregard the previous invitation."),
            "COMPLETED": ("Interview completed", "Thank you for taking part. We'll contact you when there's an update on your application."),
            "NO_SHOW": ("Interview attendance update", "We marked this interview as missed. Contact our careers team if you believe this is an error."),
            "EXPIRED": ("Interview window closed", "Contact our careers team if you need help with next steps."),
        }.get(interview.status, ("Interview update", "Check your candidate portal for the latest details."))
        message = f"Interview: {interview_label} for {job_title}\nStatus: {interview.get_status_display()}\n\n{update}"

    notification = Notification.objects.create(
        candidate=candidate,
        application=application,
        notification_type="INTERVIEW_STATUS_CHANGED",
        channel=Notification.Channel.EMAIL,
        recipient=candidate.email,
        payload={"title": f"{heading} — {job_title}", "message": message, "interview_id": interview.public_id, "interview_type": interview.interview_type, "status": interview.status},
    )
    try:
        sent = send_transactional_email(
            recipient=candidate.email,
            recipient_name=candidate.name,
            subject=f"{heading} — {job_title}",
            heading=heading,
            message=message,
            action=action,
        )
        notification.status = Notification.Status.SENT if sent else Notification.Status.FAILED
        notification.sent_at = timezone.now() if sent else None
    except Exception as exc:
        notification.status = Notification.Status.FAILED
        notification.failure_reason = str(exc)[:2000]
    notification.attempts = 1
    notification.save(update_fields=("status", "sent_at", "attempts", "failure_reason"))
    return int(notification.status == Notification.Status.SENT)


def send_document_request_notice(*, application) -> int:
    from .models import Notification

    message = (
        f"To continue your application for {application.job.title}, please upload the requested files "
        "in the Documents section of your candidate portal. You can check their review status there after uploading.\n\n"
        "Please use the portal when submitting identity documents or other personal files."
    )
    notification = Notification.objects.create(
        candidate=application.candidate, application=application,
        notification_type="DOCUMENTS_REQUESTED", channel=Notification.Channel.EMAIL,
        recipient=application.candidate.email,
        payload={"title": "Documents requested", "message": message},
    )
    try:
        sent = send_transactional_email(recipient=application.candidate.email, recipient_name=application.candidate.name, subject=f"Documents requested for {application.job.title}", heading="Please upload your documents", message=message, action=("Upload documents", _candidate_url("documents")))
        notification.status = Notification.Status.SENT if sent else Notification.Status.FAILED
        notification.sent_at = timezone.now() if sent else None
    except Exception as exc:
        notification.status = Notification.Status.FAILED
        notification.failure_reason = str(exc)[:2000]
    notification.attempts = 1
    notification.save(update_fields=("status", "sent_at", "attempts", "failure_reason"))
    return int(notification.status == Notification.Status.SENT)


def send_offer_notice(*, offer) -> int:
    from .models import Notification

    portal_url = _candidate_url(f"offers/{offer.public_id}")
    role = offer.letter_terms.get("role") or offer.application.job.title
    terms = offer.letter_terms
    revised = terms.get("revision", 1) > 1
    message = (f"Your revised offer for {role} at Senzoft is ready." if revised else
               f"We're pleased to offer you the {role} role at Senzoft.")
    if terms:
        details = [
            ("Reference", terms.get("reference")), ("Department", terms.get("department")),
            ("Joining date", terms.get("joining_date")), ("Location", terms.get("workplace")),
            ("Work arrangement", terms.get("arrangement")), ("Reporting to", terms.get("manager")),
            ("Annual CTC (INR)", terms.get("annual_ctc")),
        ]
        message += "\n\n" + "\n".join(f"{label}: {value}" for label, value in details if value)
        message += ("\n\nSign in to the Senzoft Careers portal and open Offer letters to download your latest offer PDF. "
                    "Review the terms, then sign online or upload a scanned copy of the signed offer in the portal.")
    elif offer.offer_details.strip():
        message += f"\n\nOffer details\n{offer.offer_details.strip()}"
    if offer.expires_at:
        message += f"\n\nRespond by: {_email_datetime(offer.expires_at)}"
    notification = Notification.objects.create(
        candidate=offer.candidate, application=offer.application,
        notification_type="OFFER_ISSUED", channel=Notification.Channel.EMAIL,
        recipient=offer.candidate.email,
        payload={"title": "Offer issued", "message": message},
    )
    try:
        sent = send_transactional_email(recipient=offer.candidate.email, recipient_name=offer.candidate.name, subject=f"{'Revised offer' if revised else 'Offer issued'} for {role}", heading="Your offer is ready to review", message=message, action=("Open Careers portal", portal_url))
        notification.status = Notification.Status.SENT if sent else Notification.Status.FAILED
        notification.sent_at = timezone.now() if sent else None
    except Exception as exc:
        notification.status = Notification.Status.FAILED
        notification.failure_reason = str(exc)[:2000]
    notification.attempts = 1
    notification.save(update_fields=("status", "sent_at", "attempts", "failure_reason"))
    return int(notification.status == Notification.Status.SENT)


def send_application_attachment_notice(*, attachment, access_url: str) -> int:
    if not attachment.visible_to_candidate:
        return 0
    application = attachment.application
    message = f"The recruitment team added {attachment.title} to your application for {application.job.title}."
    return send_transactional_email(
        recipient=application.candidate.email,
        recipient_name=application.candidate.name,
        subject=f"New application document – {application.job.title}",
        heading="A new application document is available",
        message=message,
        action=("Open document", access_url),
    )
