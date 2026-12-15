import secrets

from django.core import signing
from django.utils.crypto import constant_time_compare, salted_hmac
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from core.permissions import IsCandidate
from notifications.email import send_transactional_email


def digest(profile, email, code):
    value = f"{profile.pk}:{profile.updated_at.isoformat()}:{email}:{code}"
    return salted_hmac("candidate-contact-email", value, algorithm="sha256").hexdigest()


class ContactCodeView(APIView):
    permission_classes = [IsCandidate]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"

    def post(self, request):
        profile = request.user.candidate_profile
        email = serializers.EmailField(max_length=254).run_validation(request.data.get("email"))
        code = f"{secrets.randbelow(1000000):06d}"
        challenge = signing.dumps(digest(profile, email, code), salt="profile-contact")
        sent = send_transactional_email(
            recipient=email, subject="Verify your candidate contact email",
            heading="Confirm your email address", highlight=code,
            message="Enter this code in your candidate profile within 10 minutes. Your sign-in email will stay the same.",
        )
        if not sent:
            return Response({"detail": "Unable to send a code. Try again later."}, status=503)
        return Response({"challenge": challenge})


def verify_contact_email(profile, email, data):
    try:
        expected = signing.loads(str(data.get("email_challenge", "")), salt="profile-contact", max_age=600)
    except signing.BadSignature:
        raise serializers.ValidationError({"email": "Request a new email verification code."})
    if not constant_time_compare(expected, digest(profile, email, data.get("email_code", ""))):
        raise serializers.ValidationError({"email": "Incorrect email verification code."})
