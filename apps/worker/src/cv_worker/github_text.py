"""Sanitize untrusted single-line fields and Markdown READMEs fetched from GitHub."""

from __future__ import annotations

import codecs
import re
import unicodedata

README_CHARACTERS = 3000

_DROPPED_UNICODE_CATEGORIES = frozenset({"Cc", "Cf", "Cs", "Co"})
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
# What a README shows as plain text; the result only feeds AI 1 and is never rendered. An
# unclosed comment, script or style runs to the end, as in a browser. No pattern may cross the
# character that opens it, so each one stays linear on a hostile README.
_HTML_HIDDEN_RE = re.compile(
    r"<!--.*?(?:-->|\Z)|<(script|style)\b.*?(?:</\1\s*>|\Z)", re.IGNORECASE | re.DOTALL
)
_BLOCK_TAG_RE = re.compile(
    r"</?(?:blockquote|br|details|div|h[1-6]|hr|li|ol|p|pre|summary|table|td|th|tr|ul)\b[^<>]*>",
    re.IGNORECASE,
)
_TAG_RE = re.compile(r"</?[A-Za-z][^<>]*>")
_MD_TARGET = r"(?:\([^()\n]*\)|\[[^\[\]\n]*\])"
_MD_IMAGE_RE = re.compile(r"!\[[^\[\]\n]*\]" + _MD_TARGET)
# `rows[0][1]` is code, not a link: a link does not follow a word character.
_MD_LINK_RE = re.compile(r"(?<!\w)\[([^\[\]\n]*)\]" + _MD_TARGET)
_MD_REFERENCE_RE = re.compile(r"(?m)^[ \t]{0,3}\[[^\[\]\n]+\]:[ \t]+\S.*$")


def _strip_unsafe(text: str) -> str:
    """Normalize line breaks, drop unsafe Unicode categories and return NFC text."""
    unix_lines = text.replace("\r\n", "\n").translate(_LINE_BREAKS)
    kept = "".join(
        char
        for char in unix_lines
        if char in "\n\t" or unicodedata.category(char) not in _DROPPED_UNICODE_CATEGORIES
    )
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
    without_tags = _TAG_RE.sub("", _BLOCK_TAG_RE.sub("\n", visible))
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

    kept_lines: list[str] = []
    total_length = 0
    for raw_line in plain_text.split("\n"):
        line = _HORIZONTAL_SPACE_RE.sub(" ", raw_line).strip()
        if not line:
            continue
        separator = 1 if kept_lines else 0
        added = len(line) + separator
        if total_length + added > max_characters:
            if not kept_lines:
                clipped = line[:max_characters].rstrip()
                if clipped:
                    kept_lines.append(clipped)
            break
        kept_lines.append(line)
        total_length += added
    return "\n".join(kept_lines) or None
