"""CV integrity signals (ig-v1), derived on read from the stored extraction of the current CV.

Nothing new is stored. The extraction row (`cv.staff_pdf_extraction`) is the only source and
lives in the candidate's privacy scope, so erasing the scope removes every signal with it.

The board needs only a count and the kinds per row. They depend only on the stored result
(its `result_digest`) and on this module's VERSION, so this process keeps them in a small LRU
cache keyed by both: a new CV, a new parser definition or a new VERSION is a new key. The cache
holds no CV text. The board's own read (cv.screening_board_v4) returns each row's key; a board
request derives at most FILL_PER_REQUEST missing rows, and the rest show nothing until a later
poll. The review screen reads one application's signals with their
excerpts; excerpts are never cached, stored or logged.

The lines a model would not see are not shown either: the excerpt of a line the parser never
checked is hidden (page_texts.withheld_spans), as in the AI input (ai_assessments.redacted_pages).
"""

from __future__ import annotations

import threading
from collections import OrderedDict
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from typing import Any
from uuid import UUID

from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.integrity_contracts import (
    IntegrityCode,
    IntegrityReport,
    IntegritySignal,
    IntegritySummary,
)
from cv_foundation.screening_contracts import IntegrityKey
from cv_foundation.settings import Resources
from cv_worker import integrity
from cv_worker.pdf_extract import definition_digest, parser_definition
from cv_worker.pdf_normalization import Extraction
from pydantic import ValidationError

from cv_api.authentication import Authentication
from cv_api.errors import (
    APPLICATION_ACCESS_DENIED,
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    STATUS_MESSAGES,
    classify,
    refusal_code,
    session_lost,
)
from cv_api.page_texts import page_texts, withheld_spans

# Missing board rows derived per request; each one reads and validates a stored extraction.
FILL_PER_REQUEST = 10
# Board entries this process remembers: (result_digest, VERSION) -> (count, codes).
CACHE_SIZE = 4096


class IntegrityError(RuntimeError):
    def __init__(self, code: str, status: int, message: str) -> None:
        super().__init__(code)
        self.status = status
        self.record = {"code": code, "message": message}


ERRORS: dict[str, tuple[int, str]] = {
    "APPLICATION_NOT_FOUND": (404, "Không tìm thấy hồ sơ ứng tuyển trong phạm vi được phép."),
    "APPLICATION_ACCESS_DENIED": APPLICATION_ACCESS_DENIED,
}


def review_signals(extraction: Extraction) -> tuple[integrity.Signal, ...]:
    """The signals of one extraction, with the excerpt of every unchecked line hidden."""
    withheld = withheld_spans(extraction, page_texts(extraction))
    return integrity.signals(extraction.pages, extraction.assertions, hidden=withheld)


Entry = tuple[int, tuple[IntegrityCode, ...]]


def entry(found: tuple[integrity.Signal, ...]) -> Entry:
    """What the board keeps of a CV's signals: how many and which kinds, no text."""
    return len(found), tuple(sorted({signal.code for signal in found}))


def summary(document_id: UUID, value: Entry) -> IntegritySummary | None:
    count, codes = value
    if count == 0:
        return None
    return IntegritySummary(
        version=integrity.VERSION, document_id=document_id, count=count, codes=list(codes)
    )


class SummaryCache:
    """A bounded, thread-safe LRU of board entries keyed by (result_digest, VERSION)."""

    def __init__(self, size: int = CACHE_SIZE) -> None:
        self.size = size
        self._items: OrderedDict[tuple[str, str], Entry] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, digest: str) -> Entry | None:
        key = (digest, integrity.VERSION)
        with self._lock:
            value = self._items.get(key)
            if value is not None:
                self._items.move_to_end(key)
            return value

    def put(self, digest: str, value: Entry) -> None:
        key = (digest, integrity.VERSION)
        with self._lock:
            self._items[key] = value
            self._items.move_to_end(key)
            while len(self._items) > self.size:
                self._items.popitem(last=False)

    def __len__(self) -> int:
        with self._lock:
            return len(self._items)


class IntegritySignals:
    def __init__(
        self,
        authentication: Authentication,
        resources: Resources,
        *,
        cache: SummaryCache | None = None,
        fill_per_request: int = FILL_PER_REQUEST,
    ) -> None:
        self.authentication = authentication
        self.cache = cache if cache is not None else SummaryCache()
        self.fill_per_request = fill_per_request
        self.definition = definition_digest(
            parser_definition(resources.max_pdf_pages, resources.max_text_characters)
        )

    @contextmanager
    def transaction(
        self, proof: str, errors: Mapping[str, tuple[int, str]] = ERRORS
    ) -> Iterator[Transaction]:
        """A staff transaction; `errors` are the refusals of the functions it calls."""
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise IntegrityError(
                        "DATABASE_MIGRATIONS_REQUIRED",
                        503,
                        DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
                    )
                yield tx
        except PersistenceError as error:
            if session_lost(error):
                raise IntegrityError("AUTH_DENIED", 401, STATUS_MESSAGES[401]) from None
            code = refusal_code(error)
            if code in errors:
                status, message = errors[code]
                raise IntegrityError(code, status, message) from None
            status, public = classify(error)
            raise IntegrityError(public, status, STATUS_MESSAGES[status]) from None

    @staticmethod
    def value(tx: Transaction, statement: str, parameters: tuple[Any, ...]) -> Any:
        row = tx.execute(statement, parameters).fetchone()
        if row is None or row[0] is None:
            raise IntegrityError("DATABASE_UNAVAILABLE", 503, STATUS_MESSAGES[503])
        return row[0]

    @staticmethod
    def derive(source: Mapping[str, Any]) -> tuple[integrity.Signal, ...] | None:
        """The signals of a source row, or None when it has no usable extraction."""
        if source.get("extraction") is None or source.get("result_digest") is None:
            return None
        try:
            extraction = Extraction.model_validate(source["extraction"])
        except ValidationError:
            return None
        return review_signals(extraction)

    def summaries(
        self, tx: Transaction, keys: Sequence[tuple[UUID, IntegrityKey]], definition: str
    ) -> dict[UUID, IntegritySummary]:
        """Summaries for a board's rows (application, cache key), in the board's order and
        inside its transaction. A row whose entry is not cached yet is derived now, up to
        `fill_per_request` per call."""
        out: dict[UUID, IntegritySummary] = {}
        filled = 0
        for application, key in keys:
            document = key.document_id
            cached = self.cache.get(key.result_digest)
            if cached is None:
                if filled >= self.fill_per_request:
                    continue
                filled += 1
                source = self.value(
                    tx,
                    "SELECT cv.integrity_source_v1(%s,%s::cv.digest)",
                    (application, definition),
                )
                found = self.derive(source)
                if found is None:
                    continue
                # Keyed by what the source returned: the CV may have changed since the keys.
                cached = entry(found)
                self.cache.put(str(source["result_digest"]), cached)
                document = UUID(str(source["document_id"]))
            result = summary(document, cached)
            if result is not None:
                out[application] = result
        return out

    def report(self, proof: str, application: UUID) -> IntegrityReport:
        """The signals of the application's current CV, with their excerpts."""
        with self.transaction(proof) as tx:
            source = self.value(
                tx,
                "SELECT cv.integrity_source_v1(%s,%s::cv.digest)",
                (application, self.definition),
            )
            found = self.derive(source)
            # Built inside the transaction, returned only after the final authority check.
            if found is None:
                result = IntegrityReport(
                    application_id=application,
                    state="unavailable",
                    document_id=None,
                    version_number=None,
                    version=integrity.VERSION,
                    items=[],
                )
            else:
                result = IntegrityReport(
                    application_id=application,
                    state="ready",
                    document_id=UUID(str(source["document_id"])),
                    version_number=source["version_number"],
                    version=integrity.VERSION,
                    items=[
                        IntegritySignal(
                            code=signal.code,
                            page=signal.page,
                            excerpt=signal.excerpt,
                            detail=signal.detail,
                        )
                        for signal in found
                    ],
                )
        if found is not None:
            # Only the count and kinds; the excerpts leave with the response.
            self.cache.put(str(source["result_digest"]), entry(found))
        return result
