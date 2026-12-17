from base64 import b64encode
from datetime import datetime, time
from decimal import Decimal, ROUND_HALF_UP, ROUND_CEILING
from pathlib import Path
from zoneinfo import ZoneInfo

from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import NotFound
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User
from core.permissions import IsSuperAdminRole
from .models import Offer


class OfferPolicyView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = request.user.role
        if role != User.Role.SUPER_ADMIN and not (
            role == User.Role.CANDIDATE
            and Offer.objects.filter(
                candidate__user=request.user, public_id=request.query_params.get('offer'),
            ).exclude(status__in=[Offer.Status.DRAFT, Offer.Status.PENDING_APPROVAL]).exclude(letter_terms={}).exists()
        ):
            raise NotFound()
        directory = Path(__file__).parent / 'offer-policy' / 'v1'
        pages = ['data:image/webp;base64,' + b64encode((directory / f'page-{index}.webp').read_bytes()).decode('ascii')
                 for index in range(4, 10)]
        return Response({'pages': pages}, headers={'Cache-Control': 'private, no-store'})


class CompensationSerializer(serializers.Serializer):
    annual_ctc = serializers.DecimalField(max_digits=11, decimal_places=2, min_value=Decimal('12'))
    pf = serializers.ChoiceField(choices=('capped', 'uncapped', 'exempt'), default='uncapped')
    esi = serializers.ChoiceField(choices=('outside', 'covered', 'employee-exempt'), default='outside')


class OfferCompensationView(APIView):
    permission_classes = [IsSuperAdminRole]

    def post(self, request):
        serializer = CompensationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        return Response(compensation(data['annual_ctc'], data['pf'], data['esi']),
                        headers={'Cache-Control': 'private, no-store'})


class OfferTermsSerializer(CompensationSerializer):
    salutation = serializers.ChoiceField(choices=["Mr.", "Ms.", "Mrs.", "Mx.", "Dr."], required=False, allow_blank=True)
    consultancy = serializers.CharField(max_length=120, required=False, allow_blank=True)
    name = serializers.CharField(max_length=160)
    email = serializers.EmailField(required=False, allow_blank=True)
    phone = serializers.CharField(max_length=30, required=False, allow_blank=True)
    aadhaar_number = serializers.RegexField(r'^[0-9]{12}$', required=False, allow_blank=True)
    aadhaar_last4 = serializers.RegexField(r'^[0-9]{4}$', required=False, allow_blank=True)
    address = serializers.CharField(max_length=500, allow_blank=True)
    role = serializers.CharField(max_length=160)
    department = serializers.CharField(max_length=120)
    reference = serializers.RegexField(r'^[A-Za-z0-9][A-Za-z0-9./_-]{0,79}$')
    offer_date = serializers.DateField()
    joining_date = serializers.DateField()
    pf = serializers.ChoiceField(choices=('capped', 'uncapped', 'exempt'))
    esi = serializers.ChoiceField(choices=('outside', 'covered', 'employee-exempt'))
    manager = serializers.CharField(max_length=160)
    workplace = serializers.CharField(max_length=160)
    arrangement = serializers.CharField(max_length=200)
    notes = serializers.CharField(max_length=2500, allow_blank=True)

    def validate(self, attrs):
        if attrs['joining_date'] < attrs['offer_date']:
            raise serializers.ValidationError({'joining_date': 'Joining must be on or after the offer date.'})
        if not '2026-09-17' <= attrs['joining_date'].isoformat() <= '2027-03-31':
            raise serializers.ValidationError({'joining_date': 'The verified payroll schedule covers 17 September 2026 through 31 March 2027.'})
        return attrs


class OfferDocumentView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from .offer_document import render_offer_document
        signing = {}
        offer_id = request.data.get('offer_id')
        if offer_id:
            offers = Offer.objects.filter(public_id=offer_id).exclude(letter_terms={})
            if request.user.role != User.Role.SUPER_ADMIN:
                offers = offers.filter(candidate__user=request.user).exclude(status__in=[Offer.Status.DRAFT, Offer.Status.PENDING_APPROVAL])
            offer = offers.first()
            if not offer:
                raise NotFound()
            letter = offer.letter_terms
            letter = {**letter, 'email': letter.get('email', offer.candidate.email), 'phone': letter.get('phone', offer.candidate.phone)}
            signed_name = offer.signed_name
            if offer.accepted_at and offer.status == Offer.Status.ACCEPTED:
                signing = {"signed_date": offer.accepted_at.astimezone(ZoneInfo("Asia/Kolkata")).date(),
                           "signed_place": offer.signed_place}
        else:
            if request.user.role != User.Role.SUPER_ADMIN:
                raise NotFound()
            is_draft = request.data.get('draft') is True
            serializer_class = OfferDraftSerializer if is_draft else OfferTermsSerializer
            serializer = serializer_class(data=request.data.get('letter', {}))
            serializer.is_valid(raise_exception=True)
            if is_draft:
                letter = {field: '' for field in OfferTermsSerializer().fields}
                letter.update(template_version='v3', pf='uncapped', esi='outside')
                letter.update(serializer.data)
                if serializer.validated_data.get('annual_ctc') is not None:
                    letter['compensation'] = compensation(serializer.validated_data['annual_ctc'], letter['pf'], letter['esi'])
            else:
                letter, _ = build_offer(serializer.validated_data)
            signed_name = ''
        return Response(render_offer_document(letter, signed_name, **signing), headers={'Cache-Control': 'private, no-store'})


class OfferDraftSerializer(OfferTermsSerializer):
    def get_fields(self):
        fields = super().get_fields()
        for field in fields.values():
            field.required = False
            if isinstance(field, serializers.CharField):
                field.allow_blank = True
        return fields

    def to_internal_value(self, data):
        return super().to_internal_value({key: value for key, value in data.items() if value != ''})

    def validate(self, attrs):
        return attrs


def rounded(value):
    return value.quantize(Decimal('.01'), rounding=ROUND_HALF_UP)


def rupee(value):
    return value.quantize(Decimal('1'), rounding=ROUND_HALF_UP)


def chennai_profession_tax(half_year_gross):
    for ceiling, amount in [(21000, 0), (30000, 180), (45000, 425), (60000, 930), (75000, 1025)]:
        if half_year_gross <= ceiling:
            return Decimal(amount)
    return Decimal(1250)


def annual_income_tax(gross):
    taxable = max(0, rupee((gross - 75000) / 10) * 10)

    def slab_tax(income):
        return sum(
            max(0, min(income, upper) - lower) * Decimal(rate) / 100
            for lower, upper, rate in [
                (400000, 800000, 5), (800000, 1200000, 10), (1200000, 1600000, 15),
                (1600000, 2000000, 20), (2000000, 2400000, 25), (2400000, income, 30),
            ]
        )

    if taxable <= 1200000:
        return Decimal(0)
    tax = min(slab_tax(taxable), taxable - 1200000)
    for threshold, rate, previous_rate in [(20000000, 25, 15), (10000000, 15, 10), (5000000, 10, 0)]:
        if taxable > threshold:
            tax = min(tax * (1 + Decimal(rate) / 100),
                      slab_tax(threshold) * (1 + Decimal(previous_rate) / 100) + taxable - threshold)
            break
    return rupee(tax * Decimal('1.04') / 10) * 10


def compensation(annual, pf_mode, esi):
    def annual_pf(basis):
        if pf_mode == 'exempt':
            return Decimal(0)
        if pf_mode == 'capped':
            basis = min(Decimal(25000) * 12, basis)
        return rounded(basis * Decimal('.12'))

    employer_pf = annual_pf(annual / 2)
    fixed_budget = annual - employer_pf
    basic = rounded(fixed_budget / 2)
    hra = rounded(basic / 2)
    employee_pf = annual_pf(basic)
    gratuity = rounded(basic * Decimal('.0481'))

    # Reserve gratuity within CTC while preserving the basic pay and PF bases.
    annual_gross = fixed_budget - gratuity
    wages = (annual_gross - hra) / 12
    if esi != 'outside' and wages > 21000:
        raise serializers.ValidationError({'esi': 'Estimated ESI wages exceed the ₹21,000 new-enrolment ceiling. Confirm coverage before continuing.'})
    employer_esi = ((wages * Decimal('.0325')).to_integral_value(rounding=ROUND_CEILING)
                    if esi != 'outside' else Decimal(0))
    employee_esi = ((wages * Decimal('.0075')).to_integral_value(rounding=ROUND_CEILING)
                    if esi == 'covered' else Decimal(0))
    pt = chennai_profession_tax(annual_gross / 2)
    tax = annual_income_tax(annual_gross)
    net_before_tds = annual_gross - employee_pf - employee_esi * 12 - pt * 2
    values = [
        ('Basic salary', basic), ('House rent allowance', hra),
        ('Special allowance', annual_gross - basic - hra), ('Gross pay', annual_gross),
        ('Employer provident fund', employer_pf), ('Employer ESI', employer_esi * 12),
        ('Gratuity provision', gratuity), ('Annual CTC', annual),
        ('Employee provident fund', employee_pf), ('Employee ESI', employee_esi * 12),
        ('Chennai profession tax', pt * 2), ('Net pay before TDS', net_before_tds),
        ('Estimated income tax (TDS)', tax), ('Estimated take-home', net_before_tds - tax),
    ]
    return {
        'structure': 'ctc_less_employer_pf_and_gratuity',
        'profession_tax_half_year': str(pt),
        'wage_basis': str(rounded(wages)),
        'rows': [{'label': label, 'annual': str(rounded(value)), 'monthly': str(rounded(value / 12))}
                 for label, value in values],
    }


def build_offer(data, issued_at=None):
    issued_at = issued_at or timezone.now()
    chennai = ZoneInfo('Asia/Kolkata')
    expiry = datetime.combine(data['joining_date'], time.max, tzinfo=chennai)
    if expiry <= issued_at:
        raise serializers.ValidationError({'joining_date': 'Choose a joining date of today or later.'})
    if data['offer_date'] > issued_at.astimezone(chennai).date():
        raise serializers.ValidationError({'offer_date': 'An offer cannot be dated in the future.'})
    return {
        **OfferTermsSerializer(data).data,
        'policy_version': 'v1',
        'template_version': 'v3',
        'accept_by': expiry.astimezone(chennai).date().isoformat(),
        'compensation': compensation(data['annual_ctc'], data['pf'], data['esi']),
    }, expiry
