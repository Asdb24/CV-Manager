"""Synthetic, text-layer recruiting samples with an explicit PDF Unicode CMap."""

from io import BytesIO

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

SAMPLES = {
    "it": ("Python; chưa từng SQL", "03/04/2021 – 05/06/2023"),
    "finance": ("Báo cáo tài chính; chưa rõ đối soát", "2020-2022"),
    "sales": ("CRM; no business development", "2020-02 – 2022-04"),
    "hr": ("Tuyển dụng; chưa từng tính lương", "2020 – hiện tại"),
    "marketing": ("SEO; not campaign management", "2020-02-28 – 2020-03-01"),
    "engineering": ("CAD; chưa rõ kiểm soát chất lượng", "2018 – 2020"),
}

EXPECTED = {
    "it": (("python", "asserted"), ("sql", "negated")),
    "finance": (("financial_reporting", "asserted"), ("account_reconciliation", "unknown")),
    "sales": (
        ("customer_relationship_management", "asserted"),
        ("business_development", "negated"),
    ),
    "hr": (("recruitment", "asserted"), ("payroll", "negated")),
    "marketing": (("search_optimization", "asserted"), ("campaign_management", "negated")),
    "engineering": (("computer_aided_design", "asserted"), ("quality_control", "unknown")),
}


def text_pdf(pages: list[tuple[str, ...]], *, alternate: bool = False) -> bytes:
    """Create visible text runs with deterministic coordinates and no external font asset."""
    writer = PdfWriter()
    encoded = {chr(code): code for code in range(32, 127)}
    other = sorted({char for page in pages for line in page for char in line} - set(encoded))
    assert len(other) <= 128
    encoded.update(zip(other, range(128, 256), strict=False))
    cmap = DecodedStreamObject()
    mappings = "".join(
        f"<{code:02x}> <{char.encode('utf-16-be').hex()}>\n" for char, code in encoded.items()
    )
    blocks = mappings.splitlines()
    cmap.set_data(
        (
            "begincmap\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n"
            + "".join(
                f"{len(part)} beginbfchar\n" + "\n".join(part) + "\nendbfchar\n"
                for start in range(0, len(blocks), 100)
                if (part := blocks[start : start + 100])
            )
            + "endcmap\n"
        ).encode("ascii")
    )
    cmap_reference = writer._add_object(cmap)
    for lines in pages:
        # Viewers clip text at the page edge, so a page is wide enough for its longest
        # line: Courier at 11 points advances 6.6 points per character.
        longest = max((len(line) for line in lines), default=0)
        page = writer.add_blank_page(width=max(720, 150 + 7 * longest), height=800)
        if not lines:
            continue
        page[NameObject("/Resources")] = DictionaryObject(
            {
                NameObject("/Font"): DictionaryObject(
                    {
                        NameObject("/F1"): DictionaryObject(
                            {
                                NameObject("/Type"): NameObject("/Font"),
                                NameObject("/Subtype"): NameObject("/Type1"),
                                NameObject("/BaseFont"): NameObject("/Courier"),
                                NameObject("/ToUnicode"): cmap_reference,
                            }
                        ),
                    }
                ),
            }
        )
        content = DecodedStreamObject()
        runs = [
            f"BT /F1 11 Tf 1 0 0 1 {110 if alternate else 30} {750 - index * 22} Tm "
            f"<{bytes(encoded[char] for char in line).hex()}> Tj ET"
            for index, line in enumerate(lines)
        ]
        content.set_data("\n".join(reversed(runs) if alternate else runs).encode("ascii"))
        page[NameObject("/Contents")] = writer._add_object(content)
    buffer = BytesIO()
    writer.write(buffer)
    return buffer.getvalue()
