"""Sanitize untrusted single-line fields and Markdown READMEs fetched from GitHub."""

from __future__ import annotations

import codecs
import re
import unicodedata

README_CHARACTERS = 3000

_DROPPED_UNICODE_CATEGORIES = frozenset({"Cc", "Cs", "Co"})
# Assigned non-Cf Unicode Default_Ignorable_Code_Point characters (CGJ, variation selectors,
# Hangul and Khmer invisible fillers). Narrower than Mn so combining diacritics survive NFC.
INVISIBLE_CHARS = frozenset(
    {
        "\u034f",
        "\u115f",
        "\u1160",
        "\u17b4",
        "\u17b5",
        "\u180b",
        "\u180c",
        "\u180d",
        "\u180f",
        "\u3164",
        "\uffa0",
        *(chr(code) for code in range(0xFE00, 0xFE10)),
    }
)
_LINE_BREAKS = str.maketrans(
    {
        "\r": "\n",
        "\x0b": "\n",
        "\x0c": "\n",
        "\x85": "\n",
        "\u2028": "\n",
        "\u2029": "\n",
    }
)
_WHITESPACE_RE = re.compile(r"\s+")
_HORIZONTAL_SPACE_RE = re.compile(r"[^\S\n]+")
_CODE_FENCE_RE = re.compile(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$")
_ATX_HEADING_RE = re.compile(r"^#{1,6}(?: |$)")
# CommonMark thematic breaks (---, ***, ___) and Setext heading underlines (===, ---).
_RULE_LINE_RE = re.compile(r"^(?:-(?: ?-){2,}|\*(?: ?\*){2,}|_(?: ?_){2,}|={2,})$")
# What a README shows as plain text; the result only feeds AI 1 and is never rendered. An
# unclosed comment, script or style runs to the end, as in a browser. No pattern may cross the
# character that opens it, so each one stays linear on a hostile README.
_HTML_HIDDEN_RE = re.compile(
    r"<!--.*?(?:-->|\Z)|<(script|style)\b.*?(?:</\1\s*>|\Z)", re.IGNORECASE | re.DOTALL
)
_BLOCK_TAG_RE = re.compile(
    r"</?(?:article|aside|blockquote|br|caption|center|dd|details|div|dl|dt|figcaption|figure"
    r"|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th"
    r"|thead|tr|ul)\b[^<>]*>",
    re.IGNORECASE,
)
_TAG_RE = re.compile(r"</?[A-Za-z][^<>]*>")
_MD_TARGET = r"(?:\([^()\n]*\)|\[[^\[\]\n]*\])"
_MD_IMAGE_RE = re.compile(r"!\[[^\[\]\n]*\]" + _MD_TARGET)
# `rows[0][1]` is code, not a link: a link does not follow a word character.
_MD_LINK_RE = re.compile(r"(?<!\w)\[([^\[\]\n]*)\]" + _MD_TARGET)
_MD_REFERENCE_RE = re.compile(r"(?m)^[ \t]{0,3}\[[^\[\]\n]+\]:[ \t]+\S.*$")


def is_invisible(char: str) -> bool:
    """True for Cf format characters and non-Cf Unicode Default_Ignorable_Code_Point chars."""
    code = ord(char)
    return (
        unicodedata.category(char) == "Cf"
        or char in INVISIBLE_CHARS
        or code == 0x2065
        or 0xFFF0 <= code <= 0xFFF8
        or 0xE0000 <= code <= 0xE0FFF
    )


def strip_invisible(text: str) -> str:
    """Remove Cf format characters and non-Cf Unicode default-ignorable characters."""
    return "".join(char for char in text if not is_invisible(char))


def _keep_char(char: str) -> bool:
    if char in "\n\t":
        return True
    return unicodedata.category(char) not in _DROPPED_UNICODE_CATEGORIES and not is_invisible(char)


def _strip_unsafe(text: str) -> str:
    """Normalize line breaks, drop unsafe or invisible Unicode characters and return NFC text."""
    unix_lines = text.replace("\r\n", "\n").translate(_LINE_BREAKS)
    kept = "".join(char for char in unix_lines if _keep_char(char))
    return unicodedata.normalize("NFC", kept)


def _strip_code_fences(text: str) -> str:
    """Drop CommonMark fenced code blocks (backtick or tilde fences)."""
    kept_lines: list[str] = []
    open_fence = ""
    for line in text.split("\n"):
        match = _CODE_FENCE_RE.match(line)
        if not open_fence:
            if match is not None:
                marker = match.group(1)
                info = match.group(2)
                if not (marker[0] == "`" and "`" in info):
                    open_fence = marker
                    # Separate text before and after a stripped code block into distinct paragraphs.
                    kept_lines.append("")
                    continue
            kept_lines.append(line)
        elif (
            match is not None
            and not match.group(2).strip()
            and match.group(1).startswith(open_fence)
        ):
            open_fence = ""
    return "\n".join(kept_lines)


def _strip_markup(text: str) -> str:
    """Drop HTML, Markdown images and link addresses, keeping the words between them."""
    visible = _HTML_HIDDEN_RE.sub("", text)
    # Use a blank line so block-level HTML boundaries stay distinct paragraphs for quote checks.
    without_tags = _TAG_RE.sub("", _BLOCK_TAG_RE.sub("\n\n", visible))
    without_images = _MD_IMAGE_RE.sub("", without_tags)
    return _MD_REFERENCE_RE.sub("", _MD_LINK_RE.sub(r"\1", without_images))


def clean_field(value: str | None, max_characters: int) -> str | None:
    """Normalize a single-line GitHub text field and cap its length; blank becomes None."""
    if value is None or max_characters <= 0:
        return None
    collapsed = _WHITESPACE_RE.sub(" ", _strip_unsafe(value)).strip()
    return collapsed[:max_characters].rstrip() or None


def clean_readme(
    raw: bytes,
    *,
    truncated: bool = False,
    max_characters: int = README_CHARACTERS,
) -> str | None:
    """Decode and strip code fences, HTML and Markdown from a README, capping at line ends."""
    if max_characters <= 0:
        return None
    decoder = codecs.getincrementaldecoder("utf-8")("replace")
    decoded = decoder.decode(raw, final=not truncated)
    without_fences = _strip_code_fences(_strip_unsafe(decoded))
    plain_text = unicodedata.normalize("NFC", _strip_markup(without_fences))

    parts: list[str] = []
    total_length = 0
    blank_pending = False
    for raw_line in plain_text.split("\n"):
        line = _HORIZONTAL_SPACE_RE.sub(" ", raw_line).strip()
        if not line or _RULE_LINE_RE.match(line):
            if parts:
                blank_pending = True
            continue
        is_heading = _ATX_HEADING_RE.match(line) is not None
        separator = "" if not parts else ("\n\n" if blank_pending or is_heading else "\n")
        added = len(separator) + len(line)
        if total_length + added > max_characters:
            if not parts:
                clipped = line[:max_characters].rstrip()
                if clipped:
                    parts.append(clipped)
            break
        if separator:
            parts.append(separator)
        parts.append(line)
        total_length += added
        blank_pending = is_heading
    return "".join(parts) or None
