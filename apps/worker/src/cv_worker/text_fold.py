"""One text folder for matching Vietnamese and English CV text without accents or case.

`fold` keeps punctuation: patterns such as `^system\\s*:` need the colon. It lives outside the
`pdf_*` modules on purpose, so changing it never changes the parser definition digest.
"""

from __future__ import annotations

import unicodedata


def fold(text: str) -> str:
    """NFC, casefold, Vietnamese đ -> d, combining marks (Mn) removed, NFC again, and every
    whitespace run collapsed to one space with none at either end."""
    normalized = unicodedata.normalize("NFC", text).casefold().replace("đ", "d")
    stripped = "".join(
        char
        for char in unicodedata.normalize("NFD", normalized)
        if unicodedata.category(char) != "Mn"
    )
    return " ".join(unicodedata.normalize("NFC", stripped).split())
