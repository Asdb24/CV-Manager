"""Rule-based CV link scanner, subprocess bounds, contract parity and unchanged AI input."""

from __future__ import annotations

import time
from collections.abc import Sequence
from io import BytesIO
from typing import Literal, get_args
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
    normalized_url,
    run_link_scan,
)
from cv_worker.pdf_extract import ExtractionError, parser_definition
from cv_worker.pdf_normalization import normalize_pdf_pages
from cv_worker.pdf_text import Page, extract_pdf_text
from pdf_extraction_samples import text_pdf
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, DictionaryObject, NameObject, NumberObject, TextStringObject


def _page(
    number: int,
    text: str,
    state: Literal["extracted", "textless", "omitted"] = "extracted",
    reason: str | None = None,
) -> Page:
    if state == "extracted":
        return Page(page=number, state="extracted", text=text, reason=None)
    if state == "textless":
        return Page(page=number, state="textless", text=text, reason=reason or "NO_TEXT_LAYER")
    return Page(page=number, state="omitted", text=text, reason=reason or "PAGE_LIMIT")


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
        unread_pages=0,
    )

    no_links = text_pdf([("Kỹ năng", "Python; PostgreSQL")])
    empty = run_link_scan(no_links, max_pages=10, max_characters=50_000, timeout_ms=15_000)
    assert empty == CvLinks(links=[], omitted=0, unread_pages=0)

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


@pytest.mark.parametrize(
    "address",
    [
        "http://127.0x.0x.0x1:8127/",
        "http://0x7f.0x.0x1/",
        "http://0177.0x.0x1/",
        "http://192.168.0x.0x1/",
        "http://0x.0x.0x.0x/",
        "http://127.0x.0x1/",
        "127.0x.0x.0x1/cv",
        "http://0/",
        "http://4294967295/",
        "http://0x7f000001/",
        "http://0X7F.0.0.1/",
        "http://0177.0.0.1/",
        "http://127.1/",
        "http://[::ffff:127.0.0.1]/",
        "http://[fe80::1%25eth0]/",
        "http://127\u30020\u30020\u30021/",
        "http://\uff11\uff12\uff17\uff0e\uff10\uff0e\uff10\uff0e\uff11/",
    ],
)
def test_whatwg_ip_obfuscations_rejected(address: str) -> None:
    assert normalized_url(address) is None


def test_hex_looking_domain_allowed() -> None:
    assert normalized_url("https://0x7f.com/x") == "https://0x7f.com/x"


def test_strip_trailing_regex_and_prefix_check_stay_linear() -> None:
    for closing in (")", "]"):
        start = time.monotonic()
        found = find_links([_page(1, "https://a.co/" + closing * 50_000)], [])
        assert time.monotonic() - start < 3
        assert [item.url for item in found.links] == ["https://a.co/"]

    start = time.monotonic()
    dotted = find_links([_page(1, "a." * 50_000 + "github.com.evil.example")], [])
    assert time.monotonic() - start < 3
    assert dotted.links == []

    start = time.monotonic()
    same_line = find_links(
        [_page(1, "https://a.co/x " * 30_000 + "\nend")],
        [(1, "https://a.co/x/1")],
    )
    assert time.monotonic() - start < 3
    assert {item.url for item in same_line.links} == {"https://a.co/x", "https://a.co/x/1"}

    many_annots = [(1, f"https://a.co/x/{i:04d}") for i in range(5_000)]
    many_lines = ("https://a.co/x\n" + "z " * 200 + "\n") * 1_000
    start = time.monotonic()
    bounded = find_links([_page(1, many_lines)], many_annots)
    assert time.monotonic() - start < 3
    assert len(bounded.links) == MAX_LINKS


def test_invisible_chars_and_pua_icons_preserve_links() -> None:
    text = (
        "https://demo.vercel.app\uf08e "
        "github.com/ung-vien-mau\uf08clinkedin.com/in/ung-vien-mau "
        "https://github.com/\u200bung-vien-hai "
        "https://example.com/du\u00adan"
    )
    found = find_links(
        [_page(1, text)],
        [(1, "https://linkedin.com/in/ung-vien-ba\u200b")],
    )
    assert {item.url for item in found.links} == {
        "https://demo.vercel.app",
        "https://github.com/ung-vien-mau",
        "https://linkedin.com/in/ung-vien-mau",
        "https://github.com/ung-vien-hai",
        "https://example.com/duan",
        "https://linkedin.com/in/ung-vien-ba",
    }

    for bidi in (
        "https://example.com/\u202efdp.exe",
        "https://\u2066github.com\u2069/ung-vien-mau",
        "https://example.com/\u202bcv",
    ):
        assert normalized_url(bidi) is None


def test_smart_quotes_bullets_dashes_and_balanced_brackets() -> None:
    text = (
        "\u201chttps://github.com/ung-vien-mau\u201d "
        "\u201chttps://demo-mau.vercel.app\u201d "
        "\u2018www.example.com\u2019 "
        "\u300chttps://example.com/cv\u300d "
        "github.com/ung-vien-hai\u2022linkedin.com/in/ung-vien-hai "
        "https://github.com/ung-vien-ba\u2013D\u1ef1-\u00e1n "
        "[https://example.com/arr[0]]"
    )
    found = find_links([_page(1, text)], [])
    by_url = {item.url: item for item in found.links}
    assert by_url["https://github.com/ung-vien-mau"].account == "ung-vien-mau"
    assert by_url["https://github.com/ung-vien-hai"].account == "ung-vien-hai"
    assert by_url["https://github.com/ung-vien-ba"].account == "ung-vien-ba"
    assert {
        "https://linkedin.com/in/ung-vien-hai",
        "https://demo-mau.vercel.app",
        "https://www.example.com",
        "https://example.com/cv",
        "https://example.com/arr[0]",
    }.issubset(by_url)


@pytest.mark.parametrize(
    "snippet",
    [
        "github.com@evil.example/user",
        "github.com:443@evil.example/user",
        "alice.github.io@company.com",
        "team.linkedin.com@example.com",
        "github.com.\u0440\u0444/attacker",
        "github.com.\u00f4ng.vn/attacker",
        "alice.github.io.\u0440\u0444/attacker",
        "alice.github.io:@evil.com",
        "alice.github.io\u2024evil.com",
        "alice.github.io..evil.com",
        "github.com:999999/x",
        "github.com:notaport/x",
        "evil.example?redirect=github.com/attacker",
        "evil.example#github.com/attacker",
        "evil.example?github.com/attacker",
        "javascript:github.com/attacker",
        "-javascript:github.com/attacker",
        "mailto:github.com/attacker",
        "https:github.com/attacker",
        "data:text/html,github.com/attacker",
        "Link:data:text/html,github.com/attacker",
        "file:///github.com/attacker",
        "URL:file:///https://github.com/attacker",
        "ftp://github.com/attacker",
        r"C:\projects\github.com",
        r"\\server\github.com\share",
        "Kinh nghiệm GitHub.com và Bitbucket.org",
    ],
)
def test_text_link_boundary_spoofing_and_bare_host_mentions_rejected(snippet: str) -> None:
    assert find_links([_page(1, snippet)], []).links == []


def test_adjacent_delimited_links_and_contact_labels_preserved() -> None:
    for snippet, expected in (
        ("GitHub:github.com/ung-vien-mau", {"https://github.com/ung-vien-mau"}),
        (
            "<https://github.com/ung-vien-mau><https://linkedin.com/in/ung-vien-mau>",
            {"https://github.com/ung-vien-mau", "https://linkedin.com/in/ung-vien-mau"},
        ),
        (
            '"https://example.com","https://github.com/ung-vien-mau"',
            {"https://example.com", "https://github.com/ung-vien-mau"},
        ),
        (
            "Tel:+84901234567,https://github.com/ung-vien-mau",
            {"https://github.com/ung-vien-mau"},
        ),
        (
            "mailto:an@example.com;https://github.com/ung-vien-mau",
            {"https://github.com/ung-vien-mau"},
        ),
    ):
        found = find_links([_page(1, snippet)], [])
        assert {item.url for item in found.links} == expected


def test_non_default_ports_not_classified_as_github_or_linkedin() -> None:
    for url in (
        "https://github.com:8443/ung-vien-mau",
        "http://github.com:8080/ung-vien-mau",
        "https://linkedin.com:8443/in/ung-vien-mau",
    ):
        found = find_links([_page(1, url)], [])
        assert [(item.kind, item.account) for item in found.links] == [("web", None)]
        assert github_account(url) is None

    assert github_account("https://github.com:443/ung-vien-mau") == "ung-vien-mau"
    assert github_account("http://github.com:80/ung-vien-mau") == "ung-vien-mau"


def test_fake_dots_homoglyphs_and_control_percent_escapes() -> None:
    homoglyphs = (
        "https://g\u0456thub.com/ung-vien-mau",
        "https://githu\u042c.com/ung-vien-mau",
    )
    found = find_links([_page(1, " ".join(homoglyphs))], [])
    assert len(found.links) == len(homoglyphs)
    assert all(
        item.url.isascii() and "xn--" in item.url and item.kind == "web" and item.account is None
        for item in found.links
    )

    for bad in (
        "https://github\u2024com/ung-vien-mau",
        "https://github\u3002com/ung-vien-mau",
        "https://github\uff0ecom/ung-vien-mau",
        "https://example.com/a%00b",
        "https://example.com/a%0d%0ab",
        "https://example.com/a%0Ab",
    ):
        assert normalized_url(bad) is None


def test_vietnamese_nfc_nfd_percent_case_tight_prefixes_and_github_users() -> None:
    nfd_path = "https://example.com/ho\u0302\u0300-so\u031b"
    nfc_path = "https://example.com/h\u1ed3-s\u01a1"
    lower_pct = "https://www.linkedin.com/in/nguy%e1%bb%85n-v%c4%83n-a/"
    raw_vn = "https://www.linkedin.com/in/nguy\u1ec5n-v\u0103n-a/"
    found = find_links(
        [_page(1, f"{nfc_path} {raw_vn}")],
        [(1, nfd_path), (1, lower_pct)],
    )
    assert {item.url for item in found.links} == {
        "https://example.com/h%E1%BB%93-s%C6%A1",
        "https://www.linkedin.com/in/nguy%E1%BB%85n-v%C4%83n-a/",
    }

    tight = find_links(
        [_page(1, "-https://github.com/ung-vien-mau Portfolio/https://demo.vercel.app")],
        [],
    )
    assert {item.url for item in tight.links} == {
        "https://github.com/ung-vien-mau",
        "https://demo.vercel.app",
    }

    for reserved in ("users", "advisories", "codespaces", "copilot", "discussions", "education"):
        assert github_account(f"https://github.com/{reserved}/ung-vien-mau") is None


def test_truncated_end_of_line_text_prefix_dropped_without_joining_lines() -> None:
    wrapped_gh = find_links(
        [_page(1, "https://github.com/nguyenvan\nanh/cv-app")],
        [(1, "https://github.com/nguyenvananh/cv-app")],
    )
    assert [(item.url, item.account) for item in wrapped_gh.links] == [
        ("https://github.com/nguyenvananh/cv-app", "nguyenvananh"),
    ]

    wrapped_li = find_links(
        [_page(1, "https://www.linkedin.com/in/nguyen-van-\nanh-a1b2c3/")],
        [(1, "https://www.linkedin.com/in/nguyen-van-anh-a1b2c3/")],
    )
    assert [item.url for item in wrapped_li.links] == [
        "https://www.linkedin.com/in/nguyen-van-anh-a1b2c3/",
    ]

    wrapped_hash = find_links(
        [_page(1, "https://example.com/cv#\nprojects")],
        [(1, "https://example.com/cv#projects")],
    )
    assert [item.url for item in wrapped_hash.links] == ["https://example.com/cv#projects"]

    wrapped_three = find_links(
        [_page(1, "https://example.com/very-long-\nproject-name-\n2026")],
        [(1, "https://example.com/very-long-project-name-2026")],
    )
    assert [item.url for item in wrapped_three.links] == [
        "https://example.com/very-long-project-name-2026",
    ]

    # Distinct profile link at end of header line is kept when next line is unrelated text,
    # even when a later word or short heading resembles a repo slug on the same page.
    for text, target, expected in (
        (
            "GitHub: github.com/nguyenvananh\nKinh nghiệm làm việc",
            "https://github.com/nguyenvananh/cv-app",
            ["https://github.com/nguyenvananh/cv-app", "https://github.com/nguyenvananh"],
        ),
        (
            "GitHub: https://github.com/nguyenvanan/\nKỹ sư phát triển ứng dụng web",
            "https://github.com/nguyenvanan/web",
            ["https://github.com/nguyenvanan/web", "https://github.com/nguyenvanan/"],
        ),
        (
            "https://github.com/nguyenvanan/\nCV\nKinh nghiệm",
            "https://github.com/nguyenvanan/cv-manager",
            ["https://github.com/nguyenvanan/cv-manager", "https://github.com/nguyenvanan/"],
        ),
    ):
        distinct = find_links([_page(1, text)], [(1, target)])
        assert [item.url for item in distinct.links] == expected

    # Lone surrogate on the following line does not raise when find_links is called directly.
    surrogate = find_links([_page(1, "https://a.co/x\n\ud800")], [(1, "https://a.co/x/y")])
    assert {item.url for item in surrogate.links} == {"https://a.co/x", "https://a.co/x/y"}

    # Plain-text-only line wraps are not auto-joined.
    plain_only = find_links(
        [_page(1, "https://github.com/ung-vien-mau/\ndu-an-quan-ly-ban-hang")],
        [],
    )
    assert [item.url for item in plain_only.links] == ["https://github.com/ung-vien-mau/"]


def test_unread_pages_counts_only_unreadable_pages_within_limit() -> None:
    pages = [
        _page(1, "https://github.com/ung-vien-mau"),
        _page(2, "", state="textless", reason="NO_TEXT_LAYER"),
        _page(3, "", state="omitted", reason="FORM_LAYOUT_UNSUPPORTED"),
        _page(4, "", state="omitted", reason="TEXT_VISIBILITY_UNCERTAIN"),
        _page(5, "", state="omitted", reason="TEXT_LIMIT"),
        _page(6, "", state="omitted", reason="PAGE_LIMIT"),
    ]
    found = find_links(pages, [(3, "https://example.com/clickable-on-unread-page")])
    assert found.unread_pages == 4
    assert {item.url for item in found.links} == {
        "https://github.com/ung-vien-mau",
        "https://example.com/clickable-on-unread-page",
    }

    three_pages = text_pdf(
        [
            ("Trang 1 github.com/ung-vien-mau " + "a" * 40,),
            ("Trang 2 " + "b" * 80,),
            ("Trang 3",),
        ]
    )
    scanned = run_link_scan(three_pages, max_pages=2, max_characters=100, timeout_ms=15_000)
    assert scanned.unread_pages == 1
    assert [item.url for item in scanned.links] == ["https://github.com/ung-vien-mau"]
