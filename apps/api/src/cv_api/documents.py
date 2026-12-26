"""Internal authenticated storage boundary for document workflows."""

from __future__ import annotations

import hmac
import re
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from typing import Literal
from uuid import UUID

from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.document_storage import (
    FileProbe,
    FileStorage,
    LocalFileStorage,
    ServerFileStorage,
    StorageError,
)
from cv_foundation.settings import ClosedModel, DocumentStoragePolicy, Settings
from pydantic import Field, ValidationError

from cv_api.authentication import Authentication, AuthenticationError
from cv_api.errors import classify, session_lost


class DocumentStorageUnavailable(RuntimeError):
    """An enabled storage dependency could not be configured."""


class DocumentError(RuntimeError):
    """Storage operation failed with a safe code."""


class DocumentReceipt(ClosedModel):
    id: UUID
    document_id: UUID | None
    revision: int
    state: str
    byte_count: int
    content_digest: str
    integrity_verified_at: datetime | None
    security_state: str
    parser_state: str
    removed_at: datetime | None
    invalidated_at: datetime | None


class PdfRecord(DocumentReceipt):
    file_name: str
    page_count: int = Field(gt=0)
    version_number: int = Field(gt=0)


class PdfPage(ClosedModel):
    items: list[PdfRecord]
    next_after: int | None


class _OwnedDocument(DocumentReceipt):
    object_key: UUID


class _Cleanup(ClosedModel):
    object_key: UUID
    receipt: UUID
    kind: Literal["intent", "erasure"]


_DB_ERRORS = {
    "ACCESS_DENIED": "STORAGE_DENIED",
    "CANDIDATE_ACCESS_DENIED": "STORAGE_DENIED",
    "CANDIDATE_LIFECYCLE_CONFLICT": "STORAGE_DENIED",
    "CANDIDATE_NOT_FOUND": "STORAGE_NOT_FOUND",
    "CANDIDATE_REVISION_CONFLICT": "STORAGE_CONFLICT",
    "CONSTRAINT_REJECTED": "STORAGE_INPUT_INVALID",
    "STORAGE_NOT_FOUND": "STORAGE_NOT_FOUND",
    "STORAGE_CONFLICT": "STORAGE_CONFLICT",
    "STORAGE_UNAVAILABLE": "STORAGE_UNAVAILABLE",
    "STORAGE_ROOT_MISMATCH": "STORAGE_ROOT_MISMATCH",
    "PDF_DUPLICATE_REVIEW": "PDF_DUPLICATE_REVIEW",
    "FACT_EXTRACTION_REQUIRED": "FACT_EXTRACTION_REQUIRED",
    "FACT_INPUT_INVALID": "FACT_INPUT_INVALID",
    "FACT_NOT_FOUND": "FACT_NOT_FOUND",
    "FACT_REVISION_CONFLICT": "FACT_REVISION_CONFLICT",
    "FACT_NOTE_REQUIRED": "FACT_NOTE_REQUIRED",
    "IDEMPOTENCY_CONFLICT": "IDEMPOTENCY_CONFLICT",
    "ROLE_COMMAND_RECONCILIATION_REQUIRED": "ROLE_COMMAND_RECONCILIATION_REQUIRED",
}
# Codes outside _DB_ERRORS, by HTTP class. A conflict or serialization failure keeps
# the existing "reload the document state" outcome; an unknown outcome is retryable.
_STATUS_ERRORS = {
    403: "STORAGE_DENIED",
    404: "STORAGE_NOT_FOUND",
    409: "STORAGE_UNAVAILABLE",
    422: "STORAGE_INPUT_INVALID",
    503: "DATABASE_UNAVAILABLE",
}
_INTEGRITY_ERRORS = {"STORAGE_MISSING", "STORAGE_INTEGRITY_FAILED"}


class Documents:
    def __init__(
        self,
        authentication: Authentication,
        files: FileStorage,
        policy: DocumentStoragePolicy,
        max_bytes: int,
        realm: Literal["local", "server"],
    ) -> None:
        self.authentication = authentication
        self.files = files
        self.policy = policy
        self.max_bytes = max_bytes
        self.realm = realm
        self._root_registered = False
        self._extraction_signing_key: bytes | None = None

    @staticmethod
    def _require_schema(tx: Transaction) -> None:
        if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
            raise DocumentError("DATABASE_MIGRATIONS_REQUIRED")

    @contextmanager
    def _staff(self, proof: str) -> Iterator[Transaction]:
        try:
            if not self._root_registered:
                # Commit the root before a later transaction can affect document bytes.
                with self.authentication.staff(proof) as registration:
                    self._require_schema(registration)
                    registration.execute(
                        "SELECT cv.storage_bind_root_v1(%s,%s::cv.digest)",
                        (self.realm, self.files.root_binding()),
                    )
                self._root_registered = True
            with self.authentication.staff(proof) as tx:
                self._require_schema(tx)
                tx.execute(
                    "SELECT cv.storage_use_root_v1(%s,%s::cv.digest)",
                    (self.realm, self.files.root_binding()),
                )
                yield tx
        except PersistenceError as error:
            if session_lost(error):
                raise DocumentError("AUTH_DENIED") from None
            if str(error) in _DB_ERRORS:
                raise DocumentError(_DB_ERRORS[str(error)]) from None
            status, _ = classify(error)
            raise DocumentError(_STATUS_ERRORS.get(status, "INTERNAL_ERROR")) from None
        except AuthenticationError as error:
            if str(error) == "PASSWORD_CHANGE_REQUIRED":
                raise
            if session_lost(error):
                raise DocumentError("AUTH_DENIED") from None
            status, _ = classify(error)
            raise DocumentError(
                "DATABASE_UNAVAILABLE" if status == 503 else "STORAGE_DENIED"
            ) from None
        except StorageError as error:
            raise DocumentError(str(error)) from None

    @staticmethod
    def _one(tx: Transaction, statement: str, *params: object) -> object:
        row = tx.execute(statement, params).fetchone()
        if row is None or row[0] is None:
            raise DocumentError("STORAGE_UNAVAILABLE")
        return row[0]

    def _document(self, tx: Transaction, statement: str, *params: object) -> _OwnedDocument:
        result = self._one(tx, statement, self.realm, *params)
        if not isinstance(result, dict):
            raise DocumentError("STORAGE_UNAVAILABLE")
        try:
            return _OwnedDocument.model_validate(
                {field: result[field] for field in _OwnedDocument.model_fields}
            )
        except (KeyError, ValidationError):
            raise DocumentError("STORAGE_UNAVAILABLE") from None

    @staticmethod
    def _receipt(record: _OwnedDocument) -> DocumentReceipt:
        return DocumentReceipt.model_validate(record.model_dump(exclude={"object_key"}))

    def _intent(
        self, tx: Transaction, candidate: UUID, candidate_revision: int, operation: UUID
    ) -> _OwnedDocument:
        return self._document(
            tx, "SELECT cv.storage_intent_v1(%s,%s,%s,%s)", candidate, candidate_revision, operation
        )

    def _verify_replay(self, record: _OwnedDocument) -> None:
        self._require_current_scanner_policy(record)
        try:
            final = self.files.probe_final(
                record.object_key, record.byte_count, record.content_digest
            )
        except StorageError as error:
            if error.code not in _INTEGRITY_ERRORS:
                raise
            raise DocumentError("STORAGE_UNAVAILABLE") from None
        if final != FileProbe.VALID:
            raise DocumentError("STORAGE_UNAVAILABLE")

    def _require_current_scanner_policy(self, record: _OwnedDocument) -> None:
        if self.policy.scanner_required and record.security_state != "quarantined":
            raise DocumentError("STORAGE_SECURITY_CHECK_REQUIRED")

    def reserve(
        self,
        proof: str,
        candidate: UUID,
        candidate_revision: int,
        operation: UUID,
        size: int,
        digest: str,
        *,
        pdf_source: tuple[str, bool] | None = None,
    ) -> DocumentReceipt:
        if (
            type(size) is not int
            or not 0 < size <= self.max_bytes
            or type(digest) is not str
            or re.fullmatch("[0-9a-f]{64}", digest) is None
        ):
            raise DocumentError("STORAGE_INPUT_INVALID")
        statement = "SELECT cv.storage_reserve_v1(%s,%s,%s,%s,%s,%s::cv.digest,%s,%s)"
        if pdf_source is not None:
            statement = "SELECT cv.staff_pdf_reserve_v1(%s,%s,%s,%s,%s,%s::cv.digest,%s,%s,%s,%s)"
        with self._staff(proof) as tx:
            record = self._document(
                tx,
                statement,
                candidate,
                candidate_revision,
                operation,
                size,
                digest,
                self.policy.intent_ttl_seconds,
                self.policy.scanner_required,
                *(pdf_source or ()),
            )
            if record.state == "finalized":
                self._verify_replay(record)
        return self._receipt(record)

    def pending_pdf(
        self, proof: str, candidate: UUID, candidate_revision: int, operation: UUID
    ) -> DocumentReceipt:
        with self._staff(proof) as tx:
            record = self._intent(tx, candidate, candidate_revision, operation)
            # Only a Phase 14 reservation may be finalized by the PDF transport.
            self._one(
                tx,
                "SELECT cv.staff_pdf_registered_v1(%s,%s,%s,%s)",
                self.realm,
                candidate,
                candidate_revision,
                operation,
            )
            return self._receipt(record)

    def stage(
        self,
        proof: str,
        candidate: UUID,
        candidate_revision: int,
        operation: UUID,
        chunks: Iterable[bytes],
        *,
        cancelled: Callable[[], bool] | None = None,
    ) -> DocumentReceipt:
        with self._staff(proof) as tx:
            record = self._intent(tx, candidate, candidate_revision, operation)
            if record.state == "finalized":
                self._verify_replay(record)
                self.files.verify_replay(
                    chunks, record.byte_count, record.content_digest, cancelled=cancelled
                )
                return self._receipt(record)
            if record.state not in {"reserved", "written"}:
                raise DocumentError("STORAGE_CONFLICT")
            file = (record.object_key, record.byte_count, record.content_digest)
            if (
                self.files.probe_stage(*file) == FileProbe.MISSING
                and self.files.probe_final(*file) == FileProbe.MISSING
            ):
                # A crashed process may have left a partial file for this locked intent.
                self.files.cleanup_stage(record.object_key)
                self.files.stage(
                    record.object_key,
                    chunks,
                    record.byte_count,
                    record.content_digest,
                    cancelled=cancelled,
                )
            else:
                self.files.verify_replay(
                    chunks, record.byte_count, record.content_digest, cancelled=cancelled
                )
            if record.state == "reserved":
                record = self._document(
                    tx,
                    "SELECT cv.storage_written_v1(%s,%s,%s,%s,%s,%s::cv.digest)",
                    candidate,
                    candidate_revision,
                    operation,
                    record.byte_count,
                    record.content_digest,
                )
        return self._receipt(record)

    def finalize(
        self,
        proof: str,
        candidate: UUID,
        candidate_revision: int,
        operation: UUID,
        *,
        pdf_pages: int | None = None,
    ) -> DocumentReceipt:
        with self._staff(proof) as tx:
            if pdf_pages is not None:
                tx.execute(
                    "SELECT cv.staff_pdf_admit_v1(%s,%s,%s,%s,%s)",
                    (self.realm, candidate, candidate_revision, operation, pdf_pages),
                )
            record = self._intent(tx, candidate, candidate_revision, operation)
            if record.state == "finalized":
                self._verify_replay(record)
            elif record.state == "written":
                if self.policy.scanner_required and record.document_id is None:
                    raise DocumentError("STORAGE_SECURITY_CHECK_REQUIRED")
                self.files.publish(record.object_key, record.byte_count, record.content_digest)
                record = self._document(
                    tx,
                    "SELECT cv.storage_finalize_v1(%s,%s,%s,%s,%s,%s::cv.digest,%s)",
                    candidate,
                    candidate_revision,
                    operation,
                    record.byte_count,
                    record.content_digest,
                    self.policy.scanner_required,
                )
            else:
                raise DocumentError("STORAGE_CONFLICT")
        return self._receipt(record)

    def _pdf_page(
        self,
        tx: Transaction,
        candidate: UUID,
        candidate_revision: int,
        after: int | None = None,
        target: UUID | None = None,
    ) -> PdfPage:
        raw = self._one(
            tx,
            "SELECT cv.staff_pdf_list_v1(%s,%s,%s,%s,%s)",
            self.realm,
            candidate,
            candidate_revision,
            after,
            target,
        )
        try:
            page = PdfPage.model_validate(raw)
        except ValidationError:
            raise DocumentError("STORAGE_UNAVAILABLE") from None
        if target is not None and not page.items:
            raise DocumentError("STORAGE_NOT_FOUND")
        if self.policy.scanner_required:
            return PdfPage(
                items=[
                    item.model_copy(update={"security_state": "quarantined"}) for item in page.items
                ],
                next_after=page.next_after,
            )
        return page

    def pdf_page(
        self, proof: str, candidate: UUID, candidate_revision: int, after: int | None = None
    ) -> PdfPage:
        with self._staff(proof) as tx:
            return self._pdf_page(tx, candidate, candidate_revision, after)

    def pdf_record(
        self, proof: str, candidate: UUID, candidate_revision: int, document: UUID
    ) -> PdfRecord:
        with self._staff(proof) as tx:
            return self._pdf_page(tx, candidate, candidate_revision, target=document).items[0]

    def read(
        self,
        proof: str,
        candidate: UUID,
        candidate_revision: int,
        document: UUID,
        *,
        admitted_pdf: bool = False,
        max_read_bytes: int | None = None,
    ) -> bytes:
        with self._staff(proof) as tx:
            if admitted_pdf:
                self._pdf_page(tx, candidate, candidate_revision, target=document)
            record = self._document(
                tx,
                "SELECT cv.storage_document_v1(%s,%s,%s,%s,%s)",
                candidate,
                candidate_revision,
                document,
                "read",
            )
            if self.policy.scanner_required:
                raise DocumentError("STORAGE_SECURITY_CHECK_REQUIRED")
            if record.byte_count > (self.max_bytes if max_read_bytes is None else max_read_bytes):
                raise DocumentError("PDF_UPLOAD_LIMIT" if admitted_pdf else "STORAGE_UNAVAILABLE")
            try:
                data = self.files.read_verified(
                    record.object_key, record.byte_count, record.content_digest
                )
            except StorageError as error:
                if str(error) not in _INTEGRITY_ERRORS:
                    raise
                self._invalidate(tx, candidate, candidate_revision, document, record.revision)
                data = None
        if data is None:
            raise DocumentError("STORAGE_UNAVAILABLE")
        return data

    def with_verified_pdf(
        self,
        proof: str,
        candidate: UUID,
        candidate_revision: int,
        document: UUID,
        action: Callable[[Transaction], object],
        *,
        max_bytes: int,
    ) -> object:
        """Verify the current occurrence while its database row is locked."""
        with self._staff(proof) as tx:
            self._pdf_page(tx, candidate, candidate_revision, target=document)
            record = self._document(
                tx,
                "SELECT cv.storage_document_v1(%s,%s,%s,%s,%s)",
                candidate,
                candidate_revision,
                document,
                "read",
            )
            self._require_current_scanner_policy(record)
            if record.byte_count > max_bytes:
                raise DocumentError("STORAGE_UNAVAILABLE")
            try:
                valid = (
                    self.files.probe_final(
                        record.object_key, record.byte_count, record.content_digest
                    )
                    == FileProbe.VALID
                )
            except StorageError as error:
                if str(error) not in _INTEGRITY_ERRORS:
                    raise
                valid = False
            if valid:
                return action(tx)
            self._invalidate(tx, candidate, candidate_revision, document, record.revision)
        raise DocumentError("STORAGE_UNAVAILABLE")

    def finish_verified_pdf(
        self,
        proof: str,
        candidate: UUID,
        candidate_revision: int,
        document: UUID,
        lease: UUID,
        definition: str,
        result_digest: str,
        complete: Callable[[Transaction, str], None],
        *,
        max_bytes: int,
    ) -> None:
        key = self._extraction_signing_key

        def attest(tx: Transaction) -> None:
            nonlocal key
            if key is None:
                material = self.files.extraction_root_proof()
                tx.execute("SELECT cv.staff_pdf_enroll_signer_v1(%s,%s)", (self.realm, material))
                key = sha256(b"cv-pdf-extraction-key-v1" + material).digest()
            message = f"cv-pdf-extraction-result-v1:{lease}:{definition}:{result_digest}"
            complete(tx, hmac.digest(key, message.encode("ascii"), "sha256").hex())

        self.with_verified_pdf(
            proof, candidate, candidate_revision, document, attest, max_bytes=max_bytes
        )
        self._extraction_signing_key = key

    def release_pdf_extraction(self, lease: UUID, secret: bytes, failure: str) -> None:
        with self.authentication.transaction() as tx:
            self._require_schema(tx)
            tx.execute(
                "SELECT cv.staff_pdf_parse_release_v1(%s,%s,%s)",
                (lease, secret, failure),
            )
            tx.validate_constraints()

    def _invalidate(
        self,
        tx: Transaction,
        candidate: UUID,
        candidate_revision: int,
        document: UUID,
        revision: int,
    ) -> None:
        self._document(
            tx,
            "SELECT cv.storage_invalidate_v1(%s,%s,%s,%s,%s)",
            candidate,
            candidate_revision,
            document,
            revision,
        )

    def remove(
        self, proof: str, candidate: UUID, candidate_revision: int, document: UUID, revision: int
    ) -> DocumentReceipt:
        with self._staff(proof) as tx:
            record = self._document(
                tx,
                "SELECT cv.storage_remove_v1(%s,%s,%s,%s,%s)",
                candidate,
                candidate_revision,
                document,
                revision,
            )
        return self._receipt(record)

    def restore(
        self, proof: str, candidate: UUID, candidate_revision: int, document: UUID, revision: int
    ) -> DocumentReceipt:
        with self._staff(proof) as tx:
            record = self._document(
                tx,
                "SELECT cv.storage_document_v1(%s,%s,%s,%s,%s)",
                candidate,
                candidate_revision,
                document,
                "restore",
            )
            if record.revision != revision:
                raise DocumentError("STORAGE_CONFLICT")
            self._require_current_scanner_policy(record)
            try:
                intact = (
                    self.files.probe_final(
                        record.object_key, record.byte_count, record.content_digest
                    )
                    == FileProbe.VALID
                )
            except StorageError as error:
                if str(error) not in _INTEGRITY_ERRORS:
                    raise
                intact = False
            if intact:
                record = self._document(
                    tx,
                    "SELECT cv.storage_restore_v1(%s,%s,%s,%s,%s,%s,%s::cv.digest)",
                    candidate,
                    candidate_revision,
                    document,
                    revision,
                    record.byte_count,
                    record.content_digest,
                )
            else:
                self._invalidate(tx, candidate, candidate_revision, document, revision)
        if not intact:
            raise DocumentError("STORAGE_UNAVAILABLE")
        return self._receipt(record)

    def copy_for_offline(
        self,
        proof: str,
        candidate: UUID,
        candidate_revision: int,
        document: UUID,
        operation: UUID,
        expires: datetime,
    ) -> DocumentReceipt:
        if type(expires) is not datetime or expires.utcoffset() is None:
            raise DocumentError("STORAGE_INPUT_INVALID")
        if self.realm != "server":
            raise DocumentError("STORAGE_DENIED")
        data = self.read(proof, candidate, candidate_revision, document)
        with self._staff(proof) as tx:
            self._document(
                tx,
                "SELECT cv.storage_copy_reserve_v1(%s,%s,%s,%s,%s,%s)",
                candidate,
                candidate_revision,
                document,
                operation,
                expires,
            )
        self.stage(proof, candidate, candidate_revision, operation, (data,))
        return self.finalize(proof, candidate, candidate_revision, operation)

    def reconcile(self, proof: str) -> int:
        with self._staff(proof) as tx:
            rows = self._one(
                tx,
                "SELECT cv.storage_maintenance_v1(%s,%s)",
                self.realm,
                self.policy.cleanup_batch_size,
            )
            if not isinstance(rows, list) or len(rows) > self.policy.cleanup_batch_size:
                raise DocumentError("STORAGE_UNAVAILABLE")
            for raw in rows:
                try:
                    row = _Cleanup.model_validate(raw)
                except ValidationError:
                    raise DocumentError("STORAGE_UNAVAILABLE") from None
                self.files.cleanup_stage(row.object_key)
                self.files.cleanup_object(row.object_key)
                self.files.assert_absent(row.object_key)
                self._one(
                    tx,
                    "SELECT cv.storage_maintenance_finish_v1(%s,%s)",
                    self.realm,
                    row.receipt,
                )
        return len(rows)


def configured_documents(authentication: Authentication, settings: Settings) -> Documents | None:
    policy = settings.dependencies.document_storage
    if policy is None:
        return None
    root = settings.dependencies.document_root
    if root is None or authentication.database is None:
        raise DocumentStorageUnavailable("DOCUMENT_STORAGE_CONFIGURATION_REQUIRED")
    adapter = LocalFileStorage if settings.realm == "local" else ServerFileStorage
    try:
        files = adapter(
            Path(root),
            settings.realm_key,
            max_bytes=settings.resources.max_pdf_bytes,
            staging_capacity_bytes=policy.staging_capacity_bytes,
            free_reserve_bytes=policy.free_reserve_bytes,
        )
    except StorageError:
        raise DocumentStorageUnavailable("DOCUMENT_STORAGE_ROOT_UNAVAILABLE") from None
    return Documents(
        authentication, files, policy, settings.resources.max_pdf_bytes, settings.realm
    )
