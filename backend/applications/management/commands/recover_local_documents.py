from collections import Counter
from urllib.error import HTTPError

from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from applications.models import Document
from applications.storage import (
    BlobHTTPError,
    StorageConfigurationError,
    check_blob_recovery_access,
    local_storage_path,
    restore_local_document_to_blob,
)


class Command(BaseCommand):
    help = "Recover verified local private files into Vercel Blob without changing document IDs."

    def add_arguments(self, parser):
        parser.add_argument("--apply", action="store_true", help="Copy files and update verified references.")
        parser.add_argument("--document-id", help="Check or recover one document by its public ID.")

    def handle(self, *args, **options):
        apply = options["apply"]
        if apply:
            try:
                check_blob_recovery_access()
            except StorageConfigurationError as exc:
                raise CommandError(str(exc)) from None
            except BlobHTTPError as exc:
                hint = " Use a current read-write token from the private store." if exc.status in (401, 403) else ""
                raise CommandError(f"Vercel Blob authorization failed (HTTP {exc.status}).{hint}") from None
            except (OSError, RuntimeError, ValueError, KeyError) as exc:
                raise CommandError(f"Could not check Vercel Blob access ({type(exc).__name__}).") from None

        documents = Document.objects.filter(storage_key__startswith="local:").exclude(
            upload_status=Document.UploadStatus.PENDING,
        )
        if options["document_id"]:
            documents = documents.filter(public_id=options["document_id"])

        counts = Counter()
        for document in documents.iterator():
            try:
                path = local_storage_path(document.storage_key)
                if not path.is_file() or not 0 < document.file_size <= 10 * 1024 * 1024 or path.stat().st_size != document.file_size:
                    counts["unavailable"] += 1
                    continue
                counts["recoverable"] += 1
                if not apply:
                    continue

                original = path.read_bytes()
                if len(original) != document.file_size:
                    counts["unavailable"] += 1
                    continue
                blob_key = restore_local_document_to_blob(document.storage_key, document.mime_type, original)
                changed = Document.objects.filter(pk=document.pk, storage_key=document.storage_key).update(
                    storage_key=blob_key, updated_at=timezone.now(),
                )
                counts["restored" if changed else "changed_concurrently"] += 1
            except (BlobHTTPError, HTTPError) as exc:
                counts["failed"] += 1
                status = exc.status if isinstance(exc, BlobHTTPError) else exc.code
                self.stderr.write(f"File recovery failed: Vercel Blob HTTP {status}")
            except (OSError, RuntimeError, ValueError, KeyError) as exc:
                counts["failed"] += 1
                self.stderr.write(f"File recovery failed: {type(exc).__name__}")

        self.stdout.write(f"{'Recovery' if apply else 'Dry run'}: {dict(counts)}")
        if counts["failed"]:
            raise CommandError("One or more files could not be processed.")
