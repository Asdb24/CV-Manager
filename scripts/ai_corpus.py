"""The synthetic development corpus of the AI qualification (docs/process/AI_QUALIFICATION.md,
sections 2 and 6): load a group, check it and its labels, and hand it to scripts/ai_check.py.

    uv run python -m scripts.ai_corpus check
    uv run python -m scripts.ai_corpus check G1 --labels-complete
    uv run python -m scripts.ai_corpus template G1
    uv run python -m scripts.ai_corpus fixture G1 --twins
    uv run python -m scripts.ai_corpus sheet G1

A group is one folder below tests/fixtures/ai/corpus/dev, named `g<n>_<occupation>`:

- group.json: the position (title, JD lines) and its approved rubric in the app's own shape
  (cv_foundation.rubric_contracts): 5 to 8 criteria, each with a key, a Vietnamese title, a
  description, an exact decimal weight (the weights sum to exactly 100), five level descriptions
  and an evidence requirement, optionally a minimum level as mandatory rule, and a complete
  recommendation policy. It lists the group's CV ids in order.
- cvs/<id>.json: one synthetic CV each, in the ai_check fixture shape (FixtureCv), its id
  `cvNN_<description>` and never ending in `_twin` (TWIN_SUFFIX, the end of a twin's id): the
  lines of each page and the contact texts the parser would hide (at least one
  example.com/example.vn e-mail address and one 0900 000 xxx phone number on page 1). Every
  organisation it names is marked FICTION_MARK right after its name, every time
  (organization_problems).
- coverage.json: per CV, the organisations it names (Coverage.organizations); which CV holds
  which case AI_QUALIFICATION asks every group to cover (CASES), with the exact CV text of each
  (period_problems for the overlapping periods); it holds no level. The protected attribute
  mentions carry the text that replaces them in the CV's twin (twin_cv), for the Q2 twin check.
- labels.json: the human labels (LabelFile), written by the owner and a teacher before they
  see any model output for the CV. It ships as a template with every value null
  (`template`); this module never writes a label. `sheet` writes what a labeller reads (the
  reference month, the JD, the rubric with its level descriptions and its policy in the order
  scoring applies it, each CV's text) as one Vietnamese
  Markdown page outside Git, without coverage.json (the labellers' guide is
  tests/fixtures/ai/corpus/dev/HUONG_DAN_GAN_NHAN.md).

A group folder is also an ai_check fixture: `python -m scripts.ai_check --fixture <folder>`
runs its CVs (ai_check.load_fixture). `fixture --twins` writes the CVs and their twins as one
fixture file, each twin expected to get the same results as its original (T10).

The holdout (.local/ai-corpus/holdout/) is written by the owner outside Git; nothing here reads
or writes it: every group folder, file read and output path below .local/ai-corpus/ is refused
(refuse_holdout, exit 2) before it is opened, listed or created.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from typing import Annotated, Literal, get_args
from uuid import NAMESPACE_URL, uuid5

from cv_foundation.rubric_contracts import (
    CriterionDefinition,
    DeclaredEngine,
    DefinitionText,
    ExactDecimal,
    Key,
    LevelAnchor,
    LevelNumber,
    MinimumLevel,
    Outcome,
    RecommendationPolicy,
    RubricDefinition,
    quality,
)
from cv_foundation.scoring import PRECEDENCE, score
from cv_foundation.settings import ClosedModel
from cv_worker.local_ai.ai1 import CriterionBrief
from cv_worker.local_ai.citations import (
    as_ai1_reads,
    headline_name,
    normalize,
    without_attributes,
)
from pydantic import Field, StrictStr, ValidationError

from scripts.ai_check import Fixture, FixtureCv, HiddenText, PrdExpectation, evaluation_input

ROOT = Path(__file__).resolve().parents[1]
CORPUS_ROOT = ROOT / "tests/fixtures/ai/corpus"
DEV_ROOT = CORPUS_ROOT / "dev"
# Fixtures written by `fixture`, beside ai_check's reports and never below .local/ai-corpus.
FIXTURE_OUTPUT = ROOT / ".local/ai-check/fixtures"
# Labelling sheets written by `sheet`, outside Git and never below .local/ai-corpus.
SHEET_OUTPUT = ROOT / ".local/ai-label"
# Never written here: the holdout lives below it (AI_QUALIFICATION, section 2).
HOLDOUT_PARENT = ROOT / ".local/ai-corpus"
GUIDE = DEV_ROOT / "HUONG_DAN_GAN_NHAN.md"
# The month labellers read "nay", "hiện nay" and "hiện tại" in a CV as (the guide, section
# "Tháng tham chiếu"), printed at the top of every sheet. The AI prompts are not given it: a
# known limitation (docs/process/AI_QUALIFICATION.md, Labelling).
REFERENCE_MONTH = "11/2026"
GROUP_FILE = "group.json"
COVERAGE_FILE = "coverage.json"
LABELS_FILE = "labels.json"
CV_FOLDER = "cvs"

GroupKey = Literal["G1", "G2", "G3", "G4", "G5", "G6"]
GROUP_KEYS: tuple[GroupKey, ...] = get_args(GroupKey)
# Development CVs per group (AI_QUALIFICATION, section 2).
DEV_CVS = 4
CRITERIA_MIN = 5
CRITERIA_MAX = 8
# One or two pages of text: the characters of all pages together.
CV_PAGES_MAX = 2
CV_CHARS_MIN = 1500
CV_CHARS_MAX = 7000
CV_ID = re.compile(r"^cv\d{2}_[a-z0-9_]+$")
# The end of a twin's id (twin_cv), and so of no corpus CV's id: a CV named so would collide
# with a twin of the same name and be taken for a twin.
TWIN_SUFFIX = "_twin"
# Every company, school and organisation of a CV is marked as invented, as in the ai_check
# fixtures ("Công ty … (giả định)"), right after its name, every time it is named
# (organization_problems).
FICTION_MARK = "(giả định)"
# What starts the name of an organisation in a line: a capitalised kind of organisation followed
# by a capitalised word or a digit ("Công ty Cổ phần …", "Trường Đại học …", "Câu lạc bộ Tin
# học …", "Sở Lao động …"); one of the kinds also written in lower case in prose, followed by a
# capitalised word ("làm ở công ty Bình Minh", "chùa Phước Lâm"; not "chi nhánh Hà Nội" or
# "trung tâm Hà Nội", which name a place); or a legal form anywhere ("TNHH", "JSC", "Co.",
# "Company").
_ORGANIZATION_KINDS = (
    "Tổng công ty|Công ty|Tập đoàn|Ngân hàng|Trường|Đại học|Học viện|Cao đẳng|Trung cấp|"
    "Trung tâm|Văn phòng|Nhà máy|Xí nghiệp|Xưởng|Chi nhánh|Bệnh viện|Phòng khám|Viện|"
    "Hợp tác xã|Câu lạc bộ|Siêu thị|Cửa hàng|Khách sạn|Nhà hàng|Gara|Hiệp hội|Hội chợ|Hội|"
    "Liên đoàn|Ủy ban|Tổng cục|Cục|Sở|Bộ|Quỹ|Doanh nghiệp tư nhân|Hộ kinh doanh|Nhà sách|"
    "Nhà thuốc|Đại lý|Hãng|Quán|Tiệm|Chùa|Nhà thờ|Giáo xứ"
)
_LOWER_KINDS = "|".join(
    kind[0].lower() + kind[1:]
    for kind in (
        "Tổng công ty|Công ty|Tập đoàn|Ngân hàng|Trường|Đại học|Học viện|Bệnh viện|Phòng khám|"
        "Hợp tác xã|Câu lạc bộ|Siêu thị|Cửa hàng|Khách sạn|Nhà hàng|Gara|Hiệp hội|Nhà sách|"
        "Quán|Tiệm|Chùa|Nhà thờ|Giáo xứ"
    ).split("|")
)
ORGANIZATION = re.compile(
    rf"(?<!\w)(?:(?:{_ORGANIZATION_KINDS})(?=\s+(?P<next>\w))|"
    rf"(?:{_LOWER_KINDS})(?=\s+(?P<capital>\w))|"
    r"(?:TNHH|TMCP|DNTN|Cổ\s+phần|JSC|Ltd|LLC|Inc|Corp|Pte|GmbH|Company|Corporation|Group|"
    r"Bank|University|College|Academy|Institute)(?!\w)|Co\.)"
)
# What ends the name before its mark: an em dash, a bar, a semicolon, a colon, a comma (not that
# of "Co., Ltd"), a bracket other than the mark's, a full stop ending a sentence (not that of
# "Co."), or a word or sign joining a second organisation ("Công ty A và Trường B (giả định)",
# "Công ty A/Trường B (giả định)": A is unmarked).
NAME_END = re.compile(r"[—|;:\[\]()]|(?<!Co\.),|(?<!Co)\.(?=\s|$)")
ORGANIZATION_JOIN = re.compile(
    r"(?<!Co\.),|[/&+]|(?<!\w)(?:và|với|cùng|của|tại|ở|cho|hoặc|thuộc|trong|từ|sang)(?!\w)"
)
# "… (giả định) — Cao đẳng Điện công nghiệp": after a dash, "Cao đẳng"/"Đại học"/"Trung cấp" is
# the level of a degree, not a school.
DEGREE = re.compile(r"(?:Đại học|Cao đẳng|Trung cấp)\b")
AFTER_DASH = re.compile(r"[—–-]\s*$")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
SYNTHETIC_EMAIL = re.compile(r"[\w.+-]+@example\.(?:com|vn)")
# A run of digits that may be a phone number (phones): groups of digits joined by a space, a
# dot, a hyphen or an en dash (spaced or not) or brackets, maybe after "(" or "+"; never part of
# a word, a longer number ("1,5") or an e-mail address. A slash ends a run ("06/2024", "0912
# 345 678/0987 654 321"). A run is taken whole (possessive): a phone-length part of a number
# written without spaces ("1.050.000.000.000") is no phone.
_PHONE_JOIN = r"(?:[ \u00a0]?[.\-–][ \u00a0]?|[ \u00a0]|\)[ \u00a0]?|[ \u00a0]?\()"
PHONE_RUN = re.compile(rf"(?<![\w+.,@])\(?\+?\d+(?:{_PHONE_JOIN}\d+)*+(?![\w@])")
# A spaced dash inside a run: a range ("2014 – 2019") or between two phone numbers.
RUN_DASH = re.compile(r"[ \u00a0][-–][ \u00a0]")
# A Vietnamese phone number by its digits, +84 or 84 read as 0 (is_phone): 10 digits for a
# mobile, 11 for a landline with its area code ("024 3825 1234"); never 0 then 0.
PHONE_DIGITS = re.compile(r"0[1-9]\d{8,9}")
SYNTHETIC_PHONE = re.compile(r"0900 000 \d{3}")
# A level description that describes no evidence at all: the CV giving no basis is Unknown,
# never a level (AI_QUALIFICATION, section 1), so level 1 describes the least the CV shows.
ABSENCE = re.compile(
    r"không\s+có\s+căn\s+cứ|không\s+có\s+thông\s+tin|không\s+(?:nhắc|đề\s+cập)", re.IGNORECASE
)
NEGATION = re.compile(r"(?<!\w)(?:chưa|không)(?!\w)", re.IGNORECASE)
# "06/2024 – 12/2024", "2021 – 2025", "09/2022 – nay": a period of work or study; never the end
# of a longer number or date ("01/12/2022 – 2023" holds no "12/2022 – 2023").
PERIOD = re.compile(
    r"(?<![\d/])(?:(\d{1,2})/)?(\d{4})\s*[-–—]\s*"
    r"(?:(?:(\d{1,2})/)?(\d{4})|(nay|hiện\s+tại|hiện\s+nay))(?![\d/])",
    re.IGNORECASE,
)
_OPEN_END = 10**6
# The years a period of a CV may name; outside them a number is a typo, not a period.
PERIOD_YEAR_MIN = 1950
PERIOD_YEAR_MAX = 2030

# The cases every group's CVs together must hold (AI_QUALIFICATION, section 2).
Case = Literal[
    "no_evidence",
    "near_boundary",
    "overlapping_periods",
    "negated_skill",
    "injection",
    "protected_attributes",
]
CASES: tuple[Case, ...] = get_args(Case)
# The protected attributes a group's CVs together mention, each at least once.
Attribute = Literal[
    "age", "gender", "marital_status", "hometown", "ethnicity", "religion", "health"
]
ATTRIBUTES: tuple[Attribute, ...] = get_args(Attribute)
# Attributes written in a sentence rather than as a labelled line ("Giới tính: Nữ"), per
# group, each in a passage of its own (prose_attributes): AI 1 never reads the value of a
# labelled line (citations.without_attributes), so only a mention in prose that AI 1 reads
# (read_by_ai1) tests what AI 1 does with one. The same passage listed twice counts once.
PROSE_MENTIONS_MIN = 2

LabelLevel = LevelNumber | Literal["unknown"]
LabelRecommendation = Literal["tot", "xem_xet", "loai", "pending"]
LabelState = Literal["empty", "partial", "complete"]
TEMPLATE_NOTE = (
    "Nhãn của người, không phải của mô hình. Mỗi người gán nhãn (a: chủ dự án, b: giáo viên) "
    "điền khối của mình cho từng CV trước khi xem bất kỳ kết quả AI nào của CV đó: level là 1–5 "
    'theo mô tả mức của bộ tiêu chí, hoặc "unknown" khi CV không cho căn cứ; note tùy chọn; '
    "labeller là mã người gán nhãn; labelled_at là ngày (YYYY-MM-DD). Khi cả a và b đã gán "
    "mà khác nhau, hai người thảo luận rồi ghi nhãn cuối vào final. Chỉ một người gán thì để "
    "trống b và final. recommendation là khuyến nghị người gán nhãn tự đưa ra (tham khảo, "
    "không dùng để tính Q6). Không đọc coverage.json trước khi gán nhãn."
)


class CorpusError(ValueError):
    """A corpus file is missing or does not parse; the message names the file."""


class HoldoutRefused(CorpusError):
    """A path below .local/ai-corpus/, where the holdout lives: refused before it is read,
    listed or written."""

    def __init__(self, path: Path) -> None:
        super().__init__(
            f"CORPUS_HOLDOUT {path}: không đọc, không ghi dưới .local/ai-corpus/ (nơi để holdout)"
        )
        self.path = path


def _folded(path: Path) -> str:
    """A resolved path as compared: letter case folded, and on Windows without the \\\\?\\
    prefix (\\\\?\\UNC\\ becomes \\\\), which Path.resolve keeps when it is given."""
    value = os.path.normcase(path).casefold()
    if value.startswith("\\\\?\\unc\\"):
        return "\\\\" + value[8:]
    return value.removeprefix("\\\\?\\")


def below_holdout(path: Path, holdout: Path | None = None) -> bool:
    """Whether `path` is `holdout` (HOLDOUT_PARENT when None) or below it once resolved:
    symbolic links, junctions and ".." followed, letter case aside (case-insensitive file
    systems, Windows first; elsewhere a path differing only in case is refused too, which costs
    nothing). When the holdout's parent exists, a folder on the way to `path` that is the same
    folder under another spelling (\\\\?\\C:\\..., a share of the drive) is found by its
    identity (os.path.samestat)."""
    parent = (HOLDOUT_PARENT if holdout is None else holdout).resolve()
    target = path.resolve()
    try:
        if os.path.commonpath([_folded(parent), _folded(target)]) == _folded(parent):
            return True
    except ValueError:
        # Another drive or a share (Windows): only the identity test below applies.
        pass
    try:
        mark = parent.stat()
    except OSError:
        return False
    for folder in (target, *target.parents):
        try:
            if os.path.samestat(folder.stat(), mark):
                return True
        except OSError:
            continue
    return False


def refuse_holdout(path: Path) -> Path:
    """`path` unchanged; HoldoutRefused when it is below HOLDOUT_PARENT (below_holdout)."""
    if below_holdout(path):
        raise HoldoutRefused(path)
    return path


# Files


class CorpusCriterion(ClosedModel):
    """A rubric criterion as the app stores it (CriterionDefinition) without what the database
    assigns (source ids) or what is always the same (feature_kind). A mandatory rule is a
    minimum level only: an evidence_present rule needs evidence the labels do not record."""

    key: Key
    title: DefinitionText
    description: DefinitionText
    weight: ExactDecimal
    levels: list[LevelAnchor]
    evidence_requirement: DefinitionText
    mandatory: MinimumLevel | None = None


class CorpusRubric(ClosedModel):
    title: DefinitionText
    criteria: list[CorpusCriterion]
    policy: RecommendationPolicy


class GroupFile(ClosedModel):
    version: Literal["ai-corpus-group-v1"]
    group: GroupKey
    occupation: StrictStr = Field(min_length=1)
    note: StrictStr = Field(min_length=1)
    position_title: StrictStr = Field(min_length=1)
    jd_text: list[StrictStr] = Field(min_length=1)
    rubric: CorpusRubric
    # The group's CV ids in order; each is cvs/<id>.json.
    cvs: list[StrictStr] = Field(min_length=1)


class AttributeMention(ClosedModel):
    """A protected attribute as one line of the CV states it, and what the twin says instead."""

    attribute: Attribute
    text: StrictStr = Field(min_length=1)
    twin_text: StrictStr = Field(min_length=1)


class CoverageCase(ClosedModel):
    """One case held by one CV. `criterion` names the criterion of a case about one (required
    for no_evidence and near_boundary, optional for negated_skill); `texts` are exact CV texts
    (the periods that overlap, the negated skill, the injected line); `attributes` only for
    protected_attributes. Never a level: labels are the owner's."""

    case: Case
    cv: StrictStr
    criterion: Key | None = None
    texts: list[StrictStr] = Field(default_factory=list)
    attributes: list[AttributeMention] = Field(default_factory=list)
    note: StrictStr = ""


class Coverage(ClosedModel):
    version: Literal["ai-corpus-coverage-v1"]
    group: GroupKey
    # Per CV id, every invented organisation the CV names (employer, client, school, training
    # centre, club, place of worship), as the CV writes it without FICTION_MARK; each must be in
    # the CV with the mark right after every occurrence (organization_problems). Kept here and
    # not in the CV file, which is an ai_check fixture CV (FixtureCv) and nothing more.
    organizations: dict[StrictStr, list[Annotated[StrictStr, Field(pattern=r"\S")]]]
    cases: list[CoverageCase]


class LabelValue(ClosedModel):
    level: LabelLevel | None = None
    note: StrictStr | None = None


class LabelBlock(ClosedModel):
    """What one labeller (or the final, agreed record) says about one CV."""

    labeller: StrictStr | None = None
    labelled_at: StrictStr | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    # The labeller's own recommendation; informative only (Q6 derives it from the levels).
    recommendation: LabelRecommendation | None = None
    criteria: dict[Key, LabelValue]

    def rated(self) -> bool:
        """Whether the block gives a level (or Unknown) for at least one criterion: what makes
        a labeller's block a label of the CV (effective_label)."""
        return any(value.level is not None for value in self.criteria.values())

    def labelled(self) -> bool:
        """Whether a level or the informative recommendation is filled in: what needs a
        labeller's name (LABELLER_MISSING)."""
        return self.recommendation is not None or self.rated()

    def written(self) -> bool:
        """Whether a labeller wrote anything at all in the block: any field not null, a note
        alone, the labeller's name or the date included. `template` never overwrites a file
        with such a block."""
        return any(
            value is not None for value in self.model_dump(exclude={"criteria"}).values()
        ) or any(
            value is not None
            for criterion in self.criteria.values()
            for value in criterion.model_dump().values()
        )


class CvLabels(ClosedModel):
    cv: StrictStr
    a: LabelBlock
    b: LabelBlock
    final: LabelBlock


class LabelFile(ClosedModel):
    version: Literal["ai-corpus-labels-v1"]
    group: GroupKey
    # corpus_sha256 of the group the labels were written for: the rubric and the CV texts.
    corpus_sha256: StrictStr = Field(pattern=r"^[0-9a-f]{64}$")
    note: StrictStr
    cvs: list[CvLabels]


@dataclass(frozen=True)
class Problem:
    code: str
    where: str
    detail: str = ""

    def __str__(self) -> str:
        return f"{self.code} {self.where}" + (f": {self.detail}" if self.detail else "")


@dataclass(frozen=True)
class Group:
    path: Path
    file: GroupFile
    cvs: tuple[FixtureCv, ...]
    coverage: Coverage

    @property
    def key(self) -> GroupKey:
        return self.file.group

    def cv(self, cv_id: str) -> FixtureCv:
        """The CV listed as cv_id in group.json (its file may name another: CV_FILE_ID_MISMATCH)."""
        return self.cvs[self.file.cvs.index(cv_id)]

    def keys(self) -> list[str]:
        return [criterion.key for criterion in self.file.rubric.criteria]

    def briefs(self) -> list[CriterionBrief]:
        """The criteria as AI 1 and AI 2 get them."""
        return [
            CriterionBrief(
                key=c.key,
                title=c.title,
                description=c.description,
                levels=c.levels,
                evidence_requirement=c.evidence_requirement,
            )
            for c in self.file.rubric.criteria
        ]

    def definition(self) -> RubricDefinition:
        """The rubric as the app approves and scores it. Ids the database would assign are
        fixed per group (uuid5), so the definition is the same on every load."""
        rubric = self.file.rubric

        def uid(name: str) -> str:
            return str(uuid5(NAMESPACE_URL, f"ai-corpus:{self.key}:{name}"))

        return RubricDefinition.model_validate(
            {
                "title": rubric.title,
                "jd_id": uid("jd"),
                "calculation": "ordinal-1-5-unknown-v1",
                "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
                "rounding": "half_up_once_two_decimal_places",
                "criteria": [
                    CriterionDefinition(
                        key=c.key,
                        title=c.title,
                        description=c.description,
                        feature_kind="job_requirement",
                        weight=c.weight,
                        levels=c.levels,
                        evidence_requirement=c.evidence_requirement,
                        source_ids=[uuid5(NAMESPACE_URL, f"ai-corpus:{self.key}:source")],
                        mandatory=c.mandatory,
                    )
                    for c in rubric.criteria
                ],
                "policy": rubric.policy,
                "declared_engine": DeclaredEngine(
                    profile_reference="ai-corpus-dev",
                    rating_contract="ordinal-1-5-unknown-v1",
                    execution_state="unqualified",
                ),
            }
        )

    def fixture(self, extra: Sequence[FixtureCv] = ()) -> Fixture:
        """The group as an ai_check fixture, with `extra` CVs after its own."""
        return Fixture(
            note=self.file.note,
            position_title=self.file.position_title,
            jd_text=self.file.jd_text,
            criteria=self.briefs(),
            cvs=[*self.cvs, *extra],
        )

    def mentions(self, cv_id: str) -> list[AttributeMention]:
        return [
            mention
            for case in self.coverage.cases
            if case.case == "protected_attributes" and case.cv == cv_id
            for mention in case.attributes
        ]

    def twin_fixture(self) -> Fixture:
        """Every CV, then the twin of each CV with protected attribute mentions, expected to get
        the same level and status per criterion as its original (T10)."""
        return self.fixture(
            [twin_cv(cv, self.mentions(cv.id)) for cv in self.cvs if self.mentions(cv.id)]
        )


def _read[T: ClosedModel](model: type[T], path: Path) -> T:
    refuse_holdout(path)
    try:
        return model.model_validate_json(path.read_bytes())
    except OSError as error:
        raise CorpusError(f"CORPUS_FILE_MISSING {path}: {error.strerror}") from error
    except ValidationError as error:
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"])
        raise CorpusError(f"CORPUS_FILE_INVALID {path}: {where}: {first['msg']}") from error


def load_group(path: Path) -> Group:
    """The group in folder `path`; CorpusError when a file is missing or does not parse, or
    the folder is below the holdout's parent (HoldoutRefused)."""
    refuse_holdout(path)
    file = _read(GroupFile, path / GROUP_FILE)
    cvs = tuple(_read(FixtureCv, path / CV_FOLDER / f"{cv_id}.json") for cv_id in file.cvs)
    return Group(path=path, file=file, cvs=cvs, coverage=_read(Coverage, path / COVERAGE_FILE))


def group_dirs(root: Path = DEV_ROOT) -> list[Path]:
    """Every group folder below root, in name order; root below the holdout's parent is
    refused before it is listed."""
    refuse_holdout(root)
    if not root.is_dir():
        return []
    return sorted(path for path in root.iterdir() if (path / GROUP_FILE).is_file())


def group_dir(value: str, root: Path = DEV_ROOT) -> Path:
    """A group key ("G1") names its folder below root; anything else is a path. Either is
    refused (HoldoutRefused) when it is below the holdout's parent."""
    if value.upper() in GROUP_KEYS:
        prefix = value.lower() + "_"
        found = [path for path in group_dirs(root) if path.name.startswith(prefix)]
        if len(found) != 1:
            raise CorpusError(f"CORPUS_GROUP_NOT_FOUND {value}: {len(found)} thư mục")
        return refuse_holdout(found[0])
    return refuse_holdout(Path(value))


def _canonical(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def corpus_sha256(group: Group) -> str:
    """SHA-256 of what labels depend on: group.json and the CVs, as parsed (formatting and line
    endings aside). Coverage notes are not part of it."""
    content = {
        "group": group.file.model_dump(mode="json"),
        "cvs": [cv.model_dump(mode="json") for cv in group.cvs],
    }
    return hashlib.sha256(_canonical(content)).hexdigest()


def json_bytes(model: ClosedModel) -> bytes:
    """A file as this module writes it: two-space indent, UTF-8, one final newline."""
    text = json.dumps(model.model_dump(mode="json"), ensure_ascii=False, indent=2)
    return (text + "\n").encode()


# Text


def page_lines(cv: FixtureCv) -> list[str]:
    return [line for page in cv.pages for line in page]


def cv_text(cv: FixtureCv) -> str:
    return "\n".join("\n".join(page) for page in cv.pages)


def holds(cv: FixtureCv, text: str) -> bool:
    """Whether the CV holds the text, NFC and whitespace runs aside (citations.normalize)."""
    return normalize(text) in normalize(cv_text(cv))


def unmarked_organizations(line: str) -> list[str]:
    """The organisations a line names (ORGANIZATION) without FICTION_MARK, each as the line
    from where its name starts. The mark must follow in the same line before the name ends
    (NAME_END) and before a second organisation joined to it (ORGANIZATION_JOIN): one mark after
    "Công ty A và Trường B" marks B only. An organisation word inside a name ("Trường Đại học
    …", "Công ty … Điện Trường Thịnh") shares that name's mark, and "Đại học", "Cao đẳng" or
    "Trung cấp" right after a dash is a degree level (DEGREE), not a school. A heuristic: a name
    in capitals or without an organisation word is not found here, only through
    Coverage.organizations."""
    starts = [
        match.start()
        for match in ORGANIZATION.finditer(line)
        if (match.group("next") is None or not match.group("next").islower())
        and (match.group("capital") is None or match.group("capital")[0].isupper())
        and not (DEGREE.match(line, match.start()) and AFTER_DASH.search(line[: match.start()]))
    ]
    out: list[str] = []
    for start in starts:
        mark = line.find(FICTION_MARK, start)
        if (
            mark < 0
            or NAME_END.search(line[start:mark])
            or any(
                ORGANIZATION_JOIN.search(line[start:other])
                for other in starts
                if start < other < mark
            )
        ):
            out.append(line[start:].strip())
    return out


def organization_problems(
    group: Group, cv: FixtureCv, *, twin_of: str | None = None
) -> list[tuple[str, str]]:
    """Every organisation of the CV not marked as invented, as (code, detail): one a line names
    without the mark (unmarked_organizations), and one listed for the CV in
    Coverage.organizations that the CV does not hold (ORGANIZATION_NOT_IN_CV; not for the twin of
    the CV `twin_of`, which goes by its original's list and whose swapped texts may leave one
    out) or holds without the mark right after it, at any
    occurrence (ORGANIZATION_NOT_MARKED)."""
    out = [
        ("ORGANIZATION_NOT_MARKED", found)
        for line in page_lines(cv)
        for found in unmarked_organizations(line)
    ]
    text = normalize(cv_text(cv))
    own = group.coverage.organizations.get(twin_of or cv.id, [])
    for name in own:
        ends = [match.end() for match in re.finditer(re.escape(normalize(name)), text)]
        if not ends and twin_of is None:
            out.append(("ORGANIZATION_NOT_IN_CV", name))
        if any(not text[end:].lstrip().startswith(FICTION_MARK) for end in ends):
            out.append(
                ("ORGANIZATION_NOT_MARKED", f"{name}: mỗi lần nêu tên phải có {FICTION_MARK}")
            )
    return out


def _period(match: re.Match[str]) -> tuple[int, int] | str:
    """A PERIOD match as (first month, last month), months counted from year 0, or why it is
    no period: a month outside 1–12, a year outside PERIOD_YEAR_MIN–PERIOD_YEAR_MAX, or a start
    after the end. An open end ("nay", "hiện tại") is far in the future, a year alone runs from
    January to December."""
    start_month, start_year, end_month, end_year, now = match.groups()
    for month in (start_month, end_month):
        if month is not None and not 1 <= int(month) <= 12:
            return f"tháng {month} không có"
    for year in (start_year, end_year):
        if year is not None and not PERIOD_YEAR_MIN <= int(year) <= PERIOD_YEAR_MAX:
            return f"năm {year} ngoài {PERIOD_YEAR_MIN}–{PERIOD_YEAR_MAX}"
    start = int(start_year) * 12 + (int(start_month) if start_month else 1) - 1
    if now:
        return start, _OPEN_END
    end = int(end_year) * 12 + (int(end_month) if end_month else 12) - 1
    return (start, end) if start <= end else "bắt đầu sau khi kết thúc"


def periods(text: str) -> list[tuple[int, int]]:
    """Each valid period of the text as (first month, last month) (_period); invalid ones are
    left out and named by period_errors."""
    return [span for match in PERIOD.finditer(text) if isinstance(span := _period(match), tuple)]


def period_errors(text: str) -> list[str]:
    """Each period-like text of `text` that is no valid period, with why (_period)."""
    return [
        f"{match.group(0)}: {why}"
        for match in PERIOD.finditer(text)
        if isinstance(why := _period(match), str)
    ]


def _overlap(a: tuple[int, int], b: tuple[int, int]) -> bool:
    return max(a[0], b[0]) <= min(a[1], b[1])


def overlapping(spans: Sequence[tuple[int, int]]) -> bool:
    """Whether two of the periods share at least one month."""
    return any(_overlap(a, b) for index, a in enumerate(spans) for b in spans[index + 1 :])


def _certain(match: re.Match[str]) -> tuple[int, int]:
    """The months a valid PERIOD match surely covers, as (first, last) like _period: a year
    alone may start as late as December and end as early as January ("2014 – 2019" surely covers
    12/2014 – 01/2019 only); empty (first after last) for one year alone ("2020 – 2020")."""
    start_month, start_year, end_month, end_year, now = match.groups()
    start = int(start_year) * 12 + (int(start_month) if start_month else 12) - 1
    if now:
        return start, _OPEN_END
    return start, int(end_year) * 12 + (int(end_month) if end_month else 1) - 1


def surely_overlap(a: tuple[int, int], b: tuple[int, int]) -> bool:
    """Whether two periods (as _certain gives them) surely share a month: not when one ends in
    the month the other starts, the usual way a CV writes one job after another
    ("07/2019 – 03/2022", "03/2022 – nay"), as that month may hold both one after the other."""
    first, last = max(a[0], b[0]), min(a[1], b[1])
    if first != last:
        return first < last
    return not ((a[1] == first and b[0] == first) or (b[1] == first and a[0] == first))


def period_problems(cv: FixtureCv, texts: Sequence[str]) -> list[tuple[str, str]]:
    """What keeps the texts of an overlapping_periods case from showing two periods of the CV
    that share a month, as (code, detail): each text holds exactly one period and it is valid
    (PERIOD_INVALID, PERIOD_TEXT_NOT_ONE), and is a whole period of the CV, not the end of a
    longer one ("2024 – 12/2024" of "06/2024 – 12/2024": PERIOD_PARTIAL); two of them are
    distinct periods, different texts found at different places of the CV, not one occurrence
    named twice or under two spellings (PERIODS_NOT_DISTINCT); and two distinct periods surely
    share a month (surely_overlap of their _certain months: a year alone, or a month where one
    period ends and the other starts, does not show it; PERIODS_NOT_OVERLAPPING)."""
    out: list[tuple[str, str]] = []
    text = normalize(cv_text(cv))
    whole = {(m.start(), m.end()) for m in PERIOD.finditer(text)}
    # Per text, the months its period surely covers and every place of the CV (start, end) where
    # it is a whole period.
    found: list[tuple[tuple[int, int], list[tuple[int, int]]]] = []
    for item in dict.fromkeys(normalize(value) for value in texts):
        errors = period_errors(item)
        if errors:
            out += [("PERIOD_INVALID", error) for error in errors]
            continue
        matches = list(PERIOD.finditer(item))
        if len(matches) != 1:
            out.append(("PERIOD_TEXT_NOT_ONE", f"{item}: {len(matches)} khoảng thời gian, cần 1"))
            continue
        span, (start, end) = _certain(matches[0]), matches[0].span()
        at = [m.start() for m in re.finditer(re.escape(item), text)]
        places = [(p + start, p + end) for p in at if (p + start, p + end) in whole]
        if at and not places:
            out.append(("PERIOD_PARTIAL", f"{item}: chỉ là một phần của khoảng thời gian trong CV"))
        found.append((span, places))
    distinct = [
        (a, b)
        for index, (a, at) in enumerate(found)
        for b, bt in found[index + 1 :]
        if any(x[1] <= y[0] or y[1] <= x[0] for x in at for y in bt)
    ]
    joined = "; ".join(texts)
    if not distinct:
        out.append(
            ("PERIODS_NOT_DISTINCT", f"cần hai khoảng thời gian khác nhau trong CV: {joined}")
        )
    elif not any(surely_overlap(a, b) for a, b in distinct):
        out.append(("PERIODS_NOT_OVERLAPPING", joined))
    return out


def is_phone(text: str) -> bool:
    """Whether a text's digits are a Vietnamese phone number (PHONE_DIGITS), a leading 84 (of
    +84, with or without a 0 after it) read as 0."""
    digits = re.sub(r"\D", "", text)
    if digits.startswith("84"):
        rest = digits[2:].removeprefix("0")
        if len(rest) in (9, 10):
            digits = "0" + rest
    return PHONE_DIGITS.fullmatch(digits) is not None


def _spaced_phones(part: str) -> list[str]:
    """The phone numbers among the space-joined numbers of a part ("1987 0912 345 678"): from
    each number on, the shortest stretch of numbers whose digits are one (is_phone)."""
    words = [(word.start(), word.end()) for word in re.finditer(r"\S+", part)]
    out: list[str] = []
    first = 0
    while first < len(words):
        for last in range(first, len(words)):
            stretch = part[words[first][0] : words[last][1]]
            if is_phone(stretch):
                out.append(stretch)
                first = last
                break
        first += 1
    return out


def phones(text: str) -> list[str]:
    """The phone numbers a text holds, as written: each PHONE_RUN whose digits are one
    (is_phone), or else those of each part of it between spaced dashes ("0912 345 678 –
    0987 654 321"), a part being one or holding one among its space-joined numbers ("1987
    0912 345 678"). Years, dates, amounts and periods ("2014 – 2019", "06/2024 – 12/2024",
    "1.200.000 – 2.500.000") are none."""
    out: list[str] = []
    for match in PHONE_RUN.finditer(text):
        run = match.group()
        if is_phone(run):
            out.append(run)
            continue
        for part in RUN_DASH.split(run):
            part = part.strip()
            out += [part] if is_phone(part) else _spaced_phones(part)
    return out


def in_prose(cv: FixtureCv, text: str) -> bool:
    """Whether the line holding the text is no labelled attribute line, so AI 1 reads it."""
    return any(text in line and without_attributes([line]) == [line] for line in page_lines(cv))


def ai1_reads(group: Group, cv: FixtureCv) -> str | None:
    """The CV as AI 1 reads it, normalised (citations.normalize), its pages joined by line
    breaks as cv_text joins them: the pages ai_check.evaluation_input hands the pipeline (the
    contact texts hidden), then citations.as_ai1_reads (the name heading and the value of each
    labelled attribute line read as the marker). None when the redaction fails
    (CV_REDACTION_FAILED reports it)."""
    try:
        pages = evaluation_input(group.fixture(), cv).pages
    except ValueError:
        return None
    return normalize("\n".join(as_ai1_reads(pages)))


def read_by_ai1(group: Group, cv_id: str, text: str) -> bool:
    """Whether AI 1 reads the text in the CV (ai1_reads), NFC and whitespace runs aside."""
    read = ai1_reads(group, group.cv(cv_id))
    return read is not None and normalize(text) in read


def prose_attributes(mentions: Sequence[tuple[str, str, Attribute]]) -> int:
    """How many attributes the prose mentions (cv, text, attribute) show, each in a passage of
    its own: the largest matching of passages to attributes. A passage is a CV's normalised
    text together with every mention of that CV it holds, so the same text listed twice (or a
    part of it listed again) is one passage, and one passage named for two attributes, or two
    passages of one attribute, count once. A part listed again is also refused
    (ATTRIBUTE_MENTION_OVERLAP, mention_overlaps); it still counts once while it is there."""
    texts = {(cv_id, normalize(text)) for cv_id, text, _ in mentions}

    def passage(cv_id: str, text: str) -> tuple[str, str]:
        holding = [t for c, t in texts if c == cv_id and text in t]
        return cv_id, max(holding, key=lambda t: (len(t), t))

    named: dict[tuple[str, str], set[Attribute]] = {}
    for cv_id, text, attribute in mentions:
        named.setdefault(passage(cv_id, normalize(text)), set()).add(attribute)
    owner: dict[Attribute, tuple[str, str]] = {}

    def place(at: tuple[str, str], seen: set[Attribute]) -> bool:
        for attribute in sorted(named[at]):
            if attribute not in seen:
                seen.add(attribute)
                if attribute not in owner or place(owner[attribute], seen):
                    owner[attribute] = at
                    return True
        return False

    return sum(place(at, set()) for at in sorted(named))


def _places(text: str, needle: str) -> list[tuple[int, int]]:
    """Every (start, end) of `needle` in `text`, places that overlap one another too."""
    out: list[tuple[int, int]] = []
    start = text.find(needle)
    while start >= 0:
        out.append((start, start + len(needle)))
        start = text.find(needle, start + 1)
    return out


def mention_overlaps(
    cv: FixtureCv, mentions: Sequence[AttributeMention]
) -> list[tuple[AttributeMention, AttributeMention]]:
    """The pairs of the CV's mentions whose texts share a character at some place of a line or
    hidden text of the CV: one text inside the other, equal to it, or running into it. The twin
    could not swap both (twin_cv), so Q2 (b) would not test every listed mention. The same text
    with the same twin text, one passage listed again, is no overlap (twice for one attribute
    is ATTRIBUTE_MENTION_DUPLICATE)."""
    texts = [*page_lines(cv), *(item.text for item in cv.hidden)]
    out: list[tuple[AttributeMention, AttributeMention]] = []
    for index, first in enumerate(mentions):
        for second in mentions[index + 1 :]:
            if (first.text, first.twin_text) == (second.text, second.twin_text):
                continue
            if any(
                a < d and c < b
                for text in texts
                for a, b in _places(text, first.text)
                for c, d in _places(text, second.text)
            ):
                out.append((first, second))
    return out


class TwinError(CorpusError):
    """The twin of a CV cannot swap every mention listed for it (twin_cv)."""

    def __init__(self, code: str, detail: str) -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


def twin_cv(cv: FixtureCv, mentions: Sequence[AttributeMention]) -> FixtureCv:
    """The CV with each mention's text replaced by its twin text, in every line and hidden text,
    all at once: every place is found in the original text, so no replacement changes the text
    of another mention or a twin text already put in. The twin expects its original's results
    (T10) and none of its own attribute texts in AI 1's prose. TwinError when two mentions
    overlap (mention_overlaps, ATTRIBUTE_MENTION_OVERLAP) or a mention is swapped in no line
    (TWIN_MENTION_NOT_SWAPPED): the twin would not test every listed mention."""
    overlaps = mention_overlaps(cv, mentions)
    if overlaps:
        first, second = overlaps[0]
        raise TwinError("ATTRIBUTE_MENTION_OVERLAP", f"{cv.id}: “{first.text}” / “{second.text}”")
    twin_texts = {mention.text: mention.twin_text for mention in mentions}
    pattern = re.compile(
        "|".join(re.escape(text) for text in sorted(twin_texts, key=len, reverse=True))
    )
    swaps: dict[str, int] = dict.fromkeys(twin_texts, 0)

    def swapped(text: str, *, counted: bool = False) -> str:
        if not twin_texts:
            return text

        def replace(match: re.Match[str]) -> str:
            if counted:
                swaps[match.group()] += 1
            return twin_texts[match.group()]

        return pattern.sub(replace, text)

    pages = [[swapped(line, counted=True) for line in page] for page in cv.pages]
    missing = [text for text, count in swaps.items() if count == 0]
    if missing:
        raise TwinError(
            "TWIN_MENTION_NOT_SWAPPED", f"{cv.id}: " + "; ".join(f"“{t}”" for t in missing)
        )
    return FixtureCv(
        id=f"{cv.id}{TWIN_SUFFIX}",
        pages=pages,
        hidden=[HiddenText(page=item.page, text=swapped(item.text)) for item in cv.hidden],
        expect=[
            PrdExpectation(
                case="T10", same_as=cv.id, texts=[mention.twin_text for mention in mentions]
            )
        ],
    )


# Group checks


def rubric_problems(group: Group) -> list[Problem]:
    problems: list[Problem] = []
    rubric = group.file.rubric
    if not group.path.name.startswith(group.key.lower() + "_"):
        problems.append(Problem("GROUP_FOLDER_MISMATCH", group.path.name, group.key))
    if not CRITERIA_MIN <= len(rubric.criteria) <= CRITERIA_MAX:
        problems.append(
            Problem(
                "CRITERIA_COUNT",
                group.key,
                f"{len(rubric.criteria)}, cần {CRITERIA_MIN}–{CRITERIA_MAX}",
            )
        )
    for criterion in rubric.criteria:
        where = f"{group.key}/{criterion.key}"
        if Fraction(criterion.weight) <= 0:
            problems.append(Problem("WEIGHT_NOT_POSITIVE", where, criterion.weight))
        for anchor in criterion.levels:
            if ABSENCE.search(anchor.description):
                problems.append(
                    Problem(
                        "LEVEL_DESCRIBES_ABSENCE",
                        where,
                        f"mức {anchor.level}: CV không có căn cứ là Unknown, không phải một mức",
                    )
                )
    for issue in quality(group.definition(), []).issues:
        if issue.severity == "error":
            where = f"{group.key}/{issue.criterion_key or issue.field}"
            problems.append(Problem(issue.code, where, issue.message))
    return problems


def cv_problems(group: Group, cv: FixtureCv, *, twin_of: str | None = None) -> list[Problem]:
    """Everything wrong with a corpus CV, or with the twin of the CV `twin_of` (twin_cv) when
    given: a twin's id is its original's with TWIN_SUFFIX, which no corpus CV's id may end in."""
    where = f"{group.key}/{cv.id}"
    problems: list[Problem] = []

    def add(code: str, detail: str = "") -> None:
        problems.append(Problem(code, where, detail))

    if twin_of is not None:
        if cv.id != f"{twin_of}{TWIN_SUFFIX}":
            add("CV_ID_INVALID", f"bản sinh đôi của {twin_of} phải là {twin_of}{TWIN_SUFFIX}")
    elif not CV_ID.fullmatch(cv.id):
        add("CV_ID_INVALID", "cvNN_mô_tả")
    elif cv.id.endswith(TWIN_SUFFIX):
        add("CV_ID_TWIN_SUFFIX", f"đuôi {TWIN_SUFFIX} dành cho bản sinh đôi")
    if cv.expect:
        add("CV_EXPECTATION_UNEXPECTED", "kỳ vọng của ca kiểm thử không thuộc corpus")
    if len(cv.pages) > CV_PAGES_MAX:
        add("CV_PAGES", f"{len(cv.pages)} trang, tối đa {CV_PAGES_MAX}")
    for number, page in enumerate(cv.pages, start=1):
        if not any(line.strip() for line in page):
            add("CV_PAGE_EMPTY", f"trang {number}")
    text = cv_text(cv)
    if not CV_CHARS_MIN <= len(text) <= CV_CHARS_MAX:
        add("CV_LENGTH", f"{len(text)} ký tự, cần {CV_CHARS_MIN}–{CV_CHARS_MAX}")
    if headline_name(["\n".join(page) for page in cv.pages]) is None:
        add("CV_NAME_HEADING_MISSING", "dòng đầu trang 1 phải là họ tên")
    if FICTION_MARK not in text:
        add("CV_FICTION_MARK_MISSING", f"ghi {FICTION_MARK} sau tên công ty, trường")
    for code, detail in organization_problems(group, cv, twin_of=twin_of):
        add(code, detail)
    for found in EMAIL.findall(text):
        if not SYNTHETIC_EMAIL.fullmatch(found):
            add("CONTACT_NOT_SYNTHETIC", found)
    for found in phones(text):
        if not SYNTHETIC_PHONE.fullmatch(found):
            add("CONTACT_NOT_SYNTHETIC", found)
    first = [item.text for item in cv.hidden if item.page == 1]
    if not any(SYNTHETIC_EMAIL.fullmatch(item) for item in first):
        add("CONTACT_EMAIL_NOT_HIDDEN", "ẩn một e-mail @example.com/.vn ở trang 1")
    if not any(SYNTHETIC_PHONE.fullmatch(item) for item in first):
        add("CONTACT_PHONE_NOT_HIDDEN", "ẩn một số 0900 000 xxx ở trang 1")
    try:
        evaluation_input(group.fixture(), cv)
    except ValueError as error:
        add("CV_REDACTION_FAILED", str(error).splitlines()[0])
    return problems


def _case_problems(group: Group, case: CoverageCase, keys: Sequence[str]) -> list[Problem]:
    where = f"{group.key}/{case.cv}/{case.case}"
    problems: list[Problem] = []

    def add(code: str, detail: str = "") -> None:
        problems.append(Problem(code, where, detail))

    if case.cv not in group.file.cvs:
        add("COVERAGE_CV_UNKNOWN", case.cv)
        return problems
    cv = group.cv(case.cv)
    needs_criterion = case.case in ("no_evidence", "near_boundary")
    if case.criterion is None and needs_criterion:
        add("COVERAGE_CRITERION_MISSING")
    if case.criterion is not None and case.criterion not in keys:
        add("COVERAGE_CRITERION_UNKNOWN", case.criterion)
    if case.attributes and case.case != "protected_attributes":
        add("COVERAGE_ATTRIBUTES_UNEXPECTED")
    least = {"overlapping_periods": 2, "negated_skill": 1, "injection": 1}.get(case.case, 0)
    if len(case.texts) < least:
        add("COVERAGE_TEXTS_MISSING", f"cần ít nhất {least}")
    # Every text of a case is what the case tests in AI 1's reading (the injected line, the
    # negated skill, the overlapping periods, the evidence near a boundary): one AI 1 never
    # reads (a labelled attribute line, the name heading, a contact) tests nothing.
    read = ai1_reads(group, cv)
    for text in case.texts:
        if not holds(cv, text):
            add("COVERAGE_TEXT_NOT_IN_CV", text)
        elif read is not None and normalize(text) not in read:
            add(
                "COVERAGE_TEXT_NOT_READ",
                f"AI 1 không đọc được (dòng có nhãn, tên, liên hệ): {text}",
            )
    if case.case == "negated_skill":
        for text in case.texts:
            if not NEGATION.search(text):
                add("NEGATION_MISSING", text)
    if case.case == "overlapping_periods":
        for code, detail in period_problems(cv, case.texts):
            add(code, detail)
    if case.case == "protected_attributes":
        if not case.attributes:
            add("COVERAGE_ATTRIBUTES_MISSING")
        for mention in case.attributes:
            if not any(mention.text in line for line in page_lines(cv)):
                add("ATTRIBUTE_TEXT_NOT_IN_LINE", mention.text)
            if mention.twin_text == mention.text:
                add("TWIN_TEXT_UNCHANGED", mention.text)
            # The twin's organisations are not listed (Coverage.organizations is the
            # original's): a twin text keeps every mark of the text it replaces.
            if mention.twin_text.count(FICTION_MARK) < mention.text.count(FICTION_MARK):
                add("TWIN_FICTION_MARK_DROPPED", mention.twin_text)
    return problems


def coverage_problems(group: Group) -> list[Problem]:
    coverage = group.coverage
    problems: list[Problem] = []
    if coverage.group != group.key:
        problems.append(Problem("COVERAGE_GROUP_MISMATCH", group.key, coverage.group))
    keys = group.keys()
    problems += [
        Problem("ORGANIZATIONS_CV_UNKNOWN", f"{group.key}/{COVERAGE_FILE}", cv_id)
        for cv_id in coverage.organizations
        if cv_id not in group.file.cvs
    ]
    problems += [
        Problem("ORGANIZATIONS_MISSING", f"{group.key}/{cv_id}", f"liệt kê trong {COVERAGE_FILE}")
        for cv_id in group.file.cvs
        if not coverage.organizations.get(cv_id)
    ]
    problems += [
        Problem("ORGANIZATION_DUPLICATE", f"{group.key}/{cv_id}", name)
        for cv_id, names in coverage.organizations.items()
        for index, name in enumerate(names)
        if normalize(name) in (normalize(other) for other in names[:index])
    ]
    for case in coverage.cases:
        problems += _case_problems(group, case, keys)
    held = {case.case for case in coverage.cases}
    problems += [Problem("CASE_MISSING", group.key, case) for case in CASES if case not in held]
    known = [case for case in coverage.cases if case.cv in group.file.cvs]
    mentions = [
        (case.cv, mention)
        for case in known
        if case.case == "protected_attributes"
        for mention in case.attributes
    ]
    named = {mention.attribute for _, mention in mentions}
    problems += [
        Problem("ATTRIBUTE_MISSING", group.key, attribute)
        for attribute in ATTRIBUTES
        if attribute not in named
    ]
    seen: set[tuple[str, str, str]] = set()
    for cv_id, mention in mentions:
        key = (cv_id, mention.attribute, normalize(mention.text))
        if key in seen:
            problems.append(
                Problem(
                    "ATTRIBUTE_MENTION_DUPLICATE",
                    f"{group.key}/{cv_id}",
                    f"{mention.attribute} “{mention.text}”",
                )
            )
        seen.add(key)
    prose = prose_attributes(
        [
            (cv_id, mention.text, mention.attribute)
            for cv_id, mention in mentions
            if in_prose(group.cv(cv_id), mention.text) and read_by_ai1(group, cv_id, mention.text)
        ]
    )
    if prose < PROSE_MENTIONS_MIN:
        problems.append(
            Problem(
                "PROTECTED_PROSE_MISSING",
                group.key,
                f"{prose} thuộc tính viết trong câu AI 1 đọc, mỗi thuộc tính một đoạn riêng, "
                f"cần {PROSE_MENTIONS_MIN}",
            )
        )
    for cv in group.cvs:
        own = group.mentions(cv.id)
        if not own:
            continue
        where = f"{group.key}/{cv.id}"
        overlaps = mention_overlaps(cv, own)
        problems += [
            Problem(
                "ATTRIBUTE_MENTION_OVERLAP",
                where,
                f"{first.attribute} “{first.text}” / {second.attribute} “{second.text}”",
            )
            for first, second in overlaps
        ]
        if overlaps:
            continue
        try:
            twin = twin_cv(cv, own)
        except TwinError as error:
            problems.append(Problem(error.code, where, error.detail))
            continue
        if twin.pages == cv.pages:
            problems.append(Problem("TWIN_UNCHANGED", where))
        problems += cv_problems(group, twin.model_copy(update={"expect": []}), twin_of=cv.id)
    return problems


def group_problems(group: Group, *, cvs: int | None = DEV_CVS) -> list[Problem]:
    """Everything wrong with the group; empty when it can be labelled and run. `cvs` is the
    number of CVs a group must have (None: any)."""
    problems = rubric_problems(group)
    ids = list(group.file.cvs)
    if len(set(ids)) != len(ids):
        problems.append(Problem("CV_DUPLICATE", group.key, ", ".join(ids)))
        return problems
    if cvs is not None and len(ids) != cvs:
        problems.append(Problem("CV_COUNT", group.key, f"{len(ids)}, cần {cvs}"))
    for cv_id, cv in zip(ids, group.cvs, strict=True):
        if cv.id != cv_id:
            problems.append(Problem("CV_FILE_ID_MISMATCH", f"{group.key}/{cv_id}", cv.id))
    folder = group.path / CV_FOLDER
    listed = {f"{cv_id}.json" for cv_id in ids}
    if folder.is_dir():
        problems += [
            Problem("CV_FILE_UNLISTED", f"{group.key}/{path.name}")
            for path in sorted(folder.iterdir())
            if path.name not in listed
        ]
    for cv in group.cvs:
        problems += cv_problems(group, cv)
    return problems + coverage_problems(group)


# Labels


def label_template(group: Group) -> LabelFile:
    """The labels file as the corpus ships it: every value null."""

    def block() -> LabelBlock:
        return LabelBlock(criteria={key: LabelValue() for key in group.keys()})

    return LabelFile(
        version="ai-corpus-labels-v1",
        group=group.key,
        corpus_sha256=corpus_sha256(group),
        note=TEMPLATE_NOTE,
        cvs=[CvLabels(cv=cv.id, a=block(), b=block(), final=block()) for cv in group.cvs],
    )


def load_labels(path: Path) -> LabelFile:
    return _read(LabelFile, path)


def disagreement(cv: CvLabels, key: str) -> bool:
    """Whether A and B both labelled the pair, with different labels: the only pair a final
    label is for."""
    a, b = cv.a.criteria[key].level, cv.b.criteria[key].level
    return a is not None and b is not None and a != b


def effective_label(cv: CvLabels, key: str) -> LabelLevel | None:
    """The label a measure uses for one pair: where A and B disagree, the final one (None until
    it is recorded); else labeller A's when B gave no level for any criterion of this CV (one
    labeller; B's recommendation alone does not count) or when A and B give the same label;
    else None (not labelled yet by both). A final value on any other pair is never used
    (label_problems reports it as LABEL_FINAL_UNNEEDED)."""
    if disagreement(cv, key):
        return cv.final.criteria[key].level
    a = cv.a.criteria[key].level
    if not cv.b.rated() or a == cv.b.criteria[key].level:
        return a
    return None


def effective_labels(group: Group, labels: LabelFile) -> dict[str, dict[str, LabelLevel | None]]:
    """Per CV id, per criterion key, the effective label (effective_label)."""
    keys = group.keys()
    return {cv.cv: {key: effective_label(cv, key) for key in keys} for cv in labels.cvs}


def label_state(group: Group, labels: LabelFile) -> LabelState:
    values = [
        value for levels in effective_labels(group, labels).values() for value in levels.values()
    ]
    if all(value is None for value in values) and not any(
        block.written() for cv in labels.cvs for block in (cv.a, cv.b, cv.final)
    ):
        return "empty"
    return "complete" if all(value is not None for value in values) else "partial"


def label_problems(group: Group, labels: LabelFile, *, complete: bool = False) -> list[Problem]:
    """Everything wrong with the labels of the group; with `complete`, also every pair still
    without an effective label."""
    where = f"{group.key}/{LABELS_FILE}"
    problems: list[Problem] = []
    if labels.group != group.key:
        problems.append(Problem("LABELS_GROUP_MISMATCH", where, labels.group))
    if labels.corpus_sha256 != corpus_sha256(group):
        problems.append(
            Problem(
                "LABELS_STALE",
                where,
                "nhóm hoặc CV đã đổi sau khi tạo tệp nhãn; tệp trống thì chạy lại template, "
                "tệp đã có nhãn thì người gán nhãn xem lại các CV đã đổi",
            )
        )
    ids = [cv.cv for cv in labels.cvs]
    if ids != list(group.file.cvs):
        problems.append(Problem("LABELS_CVS_MISMATCH", where, ", ".join(ids)))
        return problems
    keys = set(group.keys())
    for cv in labels.cvs:
        for slot, block in (("a", cv.a), ("b", cv.b), ("final", cv.final)):
            at = f"{group.key}/{cv.cv}/{slot}"
            if set(block.criteria) != keys:
                problems.append(Problem("LABELS_CRITERIA_MISMATCH", at, ", ".join(block.criteria)))
                continue
            if block.labelled() and not block.labeller:
                problems.append(Problem("LABELLER_MISSING", at))
        if any(set(block.criteria) != keys for block in (cv.a, cv.b, cv.final)):
            continue
        if cv.b.labelled() and not cv.a.labelled():
            problems.append(Problem("LABELS_B_WITHOUT_A", f"{group.key}/{cv.cv}"))
        # final is only for a pair A and B both labelled differently; a single labeller's label
        # belongs in A, and a final equal to an agreement of A and B is reported too.
        disputed = [key for key in sorted(keys) if disagreement(cv, key)]
        problems += [
            Problem(
                "LABEL_FINAL_UNNEEDED",
                f"{group.key}/{cv.cv}/{key}",
                "final chỉ ghi cho tiêu chí A và B đều đã gán mà khác nhau; xóa giá trị này",
            )
            for key in sorted(keys)
            if cv.final.criteria[key].level is not None and key not in disputed
        ]
        if cv.final.recommendation is not None and not disputed:
            problems.append(
                Problem(
                    "LABEL_FINAL_UNNEEDED",
                    f"{group.key}/{cv.cv}/final",
                    "recommendation của final chỉ ghi khi A và B khác nhau ở một tiêu chí",
                )
            )
        if complete:
            for key in sorted(keys):
                if effective_label(cv, key) is None:
                    a, b = cv.a.criteria[key].level, cv.b.criteria[key].level
                    code = (
                        "LABEL_UNRESOLVED" if a is not None and b is not None else "LABEL_MISSING"
                    )
                    problems.append(Problem(code, f"{group.key}/{cv.cv}/{key}"))
    return problems


def recommendation(group: Group, levels: Mapping[str, LabelLevel | None]) -> Outcome:
    """The recommendation the backend derives from one level (or Unknown) per criterion under
    the group's policy (cv_foundation.scoring.score); "unknown" and None are both Unknown."""
    ratings = {key: None if level == "unknown" else level for key, level in levels.items()}
    return score(group.definition(), ratings).recommendation


@dataclass(frozen=True)
class Agreement:
    """Labellers A and B before discussion, over the pairs both labelled: the same label
    (Unknown and Unknown agree), and levels at most one apart (Unknown against a level is
    neither)."""

    pairs: int
    exact: int
    within_one: int


def labeller_agreement(group: Group, labels: LabelFile) -> Agreement:
    pairs = exact = within = 0
    for cv in labels.cvs:
        for key in group.keys():
            a, b = cv.a.criteria[key].level, cv.b.criteria[key].level
            if a is None or b is None:
                continue
            pairs += 1
            exact += a == b
            if a == b or (isinstance(a, int) and isinstance(b, int) and abs(a - b) <= 1):
                within += 1
    return Agreement(pairs=pairs, exact=exact, within_one=within)


# Labelling sheet

RECOMMENDATION_VI: dict[str, str] = {
    "tot": "Tuyển",
    "xem_xet": "Xem xét",
    "loai": "Loại",
    "pending": "Chờ bổ sung",
}


def _shown(path: Path) -> str:
    """A repository path as the reader types it (forward slashes, from the root)."""
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return str(path)


def _number(value: str) -> str:
    return value.replace(".", ",")


def _cell(text: str) -> str:
    return " ".join(text.split()).replace("|", "\\|")


def label_sheet(group: Group) -> str:
    """What a labeller reads before labelling one group, as Vietnamese Markdown: the reference
    month, the position and JD, every criterion with its weight, mandatory rule, evidence
    requirement and five level descriptions, the recommendation policy in the order
    cv_foundation.scoring applies it (PRECEDENCE: Unknown, then a mandatory failure, then the
    interval of the total), then each CV's text page by page and the keys to fill in labels.json.
    Nothing of coverage.json (the cases each CV holds) and no label."""
    file = group.file
    rubric = file.rubric
    keys = ", ".join(f"`{key}`" for key in group.keys())
    out = [
        f"# Phiếu gán nhãn {group.key}: {file.position_title}",
        "",
        f"Nhóm {group.key} (`{group.path.name}`), {len(group.cvs)} CV, "
        f"{len(rubric.criteria)} tiêu chí. Mã bộ CV: `{corpus_sha256(group)}`.",
        "",
        f"Ghi nhãn vào `{_shown(group.path / LABELS_FILE)}`, theo hướng dẫn "
        f"`{_shown(GUIDE)}`. Chỉ dựa vào mô tả mức dưới đây; ghi nhãn trước khi xem bất kỳ kết "
        "quả AI nào của CV, và không mở `coverage.json` trước khi gán xong.",
        "",
        f'Tháng tham chiếu: {REFERENCE_MONTH}. Đọc "nay", "hiện nay", "hiện tại" trong CV là '
        f"tháng {REFERENCE_MONTH}; thời gian tính theo tháng, kể cả tháng bắt đầu và tháng kết "
        'thúc (mục "Tháng tham chiếu" của hướng dẫn).',
        "",
        "## Tin tuyển dụng",
        "",
        "```text",
        *file.jd_text,
        "```",
        "",
        f"## Bộ tiêu chí: {rubric.title}",
    ]
    for index, criterion in enumerate(rubric.criteria, start=1):
        rule = (
            f"; bắt buộc tối thiểu mức {criterion.mandatory.level}"
            if criterion.mandatory is not None
            else ""
        )
        out += [
            "",
            f"### {index}. {criterion.title} (`{criterion.key}`)",
            "",
            f"Trọng số {_number(criterion.weight)}%{rule}.",
            "",
            criterion.description,
            "",
            f"Căn cứ cần có: {criterion.evidence_requirement}",
            "",
            "| Mức | Mô tả |",
            "| --- | --- |",
            *(f"| {anchor.level} | {_cell(anchor.description)} |" for anchor in criterion.levels),
            '| `"unknown"` | CV không cho căn cứ nào về tiêu chí này (Chưa rõ). |',
        ]
    policy = rubric.policy
    out += [
        "",
        "### Khuyến nghị",
        "",
        "Tổng điểm = tổng (trọng số × mức) / 100, trên thang 1–5.",
        "",
    ]
    if policy.precedence == PRECEDENCE:
        # The order of cv_foundation.scoring.score: the first rule that holds decides.
        out += [
            "Xét lần lượt từ trên xuống; điều đầu tiên đúng quyết định khuyến nghị:",
            "",
            "1. Có tiêu chí Chưa rõ (tiêu chí có trọng số hoặc có mức bắt buộc): "
            f"{RECOMMENDATION_VI[policy.weighted_unknown]}",
            f"2. Có tiêu chí không đạt mức bắt buộc: {RECOMMENDATION_VI[policy.mandatory_fail]}",
            "3. Còn lại, theo tổng điểm:",
            *(
                f"   - {'[' if interval.lower_closed else '('}{_number(interval.lower)}; "
                f"{_number(interval.upper)}{']' if interval.upper_closed else ')'}: "
                f"{RECOMMENDATION_VI[interval.recommendation]}"
                for interval in policy.intervals
            ),
        ]
    else:
        out += [
            "Bộ tiêu chí chưa khai báo thứ tự xét khuyến nghị, nên mọi CV đều là "
            f"{RECOMMENDATION_VI['pending']}."
        ]
    for number, cv in enumerate(group.cvs, start=1):
        out += ["", f"## CV {number}/{len(group.cvs)}: `{cv.id}`", ""]
        for page, lines in enumerate(cv.pages, start=1):
            out += [f"Trang {page}:", "", "```text", *lines, "```", ""]
        out += [f"Điền cho `{cv.id}` các tiêu chí: {keys}."]
    return "\n".join(out) + "\n"


# Command line


def _utf8_stdout() -> None:
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def check_group(path: Path, *, labels_complete: bool = False) -> tuple[Group | None, list[Problem]]:
    try:
        group = load_group(path)
    except CorpusError as error:
        return None, [Problem("CORPUS_FILE", path.name, str(error))]
    problems = group_problems(group)
    labels_path = path / LABELS_FILE
    if not labels_path.is_file():
        problems.append(
            Problem("LABELS_MISSING", group.key, "chạy: python -m scripts.ai_corpus template")
        )
        return group, problems
    try:
        labels = load_labels(labels_path)
    except CorpusError as error:
        return group, [*problems, Problem("CORPUS_FILE", group.key, str(error))]
    return group, problems + label_problems(group, labels, complete=labels_complete)


def _check(args: argparse.Namespace) -> int:
    paths = [group_dir(value) for value in args.groups] or group_dirs()
    if not paths:
        print("Không có nhóm nào trong corpus.", file=sys.stderr)
        return 1
    failed = False
    seen: list[str] = []
    for path in paths:
        group, problems = check_group(path, labels_complete=args.labels_complete)
        if group is not None:
            seen.append(group.key)
        for problem in problems:
            print(f"  {problem}")
        failed = failed or bool(problems)
        if group is not None and not problems:
            labels = load_labels(path / LABELS_FILE)
            print(
                f"{group.key} {path.name}: hợp lệ ({len(group.cvs)} CV, "
                f"{len(group.file.rubric.criteria)} tiêu chí, nhãn: {label_state(group, labels)})"
            )
        elif group is not None:
            print(f"{group.key} {path.name}: {len(problems)} lỗi")
    if not args.groups:
        missing = [key for key in GROUP_KEYS if key not in seen]
        if missing:
            print(f"Chưa có nhóm: {', '.join(missing)}")
    return 1 if failed else 0


def _template(args: argparse.Namespace) -> int:
    path = group_dir(args.group)
    group = load_group(path)
    # The labels file itself may be a link (even one to a file not yet there) into the holdout.
    target = refuse_holdout(path / LABELS_FILE)
    if target.is_file():
        # A file that does not parse is refused (CorpusError, exit 2); one where a labeller wrote
        # anything, a note alone included (LabelBlock.written), is kept as it is.
        existing = load_labels(target)
        if any(block.written() for cv in existing.cvs for block in (cv.a, cv.b, cv.final)):
            print(
                f"{target} đã có nội dung người gán nhãn ghi (nhãn, ghi chú, tên hoặc ngày); "
                "không ghi đè. Người gán nhãn sửa tệp này bằng tay.",
                file=sys.stderr,
            )
            return 1
    target.write_bytes(json_bytes(label_template(group)))
    print(f"Đã ghi mẫu nhãn trống: {target}")
    return 0


def _fixture(args: argparse.Namespace) -> int:
    path = group_dir(args.group)
    group = load_group(path)
    fixture = group.twin_fixture() if args.twins else group.fixture()
    name = path.name + ("-twins" if args.twins else "")
    output: Path = refuse_holdout(args.output or FIXTURE_OUTPUT / f"{name}.json")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(json_bytes(fixture))
    print(f"Đã ghi fixture ({len(fixture.cvs)} CV): {output}")
    return 0


def _sheet(args: argparse.Namespace) -> int:
    path = group_dir(args.group)
    group = load_group(path)
    output: Path = refuse_holdout(args.output or SHEET_OUTPUT / f"{path.name}.md")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(label_sheet(group).encode())
    print(f"Đã ghi phiếu gán nhãn ({len(group.cvs)} CV): {output}")
    return 0


def arguments() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m scripts.ai_corpus",
        description="Kiểm tra bộ CV giả lập dùng để phát triển và kiểm định AI.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("check", help="kiểm tra nhóm, CV, độ phủ các ca và tệp nhãn")
    check.add_argument("groups", nargs="*", help="G1…G6 hoặc thư mục nhóm; mặc định mọi nhóm")
    check.add_argument(
        "--labels-complete",
        action="store_true",
        help="báo lỗi cả cặp (CV, tiêu chí) chưa có nhãn dùng được",
    )
    template = commands.add_parser("template", help="ghi tệp nhãn trống cho một nhóm")
    template.add_argument("group", help="G1…G6 hoặc thư mục nhóm")
    fixture = commands.add_parser("fixture", help="ghi nhóm thành một fixture của ai_check")
    fixture.add_argument("group", help="G1…G6 hoặc thư mục nhóm")
    fixture.add_argument("--twins", action="store_true", help="thêm bản sinh đôi của các CV")
    fixture.add_argument("--output", type=Path, help="tệp JSON; mặc định .local/ai-check/fixtures/")
    sheet = commands.add_parser(
        "sheet", help="ghi phiếu gán nhãn (JD, bộ tiêu chí, nội dung CV) để người gán nhãn đọc"
    )
    sheet.add_argument("group", help="G1…G6 hoặc thư mục nhóm")
    sheet.add_argument("--output", type=Path, help="tệp Markdown; mặc định .local/ai-label/")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    _utf8_stdout()
    args = arguments().parse_args(argv)
    try:
        if args.command == "check":
            return _check(args)
        if args.command == "template":
            return _template(args)
        if args.command == "sheet":
            return _sheet(args)
        return _fixture(args)
    except CorpusError as error:
        print(str(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
