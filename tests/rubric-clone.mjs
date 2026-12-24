import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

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
  CLONE_SUFFIX,
  approvedRubricsOf,
  cloneApprovedRubric,
  clonedRubricTitle,
  rubricTemplateSummary,
} = await import("../apps/desktop/src/positions/rubric-clone.ts");

function makeDefinition(overrides = {}) {
  return {
    title: "Bộ tiêu chí Backend Python",
    jd_id: "foreign-jd-999",
    calculation: "ordinal-1-5-unknown-v1",
    unknown:
      "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
    rounding: "half_up_once_two_decimal_places",
    declared_engine: null,
    policy: {
      mandatory_fail: "loai",
      precedence: true,
      intervals: [
        {
          lower: "1",
          lower_closed: true,
          upper: "3",
          upper_closed: false,
          recommendation: "loai",
        },
        {
          lower: "3",
          lower_closed: true,
          upper: "5",
          upper_closed: true,
          recommendation: "tot",
        },
      ],
    },
    criteria: [
      {
        key: "python",
        title: "Python & FastAPI",
        description: "Xây dựng dịch vụ web",
        weight: "60",
        feature_kind: "job_requirement",
        evidence_requirement: "Dự án thực tế ghi rõ thời gian",
        source_ids: ["foreign-source-1", "foreign-source-2"],
        mandatory: { kind: "minimum_level", level: 3 },
        levels: [
          {
            level: 1,
            description: "Mới học cơ bản",
            duration: {
              lower: "0",
              lower_closed: true,
              upper: "6",
              upper_closed: false,
            },
          },
          {
            level: 5,
            description: "Chủ trì kiến trúc hệ thống lớn",
            duration: {
              lower: "60",
              lower_closed: true,
              upper: null,
              upper_closed: false,
            },
          },
        ],
      },
      {
        key: "sql",
        title: "PostgreSQL",
        description: "Tối ưu truy vấn và thiết kế bảng",
        weight: "40",
        feature_kind: "job_requirement",
        evidence_requirement: "Mô tả hệ thống sử dụng PostgreSQL",
        source_ids: ["foreign-source-3"],
        mandatory: null,
        levels: [],
      },
    ],
    ...overrides,
  };
}

function makeRubric(version, status, overrides = {}) {
  return {
    id: `rubric-${String(version)}`,
    version,
    status,
    previous_id: version > 1 ? `rubric-${String(version - 1)}` : null,
    author_id: "staff-1",
    approved_by: status === "approved" ? "staff-2" : null,
    created_at: `2026-12-0${String(version)}T08:00:00+07:00`,
    definition_digest: `sha256:v${String(version)}`,
    policy_id: "policy-1",
    engine_binding_id: null,
    definition: makeDefinition({
      title: `Bộ tiêu chí bản ${String(version)}`,
    }),
    quality: {
      weight_total: "100",
      issues: [],
    },
    ...overrides,
  };
}

test("approvedRubricsOf keeps only approved rubrics sorted newest version first", () => {
  const input = [
    makeRubric(1, "approved"),
    makeRubric(2, "draft"),
    makeRubric(4, "approved"),
    makeRubric(3, "approved"),
    makeRubric(5, "draft"),
  ];

  const approved = approvedRubricsOf(input);
  assert.deepEqual(
    approved.map((r) => r.version),
    [4, 3, 1],
  );
  assert.ok(approved.every((r) => r.status === "approved"));
});

test("cloneApprovedRubric strips all foreign source_ids, rebinds jd_id, deep-clones without mutating source", () => {
  const source = makeDefinition();
  const cloned = cloneApprovedRubric(source, {
    targetJdId: "target-jd-123",
    maxTitleChars: 200,
  });

  assert.equal(cloned.jd_id, "target-jd-123");
  assert.equal(cloned.title, `Bộ tiêu chí Backend Python${CLONE_SUFFIX}`);
  assert.equal(cloned.criteria.length, 2);
  assert.deepEqual(cloned.criteria[0].source_ids, []);
  assert.deepEqual(cloned.criteria[1].source_ids, []);

  // Preserves structure, weights, mandatory rules, levels, durations, and policy
  assert.equal(cloned.criteria[0].weight, "60");
  assert.deepEqual(cloned.criteria[0].mandatory, {
    kind: "minimum_level",
    level: 3,
  });
  assert.deepEqual(cloned.criteria[0].levels[0].duration, {
    lower: "0",
    lower_closed: true,
    upper: "6",
    upper_closed: false,
  });
  assert.deepEqual(cloned.policy, source.policy);

  // Deep clone: mutating cloned must NOT mutate source
  cloned.criteria[0].title = "Đã sửa";
  cloned.criteria[0].levels[0].description = "Mô tả khác";
  cloned.policy.intervals[0].upper = "2.5";
  assert.equal(source.criteria[0].title, "Python & FastAPI");
  assert.equal(source.criteria[0].levels[0].description, "Mới học cơ bản");
  assert.equal(source.policy.intervals[0].upper, "3");
  assert.deepEqual(source.criteria[0].source_ids, [
    "foreign-source-1",
    "foreign-source-2",
  ]);
  assert.equal(source.jd_id, "foreign-jd-999");
});

test("clonedRubricTitle never doubles suffix, handles blank title, and respects maxTitleChars", () => {
  assert.equal(
    clonedRubricTitle("Backend Python (bản sao)"),
    "Backend Python (bản sao)",
  );
  assert.equal(
    clonedRubricTitle("Backend Python (bản sao) (bản sao)"),
    "Backend Python (bản sao)",
  );
  assert.equal(clonedRubricTitle("   "), "Bộ tiêu chí (bản sao)");

  const bounded = clonedRubricTitle(
    "Tiêu đề bộ tiêu chí rất dài để kiểm tra",
    24,
  );
  assert.ok(bounded.length <= 24, `length=${bounded.length} value=${bounded}`);
  assert.ok(bounded.endsWith(CLONE_SUFFIX), bounded);

  const tiny = clonedRubricTitle("Backend Python", 6);
  assert.equal(tiny, "Backen");
  assert.ok(tiny.length <= 6);

  // Surrogate pair at maxChars=1 must fall back to default title slice instead of ""
  const emojiTiny = clonedRubricTitle("😀 Backend", 1);
  assert.equal(emojiTiny, "B");
  assert.ok(emojiTiny.length <= 1);

  // Empty targetJdId (target position has no JD yet) stays empty, never foreign jd_id
  const noJdClone = cloneApprovedRubric(makeDefinition(), {
    targetJdId: "",
  });
  assert.equal(noJdClone.jd_id, "");
  assert.deepEqual(noJdClone.criteria[0].source_ids, []);
});

test("rubricTemplateSummary reports exact criteria count, saved weight total, version, and title", () => {
  const rubric = makeRubric(3, "approved");
  assert.deepEqual(rubricTemplateSummary(rubric), {
    title: "Bộ tiêu chí bản 3",
    version: 3,
    criteriaCount: 2,
    weightTotal: "100",
  });

  const blankTitleEmpty = makeRubric(1, "approved", {
    definition: makeDefinition({ title: "   ", criteria: [] }),
    quality: { weight_total: "0", issues: [] },
  });
  assert.deepEqual(rubricTemplateSummary(blankTitleEmpty), {
    title: "Bộ tiêu chí",
    version: 1,
    criteriaCount: 0,
    weightTotal: "0",
  });
});

test("adversarial string & domain edge cases: NFD diacritics, grapheme clusters, suffix variants, bounds, null policy, declared_engine, evidence_present, duplicate rubrics", () => {
  // 1. NFD Vietnamese diacritics and non-precomposable combining marks never split at boundary
  const nfdTitle = "Ke\u0302\u0301 toa\u0301n to\u0302\u0309ng ho\u031b\u0323p";
  const nfdCloned = clonedRubricTitle(nfdTitle, 20);
  assert.ok(nfdCloned.length <= 20, `len=${nfdCloned.length} val=${nfdCloned}`);
  assert.ok(nfdCloned.endsWith(CLONE_SUFFIX), nfdCloned);
  // No orphaned combining mark at start or end of base
  const nfdBase = nfdCloned.slice(0, -CLONE_SUFFIX.length);
  assert.equal(/\p{M}$/u.test(nfdBase), false, `orphaned mark in ${nfdBase}`);

  // Combining cluster that stays multi-code-unit even after NFC: "X\u0301\u0323" (length 3)
  const multiMark = "A" + "X\u0301\u0323" + "Z";
  // limit = 12 -> available = 2 -> "A" fits (1), "X\u0301\u0323" needs 3 (1+3=4 > 2) -> must NOT split into "AX" or "AX\u0301"!
  const markCloned = clonedRubricTitle(multiMark, 12);
  assert.equal(markCloned, `A${CLONE_SUFFIX}`);
  assert.ok(markCloned.length <= 12);

  // ZWJ emoji family cluster (UTF-16 length 11) must not split
  const zwjCloned = clonedRubricTitle("👨‍👩‍👧‍👦 Backend", 15);
  assert.equal(zwjCloned, `Bộ ti${CLONE_SUFFIX}`);
  assert.ok(zwjCloned.length <= 15);

  // 2. Suffix variants: case-insensitive, NFD, extra whitespace, suffix-only input
  assert.equal(clonedRubricTitle("Backend (Bản sao)"), "Backend (bản sao)");
  assert.equal(
    clonedRubricTitle("Backend (BẢN  SAO) (bản sao)"),
    "Backend (bản sao)",
  );
  assert.equal(
    clonedRubricTitle("Backend (ba\u0309n sao)"),
    "Backend (bản sao)",
  );
  assert.equal(clonedRubricTitle("   (bản sao)   "), "Bộ tiêu chí (bản sao)");

  // 3. Degenerate maxTitleChars values (0, negative, NaN, Infinity, fractional, tiny)
  for (const bad of [0, -1, -999, Number.NaN, Number.POSITIVE_INFINITY, 0.5]) {
    assert.equal(
      clonedRubricTitle("Backend", bad),
      "Backend (bản sao)",
      `maxChars=${String(bad)}`,
    );
  }
  assert.equal(clonedRubricTitle("Backend", 10), "Backend");
  assert.equal(clonedRubricTitle("Backend Python", 10), "Backend Py");
  assert.equal(clonedRubricTitle("Backend Python", 11), `B${CLONE_SUFFIX}`);
  assert.equal(clonedRubricTitle("😀", 11), `B${CLONE_SUFFIX}`);
  assert.equal(clonedRubricTitle("Backend", 12.9), `Ba${CLONE_SUFFIX}`);

  // 4. 0 criteria, policy: null, declared_engine: non-null, mandatory: evidence_present
  const sourceEdge = makeDefinition({
    policy: null,
    declared_engine: {
      profile_reference: "e5-d1-profile-v1",
      rating_contract: "ordinal-1-5-unknown-v1",
      execution_state: "unqualified",
    },
    criteria: [],
  });
  const clonedEmpty = cloneApprovedRubric(sourceEdge, {
    targetJdId: "jd-new",
    maxTitleChars: 200,
  });
  assert.deepEqual(clonedEmpty.criteria, []);
  assert.equal(clonedEmpty.policy, null);
  assert.deepEqual(clonedEmpty.declared_engine, sourceEdge.declared_engine);
  // Mutating declared_engine on clone must NOT mutate source
  clonedEmpty.declared_engine.profile_reference = "mutated-profile";
  assert.equal(
    sourceEdge.declared_engine.profile_reference,
    "e5-d1-profile-v1",
  );

  // mandatory: evidence_present + minimum_level deep clone immutability
  const sourceMandatory = makeDefinition({
    criteria: [
      {
        ...makeDefinition().criteria[0],
        mandatory: { kind: "minimum_level", level: 4 },
        source_ids: ["src-a"],
      },
      {
        ...makeDefinition().criteria[1],
        mandatory: { kind: "evidence_present" },
        source_ids: ["src-b"],
      },
    ],
  });
  const clonedMandatory = cloneApprovedRubric(sourceMandatory, {
    targetJdId: "jd-m",
  });
  assert.deepEqual(clonedMandatory.criteria[0].mandatory, {
    kind: "minimum_level",
    level: 4,
  });
  assert.deepEqual(clonedMandatory.criteria[1].mandatory, {
    kind: "evidence_present",
  });
  assert.deepEqual(clonedMandatory.criteria[0].source_ids, []);
  assert.deepEqual(clonedMandatory.criteria[1].source_ids, []);
  clonedMandatory.criteria[0].mandatory.level = 1;
  assert.equal(sourceMandatory.criteria[0].mandatory.level, 4);

  // 5. approvedRubricsOf deduplicates duplicate IDs and tie-breaks equal version by created_at
  const dupInput = [
    makeRubric(2, "approved", {
      id: "rub-2a",
      created_at: "2026-12-01T08:00:00Z",
    }),
    makeRubric(2, "approved", {
      id: "rub-2a",
      created_at: "2026-12-01T08:00:00Z",
    }),
    makeRubric(2, "approved", {
      id: "rub-2b",
      created_at: "2026-12-02T08:00:00Z",
    }),
  ];
  const deduped = approvedRubricsOf(dupInput);
  assert.deepEqual(
    deduped.map((r) => r.id),
    ["rub-2b", "rub-2a"],
  );
});
