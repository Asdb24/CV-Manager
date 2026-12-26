import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_OVERRIDE_REASON,
  FACT_KIND,
  applyProposal,
  capText,
  draftChanged,
  draftFrom,
  factActionLabel,
  factText,
  hasUnbasedLevel,
  isAttested,
  keepDraft,
  kindLabel,
  levelCap,
  overrideNote,
  ratingsFor,
  suggestedFacts,
  totalLabel,
  totalPreview,
  withAllEvidence,
  withEvidence,
  withFacts,
  unreviewedText,
} from "../apps/desktop/src/applications/review/draft.ts";

const criterion = (key, weight) => ({
  key,
  title: key,
  weight,
  mandatory: null,
  levels: [1, 2, 3, 4, 5].map((level) => ({
    level,
    description: `Mức ${String(level)} của ${key}`,
  })),
});

const fact = (review_id, kind) => ({
  review_id,
  document_id: "doc",
  kind,
  alias: null,
  value: null,
  quote: `Trích ${review_id}`,
  page: 2,
});

function context(overrides = {}) {
  return {
    application_id: "app",
    archived: false,
    ai: "idle",
    ai_reason: null,
    criteria: [
      criterion("python", "50.00"),
      criterion("database", "30.00"),
      criterion("team", "20.00"),
    ],
    current_revision: 0,
    evidence_policy: {
      levels_by_citations: [3, 4, 5],
      experience_kinds: ["work_period", "job_text"],
      skill_only_max_level: 2,
    },
    facts: [
      fact("s1", "skill"),
      fact("w1", "work_period"),
      fact("w2", "job_text"),
    ],
    history: [],
    job: null,
    proposal: null,
    reason_characters: 500,
    reviewable_facts: 0,
    rubric_id: "r",
    rubric_version: 1,
    unavailable_reason: null,
    ...overrides,
  };
}

const rating = (criterion_key, level, ids, confirmed = ids.length > 0) => ({
  criterion_key,
  level,
  evidence_confirmed: confirmed,
  evidence: ids.map((review_id) => ({ review_id })),
  override_reason: null,
  source: "staff",
});

const record = (ratings) => ({
  id: "rev1",
  revision: 1,
  ratings,
  total: null,
  recommendation: "pending",
  mandatory: {},
});

test("the cap follows the number of citations and needs experience above the skill limit", () => {
  const c = context();
  assert.equal(levelCap(c, []), 5);
  assert.equal(levelCap(c, ["w1"]), 3);
  assert.equal(levelCap(c, ["w1", "w2"]), 4);
  assert.equal(levelCap(c, ["w1", "w2", "s1"]), 5);
  assert.equal(levelCap(c, ["s1"]), 2, "skill only stops at the skill limit");
  assert.equal(
    capText(c, ["s1"]),
    "Mới có kỹ năng hoặc học vấn nên chỉ chọn được tới mức 2. Thêm bằng chứng về kinh nghiệm làm việc.",
  );
  assert.equal(
    capText(c, ["w1"]),
    "Mới có 1 bằng chứng khác nhau nên chỉ chọn được tới mức 3. Thêm bằng chứng khác để chọn mức cao hơn.",
  );
  assert.equal(capText(c, ["w1", "w2", "s1"]), null);
});

test("the same line cited from two uploads of a CV is one piece of evidence", () => {
  const line = { quote: "Kế toán  kho tại Công ty Minh An" };
  const c = context({
    facts: [
      { ...fact("w1", "work_period"), ...line },
      // Another upload of the CV: other ids, other spacing, case and Unicode form.
      {
        ...fact("w2", "work_period"),
        document_id: "again",
        quote: "kế toán kho tại Công ty Minh An ".normalize("NFD"),
      },
      { ...fact("s1", "skill"), ...line },
      { ...fact("s2", "skill"), ...line, alias: "excel" },
    ],
  });
  assert.equal(levelCap(c, ["w1", "w2"]), 3);
  assert.equal(
    capText(c, ["w1", "w2"]),
    "Mới có 1 bằng chứng khác nhau nên chỉ chọn được tới mức 3. Thêm bằng chứng khác để chọn mức cao hơn. (Bằng chứng trùng nội dung chỉ tính một lần.)",
  );
  // Two skills read from one line, and a line read as a skill too, are different facts.
  assert.equal(levelCap(c, ["w1", "w2", "s1"]), 4);
  assert.equal(levelCap(c, ["w1", "s1", "s2"]), 5);
  // A corrected value is what the fact says now.
  const corrected = context({
    facts: [
      { ...fact("w1", "work_period"), ...line, value: "3 năm" },
      { ...fact("w2", "work_period"), ...line },
    ],
  });
  assert.equal(levelCap(corrected, ["w1", "w2"]), 4);
});

test("the saved revision keeps only usable citations and returns a level without basis to Unknown", () => {
  const c = context({
    current_revision: 1,
    history: [
      record([
        rating("python", 5, ["w1", "gone"]),
        rating("database", 3, ["gone"]),
        rating("team", null, []),
      ]),
    ],
  });
  const draft = draftFrom(c);
  assert.deepEqual(draft.python, { level: 3, evidence: true, facts: ["w1"] });
  assert.deepEqual(draft.database, { level: null, evidence: true, facts: [] });
  assert.deepEqual(draft.team, { level: null, evidence: false, facts: [] });
  assert.equal(draftChanged(c, draft), false);
});

test("reading the context again keeps unsaved levels but drops citations that left", () => {
  const before = context();
  const draft = {
    python: { level: 4, evidence: false, facts: ["w1", "w2"] },
    database: { level: 2, evidence: false, facts: ["s1"] },
  };
  const after = context({
    facts: [fact("w1", "work_period"), fact("s1", "skill")],
  });
  const kept = keepDraft(after, draft);
  assert.deepEqual(kept.python, { level: 3, evidence: false, facts: ["w1"] });
  assert.deepEqual(kept.database, { level: 2, evidence: false, facts: ["s1"] });
  assert.deepEqual(kept.team, { level: null, evidence: false, facts: [] });
  assert.equal(draftChanged(before, kept), true);
});

test("removing citations lowers or clears the level; unticking attestation keeps levels and marks them unbased", () => {
  const c = context();
  const entry = { level: 4, evidence: false, facts: ["w1", "w2"] };
  assert.deepEqual(withFacts(c, entry, ["w1"]).level, 3);
  assert.deepEqual(withFacts(c, entry, []).level, null);
  assert.deepEqual(
    withEvidence({ level: 4, evidence: true, facts: [] }, false),
    { level: 4, evidence: false, facts: [] },
  );
  assert.deepEqual(
    withEvidence({ level: 4, evidence: false, facts: [] }, true),
    { level: 4, evidence: true, facts: [] },
  );

  // Without citable facts, keepDraft preserves levels even while attestation is unticked.
  const scan = context({ facts: [], reviewable_facts: 0 });
  const unattestedWithLevels = {
    python: { level: 4, evidence: false, facts: [] },
    database: { level: null, evidence: false, facts: [] },
    team: { level: 3, evidence: false, facts: [] },
  };
  assert.equal(hasUnbasedLevel(scan, unattestedWithLevels), true);
  assert.deepEqual(keepDraft(scan, unattestedWithLevels), unattestedWithLevels);
  assert.equal(
    hasUnbasedLevel(scan, withAllEvidence(scan, unattestedWithLevels, true)),
    false,
  );
});

test("applying the AI cites suggested facts, caps the level and explains why", () => {
  const c = context();
  const draft = draftFrom(c);
  const items = [
    {
      criterion_key: "python",
      level: 5,
      suggested_review_ids: ["w1", "missing"],
    },
    { criterion_key: "database", level: 4, suggested_review_ids: [] },
    { criterion_key: "team", level: null, suggested_review_ids: ["s1"] },
  ];
  const { draft: next, hints } = applyProposal(c, draft, { team: "cũ" }, items);
  assert.deepEqual(next.python, { level: 3, evidence: false, facts: ["w1"] });
  assert.equal(
    hints.python,
    "AI đề xuất mức 5/5 nhưng bằng chứng hiện tại chỉ cho phép tối đa mức 3. Thêm bằng chứng về kinh nghiệm làm việc để dùng mức này.",
  );
  assert.equal(next.database.level, null, "a level needs a basis");
  assert.equal(
    hints.database,
    "AI đề xuất mức 4/5. Chọn ít nhất một bằng chứng trong CV để dùng mức này.",
  );
  assert.deepEqual(next.team, { level: null, evidence: false, facts: ["s1"] });
  assert.equal(hints.team, undefined, "Unknown clears an old hint");
});

test("without facts to cite, applying the AI never attests on the person's behalf", () => {
  const c = context({ facts: [], reviewable_facts: 0 });
  const unattested = applyProposal(c, draftFrom(c), {}, [
    { criterion_key: "python", level: 4, suggested_review_ids: [] },
  ]);
  assert.deepEqual(unattested.draft.python, {
    level: null,
    evidence: false,
    facts: [],
  });
  assert.equal(isAttested(unattested.draft), false);
  assert.ok(unattested.hints.python?.includes("Đánh dấu ô xác nhận"));

  // Once the person ticks the box, applying the AI fills the level cleanly.
  const attestedDraft = withAllEvidence(c, draftFrom(c), true);
  const applied = applyProposal(c, attestedDraft, {}, [
    { criterion_key: "python", level: 4, suggested_review_ids: [] },
  ]);
  assert.deepEqual(applied.draft.python, {
    level: 4,
    evidence: true,
    facts: [],
  });
  assert.equal(applied.hints.python, undefined);
});

test("an override records the typed reason, else the revision reason, else the default", () => {
  assert.equal(overrideNote("  vì phỏng vấn ", "sửa"), "vì phỏng vấn");
  assert.equal(overrideNote("", " sửa lại "), "sửa lại");
  assert.equal(overrideNote(undefined, ""), DEFAULT_OVERRIDE_REASON);
});

test("ratings mark only levels that differ from the applied AI suggestion", () => {
  const c = context();
  const proposal = {
    id: "p1",
    criteria: [
      { criterion_key: "python", level: 4 },
      { criterion_key: "database", level: 2 },
    ],
  };
  const draft = {
    python: { level: 3, evidence: false, facts: ["w1"] },
    database: { level: 2, evidence: false, facts: ["s1"] },
    team: { level: null, evidence: false, facts: [] },
  };
  const ratings = ratingsFor(c, draft, proposal, { python: "" }, "");
  assert.deepEqual(ratings[0], {
    criterion_key: "python",
    level: 3,
    evidence_confirmed: true,
    evidence: ["w1"],
    override_reason: DEFAULT_OVERRIDE_REASON,
  });
  assert.equal(ratings[1].override_reason, null);
  assert.deepEqual(ratings[2], {
    criterion_key: "team",
    level: null,
    evidence_confirmed: false,
    evidence: [],
    override_reason: null,
  });
  assert.equal(
    ratingsFor(c, draft, null, {}, "")[0].override_reason,
    null,
    "no proposal, no override",
  );
});

test("the preview mirrors the server total and never counts Unknown as 0", () => {
  const c = context();
  const levels = (python, database, team) => ({
    python: { level: python, evidence: false, facts: [] },
    database: { level: database, evidence: false, facts: [] },
    team: { level: team, evidence: false, facts: [] },
  });
  assert.equal(totalPreview(c, levels(4, 2, 3)), "3.20");
  assert.equal(totalPreview(c, levels(4, 2, null)), null);
  // A zero weight never changes the total, even when Unknown.
  const zero = context({
    criteria: [
      criterion("python", "50"),
      criterion("database", "0"),
      criterion("team", "50"),
    ],
  });
  assert.equal(totalPreview(zero, levels(4, null, 3)), "3.50");
  // 1/3 weights: 10/3 rounds half up once to 3.33; 2.665 to 2.67.
  const thirds = context({
    criteria: [
      criterion("python", "1"),
      criterion("database", "1"),
      criterion("team", "1"),
    ],
  });
  assert.equal(totalPreview(thirds, levels(4, 3, 3)), "3.33");
  const half = context({
    criteria: [
      criterion("python", "66.5"),
      criterion("database", "33.5"),
      criterion("team", "0"),
    ],
  });
  assert.equal(totalPreview(half, levels(3, 2, null)), "2.67");
  assert.equal(totalLabel("3.20"), "3,20 / 5");
  assert.equal(totalLabel(null), null);
});

test("a fact reads as its kind, value and page", () => {
  assert.equal(FACT_KIND.quantity, "Thời lượng, con số");
  assert.equal(kindLabel(null), "Thông tin");
  assert.equal(
    factText(fact("w1", "work_period")),
    "Thời gian làm việc: Trích w1 (trang 2)",
  );
  assert.equal(
    factText({ ...fact("x", null), value: "3 năm", page: null }),
    "Thông tin: 3 năm",
  );
});

test("a fact's review buttons name the fact they act on", () => {
  assert.equal(
    factActionLabel("Xác nhận", "Kỹ năng", "Python"),
    "Xác nhận: Kỹ năng Python",
  );
  const long = factActionLabel(
    "Loại",
    "Mô tả công việc",
    `  Phát triển   API ${"rất dài ".repeat(20)}`,
  );
  assert.ok(long.startsWith("Loại: Mô tả công việc Phát triển API rất dài"));
  assert.ok(long.endsWith("…"));
  assert.ok(long.length <= "Loại: Mô tả công việc ".length + 60);
  assert.equal(factActionLabel("Sửa", "Học vấn", "  "), "Sửa: Học vấn");
});

test("the notice before scoring is numbered only by the CV the screen shows", () => {
  assert.equal(unreviewedText(3), "CV có 3 thông tin chưa xem.");
  assert.equal(unreviewedText(41), "CV có 41 thông tin chưa xem.");
  // Unknown or not read yet: no number, rather than the scope-wide total.
  for (const count of [null, 0])
    assert.equal(unreviewedText(count), "CV có thông tin chưa xem.");
});

test("the level cap compares facts without their case as the server does, PDF ligatures too", () => {
  const c = context({
    facts: [
      {
        ...fact("w-lig", "job_text"),
        quote: "Xây dựng Work\uFB02ow và Pro\uFB01le",
      },
      {
        ...fact("w-ascii", "job_text"),
        document_id: "doc-2",
        quote: "xây dựng workflow và profile",
      },
      {
        ...fact("w-sharp", "work_period"),
        quote: "Gro\u00DFprojekt 2024",
      },
      {
        ...fact("w-ss", "work_period"),
        document_id: "doc-2",
        quote: "GROSSPROJEKT 2024",
      },
      {
        ...fact("w-sigma", "work_period"),
        quote: "\u03C3\u03C2",
      },
      {
        ...fact("w-sigma-eq", "work_period"),
        document_id: "doc-2",
        quote: "\u03A3\u03A3",
      },
    ],
  });
  assert.equal(levelCap(c, ["w-lig", "w-ascii"]), 3);
  assert.equal(
    capText(c, ["w-lig", "w-ascii"]),
    "Mới có 1 bằng chứng khác nhau nên chỉ chọn được tới mức 3. Thêm bằng chứng khác để chọn mức cao hơn. (Bằng chứng trùng nội dung chỉ tính một lần.)",
  );
  assert.equal(levelCap(c, ["w-sharp", "w-ss"]), 3);
  assert.equal(levelCap(c, ["w-sigma", "w-sigma-eq"]), 3);
  // Two genuinely distinct experience statements still unlock level 4.
  assert.equal(levelCap(c, ["w-lig", "w-sharp"]), 4);
});

test("N1: suggestedFacts and applyProposal match AI quotes to later-confirmed facts safely", () => {
  const mkFact = (review_id, overrides = {}) => ({
    review_id,
    document_id: "doc-1",
    kind: "work_period",
    alias: null,
    value: null,
    quote: `Trích ${review_id}`,
    page: 1,
    ...overrides,
  });

  // Case 1: AI ran in batch with suggested_review_ids: [], staff confirmed facts afterwards;
  // matches same document_id + same page + normalized containing quote (spaces/case/ligature ﬂ).
  {
    const c = context({
      facts: [
        mkFact("f-work", {
          document_id: "doc-1",
          page: 2,
          kind: "work_period",
          quote: "Xây dựng Work\uFB02ow Python   cho hệ thống thanh toán",
        }),
        mkFact("f-job", {
          document_id: "doc-1",
          page: 2,
          kind: "job_text",
          quote: "Tối ưu truy vấn PostgreSQL giảm 40% độ trễ",
        }),
      ],
    });
    const aiItem = {
      criterion_key: "python",
      level: 4,
      suggested_review_ids: [],
      quotes: [
        { page: 2, text: "WORKFLOW python cho hệ thống thanh toán" },
        { page: 2, text: "Tối ưu   truy vấn postgresql" },
      ],
    };
    assert.deepEqual(suggestedFacts(c, aiItem, "doc-1"), ["f-work", "f-job"]);
    const applied = applyProposal(c, draftFrom(c), {}, [aiItem], "doc-1");
    assert.deepEqual(applied.draft.python, {
      level: 4,
      evidence: false,
      facts: ["f-work", "f-job"],
    });
    assert.equal(applied.hints.python, undefined);
  }

  // Case 2: usable suggested_review_ids are preferred before quote fallback.
  {
    const c = context({
      facts: [
        mkFact("f-stored", { quote: "Kinh nghiệm Python tại Công ty A" }),
        mkFact("f-quote", { quote: "Xây dựng API FastAPI 4 năm" }),
      ],
    });
    const item = {
      criterion_key: "python",
      level: 3,
      suggested_review_ids: ["f-stored", "f-gone"],
      quotes: [{ page: 1, text: "Xây dựng API FastAPI 4 năm" }],
    };
    assert.deepEqual(suggestedFacts(c, item, "doc-1"), ["f-stored"]);
  }

  // Case 3: another CV version (different document_id) never matches.
  {
    const c = context({
      facts: [
        mkFact("f-v2", {
          document_id: "doc-2",
          page: 1,
          quote: "Xây dựng API Python tại Công ty A",
        }),
      ],
    });
    assert.deepEqual(
      suggestedFacts(
        c,
        {
          suggested_review_ids: [],
          quotes: [{ page: 1, text: "Xây dựng API Python tại Công ty A" }],
        },
        "doc-1",
      ),
      [],
    );
  }

  // Case 4: another page never matches.
  {
    const c = context({
      facts: [
        mkFact("f-p2", {
          document_id: "doc-1",
          page: 2,
          quote: "Xây dựng API Python tại Công ty A",
        }),
      ],
    });
    assert.deepEqual(
      suggestedFacts(
        c,
        {
          suggested_review_ids: [],
          quotes: [{ page: 1, text: "Xây dựng API Python tại Công ty A" }],
        },
        "doc-1",
      ),
      [],
    );
  }

  // Case 5: rejected/removed facts (absent from context.facts) never match by id or quote.
  {
    const c = context({ facts: [], reviewable_facts: 1 });
    assert.deepEqual(
      suggestedFacts(
        c,
        {
          suggested_review_ids: ["f-rejected"],
          quotes: [{ page: 1, text: "Xây dựng API Python" }],
        },
        "doc-1",
      ),
      [],
    );
  }

  // Case 6: short skill names match whole words only (never substring or C++/C#/PostgreSQL/JavaScript).
  {
    const matchShort = (factQuote, aiQuote) =>
      suggestedFacts(
        context({
          facts: [mkFact("f1", { kind: "skill", quote: factQuote })],
        }),
        {
          suggested_review_ids: [],
          quotes: [{ page: 1, text: aiQuote }],
        },
        "doc-1",
      ).length === 1;

    assert.equal(matchShort("Backend", "C"), false);
    assert.equal(matchShort("C++", "C"), false);
    assert.equal(matchShort("C#", "C"), false);
    assert.equal(matchShort("C, Python", "C"), true);
    assert.equal(matchShort("Proficient in C", "C"), true);
    assert.equal(matchShort("PostgreSQL", "SQL"), false);
    assert.equal(matchShort("SQL, Git", "SQL"), true);
    assert.equal(matchShort("JavaScript", "Java"), false);
    assert.equal(matchShort("Java backend", "Java"), true);
  }

  // Case 7: matches against original fact.quote, never edited fact.value.
  {
    const c = context({
      facts: [
        mkFact("f-orig", {
          quote: "Phát triển dịch vụ Python",
          value: "Lập trình Golang",
        }),
        mkFact("f-edited", {
          quote: "Lập trình Rust",
          value: "Phát triển dịch vụ Python",
        }),
      ],
    });
    assert.deepEqual(
      suggestedFacts(
        c,
        {
          suggested_review_ids: [],
          quotes: [{ page: 1, text: "Phát triển dịch vụ Python" }],
        },
        "doc-1",
      ),
      ["f-orig"],
    );
  }

  // Case 8: no matched facts keeps level null and explains with the N2 hint.
  {
    const c = context({
      facts: [mkFact("f-other", { page: 3, quote: "Nội dung khác hẳn" })],
    });
    const { draft: next, hints } = applyProposal(
      c,
      draftFrom(c),
      {},
      [
        {
          criterion_key: "database",
          level: 4,
          suggested_review_ids: [],
          quotes: [{ page: 1, text: "Không khớp mục nào trong CV" }],
        },
      ],
      "doc-1",
    );
    assert.equal(next.database.level, null);
    assert.deepEqual(next.database.facts, []);
    assert.equal(
      hints.database,
      "AI đề xuất mức 4/5. Chọn ít nhất một bằng chứng trong CV để dùng mức này.",
    );
  }
});

test("whole-CV attestation syncs across criteria when there are no extracted facts to cite", () => {
  const c = context({ facts: [], reviewable_facts: 0 });
  const initial = draftFrom(c);
  assert.equal(isAttested(initial), false);

  const attested = withAllEvidence(c, initial, true);
  assert.equal(isAttested(attested), true);
  for (const key of ["python", "database", "team"]) {
    assert.equal(attested[key].evidence, true);
  }

  const withLevels = {
    ...attested,
    python: { ...attested.python, level: 4 },
    database: { ...attested.database, level: 3 },
  };
  const savedRatings = ratingsFor(c, withLevels, null, {}, "");
  assert.deepEqual(
    savedRatings.map((r) => [r.criterion_key, r.level, r.evidence_confirmed]),
    [
      ["python", 4, true],
      ["database", 3, true],
      ["team", null, true],
    ],
  );

  // Unchecking clears evidence everywhere while keeping chosen levels so nothing is lost.
  const unticked = withAllEvidence(c, withLevels, false);
  assert.equal(isAttested(unticked), false);
  assert.equal(hasUnbasedLevel(c, unticked), true);
  assert.deepEqual(unticked.python, { level: 4, evidence: false, facts: [] });
  assert.deepEqual(unticked.database, { level: 3, evidence: false, facts: [] });
  assert.deepEqual(unticked.team, { level: null, evidence: false, facts: [] });

  // Re-checking restores the basis with the previously selected levels still intact.
  const reticked = withAllEvidence(c, unticked, true);
  assert.equal(isAttested(reticked), true);
  assert.equal(hasUnbasedLevel(c, reticked), false);
  assert.equal(reticked.python.level, 4);
  assert.equal(reticked.database.level, 3);

  // draftFrom syncs evidence across all criteria if any saved criterion was attested.
  const savedCtx = context({
    facts: [],
    reviewable_facts: 0,
    current_revision: 1,
    history: [
      record([
        rating("python", 4, [], true),
        rating("database", null, [], false),
        rating("team", null, [], false),
      ]),
    ],
  });
  const loaded = draftFrom(savedCtx);
  assert.equal(isAttested(loaded), true);
  assert.equal(loaded.python.level, 4);
  assert.equal(loaded.python.evidence, true);
  assert.equal(loaded.database.evidence, true);
  assert.equal(loaded.team.evidence, true);

  // applyProposal when !citing never ticks attestation for the user; it applies only when attested.
  const { draft: unattestedApplied } = applyProposal(c, initial, {}, [
    { criterion_key: "python", level: 4, suggested_review_ids: [] },
    { criterion_key: "database", level: null, suggested_review_ids: [] },
  ]);
  assert.equal(isAttested(unattestedApplied), false);
  assert.equal(unattestedApplied.python.level, null);
  assert.equal(unattestedApplied.database.evidence, false);
  assert.equal(unattestedApplied.team.evidence, false);

  const { draft: attestedApplied } = applyProposal(c, attested, {}, [
    { criterion_key: "python", level: 4, suggested_review_ids: [] },
    { criterion_key: "database", level: null, suggested_review_ids: [] },
  ]);
  assert.equal(isAttested(attestedApplied), true);
  assert.equal(attestedApplied.python.level, 4);
  assert.equal(attestedApplied.database.level, null);
  assert.equal(attestedApplied.team.evidence, true);
});
