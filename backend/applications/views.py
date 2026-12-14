import logging
from base64 import b64encode

import pymupdf

from django.db import IntegrityError, transaction
from django.conf import settings
from django.core import signing
from django.http import FileResponse
from django.utils import timezone
from uuid import uuid4
from rest_framework import generics, serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.renderers import JSONRenderer
from rest_framework.views import APIView

from core.permissions import IsCandidate, IsSuperAdminRole
from .models import Application, BackgroundVerification, Document, Interview, Joining, Offer, SignedOfferScan
from .serializers import ApplicationSerializer, BackgroundVerificationSerializer, DocumentSerializer, InterviewSerializer, JoiningSerializer, OfferSerializer, with_application_details
from .storage import StorageConfigurationError, bucket_name, delete_document_file, document_size, is_local_key, local_storage_path, missing_storage_configuration, private_document_access, private_document_filename, PrivateDocumentStorageUnavailable, PREVIEW_TYPES, request_blob_upload, save_local_file, storage_client, vercel_blob_configured
from notifications.email import send_application_submitted, send_application_update
from audit.services import write_audit


logger = logging.getLogger(__name__)


class ApplicationCreateView(generics.CreateAPIView):
    serializer_class = ApplicationSerializer
    permission_classes = [IsCandidate]

    def perform_create(self, serializer):
        try:
            application = serializer.save()
            write_audit(actor=self.request.user, action="APPLICATION_CREATED", entity="Application", entity_id=application.public_id)
            send_application_submitted(application=application)
        except IntegrityError as exc:
            raise serializers.ValidationError({"job_id": "You have already applied for this job."}) from exc


class ApplicationDetailView(generics.RetrieveAPIView):
    serializer_class = ApplicationSerializer
    lookup_field = "public_id"
    lookup_url_kwarg = "application_id"
    permission_classes = [IsCandidate]

    def get_queryset(self):
        queryset = with_application_details(Application.objects.all(), candidate_visible=True)
        return queryset.filter(candidate__user=self.request.user)


class CandidateApplicationListView(generics.ListAPIView):
    serializer_class = ApplicationSerializer
    permission_classes = [IsCandidate]
    def get_queryset(self):
        return with_application_details(
            Application.objects.filter(candidate__user=self.request.user).order_by("-applied_at"),
            candidate_visible=True,
        )


class CandidateResumeUploadRequestView(APIView):
    permission_classes = [IsCandidate]
    allowed_types = {
        "application/pdf": ".pdf",
        "application/msword": ".doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    }

    def post(self, request):
        file_name = str(request.data.get("file_name", "")).strip()
        mime_type = str(request.data.get("mime_type", "")).strip().lower()
        try:
            file_size = int(request.data.get("file_size", 0))
        except (TypeError, ValueError):
            file_size = 0
        suffix = self.allowed_types.get(mime_type)
        if not suffix or not file_name.lower().endswith(suffix):
            raise serializers.ValidationError({"file": "Upload a PDF, DOC, or DOCX résumé."})
        if file_size < 1 or file_size > 10 * 1024 * 1024:
            raise serializers.ValidationError({"file": "Résumés must be 10 MB or smaller."})
        profile = request.user.candidate_profile
        key = f"candidates/{profile.public_id}/resumes/{uuid4().hex}{suffix}"
        document = Document.objects.create(candidate=profile, document_type=Document.Type.RESUME, file_name=file_name[:255], file_size=file_size, mime_type=mime_type, storage_key=key)
        if not vercel_blob_configured() and missing_storage_configuration() and settings.DEBUG:
            document.storage_key = f"local:{key}"
            document.save(update_fields=("storage_key", "updated_at"))
            return Response({"document_id": document.public_id, "upload_mode": "api", "upload_url": "", "upload_fields": {}, "expires_in": 600})
        try:
            if vercel_blob_configured():
                return Response(request_blob_upload(document))
            upload = storage_client().generate_presigned_post(
                Bucket=bucket_name(), Key=key,
                Fields={"Content-Type": mime_type},
                Conditions=[{"Content-Type": mime_type}, ["content-length-range", 1, 10 * 1024 * 1024]],
                ExpiresIn=600,
            )
        except StorageConfigurationError as exc:
            document.delete()
            logger.error("Candidate resume storage is not configured: %s", exc)
            raise PrivateDocumentStorageUnavailable() from exc
        except Exception as exc:
            document.delete()
            logger.exception("Could not create the candidate resume upload request")
            raise serializers.ValidationError({"file": "Résumé storage is temporarily unavailable."}) from exc
        return Response({"document_id": document.public_id, "upload_url": upload["url"], "upload_fields": upload["fields"], "expires_in": 600})


class CandidateResumeView(APIView):
    permission_classes = [IsCandidate]

    def _document(self, request, document_id=None):
        profile = request.user.candidate_profile
        target = document_id or profile.resume_metadata.get("document_id")
        if not target:
            raise serializers.ValidationError({"resume": "No résumé is stored."})
        return generics.get_object_or_404(Document, candidate=profile, public_id=target, document_type=Document.Type.RESUME)

    def post(self, request):
        profile = request.user.candidate_profile
        document = self._document(request, request.data.get("document_id"))
        try:
            actual_size = document_size(document.storage_key)
        except Exception as exc:
            raise serializers.ValidationError({"resume": "The uploaded résumé could not be verified."}) from exc
        if actual_size < 1 or actual_size > 10 * 1024 * 1024:
            raise serializers.ValidationError({"resume": "The uploaded résumé has an invalid size."})
        old_id = profile.resume_metadata.get("document_id")
        with transaction.atomic():
            document.file_size = actual_size
            document.upload_status = Document.UploadStatus.UPLOADED
            document.uploaded_at = timezone.now()
            document.save(update_fields=("file_size", "upload_status", "uploaded_at", "updated_at"))
            profile.resume_metadata = {"document_id": document.public_id, "file_name": document.file_name, "file_size": actual_size, "mime_type": document.mime_type, "uploaded_at": document.uploaded_at.isoformat()}
            profile.save(update_fields=("resume_metadata", "updated_at"))
        if old_id and old_id != document.public_id:
            old = Document.objects.filter(candidate=profile, public_id=old_id).first()
            if old and not Application.objects.filter(resume_version__document_id=old.public_id).exists():
                try:
                    delete_document_file(old.storage_key)
                except Exception: pass
                old.delete()
        return Response(profile.resume_metadata)

    def get(self, request):
        document = self._document(request)
        return Response(private_document_access(request, document))

    def delete(self, request):
        profile = request.user.candidate_profile
        document = self._document(request)
        if Application.objects.filter(resume_version__document_id=document.public_id).exists():
            raise serializers.ValidationError({"resume": "This resume is attached to a submitted application and cannot be deleted."})
        try:
            delete_document_file(document.storage_key)
        except Exception: pass
        document.delete()
        profile.resume_metadata = {}
        profile.save(update_fields=("resume_metadata", "updated_at"))
        return Response(status=status.HTTP_204_NO_CONTENT)


class CandidateResumeObjectUploadView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request):
        profile = request.user.candidate_profile
        document = generics.get_object_or_404(
            Document,
            public_id=request.data.get("document_id"),
            candidate=profile,
            document_type=Document.Type.RESUME,
            upload_status=Document.UploadStatus.PENDING,
        )
        if not is_local_key(document.storage_key):
            raise serializers.ValidationError({"file": "This upload must use the provided object-storage form."})
        uploaded = request.FILES.get("file")
        if not uploaded:
            raise serializers.ValidationError({"file": "Choose a resume file."})
        if uploaded.size < 1 or uploaded.size > 10 * 1024 * 1024:
            raise serializers.ValidationError({"file": "Resumes must be 10 MB or smaller."})
        if uploaded.content_type != document.mime_type:
            raise serializers.ValidationError({"file": "The uploaded file type does not match the request."})
        save_local_file(document.storage_key, uploaded)
        return Response({"uploaded": True})


class PrivateResumeDownloadView(APIView):
    permission_classes = []
    authentication_classes = []
    renderer_classes = [JSONRenderer]

    def get(self, request, token):
        try:
            payload = signing.loads(token, salt="private-resume-download", max_age=300)
            document = Document.objects.select_related("candidate").get(
                public_id=payload["document_id"],
                upload_status__in=(Document.UploadStatus.UPLOADED, Document.UploadStatus.REVIEWED, Document.UploadStatus.REJECTED),
            )
            if not is_local_key(document.storage_key):
                raise Document.DoesNotExist
            response = FileResponse(
                local_storage_path(document.storage_key).open("rb"),
                as_attachment=not (payload.get("preview") and document.mime_type in PREVIEW_TYPES),
                filename=private_document_filename(document),
                content_type=document.mime_type,
            )
            response["Cache-Control"] = "private, no-store"
            response["X-Content-Type-Options"] = "nosniff"
            return response
        except (signing.BadSignature, signing.SignatureExpired, Document.DoesNotExist, KeyError, OSError, ValueError):
            return Response({"detail": "This private document download link is invalid or expired."}, status=404)


def _candidate_bgv(request, allow_completed=False):
    statuses = [
        BackgroundVerification.Status.REQUESTED,
        BackgroundVerification.Status.IN_PROGRESS,
        BackgroundVerification.Status.VERIFICATION_REQUIRED,
    ]
    if allow_completed:
        statuses.append(BackgroundVerification.Status.COMPLETED)
    bgv = BackgroundVerification.objects.filter(
        candidate__user=request.user, status__in=statuses,
    ).select_related("application").order_by("-updated_at").first()
    if not bgv:
        raise PermissionDenied("Background verification documents are not enabled for this account.")
    return bgv


class CandidateBgvDocumentUploadRequestView(APIView):
    permission_classes = [IsCandidate]
    allowed_types = {
        "application/pdf": (Document.Type.OTHER, ".pdf"),
        "image/jpeg": (Document.Type.OTHER, ".jpg"),
        "image/png": (Document.Type.OTHER, ".png"),
        "application/msword": (Document.Type.OTHER, ".doc"),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": (Document.Type.OTHER, ".docx"),
    }

    def post(self, request):
        bgv = _candidate_bgv(request)
        file_name = str(request.data.get("file_name", "")).strip()
        mime_type = str(request.data.get("mime_type", "")).strip().lower()
        requested_type = str(request.data.get("document_type", Document.Type.OTHER)).upper()
        document_type = requested_type if requested_type in {
            Document.Type.PAN, Document.Type.AADHAAR, Document.Type.DEGREE_CERTIFICATE,
            Document.Type.TWELFTH_CERTIFICATE, Document.Type.TENTH_CERTIFICATE,
            Document.Type.IDENTITY, Document.Type.EDUCATION, Document.Type.EXPERIENCE,
            Document.Type.ADDRESS_PROOF, Document.Type.OTHER,
        } else Document.Type.OTHER
        try:
            file_size = int(request.data.get("file_size", 0))
        except (TypeError, ValueError):
            file_size = 0
        type_info = self.allowed_types.get(mime_type)
        suffix = type_info[1] if type_info else None
        valid_suffixes = {".jpg", ".jpeg"} if suffix == ".jpg" else {suffix}
        if not suffix or not any(file_name.lower().endswith(item) for item in valid_suffixes):
            raise serializers.ValidationError({"file": "Upload a PDF, JPG, PNG, DOC, or DOCX file."})
        if file_size < 1 or file_size > 10 * 1024 * 1024:
            raise serializers.ValidationError({"file": "Documents must be 10 MB or smaller."})
        key = f"candidates/{bgv.candidate.public_id}/bgv/{bgv.public_id}/{uuid4().hex}{suffix}"
        document = Document.objects.create(
            candidate=bgv.candidate, application=bgv.application, document_type=document_type,
            file_name=file_name[:255], file_size=file_size, mime_type=mime_type, storage_key=key,
        )
        if not vercel_blob_configured() and missing_storage_configuration() and settings.DEBUG:
            document.storage_key = f"local:{key}"
            document.save(update_fields=("storage_key", "updated_at"))
            return Response({"document_id": document.public_id, "upload_mode": "api", "upload_url": "", "upload_fields": {}, "expires_in": 600})
        try:
            if vercel_blob_configured():
                return Response(request_blob_upload(document))
            upload = storage_client().generate_presigned_post(
                Bucket=bucket_name(), Key=key, Fields={"Content-Type": mime_type},
                Conditions=[{"Content-Type": mime_type}, ["content-length-range", 1, 10 * 1024 * 1024]],
                ExpiresIn=600,
            )
        except StorageConfigurationError as exc:
            document.delete()
            logger.error("Candidate BGV storage is not configured: %s", exc)
            raise PrivateDocumentStorageUnavailable() from exc
        except Exception as exc:
            document.delete()
            logger.exception("Could not create the candidate BGV document upload request")
            raise serializers.ValidationError({"file": "Document storage is temporarily unavailable."}) from exc
        return Response({
            "document_id": document.public_id, "upload_url": upload["url"],
            "upload_fields": upload["fields"], "expires_in": 600,
        })


class CandidateBgvDocumentObjectUploadView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request):
        bgv = _candidate_bgv(request)
        document = generics.get_object_or_404(Document, candidate=bgv.candidate, application=bgv.application, public_id=request.data.get("document_id"), upload_status=Document.UploadStatus.PENDING)
        uploaded = request.FILES.get("file")
        if not is_local_key(document.storage_key):
            raise serializers.ValidationError({"file": "This upload must use the provided object-storage form."})
        if not uploaded or uploaded.size < 1 or uploaded.size > 10 * 1024 * 1024:
            raise serializers.ValidationError({"file": "Choose a document up to 10 MB."})
        if uploaded.content_type != document.mime_type:
            raise serializers.ValidationError({"file": "The uploaded file type does not match the request."})
        save_local_file(document.storage_key, uploaded)
        return Response({"uploaded": True})


class CandidateBgvDocumentCompleteView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request):
        bgv = _candidate_bgv(request)
        document = generics.get_object_or_404(
            Document, candidate=bgv.candidate, application=bgv.application,
            public_id=request.data.get("document_id"), upload_status=Document.UploadStatus.PENDING,
        )
        try:
            actual_size = document_size(document.storage_key)
        except Exception as exc:
            raise serializers.ValidationError({"file": "The uploaded document could not be verified."}) from exc
        if actual_size < 1 or actual_size > 10 * 1024 * 1024:
            raise serializers.ValidationError({"file": "The uploaded document has an invalid size."})
        document.file_size = actual_size
        document.upload_status = Document.UploadStatus.UPLOADED
        document.uploaded_at = timezone.now()
        document.save(update_fields=("file_size", "upload_status", "uploaded_at", "updated_at"))
        if not Document.objects.filter(application=bgv.application, upload_status=Document.UploadStatus.PENDING).exists():
            application = bgv.application
            if application.current_status == Application.Status.DOCUMENTS_REQUESTED:
                actor = application.candidate.user
                application.transition_to(Application.Status.DOCUMENTS_SUBMITTED, actor, "Candidate uploaded all requested documents.")
        return Response(DocumentSerializer(document).data)


class CandidateBgvDocumentView(APIView):
    permission_classes = [IsCandidate]

    def _document(self, request, document_id):
        bgv = _candidate_bgv(request, allow_completed=True)
        document = generics.get_object_or_404(
            Document, candidate=bgv.candidate, application=bgv.application,
            public_id=document_id,
        )
        return bgv, document

    def get(self, request, document_id):
        _, document = self._document(request, document_id)
        if document.upload_status == Document.UploadStatus.PENDING:
            return Response({"detail": "This upload is still pending."}, status=409)
        return Response(private_document_access(request, document))

    def delete(self, request, document_id):
        bgv, document = self._document(request, document_id)
        if bgv.status == BackgroundVerification.Status.COMPLETED:
            raise PermissionDenied("Completed verification documents cannot be removed.")
        try:
            delete_document_file(document.storage_key)
        except Exception:
            pass
        document.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class CandidateInterviewListView(generics.ListAPIView):
    serializer_class = InterviewSerializer
    permission_classes = [IsCandidate]
    def get_queryset(self):
        return Interview.objects.filter(application__candidate__user=self.request.user).select_related("application__job").order_by("-scheduled_at")


class CandidateInterviewDetailView(generics.RetrieveAPIView):
    serializer_class = InterviewSerializer
    permission_classes = [IsCandidate]
    lookup_field = "public_id"
    lookup_url_kwarg = "interview_id"

    def get_queryset(self):
        return Interview.objects.filter(application__candidate__user=self.request.user).select_related("application__job")


class CandidateDocumentListView(generics.ListAPIView):
    serializer_class = DocumentSerializer
    permission_classes = [IsCandidate]
    def get_queryset(self):
        bgv = BackgroundVerification.objects.filter(
            candidate__user=self.request.user,
        ).exclude(status=BackgroundVerification.Status.NOT_STARTED).order_by("-updated_at").first()
        if not bgv:
            return Document.objects.none()
        return Document.objects.filter(
            candidate__user=self.request.user, application=bgv.application,
        ).exclude(document_type=Document.Type.RESUME).order_by("-created_at")


class CandidateBackgroundVerificationListView(generics.ListAPIView):
    serializer_class = BackgroundVerificationSerializer
    permission_classes = [IsCandidate]

    def get_queryset(self):
        return BackgroundVerification.objects.filter(candidate__user=self.request.user).select_related("application__job").order_by("-created_at")


class CandidateOfferListView(generics.ListAPIView):
    serializer_class = OfferSerializer
    permission_classes = [IsCandidate]

    def get_queryset(self):
        return Offer.objects.filter(candidate__user=self.request.user).exclude(status__in=[Offer.Status.DRAFT, Offer.Status.PENDING_APPROVAL]).select_related("application__job", "signed_scan").defer("signed_scan__pdf").order_by("-created_at")


class CandidateOfferDetailView(generics.RetrieveAPIView):
    serializer_class = OfferSerializer
    permission_classes = [IsCandidate]
    lookup_field = "public_id"
    lookup_url_kwarg = "offer_id"

    def get_queryset(self):
        return Offer.objects.filter(candidate__user=self.request.user).exclude(status__in=[Offer.Status.DRAFT, Offer.Status.PENDING_APPROVAL]).select_related("application__job", "signed_scan").defer("signed_scan__pdf")


class AdminSignedOfferView(APIView):
    permission_classes = [IsSuperAdminRole]

    def post(self, request, offer_id):
        scan = generics.get_object_or_404(SignedOfferScan, offer__public_id=offer_id)
        write_audit(actor=request.user, action="SIGNED_OFFER_DOWNLOADED", entity="Offer", entity_id=offer_id)
        return Response({"pdf": b64encode(scan.pdf).decode("ascii")}, headers={"Cache-Control": "private, no-store"})


def read_signed_offer(upload):
    if not upload or not 0 < upload.size <= 3 * 1024 * 1024:
        raise serializers.ValidationError({"file": "Choose a signed PDF up to 3 MB."})
    data = upload.read()
    try:
        if not data.startswith(b"%PDF-"):
            raise ValueError
        with pymupdf.open(stream=data, filetype="pdf") as pdf:
            if pdf.needs_pass or not len(pdf):
                raise ValueError
    except (ValueError, RuntimeError, pymupdf.FileDataError) as exc:
        raise serializers.ValidationError({"file": "Choose a readable PDF without password protection."}) from exc
    return data


class CandidateOfferDecisionView(APIView):
    permission_classes = [IsCandidate]
    decision = None

    @transaction.atomic
    def post(self, request, offer_id):
        # Match the application-first lock order used for HR revisions.
        application = generics.get_object_or_404(
            Application.objects.select_for_update(of=("self",)), candidate__user=request.user, offer__public_id=offer_id,
        )
        offer = generics.get_object_or_404(
            Offer.objects.select_for_update(of=("self",)).filter(application=application, candidate__user=request.user).exclude(
                status__in=[Offer.Status.DRAFT, Offer.Status.PENDING_APPROVAL]),
            public_id=offer_id,
        )
        version = offer.letter_terms.get("revision", 1)
        if str(request.data.get("revision", 1)) != str(version):
            return Response({"detail": "The offer was revised. Reload and review the latest version."}, status=409)
        if self.decision == "accept" and "file" in request.data:
            if offer.status not in (Offer.Status.ISSUED, Offer.Status.VIEWED, Offer.Status.ACCEPTED):
                return Response({"detail": "Signed uploads are locked for this offer."}, status=409)
            if hasattr(offer, "signed_scan"):
                return Response({"detail": "A signed copy was already received."}, status=409)
            if offer.status != Offer.Status.ACCEPTED and offer.expires_at and offer.expires_at <= timezone.now():
                return Response({"detail": "The offer response period has expired."}, status=409)
            data = read_signed_offer(request.FILES.get("file"))
            SignedOfferScan.objects.create(offer=offer, revision=version, pdf=data)
            write_audit(actor=request.user, action="SIGNED_OFFER_UPLOADED", entity="Offer",
                        entity_id=offer.public_id, metadata={"revision": version})
            if offer.status == Offer.Status.ACCEPTED:
                return Response(OfferSerializer(offer).data)
        if offer.status not in {Offer.Status.ISSUED, Offer.Status.VIEWED}:
            return Response({"detail": "This offer can no longer be changed."}, status=status.HTTP_409_CONFLICT)
        now = timezone.now()
        if offer.expires_at and offer.expires_at <= now:
            offer.status = Offer.Status.EXPIRED
            offer.save(update_fields=("status", "updated_at"))
            return Response({"detail": "The offer response period has expired."}, status=status.HTTP_409_CONFLICT)
        if self.decision == "accept":
            signed_name = str(request.data.get("signed_name", "")).strip()
            if not signed_name:
                raise serializers.ValidationError({"signed_name": "Enter your full name to sign the offer."})
            if len(signed_name) > 160:
                raise serializers.ValidationError({"signed_name": "The name must be 160 characters or fewer."})
            place = request.data.get("signed_place")
            if not isinstance(place, str) or not place.strip() or len(place.strip()) > 60:
                raise serializers.ValidationError({"signed_place": "Enter the place of signing (up to 60 characters)."})
            offer.signed_place = " ".join(place.split())
            offer.signed_name = signed_name
            offer.status, offer.accepted_at = Offer.Status.ACCEPTED, now
            application_status = Application.Status.OFFER_ACCEPTED
            action = "OFFER_ACCEPTED"
        else:
            offer.status, offer.declined_at = Offer.Status.DECLINED, now
            application_status = Application.Status.OFFER_DECLINED
            action = "OFFER_DECLINED"
        offer.updated_by = request.user
        offer.save()
        if application_status in Application.TRANSITIONS.get(offer.application.current_status, set()):
            reason = f"Candidate signed and accepted the offer as {offer.signed_name}" if self.decision == "accept" else "Candidate chose to decline the offer"
            offer.application.transition_to(application_status, request.user, reason)
            send_application_update(
                application=offer.application,
                status_label=offer.application.get_current_status_display(),
                reason=f"You chose to {self.decision} the offer.",
            )
        metadata = {"candidate_id": offer.candidate.public_id}
        if self.decision == "accept":
            metadata["signed_name"] = offer.signed_name
        write_audit(actor=request.user, action=action, entity="Offer", entity_id=offer.public_id, metadata=metadata)
        return Response(OfferSerializer(offer).data)


class CandidateOfferAcceptView(CandidateOfferDecisionView):
    decision = "accept"


class CandidateOfferDeclineView(CandidateOfferDecisionView):
    decision = "decline"


class CandidateJoiningListView(generics.ListAPIView):
    serializer_class = JoiningSerializer
    permission_classes = [IsCandidate]

    def get_queryset(self):
        return Joining.objects.filter(candidate__user=self.request.user).select_related("application__job").order_by("-joining_date")
