import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_OVERRIDE_REASON,
  applyProposal,
  capText,
  draftChanged,
  draftFrom,
  factActionLabel,
  factText,
  keepDraft,
  levelCap,
  overrideNote,
  ratingsFor,
  totalLabel,
  totalPreview,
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
  assert.match(capText(c, ["s1"]), /Tối đa mức 2: căn cứ mới chỉ là kỹ năng/u);
  assert.match(capText(c, ["w1"]), /Tối đa mức 3 với 1 dữ kiện/u);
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
  assert.match(
    capText(c, ["w1", "w2"]),
    /Tối đa mức 3 với 1 dữ kiện \(dữ kiện trùng nội dung chỉ tính một lần\)/u,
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

test("removing citations lowers or clears the level; the attestation gates the level", () => {
  const c = context();
  const entry = { level: 4, evidence: false, facts: ["w1", "w2"] };
  assert.deepEqual(withFacts(c, entry, ["w1"]).level, 3);
  assert.deepEqual(withFacts(c, entry, []).level, null);
  assert.equal(
    withEvidence({ level: 4, evidence: true, facts: [] }, false).level,
    null,
  );
  assert.equal(
    withEvidence({ level: 4, evidence: false, facts: [] }, true).level,
    4,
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
  assert.match(hints.python, /chỉ cho phép tối đa mức 3/u);
  assert.equal(next.database.level, null, "a level needs a basis");
  assert.match(hints.database, /Chọn ít nhất một dữ kiện/u);
  assert.deepEqual(next.team, { level: null, evidence: false, facts: ["s1"] });
  assert.equal(hints.team, undefined, "Unknown clears an old hint");
});

test("without facts to cite, applying the AI attests the evidence", () => {
  const c = context({ facts: [], reviewable_facts: 0 });
  const { draft } = applyProposal(c, draftFrom(c), {}, [
    { criterion_key: "python", level: 4, suggested_review_ids: [] },
  ]);
  assert.deepEqual(draft.python, { level: 4, evidence: true, facts: [] });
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
  assert.equal(
    factText(fact("w1", "work_period")),
    "Thời gian làm việc: Trích w1 (trang 2)",
  );
  assert.equal(
    factText({ ...fact("x", null), value: "3 năm", page: null }),
    "Dữ kiện: 3 năm",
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
  assert.equal(unreviewedText(41), "CV có 41 dữ kiện chưa được duyệt.");
  // Unknown or not read yet: no number, rather than the scope-wide total.
  for (const count of [null, 0])
    assert.equal(unreviewedText(count), "CV có dữ kiện chưa được duyệt.");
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
  assert.match(
    capText(c, ["w-lig", "w-ascii"]),
    /Tối đa mức 3 với 1 dữ kiện \(dữ kiện trùng nội dung chỉ tính một lần\)/u,
  );
  assert.equal(levelCap(c, ["w-sharp", "w-ss"]), 3);
  assert.equal(levelCap(c, ["w-sigma", "w-sigma-eq"]), 3);
  // Two genuinely distinct experience statements still unlock level 4.
  assert.equal(levelCap(c, ["w-lig", "w-sharp"]), 4);
});
