from django.db import transaction
from django.db.models import Prefetch
from django.utils import timezone
from rest_framework import serializers

from careers.models import Job
from .models import Application, ApplicationAttachment, ApplicationStatusHistory, BackgroundVerification, Document, IntegrityEvent, Interview, InterviewEvaluation, InterviewQuestion, InterviewResponse, Joining, Offer


def with_application_details(queryset, *, candidate_visible=False):
    attachments = ApplicationAttachment.objects.select_related("uploaded_by")
    queryset = queryset.select_related("candidate", "job").prefetch_related(
        Prefetch("status_history", queryset=ApplicationStatusHistory.objects.select_related("changed_by")),
    )
    if candidate_visible:
        return queryset.prefetch_related(
            Prefetch("attachments", queryset=attachments.filter(visible_to_candidate=True), to_attr="visible_attachments"),
            Prefetch("interviews", queryset=Interview.objects.order_by("scheduled_at", "created_at"), to_attr="ordered_interviews"),
        )
    return queryset.select_related("recruiter", "hiring_manager").prefetch_related(
        Prefetch("attachments", queryset=attachments),
    )


class StatusHistorySerializer(serializers.ModelSerializer):
    changed_by = serializers.CharField(source="changed_by.username", read_only=True)

    class Meta:
        model = ApplicationStatusHistory
        fields = ("previous_status", "new_status", "changed_by", "reason", "timestamp")


class ApplicationAttachmentSerializer(serializers.ModelSerializer):
    uploaded_by_name = serializers.CharField(source="uploaded_by.get_full_name", read_only=True)
    file_url = serializers.SerializerMethodField()

    class Meta:
        model = ApplicationAttachment
        fields = ("id", "attachment_type", "title", "url", "file", "file_url", "note", "visible_to_candidate", "uploaded_by_name", "created_at")
        read_only_fields = ("id", "uploaded_by_name", "created_at", "file_url")
        extra_kwargs = {"file": {"write_only": True, "required": False}}

    def get_file_url(self, obj):
        if not obj.file:
            return ""
        request = self.context.get("request")
        return request.build_absolute_uri(obj.file.url) if request else obj.file.url

    def validate(self, attrs):
        if not attrs.get("url") and not attrs.get("file"):
            raise serializers.ValidationError("Add either a meeting/web link or a document.")
        uploaded = attrs.get("file")
        if uploaded and uploaded.size > 10 * 1024 * 1024:
            raise serializers.ValidationError({"file": "Documents must be 10 MB or smaller."})
        return attrs


class ApplicationSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    job_id = serializers.CharField(write_only=True)
    job = serializers.CharField(source="job.public_id", read_only=True)
    candidate = serializers.CharField(source="candidate.public_id", read_only=True)
    status_history = StatusHistorySerializer(many=True, read_only=True)
    job_title = serializers.CharField(source="job.title", read_only=True)
    job_department = serializers.CharField(source="job.department", read_only=True)
    attachments = serializers.SerializerMethodField()
    latest_interview = serializers.SerializerMethodField()
    interviews = serializers.SerializerMethodField()

    def get_attachments(self, obj):
        visible = getattr(obj, "visible_attachments", None)
        if visible is None:
            visible = obj.attachments.filter(visible_to_candidate=True).select_related("uploaded_by")
        return ApplicationAttachmentSerializer(visible, many=True, context=self.context).data

    def get_latest_interview(self, obj):
        interviews = getattr(obj, "ordered_interviews", None)
        interview = (
            obj.interviews.order_by("-updated_at").first()
            if interviews is None
            else max(interviews, key=lambda item: item.updated_at, default=None)
        )
        if not interview:
            return None
        return {
            "id": interview.public_id,
            "interview_type": interview.interview_type,
            "status": interview.status,
            "scheduled_at": interview.scheduled_at,
            "updated_at": interview.updated_at,
        }

    def get_interviews(self, obj):
        interviews = getattr(obj, "ordered_interviews", None)
        if interviews is None:
            interviews = obj.interviews.order_by("scheduled_at", "created_at")
        return InterviewSerializer(interviews, many=True, context=self.context).data

    class Meta:
        model = Application
        fields = ("id", "candidate", "job", "job_id", "job_title", "job_department", "applied_at", "current_status", "source", "resume_version", "profile_snapshot", "status_history", "attachments", "latest_interview", "interviews", "created_at", "updated_at")
        read_only_fields = ("current_status", "applied_at", "created_at", "updated_at")

    def validate_job_id(self, value):
        try:
            return Job.objects.get(public_id=value, status=Job.Status.PUBLISHED)
        except Job.DoesNotExist as exc:
            raise serializers.ValidationError("Published job could not be found.") from exc

    def validate(self, attrs):
        request = self.context["request"]
        try:
            candidate = request.user.candidate_profile
        except Exception as exc:
            raise serializers.ValidationError("A candidate profile is required.") from exc
        document_id = candidate.resume_metadata.get("document_id")
        resume = Document.objects.filter(
            public_id=document_id,
            candidate=candidate,
            document_type=Document.Type.RESUME,
            upload_status=Document.UploadStatus.UPLOADED,
        ).first()
        if not resume:
            raise serializers.ValidationError({
                "resume_version": "Upload and verify your resume before submitting this application."
            })
        from careers.completion import missing_application_fields
        missing = missing_application_fields(candidate)
        if missing:
            raise serializers.ValidationError({"profile": "Complete your profile before applying: " + ", ".join(missing)})
        attrs["resume_version"] = {
            "document_id": resume.public_id,
            "file_name": resume.file_name,
            "file_size": resume.file_size,
            "mime_type": resume.mime_type,
            "uploaded_at": resume.uploaded_at.isoformat() if resume.uploaded_at else None,
        }
        return attrs

    def create(self, validated_data):
        request = self.context["request"]
        try:
            candidate = request.user.candidate_profile
        except Exception as exc:
            raise serializers.ValidationError("A candidate profile is required.") from exc
        job = validated_data.pop("job_id")
        snapshot = validated_data.get("profile_snapshot") or {
            "name": candidate.name, "email": candidate.email, "phone": candidate.phone,
            "location": candidate.location,
            "address": {"line1": candidate.address_line1, "line2": candidate.address_line2,
                        "city": candidate.city, "state": candidate.state,
                        "postal_code": candidate.postal_code, "country": candidate.country},
            "skills": candidate.skills,
            "experience_type": candidate.experience_type,
            "years_of_experience": candidate.years_of_experience,
            "relevant_years_experience": candidate.relevant_years_experience,
            "relevant_experience_summary": candidate.relevant_experience_summary,
            "experience": candidate.experience, "education": candidate.education,
        }
        with transaction.atomic():
            application = Application.objects.create(candidate=candidate, job=job, profile_snapshot=snapshot, **validated_data)
            ApplicationStatusHistory.objects.create(application=application, previous_status="", new_status=Application.Status.APPLIED, changed_by=request.user, reason="Application submitted")
        return application


class ApplicationAdminSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    candidate_id = serializers.CharField(source="candidate.public_id", read_only=True)
    job_id = serializers.CharField(source="job.public_id", read_only=True)
    candidate_name = serializers.CharField(source="candidate.name", read_only=True)
    candidate_email = serializers.EmailField(source="candidate.email", read_only=True)
    job_title = serializers.CharField(source="job.title", read_only=True)
    recruiter_name = serializers.CharField(source="recruiter.get_full_name", read_only=True, allow_null=True)
    hiring_manager_name = serializers.CharField(source="hiring_manager.get_full_name", read_only=True, allow_null=True)
    status_history = StatusHistorySerializer(many=True, read_only=True)
    attachments = ApplicationAttachmentSerializer(many=True, read_only=True)
    profile_snapshot = serializers.SerializerMethodField()

    def get_profile_snapshot(self, obj):
        snapshot = dict(obj.profile_snapshot or {})
        candidate = obj.candidate
        permanent_address = {
            field: getattr(candidate, f"permanent_{field}")
            for field in ("city", "state", "postal_code", "country")
        }
        permanent_address.update(line1=candidate.permanent_address_line1, line2=candidate.permanent_address_line2)
        if any(permanent_address.values()):
            snapshot.setdefault("permanent_address", permanent_address)
        snapshot["aadhaar_number"] = obj.candidate.aadhaar_number
        snapshot["pan_number"] = obj.candidate.pan_number
        return snapshot

    class Meta:
        model = Application
        fields = ("id", "candidate_id", "candidate_name", "candidate_email", "job_id", "job_title", "applied_at", "current_status", "source", "resume_version", "profile_snapshot", "recruiter", "recruiter_name", "hiring_manager", "hiring_manager_name", "status_history", "attachments", "created_at", "updated_at")
        read_only_fields = ("id", "candidate_id", "job_id", "applied_at", "current_status", "source", "resume_version", "profile_snapshot", "status_history", "created_at", "updated_at")


class TransitionSerializer(serializers.Serializer):
    invite_assessment = serializers.BooleanField(default=False)
    status = serializers.ChoiceField(choices=Application.Status.choices)
    reason = serializers.CharField(required=False, allow_blank=True, max_length=2000)
    message = serializers.CharField(required=False, max_length=2000)


class InterviewScheduleSerializer(serializers.Serializer):
    interview_type = serializers.ChoiceField(choices=Interview.Type.choices)
    shortlist_status = serializers.ChoiceField(
        choices=(Application.Status.SHORTLISTED, Application.Status.ROUND_2_SHORTLISTED),
        required=False,
    )
    scheduled_at = serializers.DateTimeField()
    duration_minutes = serializers.IntegerField(required=False, default=60, min_value=15, max_value=240)
    interview_format = serializers.ChoiceField(choices=("ONLINE", "FACE_TO_FACE"), required=False, default="ONLINE")
    meeting_link = serializers.URLField(required=False, allow_blank=True, max_length=1000)
    location_address = serializers.CharField(required=False, allow_blank=True, max_length=500)
    contact_person = serializers.CharField(required=False, allow_blank=True, max_length=160)
    contact_phone = serializers.CharField(required=False, allow_blank=True, max_length=40)
    expires_at = serializers.DateTimeField(required=False, allow_null=True)
    notes = serializers.CharField(required=False, allow_blank=True, max_length=4000)

    def validate(self, attrs):
        shortlist_status = attrs.get("shortlist_status")
        shortlist_interviews = {
            Application.Status.SHORTLISTED: {Interview.Type.TECHNICAL, Interview.Type.ONLINE_ASSESSMENT},
            Application.Status.ROUND_2_SHORTLISTED: {Interview.Type.HR},
        }
        if shortlist_status and attrs["interview_type"] not in shortlist_interviews[shortlist_status]:
            raise serializers.ValidationError({"interview_type": "Choose the interview type for this shortlist round."})
        if attrs["interview_type"] == Interview.Type.ONLINE_ASSESSMENT and attrs["interview_format"] != "ONLINE":
            raise serializers.ValidationError({"interview_format": "The assessment is completed online."})
        if attrs["scheduled_at"] <= timezone.now():
            raise serializers.ValidationError({"scheduled_at": "Choose a future interview time."})
        if attrs.get("expires_at") and attrs["expires_at"] <= attrs["scheduled_at"]:
            raise serializers.ValidationError({"expires_at": "The expiry must be after the scheduled time."})
        if attrs.get("interview_format") == "FACE_TO_FACE" and not attrs.get("location_address"):
            raise serializers.ValidationError({"location_address": "Add the face-to-face interview address."})
        return attrs


class InterviewSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True)
    job_id = serializers.CharField(source="application.job.public_id", read_only=True)
    job_title = serializers.CharField(source="application.job.title", read_only=True)
    candidate_name = serializers.CharField(source="application.candidate.name", read_only=True)
    instructions = serializers.SerializerMethodField()

    def get_instructions(self, obj):
        return obj.notes

    class Meta:
        model = Interview
        fields = ("id", "application_id", "job_id", "job_title", "candidate_name", "interview_type", "status", "scheduled_at", "started_at", "completed_at", "expires_at", "configuration", "instructions", "created_at", "updated_at")


class InterviewQuestionSerializer(serializers.ModelSerializer):
    answered = serializers.SerializerMethodField()
    class Meta:
        model = InterviewQuestion
        fields = ("id", "sequence", "question", "category", "difficulty", "answered", "metadata")
    def get_answered(self, obj):
        return hasattr(obj, "response")


class InterviewResponseSerializer(serializers.ModelSerializer):
    question_id = serializers.UUIDField(source="question_record_id", read_only=True)
    class Meta:
        model = InterviewResponse
        fields = ("id", "question_id", "question", "transcript", "evaluation", "competency_signals", "score", "created_at")


class IntegrityEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = IntegrityEvent
        fields = ("id", "event_type", "severity", "occurred_at", "metadata")


class InterviewEvaluationSerializer(serializers.ModelSerializer):
    class Meta:
        model = InterviewEvaluation
        fields = ("technical_score", "communication_score", "relevance_score", "overall_score", "integrity_summary", "structured_result", "created_at")


class InterviewSessionSerializer(InterviewSerializer):
    questions = InterviewQuestionSerializer(many=True, read_only=True)
    responses = InterviewResponseSerializer(many=True, read_only=True)
    integrity_events = IntegrityEventSerializer(many=True, read_only=True)
    evaluation_summary = InterviewEvaluationSerializer(read_only=True)
    final_result = serializers.JSONField(read_only=True)
    class Meta(InterviewSerializer.Meta):
        fields = InterviewSerializer.Meta.fields + ("questions", "responses", "integrity_events", "evaluation_summary", "final_result")


class InterviewResponseSubmitSerializer(serializers.Serializer):
    question_id = serializers.UUIDField()
    transcript = serializers.CharField(max_length=12000, trim_whitespace=True)


class IntegrityEventCreateSerializer(serializers.Serializer):
    event_type = serializers.ChoiceField(choices=("FACE_PRESENT", "FACE_MISSING", "MULTIPLE_FACES", "CAMERA_UNAVAILABLE", "CAMERA_STOPPED", "TAB_HIDDEN", "WINDOW_BLUR", "FULLSCREEN_EXIT", "CONNECTION_INTERRUPTION", "PERMISSION_CHANGED", "UNEXPECTED_INTERRUPTION"))
    severity = serializers.ChoiceField(choices=("INFO", "WARNING", "CRITICAL"), default="INFO")
    occurred_at = serializers.DateTimeField(required=False)
    metadata = serializers.JSONField(required=False)


class InterviewAdminSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True)
    candidate_id = serializers.CharField(source="application.candidate.public_id", read_only=True)
    candidate_name = serializers.CharField(source="application.candidate.name", read_only=True)
    job_id = serializers.CharField(source="application.job.public_id", read_only=True)
    job_title = serializers.CharField(source="application.job.title", read_only=True)
    interviewer_name = serializers.CharField(source="interviewer.get_full_name", read_only=True, allow_null=True)
    questions = InterviewQuestionSerializer(many=True, read_only=True)
    responses = InterviewResponseSerializer(many=True, read_only=True)
    integrity_events = IntegrityEventSerializer(many=True, read_only=True)
    evaluation_summary = InterviewEvaluationSerializer(read_only=True)

    class Meta:
        model = Interview
        fields = ("id", "application_id", "candidate_id", "candidate_name", "job_id", "job_title", "interview_type", "status", "scheduled_at", "started_at", "completed_at", "expires_at", "interviewer", "interviewer_name", "configuration", "questions", "responses", "integrity_events", "evaluation_summary", "final_result", "result", "notes", "created_at", "updated_at")


class InterviewAdminSummarySerializer(InterviewAdminSerializer):
    class Meta(InterviewAdminSerializer.Meta):
        fields = (
            "id", "application_id", "candidate_id", "candidate_name", "job_id", "job_title",
            "interview_type", "status", "scheduled_at", "expires_at", "interviewer_name", "configuration",
        )


class DocumentAdminSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    candidate_id = serializers.CharField(source="candidate.public_id", read_only=True)
    candidate_name = serializers.CharField(source="candidate.name", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True, allow_null=True)
    reviewed_by_name = serializers.CharField(source="reviewed_by.get_full_name", read_only=True, allow_null=True)
    class Meta:
        model = Document
        exclude = ("storage_key",)


class BackgroundVerificationAdminSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    candidate_id = serializers.CharField(source="candidate.public_id", read_only=True)
    candidate_name = serializers.CharField(source="candidate.name", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True)
    reviewer_name = serializers.CharField(source="reviewer.get_full_name", read_only=True, allow_null=True)
    class Meta:
        model = BackgroundVerification
        fields = "__all__"


class OfferAdminSerializer(serializers.ModelSerializer):
    scan_uploaded_at = serializers.DateTimeField(source="signed_scan.created_at", read_only=True, default=None)
    id = serializers.CharField(source="public_id", read_only=True)
    candidate_id = serializers.CharField(source="candidate.public_id", read_only=True)
    candidate_name = serializers.CharField(source="candidate.name", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True)
    job_title = serializers.CharField(source="application.job.title", read_only=True)
    class Meta:
        model = Offer
        exclude = ("created_by", "updated_by")


class JoiningAdminSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    candidate_id = serializers.CharField(source="candidate.public_id", read_only=True)
    candidate_name = serializers.CharField(source="candidate.name", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True)
    job_title = serializers.CharField(source="application.job.title", read_only=True)
    class Meta:
        model = Joining
        fields = "__all__"


class DocumentSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True, allow_null=True)
    class Meta:
        model = Document
        exclude = ("candidate", "storage_key", "reviewed_by")


class BackgroundVerificationSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True)
    job_title = serializers.CharField(source="application.job.title", read_only=True)
    class Meta:
        model = BackgroundVerification
        exclude = ("candidate", "reviewer", "notes", "result")


class OfferSerializer(serializers.ModelSerializer):
    scan_uploaded_at = serializers.DateTimeField(source="signed_scan.created_at", read_only=True, default=None)
    id = serializers.CharField(source="public_id", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True)
    job_id = serializers.CharField(source="application.job.public_id", read_only=True)
    job_title = serializers.CharField(source="application.job.title", read_only=True)
    status = serializers.SerializerMethodField()

    def get_status(self, obj):
        if obj.status in (Offer.Status.ISSUED, Offer.Status.VIEWED) and obj.expires_at and obj.expires_at <= timezone.now():
            return Offer.Status.EXPIRED
        return obj.status

    class Meta:
        model = Offer
        exclude = ("candidate", "created_by", "updated_by")


class JoiningSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="public_id", read_only=True)
    application_id = serializers.CharField(source="application.public_id", read_only=True)
    job_id = serializers.CharField(source="application.job.public_id", read_only=True)
    job_title = serializers.CharField(source="application.job.title", read_only=True)
    class Meta:
        model = Joining
        exclude = ("candidate",)
