"""Prepare the midterm demo data through the real staff API.

    node scripts/demo_pdfs.mjs                                   # once: the CV PDFs
    uv run python -m scripts.demo_seed --label demo1             # seed (resumable)
    uv run python -m scripts.demo_seed --label demo1 --run-ai    # + AI, one CV at a time
    uv run python -m scripts.demo_seed --label demo1 --status    # offline summary
    uv run python -m scripts.demo_seed --label demo2 --renew-candidates
    uv run python -m scripts.demo_seed --label refresh1 --refresh-consent

Needs `scripts.dev_stack` running (and, for --run-ai, LOCAL_AI_READY). Logs in like
`scripts.dev_seed` with `.local/dev/admin.json` and acts as that staff member:
policies, a fictional company, the position "Lập trình viên Backend Python (giả định)"
with the fixture JD, an approved four-criterion rubric (30/25/25/20, python_backend at
least level 2), ten candidates with fresh consent, their applications, the CV PDFs from
`.local/demo/pdfs` (uploaded and extracted), and confirmed experience facts for every CV
except the live one (cv03_junior), so "Dùng tất cả đề xuất" is not capped by evidence.
It never writes an assessment: only staff scores count, and the presenter makes them.

A rerun with the same --label also reads again every CV the API's current PDF parser has
not read (a CV seeded before a parser change shows "Chờ đọc CV" and has no facts to cite)
and confirms its experience facts again, since a fact review belongs to one reading.

Consent may not outlive the retention policy, which the contract caps at seven days, so
run the seed at most six days before the demo. Every id is recorded in
`.local/dev/demo.json`; a rerun with the same --label resumes and creates nothing twice
(each request carries an idempotency key derived from the label). A new --label needs
--renew-candidates, which keeps the company, position and rubric and adds new candidates.

--refresh-consent renews the consent of the two `scripts.dev_seed` candidates, so the M2
desktop tests run again without --reset. The API renews consent only by editing the
candidate, which moves it to a new privacy scope: its application and CV stay with the
old scope. So the refresh also files a new application, uploads the same CV again,
extracts it and rewrites `.local/dev/seed.json` (the old one is kept beside it). Its
progress goes to `.local/dev/refresh.<label>.json`, never demo.json; a rerun with the
same label resumes, and each later renewal needs a new label. Consent that has already
expired cannot be renewed through any API; the script says so.
Synthetic data only.
"""

from __future__ import annotations

import argparse
import json
import re
import secrets
import string
import sys
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from typing import Any
from uuid import UUID, uuid5

import httpx

from scripts.demo_paths import ROOT, guard

STATE = ROOT / ".local/dev"
DEMO_STATE = STATE / "demo.json"
PDFS = ROOT / ".local/demo/pdfs"
FIXTURE = ROOT / "tests/fixtures/ai/backend_python.json"
MARK = "SYNTHETIC"
VERSION = "demo-seed-v1"
LIVE = "cv03_junior"
POSITION_TITLE = "Lập trình viên Backend Python (giả định)"
COMPANY = {"name": "Công ty Phần mềm Sao Mai (giả định)", "office_location": "Hà Nội"}
WEIGHTS = {"python_backend": "30", "database_sql": "25", "api_design": "25", "testing_devops": "20"}
MANDATORY = {"python_backend": {"kind": "minimum_level", "level": 2}}
# The contract's longest retention; consent may not outlive it.
RETENTION_SECONDS = 7 * 24 * 3600
# Consent ends this long before the retention ceiling, so clock skew never rejects it.
CONSENT_MARGIN = timedelta(hours=1)
POLICY_DAYS = 30
EXPERIENCE_KINDS = ("quantity", "work_period", "job_text")
LABEL = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
KEYS = UUID("6f1c1d0e-58a4-4c55-9a43-1f0d2b7c9e10")


# --------------------------------------------------------------------------- plain logic


def check_label(label: str) -> str:
    if not LABEL.fullmatch(label):
        raise SystemExit("DEMO_LABEL_INVALID: 1-40 lowercase letters, digits or '-'")
    return label


def operation_key(label: str, *parts: object) -> str:
    """The same label and step always send the same Idempotency-Key, so a rerun replays."""
    return str(uuid5(KEYS, ":".join([VERSION, label, *map(str, parts)])))


def consent_expiry(now: datetime, retention_seconds: int = RETENTION_SECONDS) -> datetime:
    """The latest consent the retention policy admits, less a safety margin."""
    return now + timedelta(seconds=retention_seconds) - CONSENT_MARGIN


def consent_days_left(expires_at: str, now: datetime) -> float:
    return (datetime.fromisoformat(expires_at) - now).total_seconds() / 86400


def consent_usable(expires_at: str | None, now: datetime, needed: timedelta) -> bool:
    return expires_at is not None and datetime.fromisoformat(expires_at) - now >= needed


def choose_consent(state: dict[str, Any], now: datetime) -> str:
    """Fix the consent end once per label, so every resent request is byte-identical.
    Candidates already created keep theirs; once it has passed they cannot be opened."""
    consent: str | None = state.get("consent_expires_at")
    if consent_usable(consent, now, timedelta(hours=1)):
        return str(consent)
    if state.get("candidates"):
        raise SystemExit(
            "DEMO_CONSENT_EXPIRED: these candidates can no longer be opened; "
            "run again with a new --label and --renew-candidates"
        )
    consent = consent_expiry(now).replace(microsecond=0).isoformat()
    state["consent_expires_at"] = consent
    return consent


def policy_definitions(resources: dict[str, int]) -> dict[str, dict[str, Any]]:
    return {
        "source": {"candidate_source_kinds": ["staff_entry", "candidate_provided", "referral"]},
        "consent": {"candidate_consent_required": True},
        "retention": {
            "retention_seconds": RETENTION_SECONDS,
            "candidate_restore_allowed": True,
            "candidate_data_classes": ["contact", "source_assertion", "consent", "history"],
        },
        "erasure": {"candidate_erasure_allowed": True},
        "resource": {"contact_max_characters": 2000, **resources},
    }


def policy_version(label: str, kind: str, expires_at: str) -> str:
    """Unique per (tenant, kind): a renewed set (new end date) never reuses a version."""
    stamp = re.sub(r"[^0-9]", "", expires_at)[:14]
    return f"{MARK.lower()}-demo-{label}-{kind}-{stamp}"[:100]


def policy_body(label: str, kind: str, extra: dict[str, Any], expires_at: str) -> dict[str, Any]:
    return {
        "kind": kind,
        "version": policy_version(label, kind, expires_at),
        "expires_at": expires_at,
        "definition": {
            "synthetic_only": True,
            "production_approval": False,
            "clock": "database-utc",
            "description": f"{MARK} chính sách cho buổi demo, không dùng cho dữ liệu thật",
            "candidate_policy_format": "candidate-role-v2",
            **extra,
        },
    }


def jd_content(fixture: dict[str, Any]) -> str:
    return "\n".join(fixture["jd_text"]).strip()


def requirement_lines(fixture: dict[str, Any]) -> str:
    lines: list[str] = fixture["jd_text"]
    start = next((i for i, line in enumerate(lines) if line.startswith("Yêu cầu")), 0)
    return "\n".join(line for line in lines[start:] if line).strip()


def rubric_definition(fixture: dict[str, Any], jd_id: str, source_id: str) -> dict[str, Any]:
    keys = [criterion["key"] for criterion in fixture["criteria"]]
    if keys != list(WEIGHTS):
        raise SystemExit(f"DEMO_FIXTURE_CRITERIA_CHANGED: {keys}")
    criteria = [
        {
            "key": criterion["key"],
            "title": criterion["title"],
            "description": criterion["description"],
            "feature_kind": "job_requirement",
            "weight": WEIGHTS[criterion["key"]],
            "levels": [
                {"level": level["level"], "description": level["description"], "duration": None}
                for level in criterion["levels"]
            ],
            "evidence_requirement": criterion["evidence_requirement"]
            + " Thiếu căn cứ thì để Chưa rõ.",
            "source_ids": [source_id],
            "mandatory": MANDATORY.get(criterion["key"]),
        }
        for criterion in fixture["criteria"]
    ]
    intervals = [
        ("1", "2.5", True, False, "loai"),
        ("2.5", "3.75", True, False, "xem_xet"),
        ("3.75", "5", True, True, "tot"),
    ]
    return {
        "title": "Tiêu chí Lập trình viên Backend Python (giả định)",
        "jd_id": jd_id,
        "calculation": "ordinal-1-5-unknown-v1",
        "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
        "rounding": "half_up_once_two_decimal_places",
        "criteria": criteria,
        "policy": {
            "intervals": [
                {
                    "lower": lower,
                    "upper": upper,
                    "lower_closed": lower_closed,
                    "upper_closed": upper_closed,
                    "recommendation": recommendation,
                }
                for lower, upper, lower_closed, upper_closed, recommendation in intervals
            ],
            "mandatory_fail": "loai",
            "mandatory_unknown": "pending",
            "weighted_unknown": "pending",
            "missing_policy": "pending",
            "precedence": "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
        },
        "declared_engine": {
            "profile_reference": "Nhân viên chấm; AI chỉ đề xuất, chưa kiểm định",
            "rating_contract": "ordinal-1-5-unknown-v1",
            "execution_state": "unqualified",
        },
    }


def reviewed_warnings(definition: dict[str, Any]) -> list[str]:
    """Every warning the server will raise must be acknowledged, and nothing else; the
    authors reviewed the fixture rubric's wording (semantic review) before the demo."""
    from cv_foundation.rubric_contracts import RubricDefinition, quality

    report = quality(RubricDefinition.model_validate(definition), [])
    errors = [issue.id for issue in report.issues if issue.severity == "error"]
    if errors:
        raise SystemExit(f"DEMO_RUBRIC_INVALID: {errors}")
    return sorted(issue.id for issue in report.issues if issue.severity == "warning")


def experience_facts(facts: Iterable[dict[str, Any]]) -> list[int]:
    """Unreviewed facts that describe work done (not a listed skill), asserted, not negated."""
    return [
        fact["item"]
        for fact in facts
        if fact["assertion"]["kind"] in EXPERIENCE_KINDS
        and fact["assertion"]["polarity"] == "asserted"
        and not fact["history"]
    ]


def load_manifest(folder: Path = PDFS) -> list[dict[str, Any]]:
    path = guard(folder / "manifest.json")
    if not path.exists():
        raise SystemExit("DEMO_PDFS_MISSING: run `node scripts/demo_pdfs.mjs` first")
    manifest = json.loads(path.read_text(encoding="utf-8"))
    items: list[dict[str, Any]] = manifest["items"]
    if manifest.get("synthetic") is not True or not items:
        raise SystemExit("DEMO_PDFS_INVALID: manifest.json is not the synthetic demo set")
    for item in items:
        if item.get("checked") != "validator+extractor":
            raise SystemExit(f"DEMO_PDFS_UNCHECKED: {item['file']}; rerun demo_pdfs.mjs")
        # The check is only worth something for the very bytes it checked.
        data = guard(folder / item["file"]).read_bytes()
        if sha256(data).hexdigest() != item.get("sha256"):
            raise SystemExit(f"DEMO_PDFS_CHANGED: {item['file']}; rerun demo_pdfs.mjs")
    return items


def read_state(path: Path = DEMO_STATE) -> dict[str, Any] | None:
    if not path.exists():
        return None
    value: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return value


def write_state(state: dict[str, Any], path: Path = DEMO_STATE) -> None:
    state["updated_at"] = datetime.now(UTC).isoformat()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", "utf-8")
    temporary.replace(path)


def start_state(
    existing: dict[str, Any] | None, label: str, renew: bool, now: datetime
) -> dict[str, Any]:
    """Resume the same label; a new label needs --renew-candidates and keeps the position."""
    if existing is None:
        return {"version": VERSION, "label": label, "created_at": now.isoformat(), "candidates": {}}
    if existing.get("version") != VERSION:
        raise SystemExit("DEMO_STATE_UNKNOWN: .local/dev/demo.json was not written by demo_seed")
    if existing["label"] == label:
        if renew:
            raise SystemExit("DEMO_LABEL_REUSED: --renew-candidates needs a new --label")
        return existing
    if not renew:
        raise SystemExit(
            f"DEMO_LABEL_MISMATCH: demo.json belongs to '{existing['label']}'. "
            "Reuse that label, or pass --renew-candidates for new candidates."
        )
    shared = ("policies", "policies_expire_at", "company_id", "position_id", "jd_id")
    kept: dict[str, Any] = {
        name: existing[name] for name in (*shared, "source_id", "rubric_id") if name in existing
    }
    return {
        "version": VERSION,
        "label": label,
        "created_at": now.isoformat(),
        "renewed_from": existing["label"],
        **kept,
        "candidates": {},
    }


def summary(state: dict[str, Any], now: datetime) -> list[str]:
    lines = [f"Nhãn: {state['label']} (cập nhật {state.get('updated_at', '?')})"]
    expires = state.get("consent_expires_at")
    if expires:
        left = consent_days_left(expires, now)
        verdict = "đã hết hạn — chạy lại với nhãn mới" if left <= 0 else f"còn {left:.1f} ngày"
        lines.append(f"Đồng ý của ứng viên hết hạn lúc {expires} ({verdict})")
    for fixture, record in state.get("candidates", {}).items():
        ai = record.get("ai") or {}
        lines.append(
            f"- {fixture}: {record.get('display_name', '?')}"
            f" | trích xuất: {record.get('extraction_state', 'chưa')}"
            f" | dữ kiện đã duyệt: {record.get('reviewed_facts', 0)}"
            f" | AI: {'chạy trực tiếp khi demo' if record.get('live') else ai.get('state', 'chưa')}"
        )
    return lines


# --------------------------------------------------------------------------- API client


class ApiError(Exception):
    def __init__(self, method: str, path: str, status: int, body: Any) -> None:
        self.status = status
        self.body = body
        self.code = body.get("code") if isinstance(body, dict) else None
        super().__init__(f"{method} {path}: {status} {body}")


@dataclass
class Api:
    origin: str
    timeout_seconds: float
    transport: httpx.BaseTransport | None = None
    token: str = ""
    credentials: tuple[str, str, str] | None = None
    client: httpx.Client = field(init=False)

    def __post_init__(self) -> None:
        self.client = httpx.Client(
            base_url=self.origin, timeout=self.timeout_seconds, transport=self.transport
        )

    def _send(self, method: str, path: str, **options: Any) -> httpx.Response:
        headers: dict[str, str] = options.pop("headers", {})
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        return self.client.request(method, path, headers=headers, **options)

    def request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        *,
        key: str | None = None,
        params: dict[str, Any] | None = None,
        content: bytes | None = None,
        relogin: bool = True,
    ) -> Any:
        headers = {} if key is None else {"Idempotency-Key": key}
        if content is not None:
            headers["Content-Type"] = "application/pdf"
        for attempt in range(2):
            response = self._send(
                method, path, headers=dict(headers), json=body, params=params, content=content
            )
            # A long AI run can outlast the session; log in again once and resend. The
            # login itself never retries: a refused login must not hammer the account.
            if (
                response.status_code == 401
                and attempt == 0
                and relogin
                and self.credentials is not None
            ):
                self.login(*self.credentials)
                continue
            break
        try:
            payload = response.json()
        except ValueError:
            payload = response.text
        if response.status_code >= 400:
            raise ApiError(method, path, response.status_code, payload)
        return payload

    def login(self, instance: str, login: str, password: str) -> None:
        self.token = ""
        session = self.request(
            "POST",
            "/auth/v1/login",
            {"instance_id": instance, "login_name": login, "password": password},
            relogin=False,
        )
        self.token = str(session["token"])
        self.credentials = (instance, login, password)

    def logout(self) -> None:
        if self.token:
            try:
                self.request("POST", "/auth/v1/logout", relogin=False)
            finally:
                self.token = ""


Sleep = Callable[[float], None]


def retry_busy(call: Callable[[], Any], codes: set[str], sleep: Sleep, tries: int = 40) -> Any:
    for _ in range(tries - 1):
        try:
            return call()
        except ApiError as error:
            if error.code not in codes:
                raise
            sleep(3)
    return call()


# --------------------------------------------------------------------------- seeding steps


@dataclass
class Seeder:
    api: Api
    state: dict[str, Any]
    save: Callable[[dict[str, Any]], None]
    resources: dict[str, int]
    now: Callable[[], datetime] = lambda: datetime.now(UTC)
    # The API's parser definition digest. A CV read with another one is read again, and
    # its experience facts are confirmed again (a fact review belongs to one reading).
    parser: str = ""
    sleep: Sleep = time.sleep
    log: Callable[[str], None] = lambda line: print(line, flush=True)

    @property
    def label(self) -> str:
        return str(self.state["label"])

    def key(self, *parts: object) -> str:
        return operation_key(self.label, *parts)

    def pinned(
        self, holder: dict[str, Any], name: str, build: Callable[[], dict[str, Any]]
    ) -> dict[str, Any]:
        """The request body of a revision-guarded write, saved before it is sent. A rerun
        after a write that committed but was not recorded resends the very same body with
        the same idempotency key, so the API replays it instead of reporting a conflict
        against the revision the write itself advanced."""
        slot = "pending_" + name
        if slot not in holder:
            holder[slot] = build()
            self.save(self.state)
        body: dict[str, Any] = holder[slot]
        return body

    def policies(self, consent_until: datetime) -> dict[str, str]:
        """The end date is fixed and saved before the first request and each pin right
        after its own, so a rerun after a failure resends the same keys and bodies."""
        until: str | None = self.state.get("policies_expire_at")
        pins: dict[str, str] = self.state.get("policies") or {}
        if until is None or datetime.fromisoformat(until) <= consent_until + timedelta(hours=1):
            until = (self.now() + timedelta(days=POLICY_DAYS)).replace(microsecond=0).isoformat()
            pins = {}
            self.state.update(policies=pins, policies_expire_at=until)
            self.save(self.state)
        self.state["policies"] = pins
        for kind, extra in policy_definitions(self.resources).items():
            name = kind + "_policy_id"
            if name in pins:
                continue
            record = self.api.request(
                "POST",
                "/staff/v1/policies",
                policy_body(self.label, kind, extra, until),
                key=self.key("policy", kind, until),
            )
            pins[name] = str(record["policy_id"])
            self.save(self.state)
        self.log("DEMO_POLICIES_READY")
        return dict(pins)

    def position(self, fixture: dict[str, Any]) -> str:
        if "company_id" not in self.state:
            company = self.api.request(
                "POST", "/staff/v1/companies", COMPANY, key=self.key("company")
            )["company"]
            self.state["company_id"] = company["id"]
            self.save(self.state)
        positions = f"/staff/v1/companies/{self.state['company_id']}/positions"
        if "position_id" not in self.state:
            position = self.api.request(
                "POST", positions, {"title": POSITION_TITLE}, key=self.key("position")
            )["position"]
            self.state.update(position_id=position["id"], position_revision=position["revision"])
            self.save(self.state)
        path = f"{positions}/{self.state['position_id']}"
        if "jd_id" not in self.state:

            def jd_body() -> dict[str, Any]:
                current = self.api.request("GET", path)
                return {
                    "expected_revision": current["revision"],
                    "content": jd_content(fixture),
                    "source": f"{MARK} mô tả công việc giả định do nhân viên viết",
                    "status": "approved",
                    "reference_date": None,
                    "previous_jd_id": current["current_jd_id"],
                }

            result = self.api.request(
                "POST",
                path + "/jd-versions",
                self.pinned(self.state, "jd", jd_body),
                key=self.key("jd"),
            )
            self.state.update(jd_id=result["jd"]["id"])
            self.save(self.state)
        if "source_id" not in self.state:

            def source_body() -> dict[str, Any]:
                current = self.api.request("GET", path)
                return {
                    "expected_revision": current["revision"],
                    "previous_id": None,
                    "title": "Yêu cầu năng lực (giả định)",
                    "content": requirement_lines(fixture),
                    "provenance": f"{MARK} nhân viên soạn từ JD giả định",
                    "license": "Chỉ dùng cho buổi demo",
                    "status": "approved",
                }

            result = self.api.request(
                "POST",
                path + "/job-source-versions",
                self.pinned(self.state, "source", source_body),
                key=self.key("source"),
            )
            self.state.update(source_id=result["source"]["id"])
            self.save(self.state)
        if "rubric_id" not in self.state:
            definition = rubric_definition(fixture, self.state["jd_id"], self.state["source_id"])

            def draft_body() -> dict[str, Any]:
                current = self.api.request("GET", path)
                return {
                    "expected_revision": current["revision"],
                    "previous_id": None,
                    "status": "draft",
                    "definition": definition,
                    "reviewed_warnings": [],
                }

            draft = self.api.request(
                "POST",
                path + "/rubric-definitions",
                self.pinned(self.state, "rubric_draft", draft_body),
                key=self.key("rubric", "draft"),
            )
            approved = self.api.request(
                "POST",
                path + "/rubric-definitions",
                {
                    "expected_revision": draft["position_revision"],
                    "previous_id": draft["rubric"]["id"],
                    "status": "approved",
                    "definition": definition,
                    "reviewed_warnings": reviewed_warnings(definition),
                },
                key=self.key("rubric", "approved"),
            )
            self.state.update(rubric_id=approved["rubric"]["id"])
            self.save(self.state)
            self.log("DEMO_POSITION_READY")
        return str(self.state["position_id"])

    def candidate(self, item: dict[str, Any], pins: dict[str, str], consent: str) -> dict[str, Any]:
        records: dict[str, Any] = self.state["candidates"]
        record: dict[str, Any] = records.setdefault(
            item["fixture"],
            {"display_name": item["display_name"], "live": bool(item["live"])},
        )
        fixture = item["fixture"]
        if "candidate_id" not in record:
            created = self.api.request(
                "POST",
                "/staff/v1/candidates",
                {
                    "display_name": item["display_name"],
                    "email": item["email"],
                    "phone": None,
                    "source_kind": "staff_entry",
                    "source_description": f"{MARK} ứng viên giả định cho buổi demo ({self.label})",
                    **pins,
                    "consent_confirmed": True,
                    "synthetic": True,
                    "consent_expires_at": consent,
                },
                key=self.key("candidate", fixture),
            )["candidate"]
            record.update(candidate_id=created["id"], candidate_revision=created["revision"])
            self.save(self.state)
        if "application_id" not in record:
            application = self.api.request(
                "POST",
                "/staff/v1/applications",
                {"candidate_id": record["candidate_id"], "position_id": self.state["position_id"]},
                key=self.key("application", fixture),
            )["application"]
            record["application_id"] = application["id"]
            self.save(self.state)
        return record

    def upload(self, record: dict[str, Any], data: bytes, file_name: str, step: str) -> str:
        """Upload once: an existing PDF with the same bytes is reused."""
        candidate, revision = record["candidate_id"], record["candidate_revision"]
        base = f"/staff/v1/candidates/{candidate}/pdfs"
        digest = sha256(data).hexdigest()
        listed = self.api.request("GET", base, params={"revision": revision})
        for existing in listed["items"]:
            if existing["content_digest"] == digest and existing["removed_at"] is None:
                return str(existing["document_id"] or existing["id"])
        key = self.key("upload", step, digest)
        self.api.request(
            "POST",
            base + "/uploads",
            {
                "file_name": file_name,
                "byte_count": len(data),
                "content_digest": digest,
                "allow_duplicate": False,
            },
            key=key,
            params={"revision": revision},
        )
        stored = self.api.request(
            "PUT", f"{base}/uploads/{key}/bytes", params={"revision": revision}, content=data
        )
        return str(stored["document_id"])

    def extract(self, record: dict[str, Any]) -> str:
        candidate, document = record["candidate_id"], record["document_id"]
        path = f"/staff/v1/candidates/{candidate}/pdfs/{document}/extraction"
        params = {"revision": record["candidate_revision"]}
        status = retry_busy(
            lambda: self.api.request("POST", path, params=params),
            {"PDF_EXTRACTION_BUSY"},
            self.sleep,
        )
        for _ in range(200):
            if status["state"] not in ("pending", "running"):
                break
            self.sleep(3)
            status = self.api.request("GET", path, params=params)
        state = str(status["state"])
        if state not in ("complete", "partial"):
            raise SystemExit(f"DEMO_EXTRACTION_FAILED: {state} {status.get('error_code')}")
        # The parser the API read with, not the one this script computed: an API started
        # before a parser change still answers with its old reading.
        read_with = status.get("definition_digest")
        if self.parser and read_with != self.parser:
            raise SystemExit(
                "DEMO_PARSER_MISMATCH: the API read the CV with another parser than this"
                " checkout's; restart scripts.dev_stack, then run the seed again"
            )
        if isinstance(read_with, str):
            record["extraction_parser"] = read_with
        return state

    def review_facts(self, record: dict[str, Any], fixture: str) -> int:
        path = (
            f"/staff/v1/candidates/{record['candidate_id']}/pdfs/"
            f"{record['document_id']}/extraction/facts"
        )
        params = {"revision": record["candidate_revision"]}
        listed = self.api.request("GET", path, params=params)
        reviewed = sum(1 for fact in listed["facts"] if fact["history"])
        # Reviews of a newer reading get their own keys; the first reading keeps its old ones.
        reading = [self.parser] if self.parser else []
        for item in experience_facts(listed["facts"]):
            self.api.request(
                "POST",
                f"{path}/{item}",
                {
                    "expected_revision": 0,
                    "decision": "confirmed",
                    "value": None,
                    "note": "Đã đối chiếu với CV giả định khi chuẩn bị demo.",
                },
                key=self.key("fact", fixture, record["document_id"], item, *reading),
                params=params,
            )
            reviewed += 1
        return reviewed

    def seed(self, fixture: dict[str, Any], manifest: list[dict[str, Any]], folder: Path) -> None:
        now = self.now()
        consent = choose_consent(self.state, now)
        self.save(self.state)
        pins = self.policies(datetime.fromisoformat(consent))
        self.position(fixture)
        for item in manifest:
            fixture_id = item["fixture"]
            record = self.candidate(item, pins, consent)
            if "document_id" not in record:
                data = guard(folder / item["file"]).read_bytes()
                record["document_id"] = self.upload(record, data, item["upload_name"], fixture_id)
                self.save(self.state)
            stale = bool(self.parser) and record.get("extraction_parser") != self.parser
            if stale or record.get("extraction_state") not in ("complete", "partial"):
                record["extraction_state"] = self.extract(record)
                if stale:
                    record["facts_reviewed"] = False
                self.save(self.state)
            if not record["live"] and not record.get("facts_reviewed"):
                record["reviewed_facts"] = self.review_facts(record, fixture_id)
                record["facts_reviewed"] = True
                self.save(self.state)
            self.log(f"DEMO_CANDIDATE_READY {fixture_id} {record['display_name']}")

    # ----------------------------------------------------------------------- AI, one at a time

    def run_ai(self, timeout_seconds: float, poll_seconds: float = 5) -> list[str]:
        """Queue AI for each prepared application strictly one after another: request,
        wait until that job finishes, then the next. The live CV is left for the demo."""
        failed: list[str] = []
        for fixture, record in self.state["candidates"].items():
            if record.get("live"):
                self.log(f"DEMO_AI_SKIPPED {fixture} (chạy trực tiếp khi demo)")
                continue
            ai: dict[str, Any] = record.setdefault("ai", {})
            base = f"/staff/v1/applications/{record['application_id']}/ai-assessments"
            latest = self.api.request("GET", base + "/latest")
            job = latest.get("job")
            if job and job["state"] == "completed" and latest.get("proposal"):
                self._record_ai(record, latest)
                self.log(f"DEMO_AI_DONE {fixture} (đã có đề xuất)")
                continue
            if not job or job["state"] not in ("queued", "running"):
                attempt = int(ai.get("attempts", 0)) + 1
                ai["attempts"] = attempt
                self.save(self.state)
                job = self._request_ai(base, self.key("ai", fixture, attempt))
            self.log(f"DEMO_AI_RUNNING {fixture} job={job['id']}")
            latest = self._wait(base, str(job["id"]), timeout_seconds, poll_seconds)
            self._record_ai(record, latest)
            state = record["ai"]["state"]
            code = record["ai"].get("error_code") or ""
            self.log(f"DEMO_AI_{str(state).upper()} {fixture} {code}".rstrip())
            if state != "completed":
                failed.append(fixture)
        return failed

    def _request_ai(self, base: str, key: str) -> dict[str, Any]:
        for _ in range(120):
            try:
                job: dict[str, Any] = self.api.request("POST", base, key=key)
                return job
            except ApiError as error:
                if error.code == "AI_UNAVAILABLE":
                    reason = error.body.get("reason") if isinstance(error.body, dict) else None
                    raise SystemExit(f"DEMO_AI_UNAVAILABLE: {reason}") from None
                if error.code != "AI_BUSY":
                    raise
                self.sleep(15)
        raise SystemExit("DEMO_AI_BUSY: another AI job kept the runner busy")

    def _wait(
        self, base: str, job_id: str, timeout_seconds: float, poll_seconds: float
    ) -> dict[str, Any]:
        waited = 0.0
        while True:
            latest: dict[str, Any] = self.api.request("GET", base + "/latest")
            job = latest.get("job") or {}
            if job.get("id") == job_id and job.get("state") in ("completed", "failed"):
                return latest
            if waited >= timeout_seconds:
                raise SystemExit(
                    f"DEMO_AI_TIMEOUT: job {job_id} still {job.get('state')}; "
                    "rerun --run-ai later and it waits for this job again"
                )
            self.sleep(poll_seconds)
            waited += poll_seconds

    def _record_ai(self, record: dict[str, Any], latest: dict[str, Any]) -> None:
        job = latest.get("job") or {}
        proposal = latest.get("proposal") or {}
        record.setdefault("ai", {}).update(
            job_id=job.get("id"),
            state=job.get("state"),
            error_code=job.get("error_code"),
            proposal_id=proposal.get("id"),
        )
        self.save(self.state)


# --------------------------------------------------------------------------- dev_seed consent


def refresh_path(label: str) -> Path:
    """Each refresh keeps its own progress, apart from demo.json and other refreshes."""
    return guard(STATE / f"refresh.{label}.json")


def start_refresh(existing: dict[str, Any] | None, label: str, now: datetime) -> dict[str, Any]:
    if existing is None:
        return {
            "version": VERSION,
            "kind": "dev_seed_refresh",
            "label": label,
            "created_at": now.isoformat(),
            "dev_seed_refresh": {},
        }
    if existing.get("version") != VERSION or existing.get("label") != label:
        raise SystemExit(f"DEMO_STATE_UNKNOWN: refresh.{label}.json was not written by demo_seed")
    return existing


def refresh_consent(state: dict[str, Any], now: datetime) -> str:
    """Fix the renewed consent end once per refresh label, so a resumed refresh resends
    byte-identical requests. A label whose consent ends within a day is spent."""
    consent: str | None = state.get("consent_expires_at")
    if consent_usable(consent, now, timedelta(days=1)):
        return str(consent)
    if any(state.get("dev_seed_refresh", {}).values()):
        raise SystemExit(
            f"DEV_SEED_REFRESH_LABEL_SPENT: the consent '{state['label']}' wrote ends at "
            f"{consent}; renew again with a new --label"
        )
    consent = consent_expiry(now).replace(microsecond=0).isoformat()
    state["consent_expires_at"] = consent
    return consent


def refresh_dev_seed(
    seeder: Seeder, seed_path: Path, now: datetime, cv_pdf: Callable[[int], bytes]
) -> dict[str, Any]:
    """Renew the dev_seed candidates' consent (edit) and give each a usable application
    and CV again in the new privacy scope; returns the new seed.json content. Progress
    lives in the refresh's own state (refresh.<label>.json), keyed by candidate."""
    seed = json.loads(seed_path.read_text(encoding="utf-8"))
    consent = refresh_consent(seeder.state, now)
    seeder.save(seeder.state)
    consent_until = datetime.fromisoformat(consent)
    progress: dict[str, Any] = seeder.state.setdefault("dev_seed_refresh", {})
    applications: list[str] = []
    for index, candidate_id in enumerate(seed["candidates"]):
        done: dict[str, Any] = progress.setdefault(candidate_id, {})
        if "candidate_revision" not in done:
            current = seeder.api.request("GET", f"/staff/v1/candidates/{candidate_id}")
            if current["consent_status"] != "active":
                raise SystemExit(
                    "DEV_SEED_CONSENT_EXPIRED: the API renews consent only while it is still "
                    "active (editCandidate); no API reopens expired consent. "
                    "Run the M2 tests against a fresh dev_seed instead."
                )
            pins = {pin["kind"] + "_policy_id": str(pin["id"]) for pin in current["policy_pins"]}
            if any(
                datetime.fromisoformat(pin["expires_at"]) <= consent_until + timedelta(hours=1)
                for pin in current["policy_pins"]
            ):
                pins = seeder.policies(consent_until)
            fresh: dict[str, Any] = {
                "display_name": current["display_name"],
                "email": current["email"],
                "phone": current["phone"],
                "source_kind": current["source_kind"],
                "source_description": current["source_description"],
                **pins,
                "consent_confirmed": True,
                "synthetic": True,
                "consent_expires_at": consent,
                "expected_revision": current["revision"],
                "correction_reason": "Gia hạn đồng ý cho dữ liệu tổng hợp trước buổi demo",
            }
            # Built now, before any write: pinned() keeps it only when none is saved yet.
            body = seeder.pinned(done, "edit", lambda: dict(fresh))  # noqa: B023
            edited = seeder.api.request(
                "POST",
                f"/staff/v1/candidates/{candidate_id}",
                body,
                key=seeder.key("refresh", candidate_id, "edit"),
            )["candidate"]
            done.update(candidate_revision=edited["revision"], consent_expires_at=consent)
            seeder.save(seeder.state)
        record = {"candidate_id": candidate_id, "candidate_revision": done["candidate_revision"]}
        if "application_id" not in done:
            done["application_id"] = seeder.api.request(
                "POST",
                "/staff/v1/applications",
                {"candidate_id": candidate_id, "position_id": seed["position_id"]},
                key=seeder.key("refresh", candidate_id, "application"),
            )["application"]["id"]
            seeder.save(seeder.state)
        if "document_id" not in done:
            done["document_id"] = seeder.upload(
                record, cv_pdf(index), "CV tổng hợp.pdf", f"refresh-{candidate_id}"
            )
            seeder.save(seeder.state)
        if "extraction_state" not in done:
            done["extraction_state"] = seeder.extract({**record, **done})
            seeder.save(seeder.state)
        applications.append(str(done["application_id"]))
    return {**seed, "applications": applications}


# --------------------------------------------------------------------------- demo accounts

ACCOUNTS = STATE / "demo-accounts.json"
# One login per staff role (auth_contracts.StaffRole), beside the bootstrap administrator.
DEMO_ACCOUNTS = (("demo.quantri", "admin"), ("demo.tuyendung", "recruiter"))


def demo_password(minimum: int, maximum: int) -> str:
    """A random password inside the policy range, 20 characters when the policy allows."""
    length = max(minimum, min(maximum, 20))
    alphabet = string.ascii_letters + string.digits
    while True:
        value = "".join(secrets.choice(alphabet) for _ in range(length))
        if any(c.isdigit() for c in value) and any(c.isalpha() for c in value):
            return value


def staff_logins(api: Api) -> set[str]:
    """Every staff login: /staff/v1/users returns one page ordered by user id, so follow
    the `after` cursor until a page comes back empty."""
    logins: set[str] = set()
    after: str | None = None
    while True:
        page = api.request("GET", "/staff/v1/users", params={"after": after} if after else None)
        if not page:
            return logins
        logins.update(item["login_name"] for item in page)
        after = str(page[-1]["user_id"])


def demo_accounts(api: Api, label: str, path: Path = ACCOUNTS) -> list[dict[str, str]]:
    """Create one staff account per role. Passwords are generated here and kept only in the
    git-ignored .local/dev/demo-accounts.json for the owner; they are never printed. A login
    already in the file is kept; one that exists in the workspace but not in the file is
    reported, because its password cannot be recovered."""
    stored: dict[str, dict[str, str]] = {}
    if path.exists():
        stored = {item["login_name"]: item for item in json.loads(path.read_text("utf-8"))}
    limits = api.request("GET", "/staff/v1/access")["constraints"]
    existing = staff_logins(api)
    for login, role in DEMO_ACCOUNTS:
        if login in stored:
            continue
        if login in existing:
            raise SystemExit(
                f"DEMO_ACCOUNT_UNKNOWN_PASSWORD: {login} exists but is not in {path.name}; "
                "reset its password in the app or deactivate it, then use a new login"
            )
        password = demo_password(
            int(limits["password_min_characters"]), int(limits["password_max_characters"])
        )
        api.request(
            "POST",
            "/staff/v1/users",
            {"login_name": login, "role": role, "password": password},
            key=operation_key(label, "account", login),
        )
        stored[login] = {"login_name": login, "role": role, "password": password}
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(list(stored.values()), indent=2) + "\n", encoding="utf-8")
    return [{"login_name": k, "role": v["role"]} for k, v in stored.items()]


# --------------------------------------------------------------------------- command line


def parse_arguments(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Seed the synthetic midterm demo through the staff API."
    )
    parser.add_argument("--label", required=True, type=check_label, help="e.g. demo1")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--status", action="store_true", help="print demo.json, offline")
    mode.add_argument("--refresh-consent", action="store_true", help="renew dev_seed consent")
    mode.add_argument(
        "--accounts", action="store_true", help="one demo login per staff role (local file)"
    )
    parser.add_argument("--renew-candidates", action="store_true", help="new label, new people")
    parser.add_argument("--run-ai", action="store_true", help="queue AI one CV at a time")
    parser.add_argument("--ai-timeout", type=float, default=1200, help="seconds per CV")
    parser.add_argument("--pdfs", type=Path, default=PDFS, help="folder with manifest.json")
    arguments = parser.parse_args(argv)
    arguments.pdfs = guard(arguments.pdfs)
    if arguments.status and (arguments.run_ai or arguments.renew_candidates):
        parser.error("--status reads only")
    if arguments.refresh_consent and (arguments.run_ai or arguments.renew_candidates):
        parser.error("--refresh-consent stands alone")
    return arguments


def connect() -> tuple[Api, dict[str, int], str]:
    from cv_foundation.settings import Settings
    from cv_worker.pdf_extract import definition_digest, parser_definition

    settings = Settings.model_validate_json((STATE / "api.json").read_bytes())
    admin = json.loads((STATE / "admin.json").read_text(encoding="utf-8"))
    api = Api(settings.network.api_origin, settings.network.request_timeout_ms / 1000)
    instance = api.request("GET", "/auth/v1/instance")["instance_id"]
    api.login(instance, admin["login_name"], admin["password"])
    resources = settings.resources
    limits = {
        "public_submission_quota": resources.public_submission_quota,
        "max_pdf_bytes": resources.max_pdf_bytes,
        "candidate_max_page_size": resources.candidate_max_page_size,
        "candidate_duplicate_limit": resources.candidate_duplicate_limit,
        "candidate_search_characters": resources.candidate_search_characters,
    }
    parser = definition_digest(
        parser_definition(resources.max_pdf_pages, resources.max_text_characters)
    )
    return api, limits, parser


def refresh_main(label: str, now: datetime) -> int:
    """--refresh-consent: never reads or writes demo.json."""
    from scripts.dev_seed import CVS, synthetic_cv

    path = refresh_path(label)
    state = start_refresh(read_state(path), label, now)
    seed_path = STATE / "seed.json"
    if not seed_path.exists():
        raise SystemExit("DEV_SEED_MISSING: .local/dev/seed.json; run scripts.dev_seed first")
    api, limits, parser = connect()
    try:
        seeder = Seeder(api, state, lambda value: write_state(value, path), limits, parser=parser)
        refreshed = refresh_dev_seed(seeder, seed_path, now, lambda i: synthetic_cv(CVS[i]))
    finally:
        api.logout()
    backup = STATE / f"seed.before-refresh-{now.strftime('%Y%m%d-%H%M%S')}.json"
    backup.write_bytes(seed_path.read_bytes())
    seed_path.write_text(json.dumps(refreshed, indent=2) + "\n", encoding="utf-8")
    print(f"DEV_SEED_REFRESHED: consent until {state['consent_expires_at']}")
    return 0


def utf8_output() -> None:
    """Vietnamese names must print on a Windows console whose code page is cp1252."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")


def main(argv: list[str] | None = None) -> int:
    utf8_output()
    arguments = parse_arguments(argv)
    now = datetime.now(UTC)
    if arguments.refresh_consent:
        return refresh_main(arguments.label, now)
    if arguments.accounts:
        api, _, _ = connect()
        try:
            created = demo_accounts(api, arguments.label)
        finally:
            api.logout()
        logins = ", ".join(f"{item['login_name']} ({item['role']})" for item in created)
        print(f"DEMO_ACCOUNTS_READY: {logins}; passwords in {ACCOUNTS.as_posix()}")
        return 0
    existing = read_state()
    if arguments.status:
        if existing is None or existing["label"] != arguments.label:
            raise SystemExit("DEMO_STATE_MISSING: no demo.json for this label")
        print("\n".join(summary(existing, now)))
        return 0
    state = start_state(existing, arguments.label, arguments.renew_candidates, now)
    if existing is not None and state is not existing:
        archive = STATE / f"demo.{existing['label']}.json"
        archive.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + "\n", "utf-8")
    fixture = json.loads(guard(FIXTURE).read_text(encoding="utf-8"))
    manifest = load_manifest(arguments.pdfs)
    api, limits, parser = connect()
    try:
        seeder = Seeder(api, state, write_state, limits, parser=parser)
        seeder.seed(fixture, manifest, arguments.pdfs)
        print("DEMO_SEEDED: " + str(DEMO_STATE.as_posix()), flush=True)
        if arguments.run_ai:
            failed = seeder.run_ai(arguments.ai_timeout)
            if failed:
                print("DEMO_AI_FAILED: " + ", ".join(failed), file=sys.stderr)
                return 1
        print("\n".join(summary(state, datetime.now(UTC))))
        return 0
    finally:
        # Free the session: the policy limits how many one account may hold.
        api.logout()


if __name__ == "__main__":
    raise SystemExit(main())
