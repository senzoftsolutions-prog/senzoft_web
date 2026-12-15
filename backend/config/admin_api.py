from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, Max, OuterRef, Subquery
from datetime import timedelta

from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User
from accounts.serializers import AdminUserSerializer, UserRoleSerializer, UserStatusSerializer
from applications.models import Application, ApplicationAttachment, BackgroundVerification, Document, Interview, InterviewResponse, Joining, Offer, OfferRevision
from applications.serializers import ApplicationAdminSerializer, ApplicationAttachmentSerializer, BackgroundVerificationAdminSerializer, DocumentAdminSerializer, InterviewAdminSerializer, InterviewAdminSummarySerializer, InterviewScheduleSerializer, JoiningAdminSerializer, OfferAdminSerializer, TransitionSerializer, with_application_details
from applications.storage import private_document_access
from applications.offer_terms import OfferTermsSerializer, build_offer
from django.conf import settings
from audit.services import write_audit
from audit.models import AuditLog
from audit.serializers import AuditLogSerializer
from careers.models import CandidateProfile, Job
from careers.serializers import CandidateAdminSerializer, JobAdminSerializer
from core.permissions import HasModuleRole, IsAdminPanelUser, IsSuperAdminRole
from notifications.models import Notification
from notifications.serializers import NotificationSerializer
from notifications.email import application_update_message, send_application_attachment_notice, send_application_update, send_document_request_notice, send_interview_update, send_offer_notice, send_transactional_email


def model_serializer(model, excluded=()):
    meta = type("Meta", (), {"model": model, "exclude": excluded})
    return type(f"{model.__name__}AdminSerializer", (serializers.ModelSerializer,), {"Meta": meta})


RECRUITMENT_ROLES = ("SUPER_ADMIN",)
INTERVIEW_ROLES = ("SUPER_ADMIN",)
HR_ROLES = ("SUPER_ADMIN",)


def assessment_configuration(job):
    from applications.assessment import QUESTION_COUNT, assessment_level
    return {"level": assessment_level(job), "question_count": QUESTION_COUNT,
            "interview_format": "ONLINE", "human_review_required": True}


class ProtectedModelViewSet(viewsets.ModelViewSet):
    permission_classes = [HasModuleRole]
    allowed_roles = RECRUITMENT_ROLES
    lookup_field = "public_id"


class CandidateAdminViewSet(viewsets.ModelViewSet):
    serializer_class = CandidateAdminSerializer
    permission_classes = [HasModuleRole]
    allowed_roles = INTERVIEW_ROLES
    lookup_field = "public_id"
    search_fields = ("public_id", "name", "email", "skills")
    ordering_fields = ("name", "created_at", "applications_count", "latest_application_at")

    def get_queryset(self):
        latest = Application.objects.filter(candidate=OuterRef("pk")).order_by("-applied_at")
        return CandidateProfile.objects.select_related("user").annotate(
            applications_count=Count("applications", distinct=True),
            latest_application_at=Max("applications__applied_at"),
            latest_status=Subquery(latest.values("current_status")[:1]),
        ).order_by("-created_at")

    @action(detail=True, methods=("get",), url_path="resume-download")
    def resume_download(self, request, public_id=None):
        candidate = self.get_object()
        document_id = candidate.resume_metadata.get("document_id") if isinstance(candidate.resume_metadata, dict) else None
        document = Document.objects.filter(
            candidate=candidate,
            document_type=Document.Type.RESUME,
            upload_status=Document.UploadStatus.UPLOADED,
        ).filter(public_id=document_id).first() if document_id else None
        if not document:
            document = Document.objects.filter(
                candidate=candidate,
                document_type=Document.Type.RESUME,
                upload_status=Document.UploadStatus.UPLOADED,
            ).order_by("-uploaded_at").first()
        if not document:
            return Response({"detail": "No résumé is available for this candidate."}, status=404)
        access = private_document_access(request, document)
        write_audit(actor=request.user, action="CANDIDATE_RESUME_ACCESSED", entity="CandidateProfile", entity_id=candidate.public_id, metadata={"document_id": document.public_id})
        return Response(access)

    def perform_update(self, serializer):
        candidate = serializer.save()
        write_audit(actor=self.request.user, action="CANDIDATE_PROFILE_UPDATED", entity="Candidate", entity_id=candidate.public_id)


class ApplicationAdminViewSet(ProtectedModelViewSet):
    queryset = with_application_details(Application.objects.order_by("-applied_at"))
    serializer_class = ApplicationAdminSerializer
    filterset_fields = ("current_status", "job__public_id", "candidate__public_id", "recruiter", "hiring_manager")
    search_fields = ("public_id", "candidate__name", "candidate__email", "job__title")
    ordering_fields = ("applied_at", "updated_at", "current_status")

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.request.user.role == User.Role.HIRING_MANAGER:
            queryset = queryset.filter(hiring_manager=self.request.user)
        return queryset

    @transaction.atomic
    def perform_destroy(self, instance):
        application = Application.objects.select_for_update().filter(pk=instance.pk).first()
        if application is None:
            return

        application_id = application.public_id
        attachment_files = [attachment.file for attachment in application.attachments.all() if attachment.file]
        # Candidate uploads stay on the candidate record when an application is removed.
        application.documents.update(application=None)
        application.notifications.all().delete()
        application.status_history.all().delete()
        Joining.objects.filter(application=application).delete()
        Offer.objects.filter(application=application).delete()
        BackgroundVerification.objects.filter(application=application).delete()
        InterviewResponse.objects.filter(interview__application=application).delete()
        application.interviews.all().delete()
        application.delete()
        write_audit(actor=self.request.user, action="APPLICATION_DELETED", entity="Application", entity_id=application_id)
        for file in attachment_files:
            transaction.on_commit(lambda file=file: file.delete(save=False), robust=True)

    @action(detail=False, methods=("get",), url_path="selected-candidates")
    def selected_candidates(self, request):
        selected_statuses = (
            Application.Status.SELECTED,
            Application.Status.DOCUMENTS_REQUESTED,
            Application.Status.DOCUMENTS_SUBMITTED,
            Application.Status.BACKGROUND_VERIFICATION,
            Application.Status.BGV_COMPLETED,
            Application.Status.OFFER_ISSUED,
            Application.Status.OFFER_ACCEPTED,
            Application.Status.JOINING_PROCESS,
            Application.Status.JOINED,
        )
        queryset = self.filter_queryset(self.get_queryset()).filter(current_status__in=selected_statuses).order_by("-updated_at")
        page = self.paginate_queryset(queryset)
        serializer = self.get_serializer(page if page is not None else queryset, many=True)
        return self.get_paginated_response(serializer.data) if page is not None else Response(serializer.data)

    @action(detail=True, methods=("get",), url_path="status-draft")
    def status_draft(self, request, public_id=None):
        application = self.get_object()
        serializer = TransitionSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        target = Application.Status(serializer.validated_data["status"])
        return Response({"message": application_update_message(application, target, target.label)})

    @action(detail=True, methods=("post",))
    def transition(self, request, public_id=None):
        application = self.get_object()
        serializer = TransitionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        target_status = serializer.validated_data["status"]
        invite = serializer.validated_data["invite_assessment"]
        assessment = None
        if invite and target_status != Application.Status.TALENT_REVIEW:
            raise serializers.ValidationError({"status": "Assessments can only be attached to a review."})
        message = serializer.validated_data.get("message")
        reason = serializer.validated_data.get("reason", "")
        try:
            with transaction.atomic():
                application = Application.objects.select_for_update().get(pk=application.pk)
                if target_status == Application.Status.JOINED and application.current_status != Application.Status.JOINING_PROCESS:
                    raise serializers.ValidationError({"status": "Start the joining process before marking a candidate as hired."})
                if invite:
                    now = timezone.now()
                    tests = application.interviews.filter(interview_type=Interview.Type.ONLINE_ASSESSMENT)
                    tests.filter(status__in=["CREATED", "READY", "SCHEDULED", "IN_PROGRESS"], expires_at__lte=now).update(status=Interview.Status.EXPIRED)
                    if tests.filter(status__in=["CREATED", "READY", "SCHEDULED", "IN_PROGRESS", "COMPLETED"]).exists():
                        raise serializers.ValidationError({"invite_assessment": "An assessment is already open or completed. Refresh the application to see it."})
                    assessment = Interview.objects.create(
                        application=application, interview_type=Interview.Type.ONLINE_ASSESSMENT,
                        status=Interview.Status.SCHEDULED, scheduled_at=now,
                        expires_at=now + timedelta(days=settings.AI_INTERVIEW_EXPIRY_DAYS),
                        notes=message or "", configuration=assessment_configuration(application.job),
                    )
                history = application.transition_to(target_status, request.user, message or reason, allow_any=True)
                if target_status in Application.TERMINAL:
                    application.interviews.filter(
                        interview_type=Interview.Type.ONLINE_ASSESSMENT,
                        status__in=["CREATED", "READY", "SCHEDULED", "IN_PROGRESS"],
                    ).update(status=Interview.Status.CANCELLED, updated_at=timezone.now())
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"status": exc.messages}) from exc
        write_audit(actor=request.user, action="APPLICATION_STATUS_CHANGED", entity="Application", entity_id=application.public_id, metadata={"status": application.current_status})
        if assessment:
            write_audit(actor=request.user, action="INTERVIEW_SCHEDULED", entity="Interview", entity_id=assessment.public_id,
                        metadata={"application_id": application.public_id, "type": assessment.interview_type})
            email_sent = bool(send_interview_update(interview=assessment))
        else:
            email_sent = bool(send_application_update(
                application=application, status_label=application.get_current_status_display(), reason=reason, message=message,
            ))
        if application.current_status in (Application.Status.SELECTED, Application.Status.DOCUMENTS_REQUESTED):
            bgv, created = BackgroundVerification.objects.get_or_create(
                application=application,
                defaults={"candidate": application.candidate, "status": BackgroundVerification.Status.REQUESTED, "requested_at": timezone.now(), "reviewer": request.user},
            )
            if not created and bgv.status != BackgroundVerification.Status.REQUESTED:
                bgv.status = BackgroundVerification.Status.REQUESTED
                bgv.requested_at = timezone.now()
                bgv.completed_at = None
                bgv.reviewer = request.user
                bgv.save(update_fields=("status", "requested_at", "completed_at", "reviewer", "updated_at"))
            send_document_request_notice(application=application)
        return Response({
            **self.get_serializer(application).data,
            "email_sent": email_sent,
            "status_changed_at": history.timestamp,
            "assessment": InterviewAdminSummarySerializer(assessment).data if assessment else None,
        })

    @action(detail=True, methods=("post",), url_path="schedule-interview")
    def schedule_interview(self, request, public_id=None):
        application = self.get_object()
        submitted = InterviewScheduleSerializer(data=request.data)
        submitted.is_valid(raise_exception=True)
        interview_type = submitted.validated_data["interview_type"]
        is_assessment = interview_type == Interview.Type.ONLINE_ASSESSMENT
        shortlist_status = submitted.validated_data.get("shortlist_status")
        target_status = (
            Application.Status.AI_INTERVIEW_INVITED
            if interview_type == Interview.Type.AI_SCREENING
            else Application.Status.HR_INTERVIEW
            if interview_type == Interview.Type.HR
            else Application.Status.TECHNICAL_INTERVIEW
        )
        active_statuses = {
            Interview.Status.CREATED,
            Interview.Status.READY,
            Interview.Status.SCHEDULED,
            Interview.Status.IN_PROGRESS,
        }
        status_changed = False
        try:
            with transaction.atomic():
                application = Application.objects.select_for_update().get(pk=application.pk)
                if is_assessment:
                    application.interviews.filter(
                        interview_type=interview_type, status__in=active_statuses, expires_at__lte=timezone.now()
                    ).update(status=Interview.Status.EXPIRED, updated_at=timezone.now())
                if application.interviews.filter(interview_type=interview_type, status__in=active_statuses).exists():
                    raise serializers.ValidationError({"interview_type": "An active interview of this type already exists."})
                round_number = application.interviews.exclude(
                    interview_type__in=(Interview.Type.AI_SCREENING, Interview.Type.ONLINE_ASSESSMENT)
                ).count() + 1 if interview_type != Interview.Type.AI_SCREENING else 1
                if shortlist_status and application.current_status not in (shortlist_status, target_status):
                    application.transition_to(shortlist_status, request.user, "Shortlisted when the interview was scheduled.", allow_any=True)
                if application.current_status != target_status:
                    application.transition_to(
                        target_status,
                        request.user,
                        f"{Interview.Type(interview_type).label} interview scheduled.",
                        allow_any=True,
                    )
                    status_changed = True
                scheduled_at = submitted.validated_data["scheduled_at"]
                expires_at = submitted.validated_data.get("expires_at")
                if (is_assessment or interview_type == Interview.Type.AI_SCREENING) and not expires_at:
                    expires_at = scheduled_at + timedelta(days=settings.AI_INTERVIEW_EXPIRY_DAYS)
                configuration = {
                    "round": round_number,
                    "duration_minutes": submitted.validated_data.get("duration_minutes", 60),
                    "interview_format": submitted.validated_data.get("interview_format", "ONLINE"),
                    "meeting_link": submitted.validated_data.get("meeting_link", ""),
                    "location_address": submitted.validated_data.get("location_address", ""),
                    "contact_person": submitted.validated_data.get("contact_person", ""),
                    "contact_phone": submitted.validated_data.get("contact_phone", ""),
                }
                if is_assessment:
                    configuration = assessment_configuration(application.job)
                elif interview_type == Interview.Type.AI_SCREENING:
                    configuration = {
                        "round": 1,
                        "stage": "FIRST_ROUND_PRE_SCREENING",
                        "human_review_required": True,
                        "camera_required": True,
                        "duration_minutes": 10,
                    }
                interview = Interview.objects.create(
                    application=application,
                    interview_type=interview_type,
                    status=Interview.Status.SCHEDULED,
                    scheduled_at=scheduled_at,
                    expires_at=expires_at,
                    notes=submitted.validated_data.get("notes", ""),
                    configuration=configuration,
                )
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"interview_type": exc.messages}) from exc
        write_audit(
            actor=request.user,
            action="INTERVIEW_SCHEDULED",
            entity="Interview",
            entity_id=interview.public_id,
            metadata={"application_id": application.public_id, "type": interview_type},
        )
        if status_changed and not shortlist_status and not is_assessment:
            send_application_update(
                application=application,
                status_label=application.get_current_status_display(),
                reason=f"Your {interview.get_interview_type_display()} interview has been scheduled. See the interview details in the accompanying message and your candidate account.",
            )
        email_sent = bool(send_interview_update(interview=interview))
        return Response({**InterviewAdminSerializer(interview).data, "email_sent": email_sent}, status=201)

    @action(detail=True, methods=("get",), url_path="resume-download")
    def resume_download(self, request, public_id=None):
        application = self.get_object()
        document_id = application.resume_version.get("document_id")
        if not document_id:
            return Response({"detail": "No resume is attached to this application."}, status=404)
        document = Document.objects.filter(
            public_id=document_id,
            candidate=application.candidate,
            document_type=Document.Type.RESUME,
            upload_status=Document.UploadStatus.UPLOADED,
        ).first()
        if not document:
            return Response({"detail": "The attached resume is unavailable."}, status=404)
        access = private_document_access(request, document)
        write_audit(
            actor=request.user,
            action="APPLICATION_RESUME_ACCESSED",
            entity="Application",
            entity_id=application.public_id,
            metadata={"document_id": document.public_id},
        )
        return Response(access)

    def validate_offer_available(self, application, revision=None):
        if revision is not None:
            current = Offer.objects.filter(application=application, status__in=[Offer.Status.ISSUED, Offer.Status.VIEWED]).first()
            if not current or not current.letter_terms or current.letter_terms.get("revision", 1) != revision:
                raise serializers.ValidationError({"offer": "This offer changed or is already signed. Reload it before revising."})
            return
        if Offer.objects.filter(application=application).exclude(status=Offer.Status.DRAFT).exists():
            raise serializers.ValidationError({"offer": "An offer already exists for this application."})
    def offer_review_message(self, application):
        if application.current_status == Application.Status.BACKGROUND_VERIFICATION:
            return "Complete background verification before releasing this offer."
        if application.current_status not in (Application.Status.SELECTED, Application.Status.DOCUMENTS_REQUESTED,
                                               Application.Status.DOCUMENTS_SUBMITTED, Application.Status.BGV_COMPLETED,
                                               Application.Status.OFFER_ISSUED):
            return f"Application stage: {application.get_current_status_display()}. Select the candidate and review their uploaded documents before sending."
        statuses = list(Document.objects.filter(application=application).exclude(document_type=Document.Type.RESUME).values_list("upload_status", flat=True))
        if not statuses or application.current_status == Application.Status.DOCUMENTS_REQUESTED:
            return "Upload and review the application documents before sending this offer."
        if Document.UploadStatus.REJECTED in statuses:
            return "Resolve rejected application documents before sending this offer."
        if Document.UploadStatus.PENDING in statuses:
            return "Complete pending uploads and review the application documents before sending this offer."
        if any(status != Document.UploadStatus.REVIEWED for status in statuses):
            return "Review all uploaded application documents before sending this offer."
        return ""

    @action(detail=True, methods=("post",), url_path="preview-offer")
    def preview_offer(self, request, public_id=None):
        application = self.get_object()
        self.validate_offer_available(application, request.data.get("revise_version"))
        serializer = OfferTermsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        letter, _ = build_offer(serializer.validated_data)
        letter.update(email=application.candidate.email, phone=application.candidate.phone)
        review_message = self.offer_review_message(application)
        if review_message:
            letter["review_message"] = review_message
        return Response(letter)

    @action(detail=True, methods=("post",), url_path="save-offer")
    @transaction.atomic
    def save_offer(self, request, public_id=None):
        application = Application.objects.select_for_update().get(pk=self.get_object().pk)
        offer = self.store_offer(application, request, draft=True)
        return Response(OfferAdminSerializer(offer).data)

    @action(detail=True, methods=("post",), url_path="revise-offer")
    def revise_offer(self, request, public_id=None):
        version = serializers.IntegerField(min_value=1).run_validation(request.data.get("revise_version"))
        with transaction.atomic():
            application = Application.objects.select_for_update().get(pk=self.get_object().pk)
            offer = self.store_offer(application, request, revision=version)
        if request.data.get("notify") is True:
            return self.notify_offer(offer)
        return Response(OfferAdminSerializer(offer).data)

    @action(detail=True, methods=("post",), url_path="issue-offer")
    def issue_offer(self, request, public_id=None):
        with transaction.atomic():
            application = Application.objects.select_for_update().get(pk=self.get_object().pk)
            offer = self.store_offer(application, request)
        return self.notify_offer(offer)

    def notify_offer(self, offer):
        try:
            delivered = bool(send_offer_notice(offer=offer))
        except Exception:
            delivered = False
        return Response({**OfferAdminSerializer(offer).data, "email_sent": delivered}, status=201)

    def store_offer(self, application, request, *, draft=False, revision=None):
        self.validate_offer_available(application, revision)
        if not draft:
            review_message = self.offer_review_message(application)
            if review_message:
                raise serializers.ValidationError({"documents": review_message})
        details = str(request.data.get("offer_details", "")).strip()
        letter = {}
        joining_date = None
        issued_at = timezone.now()
        expires_at = issued_at + timedelta(days=15)
        terms = request.data.get("letter_terms")
        if "saved_offer_id" in request.data and not draft and revision is None:
            saved = Offer.objects.select_for_update().filter(
                application=application, public_id=request.data["saved_offer_id"], status=Offer.Status.DRAFT,
            ).first()
            if not saved or saved.letter_terms != terms:
                raise serializers.ValidationError({"offer": "This draft changed. Refresh Created Offers and review it before sending."})
            terms = saved.letter_terms
        if terms is not None:
            serializer = OfferTermsSerializer(data=terms)
            serializer.is_valid(raise_exception=True)
            letter, expires_at = build_offer(serializer.validated_data, issued_at)
            letter.update(email=application.candidate.email, phone=application.candidate.phone)
            from applications.offer_document import render_offer_pdf
            render_offer_pdf(letter)
            joining_date = serializer.validated_data["joining_date"]
            details = "Your employment offer is available in your candidate portal. Sign in to review the letter, compensation and annexures."
        if not details:
            raise serializers.ValidationError({"offer_details": "Add the offer details before issuing."})
        if (draft or revision is not None) and not letter:
            raise serializers.ValidationError({"letter_terms": "Provide a complete offer letter."})
        offer = Offer.objects.select_for_update().filter(application=application).first()
        if offer is None:
            offer = Offer(application=application, candidate=application.candidate, created_by=request.user)
        elif revision is not None:
            if offer.status not in (Offer.Status.ISSUED, Offer.Status.VIEWED) or offer.letter_terms.get("revision", 1) != revision:
                raise serializers.ValidationError({"offer": "Reload this offer before revising."})
            OfferRevision.objects.create(offer=offer, revision=revision, letter_terms=offer.letter_terms,
                                         issued_at=offer.issued_at, archived_by=request.user)
            letter["revision"] = revision + 1
        elif offer.status != Offer.Status.DRAFT:
            raise serializers.ValidationError({"offer": "This offer has already been issued."})
        if not letter and offer.letter_terms:
            raise serializers.ValidationError({"letter_terms": "Complete the letter before saving or sending."})
        offer.updated_by = request.user
        offer.joining_date = joining_date
        offer.offer_details = details
        offer.letter_terms = letter
        offer.status = Offer.Status.DRAFT if draft else Offer.Status.ISSUED
        offer.issued_at = None if draft else issued_at
        offer.expires_at = None if draft else expires_at
        offer.save()
        if draft:
            write_audit(actor=request.user, action="OFFER_DRAFT_SAVED", entity="Offer",
                        entity_id=offer.public_id, metadata={"application_id": application.public_id})
            return offer
        if revision:
            write_audit(actor=request.user, action="OFFER_REVISED", entity="Offer", entity_id=offer.public_id,
                        metadata={"revision": revision + 1})
            return offer
        if application.current_status != Application.Status.OFFER_ISSUED and Application.Status.OFFER_ISSUED in Application.TRANSITIONS.get(application.current_status, set()):
            application.transition_to(Application.Status.OFFER_ISSUED, request.user, "Offer issued after document review.")
        write_audit(actor=request.user, action="OFFER_ISSUED", entity="Offer", entity_id=offer.public_id, metadata={"application_id": application.public_id, "expires_at": offer.expires_at.isoformat()})
        return offer

    @action(detail=True, methods=("post",), url_path="attachments", parser_classes=(MultiPartParser, FormParser, JSONParser))
    def add_attachment(self, request, public_id=None):
        application = self.get_object()
        serializer = ApplicationAttachmentSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        attachment = serializer.save(application=application, uploaded_by=request.user)
        access_url = attachment.url or request.build_absolute_uri(attachment.file.url)
        try:
            send_application_attachment_notice(attachment=attachment, access_url=access_url)
        except Exception:
            pass
        write_audit(actor=request.user, action="APPLICATION_ATTACHMENT_ADDED", entity="Application", entity_id=application.public_id, metadata={"attachment_id": str(attachment.id), "type": attachment.attachment_type})
        return Response(ApplicationAttachmentSerializer(attachment, context={"request": request}).data, status=201)

    @action(detail=True, methods=("delete",), url_path=r"attachments/(?P<attachment_id>[^/.]+)")
    def remove_attachment(self, request, public_id=None, attachment_id=None):
        application = self.get_object()
        try:
            attachment = application.attachments.get(id=attachment_id)
        except (ApplicationAttachment.DoesNotExist, ValueError):
            return Response({"detail": "Attachment not found."}, status=404)
        attachment.delete()
        write_audit(actor=request.user, action="APPLICATION_ATTACHMENT_REMOVED", entity="Application", entity_id=application.public_id, metadata={"attachment_id": str(attachment_id)})
        return Response(status=204)

    @action(detail=True, methods=("post",), url_path="share-hr")
    def share_hr(self, request, public_id=None):
        application = self.get_object()
        recipient = str(request.data.get("recipient", "")).strip()
        if not recipient or "@" not in recipient:
            raise serializers.ValidationError({"recipient": "Enter a valid HR email address."})
        message = (
            f"Candidate: {application.candidate.name}\nEmail: {application.candidate.email}\nPhone: {application.candidate.phone}\n"
            f"Role: {application.job.title}\nApplication: {application.public_id}\nStatus: {application.get_current_status_display()}\n\n"
            f"Recruitment note: {str(request.data.get('note', '')).strip()}"
        )
        sent = send_transactional_email(recipient=recipient, subject=f"Candidate review: {application.candidate.name} – {application.job.title}", heading="Candidate shared for HR review", message=message)
        write_audit(actor=request.user, action="CANDIDATE_SHARED_WITH_HR", entity="Application", entity_id=application.public_id, metadata={"recipient": recipient})
        return Response({"sent": bool(sent), "recipient": recipient})


class InterviewAdminViewSet(ProtectedModelViewSet):
    queryset = Interview.objects.select_related("application__candidate", "application__job", "interviewer").prefetch_related("questions", "responses", "integrity_events").all().order_by("-created_at")
    serializer_class = InterviewAdminSerializer
    allowed_roles = INTERVIEW_ROLES
    filterset_fields = ("interview_type", "status", "interviewer", "application__public_id", "application__job__public_id")
    search_fields = ("public_id", "application__candidate__name", "application__job__title")
    ordering_fields = ("scheduled_at", "created_at", "status")

    def compact_list(self):
        return self.action == "list" and self.request.query_params.get("compact") == "1"

    def get_serializer_class(self):
        return InterviewAdminSummarySerializer if self.compact_list() else super().get_serializer_class()

    @action(detail=True, methods=("post",), url_path="mark-no-show")
    def mark_no_show(self, request, public_id=None):
        interview = self.get_object()
        if interview.status != Interview.Status.SCHEDULED:
            raise serializers.ValidationError({"status": "Only scheduled interviews can be marked as missed."})
        interview.status = Interview.Status.NO_SHOW
        interview.save(update_fields=("status", "updated_at"))
        write_audit(actor=request.user, action="INTERVIEW_NO_SHOW", entity="Interview", entity_id=interview.public_id)
        send_interview_update(interview=interview)
        return Response(InterviewAdminSerializer(interview).data)

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.compact_list():
            queryset = queryset.prefetch_related(None).defer("result", "final_result", "notes")
        if self.request.user.role == User.Role.INTERVIEWER:
            queryset = queryset.filter(interviewer=self.request.user)
        elif self.request.user.role == User.Role.HIRING_MANAGER:
            queryset = queryset.filter(application__hiring_manager=self.request.user)
        return queryset

    def perform_create(self, serializer):
        interview = serializer.save(status=Interview.Status.CREATED)
        write_audit(actor=self.request.user, action="INTERVIEW_CREATED", entity="Interview", entity_id=interview.public_id)
        send_interview_update(interview=interview)

    def perform_update(self, serializer):
        interview = serializer.save()
        write_audit(actor=self.request.user, action="INTERVIEW_CONFIGURED", entity="Interview", entity_id=interview.public_id)
        send_interview_update(interview=interview)


class DocumentAdminViewSet(ProtectedModelViewSet):
    queryset = Document.objects.select_related("candidate", "application", "reviewed_by").exclude(document_type=Document.Type.RESUME).order_by("-created_at")
    serializer_class = DocumentAdminSerializer
    allowed_roles = HR_ROLES
    filterset_fields = ("document_type", "upload_status", "candidate__public_id", "application__public_id")
    search_fields = ("public_id", "candidate__name", "file_name")
    ordering_fields = ("created_at", "uploaded_at", "reviewed_at")

    @action(detail=True, methods=("get",), url_path="download")
    def download_document(self, request, public_id=None):
        document = self.get_object()
        if document.upload_status == Document.UploadStatus.PENDING:
            return Response({"detail": "The candidate has not finished uploading this document."}, status=409)
        access = private_document_access(request, document)
        write_audit(actor=request.user, action="APPLICATION_DOCUMENT_ACCESSED", entity="Document", entity_id=document.public_id)
        return Response(access)

    @action(detail=True, methods=("post",), url_path="review")
    def review_document(self, request, public_id=None):
        document = self.get_object()
        decision = request.data.get("decision")
        if decision not in (Document.UploadStatus.REVIEWED, Document.UploadStatus.REJECTED):
            raise serializers.ValidationError({"decision": "Choose REVIEWED or REJECTED."})
        if document.upload_status not in (Document.UploadStatus.UPLOADED, Document.UploadStatus.REJECTED):
            raise serializers.ValidationError({"upload_status": "Only uploaded documents can be reviewed."})
        document.upload_status = decision
        document.reviewed_at = timezone.now()
        document.reviewed_by = request.user
        document.save(update_fields=("upload_status", "reviewed_at", "reviewed_by", "updated_at"))
        write_audit(actor=request.user, action=f"DOCUMENT_{decision}", entity="Document", entity_id=document.public_id, metadata={"application_id": document.application.public_id if document.application else None})
        if document.application and decision == Document.UploadStatus.REVIEWED:
            remaining = Document.objects.filter(application=document.application, upload_status__in=(Document.UploadStatus.UPLOADED, Document.UploadStatus.PENDING, Document.UploadStatus.REJECTED)).exists()
            if not remaining:
                bgv = BackgroundVerification.objects.filter(application=document.application).first()
                if bgv:
                    bgv.status = BackgroundVerification.Status.COMPLETED
                    bgv.completed_at = timezone.now()
                    bgv.reviewer = request.user
                    bgv.save(update_fields=("status", "completed_at", "reviewer", "updated_at"))
                application = document.application
                if application.current_status == Application.Status.DOCUMENTS_SUBMITTED:
                    application.transition_to(Application.Status.BACKGROUND_VERIFICATION, request.user, "All requested documents were reviewed.")
                    application.transition_to(Application.Status.BGV_COMPLETED, request.user, "Document review completed.")
        return Response(DocumentAdminSerializer(document).data)


class BGVAdminViewSet(ProtectedModelViewSet):
    queryset = BackgroundVerification.objects.select_related("candidate", "application", "reviewer").all().order_by("-created_at")
    serializer_class = BackgroundVerificationAdminSerializer
    allowed_roles = HR_ROLES
    filterset_fields = ("status", "candidate__public_id", "application__public_id")
    search_fields = ("public_id", "candidate__name")
    ordering_fields = ("created_at", "requested_at", "completed_at")


class OfferAdminViewSet(ProtectedModelViewSet):
    queryset = Offer.objects.select_related("candidate", "application__job", "signed_scan").defer("signed_scan__pdf").order_by("-created_at")
    serializer_class = OfferAdminSerializer
    allowed_roles = HR_ROLES
    filterset_fields = ("status", "candidate__public_id", "application__public_id")
    search_fields = ("public_id", "candidate__name", "application__job__title")
    ordering_fields = ("created_at", "issued_at", "expires_at", "joining_date")

    @action(detail=True, methods=("post",), url_path="send-notice")
    def send_notice(self, request, public_id=None):
        offer = self.get_object()
        if offer.status not in (Offer.Status.ISSUED, Offer.Status.VIEWED) or (offer.expires_at and offer.expires_at <= timezone.now()):
            raise serializers.ValidationError({"offer": "Only active released offers can be emailed."})
        try:
            sent = bool(send_offer_notice(offer=offer))
        except Exception:
            sent = False
        return Response({"email_sent": sent})


class JoiningAdminViewSet(ProtectedModelViewSet):
    queryset = Joining.objects.select_related("candidate", "application__job", "offer").all().order_by("-created_at")
    serializer_class = JoiningAdminSerializer
    allowed_roles = HR_ROLES
    filterset_fields = ("status", "candidate__public_id", "application__public_id", "department", "location")
    search_fields = ("public_id", "candidate__name", "application__job__title")
    ordering_fields = ("created_at", "joining_date", "status")


class NotificationAdminViewSet(ProtectedModelViewSet):
    queryset = Notification.objects.all().order_by("-created_at")
    serializer_class = NotificationSerializer
    allowed_roles = HR_ROLES


class UserAdminViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = User.objects.all().order_by("username")
    serializer_class = AdminUserSerializer
    permission_classes = [IsSuperAdminRole]
    lookup_field = "id"
    filterset_fields = ("role", "is_active", "is_email_verified")
    search_fields = ("username", "email", "first_name", "last_name")
    ordering_fields = ("date_joined", "last_login", "username", "role")

    @action(detail=True, methods=("post",), url_path="role")
    def change_role(self, request, id=None):
        user = self.get_object()
        serializer = UserRoleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if user.is_superuser or serializer.validated_data["role"] == User.Role.SUPER_ADMIN:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"role": "The single Super Admin account cannot be reassigned or duplicated."})
        previous = user.role
        user.role = serializer.validated_data["role"]
        user.save(update_fields=("role",))
        write_audit(actor=request.user, action="USER_ROLE_CHANGED", entity="User", entity_id=user.id, metadata={"previous_role": previous, "new_role": user.role})
        return Response(self.get_serializer(user).data)

    @action(detail=True, methods=("post",), url_path="status")
    def change_status(self, request, id=None):
        user = self.get_object()
        serializer = UserStatusSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if user.is_superuser and not serializer.validated_data["is_active"]:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"is_active": "The single Super Admin account cannot be deactivated."})
        user.is_active = serializer.validated_data["is_active"]
        user.save(update_fields=("is_active",))
        write_audit(actor=request.user, action="ADMIN_ACTION", entity="User", entity_id=user.id, metadata={"is_active": user.is_active})
        return Response(self.get_serializer(user).data)


class AuditAdminViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = AuditLog.objects.select_related("actor").all()
    serializer_class = AuditLogSerializer
    permission_classes = [IsSuperAdminRole]
    lookup_field = "id"
    filterset_fields = ("actor", "action", "entity")
    search_fields = ("action", "entity", "entity_id", "actor__username", "actor__email")
    ordering_fields = ("timestamp", "action", "entity")


class DashboardView(APIView):
    permission_classes = [IsAdminPanelUser]

    def get(self, request):
        applications = Application.objects.all()
        interviews = Interview.objects.all()
        if request.user.role == User.Role.HIRING_MANAGER:
            applications = applications.filter(hiring_manager=request.user)
            interviews = interviews.filter(application__hiring_manager=request.user)
        elif request.user.role == User.Role.INTERVIEWER:
            applications = applications.none()
            interviews = interviews.filter(interviewer=request.user)

        status_distribution = list(applications.values("current_status").annotate(count=Count("id")).order_by("current_status"))
        data = {
            "counts": {
                "jobs": Job.objects.count() if request.user.role != User.Role.INTERVIEWER else 0,
                "applications": applications.count(),
                "candidates": CandidateProfile.objects.count(),
                "interviews": interviews.count(),
                "pending_bgv": BackgroundVerification.objects.exclude(status__in=("COMPLETED", "FAILED")).count() if request.user.role in HR_ROLES else 0,
                "offers": Offer.objects.count() if request.user.role in HR_ROLES else 0,
            },
            "recent_applications": ApplicationAdminSerializer(with_application_details(applications).order_by("-applied_at")[:5], many=True).data,
            "recent_jobs": JobAdminSerializer(Job.objects.annotate(applications_count=Count("applications")).order_by("-created_at")[:5], many=True).data if request.user.role != User.Role.INTERVIEWER else [],
            "upcoming_interviews": InterviewAdminSerializer(interviews.filter(scheduled_at__gte=timezone.now()).select_related("application__candidate", "application__job", "interviewer").order_by("scheduled_at")[:5], many=True).data,
            "status_distribution": status_distribution,
        }
        return Response(data)
