"""Fill the development database with one synthetic recruitment, through the real API.

    uv run python -m scripts.dev_seed

Needs `scripts.dev_stack` running. Logs in with `.local/dev/admin.json`, then creates
policies, a company, a position with an approved JD and a three-criterion rubric, two
candidates with their applications, and one synthetic CV PDF each, already extracted.
Runs once; the result is recorded in `.local/dev/seed.json`. Every value is synthetic.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
from cv_foundation.settings import Settings
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / ".local/dev"
MARK = "SYNTHETIC"


class Api:
    def __init__(self, origin: str, timeout_seconds: float) -> None:
        self.client = httpx.Client(base_url=origin, timeout=timeout_seconds)
        self.token = ""

    def call(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        headers = {"Idempotency-Key": str(uuid4())}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        response = self.client.request(method, path, json=body, headers=headers)
        if response.status_code >= 400:
            raise SystemExit(f"{method} {path}: {response.status_code} {response.json()}")
        return response.json()

    def put_pdf(self, path: str, data: bytes) -> Any:
        response = self.client.put(
            path,
            content=data,
            headers={"Authorization": "Bearer " + self.token, "Content-Type": "application/pdf"},
        )
        if response.status_code >= 400:
            raise SystemExit(f"PUT {path}: {response.status_code} {response.json()}")
        return response.json()

    def login(self, instance: str, login: str, password: str) -> dict[str, Any]:
        self.token = ""
        session: dict[str, Any] = self.call(
            "POST",
            "/auth/v1/login",
            {"instance_id": instance, "login_name": login, "password": password},
        )
        self.token = str(session["token"])
        return session


def policies(settings: Settings) -> dict[str, dict[str, Any]]:
    resources = settings.resources
    return {
        "source": {"candidate_source_kinds": ["staff_entry", "candidate_provided", "referral"]},
        "consent": {"candidate_consent_required": True},
        "retention": {
            "retention_seconds": 7 * 24 * 3600,  # the contract maximum
            "candidate_restore_allowed": True,
            "candidate_data_classes": ["contact", "source_assertion", "consent", "history"],
        },
        "erasure": {"candidate_erasure_allowed": True},
        "resource": {
            "contact_max_characters": 2000,
            "public_submission_quota": resources.public_submission_quota,
            "max_pdf_bytes": resources.max_pdf_bytes,
            "candidate_max_page_size": resources.candidate_max_page_size,
            "candidate_duplicate_limit": resources.candidate_duplicate_limit,
            "candidate_search_characters": resources.candidate_search_characters,
        },
    }


# Synthetic CVs. Headings are the ones the Phase 15 parser recognizes.
CVS = [
    [
        "Skills",
        "Python, SQL, Git",
        "Experience",
        "3 years Python developer",
        "2 years PostgreSQL",
        "Education",
        "Bachelor of Computer Science",
    ],
    [
        "Skills",
        "Excel, Python",
        "Experience",
        "1 year Python",
        "Education",
        "Diploma in Accounting",
    ],
]


def synthetic_cv(lines: list[str]) -> bytes:
    """A one-page text PDF; ASCII only so the built-in Helvetica can show it."""
    writer = PdfWriter()
    page = writer.add_blank_page(width=420, height=420)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
    )
    text = b") Tj 0 -22 Td (".join(line.encode("ascii") for line in lines)
    content = DecodedStreamObject()
    content.set_data(b"BT /F1 13 Tf 30 380 Td (" + text + b") Tj ET")
    page[NameObject("/Contents")] = writer._add_object(content)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def upload_cv(api: Api, candidate: str, lines: list[str]) -> None:
    """Upload through the staff API and run the extraction, as staff would."""
    data = synthetic_cv(lines)
    base = f"/staff/v1/candidates/{candidate}/pdfs"
    key = str(uuid4())
    api.client.post(
        base + "/uploads?revision=1",
        headers={"Authorization": "Bearer " + api.token, "Idempotency-Key": key},
        json={
            "file_name": "CV tổng hợp.pdf",
            "byte_count": len(data),
            "content_digest": sha256(data).hexdigest(),
            "allow_duplicate": False,
        },
    ).raise_for_status()
    stored = api.put_pdf(f"{base}/uploads/{key}/bytes?revision=1", data)
    api.call("POST", f"{base}/{stored['document_id']}/extraction?revision=1")


def criterion(
    key: str, title: str, weight: str, levels: list[str], source: str, **extra: Any
) -> dict[str, Any]:
    return {
        "key": key,
        "title": title,
        "description": f"{title}, đánh giá theo căn cứ trong CV.",
        "feature_kind": "job_requirement",
        "weight": weight,
        "levels": [
            {"level": index + 1, "description": text, "duration": None}
            for index, text in enumerate(levels)
        ],
        "evidence_requirement": "Trích đoạn CV có công việc cụ thể; thiếu căn cứ là Chưa rõ.",
        "source_ids": [source],
        "mandatory": extra.get("mandatory"),
    }


def rubric(jd: str, source: str) -> dict[str, Any]:
    interval = [
        ("1", "2.5", True, False, "loai"),
        ("2.5", "3.75", True, False, "xem_xet"),
        ("3.75", "5", True, True, "tot"),
    ]
    return {
        "title": "Tiêu chí Lập trình viên Python (tổng hợp)",
        "jd_id": jd,
        "calculation": "ordinal-1-5-unknown-v1",
        "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
        "rounding": "half_up_once_two_decimal_places",
        "criteria": [
            criterion(
                "python",
                "Kinh nghiệm Python",
                "40",
                [
                    "Chỉ liệt kê Python, không có dự án hay công việc đi kèm.",
                    "Có dự án học tập hoặc cá nhân dùng Python.",
                    "Dưới 2 năm làm việc với Python trong dự án thật.",
                    "2–4 năm Python trong sản phẩm đang chạy.",
                    "Trên 4 năm, có dẫn dắt thiết kế hệ thống Python.",
                ],
                source,
                mandatory={"kind": "minimum_level", "level": 2},
            ),
            criterion(
                "database",
                "Cơ sở dữ liệu",
                "35",
                [
                    "Chỉ nhắc tên hệ quản trị, không có công việc cụ thể.",
                    "Viết truy vấn cơ bản trong bài tập.",
                    "Thiết kế bảng và truy vấn cho một sản phẩm.",
                    "Tối ưu truy vấn, index, migration trong sản phẩm.",
                    "Chịu trách nhiệm dữ liệu của hệ thống lớn.",
                ],
                source,
            ),
            criterion(
                "teamwork",
                "Làm việc nhóm",
                "25",
                [
                    "Không có căn cứ làm việc cùng người khác.",
                    "Làm bài tập nhóm.",
                    "Làm trong nhóm sản phẩm, có review code.",
                    "Hướng dẫn thành viên mới.",
                    "Dẫn dắt nhóm.",
                ],
                source,
            ),
        ],
        "policy": {
            "intervals": [
                {
                    "lower": lower,
                    "upper": upper,
                    "lower_closed": lower_closed,
                    "upper_closed": upper_closed,
                    "recommendation": recommendation,
                }
                for lower, upper, lower_closed, upper_closed, recommendation in interval
            ],
            "mandatory_fail": "loai",
            "mandatory_unknown": "pending",
            "weighted_unknown": "pending",
            "missing_policy": "pending",
            "precedence": "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
        },
        "declared_engine": {
            "profile_reference": "Chấm tay; AI chưa kiểm định",
            "rating_contract": "ordinal-1-5-unknown-v1",
            "execution_state": "unqualified",
        },
    }


def main() -> None:
    marker = STATE / "seed.json"
    if marker.exists():
        raise SystemExit(f"ALREADY_SEEDED: {marker.as_posix()}")
    settings = Settings.model_validate_json((STATE / "api.json").read_bytes())
    admin = json.loads((STATE / "admin.json").read_text(encoding="utf-8"))
    api = Api(settings.network.api_origin, settings.network.request_timeout_ms / 1000)
    instance = api.call("GET", "/auth/v1/instance")["instance_id"]
    api.login(instance, admin["login_name"], admin["password"])
    try:
        seed(api, settings, marker)
    finally:
        # Free the session: the policy limits how many one account may hold.
        api.call("POST", "/auth/v1/logout")


def seed(api: Api, settings: Settings, marker: Path) -> None:
    now = datetime.now(UTC)
    until = (now + timedelta(days=30)).isoformat()
    consent = (now + timedelta(days=6)).isoformat()
    pins: dict[str, str] = {}
    for kind, extra in policies(settings).items():
        body = {
            "kind": kind,
            "version": f"{MARK.lower()}-dev-{uuid4().hex[:8]}",
            "expires_at": until,
            "definition": {
                "synthetic_only": True,
                "production_approval": False,
                "clock": "database-utc",
                "description": f"{MARK} chính sách phát triển, không dùng cho dữ liệu thật",
                "candidate_policy_format": "candidate-role-v2",
                **extra,
            },
        }
        pins[kind + "_policy_id"] = str(api.call("POST", "/staff/v1/policies", body)["policy_id"])

    company = api.call(
        "POST",
        "/staff/v1/companies",
        {"name": "Công ty Phần mềm Mẫu", "office_location": "Hà Nội"},
    )["company"]
    positions = f"/staff/v1/companies/{company['id']}/positions"
    position = api.call("POST", positions, {"title": "Lập trình viên Python"})["position"]
    path = f"{positions}/{position['id']}"
    jd = api.call(
        "POST",
        path + "/jd-versions",
        {
            "expected_revision": position["revision"],
            "content": "Phát triển API bằng Python và PostgreSQL; làm việc trong nhóm có review.",
            "source": f"{MARK} mô tả công việc do nhân viên viết",
            "status": "approved",
            "reference_date": None,
            "previous_jd_id": position["current_jd_id"],
        },
    )
    position = jd["position"]
    source = api.call(
        "POST",
        path + "/job-source-versions",
        {
            "expected_revision": position["revision"],
            "previous_id": None,
            "title": "Yêu cầu năng lực (tổng hợp)",
            "content": "Python, cơ sở dữ liệu quan hệ, làm việc nhóm.",
            "provenance": f"{MARK} nhân viên soạn",
            "license": "Chỉ dùng thử nghiệm",
            "status": "approved",
        },
    )
    definition = rubric(jd["jd"]["id"], source["source"]["id"])
    draft = api.call(
        "POST",
        path + "/rubric-definitions",
        {
            "expected_revision": source["position_revision"],
            "previous_id": None,
            "status": "draft",
            "definition": definition,
            "reviewed_warnings": [],
        },
    )
    api.call(
        "POST",
        path + "/rubric-definitions",
        {
            "expected_revision": draft["position_revision"],
            "previous_id": draft["rubric"]["id"],
            "status": "approved",
            "definition": definition,
            "reviewed_warnings": [f"SEMANTIC_REVIEW:{c['key']}" for c in definition["criteria"]],
        },
    )

    applications = []
    candidates = []
    for (name, email), lines in zip(
        [
            ("Nguyễn Văn Mẫu", "mau.nguyen@example.invalid"),
            ("Trần Thị Thử", "thu.tran@example.invalid"),
        ],
        CVS,
        strict=True,
    ):
        candidate = api.call(
            "POST",
            "/staff/v1/candidates",
            {
                "display_name": name,
                "email": email,
                "phone": None,
                "source_kind": "staff_entry",
                "source_description": f"{MARK} nhân viên nhập",
                **pins,
                "consent_confirmed": True,
                "synthetic": True,
                # Consent may not outlive the retention window.
                "consent_expires_at": consent,
            },
        )["candidate"]
        application = api.call(
            "POST",
            "/staff/v1/applications",
            {"candidate_id": candidate["id"], "position_id": position["id"]},
        )["application"]
        applications.append(application["id"])
        candidates.append(candidate["id"])
        upload_cv(api, candidate["id"], lines)

    marker.write_text(
        json.dumps(
            {
                "company_id": company["id"],
                "position_id": position["id"],
                "applications": applications,
                "candidates": candidates,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"SEEDED: {len(applications)} applications for position {position['id']}", flush=True)


if __name__ == "__main__":
    main()
