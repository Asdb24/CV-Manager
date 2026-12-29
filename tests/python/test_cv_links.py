"""Rule-based CV link scanner, subprocess bounds, contract parity and unchanged AI input."""

from __future__ import annotations

from collections.abc import Sequence
from io import BytesIO
from typing import get_args
from urllib.parse import unquote

import pytest
from cv_api.pdf_validation import MAX_LINK_CHARACTERS
from cv_foundation.link_contracts import CvLinkItem, CvLinkKind, CvLinksReport
from cv_worker.cv_links import (
    BARE_HOSTS,
    BARE_SUFFIXES,
    GITHUB_PAGES,
    MAX_LINKS,
    CvLink,
    CvLinks,
    LinkKind,
    find_links,
    github_account,
    link_targets,
    normalized_url,
    run_link_scan,
)
from cv_worker.pdf_extract import ExtractionError, parser_definition
from cv_worker.pdf_normalization import normalize_pdf_pages
from cv_worker.pdf_text import Page, extract_pdf_text
from pdf_extraction_samples import text_pdf
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, DictionaryObject, NameObject, NumberObject, TextStringObject


def _page(number: int, text: str, state: str = "extracted") -> Page:
    if state == "extracted":
        return Page(page=number, state="extracted", text=text, reason=None)
    if state == "textless":
        return Page(page=number, state="textless", text=text, reason="NO_TEXT_LAYER")
    return Page(page=number, state="omitted", text=text, reason="PAGE_LIMIT")


def _attach_links(data: bytes, annotations: Sequence[tuple[int, str]]) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(BytesIO(data)))
    grouped: dict[int, list[str]] = {}
    for page_number, uri in annotations:
        grouped.setdefault(page_number, []).append(uri)
    for page_number, uris in grouped.items():
        page = writer.pages[page_number - 1]
        entries = []
        for uri in uris:
            annotation = DictionaryObject(
                {
                    NameObject("/Type"): NameObject("/Annot"),
                    NameObject("/Subtype"): NameObject("/Link"),
                    NameObject("/Rect"): ArrayObject(
                        [NumberObject(value) for value in (30, 700, 220, 720)]
                    ),
                    NameObject("/A"): DictionaryObject(
                        {
                            NameObject("/S"): NameObject("/URI"),
                            NameObject("/URI"): TextStringObject(uri),
                        }
                    ),
                }
            )
            entries.append(writer._add_object(annotation))
        page[NameObject("/Annots")] = ArrayObject(entries)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def test_normalized_url_accepts_valid_addresses() -> None:
    assert normalized_url("github.com/ung-vien-mau") == "https://github.com/ung-vien-mau"
    assert normalized_url("www.example.com/cv") == "https://www.example.com/cv"
    assert normalized_url("example.com:8080/du-an") == "https://example.com:8080/du-an"
    assert (
        normalized_url("HTTPS://GitHub.COM/Ung-Vien-Mau/Du-An")
        == "https://github.com/Ung-Vien-Mau/Du-An"
    )
    assert normalized_url("http://example.com:80/a") == "http://example.com/a"
    assert normalized_url("https://example.com:443/a") == "https://example.com/a"
    assert normalized_url("https://example.com:8443/a") == "https://example.com:8443/a"

    idna_host = "mẫu".encode("idna").decode("ascii")
    assert normalized_url("https://mẫu.example.com/x") == f"https://{idna_host}.example.com/x"

    encoded = normalized_url("https://example.com/hồ%20sơ?tên=mẫu#mục")
    assert encoded is not None
    assert encoded.isascii()
    assert "%20" in encoded and "%2520" not in encoded
    assert unquote(encoded) == "https://example.com/hồ sơ?tên=mẫu#mục"


@pytest.mark.parametrize(
    "address",
    [
        "mailto:ung-vien-mau@example.com",
        "tel:+84900000001",
        "javascript:alert(1)",
        "file:///C:/Windows/win.ini",
        "ftp://example.com/cv.pdf",
        "https://user@example.com/cv",
        "https://user:pass@github.com/ung-vien-mau",
        "https:///khong-co-host",
        "https://intranet/cv",
        "localhost",
        "https://localhost/cv",
        "https://sub.localhost/cv",
        "http://127.0.0.1/cv",
        "https://192.168.1.1/cv",
        "https://[::1]/cv",
        "http://0x7f.0.0.1/cv",
        "http://2130706433/cv",
        "https://example.com:0/x",
        "https://example.com:70000/x",
        "https://example.com:abc/x",
        "https://example.com:/x",
        "https://example.com/co khoang trang",
        r"https://example.com/a\b",
        'https://example.com/a"b',
        "https://example.com/<a>",
        "https://example.com/a^b",
        "https://example.com/a`b",
        "https://example.com/{a}",
        "https://example.com/a|b",
        "https://example.com/\x00",
        "https://example.com/\n",
        "",
        "   ",
        "https://example.com/" + "a" * MAX_LINK_CHARACTERS,
    ],
)
def test_normalized_url_rejects_unsafe_and_malformed_addresses(address: str) -> None:
    assert normalized_url(address) is None


def test_github_account_rules_and_reserved_pages() -> None:
    assert github_account("https://github.com/ung-vien-mau") == "ung-vien-mau"
    assert github_account("https://www.github.com/UngVien01/du-an-mau") == "UngVien01"
    assert github_account("https://github.com/a") == "a"
    max_account = "a" * 39
    assert github_account(f"https://github.com/{max_account}") == max_account

    for invalid in (
        "https://gitlab.com/ung-vien-mau",
        "https://linkedin.com/in/ung-vien-mau",
        "https://github.com/",
        "https://github.com/-dau-gach",
        "https://github.com/cuoi-gach-",
        "https://github.com/hai--gach",
        "https://github.com/" + "a" * 40,
        "https://github.com/ung_vien",
    ):
        assert github_account(invalid) is None

    for reserved in sorted(GITHUB_PAGES):
        assert github_account(f"https://github.com/{reserved}") is None
        assert github_account(f"https://github.com/{reserved.upper()}/sub") is None

    # A reserved GitHub page still appears as a github link with account=None.
    found = find_links([_page(1, "https://github.com/explore https://github.com/orgs/demo")], [])
    assert [(item.kind, item.url, item.account) for item in found.links] == [
        ("github", "https://github.com/explore", None),
        ("github", "https://github.com/orgs/demo", None),
    ]


def test_kind_classification_text_matching_punctuation_and_header() -> None:
    assert BARE_HOSTS == frozenset(
        {"github.com", "gitlab.com", "linkedin.com", "bitbucket.org", "behance.net"}
    )
    assert BARE_SUFFIXES == frozenset({".github.io", ".vercel.app", ".netlify.app"})

    header = (
        "Ứng Viên Mẫu | ung-vien-mau@example.com | +84 900 000 001 | "
        "github.com/ung-vien-mau | vn.linkedin.com/in/ung-vien-mau | ung-vien-mau.github.io"
    )
    body = (
        "Kỹ năng: Node.js, ASP.NET, React.js. "
        "Email giả: ten@github.com, mail@linkedin.com, a@ung-vien-mau.vercel.app. "
        "Không phải link: notgithub.com/x, github.com.evil.example/x, my-github.com/x. "
        "Có dấu câu: (https://example.com/wiki/Python_(lang)). "
        "Thêm: www.example.com/ho-so, http://example.com/gioi-thieu; "
        "gitlab.com/ung-vien-mau, bitbucket.org/ung-vien-mau, behance.net/ung-vien-mau, "
        "demo-mau.vercel.app, blog-mau.netlify.app, https://gist.github.com/ung-vien-mau, "
        "https://notgithub.com/x, https://notlinkedin.com/x!"
    )
    ignored = _page(2, "https://github.com/khong-duoc-doc", state="textless")
    omitted_page = _page(3, "https://example.com/bi-bo-qua", state="omitted")
    found = find_links([_page(1, f"{header}\n{body}"), ignored, omitted_page], [])

    by_url = {item.url: item for item in found.links}
    assert by_url["https://github.com/ung-vien-mau"].kind == "github"
    assert by_url["https://github.com/ung-vien-mau"].account == "ung-vien-mau"
    assert by_url["https://vn.linkedin.com/in/ung-vien-mau"].kind == "linkedin"
    assert by_url["https://ung-vien-mau.github.io"].kind == "web"
    assert by_url["https://gist.github.com/ung-vien-mau"].kind == "web"
    assert by_url["https://notgithub.com/x"].kind == "web"
    assert by_url["https://notlinkedin.com/x"].kind == "web"
    assert by_url["https://example.com/wiki/Python_(lang)"].kind == "web"
    assert by_url["https://www.example.com/ho-so"].kind == "web"
    assert by_url["http://example.com/gioi-thieu"].kind == "web"
    assert by_url["https://gitlab.com/ung-vien-mau"].kind == "web"
    assert by_url["https://bitbucket.org/ung-vien-mau"].kind == "web"
    assert by_url["https://behance.net/ung-vien-mau"].kind == "web"
    assert by_url["https://demo-mau.vercel.app"].kind == "web"
    assert by_url["https://blog-mau.netlify.app"].kind == "web"

    joined = " ".join(by_url)
    for absent in (
        "node.js",
        "asp.net",
        "react.js",
        "ten@github.com",
        "ung-vien-mau.vercel.app",
        "evil.example",
        "my-github.com",
        "khong-duoc-doc",
        "bi-bo-qua",
    ):
        assert absent not in joined.lower()


def test_dedup_ordering_and_max_links_cap() -> None:
    pages = [
        _page(
            1,
            "http://example.com/CV http://example.com/cv "
            "http://www.github.com/Ung-Vien-Mau/Repo/ "
            "https://linkedin.com/in/ung-vien-mau",
        ),
        _page(
            2,
            "https://example.com/CV/ https://github.com/ung-vien-mau/repo "
            "https://github.com/ung-vien-mau/du-an-2 "
            "https://vn.linkedin.com/in/ung-vien-mau-2",
        ),
    ]
    found = find_links(pages, [(2, "https://www.example.com/CV")])
    assert [(item.kind, item.url, item.page) for item in found.links] == [
        ("github", "https://github.com/ung-vien-mau/repo", 1),
        ("github", "https://github.com/ung-vien-mau/du-an-2", 2),
        ("linkedin", "https://linkedin.com/in/ung-vien-mau", 1),
        ("linkedin", "https://vn.linkedin.com/in/ung-vien-mau-2", 2),
        ("web", "https://www.example.com/CV", 1),
        ("web", "http://example.com/cv", 1),
    ]
    assert found.omitted == 0

    total = MAX_LINKS + 5
    many = " ".join(f"https://example.com/link-{index}" for index in range(total))
    capped = find_links([_page(1, many)], [])
    assert len(capped.links) == MAX_LINKS
    assert capped.omitted == 5


def test_run_link_scan_hidden_annotation_empty_and_timeout() -> None:
    base = text_pdf(
        [
            (
                "Ứng Viên Mẫu | vn.linkedin.com/in/ung-vien-mau | ung-vien-mau.github.io",
                "Dự án: Xem mã nguồn",
            )
        ]
    )
    annotated = _attach_links(
        base,
        [
            (1, "https://github.com/ung-vien-mau/du-an-mau"),
            (1, "mailto:ung-vien-mau@example.com"),
        ],
    )
    assert link_targets(annotated) == [
        (1, "https://github.com/ung-vien-mau/du-an-mau"),
        (1, "mailto:ung-vien-mau@example.com"),
    ]
    scanned = run_link_scan(annotated, max_pages=10, max_characters=50_000, timeout_ms=15_000)
    assert scanned == CvLinks(
        links=[
            CvLink(
                kind="github",
                url="https://github.com/ung-vien-mau/du-an-mau",
                page=1,
                account="ung-vien-mau",
            ),
            CvLink(
                kind="linkedin",
                url="https://vn.linkedin.com/in/ung-vien-mau",
                page=1,
                account=None,
            ),
            CvLink(
                kind="web",
                url="https://ung-vien-mau.github.io",
                page=1,
                account=None,
            ),
        ],
        omitted=0,
    )

    no_links = text_pdf([("Kỹ năng", "Python; PostgreSQL")])
    empty = run_link_scan(no_links, max_pages=10, max_characters=50_000, timeout_ms=15_000)
    assert empty == CvLinks(links=[], omitted=0)

    with pytest.raises(ExtractionError, match="^EXTRACTION_PDF_INVALID$"):
        run_link_scan(
            b"%PDF-1.7\ninvalid\n%%EOF",
            max_pages=10,
            max_characters=50_000,
            timeout_ms=15_000,
        )

    with pytest.raises(ExtractionError, match="^EXTRACTION_TIMEOUT$"):
        run_link_scan(annotated, max_pages=10, max_characters=50_000, timeout_ms=1)


def test_foundation_contract_matches_worker_and_parser_definition_excludes_cv_links() -> None:
    assert get_args(CvLinkKind) == get_args(LinkKind)
    assert set(CvLinkItem.model_fields) == set(CvLink.model_fields)
    assert set(CvLinksReport.model_fields) == set(CvLinks.model_fields) | {"document_id"}

    definition = parser_definition(100, 500_000)
    source = definition["source"]
    assert isinstance(source, dict)
    assert not any("cv_links" in name for name in source)


def test_link_annotations_do_not_change_ai_input_text() -> None:
    without_links = text_pdf(
        [
            (
                "Kỹ năng",
                "Python; PostgreSQL",
                "Kinh nghiệm",
                "2021 – 2024: Kỹ sư phần mềm",
                "Dự án: Xem mã nguồn",
            )
        ]
    )
    with_links = _attach_links(
        without_links,
        [
            (1, "https://github.com/ung-vien-mau/du-an-mau"),
            (1, "https://www.linkedin.com/in/ung-vien-mau"),
            (1, "mailto:ung-vien-mau@example.com"),
        ],
    )
    pages_plain = extract_pdf_text(without_links, max_pages=10, max_text_characters=50_000)
    pages_linked = extract_pdf_text(with_links, max_pages=10, max_text_characters=50_000)
    assert pages_plain == pages_linked

    digest = "0" * 64
    norm_plain = normalize_pdf_pages(pages_plain, content_digest=digest)
    norm_linked = normalize_pdf_pages(pages_linked, content_digest=digest)
    assert norm_plain == norm_linked
