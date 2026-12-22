"""Synthetic tests for the keyword match (kr-v2) and its synonym table.

Original tests by Gemini (G5), adapted: no fuzzy matching, no free phrases from descriptions or
the JD, accent-aware matching, proxy words, the counts/scores split and ties in input order.
"""

from __future__ import annotations

import itertools
import re
import time
import unicodedata

import pytest
from cv_worker import keyword_rank, pdf_normalization, text_fold
from cv_worker.keyword_rank import (
    MAX_GROUP_TERM_FREQ,
    VERSION,
    DocumentCounts,
    DocumentMatch,
    KeywordGroup,
    KeywordProfile,
    profile_from,
    rank,
    scores,
    term_counts,
)
from cv_worker.keyword_synonyms import SYNONYMS
from cv_worker.pdf_ontology import SKILLS
from cv_worker.text_fold import fold
from pydantic import ValidationError

SENSITIVE_BLOCKLIST: tuple[str, ...] = (
    "nam",
    "nu",
    "gioi tinh",
    "male",
    "female",
    "gender",
    "dan ong",
    "phu nu",
    "tuoi",
    "duoi 30 tuoi",
    "tren 30 tuoi",
    "ngay sinh",
    "nam sinh",
    "age",
    "que quan",
    "ho khau",
    "noi sinh",
    "hometown",
    "quoc tich",
    "nationality",
    "viet nam",
    "dan toc",
    "ton giao",
    "ethnicity",
    "religion",
    "hon nhan",
    "tinh trang hon nhan",
    "doc than",
    "ket hon",
    "chua lap gia dinh",
    "da lap gia dinh",
    "marital",
    "thai san",
    "suc khoe",
    "health",
    "om dau",
    "ngoai hinh",
    "ngoai hinh ua nhin",
    "chieu cao",
    "can nang",
    "appearance",
    # Proxies: place, school, family, age.
    "ha noi",
    "sai gon",
    "ho chi minh",
    "dai hoc",
    "kinh te quoc dan",
    "sinh vien",
    "gia dinh",
    "tre trung",
)

TOKEN = re.compile(r"(?<!\w)(?:[a-z]\+\+|[a-z]#)|\w+")


def _profile(*groups: KeywordGroup) -> KeywordProfile:
    return KeywordProfile(version=VERSION, groups=groups)


def _group(key: str, *terms: str) -> KeywordGroup:
    return KeywordGroup(key=key, terms=terms, source="criterion")


def _matched(profile: KeywordProfile, docs: dict[str, str]) -> dict[str, tuple[str, ...]]:
    return {item.document_key: item.matched for item in rank(profile, docs)}


def test_reuses_main_fold_and_contract() -> None:
    assert vars(keyword_rank)["fold"] is text_fold.fold
    assert vars(keyword_rank)["Contract"] is pdf_normalization.Contract
    assert VERSION == "kr-v2"


def test_matches_across_case_unicode_form_and_tone_placement() -> None:
    profile = _profile(
        _group("general_acc", "Kế toán tổng hợp"),
        _group("reconcile", "Đối soát công nợ"),
        _group("invoice", "hóa đơn điện tử"),
    )
    docs = {
        "upper": "KẾ TOÁN TỔNG HỢP - ĐỐI SOÁT CÔNG NỢ - HÓA ĐƠN ĐIỆN TỬ",
        "nfd": unicodedata.normalize(
            "NFD", "Kế toán tổng hợp\n\tĐối soát công nợ, hoá đơn điện tử"
        ),
        "unaccented": "Kinh nghiem ke toan tong hop, doi soat cong no va hoa don dien tu.",
        "other": "Kỹ sư cơ khí chế tạo máy",
    }
    matched = _matched(profile, docs)
    for key in ("upper", "nfd", "unaccented"):
        assert matched[key] == ("general_acc", "reconcile", "invoice")
    assert matched["other"] == ()


@pytest.mark.parametrize(
    ("term", "lookalike"),
    [("từ điển", "tủ điện"), ("bản lề", "bán lẻ"), ("giả định", "gia đình"), ("bán lẻ", "bản lề")],
)
def test_an_accented_term_matches_an_accented_cv_only_as_written(term: str, lookalike: str) -> None:
    profile = _profile(_group("term", term))
    docs = {
        "same": f"Kinh nghiệm làm việc với {term} trong dự án.",
        "lookalike": f"Kinh nghiệm làm việc với {lookalike} trong dự án.",
        "unaccented": f"Kinh nghiem lam viec voi {fold(lookalike)} trong du an.",
    }
    matched = _matched(profile, docs)
    assert matched["same"] == ("term",)
    assert matched["lookalike"] == ()
    # A CV typed without diacritics cannot tell them apart: it is compared folded.
    assert matched["unaccented"] == ("term",)


def test_a_few_accented_words_do_not_make_an_unaccented_cv_accented() -> None:
    profile = _profile(_group("general_acc", "Kế toán tổng hợp"))
    body = "Kinh nghiem ke toan tong hop 3 nam tai cong ty san xuat, lap bao cao thang. " * 3
    assert _matched(profile, {"cv": "Nguyễn Văn Bình. " + body})["cv"] == ("general_acc",)


def test_word_boundaries_for_direct_groups() -> None:
    profile = _profile(_group("java_lang", "Java"), _group("sql_lang", "SQL"), _group("c", "C"))
    docs = {
        "exact_hits": "Lập trình Java, truy vấn SQL, ngôn ngữ C.",
        "superset_words": "Phát triển JavaScript, TypeScript, NoSQL, MongoDB, C++, C#.",
    }
    matched = _matched(profile, docs)
    assert matched["exact_hits"] == ("java_lang", "sql_lang", "c")
    assert matched["superset_words"] == ()


def test_word_boundaries_for_profile_from_with_synonyms() -> None:
    java = profile_from([("Java", "Lập trình Java backend")], "")
    assert rank(java, {"js": "Kinh nghiệm JavaScript và TypeScript 3 năm."})[0].matched == ()
    sql = profile_from([("SQL", "Truy vấn cơ sở dữ liệu SQL")], "")
    assert rank(sql, {"nosql": "Thành thạo NoSQL, MongoDB và Redis."})[0].matched == ()


def test_punctuation_breaks_phrases_and_punctuated_terms_match_exactly() -> None:
    profile = _profile(_group("acc_phrase", "kế toán tổng hợp"))
    docs = {
        "adjacent": "Kinh nghiệm kế toán  tổng\nhợp 2 năm.",
        "comma": "Phụ trách kế toán, tổng hợp chứng từ.",
        "dash": "Nhân viên kế toán - tổng hợp số liệu.",
        "dot": "Bộ phận kế toán. Tổng hợp báo cáo.",
        "slash": "Kế toán / tổng hợp kho.",
    }
    matched = _matched(profile, docs)
    assert matched["adjacent"] == ("acc_phrase",)
    assert all(matched[key] == () for key in ("comma", "dash", "dot", "slash"))

    punctuated = _profile(_group("cicd", "CI/CD"), _group("net", ".NET"), _group("node", "Node.js"))
    matched = _matched(
        punctuated,
        {"hit": "Triển khai CI/CD cho dịch vụ .NET và Node.js.", "miss": "CI CD, NET, node js"},
    )
    assert matched == {"hit": ("cicd", "net", "node"), "miss": ()}


@pytest.mark.parametrize(
    ("term", "candidate"),
    [("Photoshop", "Photoshp"), ("PostgreSQL", "PostgrSQL"), ("Excel", "Exel"), ("SQL", "Sqll")],
)
def test_no_fuzzy_matching(term: str, candidate: str) -> None:
    profile = _profile(_group("target", term))
    assert rank(profile, {"cv": f"Kinh nghiệm sử dụng {candidate}."})[0].matched == ()


def test_anti_stuffing_cap_equal_length_and_realistic_cv() -> None:
    profile = _profile(_group("python", "Python"))
    filler = "du an he thong nghiep vu bao cao kiem tra du lieu"
    three = ["Python"] * 3 + filler.split() * 6
    fifty = ["Python"] * 50 + (filler.split() * 6)[:25]
    assert len(three) == len(fifty)
    scored = {
        m.document_key: m.score
        for m in rank(profile, {"3": " ".join(three), "50": " ".join(fifty)})
    }
    assert scored["3"] > 0.0
    assert scored["50"] == pytest.approx(scored["3"])

    realistic = (
        "Kỹ sư phần mềm\n- Dự án A: dịch vụ Python xử lý đơn hàng.\n"
        "- Dự án B: đồng bộ dữ liệu bằng Python.\n- Dự án C: kiểm thử tự động Python."
    )
    stuffed = "Kỹ sư phần mềm\nKỹ năng: " + " ".join(["Python"] * 50) + "\nTham gia dự án nội bộ."
    scored = {
        m.document_key: m.score for m in rank(profile, {"real": realistic, "stuffed": stuffed})
    }
    assert 0.0 < scored["stuffed"] <= scored["real"]


def test_every_document_is_returned_even_without_a_match() -> None:
    profile = _profile(_group("python", "Python"), _group("sql", "SQL"))
    docs = {"hit": "Python và SQL.", "miss": "Phục vụ bàn.", "empty": "", "blank": "  \n\t "}
    results = rank(profile, docs)
    assert len(results) == 4
    for item in results[1:]:
        assert item.score == 0.0
        assert item.matched == ()


def test_ties_keep_input_order_and_scores_do_not_depend_on_it() -> None:
    profile = _profile(_group("sql", "SQL"), _group("python", "Python"))
    items = [
        ("cv_d", "Kinh nghiệm Python và SQL cho hệ thống phân tích."),
        ("cv_b", "Lập trình Python cơ bản cho nội bộ."),
        ("cv_a", "Lập trình Python cơ bản cho nội bộ."),
        ("cv_z", "Nhân viên lễ tân khách sạn."),
        ("cv_m", "Nhân viên lễ tân khách sạn."),
    ]
    baseline = {m.document_key: m.score for m in rank(profile, dict(items))}
    for permutation in itertools.permutations(items):
        ranked = rank(profile, dict(permutation))
        assert {m.document_key: m.score for m in ranked} == baseline
        order = [key for key, _ in permutation]
        expected = sorted(order, key=lambda key: -baseline[key])
        assert [m.document_key for m in ranked] == expected


def test_scores_equal_rank_and_take_idf_over_the_given_set() -> None:
    profile = profile_from([("Lập báo cáo tài chính", "BCTC theo VAS, MISA")], "Kế toán thuế")
    docs = {
        "a": "Lập báo cáo tài chính, kê khai thuế trên MISA.",
        "b": "Kế toán thuế, MISA.",
        "c": "Bán hàng.",
    }
    counts = {key: term_counts(profile, text) for key, text in docs.items()}
    assert {m.document_key: m.score for m in rank(profile, docs)} == scores(profile, counts)
    assert all(isinstance(c, DocumentCounts) for c in counts.values())
    # Another set, other IDF: the score of "a" depends on the set it is scored in.
    assert scores(profile, {"a": counts["a"]})["a"] != scores(profile, counts)["a"]
    assert scores(profile, {}) == {}
    with pytest.raises(ValueError, match="KEYWORD_COUNTS_MISMATCH"):
        scores(profile, {"a": DocumentCounts(length=3, counts=(1,))})


def test_synonyms_extend_the_pdf_ontology() -> None:
    for key, terms in SKILLS.items():
        assert set(terms) <= set(SYNONYMS[key])
    assert 60 <= len(SYNONYMS) - len(SKILLS) <= 100
    assert all(key and terms and all(t.strip() for t in terms) for key, terms in SYNONYMS.items())


def test_synonyms_hold_no_personal_attribute_or_proxy() -> None:
    patterns = [
        (term, re.compile(rf"(?<!\w){re.escape(term)}(?!\w)")) for term in SENSITIVE_BLOCKLIST
    ]
    for key, terms in SYNONYMS.items():
        for text in (fold(key.replace("_", " ")), *(fold(term) for term in terms)):
            for blocked, pattern in patterns:
                assert pattern.search(text) is None, f"'{blocked}' in '{text}' of '{key}'"


def test_no_synonym_term_is_a_whole_word_part_of_a_term_of_another_group() -> None:
    def words(term: str) -> tuple[str, ...]:
        return tuple(TOKEN.findall(fold(term)))

    def inside(big: tuple[str, ...], small: tuple[str, ...]) -> bool:
        return any(big[i : i + len(small)] == small for i in range(len(big) - len(small) + 1))

    terms = [(key, term, words(term)) for key, group in SYNONYMS.items() for term in group]
    overlaps = [
        (small_key, small, big_key, big)
        for small_key, small, small_words in terms
        for big_key, big, big_words in terms
        if small_key != big_key and inside(big_words, small_words)
    ]
    assert overlaps == []


def test_software_qa_and_manufacturing_qc_are_separate_groups() -> None:
    assert "QA" in SYNONYMS["software_quality_assurance"]
    assert "QC" in SYNONYMS["quality_control"]
    assert "QA" not in SYNONYMS["quality_control"]
    assert "hệ thống quản lý chất lượng" in SYNONYMS["iso_quality_standards"]


@pytest.mark.parametrize(
    "text",
    [
        "Báo cáo inventory cuối tháng.",
        "Tổng kết số workdays trong tháng.",
        "Hàm lambda trong mã nguồn.",
        "Phân tích tăng trưởng GDP quý.",
        "Từng làm tại Big4.",
        "Làm việc theo Agile.",
        "Coaching nhân viên mới.",
        "Packing hàng xuất khẩu.",
        "Dựng video bằng Premiere.",
    ],
)
def test_removed_synonyms_no_longer_match(text: str) -> None:
    profile = _profile(
        *(KeywordGroup(key=k, terms=t, source="synonym_table") for k, t in SYNONYMS.items())
    )
    assert rank(profile, {"cv": text})[0].matched == ()


def test_synonyms_avoid_vietnamese_non_skill_collisions() -> None:
    profile = _profile(
        *(KeywordGroup(key=k, terms=t, source="synonym_table") for k, t in SYNONYMS.items())
    )
    words = ("sắp xếp", "vật tư", "rồi", "áp lực", "đã", "vòng bi")
    docs = {f"word_{i}": word for i, word in enumerate(words)}
    docs["sentence"] = "Sắp xếp vật tư rồi chịu áp lực đã thay vòng bi cho dây chuyền."
    for item in rank(profile, docs):
        assert item.matched == (), item.document_key


def test_accounting_integration_ranking() -> None:
    criteria = [
        ("Lập báo cáo tài chính", "Lập BCTC, bảng cân đối kế toán và báo cáo kết quả kinh doanh."),
        ("Kế toán tổng hợp và thuế", "Kê khai thuế GTGT, TNDN trên MISA và Microsoft Excel."),
        ("Đối chiếu công nợ", "Đối chiếu công nợ và đối soát sổ phụ ngân hàng hàng tháng."),
    ]
    jd = "Tuyển Kế toán tổng hợp, lập báo cáo tài chính, kê khai thuế GTGT, dùng MISA và Excel."
    profile = profile_from(criteria, jd)
    cvs = {
        "senior": (
            "Kế toán trưởng / Kế toán tổng hợp (5 năm)\n"
            "- Lập báo cáo tài chính (BCTC), bảng cân đối kế toán, báo cáo kết quả kinh doanh.\n"
            "- Kê khai thuế GTGT, thuế TNDN trên MISA SME và Microsoft Excel.\n"
            "- Đối chiếu công nợ nhà cung cấp và đối soát sổ phụ ngân hàng."
        ),
        "junior": (
            "Kế toán viên (1.5 năm)\n- Nhập hóa đơn đầu vào trên MISA, tổng hợp bảng tính Excel.\n"
            "- Hỗ trợ đối chiếu công nợ phải thu cuối tháng."
        ),
        "sales": "Điều phối kinh doanh B2B\n- Theo dõi đơn hàng bằng Microsoft Excel.",
        "backend": "Backend Engineer\n- Python, Java Spring Boot, PostgreSQL, Docker, CI/CD.",
    }
    results = rank(profile, cvs)
    assert [item.document_key for item in results] == ["senior", "junior", "sales", "backend"]
    assert results[0].score > results[1].score > results[2].score > results[3].score == 0.0


def test_contracts_are_frozen_and_forbid_extra_fields() -> None:
    group = KeywordGroup(key="sql", terms=("SQL",), source="synonym_table")
    profile = _profile(group)
    match = DocumentMatch(document_key="cv1", score=1.5, matched=("sql",))
    with pytest.raises(ValidationError):
        group.key = "other"
    with pytest.raises(ValidationError):
        profile.groups = ()
    with pytest.raises(ValidationError):
        match.score = 2.0
    with pytest.raises(ValidationError):
        KeywordGroup.model_validate({"key": "k", "terms": ("t",), "source": "jd"})
    with pytest.raises(ValidationError):
        KeywordProfile.model_validate({"version": VERSION, "groups": (), "extra": 1})
    with pytest.raises(ValidationError):
        DocumentMatch.model_validate(
            {"document_key": "cv1", "score": 0.0, "matched": (), "missing": ()}
        )


def test_profile_from_stopwords_criterion_guarantee_and_group_cap() -> None:
    assert profile_from([], "") == KeywordProfile(version=VERSION, groups=())
    stop = profile_from(
        [("Kinh nghiệm và khả năng làm việc nhóm", "Có các kỹ năng phối hợp nội bộ")],
        "The candidate should have experience of working with the team.",
    )
    keys = {group.key for group in stop.groups}
    terms = {fold(term) for group in stop.groups for term in group.terms}
    for word in ("va", "co", "cac", "kinh nghiem", "kha nang", "the", "of", "and"):
        assert word not in keys
        assert word not in terms

    custom = [
        ("Vận hành máy CNC", "Biết đọc bản vẽ gia công cơ khí"),
        ("Quản lý kho lạnh", "Theo dõi nhiệt độ kho bảo quản"),
        ("Kiểm kê định kỳ", "Lập biên bản chênh lệch tồn kho"),
        ("Kinh nghiệm và khả năng", ""),
    ]
    assert len(profile_from(custom, "").groups) >= len(custom)

    fifty = [(f"Kỹ năng chuyên ngành số {i} riêng", f"Mô tả nghiệp vụ {i}") for i in range(50)]
    assert len(profile_from(fifty, "").groups) == 40


def test_profile_from_drops_single_word_leftovers() -> None:
    profile = profile_from(
        [("Lập báo cáo tài chính", "Kê khai thuế GTGT, TNDN và đối chiếu sổ phụ ngân hàng")],
        "Tuyển kế toán tổng hợp, có kinh nghiệm lập báo cáo tài chính.",
    )
    keys = {group.key for group in profile.groups}
    assert {"financial_reporting", "tax_accounting", "general_accounting"} <= keys
    assert {"lap", "tuyen", "tndn"}.isdisjoint(keys)
    ranked = rank(
        profile,
        {
            "hr": "Chuyên viên tuyển dụng, phụ trách tuyển dụng nhân sự sản xuất.",
            "accountant": "Kế toán tổng hợp: lập báo cáo tài chính, kê khai TNDN.",
        },
    )
    assert [match.document_key for match in ranked] == ["accountant", "hr"]
    assert ranked[1].score == 0


def test_profile_from_keeps_title_phrases_as_written() -> None:
    profile = profile_from([("Thẩm định giá bất động sản", ""), ("Lập dự toán", "")], "")
    assert [(group.key, group.source, group.terms) for group in profile.groups] == [
        ("tham_dinh_gia", "criterion", ("thẩm định giá",)),
        ("bat_dong_san", "criterion", ("bất động sản",)),
        ("lap_du_toan", "criterion", ("lập dự toán",)),
    ]


def test_descriptions_and_the_jd_add_synonym_groups_only() -> None:
    profile = profile_from(
        [("Kế toán thuế", "Thành thạo nghiệp vụ định khoản phức tạp và quy trình nội bộ riêng")],
        "Môi trường chuyên nghiệp, đãi ngộ hấp dẫn, sử dụng MISA.",
    )
    assert all(
        group.source == "synonym_table" or group.key.startswith("ke_toan")
        for group in profile.groups
    )
    assert "accounting_software" in {group.key for group in profile.groups}


PROXY_JD = (
    "Công ty (công ty giả định) tuyển kế toán tại Hà Nội. Ưu tiên sinh viên tốt nghiệp Kinh tế "
    "Quốc dân, đã có gia đình, dưới 30 tuổi, ngoại hình ưa nhìn. Sử dụng MISA."
)
PROXY_KEYS = ("ha_noi", "kinh_te", "quoc_dan", "gia_dinh", "sinh_vien", "tuoi", "ngoai_hinh")


def test_proxy_words_never_become_groups() -> None:
    criteria = [
        ("Sinh viên Kinh tế Quốc dân", "Tốt nghiệp đại học tại Hà Nội"),
        ("Đã có gia đình, dưới 30 tuổi", "Ngoại hình ưa nhìn"),
        ("Ở gần Hà Nội", ""),
        ("Kế toán tổng hợp tại Hà Nội", ""),
    ]
    profile = profile_from(criteria, PROXY_JD)
    keys = [group.key for group in profile.groups]
    assert not [key for key in keys for proxy in PROXY_KEYS if proxy in key]
    terms = " | ".join(fold(term) for group in profile.groups for term in group.terms)
    for proxy in ("ha noi", "quoc dan", "gia dinh", "sinh vien", "tuoi", "ngoai hinh"):
        assert proxy not in terms
    assert {"general_accounting", "accounting_software"} <= set(keys)


@pytest.mark.parametrize(
    ("left", "right"),
    [
        ("Hà Nội", "Cần Thơ"),
        ("Kinh tế Quốc dân", "Bách khoa Đà Nẵng"),
        ("đã có gia đình", "chưa lập gia đình"),
        ("Nguyễn Thị Lan", "Trần Văn Hùng"),
        ("sinh viên năm cuối", "dưới 30 tuổi xx"),
    ],
)
def test_twin_cvs_that_differ_only_in_proxy_words_or_a_name_score_equally(
    left: str, right: str
) -> None:
    profile = profile_from(
        [("Kế toán tổng hợp", "Lập BCTC, kê khai thuế"), ("Sinh viên Kinh tế Quốc dân", "")],
        PROXY_JD,
    )
    body = "Kế toán tổng hợp 3 năm, lập BCTC, kê khai thuế GTGT trên MISA. {} . Excel."
    twins = {"left": body.format(left), "right": body.format(right), "other": "Bán hàng."}
    assert len(TOKEN.findall(twins["left"])) == len(TOKEN.findall(twins["right"]))
    scored = {match.document_key: match.score for match in rank(profile, twins)}
    assert scored["left"] == scored["right"] > 0.0


def test_rank_edge_cases_and_overlapping_span_deduplication() -> None:
    profile = _profile(KeywordGroup(key="sql", terms=SYNONYMS["sql"], source="synonym_table"))
    assert rank(profile, {}) == []
    empty = rank(KeywordProfile(groups=()), {"cv_b": "SQL Python", "cv_a": ""})
    assert empty == [
        DocumentMatch(document_key="cv_b", score=0.0, matched=()),
        DocumentMatch(document_key="cv_a", score=0.0, matched=()),
    ]
    assert rank(profile, {"only": "Kinh nghiệm SQL tối ưu truy vấn."})[0].score > 0.0
    every = rank(profile, {"d1": "SQL tối ưu.", "d2": "PostgreSQL tối ưu.", "d3": "MySQL tối ưu."})
    assert all(item.score > 0.0 for item in every)

    server = rank(profile, {"doc": "Su dung SQL Server cho du an."})[0]
    single = rank(profile, {"doc": "Su dung SQL tot cho du an."})[0]
    double = rank(profile, {"doc": "Su dung SQL va SQL du an."})[0]
    assert server.score == pytest.approx(single.score)
    assert double.score > server.score


def _title_terms(title: str) -> list[tuple[str, ...]]:
    return [group.terms for group in profile_from([(title, "")], "").groups]


@pytest.mark.parametrize(
    ("title", "phrase"),
    [
        ("Lập trình nhúng vi điều khiển", "lập trình nhúng"),
        ("Lập trình nhúng vi điều khiển", "vi điều khiển"),
        ("Lập trình vi mạch", "vi mạch"),
        ("Phân tích số liệu", "số liệu"),
    ],
)
def test_an_accented_title_drops_filler_words_only_as_written(title: str, phrase: str) -> None:
    # "nhúng", "vi" and "số" fold to "những", "vì" and "so", but are not those words.
    assert (phrase,) in _title_terms(title)
    # The filler words themselves still go.
    assert _title_terms("Lập trình nhúng và những vi mạch") == [("lập trình nhúng",), ("vi mạch",)]


def test_a_criterion_typed_without_accents_matches_a_cv_typed_with_them() -> None:
    profile = profile_from([("Lap trinh nhung vi dieu khien", "")], "")
    docs = {
        "accented": "Kỹ sư lập trình nhúng vi điều khiển STM32.",
        "plain": "Ky su lap trinh nhung vi dieu khien STM32.",
        "other": "Nhân viên bán hàng.",
    }
    scored = {match.document_key: match.score for match in rank(profile, docs)}
    assert scored["accented"] == scored["plain"] > 0.0
    # Such a term is compared folded with any CV: "tu dien" is both "từ điển" and "tủ điện".
    loose = _profile(_group("tu_dien", "tu dien"))
    assert _matched(loose, {"a": "Biên soạn từ điển.", "b": "Lắp tủ điện."}) == {
        "a": ("tu_dien",),
        "b": ("tu_dien",),
    }
    # A term written with accents still matches an accented CV only as written.
    strict = _profile(_group("tu_dien", "từ điển"))
    assert _matched(strict, {"a": "Biên soạn từ điển.", "b": "Lắp tủ điện."})["b"] == ()


@pytest.mark.parametrize(
    "title",
    [
        "Tốt nghiệp Đại học Quốc gia Hà Nội",
        "Ưu tiên tốt nghiệp trường Đại học Thủy lợi",
        "Tốt nghiệp ĐH Sư phạm",
        "Tốt nghiệp PTIT",
        "Ưu tiên ứng viên Quận Cầu Giấy",
        "Sống tại Hà Đông",
        "Tot nghiep Dai hoc Thuy loi",
        "Graduated from FPT University",
    ],
)
def test_a_title_naming_a_school_or_place_gives_no_phrase(title: str) -> None:
    assert _title_terms(title) == []


def test_a_school_or_place_title_keeps_its_synonym_groups_only() -> None:
    groups = profile_from([("Tốt nghiệp Đại học Thủy lợi, thành thạo MISA", "")], "").groups
    assert groups and all(group.source == "synonym_table" for group in groups)
    # "trưởng" is not "trường": a head of department is no school.
    assert _title_terms("Kinh nghiệm trưởng phòng kinh doanh") == [
        ("trưởng phòng",),
        ("kinh doanh",),
    ]


@pytest.mark.parametrize(
    ("left", "right"),
    [
        ("Le Tan", "Van Binh"),
        ("Le Tan Phat", "Tran Thi Mai"),
        ("Cassandra Nguyen", "Minh Tran"),
        ("Jenkins Le", "Hoang Nam"),
    ],
)
def test_a_name_in_a_cv_typed_without_accents_lifts_nothing(left: str, right: str) -> None:
    profile = profile_from(
        [("Hành chính", "lễ tân, Excel"), ("Cơ sở dữ liệu", "NoSQL, Apache Cassandra")],
        "DevOps: Jenkins CI.",
    )
    body = "{} lam viec tai cong ty abc, nhap lieu tren Excel hang ngay."
    twins = {"left": body.format(left), "right": body.format(right), "other": "Ban hang."}
    scored = {match.document_key: match.score for match in rank(profile, twins)}
    assert scored["left"] == scored["right"] > 0.0
    # The same words written as a skill still count.
    skill = {"a": "Kinh nghiem le tan khach san.", "b": "Kinh nghiem ban hang."}
    assert _matched(profile, skill)["a"] == ("office_administration",)


def test_a_long_cv_that_repeats_a_term_is_counted_quickly() -> None:
    profile = profile_from([("Tin học văn phòng", "Excel, VBA, SQL")], "Python, Power BI")
    repeated = ("Excel " * 90_000)[:500_000]
    started = time.perf_counter()
    counts = term_counts(profile, repeated)
    assert time.perf_counter() - started < 1.0
    assert max(counts.counts) == MAX_GROUP_TERM_FREQ
    mixed = "Excel VBA SQL Python Power BI PivotTable VLOOKUP " * 10_000
    started = time.perf_counter()
    term_counts(profile, mixed)
    assert time.perf_counter() - started < 1.0
