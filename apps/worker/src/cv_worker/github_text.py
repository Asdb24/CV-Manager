"""Sanitize untrusted single-line fields and Markdown READMEs fetched from GitHub."""

from __future__ import annotations

import codecs
import re
import unicodedata

README_CHARACTERS = 3000

_HTML_STRIP_PASSES = 8
_DROPPED_UNICODE_CATEGORIES = frozenset({"Cc", "Cf", "Cs", "Co"})

_WHITESPACE_RE = re.compile(r"\s+")
_HORIZONTAL_SPACE_RE = re.compile(r"[^\S\n]+")
_CODE_FENCE_RE = re.compile(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$")
_HTML_BLOCK_OPEN_RE = re.compile(r"(?i)<!--|<(script|style)\b")
_HTML_BLOCK_CLOSE = {
    "script": re.compile(r"(?i)</script\s*>"),
    "style": re.compile(r"(?i)</style\s*>"),
}
_BLOCK_TAG_RE = re.compile(
    r"(?i)</?(?:article|blockquote|br|details|div|footer|h[1-6]|header|hr|li|ol|p|pre"
    r"|section|summary|table|tbody|td|th|thead|tr|ul)\b[^<>]*+>"
)
_LOOP_HTML_TAG_RE = re.compile(
    r"(?i)<(?!/script\s*+>|/style\s*+>)/?[A-Za-z][A-Za-z0-9-]*+(?:\s[^<>]*+|/(?!/)[^<>]*+)?>"
    r"|<!DOCTYPE\b[^<>]*+>"
)
_HTML_TAG_RE = re.compile(
    r"(?i)</?[A-Za-z][A-Za-z0-9-]*+(?:\s[^<>]*+|/(?!/)[^<>]*+)?>|<!DOCTYPE\b[^<>]*+>"
)
_MD_REFERENCE_RE = re.compile(
    r"(?m)^[ \t]{0,3}\[[^\]\n]+\]:[ \t]++(?:<[^<>\n]+>|https?://\S++|\S[^\s.]*+\.\S++)"
    r"(?:[ \t]++(?:\x22[^\x22\n]*+\x22|'[^'\n]*+'|\([^)\n]*+\)))?[ \t]*+$"
)


def _strip_unsafe(text: str) -> str:
    """Normalize line endings, drop unsafe Unicode categories and return NFC text."""
    unix_lines = text.replace("\r\n", "\n").replace("\r", "\n")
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


def _strip_html_blocks(text: str) -> str:
    """Remove HTML comments and `<script>`/`<style>` blocks in a single linear pass."""
    parts: list[str] = []
    pos = 0
    no_closing_angle = False
    while True:
        match = _HTML_BLOCK_OPEN_RE.search(text, pos)
        if match is None:
            parts.append(text[pos:])
            break
        parts.append(text[pos : match.start()])
        tag_name = match.group(1)
        if tag_name is None:
            if text.startswith("<!-->", match.start()):
                pos = match.start() + 5
                continue
            if text.startswith("<!--->", match.start()):
                pos = match.start() + 6
                continue
            close_index = text.find("-->", match.end())
            if close_index == -1:
                break
            pos = close_index + 3
            continue
        if no_closing_angle:
            parts.append(text[match.start() : match.end()])
            pos = match.end()
            continue
        tag_end = text.find(">", match.end())
        if tag_end == -1:
            no_closing_angle = True
            parts.append(text[match.start() : match.end()])
            pos = match.end()
            continue
        close_match = _HTML_BLOCK_CLOSE[tag_name.lower()].search(text, tag_end + 1)
        if close_match is None:
            break
        pos = close_match.end()
    return "".join(parts)


def _strip_html_passes(text: str, tag_pattern: re.Pattern[str]) -> str:
    """Repeat block, line-break and tag stripping up to `_HTML_STRIP_PASSES` times."""
    current = text
    for _ in range(_HTML_STRIP_PASSES):
        without_blocks = _strip_html_blocks(current)
        with_breaks = _BLOCK_TAG_RE.sub("\n", without_blocks)
        cleaned = tag_pattern.sub("", with_breaks)
        if cleaned == current:
            break
        current = cleaned
    return current


def _strip_html(text: str) -> str:
    """Strip HTML comments, scripts, styles and tags, repeating to defeat nested tags."""
    # Phase 1 keeps </script> and </style> so split opening tags match their closers.
    first_pass = _strip_html_passes(text, _LOOP_HTML_TAG_RE)
    # Phase 2 removes stray or nested </script> and </style> tags to convergence.
    return _strip_html_passes(first_pass, _HTML_TAG_RE)


def _match_md_destination(line: str, start: int) -> int | None:
    """Return the index right after a Markdown `(...)` or `[...]` link target, or None."""
    if start >= len(line):
        return None
    opener = line[start]
    if opener == "[":
        close = line.find("]", start + 1)
        return close + 1 if close != -1 else None
    if opener != "(":
        return None
    if start + 1 < len(line) and line[start + 1] == "<":
        index = start + 2
        while index < len(line) and line[index] not in "<>":
            index += 1
        if index + 1 < len(line) and line[index] == ">" and line[index + 1] == ")":
            return index + 2
    depth = 0
    for index in range(start + 1, len(line)):
        char = line[index]
        if char == "(":
            if depth == 1:
                return None
            depth = 1
        elif char == ")":
            if depth == 0:
                return index + 1
            depth = 0
    return None


def _strip_markdown_images(line: str) -> str:
    """Remove Markdown inline and reference images from one line in linear time."""
    if "![" not in line or "]" not in line:
        return line
    parts: list[str] = []
    pos = 0
    cached_failed_until = -1
    length = len(line)
    while pos < length:
        start = line.find("![", pos)
        if start == -1:
            parts.append(line[pos:])
            break
        parts.append(line[pos:start])
        first_close = line.find("]", start + 2)
        if first_close == -1:
            parts.append(line[start:])
            break
        last_open = line.rfind("[", start + 2, first_close)
        if last_open == -1:
            dest_end = _match_md_destination(line, first_close + 1)
            if dest_end is not None:
                pos = dest_end
            else:
                parts.append(line[start : first_close + 1])
                pos = first_close + 1
            continue
        prev_open = line.rfind("[", start + 2, last_open)
        if prev_open != -1:
            if prev_open > start + 1 and line[prev_open - 1] == "!":
                parts.append(line[start : prev_open - 1])
                pos = prev_open - 1
            elif last_open > start + 1 and line[last_open - 1] == "!":
                parts.append(line[start : last_open - 1])
                pos = last_open - 1
            else:
                parts.append(line[start : first_close + 1])
                pos = first_close + 1
            continue
        dest_end = None
        if first_close >= cached_failed_until:
            scan = first_close + 1
            while True:
                next_close = line.find("]", scan)
                if next_close == -1:
                    cached_failed_until = length
                    break
                inner_open = line.find("[", scan, next_close)
                if inner_open == -1:
                    dest_end = _match_md_destination(line, next_close + 1)
                    if dest_end is None:
                        cached_failed_until = next_close
                    break
                if line.find("[", inner_open + 1, next_close) != -1:
                    cached_failed_until = next_close
                    break
                scan = next_close + 1
        if dest_end is not None:
            pos = dest_end
        elif last_open > start + 1 and line[last_open - 1] == "!":
            parts.append(line[start : last_open - 1])
            pos = last_open - 1
        else:
            parts.append(line[start : first_close + 1])
            pos = first_close + 1
    return "".join(parts)


def _strip_markdown_links(line: str) -> str:
    """Replace Markdown inline and reference links with their visible text in linear time."""
    if "[" not in line or "]" not in line:
        return line
    parts: list[str] = []
    pos = 0
    length = len(line)
    while pos < length:
        start = line.find("[", pos)
        if start == -1:
            parts.append(line[pos:])
            break
        parts.append(line[pos:start])
        close = line.find("]", start + 1)
        if close == -1:
            parts.append(line[start:])
            break
        dest_end = _match_md_destination(line, close + 1)
        if dest_end is not None:
            parts.append(line[start + 1 : close])
            pos = dest_end
        else:
            parts.append(line[start : close + 1])
            pos = close + 1
    return "".join(parts)


def _strip_markdown(text: str) -> str:
    cleaned_lines = [
        _strip_markdown_links(_strip_markdown_images(line)) for line in text.split("\n")
    ]
    return _MD_REFERENCE_RE.sub("", "\n".join(cleaned_lines))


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
    without_html = _strip_html(without_fences)
    plain_text = _strip_markdown(without_html)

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
