from django.contrib import admin
from django.conf import settings
from django.conf.urls.static import static
from django.http import JsonResponse
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from applications.storage import missing_storage_configuration, vercel_blob_configured
from applications.offer_terms import OfferPolicyView, OfferDocumentView, OfferCompensationView
from notifications.email import transactional_email_health

from blog.views import AdminBlogViewSet
from careers.views import AdminCandidateSupportRequestViewSet, AdminContactEnquiryViewSet, AdminJobViewSet
from consent.views import AdminConsentOverviewView, AdminConsentPolicyViewSet, AdminCookieCategoryViewSet, AdminCookieDefinitionViewSet
from .admin_api import ApplicationAdminViewSet, AuditAdminViewSet, BGVAdminViewSet, CandidateAdminViewSet, DashboardView, DocumentAdminViewSet, InterviewAdminViewSet, JoiningAdminViewSet, NotificationAdminViewSet, OfferAdminViewSet, UserAdminViewSet


router = DefaultRouter()
router.register("contact-enquiries", AdminContactEnquiryViewSet, basename="admin-contact-enquiries")
router.register("candidate-support", AdminCandidateSupportRequestViewSet, basename="admin-candidate-support")
router.register("jobs", AdminJobViewSet, basename="admin-jobs")
router.register("candidates", CandidateAdminViewSet, basename="admin-candidates")
router.register("applications", ApplicationAdminViewSet, basename="admin-applications")
router.register("interviews", InterviewAdminViewSet, basename="admin-interviews")
router.register("documents", DocumentAdminViewSet, basename="admin-documents")
router.register("bgv", BGVAdminViewSet, basename="admin-bgv")
router.register("offers", OfferAdminViewSet, basename="admin-offers")
router.register("joining", JoiningAdminViewSet, basename="admin-joining")
router.register("blogs", AdminBlogViewSet, basename="admin-blogs")
router.register("users", UserAdminViewSet, basename="admin-users")
router.register("notifications", NotificationAdminViewSet, basename="admin-notifications")
router.register("audit", AuditAdminViewSet, basename="admin-audit")
router.register("cookie-categories", AdminCookieCategoryViewSet, basename="admin-cookie-categories")
router.register("cookie-definitions", AdminCookieDefinitionViewSet, basename="admin-cookie-definitions")
router.register("consent-policies", AdminConsentPolicyViewSet, basename="admin-consent-policies")


def health(request):
    blob_configured = vercel_blob_configured()
    missing_storage = [] if blob_configured else missing_storage_configuration()
    local_private_fallback = bool(missing_storage and settings.DEBUG)
    return JsonResponse({
        "success": True,
        "data": {
            "status": "ok" if not missing_storage or local_private_fallback else "degraded",
            "transactional_email": transactional_email_health(),
            "object_storage": {
                "configured": not missing_storage,
                "missing_environment_variables": missing_storage,
                "mode": "vercel_blob" if blob_configured else "local_private" if local_private_fallback else "neon_s3",
            },
        },
    })


# The Django maintenance console is reserved for superusers. Recruitment staff
# use the custom admin application, where email-code verification is enforced.
admin.site.has_permission = lambda request: request.user.is_active and request.user.is_superuser


urlpatterns = [
    path("health/", health),
    path("django-admin/", admin.site.urls),
    path("api/v1/auth/", include("accounts.urls")),
    path("api/v1/", include("careers.urls")),
    path("api/v1/", include("applications.urls")),
    path("api/v1/", include("blog.urls")),
    path("api/v1/", include("notifications.urls")),
    path("api/v1/", include("consent.urls")),
    path("api/v1/admin/consent-overview/", AdminConsentOverviewView.as_view()),
    path("api/v1/admin/dashboard/", DashboardView.as_view(), name="admin-dashboard"),
    path("api/v1/offer-policy/v1/", OfferPolicyView.as_view(), name="offer-policy-v1"),
    path("api/v1/offer-document/", OfferDocumentView.as_view(), name="offer-document"),
    path("api/v1/offer-compensation/", OfferCompensationView.as_view(), name="offer-compensation"),
    path("api/v1/admin/", include(router.urls)),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
