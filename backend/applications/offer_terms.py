from base64 import b64encode
from datetime import datetime, time, timedelta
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
from .models import Offer


class OfferPolicyView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        role = request.user.role
        if role != User.Role.SUPER_ADMIN and not (
            role == User.Role.CANDIDATE
            and Offer.objects.filter(
                candidate__user=request.user, public_id=request.query_params.get('offer'),
            ).exclude(letter_terms={}).exists()
        ):
            raise NotFound()
        directory = Path(__file__).parent / 'offer-policy' / 'v1'
        pages = ['data:image/webp;base64,' + b64encode((directory / f'page-{index}.webp').read_bytes()).decode('ascii')
                 for index in range(4, 10)]
        return Response({'pages': pages}, headers={'Cache-Control': 'private, no-store'})


class OfferTermsSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=160)
    aadhaar_last4 = serializers.RegexField(r'^[0-9]{4}$', required=False, allow_blank=True)
    address = serializers.CharField(max_length=500, allow_blank=True)
    role = serializers.CharField(max_length=160)
    department = serializers.CharField(max_length=120)
    reference = serializers.RegexField(r'^[A-Za-z0-9][A-Za-z0-9./_-]{0,79}$')
    offer_date = serializers.DateField()
    joining_date = serializers.DateField()
    annual_ctc = serializers.DecimalField(max_digits=11, decimal_places=2, min_value=Decimal('12'))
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
    # Fixed special allowance is included in wages. The only cash exclusion in
    # this structure is HRA, and HRA plus employer PF stays under the 50% limit.
    def employer_costs(gross):
        wages = gross - rounded(rounded(gross / 2) / 2)
        if pf_mode == 'capped':
            pf = rupee(min(Decimal(25000), wages) * Decimal('.12'))
        elif pf_mode == 'uncapped':
            pf = rupee(wages * Decimal('.12'))
        else:
            pf = Decimal(0)
        gratuity = rounded(wages * 15 / 26 / 12)
        employer_esi = (
            (wages * Decimal('.0325')).to_integral_value(rounding=ROUND_CEILING)
            if esi != 'outside' else Decimal(0)
        )
        return pf, gratuity, employer_esi, wages

    target = annual / 12
    low, high = 0, int(target * 100)
    while low < high:
        mid = (low + high + 1) // 2
        gross = Decimal(mid) / 100
        pf, gratuity, employer_esi, _ = employer_costs(gross)
        if gross + pf + gratuity + employer_esi <= target:
            low = mid
        else:
            high = mid - 1

    monthly_gross = Decimal(low) / 100
    pf, gratuity, employer_esi, wages = employer_costs(monthly_gross)
    if esi != 'outside' and wages > 21000:
        raise serializers.ValidationError({'esi': 'Estimated ESI wages exceed the ₹21,000 new-enrolment ceiling. Confirm coverage before continuing.'})
    annual_gross = annual - 12 * (pf + gratuity + employer_esi)
    basic = rounded(annual_gross / 2)
    hra = rounded(basic / 2)
    esi_employee = ((wages * Decimal('.0075')).to_integral_value(rounding=ROUND_CEILING)
                    if esi == 'covered' else Decimal(0))
    pt = chennai_profession_tax(annual_gross / 2)
    tax = annual_income_tax(annual_gross)
    values = [
        ('Basic salary', basic), ('House rent allowance', hra),
        ('Special allowance', annual_gross - basic - hra), ('Gross pay', annual_gross),
        ('Employer provident fund', pf * 12), ('Employer ESI', employer_esi * 12),
        ('Gratuity provision', gratuity * 12), ('Annual CTC', annual),
        ('Employee provident fund', pf * 12), ('Employee ESI', esi_employee * 12),
        ('Chennai profession tax', pt * 2), ('Net pay before TDS', annual_gross - pf * 12 - esi_employee * 12 - pt * 2),
        ('Estimated income tax (TDS)', tax),
        ('Estimated take-home', annual_gross - pf * 12 - esi_employee * 12 - pt * 2 - tax),
    ]
    return {
        'profession_tax_half_year': str(pt),
        'wage_basis': str(rounded(wages)),
        'rows': [{'label': label, 'annual': str(rounded(value)), 'monthly': str(rounded(value / 12))}
                 for label, value in values],
    }


def build_offer(data, issued_at=None):
    issued_at = issued_at or timezone.now()
    chennai = ZoneInfo('Asia/Kolkata')
    expiry = min(issued_at + timedelta(days=15), datetime.combine(data['joining_date'], time.max, tzinfo=chennai))
    if expiry <= issued_at:
        raise serializers.ValidationError({'joining_date': 'Choose a joining date of today or later.'})
    if data['offer_date'] > issued_at.astimezone(chennai).date():
        raise serializers.ValidationError({'offer_date': 'An offer cannot be dated in the future.'})
    return {
        **OfferTermsSerializer(data).data,
        'policy_version': 'v1',
        'accept_by': expiry.astimezone(chennai).date().isoformat(),
        'compensation': compensation(data['annual_ctc'], data['pf'], data['esi']),
    }, expiry
