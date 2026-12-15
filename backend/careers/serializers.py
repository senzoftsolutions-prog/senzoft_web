from rest_framework import serializers
import re
from .models import CandidateProfile, CandidateSupportRequest, ContactEnquiry, Job


class PublicJobSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    source = serializers.SerializerMethodField()

    def get_source(self, obj):
        return "WEBSITE"

    class Meta:
        model = Job
        fields = ("id", "title", "slug", "department", "business_unit", "location", "additional_locations", "work_mode", "employment_type", "experience_level", "minimum_experience", "maximum_experience", "description", "responsibilities", "required_skills", "preferred_skills", "qualifications", "benefits", "reporting_to", "travel_requirement", "hiring_eligibility", "relocation_assistance", "about_company", "number_of_openings", "application_deadline", "published_at", "source")


class JobAdminSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    applications_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = Job
        exclude = ("created_by", "updated_by")
        read_only_fields = ("status", "published_at", "closed_at", "created_at", "updated_at")


class CandidateProfileSerializer(serializers.ModelSerializer):
    missing_application_fields = serializers.SerializerMethodField()

    def get_missing_application_fields(self, profile):
        from .completion import missing_application_fields
        return missing_application_fields(profile)

    id = serializers.CharField(source="public_id", read_only=True)

    class Meta:
        model = CandidateProfile
        exclude = ("user",)
        read_only_fields = ("created_at", "updated_at", "email", "resume_metadata")

    def validate_skills(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError("Skills must be a list.")
        cleaned = []
        for skill in value:
            item = str(skill).strip()
            if item and item.casefold() not in {existing.casefold() for existing in cleaned}:
                cleaned.append(item[:80])
        return cleaned[:50]

    def validate_aadhaar_number(self, value):
        cleaned = re.sub(r"\s+", "", str(value))
        if cleaned and not re.fullmatch(r"\d{12}", cleaned):
            raise serializers.ValidationError("Enter a 12-digit Aadhaar number.")
        return cleaned

    def validate_pan_number(self, value):
        cleaned = re.sub(r"\s+", "", str(value)).upper()
        if cleaned and not re.fullmatch(r"[A-Z]{5}[0-9]{4}[A-Z]", cleaned):
            raise serializers.ValidationError("Enter a valid 10-character PAN number.")
        return cleaned

    def validate(self, attrs):
        available = attrs.get("passport_available", getattr(self.instance, "passport_available", False))
        if not available:
            attrs["passport_number"] = ""
        elif "passport_number" in attrs:
            attrs["passport_number"] = str(attrs["passport_number"]).strip().upper()
        experience_type = attrs.get("experience_type", getattr(self.instance, "experience_type", ""))
        if experience_type == "FRESHER":
            attrs["years_of_experience"] = None
            attrs["relevant_years_experience"] = None
            attrs["relevant_experience_summary"] = ""
        elif experience_type == "EXPERIENCED":
            years = attrs.get("years_of_experience", getattr(self.instance, "years_of_experience", None))
            relevant = attrs.get("relevant_years_experience", getattr(self.instance, "relevant_years_experience", None))
            if years is not None and relevant is not None and relevant > years:
                raise serializers.ValidationError({"relevant_years_experience": "Relevant experience cannot exceed total experience."})
        return attrs

    def _validate_history(self, value, required, label):
        if not isinstance(value, list):
            raise serializers.ValidationError(f"{label} must be a list.")
        cleaned = []
        for row in value:
            if not isinstance(row, dict):
                raise serializers.ValidationError(f"Each {label.lower()} entry must be an object.")
            missing = [field for field in required if not str(row.get(field, "")).strip()]
            if missing:
                raise serializers.ValidationError(f"Each {label.lower()} entry requires {', '.join(missing)}.")
            cleaned.append({str(key): value for key, value in row.items() if value not in (None, "")})
        return cleaned

    def validate_experience(self, value):
        return self._validate_history(value, ("company", "role"), "Experience")

    def validate_education(self, value):
        return self._validate_history(value, ("degree", "institution"), "Education")


class CandidateAdminSerializer(CandidateProfileSerializer):
    applications_count = serializers.IntegerField(read_only=True)
    latest_application_at = serializers.DateTimeField(read_only=True, allow_null=True)
    latest_status = serializers.CharField(read_only=True, allow_null=True)

    class Meta(CandidateProfileSerializer.Meta):
        exclude = None
        fields = (
            "id", "name", "email", "phone", "location", "address_line1", "address_line2",
            "city", "state", "postal_code", "country", "permanent_address_line1", "permanent_address_line2",
            "permanent_city", "permanent_state", "permanent_postal_code", "permanent_country",
            "experience_type", "years_of_experience", "relevant_years_experience", "relevant_experience_summary",
            "aadhaar_number", "pan_number", "passport_available", "passport_number", "professional_summary",
            "skills", "experience", "education", "certifications", "resume_metadata",
            "linkedin_url", "portfolio_url", "applications_count", "latest_application_at",
            "latest_status", "created_at", "updated_at",
        )


class CandidateSupportRequestSerializer(serializers.ModelSerializer):
    category_label = serializers.CharField(source="get_category_display", read_only=True)

    class Meta:
        model = CandidateSupportRequest
        fields = ("id", "created_at", "email", "category", "category_label", "subject", "reference", "message")
        read_only_fields = ("id", "created_at")


class ContactEnquirySerializer(serializers.ModelSerializer):
    class Meta:
        model = ContactEnquiry
        fields = ("id", "name", "email", "company", "country", "phone", "enquiry_type", "message", "created_at", "email_sent_at")


class ContactEnquirySubmissionSerializer(serializers.ModelSerializer):
    name = serializers.CharField(min_length=2, max_length=100)
    company = serializers.CharField(min_length=2, max_length=150)
    country = serializers.RegexField(r"^[A-Z]{2}$")
    enquiryType = serializers.CharField(source="enquiry_type", max_length=50)
    message = serializers.CharField(min_length=10, max_length=5000)
    consent = serializers.BooleanField(write_only=True)
    website = serializers.CharField(write_only=True, allow_blank=True, required=False, max_length=200)

    class Meta:
        model = ContactEnquiry
        fields = ("name", "email", "company", "country", "phone", "enquiryType", "message", "consent", "website")

    def validate(self, attrs):
        if attrs.pop("website", ""):
            raise serializers.ValidationError("Unable to process this submission.")
        if not attrs.pop("consent"):
            raise serializers.ValidationError("Please confirm that we may respond to your enquiry.")
        return attrs
