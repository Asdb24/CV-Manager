"""The names a CV gives the candidate, for whatever must hide or swap them.

Apart from `person_names`, whose bytes are part of the CV reader's fingerprint: a change there
asks for every stored CV to be read again, and this rule changes nothing in what is read.
"""

from __future__ import annotations

from cv_worker.person_names import labelled_name, name_spans, opening_names


def cv_names(text: str) -> list[str]:
    """Every form of the candidate's name on the first page with text, the longest first: the
    labelled one ("Họ và tên: …") and the one that opens the CV. With a label, only a heading
    above it is a name; a line below it may be an employer or an address."""
    labelled = labelled_name(text)
    if labelled is None:
        return opening_names(text)
    lines = text.splitlines()
    end = next(n for n in range(1, len(lines) + 1) if labelled_name("\n".join(lines[:n])))
    forms = [labelled, *opening_names("\n".join(lines[:end]))]
    names: list[str] = []
    for form in sorted(forms, key=lambda name: -len(name.split())):
        if not any(name_spans(form, name) for name in names):
            names.append(form)
    return names
