import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function resolveTsTarget(basePath) {
  for (const ext of ["", ".ts", ".tsx"]) {
    const candidate = basePath + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentFile = fileURLToPath(context.parentURL);
      if (!parentFile.includes(`${path.sep}node_modules${path.sep}`)) {
        const target = resolveTsTarget(
          path.resolve(path.dirname(parentFile), specifier),
        );
        if (target) return { url: target, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".ts")) {
      const filePath = fileURLToPath(url);
      if (!filePath.includes(`${path.sep}node_modules${path.sep}`)) {
        const source = readFileSync(filePath, "utf8");
        const { outputText } = ts.transpileModule(source, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        });
        return { format: "module", source: outputText, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const RULES = JSON.parse(
  readFileSync(path.join(ROOT, "tests/fixtures/rubric-rules.json"), "utf8"),
);

const { compareExact, decimalInput, isExactDecimal, sumExact } =
  await import("../apps/desktop/src/positions/exact-decimal.ts");
const {
  IMPORTANCE_OPTIONS,
  exactWeights,
  importanceOf,
  sameWeights,
  suggestedImportance,
  weightTotal,
  weightsByImportance,
} = await import("../apps/desktop/src/positions/rubric-weights.ts");
const {
  DEFAULT_CUTOFFS,
  DEFAULT_ENGINE,
  DEFAULT_POLICY,
  authoredPolicy,
  bandedPolicy,
  cutoffProblem,
  initialCutoffs,
  policyCutoffs,
  policyIntervalText,
  policySentence,
} = await import("../apps/desktop/src/positions/rubric-policy.ts");
const { reusedKeys, withCriterionKeys } =
  await import("../apps/desktop/src/positions/criterion-key.ts");
const { rubricProblems } =
  await import("../apps/desktop/src/positions/rubric-problems.ts");

function makeDefinition(criteria) {
  return {
    title: "Bộ tiêu chí mẫu",
    jd_id: "00000000-0000-4000-8000-00000000b001",
    calculation: "ordinal-1-5-unknown-v1",
    unknown:
      "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
    rounding: "half_up_once_two_decimal_places",
    criteria: criteria.map(({ key, title }) => ({
      key,
      title,
      description: "Mô tả mẫu",
      feature_kind: "job_requirement",
      weight: "0",
      levels: [1, 2, 3, 4, 5].map((level) => ({
        level,
        description: `Mức ${String(level)}`,
        duration: null,
      })),
      evidence_requirement: "Căn cứ mẫu",
      source_ids: [],
      mandatory: null,
    })),
    policy: DEFAULT_POLICY,
    declared_engine: DEFAULT_ENGINE,
  };
}

test("client constants, exactWeights and criterion keys match the shared fixture", () => {
  assert.deepEqual(DEFAULT_POLICY, RULES.default_policy);
  assert.deepEqual(DEFAULT_ENGINE, RULES.default_engine);
  for (const item of RULES.exact_weights) {
    assert.deepEqual(exactWeights(item.ratios), item.weights);
    assert.equal(
      item.weights.reduce((sum, value) => sum + value, 0),
      100,
    );
  }
  for (const item of RULES.criterion_keys) {
    const filled = withCriterionKeys(
      makeDefinition(item.titles.map((title) => ({ key: "", title }))),
    );
    assert.deepEqual(
      filled.criteria.map((criterion) => criterion.key),
      item.keys,
    );
  }
});

test("importance options carry the four Vietnamese levels and ratios", () => {
  assert.deepEqual(
    IMPORTANCE_OPTIONS.map((o) => [o.value, o.label, o.ratio]),
    [
      ["very", "Rất quan trọng", 3],
      ["important", "Quan trọng", 2],
      ["nice", "Có thì tốt", 1],
      ["info", "Chỉ để tham khảo (không tính điểm)", 0],
    ],
  );
  assert.deepEqual(weightsByImportance(["info", "info"]), ["0", "0"]);
});

test("importanceOf identifies importance weights and returns null for exact mode", () => {
  assert.deepEqual(importanceOf(["50", "33", "17"]), [
    "very",
    "important",
    "nice",
  ]);
  assert.deepEqual(importanceOf(["34", "33", "33"]), [
    "important",
    "important",
    "important",
  ]);
  assert.deepEqual(importanceOf(["60", "40"]), ["very", "important"]);
  assert.deepEqual(importanceOf(["50", "25", "25"]), [
    "important",
    "nice",
    "nice",
  ]);
  assert.deepEqual(importanceOf(["0", "50", "50"]), [
    "info",
    "important",
    "important",
  ]);
  assert.equal(importanceOf(["70.25", "29.75"]), null);
  assert.equal(importanceOf(["33", "34", "33"]), null);
  assert.equal(importanceOf(["50", "30", "20"]), null);
});

test("importanceOf(weightsByImportance(x)) reproduces weights summing to 100 for all 1..5 combinations", () => {
  const levels = ["very", "important", "nice", "info"];
  const visit = (length, current) => {
    if (current.length === length) {
      if (!current.some((level) => level !== "info")) return;
      const weights = weightsByImportance(current);
      assert.equal(sumExact(weights), "100");
      const recovered = importanceOf(weights);
      assert.notEqual(
        recovered,
        null,
        `expected importanceOf to recover ${JSON.stringify(current)} -> ${JSON.stringify(weights)}`,
      );
      assert.deepEqual(weightsByImportance(recovered), weights);
      return;
    }
    for (const level of levels) {
      current.push(level);
      visit(length, current);
      current.pop();
    }
  };
  for (let length = 1; length <= 5; length += 1) {
    visit(length, []);
  }
});

test("suggestedImportance maps exact weights to importance bands", () => {
  const suggested = suggestedImportance(["50", "30", "20"]);
  assert.deepEqual(suggested, ["very", "important", "nice"]);
  assert.deepEqual(weightsByImportance(suggested), ["50", "33", "17"]);
  assert.deepEqual(suggestedImportance(["0", "50", "50"]), [
    "info",
    "important",
    "important",
  ]);
  assert.deepEqual(suggestedImportance(["0", "0"]), ["info", "info"]);
});

test("policyCutoffs, cutoffProblem, and policySentence enforce exact policy boundaries", () => {
  assert.deepEqual(policyCutoffs(DEFAULT_POLICY), DEFAULT_CUTOFFS);
  assert.deepEqual(policyCutoffs(DEFAULT_POLICY), {
    review: "2.5",
    hire: "3.75",
  });
  const openFinalEdge = {
    ...DEFAULT_POLICY,
    intervals: DEFAULT_POLICY.intervals.map((interval, index) =>
      index === 2 ? { ...interval, upper_closed: false } : interval,
    ),
  };
  assert.equal(policyCutoffs(openFinalEdge), null);

  const expectedError =
    "Ngưỡng phải là số lớn hơn 1, nhỏ hơn 5, và ngưỡng Tuyển phải cao hơn ngưỡng Xem xét.";
  assert.equal(cutoffProblem({ review: "1", hire: "3" }, 12), expectedError);
  assert.equal(cutoffProblem({ review: "3", hire: "3" }, 12), expectedError);
  assert.equal(cutoffProblem({ review: "4", hire: "5" }, 12), expectedError);
  assert.equal(cutoffProblem({ review: "2.5", hire: "3.75" }, 12), null);

  assert.equal(
    policySentence(DEFAULT_POLICY),
    "Khuyến nghị: dưới 2,5 Loại; từ 2,5 đến dưới 3,75 Xem xét; từ 3,75 Tuyển. Không đạt điều kiện bắt buộc: Xem xét.",
  );
  assert.equal(
    policySentence(bandedPolicy(DEFAULT_CUTOFFS, "loai")),
    "Khuyến nghị: dưới 2,5 Loại; từ 2,5 đến dưới 3,75 Xem xét; từ 3,75 Tuyển. Không đạt điều kiện bắt buộc: Loại.",
  );

  // Non-decimal cut-offs (decimal comma or free text) return null so compareExact is never called on them.
  assert.equal(
    policyCutoffs(bandedPolicy({ review: "2,5", hire: "3,75" }, "xem_xet")),
    null,
  );
  assert.equal(
    policyCutoffs(bandedPolicy({ review: "abc", hire: "3.75" }, "xem_xet")),
    null,
  );
  assert.deepEqual(initialCutoffs(DEFAULT_POLICY), {
    review: "2,5",
    hire: "3,75",
  });
  assert.equal(initialCutoffs(null), null);
  assert.equal(initialCutoffs(openFinalEdge), null);

  // Plain-Vietnamese interval descriptions cover every boundary combination without brackets.
  assert.equal(
    policyIntervalText({
      lower: "1",
      upper: "2.5",
      lower_closed: true,
      upper_closed: false,
      recommendation: "loai",
    }),
    "từ 1 đến dưới 2,5",
  );
  assert.equal(
    policyIntervalText({
      lower: "2.5",
      upper: "3.75",
      lower_closed: false,
      upper_closed: true,
      recommendation: "xem_xet",
    }),
    "trên 2,5 đến hết 3,75",
  );
  const fourBandPolicy = {
    ...DEFAULT_POLICY,
    intervals: [
      {
        lower: "1",
        upper: "2",
        lower_closed: true,
        upper_closed: false,
        recommendation: "loai",
      },
      {
        lower: "2",
        upper: "2.5",
        lower_closed: true,
        upper_closed: false,
        recommendation: "loai",
      },
      {
        lower: "2.5",
        upper: "3.75",
        lower_closed: true,
        upper_closed: false,
        recommendation: "xem_xet",
      },
      {
        lower: "3.75",
        upper: "5",
        lower_closed: true,
        upper_closed: true,
        recommendation: "tot",
      },
    ],
  };
  const fourSentence = policySentence(fourBandPolicy);
  assert.equal(
    fourSentence,
    "Khuyến nghị: từ 1 đến dưới 2 Loại; từ 2 đến dưới 2,5 Loại; từ 2,5 đến dưới 3,75 Xem xét; từ 3,75 đến hết 5 Tuyển. Không đạt điều kiện bắt buộc: Xem xét.",
  );
  assert.equal(fourSentence.includes("["), false);
  assert.equal(fourSentence.includes("("), false);
});

test("decimalInput, isExactDecimal, sumExact, and compareExact handle exact decimals", () => {
  assert.equal(decimalInput("30,5"), "30.5");
  assert.equal(decimalInput("  2,75  "), "2.75");
  assert.equal(decimalInput(" 1,2,3 "), "1,2,3");
  assert.equal(decimalInput(" 1.2,3 "), "1.2,3");
  assert.equal(isExactDecimal("30.5", 12), true);
  assert.equal(isExactDecimal("030.5", 12), false);
  assert.equal(sumExact(["0.1", "0.2"]), "0.3");
  assert.equal(compareExact("1", "1.00"), 0);
  assert.equal(compareExact("4.99999999999999999999", "5"), -1);
  assert.equal(compareExact("3.75", "2.5"), 1);
});

test("withCriterionKeys keeps existing keys on rename and avoids collisions", () => {
  const definition = makeDefinition([
    { key: "python", title: "Kinh nghiệm Backend" },
    { key: "", title: "Python" },
  ]);
  const updated = withCriterionKeys(definition);
  assert.deepEqual(
    updated.criteria.map((criterion) => criterion.key),
    ["python", "python_2"],
  );
  // Existing key later in the list is also preserved and avoided.
  const reversed = withCriterionKeys(
    makeDefinition([
      { key: "", title: "Python" },
      { key: "python", title: "Đã đổi tên" },
    ]),
  );
  assert.deepEqual(
    reversed.criteria.map((criterion) => criterion.key),
    ["python_2", "python"],
  );
  // Historical keys passed in `taken` are avoided for new criteria while existing keys stay.
  const withHistory = withCriterionKeys(
    makeDefinition([
      { key: "python", title: "Đã giữ nguyên" },
      { key: "", title: "SQL" },
    ]),
    ["python", "sql"],
  );
  assert.deepEqual(
    withHistory.criteria.map((criterion) => criterion.key),
    ["python", "sql_2"],
  );
});

test("reusedKeys avoids history and list collisions while respecting 64-character max", () => {
  assert.deepEqual(
    reusedKeys(
      ["python_backend"],
      new Set(["python_backend", "python_backend_2"]),
    ),
    ["python_backend_3"],
  );
  assert.deepEqual(reusedKeys(["sql", "sql_2"], new Set(["sql"])), [
    "sql_3",
    "sql_2",
  ]);
  assert.deepEqual(reusedKeys(["keep_key", "sql"], new Set(["sql"])), [
    "keep_key",
    "sql_2",
  ]);

  const key64 = "a".repeat(64);
  assert.deepEqual(reusedKeys([key64], new Set([key64])), [
    `${"a".repeat(62)}_2`,
  ]);
  assert.equal(reusedKeys([key64], new Set([key64]))[0].length, 64);

  // Trims trailing underscore left after cutting for the suffix.
  const key64Boundary = `${"a".repeat(61)}_bc`;
  assert.equal(key64Boundary.length, 64);
  assert.deepEqual(reusedKeys([key64Boundary], new Set([key64Boundary])), [
    `${"a".repeat(61)}_2`,
  ]);
  // Absent from history stays untouched.
  assert.deepEqual(reusedKeys([key64], new Set()), [key64]);
});

test("sameWeights checks both length and computed weights", () => {
  assert.equal(
    sameWeights(["important", "nice", "nice"], ["50", "25", "25"]),
    true,
  );
  assert.equal(
    sameWeights(["important", "important"], ["50", "50", "0"]),
    false,
  );
  assert.equal(
    sameWeights(["important", "important", "important"], ["50", "50"]),
    false,
  );
});

test("authoredPolicy fills missing precedence while keeping custom intervals and cut-offs", () => {
  const fourBandNoPrecedence = {
    ...DEFAULT_POLICY,
    precedence: null,
    intervals: [
      {
        lower: "1",
        upper: "2",
        lower_closed: true,
        upper_closed: false,
        recommendation: "loai",
      },
      {
        lower: "2",
        upper: "2.5",
        lower_closed: true,
        upper_closed: false,
        recommendation: "loai",
      },
      {
        lower: "2.5",
        upper: "3.75",
        lower_closed: true,
        upper_closed: false,
        recommendation: "xem_xet",
      },
      {
        lower: "3.75",
        upper: "5",
        lower_closed: true,
        upper_closed: true,
        recommendation: "tot",
      },
    ],
  };
  const authoredFour = authoredPolicy(fourBandNoPrecedence);
  assert.equal(authoredFour.precedence, DEFAULT_POLICY.precedence);
  assert.equal(authoredFour.intervals.length, 4);
  assert.deepEqual(authoredFour.intervals, fourBandNoPrecedence.intervals);
  assert.equal(
    fourBandNoPrecedence.precedence,
    null,
    "authoredPolicy must not mutate the source policy",
  );

  const threeBandNoPrecedence = {
    ...bandedPolicy({ review: "2", hire: "4" }, "loai"),
    precedence: null,
  };
  assert.equal(policyCutoffs(threeBandNoPrecedence), null);
  assert.deepEqual(policyCutoffs(authoredPolicy(threeBandNoPrecedence)), {
    review: "2",
    hire: "4",
  });
  assert.deepEqual(authoredPolicy(null), DEFAULT_POLICY);
});

test("weightTotal and suggestedImportance normalize decimal commas while isExactDecimal stays strict", () => {
  assert.equal(
    weightTotal([{ weight: "30,5" }, { weight: "69.5" }], 12),
    "100",
  );
  assert.equal(weightTotal([{ weight: "30," }, { weight: "70" }], 12), null);
  assert.deepEqual(suggestedImportance(["30,5", "69.5"]), ["nice", "very"]);
  assert.equal(isExactDecimal("50 ", 12), false);
  assert.equal(isExactDecimal("30,5", 12), false);
});

test("2/vitri-5: rubricProblems flags criteria whose source_ids exceed bounds.source_limit", () => {
  const bounds = {
    text_characters: 2000,
    decimal_characters: 12,
    criteria_limit: 20,
    source_limit: 32,
    interval_limit: 10,
    page_size: 20,
    max_page_size: 100,
  };
  const makeSources = (count) =>
    Array.from({ length: count }, (_, idx) => `src-${String(idx + 1)}`);
  const atLimit = makeDefinition([{ key: "python", title: "Python" }]);
  atLimit.criteria[0].weight = "100";
  atLimit.criteria[0].source_ids = makeSources(32);
  assert.deepEqual(rubricProblems(atLimit, bounds), []);

  const overLimit = makeDefinition([{ key: "python", title: "Python" }]);
  overLimit.criteria[0].weight = "100";
  overLimit.criteria[0].source_ids = makeSources(33);
  const problems = rubricProblems(overLimit, bounds);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].criterion, 0);
  assert.ok(problems[0].text.includes("Python"));
  assert.ok(problems[0].text.includes("32"));
});
