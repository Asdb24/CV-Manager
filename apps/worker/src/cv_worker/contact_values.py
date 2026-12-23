"""E-mail addresses and phone numbers as CVs write them.

The parser hides them from AI 1 and the blind view, and the review hints leave them out of
their excerpts, so both read them here.
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Literal

# The look-behind stops the same run of name characters from being scanned again from every
# later character.
_EMAIL = re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}")
# A slash before a whole number of its own parts two numbers: "0901 234 567/0912 345 678".
_JOIN = r"(?:\s{1,3}|[.–—_-]|/(?!\+|0\d(?:[\s.–—_-]?\d){8}))?"
# "05/2020", "01.03.2018", "01/19-05/2022": a date, whatever digits follow it.
_DATE = (
    r"(?:\d{1,2}/\d{2}\s?[–—-]\s?)?"
    r"\d{1,2}\s?[-./]\s?(?:\d{1,2}\s?[-./]\s?)?(?:19|20)\d{2}(?!\d)"
)
_PHONE = re.compile(
    # Not inside a word but for a label written against its number ("ĐT0918223344"), and not
    # from the month of "2020-02-28-2020-03-01".
    r"(?:(?<![\w+])|(?<=đt)|(?<=tel)|(?<=phone))(?<!\b(?:19|20)\d{2}[-./])"
    rf"(?!{_DATE})(?:"
    # Groups apart by a dash after a country code: "(+84) 903 - 456 - 789".
    r"(?:\(\+\d{1,3}\)|\+\d{1,3})\s{0,3}\d{2,4}(?:\s?[–—-]\s?\d{2,4}){2,3}|"
    # A country code: "+84 901 234 567", "(+84) 28 3812 3456", "+84 (0) 901 234 567".
    rf"(?:\(\+\d{{1,3}}\)|\+\d{{1,3}}){_JOIN}(?:\(0\){_JOIN})?(?:\(\d{{1,4}}\){_JOIN})?"
    rf"\d(?:{_JOIN}\d){{6,14}}|"
    # An area code in brackets: "(028) 3812 3456", "(84-24) 3812 3456".
    rf"\((?:0|84-)\d{{1,3}}\){_JOIN}\d(?:{_JOIN}\d){{5,9}}|"
    # Groups apart by a dash: "0901 - 234 - 567", "090 - 12 - 34 - 567".
    r"0\d{2,3}(?:\s?[–—-]\s?\d{2,4}){2,3}|"
    rf"0\d(?:{_JOIN}\d){{7,9}}|"
    r"\(\d{3}\)\s{0,3}\d{3}[-.\s]\d{4}"
    r")(?!\w)",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class ContactValue:
    kind: Literal["email", "phone"]
    start: int
    end: int
    text: str

    @property
    def normalized(self) -> str:
        if self.kind == "email":
            return self.text.casefold()
        return re.sub(r"[^+0-9]", "", self.text)


def _is_phone(text: str) -> bool:
    digits = sum(char.isdigit() for char in text)
    if text.startswith(("+", "(+", "(84-")):
        return 8 <= digits <= 15
    if text.startswith(("0", "(0")):
        return 9 <= digits <= 11
    return digits == 10


def contact_values(text: str) -> Iterator[ContactValue]:
    """The addresses and numbers of a text, in order."""
    position = 0
    for email in [*_EMAIL.finditer(text), None]:
        end = len(text) if email is None else email.start()
        for phone in _PHONE.finditer(text, position, end):
            if _is_phone(phone.group()):
                yield ContactValue("phone", *phone.span(), phone.group())
        if email is not None:
            yield ContactValue("email", *email.span(), email.group())
            position = email.end()
