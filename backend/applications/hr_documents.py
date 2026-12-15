import base64
from html import escape

import pymupdf
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from core.permissions import IsSuperAdminRole
from notifications.email import _candidate_url, send_transactional_email
from .models import Application, HRDocument, Joining, Offer
from .offer_document import TEMPLATE_DIRECTORY, render_offer_pdf


class HRDetailsSerializer(serializers.Serializer):
    reference = serializers.CharField(max_length=80)
    issue_date = serializers.DateField()
    joining_date = serializers.DateField()
    employee_id = serializers.CharField(max_length=40, allow_blank=True)
    location = serializers.CharField(max_length=250)
    reporting_time = serializers.CharField(max_length=40, allow_blank=True)
    meeting_url = serializers.URLField(allow_blank=True)
    manager = serializers.CharField(max_length=160)
    notes = serializers.CharField(max_length=2500, allow_blank=True)


class IDDetailsSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=160)
    phone = serializers.CharField(max_length=30)
    blood_group = serializers.ChoiceField(choices=['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], allow_blank=True)
    emergency_contact = serializers.CharField(max_length=100)
    photo = serializers.CharField(max_length=1500000)

    def validate_photo(self, value):
        if not value.startswith(('data:image/jpeg;base64,', 'data:image/png;base64,')):
            raise serializers.ValidationError('Upload a JPEG or PNG photograph.')
        try:
            raw = base64.b64decode(value.split(',', 1)[1], validate=True)
            image = pymupdf.Pixmap(raw)
            if image.width * image.height > 16000000:
                raise ValueError()
            # Decode and re-encode the photograph, dropping metadata.
            return 'data:image/png;base64,' + base64.b64encode(image.tobytes('png')).decode()
        except Exception:
            raise serializers.ValidationError('The photograph could not be read or is too large.')


class HRDocumentSerializer(serializers.ModelSerializer):
    application_id = serializers.CharField(source='application.public_id', read_only=True)
    candidate_name = serializers.CharField(source='application.candidate.name', read_only=True)
    candidate_email = serializers.CharField(source='application.candidate.email', read_only=True)
    job_title = serializers.CharField(source='application.job.title', read_only=True)

    class Meta:
        model = HRDocument
        exclude = ['created_by', 'application']


def scoped_documents(user):
    documents = HRDocument.objects.select_related('application__candidate', 'application__job')
    if user.role != 'SUPER_ADMIN':
        documents = documents.filter(application__candidate__user=user).exclude(status=HRDocument.Status.DRAFT)
    return documents


def notify_document(document):
    candidate = document.application.candidate
    message = 'Sign in to your candidate portal to review and confirm this document.'
    if document.status == HRDocument.Status.REQUESTED:
        message = 'Please provide your photograph and ID-card details through your secure candidate portal.'
    try:
        sent = bool(send_transactional_email(
            hiring=True,
            recipient=candidate.email, recipient_name=candidate.name,
            subject=f'Senzoft {document.get_kind_display()}', heading=document.get_kind_display(),
            message=message, action=('Open document', _candidate_url(f'hr-documents/{document.id}')),
        ))
    except Exception:
        sent = False
    HRDocument.objects.filter(pk=document.pk).update(email_sent=sent)
    document.email_sent = sent


def insert_body(page, html, rect=(54, 112, 548, 745)):
    remaining, _ = page.insert_htmlbox(rect, html, css='body {font: 11pt Arial; line-height: 1.4} h1,h2 {color:#d84b0b} h1 {font-size:20pt} h2 {font-size:13pt}', scale_low=.75)
    if remaining < 0:
        raise serializers.ValidationError('The document text is too long. Shorten the notes.')


def hr_pdf(document):
    application = document.application
    details = document.details
    values = {key: escape(str(value)) for key, value in details.items() if key != 'offer_terms'}
    name = escape(application.candidate.name)
    role = escape(application.job.title)
    with pymupdf.open(TEMPLATE_DIRECTORY / 'template.pdf') as template:
        if document.kind == HRDocument.Kind.APPOINTMENT:
            letter = dict(details['offer_terms'])
            letter.update(reference=details['reference'], offer_date=details['issue_date'], joining_date=details['joining_date'], manager=details['manager'], workplace=details['location'], notes=details['notes'])
            pdf = pymupdf.open(stream=render_offer_pdf(letter, document.signed_name), filetype='pdf')
            # Preserve all employment annexures and compensation from the accepted offer.
            page = pdf[0]
            page.add_redact_annot((54, 218, 550, 249), fill=False)
            page.add_redact_annot((54, 260, 550, 274), fill=False)
            page.add_redact_annot((54, 274, 550, 328), fill=False)
            page.add_redact_annot((54, 705, 565, 759), fill=False)
            page.apply_redactions(images=0, graphics=0)
            insert_body(page, '<h1 style="text-align:center;margin:0">Letter of Appointment</h1>', (54,218,550,250))
            insert_body(page, f'<b>Subject: Appointment as {role}</b>', (54,260,550,274))
            insert_body(page, f'Dear {name},<br>We confirm your appointment with Senzoft Software Solutions Private Limited as {role}, effective {values["joining_date"]}. Your employee ID is {values["employee_id"]}. The employment terms and Annexures A–G below form part of this appointment.', (54,274,550,328))
            insert_body(page, 'Your employment is governed by this appointment letter, its annexures and Company policies as amended from time to time. If this summary conflicts with Annexure B, Annexure B prevails, subject to applicable law. Remuneration is set out in Annexure A; benefits and leave are set out in Annexure C.', (54,705,550,759))
        elif document.kind == HRDocument.Kind.ONBOARDING:
            pdf = pymupdf.open()
            pdf.insert_pdf(template, from_page=9, to_page=9)
            page = pdf[0]
            page.add_redact_annot((50,105,555,777), fill=False)
            page.apply_redactions(images=0, graphics=2)
            for image in page.get_images():
                if any(rect.width < 150 and 100 < rect.y0 < 750 for rect in page.get_image_rects(image[0])):
                    page.delete_image(image[0])
            insert_body(page, f'<h1>Onboarding Confirmation</h1><p>Ref. {values["reference"]}<br>Date: {values["issue_date"]}</p><p>Dear {name},</p><p>We look forward to welcoming you to Senzoft Software Solutions Private Limited as <b>{role}</b>.</p><h2>Reporting details</h2><p><b>Date:</b> {values["joining_date"]}<br><b>Reporting time (IST):</b> {values["reporting_time"]}<br><b>Location:</b> {values["location"]}<br><b>Reporting manager:</b> {values["manager"]}</p><p>{values["meeting_url"]}</p><p>Please bring the joining documents specified in Annexure D of your offer letter.</p><p>{values["notes"]}</p><p>For assistance, contact info@senzoft.com or +91 90472 11722.</p><p>For Senzoft Software Solutions Private Limited<br>Human Resources</p><p>Candidate confirmation: {escape(document.signed_name)}</p>')
        else:
            pdf = pymupdf.open()
            person = details.get('id_details', {})
            for side in ['front', 'back']:
                page = pdf.new_page(width=243, height=153)
                page.show_pdf_page(pymupdf.Rect(8,4,235,43), template, 0, clip=pymupdf.Rect(40,12,550,100))
                if side == 'front':
                    if person.get('photo'):
                        page.insert_image((12,52,67,120), stream=base64.b64decode(person['photo'].split(',',1)[1]))
                    insert_body(page, f'<b>{escape(person.get("name",application.candidate.name))}</b><br>{role}<br><b>ID:</b> {values["employee_id"]}<br>{escape(application.job.department)}', (76,52,232,139))
                else:
                    insert_body(page, f'<b>Emergency contact</b><br>{escape(person.get("emergency_contact",""))}<br><b>Blood group:</b> {escape(person.get("blood_group",""))}<br><b>HR:</b> +91 90472 11722<br><small>Property of Senzoft Software Solutions Private Limited. If found, contact info@senzoft.com.</small>', (12,45,232,145))
        with pdf:
            return pdf.tobytes(garbage=4, deflate=True)


class HRDocumentList(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        documents = scoped_documents(request.user)
        if request.query_params.get('kind'):
            documents = documents.filter(kind=request.query_params['kind'])
        if request.query_params.get('status'):
            documents = documents.filter(status=request.query_params['status'])
        if request.query_params.get('search'):
            search = request.query_params['search']
            documents = documents.filter(Q(application__candidate__name__icontains=search) | Q(application__candidate__email__icontains=search))
        page = serializers.IntegerField(min_value=1).run_validation(request.query_params.get('page', 1))
        count = documents.count()
        return Response({'count': count, 'next': page * 25 < count, 'previous': page > 1,
                         'results': HRDocumentSerializer(documents[(page-1)*25:page*25], many=True).data})

    def post(self, request):
        self.permission_classes = [IsSuperAdminRole]
        self.check_permissions(request)
        application = get_object_or_404(Application.objects.select_related('candidate', 'job'), public_id=request.data.get('application_id'))
        kind = request.data.get('kind')
        if kind not in HRDocument.Kind.values:
            raise serializers.ValidationError('Choose a document type.')
        offer = Offer.objects.filter(application=application, status=Offer.Status.ACCEPTED).first()
        if not offer or not offer.letter_terms:
            raise serializers.ValidationError('An accepted offer with letter terms is required.')
        serializer = HRDetailsSerializer(data=request.data.get('details', {}))
        serializer.is_valid(raise_exception=True)
        details = {**serializer.data, 'offer_terms': offer.letter_terms}
        document = HRDocument.objects.create(application=application, kind=kind, details=details, created_by=request.user)
        return Response(HRDocumentSerializer(document).data, status=201)


class HRDocumentDetail(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, document_id):
        document = get_object_or_404(scoped_documents(request.user), pk=document_id)
        if request.query_params.get('preview') == '1':
            pdf = hr_pdf(document)
            with pymupdf.open(stream=pdf, filetype='pdf') as rendered:
                pages = ['data:image/jpeg;base64,' + base64.b64encode(page.get_pixmap(matrix=pymupdf.Matrix(1.5,1.5)).tobytes('jpeg',jpg_quality=70)).decode() for page in rendered]
            return Response({'pdf':base64.b64encode(pdf).decode(),'pages':pages}, headers={'Cache-Control':'private, no-store'})
        return Response(HRDocumentSerializer(document).data)

    def post(self, request, document_id):
        action = request.data.get('action')
        admin = request.user.role == 'SUPER_ADMIN'
        send_notice = False
        with transaction.atomic():
            document = get_object_or_404(scoped_documents(request.user).select_for_update(), pk=document_id)
            if admin and action == 'save':
                if document.status not in ['DRAFT','SUBMITTED']:
                    raise serializers.ValidationError('Issued documents cannot be edited.')
                serializer = HRDetailsSerializer(data=request.data.get('details', {}))
                serializer.is_valid(raise_exception=True)
                document.details = {**document.details, **serializer.data}
            elif admin and action == 'request-details':
                if document.kind != 'ID_CARD' or document.status != 'DRAFT':
                    raise serializers.ValidationError('Details can only be requested for a draft ID card.')
                document.status = 'REQUESTED'
                send_notice = True
            elif admin and action == 'issue':
                expected = 'SUBMITTED' if document.kind == 'ID_CARD' else 'DRAFT'
                if document.status != expected:
                    raise serializers.ValidationError('This document is not ready to issue.')
                if document.kind in ['ID_CARD','APPOINTMENT'] and not document.details['employee_id'].strip():
                    raise serializers.ValidationError('Enter the employee ID before issuing.')
                hr_pdf(document)
                document.status = 'ISSUED'
                document.issued_at = timezone.now()
                send_notice = True
                if document.kind == 'ONBOARDING':
                    Joining.objects.update_or_create(application=document.application, defaults=dict(
                        candidate=document.application.candidate, offer=document.application.offer,
                        joining_date=document.details['joining_date'], location=document.details['location'],
                        department=document.application.job.department, status=Joining.Status.CONFIRMED))
            elif admin and action == 'resend':
                if document.status not in ['ISSUED','REQUESTED']:
                    raise serializers.ValidationError('This document is not awaiting a response.')
                send_notice = True
            elif admin and action == 'cancel':
                if document.status == 'SIGNED':
                    raise serializers.ValidationError('A signed document cannot be cancelled here.')
                document.status = 'CANCELLED'
            elif not admin and action == 'submit-details':
                if document.kind != 'ID_CARD' or document.status != 'REQUESTED':
                    raise serializers.ValidationError('ID-card details are not currently requested.')
                serializer = IDDetailsSerializer(data=request.data.get('details', {}))
                serializer.is_valid(raise_exception=True)
                document.details = {**document.details, 'id_details':serializer.validated_data}
                document.status = 'SUBMITTED'
            elif not admin and action == 'sign':
                if document.status != 'ISSUED':
                    raise serializers.ValidationError('This document is not awaiting confirmation.')
                name = serializers.CharField(max_length=160).run_validation(request.data.get('signed_name'))
                if request.data.get('consent') is not True:
                    raise serializers.ValidationError('Confirm that you have reviewed and accepted this document.')
                document.signed_name = name
                document.signed_at = timezone.now()
                document.status = 'SIGNED'
            else:
                raise serializers.ValidationError('This action is not available.')
            document.save()
        if send_notice:
            notify_document(document)
        return Response(HRDocumentSerializer(document).data)
