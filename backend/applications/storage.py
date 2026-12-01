import base64
import hashlib
import hmac
import json
import logging
import os
import re
from pathlib import Path
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request, urlopen

from django.conf import settings
from django.core import signing
from django.urls import reverse
from django.utils.http import content_disposition_header
from rest_framework.exceptions import APIException, ValidationError


logger = logging.getLogger(__name__)


STORAGE_ENVIRONMENT_VARIABLES = (
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_REGION",
    "AWS_ENDPOINT_URL_S3",
)


class StorageConfigurationError(RuntimeError):
    pass


class PrivateDocumentStorageUnavailable(APIException):
    status_code = 503
    default_detail = "Document storage is temporarily unavailable. Please contact the recruitment team if the issue continues."


def missing_storage_configuration():
    return [name for name in STORAGE_ENVIRONMENT_VARIABLES if not os.environ.get(name, "").strip()]


def bucket_name():
    return settings.CANDIDATE_DOCUMENTS_BUCKET


def is_local_key(key):
    return str(key).startswith("local:")


def local_storage_path(key):
    relative = str(key).removeprefix("local:").lstrip("/\\")
    root = Path(settings.PRIVATE_UPLOAD_ROOT).resolve()
    path = (root / relative).resolve()
    if root != path and root not in path.parents:
        raise ValueError("Invalid private storage key.")
    return path


def save_local_file(key, uploaded_file):
    path = local_storage_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as destination:
        for chunk in uploaded_file.chunks():
            destination.write(chunk)
    return path.stat().st_size


def local_file_size(key):
    return local_storage_path(key).stat().st_size


def delete_local_file(key):
    path = local_storage_path(key)
    if path.exists():
        path.unlink()


class NeonStorageClient:
    """Minimal SigV4 client that avoids boto3's large serverless bundle."""

    service = "s3"

    def __init__(self):
        missing = missing_storage_configuration()
        if missing:
            raise StorageConfigurationError(
                "Missing object-storage environment variables: " + ", ".join(missing)
            )
        self.access_key = os.environ["AWS_ACCESS_KEY_ID"]
        self.secret_key = os.environ["AWS_SECRET_ACCESS_KEY"]
        self.region = os.environ["AWS_REGION"]
        self.endpoint = os.environ["AWS_ENDPOINT_URL_S3"].rstrip("/")
        self.host = urlsplit(self.endpoint).netloc

    def _scope(self, date_stamp):
        return f"{date_stamp}/{self.region}/{self.service}/aws4_request"

    def _signing_key(self, date_stamp):
        date_key = hmac.new(("AWS4" + self.secret_key).encode(), date_stamp.encode(), hashlib.sha256).digest()
        region_key = hmac.new(date_key, self.region.encode(), hashlib.sha256).digest()
        service_key = hmac.new(region_key, self.service.encode(), hashlib.sha256).digest()
        return hmac.new(service_key, b"aws4_request", hashlib.sha256).digest()

    def _object_path(self, bucket, key):
        return f"/{quote(bucket, safe='')}/{quote(key, safe='/~')}"

    def generate_presigned_post(self, Bucket, Key, Fields=None, Conditions=None, ExpiresIn=300):
        now = datetime.now(timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")
        credential = f"{self.access_key}/{self._scope(date_stamp)}"
        fields = {
            "key": Key,
            "x-amz-algorithm": "AWS4-HMAC-SHA256",
            "x-amz-credential": credential,
            "x-amz-date": amz_date,
            **(Fields or {}),
        }
        conditions = [
            {"bucket": Bucket}, {"key": Key},
            {"x-amz-algorithm": "AWS4-HMAC-SHA256"},
            {"x-amz-credential": credential}, {"x-amz-date": amz_date},
            *(Conditions or []),
        ]
        policy = base64.b64encode(json.dumps({
            "expiration": (now + timedelta(seconds=ExpiresIn)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "conditions": conditions,
        }, separators=(",", ":")).encode()).decode()
        fields["policy"] = policy
        fields["x-amz-signature"] = hmac.new(
            self._signing_key(date_stamp), policy.encode(), hashlib.sha256
        ).hexdigest()
        return {"url": f"{self.endpoint}/{quote(Bucket, safe='')}", "fields": fields}

    def generate_presigned_url(self, operation, Params, ExpiresIn=300):
        if operation != "get_object":
            raise ValueError("Only get_object presigning is supported")
        now = datetime.now(timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")
        canonical_uri = self._object_path(Params["Bucket"], Params["Key"])
        query = {
            "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
            "X-Amz-Credential": f"{self.access_key}/{self._scope(date_stamp)}",
            "X-Amz-Date": amz_date,
            "X-Amz-Expires": str(ExpiresIn),
            "X-Amz-SignedHeaders": "host",
        }
        if Params.get("ResponseContentType"):
            query["response-content-type"] = Params["ResponseContentType"]
        if Params.get("ResponseContentDisposition"):
            query["response-content-disposition"] = Params["ResponseContentDisposition"]
        canonical_query = urlencode(sorted(query.items()), quote_via=quote, safe="-_.~")
        canonical_request = "\n".join([
            "GET", canonical_uri, canonical_query, f"host:{self.host}\n", "host", "UNSIGNED-PAYLOAD",
        ])
        string_to_sign = "\n".join([
            "AWS4-HMAC-SHA256", amz_date, self._scope(date_stamp),
            hashlib.sha256(canonical_request.encode()).hexdigest(),
        ])
        query["X-Amz-Signature"] = hmac.new(
            self._signing_key(date_stamp), string_to_sign.encode(), hashlib.sha256
        ).hexdigest()
        return f"{self.endpoint}{canonical_uri}?{urlencode(sorted(query.items()), quote_via=quote, safe='-_.~')}"

    def _request(self, method, bucket, key):
        now = datetime.now(timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")
        payload_hash = hashlib.sha256(b"").hexdigest()
        canonical_uri = self._object_path(bucket, key)
        canonical_headers = f"host:{self.host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
        signed_headers = "host;x-amz-content-sha256;x-amz-date"
        canonical_request = "\n".join([
            method, canonical_uri, "", canonical_headers, signed_headers, payload_hash,
        ])
        string_to_sign = "\n".join([
            "AWS4-HMAC-SHA256", amz_date, self._scope(date_stamp),
            hashlib.sha256(canonical_request.encode()).hexdigest(),
        ])
        signature = hmac.new(
            self._signing_key(date_stamp), string_to_sign.encode(), hashlib.sha256
        ).hexdigest()
        authorization = (
            f"AWS4-HMAC-SHA256 Credential={self.access_key}/{self._scope(date_stamp)}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        )
        request = Request(f"{self.endpoint}{canonical_uri}", method=method, headers={
            "Host": self.host, "X-Amz-Date": amz_date,
            "X-Amz-Content-Sha256": payload_hash, "Authorization": authorization,
        })
        try:
            return urlopen(request, timeout=15)
        except HTTPError as error:
            if error.code == 404:
                raise FileNotFoundError("Object storage could not find the requested file.") from error
            detail = error.read().decode(errors="replace")
            raise RuntimeError(f"Neon storage returned HTTP {error.code}: {detail[:300]}") from error

    def head_object(self, Bucket, Key):
        with self._request("HEAD", Bucket, Key) as response:
            return {"ContentLength": int(response.headers.get("Content-Length", "0"))}

    def delete_object(self, Bucket, Key):
        with self._request("DELETE", Bucket, Key):
            return {}


def storage_client():
    return NeonStorageClient()


PREVIEW_TYPES = {"application/pdf", "image/jpeg", "image/png"}


def private_document_filename(document):
    original = document.file_name.replace("\\", "/").rsplit("/", 1)[-1]
    extension = Path(original).suffix.lower()
    if not re.fullmatch(r"\.[a-z0-9]{1,8}", extension):
        extension = ""
    name = re.sub(r"[^\w .()-]", " ", document.candidate.name)
    name = " ".join(name.split()).strip(" .")[:140] or "Candidate"
    document_type = document.get_document_type_display()
    return f"{name} - {document_type}{extension}"


def private_document_access(request, document):
    if document.upload_status == document.UploadStatus.PENDING:
        raise ValidationError({"detail": "This document has not finished uploading."})
    preview = request.query_params.get("preview") == "1"
    if preview and document.mime_type not in PREVIEW_TYPES:
        raise ValidationError({"detail": "Preview is available for PDF, JPEG and PNG files. Download this file to open it."})
    filename = private_document_filename(document)
    missing_message = "The stored file is unavailable. Please ask the candidate to upload it again."
    if request.user.role == "CANDIDATE":
        missing_message = "The stored file is unavailable. Please upload it again."
    if is_local_key(document.storage_key):
        if not local_storage_path(document.storage_key).is_file():
            raise ValidationError({"detail": missing_message})
        token = signing.dumps(
            {"document_id": document.public_id, "preview": preview},
            salt="private-resume-download",
        )
        url = request.build_absolute_uri(reverse("private-resume-download", kwargs={"token": token}))
    else:
        try:
            client = storage_client()
            client.head_object(Bucket=bucket_name(), Key=document.storage_key)
            url = client.generate_presigned_url(
                "get_object",
                Params={
                    "Bucket": bucket_name(),
                    "Key": document.storage_key,
                    **({"ResponseContentType": document.mime_type} if preview else {}),
                    "ResponseContentDisposition": content_disposition_header(not preview, filename),
                },
                ExpiresIn=300,
            )
        except FileNotFoundError as exc:
            raise ValidationError({"detail": missing_message}) from exc
        except (StorageConfigurationError, RuntimeError, OSError) as exc:
            logger.warning("Could not prepare private document %s for access", document.public_id)
            raise PrivateDocumentStorageUnavailable() from exc
    return {"download_url": url, "expires_in": 300, "file_name": filename}
