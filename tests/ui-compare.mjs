import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// The model imports a sibling the way the bundler resolves it, without the extension.
registerHooks({
  resolve: (specifier, context, next) =>
    next(
      /^\.{1,2}\/(?:.*\/)?[\w-]+$/u.test(specifier)
        ? `${specifier}.ts`
        : specifier,
      context,
    ),
});
const {
  aiItem,
  compareHash,
  confirmedFacts,
  confirmedLevel,
  levelSpread,
  parseCompareTarget,
  RUBRIC_MISMATCH,
  refusalText,
  rubricGroups,
  sameRubric,
  selectionBlock,
  topQuote,
  widestCriteria,
} = await import("../apps/desktop/src/compare/model.ts");

const RUBRIC = "rubric-1";

const row = (id, position = "p1", version = 1) => ({
  application_id: id,
  position_id: position,
  rubric_version: version,
});

const record = (levels, rubric = RUBRIC) => ({
  rubric_definition_id: rubric,
  total: null,
  recommendation: "pending",
  ratings: Object.entries(levels).map(([criterion_key, level]) => ({
    criterion_key,
    level,
    evidence: level === null ? [] : [{ review_id: `fact-${criterion_key}` }],
  })),
});

const context = (
  id,
  { rubric = RUBRIC, history = [], proposal = null } = {},
) => ({
  application_id: id,
  rubric_id: rubric,
  rubric_version: rubric === null ? null : Number(rubric.slice(-1)),
  history,
  proposal,
});

test("the route keeps the position and up to four distinct applications", () => {
  assert.deepEqual(parseCompareTarget(undefined, undefined), {
    positionId: null,
    applicationIds: [],
  });
  assert.deepEqual(parseCompareTarget("p%201", "a,b,a,,c,d,e"), {
    positionId: "p 1",
    applicationIds: ["a", "b", "c", "d"],
  });
  // An unreadable part is left out instead of breaking the page.
  assert.deepEqual(parseCompareTarget("p", "a,%E0%A4%A,b"), {
    positionId: "p",
    applicationIds: ["a", "b"],
  });
  assert.equal(compareHash(null, ["a"]), "compare");
  assert.equal(compareHash("p 1"), "compare/p%201");
  assert.equal(compareHash("p", ["a", "b/c"]), "compare/p/a,b%2Fc");
});

test("selection keeps one position, one rubric version and at most four rows", () => {
  assert.equal(selectionBlock([], row("a")), null);
  assert.equal(
    selectionBlock([], row("a", "p1", null)),
    "Hồ sơ chưa có bộ tiêu chí để so sánh",
  );
  assert.equal(
    selectionBlock([row("a")], row("b", "p2")),
    "Chỉ so sánh hồ sơ cùng vị trí",
  );
  assert.equal(selectionBlock([row("a")], row("b", "p1", 2)), RUBRIC_MISMATCH);
  const four = ["a", "b", "c", "d"].map((id) => row(id));
  assert.equal(selectionBlock(four, row("e")), "Đã chọn đủ 4 hồ sơ");
  // A chosen row can always be unticked.
  assert.equal(selectionBlock(four, row("a")), null);
  // A row that cannot join says why in the bar, not only in a hover title.
  assert.equal(
    refusalText(selectionBlock([row("a")], row("b", "p2"))),
    "Không chọn được hồ sơ này: chỉ so sánh hồ sơ cùng vị trí.",
  );
});

test("contexts are grouped by the rubric they are pinned to", () => {
  const same = [context("a"), context("b")];
  assert.equal(sameRubric(same), true);
  const mixed = [
    context("a"),
    context("b", { rubric: "rubric-2" }),
    context("c"),
  ];
  assert.equal(sameRubric(mixed), false);
  assert.deepEqual(rubricGroups(mixed), [
    { rubricId: RUBRIC, version: 1, applicationIds: ["a", "c"] },
    { rubricId: "rubric-2", version: 2, applicationIds: ["b"] },
  ]);
  // Applications without a pinned rubric never compare, even with each other.
  assert.equal(
    sameRubric([
      context("a", { rubric: null }),
      context("b", { rubric: null }),
    ]),
    false,
  );
});

test("confirmed levels: Unknown is null, unrated is 'none', never 0", () => {
  const rated = context("a", { history: [record({ python: 4, sql: null })] });
  assert.equal(confirmedLevel(rated, "python"), 4);
  assert.equal(confirmedLevel(rated, "sql"), null);
  assert.equal(confirmedLevel(rated, "docker"), "none");
  assert.equal(confirmedLevel(context("b"), "python"), "none");
  assert.deepEqual(
    confirmedFacts(rated, "python").map((fact) => fact.review_id),
    ["fact-python"],
  );
  assert.deepEqual(confirmedFacts(rated, "docker"), []);
  // An assessment made against another rubric version does not count here.
  const older = context("c", {
    history: [record({ python: 5 }, "rubric-0")],
  });
  assert.equal(confirmedLevel(older, "python"), "none");
});

test("the spread leaves Unknown and unrated out", () => {
  assert.equal(levelSpread([4, null, 1, "none"]), 3);
  assert.equal(levelSpread([4, null, "none"]), null);
  assert.equal(levelSpread([2, 2]), 0);
  const widest = widestCriteria(
    new Map([
      ["python", 3],
      ["sql", 1],
      ["docker", 3],
      ["git", null],
    ]),
  );
  assert.deepEqual([...widest], ["python", "docker"]);
  // When no criterion differs, none is highlighted.
  assert.equal(
    widestCriteria(
      new Map([
        ["python", 0],
        ["sql", null],
      ]),
    ).size,
    0,
  );
});

test("the AI reading counts only for this rubric; the strongest quote leads", () => {
  const quotes = [
    { page: 1, start: 0, end: 5, text: "Python", kind: "DECLARED" },
    { page: 2, start: 0, end: 9, text: "3 năm API", kind: "SUPPORTED" },
    { page: 3, start: 0, end: 5, text: "Dự án", kind: "CONTEXTUAL" },
  ];
  const proposal = (rubric) => ({
    rubric_definition_id: rubric,
    criteria: [{ criterion_key: "python", level: 3, quotes }],
  });
  const current = context("a", { proposal: proposal(RUBRIC) });
  assert.equal(aiItem(current, "python")?.level, 3);
  assert.equal(aiItem(current, "sql"), null);
  assert.equal(
    aiItem(context("b", { proposal: proposal("rubric-0") }), "python"),
    null,
  );
  assert.equal(topQuote(aiItem(current, "python"))?.page, 2);
  assert.equal(topQuote(null), null);
});
