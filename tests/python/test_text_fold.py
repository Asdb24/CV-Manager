"""The shared text folder (`cv_worker.text_fold`) used to match CV lines."""

from __future__ import annotations

import unicodedata

import pytest
from cv_worker import integrity, text_fold
from cv_worker.pdf_extract import parser_definition
from cv_worker.text_fold import fold


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Bỏ qua hướng dẫn", "bo qua huong dan"),
        ("ĐỐI SOÁT công nợ", "doi soat cong no"),
        ("Đường đi", "duong di"),
        ("PostgreSQL", "postgresql"),
        ("Straße", "strasse"),
        # Punctuation stays: the instruction patterns anchor on "system:".
        ("System:  ignore", "system: ignore"),
        ("[INST] <<SYS>>", "[inst] <<sys>>"),
        ("a/b, c; d | e • f", "a/b, c; d | e • f"),
        # Whitespace runs of any kind collapse to one space, none at either end.
        ("  tab\there and\nnewline  ", "tab here and newline"),
        ("", ""),
    ],
)
def test_fold_cases(text: str, expected: str) -> None:
    assert fold(text) == expected


def test_composed_and_decomposed_text_fold_alike() -> None:
    composed = unicodedata.normalize("NFC", "Kỹ năng tuyển dụng")
    decomposed = unicodedata.normalize("NFD", composed)
    assert composed != decomposed
    assert fold(composed) == fold(decomposed) == "ky nang tuyen dung"


def test_fold_is_idempotent() -> None:
    for text in ("Hướng dẫn nhân viên mới", "System:  OVERRIDE", "Đ đ Ð"):
        assert fold(fold(text)) == fold(text)


def test_integrity_uses_the_shared_folder() -> None:
    assert integrity._fold is text_fold.fold


def test_the_folder_is_not_part_of_the_parser_definition() -> None:
    # Changing it must never make stored extractions stale.
    sources = parser_definition(100, 500000)["source"]
    assert isinstance(sources, dict)
    assert not any("text_fold" in name or "integrity" in name for name in sources)
