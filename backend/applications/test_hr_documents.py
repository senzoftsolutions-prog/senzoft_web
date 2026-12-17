from base64 import b64decode, b64encode
from decimal import Decimal
from unittest.mock import patch

import pymupdf
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User
from careers.models import CandidateProfile, Job
from .models import Application, HRDocument, Joining, Offer
from .offer_document import render_offer_pdf
from .offer_terms import compensation


class HRDocumentWorkflowTests(TestCase):
    def setUp(self):
        self.admin_user = User.objects.create_superuser(username='hr-owner', email='hr@example.com', password='test')
        self.user = User.objects.create_user(username='employee', email='employee@example.com', password='test')
        self.candidate = CandidateProfile.objects.create(user=self.user, name='Example Employee', email=self.user.email)
        self.job = Job.objects.create(title='Engineer', slug='hr-engineer', department='Engineering', location='Chennai', description='Engineering', created_by=self.admin_user, updated_by=self.admin_user)
        self.application = Application.objects.create(candidate=self.candidate, job=self.job)
        self.letter = dict(name=self.candidate.name, email=self.user.email, phone='9000000000', address='Chennai', role='Engineer', department='Engineering', reference='SZ/TEST', offer_date='2026-12-03', joining_date='2026-12-10', annual_ctc='450000', pf='capped', esi='outside', manager='HR', workplace='Chennai', arrangement='On-site', notes='', compensation=compensation(Decimal('450000'), 'capped', 'outside'))
        self.offer = Offer.objects.create(application=self.application, candidate=self.candidate, status=Offer.Status.ACCEPTED, letter_terms=self.letter, created_by=self.admin_user, updated_by=self.admin_user)
        self.admin = APIClient(); self.admin.force_authenticate(self.admin_user)
        self.employee = APIClient(); self.employee.force_authenticate(self.user)
        self.details = dict(reference='SZ/HR/TEST', issue_date='2026-12-03', joining_date='2026-12-10', employee_id='SZ-001', location='Chennai office', reporting_time='09:00 AM', meeting_url='', manager='HR', notes='Bring your joining documents.')

    def create(self, kind):
        response = self.admin.post('/api/v1/hr-documents/', dict(application_id=self.application.public_id, kind=kind, details=self.details), format='json')
        self.assertEqual(response.status_code, 201, response.data)
        return f"/api/v1/hr-documents/{response.data['id']}/"

    @patch('applications.hr_documents.send_transactional_email', return_value=1)
    def test_appointment_issue_sign_and_access(self, send):
        url = self.create('APPOINTMENT')
        self.assertEqual(self.employee.get(url).status_code, 404)
        preview = self.admin.get(url + '?preview=1')
        self.assertEqual(preview.status_code, 200, preview.data.keys())
        with pymupdf.open(stream=b64decode(preview.data['pdf']), filetype='pdf') as pdf:
            self.assertEqual(len(pdf), 10)
            self.assertIn('Letter of Appointment', pdf[0].get_text())
        issued = self.admin.post(url, {'action':'issue'}, format='json')
        self.assertEqual(issued.status_code, 200, issued.data)
        self.assertTrue(issued.data['email_sent'])
        self.assertEqual(self.admin.post(url, {'action':'issue'}, format='json').status_code, 400)
        self.assertEqual(self.admin.post(url, {'action':'save','details':self.details}, format='json').status_code, 400)
        self.assertEqual(self.employee.post(url, {'action':'sign','signed_name':'Example Employee'}, format='json').status_code, 400)
        signed = self.employee.post(url, {'action':'sign','signed_name':'Example Employee','consent':True}, format='json')
        self.assertEqual(signed.data['status'], 'SIGNED')
        outsider = User.objects.create_user(username='outsider', password='test')
        self.employee.force_authenticate(outsider)
        self.assertEqual(self.employee.get(url).status_code, 404)
        send.assert_called_once()

    @patch('applications.hr_documents.send_transactional_email', return_value=0)
    def test_onboarding_and_email_retry(self, send):
        url = self.create('ONBOARDING')
        issued = self.admin.post(url, {'action':'issue'}, format='json')
        self.assertEqual(issued.status_code, 200, issued.data)
        self.assertFalse(issued.data['email_sent'])
        self.assertEqual(Joining.objects.get(application=self.application).status, 'CONFIRMED')
        send.return_value = 1
        self.assertTrue(self.admin.post(url, {'action':'resend'}, format='json').data['email_sent'])

    @patch('applications.hr_documents.send_transactional_email', return_value=1)
    def test_id_details_generate_and_confirm(self, send):
        url = self.create('ID_CARD')
        self.assertEqual(self.admin.post(url, {'action':'issue'}, format='json').status_code, 400)
        self.assertEqual(self.admin.post(url, {'action':'request-details'}, format='json').data['status'], 'REQUESTED')
        with pymupdf.open() as image_document:
            image_document.new_page(width=20,height=20)
            photo = b64encode(image_document[0].get_pixmap().tobytes('png')).decode()
        details = dict(name='Example Employee',phone='9000000000',blood_group='O+',emergency_contact='Family 9000000001',photo='data:image/png;base64,'+photo)
        self.assertEqual(self.employee.post(url, {'action':'submit-details','details':details},format='json').data['status'],'SUBMITTED')
        self.assertEqual(self.admin.post(url, {'action':'issue'},format='json').data['status'],'ISSUED')
        preview = self.employee.get(url+'?preview=1')
        self.assertEqual(preview.status_code,200,preview.data)
        self.assertEqual(len(preview.data['pages']),2)
        self.assertEqual(self.employee.post(url, {'action':'sign','signed_name':'Example Employee','consent':True},format='json').data['status'],'SIGNED')

    def test_draft_offer_uses_full_template_with_blank_values(self):
        draft = {key:value for key,value in self.letter.items() if key != 'compensation'}
        draft.update(joining_date='',annual_ctc='')
        response = self.admin.post('/api/v1/offer-document/', {'draft':True,'letter':draft},format='json')
        self.assertEqual(response.status_code,200,response.data.keys())
        with pymupdf.open(stream=b64decode(response.data['pdf']),filetype='pdf') as pdf:
            self.assertEqual(len(pdf),10)
            self.assertNotIn('Archa',''.join(page.get_text() for page in pdf))
            self.assertIn('Annexure A',pdf[2].get_text())

    def test_offer_recipient_identity_block(self):
        draft = dict(self.letter, aadhaar_number='123456789012', phone='+919000000000',
                     address='203 Example Road, Pallavaram, Chennai, Tamil Nadu - 600032')
        url = '/api/v1/offer-document/'
        response = self.admin.post(url, {'draft': True, 'letter': draft}, format='json')
        self.assertEqual(response.status_code, 200)
        with pymupdf.open(stream=b64decode(response.data['pdf']), filetype='pdf') as pdf:
            text = ' '.join(pdf[0].get_text().split())
            self.assertIn('Email: employee@example.com | Mobile: +919000000000 Aadhaar: 1234 5678 9012 Subject:', text)
            spans = [span for block in pdf[0].get_text('dict')['blocks'] for line in block.get('lines', [])
                     for span in line['spans'] if 'Email:' in span['text'] or 'Aadhaar:' in span['text']]
            self.assertGreaterEqual(len(spans), 2)
            for span in spans:
                self.assertGreater(span['size'], 9)
                self.assertNotIn('Times', span['font'])
        draft['aadhaar_number'] = '1234'
        self.assertEqual(self.admin.post(url, {'draft': True, 'letter': draft}, format='json').status_code, 400)

    def test_ctc_alone_calculates_without_offer_details(self):
        response = self.admin.post('/api/v1/offer-compensation/', {'annual_ctc':'450000'}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data, compensation(Decimal('450000'), 'uncapped', 'outside'))
        changed = self.admin.post('/api/v1/offer-compensation/', {'annual_ctc':'600000','pf':'exempt','esi':'outside'}, format='json')
        self.assertEqual(changed.data, compensation(Decimal('600000'), 'exempt', 'outside'))
        for value in ['', '-1', 'NaN', '123.456']:
            self.assertEqual(self.admin.post('/api/v1/offer-compensation/', {'annual_ctc':value},format='json').status_code, 400)
        self.assertEqual(self.employee.post('/api/v1/offer-compensation/', {'annual_ctc':'450000'},format='json').status_code,403)
        draft = {**self.letter, 'joining_date':''}
        with patch('applications.offer_document.render_offer_document', return_value={}) as render:
            result = self.admin.post('/api/v1/offer-document/', {'draft':True,'letter':draft},format='json')
            self.assertEqual(result.status_code,200,result.data)
            self.assertEqual(render.call_args.args[0]['compensation'],response.data)

    def test_pdf_updates_every_dynamic_field_and_salary_cell(self):
        import json
        import unicodedata
        from .offer_document import TEMPLATE_DIRECTORY, document_values

        changed = {**self.letter, 'name':'Updated Candidate', 'email':'updated@example.com',
                   'phone':'9876543210', 'address':'42 New Street, Coimbatore 641001',
                   'role':'Lead Engineer', 'department':'Platform', 'reference':'SZ/HR/UPDATED',
                   'offer_date':'2026-12-05', 'joining_date':'2027-01-07',
                   'workplace':'Coimbatore, Tamil Nadu', 'manager':'New Manager',
                   'arrangement':'Remote; Monday to Friday, 10:00 am to 7:00 pm',
                   'annual_ctc':'1800000', 'aadhaar_last4':'1234', 'notes':'Contact the reporting manager before joining.',
                   'compensation':compensation(Decimal('1800000'),'capped','outside')}
        values = document_values(changed, 'Updated Candidate')
        normalize = lambda text: ' '.join(unicodedata.normalize('NFKC', text).split())
        with pymupdf.open(stream=render_offer_pdf(changed, 'Updated Candidate'), filetype='pdf') as pdf:
            self.assertEqual(len(pdf),10)
            self.assertNotIn(self.letter['name'], ''.join(page.get_text() for page in pdf))
            for field in json.loads((TEMPLATE_DIRECTORY / 'fields.json').read_text()):
                expected = normalize(str(values.get(field['key'],'')))
                if expected:
                    self.assertIn(expected, normalize(pdf[field['page']].get_text()), field['key'])
            self.assertNotIn('initial place of work is Chennai', pdf[3].get_text())
            self.assertNotIn('Report to the Chennai office', pdf[1].get_text())
