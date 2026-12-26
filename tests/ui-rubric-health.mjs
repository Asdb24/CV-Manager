import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

// Node test-only TypeScript/TSX/CSS hook to import and SSR-render the real
// desktop reports modules without a browser or login stack.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (
        error?.code === "ERR_MODULE_NOT_FOUND" &&
        specifier.startsWith(".") &&
        !/\.[cm]?[jt]sx?$/u.test(specifier)
      ) {
        for (const suffix of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
          try {
            return next(specifier + suffix, context);
          } catch (candidateError) {
            if (candidateError?.code !== "ERR_MODULE_NOT_FOUND") {
              throw candidateError;
            }
          }
        }
      }
      throw error;
    }
  },
  load(url, context, next) {
    if (url.endsWith(".css")) {
      return {
        format: "module",
        shortCircuit: true,
        source: "export default {};",
      };
    }
    if (
      (url.endsWith(".ts") || url.endsWith(".tsx")) &&
      (!url.includes("/node_modules/") || url.includes("/node_modules/@cv/"))
    ) {
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
            jsx: ts.JsxEmit.ReactJSX,
          },
        }).outputText,
      };
    }
    return next(url, context);
  },
});

const {
  AI_DISCLAIMER_VI,
  FLAG_LABELS,
  HISTOGRAM_LEVELS,
  INSUFFICIENT_SAMPLE_LABEL,
  RubricHealthContent,
  RubricHealthPanel,
  formatAiCounts,
  formatLevelHistogram,
  formatMandatoryCounts,
  formatRubricVersionLabel,
  loadPositionRubricVersions,
  rubricEditorHref,
  selectDefaultRubricId,
} = await import("../apps/desktop/src/reports/rubric-health.tsx");

const { ReportsPage } = await import("../apps/desktop/src/reports/page.tsx");
const { ReportRepository, ReportRequestError } =
  await import("@cv/api-client/report");
const { MemorySessionState } = await import("@cv/api-client/session");
const { UIProvider } = await import("@cv/ui");

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const POSITION_ID = "22222222-2222-4222-8222-222222222222";
const RUBRIC_V1 = "33333333-3333-4333-8333-333333333301";
const RUBRIC_V2 = "33333333-3333-4333-8333-333333333302";
const RUBRIC_V3 = "33333333-3333-4333-8333-333333333303";

function renderWithUi(element) {
  return renderToStaticMarkup(React.createElement(UIProvider, null, element));
}

function makeSession() {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "synthetic-recruiter",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-rubric-health-ui",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), {
    token: "synthetic-token",
    identity,
  });
  return session;
}

async function withMockFetch(handler, run) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function sampleVersions() {
  return [
    {
      id: RUBRIC_V3,
      version: 3,
      status: "draft",
      title: "Bộ tiêu chí Backend v3",
    },
    {
      id: RUBRIC_V2,
      version: 2,
      status: "approved",
      title: "Bộ tiêu chí Backend v2",
    },
    {
      id: RUBRIC_V1,
      version: 1,
      status: "approved",
      title: "Bộ tiêu chí Backend v1",
    },
  ];
}

function sufficientReport(overrides = {}) {
  return {
    as_of: "2026-12-18T09:30:00+07:00",
    company_id: COMPANY_ID,
    company_name: "Công ty Mẫu Phương Đông",
    position_id: POSITION_ID,
    position_title: "Kỹ sư Backend",
    rubric_definition_id: RUBRIC_V2,
    rubric_version: 2,
    rubric_title: "Bộ tiêu chí Backend v2",
    rubric_status: "approved",
    applications_count: 14,
    assessed_count: 10,
    ai_assisted_count: 8,
    min_sample_size: 5,
    sample_status: "sufficient",
    ai_disclaimer_vi: AI_DISCLAIMER_VI,
    criteria: [
      {
        criterion_key: "python",
        criterion_title: "Kinh nghiệm Python",
        weight: "60",
        mandatory_kind: "minimum_level",
        assessed_count: 10,
        level_histogram: { 1: 1, 2: 2, 3: 1, 4: 0, 5: 0 },
        unknown_count: 6,
        mandatory_pass_count: 1,
        mandatory_fail_count: 7,
        mandatory_unknown_count: 2,
        ai_compared_count: 8,
        ai_confirmed_count: 2,
        ai_overridden_count: 6,
        ai_overridden_unknown_count: 3,
        flags: ["HIGH_UNKNOWN", "FREQUENT_MANDATORY_FAIL"],
        hints_vi: [
          "Mức Chưa rõ ở 6/10 hồ sơ.",
          "Tiêu chí bắt buộc chưa đạt ở 7/10 hồ sơ.",
        ],
      },
      {
        criterion_key: "sql",
        criterion_title: "Cơ sở dữ liệu PostgreSQL",
        weight: "40.5",
        mandatory_kind: null,
        assessed_count: 10,
        level_histogram: { 1: 0, 2: 1, 3: 8, 4: 1, 5: 0 },
        unknown_count: 0,
        mandatory_pass_count: 0,
        mandatory_fail_count: 0,
        mandatory_unknown_count: 0,
        ai_compared_count: 8,
        ai_confirmed_count: 7,
        ai_overridden_count: 1,
        ai_overridden_unknown_count: 0,
        flags: ["LOW_DISCRIMINATION"],
        hints_vi: ["8/10 hồ sơ có mức điểm cùng ở mức 3."],
      },
      {
        criterion_key: "testing",
        criterion_title: "Kiểm thử tự động",
        weight: "20",
        mandatory_kind: "evidence_present",
        assessed_count: 10,
        level_histogram: { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2 },
        unknown_count: 0,
        mandatory_pass_count: 8,
        mandatory_fail_count: 2,
        mandatory_unknown_count: 0,
        ai_compared_count: 0,
        ai_confirmed_count: 0,
        ai_overridden_count: 0,
        ai_overridden_unknown_count: 0,
        flags: [],
        hints_vi: [],
      },
    ],
    ...overrides,
  };
}

function insufficientReport(overrides = {}) {
  return {
    ...sufficientReport(),
    applications_count: 4,
    assessed_count: 3,
    ai_assisted_count: 2,
    sample_status: "insufficient",
    criteria: [
      {
        criterion_key: "python",
        criterion_title: "Kinh nghiệm Python",
        weight: "60",
        mandatory_kind: "minimum_level",
        assessed_count: 3,
        level_histogram: { 1: 0, 2: 1, 3: 0, 4: 0, 5: 0 },
        unknown_count: 2,
        mandatory_pass_count: 0,
        mandatory_fail_count: 1,
        mandatory_unknown_count: 2,
        ai_compared_count: 2,
        ai_confirmed_count: 1,
        ai_overridden_count: 1,
        ai_overridden_unknown_count: 1,
        flags: [],
        hints_vi: [],
      },
    ],
    ...overrides,
  };
}

const FORBIDDEN_PATTERNS = [
  /ai_bias/iu,
  /ai_higher/iu,
  /ai_lower/iu,
  /HIGH_OVERRIDE_RATE/u,
  /T[ỉỷ]\s*lệ\s*sửa\s*đề\s*xuất\s*AI/iu,
  /Chiều\s*lệch\s*AI/iu,
  /T[ỉỷ]\s*lệ\s*Chưa\s*rõ/iu,
  /độ\s*chính\s*xác/iu,
  /nới\s*(?:lỏng|luật)/iu,
  /giảm\s*mức\s*bắt\s*buộc/iu,
  /bỏ\s*bắt\s*buộc/iu,
  /(?:đổi|tăng|giảm)\s*trọng\s*số/iu,
  /What-if/iu,
  /Gap-to-Hire/iu,
  /Fast-Pass/iu,
];

function assertNoForbiddenCopy(text, label) {
  for (const pattern of FORBIDDEN_PATTERNS) {
    assert.equal(
      pattern.test(text),
      false,
      `${label} must not match forbidden pattern ${String(pattern)}`,
    );
  }
}

test("default rubric selection prefers PositionRecord.readiness.rubric_id, ignores drafts, and handles null cleanly", () => {
  const versions = sampleVersions();
  const approvedOnly = versions.filter((v) => v.status === "approved");
  // Newer draft v3 exists, but readiness.rubric_id points to approved v2.
  assert.equal(selectDefaultRubricId(versions, RUBRIC_V2), RUBRIC_V2);
  // Both V1 (approved) and V2 (approved) exist; readiness.rubric_id points to V1 -> must pick V1.
  assert.equal(
    selectDefaultRubricId(versions, RUBRIC_V1),
    RUBRIC_V1,
    "readiness.rubric_id pointing to approved V1 must win over newer approved V2",
  );
  assert.equal(
    selectDefaultRubricId(approvedOnly, RUBRIC_V1),
    RUBRIC_V1,
    "readiness.rubric_id pointing to approved V1 must win among approved-only versions",
  );
  // Null approved rubric falls back to latest approved; draft-only returns null.
  assert.equal(selectDefaultRubricId(versions, null), RUBRIC_V2);
  assert.equal(
    selectDefaultRubricId([versions[0]], null),
    null,
    "draft-only list must return null when no approved version exists",
  );
  assert.equal(
    selectDefaultRubricId([versions[0]], RUBRIC_V3),
    null,
    "draft rubric id must never be selected even if passed as approvedRubricId",
  );
  // Empty versions returns null cleanly.
  assert.equal(selectDefaultRubricId([], null), null);
  assert.equal(selectDefaultRubricId([], RUBRIC_V2), null);

  assert.equal(
    formatRubricVersionLabel(versions[1], RUBRIC_V2),
    "Phiên bản 2 · Bộ tiêu chí Backend v2 (Đã duyệt hiện hành)",
  );
  assert.equal(
    formatRubricVersionLabel(versions[2], RUBRIC_V2),
    "Phiên bản 1 · Bộ tiêu chí Backend v1 (Đã duyệt)",
  );
});

test("loadPositionRubricVersions paginates rubric-definitions and switching versions calls rubricHealth", async () => {
  const requests = [];
  const session = makeSession();
  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      requests.push(`${url.pathname}${url.search}`);
      if (
        url.pathname ===
        `/staff/v1/companies/${COMPANY_ID}/positions/${POSITION_ID}`
      ) {
        return jsonResponse({
          id: POSITION_ID,
          company_id: COMPANY_ID,
          title: "Kỹ sư Backend",
          revision: 4,
          archived_at: null,
          current_jd_id: null,
          readiness: {
            ai_execution: "unavailable",
            authored_requirements: "approved",
            rating_contract: "ordinal-1-5-unknown-v1",
            recommendation_policy_id: null,
            rubric_binding: "defined_unqualified",
            rubric_id: RUBRIC_V2,
            total_out_of_5: null,
          },
        });
      }
      if (
        url.pathname ===
        `/staff/v1/companies/${COMPANY_ID}/positions/${POSITION_ID}/rubric-definitions`
      ) {
        const after = url.searchParams.get("after_version");
        if (after === null) {
          return jsonResponse({
            items: [
              {
                id: RUBRIC_V3,
                version: 3,
                status: "draft",
                definition: { title: "Bộ tiêu chí Backend v3" },
              },
              {
                id: RUBRIC_V2,
                version: 2,
                status: "approved",
                definition: { title: "Bộ tiêu chí Backend v2" },
              },
            ],
            next_after_version: 2,
          });
        }
        if (after === "2") {
          return jsonResponse({
            items: [
              {
                id: RUBRIC_V2,
                version: 2,
                status: "approved",
                definition: { title: "Bộ tiêu chí Backend v2" },
              },
              {
                id: RUBRIC_V1,
                version: 1,
                status: "approved",
                definition: { title: "Bộ tiêu chí Backend v1" },
              },
            ],
            next_after_version: null,
          });
        }
      }
      if (url.pathname === "/staff/v1/reports/rubric-health") {
        const rubricId = url.searchParams.get("rubric_definition_id");
        if (rubricId === RUBRIC_V2) {
          return jsonResponse(
            sufficientReport({
              rubric_definition_id: RUBRIC_V2,
              rubric_version: 2,
            }),
          );
        }
        if (rubricId === RUBRIC_V1) {
          return jsonResponse(
            insufficientReport({
              rubric_definition_id: RUBRIC_V1,
              rubric_version: 1,
              rubric_title: "Bộ tiêu chí Backend v1",
            }),
          );
        }
      }
      return jsonResponse(
        { code: "NOT_FOUND", message: "Không tìm thấy." },
        404,
      );
    },
    async () => {
      const { versions, approvedRubricId } = await loadPositionRubricVersions(
        session,
        COMPANY_ID,
        POSITION_ID,
      );
      assert.equal(approvedRubricId, RUBRIC_V2);
      assert.deepEqual(
        versions.map((v) => [v.id, v.version, v.status]),
        [
          [RUBRIC_V2, 2, "approved"],
          [RUBRIC_V1, 1, "approved"],
        ],
      );
      const initialId = selectDefaultRubricId(versions, approvedRubricId);
      assert.equal(initialId, RUBRIC_V2);

      // Initial load on default approved rubric, then switch to v1.
      const repo = new ReportRepository(session);
      const reportV2 = await repo.rubricHealth(initialId);
      assert.equal(reportV2.rubric_version, 2);
      assert.equal(reportV2.sample_status, "sufficient");

      const reportV1 = await repo.rubricHealth(RUBRIC_V1);
      assert.equal(reportV1.rubric_version, 1);
      assert.equal(reportV1.sample_status, "insufficient");
    },
  );

  assert.ok(
    requests.includes(
      `/staff/v1/companies/${COMPANY_ID}/positions/${POSITION_ID}/rubric-definitions?after_version=2`,
    ),
    "rubric-definitions must paginate via after_version",
  );
  assert.ok(
    requests.includes(
      `/staff/v1/reports/rubric-health?rubric_definition_id=${RUBRIC_V2}`,
    ),
  );
  assert.ok(
    requests.includes(
      `/staff/v1/reports/rubric-health?rubric_definition_id=${RUBRIC_V1}`,
    ),
  );
});

test("n < 5 (insufficient sample) renders 'Chưa đủ dữ liệu' with zero strong warnings even defensively", () => {
  const report = insufficientReport({
    // Defensive check: even if a payload erroneously carried flags while sample_status === "insufficient",
    // the UI must suppress strong warnings and flag badges.
    criteria: [
      {
        ...insufficientReport().criteria[0],
        flags: ["HIGH_UNKNOWN", "FREQUENT_MANDATORY_FAIL"],
        hints_vi: ["Ghi nhận không được hiện khi chưa đủ mẫu"],
      },
    ],
  });
  const html = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  assert.ok(html.includes(INSUFFICIENT_SAMPLE_LABEL));
  assert.ok(html.includes('role="status"'));
  assert.equal(
    html.includes('role="alert"'),
    false,
    "n < 5 must not render role='alert' strong warnings",
  );
  assert.equal(
    html.includes('data-variant="destructive"'),
    false,
    "n < 5 must not render destructive warning badges",
  );
  for (const label of Object.values(FLAG_LABELS)) {
    assert.equal(
      html.includes(label),
      false,
      `n < 5 must suppress flag badge '${label}'`,
    );
  }
  assert.equal(html.includes("Ghi nhận không được hiện"), false);
  // Sample size N appears in summary and caption; cells show clean raw counts without repeated /N.
  assert.ok(html.includes("N = 3"));
  assert.ok(
    html.includes("Mới chấm 3 hồ sơ, cần ít nhất 5 hồ sơ để nhận xét."),
  );
  assert.equal(html.includes("3/5"), false);
  assert.equal(html.includes("Bản nháp"), false);
  assert.ok(html.includes("2 hồ sơ"));
  assert.equal(html.includes("2/3 hồ sơ"), false);
  assert.ok(html.includes("Mức 2: 1"));
  assert.equal(html.includes("Mức 2: 1/3"), false);
  assert.ok(
    html.includes(
      "Có AI 2 hồ sơ: xác nhận 1, sửa 1 (trong đó 1 liên quan Chưa rõ)",
    ),
  );
  assert.ok(html.includes(AI_DISCLAIMER_VI));
  assertNoForbiddenCopy(html, "insufficient sample markup");
});

test("n === 0 renders 'Chưa đủ dữ liệu' cleanly without warnings or division errors", () => {
  const report = insufficientReport({
    applications_count: 2,
    assessed_count: 0,
    ai_assisted_count: 0,
    criteria: [
      {
        criterion_key: "python",
        criterion_title: "Kinh nghiệm Python",
        weight: "100",
        mandatory_kind: null,
        assessed_count: 0,
        level_histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        unknown_count: 0,
        mandatory_pass_count: 0,
        mandatory_fail_count: 0,
        mandatory_unknown_count: 0,
        ai_compared_count: 0,
        ai_confirmed_count: 0,
        ai_overridden_count: 0,
        ai_overridden_unknown_count: 0,
        flags: [],
        hints_vi: [],
      },
    ],
  });
  const html = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  assert.ok(html.includes(INSUFFICIENT_SAMPLE_LABEL));
  assert.ok(html.includes("N = 0"));
  assert.ok(html.includes("Chưa có bản chấm tham khảo AI"));
  assert.equal(html.includes("(0/0)"), false);
  assert.equal(html.includes("NaN"), false);
  assert.equal(html.includes("Infinity"), false);
  assert.equal(html.includes('role="alert"'), false);
  assert.ok(html.includes(AI_DISCLAIMER_VI));
});

test("n >= 5 renders raw counts with N on every count, 1-5 histogram separate from Chưa rõ, AI raw counts, disclaimer, descriptive hints, and rubric editor link", () => {
  const report = sufficientReport();
  const html = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  // Summary counts: exact span copy and strictly no percentages anywhere in .rubric-health-summary.
  const summaryMatch =
    /<div class="[^"]*\brubric-health-summary\b[^"]*">([\s\S]*?)<\/div>/u.exec(
      html,
    );
  assert.ok(summaryMatch, ".rubric-health-summary must render");
  const summarySpans = [
    ...summaryMatch[1].matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gu),
  ].map((m) => m[1].replace(/<[^>]+>/gu, ""));
  assert.equal(
    summarySpans[0],
    "Đã chấm theo phiên bản 2: 10/14 hồ sơ (N = 10)",
  );
  assert.equal(summarySpans[1], "Có tham khảo AI: 8 hồ sơ");
  const summaryText = summaryMatch[1].replace(/<[^>]+>/gu, "");
  assert.doesNotMatch(
    summaryText,
    /\d\s*%/u,
    "summary line must never contain a percentage",
  );
  assert.ok(html.includes("N = 10"));

  // Level histogram strictly levels 1–5 without repeating /N, separate from Chưa rõ.
  const histogram = formatLevelHistogram(report.criteria[0]);
  assert.deepEqual(
    histogram.map((item) => item.level),
    [...HISTOGRAM_LEVELS],
  );
  assert.deepEqual(
    histogram.map((item) => item.text),
    ["Mức 1: 1", "Mức 2: 2", "Mức 3: 1", "Mức 4: 0", "Mức 5: 0"],
  );
  for (const item of histogram) {
    assert.ok(html.includes(item.text));
  }
  assert.ok(html.includes(">6 hồ sơ</td>"));
  assert.equal(html.includes(">6/10 hồ sơ</td>"), false);

  // Weight displays raw value with Vietnamese comma separator.
  assert.ok(html.includes("Trọng số 60%"));
  assert.ok(html.includes("Trọng số 40,5%"));

  // Mandatory raw counts without repeating /N.
  assert.equal(
    formatMandatoryCounts(report.criteria[0]),
    "Đạt 1, chưa đạt 7, chưa rõ 2",
  );
  assert.equal(formatMandatoryCounts(report.criteria[1]), "Không áp dụng");
  assert.ok(html.includes("Đạt 1, chưa đạt 7, chưa rõ 2"));

  // AI raw counts only (AI count first, never accuracy-like 2/8 or 6/8 ratios).
  assert.equal(
    formatAiCounts(report.criteria[0]),
    "Có AI 8 hồ sơ: xác nhận 2, sửa 6 (trong đó 3 liên quan Chưa rõ)",
  );
  assert.equal(
    formatAiCounts(report.criteria[2]),
    "Chưa có bản chấm tham khảo AI",
  );
  assert.ok(
    html.includes(
      "Có AI 8 hồ sơ: xác nhận 2, sửa 6 (trong đó 3 liên quan Chưa rõ)",
    ),
  );
  assert.equal(html.includes("2/8"), false);
  assert.equal(html.includes("6/8"), false);
  assert.ok(html.includes("Chưa có bản chấm tham khảo AI"));

  // Fixed disclaimer visibly present exactly once (in the table caption).
  assert.equal(
    (html.match(new RegExp(AI_DISCLAIMER_VI, "gu")) ?? []).length,
    1,
    "AI disclaimer must appear once (in the table caption)",
  );

  // Descriptive flags & hints rendered cleanly when sufficient.
  assert.ok(html.includes(FLAG_LABELS.HIGH_UNKNOWN));
  assert.ok(html.includes(FLAG_LABELS.FREQUENT_MANDATORY_FAIL));
  assert.ok(html.includes(FLAG_LABELS.LOW_DISCRIMINATION));
  assert.ok(html.includes("Không có gì cần chú ý"));
  assert.ok(html.includes("Mức Chưa rõ ở 6/10 hồ sơ."));
  assert.ok(html.includes("Tiêu chí bắt buộc chưa đạt ở 7/10 hồ sơ."));
  assert.ok(html.includes("8/10 hồ sơ có mức điểm cùng ở mức 3."));

  // Rubric editor link uses exact desktop hash route convention.
  assert.equal(rubricEditorHref(COMPANY_ID), `#positions/${COMPANY_ID}`);
  assert.equal(rubricEditorHref(null), "#positions");
  assert.ok(html.includes(`href="#positions/${COMPANY_ID}"`));
  assert.ok(html.includes("Mở trang vị trí để sửa bộ tiêu chí"));
  assert.equal(html.includes("Mở trình sửa bộ tiêu chí"), false);

  // Negative checks for forbidden copy & attributes.
  assertNoForbiddenCopy(html, "sufficient sample markup");
});

test("empty, loading, and error states render accessible feedback and recovery actions", () => {
  // Unselected position
  const unselected = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: null,
      versionsState: { kind: "unselected" },
      selectedRubricId: null,
      reportState: { kind: "idle" },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(unselected.includes("Chọn công ty và vị trí ở trên"));

  // Position has no approved rubric versions (empty or draft-only)
  const noVersions = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: { kind: "ready", versions: [], approvedRubricId: null },
      selectedRubricId: null,
      reportState: { kind: "idle" },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(
    noVersions.includes(
      "Vị trí này chưa có bộ tiêu chí đã duyệt để tổng hợp số liệu.",
    ),
  );
  assert.ok(noVersions.includes(`href="#positions/${COMPANY_ID}"`));

  const draftOnly = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: [
          { id: RUBRIC_V3, version: 3, status: "draft", title: "Nháp v3" },
        ],
        approvedRubricId: null,
      },
      selectedRubricId: null,
      reportState: { kind: "ready", report: insufficientReport() },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(
    draftOnly.includes(
      "Vị trí này chưa có bộ tiêu chí đã duyệt để tổng hợp số liệu.",
    ),
  );
  assert.equal(draftOnly.includes('role="combobox"'), false);
  assert.equal(draftOnly.includes("<table"), false);
  assert.equal(draftOnly.includes("Bản nháp"), false);

  // Loading states
  const loadingVersions = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: { kind: "loading" },
      selectedRubricId: null,
      reportState: { kind: "idle" },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(loadingVersions.includes('role="status"'));
  assert.ok(
    loadingVersions.includes("Đang tải danh sách phiên bản bộ tiêu chí"),
  );

  const loadingReport = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "loading" },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(loadingReport.includes('role="status"'));
  assert.ok(
    loadingReport.includes("Đang tổng hợp số liệu sức khỏe bộ tiêu chí"),
  );

  // Error states with retry
  const failedVersions = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: { kind: "failed", message: "Không tải được phiên bản." },
      selectedRubricId: null,
      reportState: { kind: "idle" },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(failedVersions.includes('role="alert"'));
  assert.ok(failedVersions.includes("Không tải được phiên bản."));
  assert.ok(failedVersions.includes("Thử lại"));

  const failedReport = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "failed", message: "Không có quyền đọc báo cáo." },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(failedReport.includes('role="alert"'));
  assert.ok(failedReport.includes("Không có quyền đọc báo cáo."));
  assert.ok(failedReport.includes("Thử lại"));
});

test("loadPositionRubricVersions maps server errors to ReportRequestError", async () => {
  const session = makeSession();
  await withMockFetch(
    async () =>
      jsonResponse(
        { code: "POSITION_NOT_FOUND", message: "Không tìm thấy vị trí." },
        404,
      ),
    async () => {
      await assert.rejects(
        () => loadPositionRubricVersions(session, COMPANY_ID, POSITION_ID),
        (error) =>
          error instanceof ReportRequestError &&
          error.status === 404 &&
          error.code === "POSITION_NOT_FOUND" &&
          error.detail === "Không tìm thấy vị trí.",
      );
    },
  );
});

test("ReportsPage folds RubricHealthPanel closed by default and source obeys all copy/architecture guardrails", () => {
  const session = makeSession();
  const html = renderWithUi(
    React.createElement(ReportsPage, { session, blocked: false }),
  );
  // Existing Reports controls remain intact while Rubric Health starts folded and unmounted.
  assert.ok(html.includes("Bộ lọc báo cáo"));
  assert.ok(html.includes("Tải bảng Excel (.csv)"));
  assert.ok(html.includes("Nâng cao: kiểm tra bộ tiêu chí"));
  assert.ok(html.includes('aria-expanded="false"'));
  assert.equal(html.includes("Bộ tiêu chí có dễ chấm không?"), false);
  assert.equal(
    html.includes("Chỉ bản đánh giá do nhân viên lưu mới được tính điểm"),
    false,
  );

  const source = readFileSync(
    path.join(REPO_ROOT, "apps/desktop/src/reports/rubric-health.tsx"),
    "utf8",
  );
  assertNoForbiddenCopy(source, "apps/desktop/src/reports/rubric-health.tsx");
  assert.equal(source.includes("Bản nháp"), false);
});

// ---------------------------------------------------------------------------
// Super-hard interactive hook harness (executes RubricHealthPanel's real
// useState / useMemo / useEffect / AbortController lifecycle in pure Node).
// Limitation: relies on React internals (`__CLIENT_INTERNALS_...`) and may
// need updating when upgrading React.
// ---------------------------------------------------------------------------

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function depsChanged(prev, next) {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function mountHookComponent(Component, initialProps) {
  const internals =
    React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  assert.ok(internals, "React 19 client internals dispatcher must exist");

  const hooks = [];
  let hookIndex = 0;
  let currentProps = initialProps;
  let element = null;
  let mounted = true;
  let dirty = false;
  let renderCount = 0;
  const renderSnapshots = [];
  const pendingEffects = [];

  const dispatcher = {
    useState(initial) {
      const idx = hookIndex++;
      if (idx >= hooks.length) {
        const value = typeof initial === "function" ? initial() : initial;
        hooks.push({ kind: "state", value });
      }
      const slot = hooks[idx];
      const setState = (update) => {
        if (!mounted) return;
        const next = typeof update === "function" ? update(slot.value) : update;
        if (!Object.is(next, slot.value)) {
          slot.value = next;
          dirty = true;
        }
      };
      return [slot.value, setState];
    },
    useMemo(factory, deps) {
      const idx = hookIndex++;
      if (idx >= hooks.length) {
        hooks.push({ kind: "memo", value: factory(), deps });
      } else if (depsChanged(hooks[idx].deps, deps)) {
        hooks[idx].value = factory();
        hooks[idx].deps = deps;
      }
      return hooks[idx].value;
    },
    useCallback(fn, deps) {
      return dispatcher.useMemo(() => fn, deps);
    },
    useRef(initial) {
      const idx = hookIndex++;
      if (idx >= hooks.length) {
        hooks.push({ kind: "ref", value: { current: initial } });
      }
      return hooks[idx].value;
    },
    useId() {
      const idx = hookIndex++;
      if (idx >= hooks.length) {
        hooks.push({ kind: "id", value: `:test-id-${String(idx)}:` });
      }
      return hooks[idx].value;
    },
    useEffect(effect, deps) {
      const idx = hookIndex++;
      if (idx >= hooks.length) {
        const slot = { kind: "effect", deps, cleanup: null };
        hooks.push(slot);
        pendingEffects.push({ slot, effect });
      } else {
        const slot = hooks[idx];
        if (depsChanged(slot.deps, deps)) {
          slot.deps = deps;
          pendingEffects.push({ slot, effect });
        }
      }
    },
  };

  function renderOnce() {
    if (!mounted) return;
    dirty = false;
    hookIndex = 0;
    const prev = internals.H;
    internals.H = dispatcher;
    try {
      element = Component(currentProps);
      renderCount += 1;
      renderSnapshots.push(element.props);
    } finally {
      internals.H = prev;
    }
    const effects = pendingEffects.splice(0, pendingEffects.length);
    for (const item of effects) {
      if (typeof item.slot.cleanup === "function") {
        item.slot.cleanup();
        item.slot.cleanup = null;
      }
      const cleanup = item.effect();
      item.slot.cleanup = typeof cleanup === "function" ? cleanup : null;
    }
  }

  function settleSync() {
    let guard = 0;
    while (dirty && mounted) {
      guard += 1;
      assert.ok(guard < 50, "infinite render loop detected in component");
      renderOnce();
    }
  }

  renderOnce();
  settleSync();

  return {
    rerender(nextProps) {
      assert.ok(mounted, "cannot rerender after unmount");
      currentProps = nextProps;
      renderOnce();
      settleSync();
    },
    async flush(rounds = 8) {
      for (let i = 0; i < rounds; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        settleSync();
      }
    },
    unmount() {
      if (!mounted) return;
      mounted = false;
      for (const slot of hooks) {
        if (slot.kind === "effect" && typeof slot.cleanup === "function") {
          slot.cleanup();
          slot.cleanup = null;
        }
      }
    },
    props() {
      return element.props;
    },
    html() {
      return renderWithUi(element);
    },
    renderCount() {
      return renderCount;
    },
    snapshots() {
      return renderSnapshots;
    },
  };
}

function positionPayload(positionId, rubricId, title = "Vị trí mẫu") {
  return {
    id: positionId,
    company_id: COMPANY_ID,
    title,
    revision: 1,
    archived_at: null,
    current_jd_id: null,
    readiness: {
      ai_execution: "unavailable",
      authored_requirements: rubricId ? "approved" : "none",
      rating_contract: "ordinal-1-5-unknown-v1",
      recommendation_policy_id: null,
      rubric_binding: rubricId ? "defined_unqualified" : "missing",
      rubric_id: rubricId,
      total_out_of_5: null,
    },
  };
}

function rubricDefItem(id, version, status, title) {
  return {
    id,
    version,
    status,
    definition: { title },
  };
}

test("async race: switching Position A -> B while A's versions fetch is pending never lets A overwrite B", async () => {
  const POS_A = "22222222-2222-4222-8222-222222222201";
  const POS_B = "22222222-2222-4222-8222-222222222202";
  const RUBRIC_A = "33333333-3333-4333-8333-333333333311";
  const RUBRIC_B = "33333333-3333-4333-8333-333333333312";

  const posADeferred = createDeferred();
  const defsADeferred = createDeferred();
  const signalsForA = [];
  const session = makeSession();

  await withMockFetch(
    async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const signal = init?.signal ?? input?.signal;
      if (url.pathname.endsWith(`/positions/${POS_A}`)) {
        signalsForA.push(signal);
        return posADeferred.promise;
      }
      if (url.pathname.endsWith(`/positions/${POS_A}/rubric-definitions`)) {
        signalsForA.push(signal);
        return defsADeferred.promise;
      }
      if (url.pathname.endsWith(`/positions/${POS_B}`)) {
        return jsonResponse(positionPayload(POS_B, RUBRIC_B, "Vị trí B"));
      }
      if (url.pathname.endsWith(`/positions/${POS_B}/rubric-definitions`)) {
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_B, 4, "approved", "Bộ tiêu chí B v4")],
          next_after_version: null,
        });
      }
      if (url.pathname === "/staff/v1/reports/rubric-health") {
        const rubricId = url.searchParams.get("rubric_definition_id");
        return jsonResponse(
          sufficientReport({
            position_id: rubricId === RUBRIC_B ? POS_B : POS_A,
            rubric_definition_id: rubricId,
            rubric_version: rubricId === RUBRIC_B ? 4 : 1,
            rubric_title:
              rubricId === RUBRIC_B ? "Bộ tiêu chí B v4" : "Bộ tiêu chí A v1",
          }),
        );
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      const panel = mountHookComponent(RubricHealthPanel, {
        session,
        companyId: COMPANY_ID,
        positionId: POS_A,
      });
      assert.equal(panel.props().versionsState.kind, "loading");

      // Switch to Position B while Position A is still pending.
      panel.rerender({ session, companyId: COMPANY_ID, positionId: POS_B });
      await panel.flush();

      assert.equal(panel.props().versionsState.kind, "ready");
      assert.equal(panel.props().selectedRubricId, RUBRIC_B);
      assert.equal(panel.props().reportState.kind, "ready");
      assert.equal(panel.props().reportState.report.rubric_version, 4);
      assert.ok(
        signalsForA.length >= 2 && signalsForA.every((s) => s?.aborted),
        "Position A's in-flight requests must be aborted on switch to B",
      );

      // Now resolve Position A's stale responses LATE (simulating transport ignoring abort).
      posADeferred.resolve(
        jsonResponse(positionPayload(POS_A, RUBRIC_A, "Vị trí A")),
      );
      defsADeferred.resolve(
        jsonResponse({
          items: [rubricDefItem(RUBRIC_A, 1, "approved", "Bộ tiêu chí A v1")],
          next_after_version: null,
        }),
      );
      await panel.flush();

      assert.equal(panel.props().selectedRubricId, RUBRIC_B);
      assert.equal(panel.props().reportState.kind, "ready");
      assert.equal(
        panel.props().reportState.report.rubric_definition_id,
        RUBRIC_B,
      );
      assert.ok(panel.html().includes("Đã chấm theo phiên bản 4"));
      panel.unmount();
    },
  );
});

test("async race: switching Position A -> B while A's rubricHealth is pending never lets A overwrite B", async () => {
  const POS_A = "22222222-2222-4222-8222-222222222211";
  const POS_B = "22222222-2222-4222-8222-222222222212";
  const RUBRIC_A = "33333333-3333-4333-8333-333333333321";
  const RUBRIC_B = "33333333-3333-4333-8333-333333333322";

  const healthADeferred = createDeferred();
  let healthASignal = null;
  const session = makeSession();

  await withMockFetch(
    async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const signal = init?.signal ?? input?.signal;
      if (url.pathname.endsWith(`/positions/${POS_A}`)) {
        return jsonResponse(positionPayload(POS_A, RUBRIC_A, "Vị trí A"));
      }
      if (url.pathname.endsWith(`/positions/${POS_A}/rubric-definitions`)) {
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_A, 1, "approved", "Bộ tiêu chí A v1")],
          next_after_version: null,
        });
      }
      if (url.pathname.endsWith(`/positions/${POS_B}`)) {
        return jsonResponse(positionPayload(POS_B, RUBRIC_B, "Vị trí B"));
      }
      if (url.pathname.endsWith(`/positions/${POS_B}/rubric-definitions`)) {
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_B, 7, "approved", "Bộ tiêu chí B v7")],
          next_after_version: null,
        });
      }
      if (url.pathname === "/staff/v1/reports/rubric-health") {
        const rubricId = url.searchParams.get("rubric_definition_id");
        if (rubricId === RUBRIC_A) {
          healthASignal = signal;
          return healthADeferred.promise;
        }
        return jsonResponse(
          sufficientReport({
            position_id: POS_B,
            rubric_definition_id: RUBRIC_B,
            rubric_version: 7,
            assessed_count: 15,
          }),
        );
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      const panel = mountHookComponent(RubricHealthPanel, {
        session,
        companyId: COMPANY_ID,
        positionId: POS_A,
      });
      await panel.flush();
      assert.equal(panel.props().selectedRubricId, RUBRIC_A);
      assert.equal(panel.props().reportState.kind, "loading");

      // Switch to Position B while rubricHealth(RUBRIC_A) is still pending.
      panel.rerender({ session, companyId: COMPANY_ID, positionId: POS_B });
      await panel.flush();

      assert.equal(healthASignal?.aborted, true);
      assert.equal(panel.props().selectedRubricId, RUBRIC_B);
      assert.equal(panel.props().reportState.kind, "ready");
      assert.equal(panel.props().reportState.report.rubric_version, 7);

      // Resolve A's stale health report late.
      healthADeferred.resolve(
        jsonResponse(
          sufficientReport({
            position_id: POS_A,
            rubric_definition_id: RUBRIC_A,
            rubric_version: 1,
            assessed_count: 99,
          }),
        ),
      );
      await panel.flush();

      assert.equal(panel.props().reportState.kind, "ready");
      assert.equal(
        panel.props().reportState.report.rubric_definition_id,
        RUBRIC_B,
      );
      assert.equal(panel.props().reportState.report.assessed_count, 15);
      panel.unmount();
    },
  );
});

test("async race: out-of-order rubric version switching v2 -> v1 -> v2 keeps the latest v2 response", async () => {
  const healthCalls = [];
  const session = makeSession();

  await withMockFetch(
    async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const signal = init?.signal ?? input?.signal;
      if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
        return jsonResponse(positionPayload(POSITION_ID, RUBRIC_V2));
      }
      if (
        url.pathname.endsWith(`/positions/${POSITION_ID}/rubric-definitions`)
      ) {
        return jsonResponse({
          items: [
            rubricDefItem(RUBRIC_V2, 2, "approved", "Bộ tiêu chí v2"),
            rubricDefItem(RUBRIC_V1, 1, "approved", "Bộ tiêu chí v1"),
          ],
          next_after_version: null,
        });
      }
      if (url.pathname === "/staff/v1/reports/rubric-health") {
        const rubricId = url.searchParams.get("rubric_definition_id");
        const deferred = createDeferred();
        healthCalls.push({ rubricId, signal, deferred });
        return deferred.promise;
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      const panel = mountHookComponent(RubricHealthPanel, {
        session,
        companyId: COMPANY_ID,
        positionId: POSITION_ID,
      });
      await panel.flush();

      // Call #0: initial v2
      assert.equal(healthCalls.length, 1);
      assert.equal(healthCalls[0].rubricId, RUBRIC_V2);

      // Switch v2 -> v1 (Call #1)
      panel.props().onSelectRubric(RUBRIC_V1);
      await panel.flush();
      assert.equal(healthCalls.length, 2);
      assert.equal(healthCalls[0].signal?.aborted, true);
      assert.equal(healthCalls[1].rubricId, RUBRIC_V1);

      // Switch v1 -> v2 (Call #2)
      panel.props().onSelectRubric(RUBRIC_V2);
      await panel.flush();
      assert.equal(healthCalls.length, 3);
      assert.equal(healthCalls[1].signal?.aborted, true);
      assert.equal(healthCalls[2].rubricId, RUBRIC_V2);

      // Resolve newest v2 (#2) FIRST, then stale v1 (#1), then oldest v2 (#0).
      healthCalls[2].deferred.resolve(
        jsonResponse(
          sufficientReport({
            rubric_definition_id: RUBRIC_V2,
            rubric_version: 2,
            assessed_count: 18,
          }),
        ),
      );
      await panel.flush();
      assert.equal(panel.props().reportState.kind, "ready");
      assert.equal(panel.props().reportState.report.assessed_count, 18);

      healthCalls[1].deferred.resolve(
        jsonResponse(
          insufficientReport({
            rubric_definition_id: RUBRIC_V1,
            rubric_version: 1,
            assessed_count: 2,
          }),
        ),
      );
      healthCalls[0].deferred.resolve(
        jsonResponse(
          sufficientReport({
            rubric_definition_id: RUBRIC_V2,
            rubric_version: 2,
            assessed_count: 6,
          }),
        ),
      );
      await panel.flush();

      assert.equal(panel.props().selectedRubricId, RUBRIC_V2);
      assert.equal(panel.props().reportState.kind, "ready");
      assert.equal(panel.props().reportState.report.rubric_version, 2);
      assert.equal(panel.props().reportState.report.assessed_count, 18);
      panel.unmount();
    },
  );
});

test("lifecycle: unmounting during in-flight versions or report aborts cleanly with zero AbortError banner or unhandled rejections", async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const session = makeSession();
    const pendingSignals = [];
    const pendingDeferreds = [];

    await withMockFetch(
      async (_input, init) => {
        const signal = init?.signal;
        const d = createDeferred();
        pendingSignals.push(signal);
        pendingDeferreds.push(d);
        signal?.addEventListener("abort", () => {
          d.reject(new DOMException("Aborted", "AbortError"));
        });
        return d.promise;
      },
      async () => {
        const panel = mountHookComponent(RubricHealthPanel, {
          session,
          companyId: COMPANY_ID,
          positionId: POSITION_ID,
        });
        assert.equal(panel.props().versionsState.kind, "loading");
        const beforeHtml = panel.html();
        assert.equal(beforeHtml.includes('role="alert"'), false);

        panel.unmount();
        await new Promise((resolve) => setTimeout(resolve, 10));

        assert.ok(pendingSignals.length >= 2);
        assert.ok(pendingSignals.every((s) => s?.aborted));
        assert.deepEqual(unhandled, []);
      },
    );
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("error recovery: retrying after 500/403/network errors and switching versions clears stale errors cleanly", async () => {
  let versionsFailCount = 1;
  let v2FailCount = 1;
  const session = makeSession();

  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
        if (versionsFailCount > 0) {
          versionsFailCount -= 1;
          return jsonResponse(
            { code: "INTERNAL_ERROR", message: "Máy chủ tạm lỗi (500)." },
            500,
          );
        }
        return jsonResponse(positionPayload(POSITION_ID, RUBRIC_V2));
      }
      if (
        url.pathname.endsWith(`/positions/${POSITION_ID}/rubric-definitions`)
      ) {
        return jsonResponse({
          items: [
            rubricDefItem(RUBRIC_V2, 2, "approved", "Bộ tiêu chí v2"),
            rubricDefItem(RUBRIC_V1, 1, "approved", "Bộ tiêu chí v1"),
          ],
          next_after_version: null,
        });
      }
      if (url.pathname === "/staff/v1/reports/rubric-health") {
        const rubricId = url.searchParams.get("rubric_definition_id");
        if (rubricId === RUBRIC_V2 && v2FailCount > 0) {
          v2FailCount -= 1;
          return jsonResponse(
            { code: "FORBIDDEN", message: "Không có quyền đọc báo cáo (403)." },
            403,
          );
        }
        if (rubricId === RUBRIC_V1) {
          throw new TypeError("Simulated network drop");
        }
        return jsonResponse(
          sufficientReport({
            rubric_definition_id: RUBRIC_V2,
            rubric_version: 2,
          }),
        );
      }
      if (url.pathname === "/auth/v1/session") {
        return jsonResponse(session.identity());
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      const panel = mountHookComponent(RubricHealthPanel, {
        session,
        companyId: COMPANY_ID,
        positionId: POSITION_ID,
      });
      await panel.flush();

      // 1. Versions 500 error shown with retry button.
      assert.equal(panel.props().versionsState.kind, "failed");
      assert.ok(panel.html().includes("Máy chủ tạm lỗi (500)."));
      assert.ok(panel.html().includes('role="alert"'));

      // 2. Retry versions -> loads versions, then v2 report hits 403.
      panel.props().onRetryVersions();
      await panel.flush();
      assert.equal(panel.props().versionsState.kind, "ready");
      assert.equal(panel.props().reportState.kind, "failed");
      assert.ok(panel.html().includes("Không có quyền đọc báo cáo (403)."));

      // 3. Switch to v1 -> clears stale 403 error, hits network error fallback.
      panel.props().onSelectRubric(RUBRIC_V1);
      await panel.flush();
      assert.equal(panel.props().reportState.kind, "failed");
      assert.equal(
        panel.html().includes("Không có quyền đọc báo cáo (403)."),
        false,
      );
      assert.ok(panel.html().includes("Chưa đọc được báo cáo"));

      // 4. Switch back to v2 -> succeeds cleanly with zero stale alert.
      panel.props().onSelectRubric(RUBRIC_V2);
      await panel.flush();
      assert.equal(panel.props().reportState.kind, "ready");
      assert.equal(panel.html().includes('role="alert"'), false);

      // 5. Clearing positionId resets cleanly to unselected / idle.
      panel.rerender({ session, companyId: COMPANY_ID, positionId: null });
      await panel.flush();
      assert.equal(panel.props().versionsState.kind, "unselected");
      assert.equal(panel.props().selectedRubricId, null);
      assert.equal(panel.props().reportState.kind, "idle");
      panel.unmount();
    },
  );
});

test("pagination: 3+ pages finds readiness.rubric_id located on page 3 and loads it by default", async () => {
  const V5 = "33333333-3333-4333-8333-333333333305";
  const V4 = "33333333-3333-4333-8333-333333333304";
  const session = makeSession();
  const seenAfterParams = [];

  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
        return jsonResponse(positionPayload(POSITION_ID, RUBRIC_V2));
      }
      if (
        url.pathname.endsWith(`/positions/${POSITION_ID}/rubric-definitions`)
      ) {
        const after = url.searchParams.get("after_version");
        seenAfterParams.push(after);
        if (after === null) {
          return jsonResponse({
            items: [
              rubricDefItem(V5, 5, "draft", "Nháp v5"),
              rubricDefItem(V4, 4, "draft", "Nháp v4"),
            ],
            next_after_version: 4,
          });
        }
        if (after === "4") {
          return jsonResponse({
            items: [rubricDefItem(RUBRIC_V3, 3, "draft", "Nháp v3")],
            next_after_version: 3,
          });
        }
        if (after === "3") {
          return jsonResponse({
            items: [
              rubricDefItem(RUBRIC_V2, 2, "approved", "Duyệt v2"),
              rubricDefItem(RUBRIC_V1, 1, "approved", "Duyệt v1"),
            ],
            next_after_version: null,
          });
        }
      }
      if (url.pathname === "/staff/v1/reports/rubric-health") {
        const rubricId = url.searchParams.get("rubric_definition_id");
        return jsonResponse(
          sufficientReport({
            rubric_definition_id: rubricId,
            rubric_version: 2,
          }),
        );
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      const panel = mountHookComponent(RubricHealthPanel, {
        session,
        companyId: COMPANY_ID,
        positionId: POSITION_ID,
      });
      await panel.flush();

      assert.deepEqual(seenAfterParams, [null, "4", "3"]);
      assert.equal(panel.props().versionsState.kind, "ready");
      assert.deepEqual(
        panel.props().versionsState.versions.map((v) => v.version),
        [2, 1],
      );
      assert.equal(
        panel.props().selectedRubricId,
        RUBRIC_V2,
        "approved rubric on page 3 must be selected by default",
      );
      assert.equal(panel.props().reportState.kind, "ready");
      panel.unmount();
    },
  );
});

test("pagination: > 400 versions (21 ascending pages) loads approved v401 and forwards bounds.max_page_size", async () => {
  const RUBRIC_V401 = "33333333-3333-4333-8333-333333333401";
  const session = makeSession();
  const seenRequests = [];
  const bounds = {
    criteria_limit: 50,
    source_limit: 20,
    interval_limit: 10,
    text_characters: 2000,
    decimal_characters: 20,
    page_size: 20,
    max_page_size: 20,
  };

  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
        return jsonResponse(positionPayload(POSITION_ID, RUBRIC_V401));
      }
      if (
        url.pathname.endsWith(`/positions/${POSITION_ID}/rubric-definitions`)
      ) {
        const after = url.searchParams.get("after_version");
        const limit = url.searchParams.get("limit");
        seenRequests.push({ after, limit });
        const start = after === null ? 0 : Number(after);
        if (start < 400) {
          const items = Array.from({ length: 20 }, (_, i) => {
            const version = start + i + 1;
            return rubricDefItem(
              `33333333-3333-4333-8333-${String(version).padStart(12, "0")}`,
              version,
              "draft",
              `Nháp v${String(version)}`,
            );
          });
          return jsonResponse({
            items,
            next_after_version: start + 20,
            bounds,
          });
        }
        return jsonResponse({
          items: [
            rubricDefItem(RUBRIC_V401, 401, "approved", "Bộ tiêu chí v401"),
          ],
          next_after_version: null,
          bounds,
        });
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      const { versions, approvedRubricId } = await loadPositionRubricVersions(
        session,
        COMPANY_ID,
        POSITION_ID,
      );
      assert.equal(seenRequests.length, 21);
      assert.equal(seenRequests[0].after, null);
      assert.equal(seenRequests[0].limit, null);
      assert.equal(seenRequests[1].limit, "20");
      assert.equal(seenRequests[20].after, "400");
      assert.equal(seenRequests[20].limit, "20");
      assert.equal(approvedRubricId, RUBRIC_V401);
      assert.equal(versions.length, 1);
      assert.equal(versions[0].id, RUBRIC_V401);
      assert.equal(versions[0].version, 401);
      assert.equal(
        selectDefaultRubricId(versions, approvedRubricId),
        RUBRIC_V401,
      );
    },
  );
});

test("pagination guard [BUG #1]: stalled, cycling, or undefined next_after_version stops immediately without hammering 20 pages", async () => {
  const session = makeSession();

  // Case A: Stalled cursor (next_after_version repeats 2 -> 2)
  let stalledCalls = 0;
  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
        return jsonResponse(positionPayload(POSITION_ID, RUBRIC_V2));
      }
      if (
        url.pathname.endsWith(`/positions/${POSITION_ID}/rubric-definitions`)
      ) {
        stalledCalls += 1;
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_V2, 2, "approved", "Bộ tiêu chí v2")],
          next_after_version: 2,
        });
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      const res = await loadPositionRubricVersions(
        session,
        COMPANY_ID,
        POSITION_ID,
      );
      assert.equal(res.versions.length, 1);
      assert.equal(
        stalledCalls,
        2,
        "stalled cursor (2 -> 2) must stop on page 2 instead of looping VERSION_PAGES times",
      );
    },
  );

  // Case B: Cycling cursor (2 -> 1 -> 2)
  let cycleCalls = 0;
  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
        return jsonResponse(positionPayload(POSITION_ID, RUBRIC_V2));
      }
      if (
        url.pathname.endsWith(`/positions/${POSITION_ID}/rubric-definitions`)
      ) {
        cycleCalls += 1;
        const after = url.searchParams.get("after_version");
        if (after === null) {
          return jsonResponse({
            items: [rubricDefItem(RUBRIC_V2, 2, "approved", "v2")],
            next_after_version: 2,
          });
        }
        if (after === "2") {
          return jsonResponse({
            items: [rubricDefItem(RUBRIC_V1, 1, "approved", "v1")],
            next_after_version: 1,
          });
        }
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_V1, 1, "approved", "v1")],
          next_after_version: 2,
        });
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      await loadPositionRubricVersions(session, COMPANY_ID, POSITION_ID);
      assert.equal(
        cycleCalls,
        3,
        "cycling cursor (null -> 2 -> 1 -> 2) must break as soon as cursor 2 repeats",
      );
    },
  );

  // Case C: Missing/undefined next_after_version
  let undefinedCalls = 0;
  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
        return jsonResponse(positionPayload(POSITION_ID, RUBRIC_V2));
      }
      if (
        url.pathname.endsWith(`/positions/${POSITION_ID}/rubric-definitions`)
      ) {
        undefinedCalls += 1;
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_V2, 2, "approved", "v2")],
        });
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      await loadPositionRubricVersions(session, COMPANY_ID, POSITION_ID);
      assert.equal(
        undefinedCalls,
        1,
        "undefined next_after_version must terminate pagination after page 1",
      );
    },
  );
});

test("pagination abort [BUG #2]: when GET position fails immediately, sibling rubric-definitions pagination aborts instead of continuing in background", async () => {
  const session = makeSession();
  const rubricPageCalls = [];

  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
        return jsonResponse(
          { code: "POSITION_NOT_FOUND", message: "Không tìm thấy vị trí." },
          404,
        );
      }
      if (
        url.pathname.endsWith(`/positions/${POSITION_ID}/rubric-definitions`)
      ) {
        const after = url.searchParams.get("after_version");
        rubricPageCalls.push(after);
        // Simulate async delay so position 404 settles before page 2 would fire.
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (after === null) {
          return jsonResponse({
            items: [rubricDefItem(RUBRIC_V3, 3, "draft", "v3")],
            next_after_version: 3,
          });
        }
        if (after === "3") {
          return jsonResponse({
            items: [rubricDefItem(RUBRIC_V2, 2, "approved", "v2")],
            next_after_version: 2,
          });
        }
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_V1, 1, "approved", "v1")],
          next_after_version: null,
        });
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      await assert.rejects(
        () => loadPositionRubricVersions(session, COMPANY_ID, POSITION_ID),
        (err) => err instanceof ReportRequestError && err.status === 404,
      );
      // Give any leaked background pagination loop time to fire extra pages.
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.deepEqual(
        rubricPageCalls,
        [null],
        "sibling pagination loop must NOT continue fetching pages 2+ after position GET rejected",
      );
    },
  );
});

test("defensive spec guard [BUG #3]: n < 5 suppresses flags even if min_sample_size is malformed (< 5), and blank ai_disclaimer_vi never hides fixed disclaimer", () => {
  const malformedReport = sufficientReport({
    applications_count: 4,
    assessed_count: 4,
    ai_assisted_count: 4,
    min_sample_size: 3,
    sample_status: "sufficient",
    ai_disclaimer_vi: "   ",
    criteria: [
      {
        ...sufficientReport().criteria[0],
        assessed_count: 4,
        level_histogram: { 1: 0, 2: 1, 3: 0, 4: 0, 5: 0 },
        unknown_count: 3,
        mandatory_pass_count: 0,
        mandatory_fail_count: 4,
        mandatory_unknown_count: 0,
        ai_compared_count: 4,
        ai_confirmed_count: 1,
        ai_overridden_count: 3,
        ai_overridden_unknown_count: 2,
        flags: ["HIGH_UNKNOWN", "FREQUENT_MANDATORY_FAIL"],
        hints_vi: ["Cảnh báo không được hiện khi N = 4 < 5"],
      },
    ],
  });

  const html = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report: malformedReport },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  assert.ok(
    html.includes(INSUFFICIENT_SAMPLE_LABEL),
    "n = 4 < 5 MUST display 'Chưa đủ dữ liệu' even if malformed min_sample_size < 5",
  );
  for (const label of Object.values(FLAG_LABELS)) {
    assert.equal(
      html.includes(label),
      false,
      `n = 4 < 5 MUST suppress flag badge '${label}' even on malformed payload`,
    );
  }
  assert.equal(
    html.includes("Cảnh báo không được hiện khi N = 4"),
    false,
    "n = 4 < 5 MUST suppress hints even on malformed payload",
  );
  assert.ok(
    html.includes(AI_DISCLAIMER_VI),
    "fixed disclaimer 'AI chưa được kiểm định độc lập' MUST remain visible even if ai_disclaimer_vi is blank",
  );
});

test("boundary matrix: n = 0, 1, 4, 5, 500 enforce insufficient vs sufficient rules and N on every count", () => {
  for (const n of [0, 1, 4, 5, 500]) {
    const isSufficient = n >= 5;
    const report = sufficientReport({
      applications_count: n + 3,
      assessed_count: n,
      ai_assisted_count: n,
      sample_status: isSufficient ? "sufficient" : "insufficient",
      criteria: [
        {
          criterion_key: "python",
          criterion_title: "Kinh nghiệm Python",
          weight: "100",
          mandatory_kind: "minimum_level",
          assessed_count: n,
          level_histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
          unknown_count: n,
          mandatory_pass_count: 0,
          mandatory_fail_count: n,
          mandatory_unknown_count: 0,
          ai_compared_count: n,
          ai_confirmed_count: 0,
          ai_overridden_count: n,
          ai_overridden_unknown_count: n,
          flags: isSufficient
            ? ["HIGH_UNKNOWN", "FREQUENT_MANDATORY_FAIL"]
            : [],
          hints_vi: isSufficient ? [`Mức Chưa rõ ở ${n}/${n} hồ sơ.`] : [],
        },
      ],
    });
    const html = renderWithUi(
      React.createElement(RubricHealthContent, {
        companyId: COMPANY_ID,
        versionsState: {
          kind: "ready",
          versions: sampleVersions(),
          approvedRubricId: RUBRIC_V2,
        },
        selectedRubricId: RUBRIC_V2,
        reportState: { kind: "ready", report },
        onSelectRubric() {},
        onRetryVersions() {},
        onRetryReport() {},
      }),
    );

    assert.ok(html.includes(`N = ${n}`), `N = ${n} must appear`);
    assert.ok(
      html.includes(AI_DISCLAIMER_VI),
      `disclaimer must appear for n=${n}`,
    );
    assert.ok(
      html.includes(`${n} hồ sơ`),
      `unknown count must appear for n=${n}`,
    );
    for (const lvl of HISTOGRAM_LEVELS) {
      assert.ok(html.includes(`Mức ${lvl}: 0`));
    }
    assert.equal(html.includes("NaN"), false);
    assert.equal(html.includes("Infinity"), false);
    assertNoForbiddenCopy(html, `boundary n=${n}`);

    if (!isSufficient) {
      assert.ok(html.includes(INSUFFICIENT_SAMPLE_LABEL));
      assert.equal(html.includes('role="alert"'), false);
      assert.equal(html.includes(FLAG_LABELS.HIGH_UNKNOWN), false);
    } else {
      assert.equal(html.includes(INSUFFICIENT_SAMPLE_LABEL), false);
      assert.ok(html.includes(FLAG_LABELS.HIGH_UNKNOWN));
      assert.ok(html.includes(FLAG_LABELS.FREQUENT_MANDATORY_FAIL));
    }
  }
});

test("stress & edge cases: empty criteria, 20 criteria with XSS chars, all-Unknown, zero-AI, 100% AI-confirmed, 100% AI-overridden Unknown", () => {
  // 1. Empty criteria (N = 10)
  const emptyCriteriaHtml = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: {
        kind: "ready",
        report: sufficientReport({ criteria: [] }),
      },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(
    emptyCriteriaHtml.includes("Bộ tiêu chí này chưa có tiêu chí nào (N = 10)"),
  );
  assert.equal(emptyCriteriaHtml.includes("<table"), false);

  // 2. 20 criteria stress with long Vietnamese titles & XSS special characters, N = 500
  const N = 500;
  const criteria20 = Array.from({ length: 20 }, (_, idx) => {
    const mode = idx % 4;
    if (mode === 0) {
      // All-Unknown + zero AI
      return {
        criterion_key: `crit_${idx}`,
        criterion_title: `Tiêu chí ${idx + 1}: <script>alert("xss")</script> & 'Kinh nghiệm' thiết kế hệ thống phân tán chịu tải cao`,
        weight: "5",
        mandatory_kind: "evidence_present",
        assessed_count: N,
        level_histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        unknown_count: N,
        mandatory_pass_count: 0,
        mandatory_fail_count: 0,
        mandatory_unknown_count: N,
        ai_compared_count: 0,
        ai_confirmed_count: 0,
        ai_overridden_count: 0,
        ai_overridden_unknown_count: 0,
        flags: ["HIGH_UNKNOWN"],
        hints_vi: [
          `Ghi nhận có ký tự đặc biệt <img onerror=alert(1)> & "dấu ngoặc" (${N}/${N} hồ sơ).`,
        ],
      };
    }
    if (mode === 1) {
      // 100% AI-confirmed
      return {
        criterion_key: `crit_${idx}`,
        criterion_title: `Tiêu chí ${idx + 1}: 100% AI xác nhận`,
        weight: "5.25",
        mandatory_kind: null,
        assessed_count: N,
        level_histogram: { 1: 100, 2: 100, 3: 100, 4: 100, 5: 100 },
        unknown_count: 0,
        mandatory_pass_count: 0,
        mandatory_fail_count: 0,
        mandatory_unknown_count: 0,
        ai_compared_count: N,
        ai_confirmed_count: N,
        ai_overridden_count: 0,
        ai_overridden_unknown_count: 0,
        flags: [],
        hints_vi: [],
      };
    }
    if (mode === 2) {
      // 100% AI-overridden involving Unknown
      return {
        criterion_key: `crit_${idx}`,
        criterion_title: `Tiêu chí ${idx + 1}: 100% sửa liên quan Chưa rõ`,
        weight: "5",
        mandatory_kind: "minimum_level",
        assessed_count: N,
        level_histogram: { 1: 0, 2: 0, 3: 500, 4: 0, 5: 0 },
        unknown_count: 0,
        mandatory_pass_count: N,
        mandatory_fail_count: 0,
        mandatory_unknown_count: 0,
        ai_compared_count: N,
        ai_confirmed_count: 0,
        ai_overridden_count: N,
        ai_overridden_unknown_count: N,
        flags: ["LOW_DISCRIMINATION"],
        hints_vi: ["500/500 hồ sơ có mức điểm cùng ở mức 3."],
      };
    }
    return {
      criterion_key: `crit_${idx}`,
      criterion_title: `Tiêu chí ${idx + 1}: Phân bố chuẩn`,
      weight: "4.75",
      mandatory_kind: null,
      assessed_count: N,
      level_histogram: { 1: 50, 2: 100, 3: 150, 4: 120, 5: 80 },
      unknown_count: 0,
      mandatory_pass_count: 0,
      mandatory_fail_count: 0,
      mandatory_unknown_count: 0,
      ai_compared_count: 250,
      ai_confirmed_count: 200,
      ai_overridden_count: 50,
      ai_overridden_unknown_count: 10,
      flags: [],
      hints_vi: [],
    };
  });

  const stressHtml = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: {
        kind: "ready",
        report: sufficientReport({
          applications_count: 600,
          assessed_count: N,
          ai_assisted_count: 500,
          criteria: criteria20,
        }),
      },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  // XSS must be HTML-escaped (never raw <script> or <img onerror=...>).
  assert.equal(stressHtml.includes("<script>"), false);
  assert.equal(stressHtml.includes("<img onerror"), false);
  assert.ok(
    stressHtml.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"),
  );

  // Exactly 20 body rows, each with 1 <th scope="row"> + 5 <td> cells; N = 500 is stated once in summary and once in caption, not in cells.
  assert.equal((stressHtml.match(/N = 500/gu) ?? []).length, 2);
  const bodyMatch = /<tbody[^>]*>([\s\S]*?)<\/tbody>/u.exec(stressHtml);
  assert.ok(bodyMatch, "table tbody must exist");
  assert.equal(bodyMatch[1].includes("N = 500"), false);
  const rows = [...bodyMatch[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gu)];
  assert.equal(rows.length, 20, "all 20 criteria rows must render");
  for (const rowMatch of rows) {
    const rowHeads = [
      ...rowMatch[1].matchAll(/<th\b[^>]*scope="row"[^>]*>([\s\S]*?)<\/th>/gu),
    ].map((m) => m[1]);
    assert.equal(
      rowHeads.length,
      1,
      "each criterion row must have 1 <th scope='row'> header cell",
    );
    const cells = [
      ...rowMatch[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gu),
    ].map((m) => m[1]);
    assert.equal(cells.length, 5, "each criterion row must have 5 <td> cells");
    // Col 0 (Điểm cần chú ý): flags/hints or "Không có gì cần chú ý"
    assert.ok(cells[0].length > 0);
    // Col 1 (histogram 1-5): 5 items, without repeating /500
    assert.equal((cells[1].match(/Mức [1-5]: \d+/gu) ?? []).length, 5);
    assert.equal(cells[1].includes("/500"), false);
    // Col 2 (Chưa rõ): raw count without /500
    assert.match(cells[2], /\d+ hồ sơ/u);
    assert.equal(cells[2].includes("/500"), false);
    // Col 3 (Mandatory): either "Không áp dụng" or 3 raw counts
    assert.ok(
      cells[3].includes("Không áp dụng") ||
        /Đạt \d+, chưa đạt \d+, chưa rõ \d+/u.test(cells[3]),
    );
    assert.equal(cells[3].includes("/500"), false);
    // Col 4 (AI raw counts): zero % signs, raw counts without /500
    assert.equal(
      cells[4].includes("%"),
      false,
      "AI cell must never show a percentage",
    );
    assert.ok(
      cells[4].includes("Chưa có bản chấm tham khảo AI") ||
        /Có AI \d+ hồ sơ: xác nhận \d+, sửa \d+ \(trong đó \d+ liên quan Chưa rõ\)/u.test(
          cells[4],
        ),
    );
  }

  // Verify exact AI edge strings present.
  assert.ok(stressHtml.includes("Chưa có bản chấm tham khảo AI"));
  assert.ok(
    stressHtml.includes(
      "Có AI 500 hồ sơ: xác nhận 500, sửa 0 (trong đó 0 liên quan Chưa rõ)",
    ),
  );
  assert.ok(
    stressHtml.includes(
      "Có AI 500 hồ sơ: xác nhận 0, sửa 500 (trong đó 500 liên quan Chưa rõ)",
    ),
  );
  assertNoForbiddenCopy(stressHtml, "20-criterion stress markup");
});

test("accessibility, HTML nesting, and rubric editor route contract", async () => {
  const html = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: "company/with spaces",
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report: sufficientReport() },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  // Heading landmark matches section aria-labelledby and root carries data-cv-screen.
  const sectionLabelledBy = /<section[^>]*aria-labelledby="([^"]+)"/u.exec(
    html,
  );
  assert.ok(sectionLabelledBy);
  assert.ok(html.includes("data-cv-screen="));
  const headingIdEscaped = sectionLabelledBy[1].replace(
    /[.*+?^${}()|[\]\\]/gu,
    "\\$&",
  );
  assert.match(
    html,
    new RegExp(
      `<h2\\b[^>]*id="${headingIdEscaped}"[^>]*>Bộ tiêu chí có dễ chấm không\\? \\(Sức khỏe bộ tiêu chí\\)</h2>`,
      "u",
    ),
  );
  assert.ok(
    html.includes(
      "Xem tiêu chí nào hay bị để Chưa rõ hoặc ai cũng được cùng một mức.",
    ),
  );

  // Label htmlFor matches SelectTrigger combobox id.
  const labelFor =
    /<label\b[^>]*for="([^"]+)"[^>]*>Phiên bản bộ tiêu chí<\/label>/u.exec(
      html,
    );
  assert.ok(labelFor);
  assert.ok(
    new RegExp(
      `<button[^>]*role="combobox"[^>]*id="${labelFor[1].replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}"|<button[^>]*id="${labelFor[1].replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}"[^>]*role="combobox"`,
      "u",
    ).test(html),
    "SelectTrigger combobox must share exact id with label htmlFor",
  );

  // Table headers declare scope="col" (6 cols, Điểm cần chú ý second) and scope="row" (3 criteria) with caption present.
  const thMatches = [
    ...html.matchAll(/<th\b[^>]*scope="col"[^>]*>([\s\S]*?)<\/th>/gu),
  ];
  assert.equal(thMatches.length, 6);
  assert.deepEqual(
    thMatches.map((m) => m[1].replace(/<[^>]+>/gu, "").trim()),
    [
      "Tiêu chí",
      "Điểm cần chú ý",
      "Số hồ sơ theo mức",
      "Chưa rõ",
      "Yêu cầu bắt buộc",
      "So với đề xuất AI (số đếm)",
    ],
  );
  const rowHeaderScopes = [...html.matchAll(/<th\b[^>]*scope="row"[^>]*>/gu)];
  assert.equal(rowHeaderScopes.length, 3);
  assert.ok(
    rowHeaderScopes.every((m) => m[0].includes("rubric-health-row-head")),
  );
  assert.ok(html.includes("<caption"));

  // No invalid nested interactive elements (<button> containing <a> or <a> containing <button>).
  assert.equal(
    /<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?<a\b/u.test(html),
    false,
  );
  assert.equal(/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<button\b/u.test(html), false);

  // Rubric editor link encodes companyId cleanly and matches main.tsx parseRoute('#positions/<companyId>').
  assert.equal(
    rubricEditorHref("company/with spaces"),
    "#positions/company%2Fwith%20spaces",
  );
  assert.ok(html.includes('href="#positions/company%2Fwith%20spaces"'));

  // Verify main.tsx parseRoute resolves #positions/<companyId> and #positions,
  // and PositionsSection renders the company position workspace or all positions.
  function extractDeclaration(file, predicate) {
    const source = ts.createSourceFile(
      file,
      readFileSync(path.join(REPO_ROOT, file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    return source.statements
      .filter((node) => predicate(node, source))
      .map((node) => node.getText(source))
      .join("\n")
      .replace(/^export /gmu, "");
  }
  const labelsSource = extractDeclaration(
    "packages/ui/src/reference/StaffFrame.tsx",
    (node, source) =>
      ts.isVariableStatement(node) &&
      node.declarationList.declarations.some(
        (value) => value.name.getText(source) === "staffLabels",
      ),
  );
  const compareSource = extractDeclaration(
    "apps/desktop/src/compare/model.ts",
    (node, source) =>
      (ts.isFunctionDeclaration(node) &&
        ["decode", "parseCompareTarget"].includes(node.name?.text ?? "")) ||
      (ts.isVariableStatement(node) &&
        node.declarationList.declarations.some(
          (value) => value.name.getText(source) === "MAX_COMPARED",
        )),
  );
  const parseRouteSource = extractDeclaration(
    "apps/desktop/src/main.tsx",
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === "parseRoute",
  );
  assert.ok(
    labelsSource && compareSource && parseRouteSource,
    "main.tsx parseRoute must remain discoverable",
  );
  const routeContext = vm.createContext({});
  vm.runInContext(
    ts.transpileModule(
      `${labelsSource}\n${compareSource}\n${parseRouteSource}\nglobalThis.parseRoute = parseRoute;`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    routeContext,
  );

  const encodedRoute = routeContext.parseRoute(
    rubricEditorHref("company/with spaces"),
  );
  assert.equal(encodedRoute.page, "positions");
  assert.equal(encodedRoute.companyId, "company/with spaces");

  const companyRoute = routeContext.parseRoute(rubricEditorHref(COMPANY_ID));
  assert.equal(companyRoute.page, "positions");
  assert.equal(companyRoute.companyId, COMPANY_ID);

  const allRoute = routeContext.parseRoute("#positions");
  assert.equal(allRoute.page, "positions");
  assert.equal(allRoute.companyId, null);

  const previousConfig = globalThis.__CLIENT_CONFIGURATION__;
  const testConfig = {
    profile: "test",
    realm_key: "synthetic-rubric-health-route",
    execution_mode: "standalone",
    api_origin: "http://127.0.0.1:1",
    request_timeout_ms: 1000,
    company_ui: { session_recheck_ms: 45_000 },
    document_upload: { progress_interval_ms: 1000 },
    screening: { board_poll_ms: 5000, ai_queue_order: "arrival" },
  };
  globalThis.__CLIENT_CONFIGURATION__ = testConfig;

  let companyView = null;
  let allView = null;
  let harnessSession = null;
  try {
    const { MemorySessionState: HarnessSessionState } = loadTsxModule(
      "packages/api-client/src/session.ts",
    );
    const { PositionsSection } = loadTsxModule(
      "apps/desktop/src/shell-workspace-routes.tsx",
    );
    const identity = {
      instance_id: "00000000-0000-4000-8000-000000000001",
      tenant_id: "00000000-0000-4000-8000-000000000002",
      user_id: "00000000-0000-4000-8000-000000000003",
      session_id: "00000000-0000-4000-8000-000000000004",
      login_name: "synthetic-recruiter",
      role: "recruiter",
      expires_at: "2099-01-01T00:00:00Z",
    };
    const permissions = ["company.read", "position.read"];
    const sampleCompany = {
      id: COMPANY_ID,
      name: "Công ty Mẫu Phương Đông",
      office_location: "TP. Hồ Chí Minh",
      contact_email: "hr@phuongdong.example",
      contact_phone: "0281234567",
      recruiter_owner_id: null,
      revision: 1,
      archived_at: null,
    };
    const companyPosition = {
      id: POSITION_ID,
      company_id: COMPANY_ID,
      title: "Kỹ sư Backend",
      revision: 2,
      archived_at: null,
      current_jd_id: "jd-1",
      readiness: {
        authored_requirements: "approved",
        rubric_id: RUBRIC_V2,
        recommendation_policy_id: "pol-1",
        rating_contract: "ordinal-1-5-unknown-v1",
        rubric_binding: "defined_unqualified",
        ai_execution: "unavailable",
        total_out_of_5: null,
      },
    };
    const companyConstraints = {
      name_characters: 200,
      location_characters: 200,
      email_characters: 160,
      phone_characters: 40,
      search_characters: 120,
      max_page_size: 50,
    };
    const positionConstraints = {
      title_characters: 200,
      search_characters: 120,
      content_characters: 20_000,
      source_characters: 500,
      rubric_title_characters: 200,
      criterion_title_characters: 200,
      level_description_characters: 1000,
      max_criteria: 30,
      reason_characters: 500,
    };
    harnessSession = new HarnessSessionState({
      instanceId: identity.instance_id,
      realmKey: testConfig.realm_key,
      mode: "standalone",
      origin: testConfig.api_origin,
      timeoutMs: 1000,
    });
    harnessSession.accept(harnessSession.ticket(), {
      token: "synthetic-token",
      identity,
    });
    harnessSession.client = () => ({
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: { identity, permissions },
          };
        }
        if (apiPath === "/staff/v1/company-owners") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        if (apiPath === "/staff/v1/companies") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [sampleCompany],
              next_after: null,
              limit: 50,
              constraints: companyConstraints,
            },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}" &&
          options?.params?.path?.company_id === COMPANY_ID
        ) {
          return {
            response: { ok: true, status: 200 },
            data: sampleCompany,
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions" &&
          options?.params?.path?.company_id === COMPANY_ID
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [companyPosition],
              next_after: null,
              limit: 25,
              constraints: positionConstraints,
            },
          };
        }
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [{ ...companyPosition, company_name: sampleCompany.name }],
              next_after: null,
              limit: 25,
              constraints: { search_characters: 120 },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const accessStateSnapshot = Object.freeze({
      state: "active",
      message: "",
      pending: false,
      identity,
    });
    const desktopAccess = {
      configuration: testConfig,
      session: harnessSession,
      policiesPending: false,
      snapshot: () => accessStateSnapshot,
      subscribe: () => () => {},
      initialize: async () => {},
      logout: async () => {},
      recheck: async () => true,
      ensureDefaultPolicies: async () => true,
    };
    const activeShellAccess = {
      authority: null,
      state: "ready",
      value: { identity, permissions, staff_access_version: 1 },
      errorMessage: "",
    };

    companyView = mount(PositionsSection, {
      access: desktopAccess,
      activeShellAccess,
      blocked: false,
      companyId: companyRoute.companyId,
      positionRequest: null,
      onPositionRequestTaken: () => {},
      onSelectCompany: () => {},
      onOpenPosition: () => {},
      onAccessRecheck: async () => true,
    });
    await companyView.waitFor(
      () =>
        companyView.find(
          (n) =>
            n.props.role === "region" &&
            n.props["aria-label"] === "Vị trí và tiêu chí đánh giá",
        ) !== null &&
        companyView.text().includes("Công ty Mẫu Phương Đông") &&
        companyView.text().includes("Kỹ sư Backend"),
    );
    assert.equal(
      companyView.find(
        (n) => n.props["aria-label"] === "Tất cả vị trí tuyển dụng",
      ),
      null,
    );
    companyView.unmount();
    companyView = null;

    allView = mount(PositionsSection, {
      access: desktopAccess,
      activeShellAccess,
      blocked: false,
      companyId: allRoute.companyId,
      positionRequest: null,
      onPositionRequestTaken: () => {},
      onSelectCompany: () => {},
      onOpenPosition: () => {},
      onAccessRecheck: async () => true,
    });
    await allView.waitFor(
      () =>
        allView.find(
          (n) => n.props["aria-label"] === "Tất cả vị trí tuyển dụng",
        ) !== null && allView.text().includes("Kỹ sư Backend"),
    );
    assert.equal(
      allView.find(
        (n) =>
          n.props.role === "region" &&
          n.props["aria-label"] === "Vị trí và tiêu chí đánh giá",
      ),
      null,
    );
  } finally {
    companyView?.unmount();
    allView?.unmount();
    harnessSession?.clear();
    if (previousConfig === undefined) {
      delete globalThis.__CLIENT_CONFIGURATION__;
    } else {
      globalThis.__CLIENT_CONFIGURATION__ = previousConfig;
    }
  }
});

test("interactive position edge cases: draft-only, V1 readiness over approved V2, missing readiness.rubric_id, and 0-rubric positions", async () => {
  const POS_DRAFT = "22222222-2222-4222-8222-222222222231";
  const POS_V1_ACTIVE = "22222222-2222-4222-8222-222222222234";
  const POS_MISSING = "22222222-2222-4222-8222-222222222232";
  const POS_EMPTY = "22222222-2222-4222-8222-222222222233";
  const MISSING_ID = "33333333-3333-4333-8333-333333333399";
  const healthRequested = [];
  const session = makeSession();

  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POS_DRAFT}`)) {
        return jsonResponse(
          positionPayload(POS_DRAFT, null, "Chỉ có bản nháp"),
        );
      }
      if (url.pathname.endsWith(`/positions/${POS_DRAFT}/rubric-definitions`)) {
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_V3, 3, "draft", "Nháp duy nhất")],
          next_after_version: null,
        });
      }
      if (url.pathname.endsWith(`/positions/${POS_V1_ACTIVE}`)) {
        return jsonResponse(
          positionPayload(POS_V1_ACTIVE, RUBRIC_V1, "Đang dùng V1"),
        );
      }
      if (
        url.pathname.endsWith(`/positions/${POS_V1_ACTIVE}/rubric-definitions`)
      ) {
        return jsonResponse({
          items: [
            rubricDefItem(RUBRIC_V2, 2, "approved", "Duyệt v2"),
            rubricDefItem(RUBRIC_V1, 1, "approved", "Duyệt v1"),
          ],
          next_after_version: null,
        });
      }
      if (url.pathname.endsWith(`/positions/${POS_MISSING}`)) {
        return jsonResponse(
          positionPayload(POS_MISSING, MISSING_ID, "Thiếu ID đã duyệt"),
        );
      }
      if (
        url.pathname.endsWith(`/positions/${POS_MISSING}/rubric-definitions`)
      ) {
        return jsonResponse({
          items: [
            rubricDefItem(RUBRIC_V3, 3, "draft", "Nháp v3"),
            rubricDefItem(RUBRIC_V1, 1, "approved", "Duyệt v1"),
          ],
          next_after_version: null,
        });
      }
      if (url.pathname.endsWith(`/positions/${POS_EMPTY}`)) {
        return jsonResponse(
          positionPayload(POS_EMPTY, null, "Chưa có bộ tiêu chí"),
        );
      }
      if (url.pathname.endsWith(`/positions/${POS_EMPTY}/rubric-definitions`)) {
        return jsonResponse({ items: [], next_after_version: null });
      }
      if (url.pathname === "/staff/v1/reports/rubric-health") {
        const rubricId = url.searchParams.get("rubric_definition_id");
        healthRequested.push(rubricId);
        return jsonResponse(
          insufficientReport({
            rubric_definition_id: rubricId,
            rubric_version: rubricId === RUBRIC_V2 ? 2 : 1,
          }),
        );
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      // 1. Draft-only position -> 0 approved versions, selectedRubricId=null, ZERO health fetches
      const panel = mountHookComponent(RubricHealthPanel, {
        session,
        companyId: COMPANY_ID,
        positionId: POS_DRAFT,
      });
      await panel.flush();
      assert.equal(panel.props().versionsState.kind, "ready");
      assert.equal(panel.props().versionsState.versions.length, 0);
      assert.equal(panel.props().selectedRubricId, null);
      assert.equal(panel.props().reportState.kind, "idle");
      assert.equal(healthRequested.length, 0);
      assert.ok(
        panel
          .html()
          .includes(
            "Vị trí này chưa có bộ tiêu chí đã duyệt để tổng hợp số liệu.",
          ),
      );

      // 2. Both V1 & V2 approved with readiness.rubric_id = V1 -> selects V1
      panel.rerender({
        session,
        companyId: COMPANY_ID,
        positionId: POS_V1_ACTIVE,
      });
      await panel.flush();
      assert.equal(panel.props().selectedRubricId, RUBRIC_V1);
      assert.equal(panel.props().reportState.kind, "ready");
      assert.equal(healthRequested.at(-1), RUBRIC_V1);

      // 3. Position whose readiness.rubric_id is missing from list -> falls back to latest approved (v1)
      panel.rerender({
        session,
        companyId: COMPANY_ID,
        positionId: POS_MISSING,
      });
      await panel.flush();
      assert.equal(panel.props().selectedRubricId, RUBRIC_V1);
      assert.equal(panel.props().reportState.kind, "ready");

      // 4. Position with 0 rubrics -> selectedRubricId=null, reportState=idle, ZERO extra health fetches
      const callsBeforeEmpty = healthRequested.length;
      panel.rerender({ session, companyId: COMPANY_ID, positionId: POS_EMPTY });
      await panel.flush();
      assert.equal(panel.props().versionsState.kind, "ready");
      assert.equal(panel.props().versionsState.versions.length, 0);
      assert.equal(panel.props().selectedRubricId, null);
      assert.equal(panel.props().reportState.kind, "idle");
      assert.equal(healthRequested.length, callsBeforeEmpty);
      assert.ok(
        panel
          .html()
          .includes(
            "Vị trí này chưa có bộ tiêu chí đã duyệt để tổng hợp số liệu.",
          ),
      );
      panel.unmount();
    },
  );
});

test("rubric with duplicate criterion_key renders cleanly with zero React duplicate-key warnings", () => {
  const dupReport = insufficientReport({
    rubric_status: "approved",
    applications_count: 0,
    assessed_count: 0,
    ai_assisted_count: 0,
    criteria: [
      {
        ...insufficientReport().criteria[0],
        criterion_key: "dup_key",
        criterion_title: "Tiêu chí trùng khóa bản 1",
        assessed_count: 0,
        level_histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        unknown_count: 0,
        mandatory_pass_count: 0,
        mandatory_fail_count: 0,
        mandatory_unknown_count: 0,
        ai_compared_count: 0,
        ai_confirmed_count: 0,
        ai_overridden_count: 0,
        ai_overridden_unknown_count: 0,
      },
      {
        ...insufficientReport().criteria[0],
        criterion_key: "dup_key",
        criterion_title: "Tiêu chí trùng khóa bản 2",
        assessed_count: 0,
        level_histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        unknown_count: 0,
        mandatory_pass_count: 0,
        mandatory_fail_count: 0,
        mandatory_unknown_count: 0,
        ai_compared_count: 0,
        ai_confirmed_count: 0,
        ai_overridden_count: 0,
        ai_overridden_unknown_count: 0,
      },
    ],
  });

  const errors = [];
  const origError = console.error;
  console.error = (...args) => {
    errors.push(args.map(String).join(" "));
  };
  let html = "";
  try {
    html = renderWithUi(
      React.createElement(RubricHealthContent, {
        companyId: COMPANY_ID,
        versionsState: {
          kind: "ready",
          versions: sampleVersions(),
          approvedRubricId: RUBRIC_V2,
        },
        selectedRubricId: RUBRIC_V2,
        reportState: { kind: "ready", report: dupReport },
        onSelectRubric() {},
        onRetryVersions() {},
        onRetryReport() {},
      }),
    );
  } finally {
    console.error = origError;
  }

  assert.deepEqual(
    errors,
    [],
    "duplicate criterion_key must not emit React duplicate-key warnings",
  );
  assert.ok(html.includes("Tiêu chí trùng khóa bản 1"));
  assert.ok(html.includes("Tiêu chí trùng khóa bản 2"));
  assert.ok(html.includes(INSUFFICIENT_SAMPLE_LABEL));
  assert.ok(html.includes(AI_DISCLAIMER_VI));
});

test("mid-pagination abort rejects instead of resolving partial rubric versions", async () => {
  const session = makeSession();
  const controller = new AbortController();
  let defCalls = 0;

  await withMockFetch(
    async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
        return jsonResponse(positionPayload(POSITION_ID, RUBRIC_V2));
      }
      if (url.pathname.endsWith("/rubric-definitions")) {
        defCalls += 1;
        if (defCalls === 1) {
          controller.abort();
          return jsonResponse({
            items: [rubricDefItem(RUBRIC_V2, 2, "approved", "Trang 1")],
            next_after_version: 1,
          });
        }
        assert.ok(init?.signal?.aborted);
        throw new DOMException("Aborted", "AbortError");
      }
      throw new Error(`Unexpected URL: ${url.pathname}`);
    },
    async () => {
      await assert.rejects(
        () =>
          loadPositionRubricVersions(
            session,
            COMPANY_ID,
            POSITION_ID,
            controller.signal,
          ),
        (err) => err?.name === "AbortError",
      );
      assert.equal(
        defCalls,
        1,
        "must throw before fetching page 2 once signal is aborted",
      );
    },
  );
});

test("min_sample_size > 5 is enforced consistently inside ObservationCell", () => {
  const report = sufficientReport({
    min_sample_size: 10,
    applications_count: 12,
    assessed_count: 10,
    sample_status: "sufficient",
    criteria: [
      {
        ...sufficientReport().criteria[0],
        assessed_count: 7,
        level_histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 2 },
        unknown_count: 5,
        flags: ["HIGH_UNKNOWN"],
        hints_vi: ["Không được hiển thị khi N < min_sample_size (10)."],
      },
    ],
  });

  const html = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  assert.ok(html.includes(INSUFFICIENT_SAMPLE_LABEL));
  assert.equal(html.includes("(N = 7)"), false);
  assert.ok(!html.includes(FLAG_LABELS.HIGH_UNKNOWN));
  assert.ok(!html.includes("Không được hiển thị"));
});

test("non-positive pagination cursors (0 and -1) stop pagination cleanly without 422", async () => {
  const session = makeSession();
  for (const badCursor of [0, -1]) {
    let calls = 0;
    await withMockFetch(
      async (input) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        if (url.pathname.endsWith(`/positions/${POSITION_ID}`)) {
          return jsonResponse(positionPayload(POSITION_ID, RUBRIC_V1));
        }
        if (url.pathname.endsWith("/rubric-definitions")) {
          calls += 1;
          assert.equal(url.searchParams.get("after_version"), null);
          return jsonResponse({
            items: [rubricDefItem(RUBRIC_V1, 1, "approved", "Bản 1")],
            next_after_version: badCursor,
          });
        }
        throw new Error(`Unexpected URL: ${url.pathname}`);
      },
      async () => {
        const res = await loadPositionRubricVersions(
          session,
          COMPANY_ID,
          POSITION_ID,
        );
        assert.equal(calls, 1);
        assert.equal(res.versions.length, 1);
      },
    );
  }
});

test("blank weight, raw decimal weight, and empty-title approved rubric render cleanly without 0% or dangling separator", () => {
  assert.equal(
    formatRubricVersionLabel(
      { id: RUBRIC_V3, version: 3, status: "approved", title: "   " },
      RUBRIC_V2,
    ),
    "Phiên bản 3 (Đã duyệt)",
  );

  const report = insufficientReport({
    rubric_status: "approved",
    criteria: [
      {
        ...insufficientReport().criteria[0],
        criterion_key: "fallback_key",
        criterion_title: "   ",
        weight: "   ",
      },
      {
        ...insufficientReport().criteria[0],
        criterion_key: "raw_decimal",
        criterion_title: "Trọng số thập phân nguyên bản",
        weight: "12.50",
      },
    ],
  });

  const html = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: [
          { id: RUBRIC_V3, version: 3, status: "approved", title: "" },
        ],
        approvedRubricId: null,
      },
      selectedRubricId: RUBRIC_V3,
      reportState: { kind: "ready", report },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  assert.ok(html.includes("fallback_key"));
  assert.ok(html.includes("Chưa khai báo trọng số"));
  assert.ok(html.includes("Trọng số 12,50%"));
  assert.ok(!html.includes("Trọng số 0%"));
  assert.ok(!html.includes("Phiên bản 3 ·"));
});

test("switching position has zero 1-frame stale flash and immediately aborts in-flight report", async () => {
  const session = makeSession();
  const COMPANY_B = "11111111-1111-4111-8111-111111111199";
  const POS_A = "22222222-2222-4222-8222-2222222222a1";
  const POS_B = "22222222-2222-4222-8222-2222222222b2";
  const RUBRIC_A = "33333333-3333-4333-8333-3333333333a1";
  const RUBRIC_B = "33333333-3333-4333-8333-3333333333b2";
  const healthADeferred = createDeferred();
  let healthASignal = null;

  await withMockFetch(
    async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POS_A}`)) {
        return jsonResponse(positionPayload(POS_A, RUBRIC_A));
      }
      if (url.pathname.endsWith(`/positions/${POS_A}/rubric-definitions`)) {
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_A, 1, "approved", "Bộ A")],
          next_after_version: null,
        });
      }
      if (url.pathname.endsWith(`/positions/${POS_B}`)) {
        return jsonResponse(positionPayload(POS_B, RUBRIC_B));
      }
      if (url.pathname.endsWith(`/positions/${POS_B}/rubric-definitions`)) {
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_B, 2, "approved", "Bộ B")],
          next_after_version: null,
        });
      }
      if (url.pathname.endsWith("/reports/rubric-health")) {
        const rid = url.searchParams.get("rubric_definition_id");
        if (rid === RUBRIC_A) {
          healthASignal = init?.signal ?? null;
          return await healthADeferred.promise;
        }
        return jsonResponse(
          sufficientReport({
            rubric_definition_id: RUBRIC_B,
            rubric_version: 2,
          }),
        );
      }
      throw new Error(`Unexpected URL: ${url.pathname}`);
    },
    async () => {
      const panel = mountHookComponent(RubricHealthPanel, {
        session,
        companyId: COMPANY_ID,
        positionId: POS_A,
      });
      await panel.flush();
      assert.equal(panel.props().selectedRubricId, RUBRIC_A);
      assert.equal(panel.props().reportState.kind, "loading");
      assert.ok(healthASignal && !healthASignal.aborted);

      const beforeSwitch = panel.snapshots().length;
      panel.rerender({ session, companyId: COMPANY_B, positionId: POS_B });

      // First render frame after switching to (Company B, Pos B) must NOT flash Pos A's data.
      const firstFrameB = panel.snapshots()[beforeSwitch];
      assert.equal(firstFrameB.companyId, COMPANY_B);
      assert.equal(firstFrameB.versionsState.kind, "loading");
      assert.equal(firstFrameB.selectedRubricId, null);
      assert.equal(firstFrameB.reportState.kind, "idle");
      assert.ok(
        healthASignal.aborted,
        "in-flight report fetch for Pos A must abort immediately on switch",
      );

      await panel.flush();
      assert.equal(panel.props().selectedRubricId, RUBRIC_B);
      assert.equal(panel.props().reportState.kind, "ready");
      panel.unmount();
    },
  );
});

test("rubric-health.tsx uses migrated @cv/ui/components/ui primitives, UiStateNotice, and data-cv-screen without legacy CSS", () => {
  const tsx = readFileSync(
    path.join(REPO_ROOT, "apps/desktop/src/reports/rubric-health.tsx"),
    "utf8",
  );

  assert.equal(
    tsx.includes("@cv/ui/reference/components/ui/"),
    false,
    "rubric-health.tsx must use migrated @cv/ui/components/ui/* primitives",
  );
  assert.equal(
    tsx.includes('import "./style.css";'),
    false,
    "rubric-health.tsx must not import removed reports/style.css",
  );
  assert.equal(
    tsx.includes('import "./rubric-health.css";'),
    false,
    "rubric-health.tsx must not import removed rubric-health.css",
  );
  assert.ok(tsx.includes('from "@cv/ui/components/ui/table"'));
  assert.ok(tsx.includes('from "@cv/ui/components/ui/select"'));
  assert.ok(tsx.includes("UiStateNotice"));
  assert.ok(tsx.includes("data-cv-screen"));
});

test("attack 1: selectDefaultRubricId rejects draft approvedRubricId even when mixed with approved versions", () => {
  const mixedDraftAndV1 = [
    { id: RUBRIC_V3, version: 3, status: "draft", title: "Nháp v3" },
    { id: RUBRIC_V1, version: 1, status: "approved", title: "Duyệt v1" },
  ];
  assert.equal(
    selectDefaultRubricId(mixedDraftAndV1, RUBRIC_V3),
    RUBRIC_V1,
    "draft approvedRubricId must be rejected and fall back to approved V1",
  );
  const mixedAll = sampleVersions();
  assert.equal(
    selectDefaultRubricId(mixedAll, RUBRIC_V3),
    RUBRIC_V2,
    "draft approvedRubricId must be rejected and fall back to latest approved V2",
  );
  const twoDrafts = [
    { id: RUBRIC_V3, version: 3, status: "draft", title: "Nháp v3" },
    { id: RUBRIC_V2, version: 2, status: "draft", title: "Nháp v2" },
  ];
  assert.equal(selectDefaultRubricId(twoDrafts, RUBRIC_V3), null);
});

test("attack 2: page-1-all-drafts paginates to page-2 approved, and multi-page all-drafts renders exact Vietnamese empty copy", async () => {
  const session = makeSession();
  const POS_P1_DRAFTS = "22222222-2222-4222-8222-222222222241";
  const POS_ALL_DRAFTS = "22222222-2222-4222-8222-222222222242";
  const healthCalls = [];
  const p1DraftsAfter = [];
  const allDraftsAfter = [];

  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POS_P1_DRAFTS}`)) {
        return jsonResponse(positionPayload(POS_P1_DRAFTS, RUBRIC_V1));
      }
      if (
        url.pathname.endsWith(`/positions/${POS_P1_DRAFTS}/rubric-definitions`)
      ) {
        const after = url.searchParams.get("after_version");
        p1DraftsAfter.push(after);
        if (after === null) {
          return jsonResponse({
            items: [
              rubricDefItem(RUBRIC_V3, 3, "draft", "Nháp v3"),
              rubricDefItem(RUBRIC_V2, 2, "draft", "Nháp v2"),
            ],
            next_after_version: 2,
          });
        }
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_V1, 1, "approved", "Duyệt v1")],
          next_after_version: null,
        });
      }
      if (url.pathname.endsWith(`/positions/${POS_ALL_DRAFTS}`)) {
        return jsonResponse(positionPayload(POS_ALL_DRAFTS, null));
      }
      if (
        url.pathname.endsWith(`/positions/${POS_ALL_DRAFTS}/rubric-definitions`)
      ) {
        const after = url.searchParams.get("after_version");
        allDraftsAfter.push(after);
        if (after === null) {
          return jsonResponse({
            items: [rubricDefItem(RUBRIC_V3, 3, "draft", "Nháp v3")],
            next_after_version: 2,
          });
        }
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_V2, 2, "draft", "Nháp v2")],
          next_after_version: null,
        });
      }
      if (url.pathname === "/staff/v1/reports/rubric-health") {
        const rubricId = url.searchParams.get("rubric_definition_id");
        healthCalls.push(rubricId);
        return jsonResponse(
          sufficientReport({
            rubric_definition_id: rubricId,
            rubric_version: 1,
          }),
        );
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      // Case A: Page 1 has only drafts -> must paginate to page 2 and select approved V1.
      const panel = mountHookComponent(RubricHealthPanel, {
        session,
        companyId: COMPANY_ID,
        positionId: POS_P1_DRAFTS,
      });
      await panel.flush();
      assert.deepEqual(p1DraftsAfter, [null, "2"]);
      assert.equal(panel.props().selectedRubricId, RUBRIC_V1);
      assert.equal(panel.props().reportState.kind, "ready");
      assert.deepEqual(healthCalls, [RUBRIC_V1]);

      // Case B: Multi-page ALL drafts -> paginates all pages, 0 approved, 0 health calls, exact empty copy.
      panel.rerender({
        session,
        companyId: COMPANY_ID,
        positionId: POS_ALL_DRAFTS,
      });
      await panel.flush();
      assert.deepEqual(allDraftsAfter, [null, "2"]);
      assert.equal(panel.props().versionsState.kind, "ready");
      assert.deepEqual(panel.props().versionsState.versions, []);
      assert.equal(panel.props().selectedRubricId, null);
      assert.equal(panel.props().reportState.kind, "idle");
      assert.deepEqual(
        healthCalls,
        [RUBRIC_V1],
        "all-drafts position must make zero rubric-health calls",
      );
      const html = panel.html();
      assert.ok(
        html.includes(
          "Vị trí này chưa có bộ tiêu chí đã duyệt để tổng hợp số liệu.",
        ),
      );
      assert.equal(html.includes("Bản nháp"), false);
      assert.equal(html.includes('role="combobox"'), false);
      assert.equal(html.includes("<table"), false);
      panel.unmount();
    },
  );
});

test("attack 3: stale or invalid picked rubric ID never orphans Select or triggers phantom rubricHealth fetches", async () => {
  const session = makeSession();
  const POS_A = "22222222-2222-4222-8222-222222222251";
  const POS_B = "22222222-2222-4222-8222-222222222252";
  let posARound = 0;
  const healthCalls = [];

  await withMockFetch(
    async (input) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname.endsWith(`/positions/${POS_A}`)) {
        return jsonResponse(
          positionPayload(POS_A, posARound >= 2 ? null : RUBRIC_V2),
        );
      }
      if (url.pathname.endsWith(`/positions/${POS_A}/rubric-definitions`)) {
        posARound += 1;
        if (posARound === 1) {
          return jsonResponse({
            items: [
              rubricDefItem(RUBRIC_V2, 2, "approved", "Duyệt v2"),
              rubricDefItem(RUBRIC_V1, 1, "approved", "Duyệt v1"),
            ],
            next_after_version: null,
          });
        }
        if (posARound === 2) {
          // V1 is no longer present in approved versions when user returns to POS_A.
          return jsonResponse({
            items: [rubricDefItem(RUBRIC_V2, 2, "approved", "Duyệt v2")],
            next_after_version: null,
          });
        }
        // Round 3: POS_A now has zero approved versions.
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_V3, 3, "draft", "Chỉ có nháp")],
          next_after_version: null,
        });
      }
      if (url.pathname.endsWith(`/positions/${POS_B}`)) {
        return jsonResponse(positionPayload(POS_B, RUBRIC_V2));
      }
      if (url.pathname.endsWith(`/positions/${POS_B}/rubric-definitions`)) {
        return jsonResponse({
          items: [rubricDefItem(RUBRIC_V2, 2, "approved", "Duyệt B v2")],
          next_after_version: null,
        });
      }
      if (url.pathname === "/staff/v1/reports/rubric-health") {
        const rubricId = url.searchParams.get("rubric_definition_id");
        healthCalls.push(rubricId);
        return jsonResponse(
          sufficientReport({
            rubric_definition_id: rubricId,
            rubric_version: rubricId === RUBRIC_V1 ? 1 : 2,
          }),
        );
      }
      return jsonResponse({ code: "NOT_FOUND", message: "404" }, 404);
    },
    async () => {
      const panel = mountHookComponent(RubricHealthPanel, {
        session,
        companyId: COMPANY_ID,
        positionId: POS_A,
      });
      await panel.flush();
      assert.equal(panel.props().selectedRubricId, RUBRIC_V2);

      // User picks V1 on POS_A.
      panel.props().onSelectRubric(RUBRIC_V1);
      await panel.flush();
      assert.equal(panel.props().selectedRubricId, RUBRIC_V1);

      // Attempting to select a draft/unknown ID must never select or fetch it.
      const callsBeforeInvalid = healthCalls.length;
      panel.props().onSelectRubric(RUBRIC_V3);
      await panel.flush();
      assert.equal(
        panel.props().selectedRubricId,
        RUBRIC_V2,
        "selecting a non-approved/unknown ID must fall back to approved default",
      );
      assert.equal(
        healthCalls.slice(callsBeforeInvalid).includes(RUBRIC_V3),
        false,
        "draft/unknown rubric ID must never be requested from rubric-health",
      );

      // Re-pick V1, then switch POS_A -> POS_B -> POS_A where V1 is gone (round 2).
      panel.props().onSelectRubric(RUBRIC_V1);
      await panel.flush();
      assert.equal(panel.props().selectedRubricId, RUBRIC_V1);

      panel.rerender({ session, companyId: COMPANY_ID, positionId: POS_B });
      await panel.flush();
      const callsBeforeReturn = healthCalls.length;
      panel.rerender({ session, companyId: COMPANY_ID, positionId: POS_A });
      await panel.flush();
      assert.equal(
        panel.props().selectedRubricId,
        RUBRIC_V2,
        "stale picked V1 missing from refreshed approved list must fall back to V2",
      );
      assert.deepEqual(
        healthCalls.slice(callsBeforeReturn),
        [RUBRIC_V2],
        "must not fetch stale picked V1 on return to POS_A",
      );

      // Switch POS_A -> POS_B -> POS_A where POS_A now has 0 approved versions (round 3).
      panel.props().onSelectRubric(RUBRIC_V2);
      await panel.flush();
      panel.rerender({ session, companyId: COMPANY_ID, positionId: POS_B });
      await panel.flush();
      const callsBeforeEmptyReturn = healthCalls.length;
      panel.rerender({ session, companyId: COMPANY_ID, positionId: POS_A });
      await panel.flush();
      assert.equal(panel.props().selectedRubricId, null);
      assert.equal(panel.props().reportState.kind, "idle");
      assert.deepEqual(
        healthCalls.slice(callsBeforeEmptyReturn),
        [],
        "must make zero phantom rubricHealth calls when refreshed position has no approved versions",
      );
      panel.unmount();
    },
  );

  // Direct presentational guard: orphan selectedRubricId renders placeholder cleanly.
  const orphanHtml = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V3,
      reportState: { kind: "idle" },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(orphanHtml.includes("Chọn phiên bản bộ tiêu chí"));
});

test("attack 5: weight edge cases, n = 0 full-cell audit, and zero '%' anywhere outside weight meta", () => {
  function stripWeightMeta(html) {
    return html.replace(
      /(<th\b[^>]*class="[^"]*\brubric-health-row-head\b[^"]*"[^>]*>[\s\S]*?)<small>[\s\S]*?<\/small>/gu,
      "$1",
    );
  }

  // 1. Weight formatting edge cases across all specified inputs.
  const weightReport = sufficientReport({
    criteria: [
      {
        ...sufficientReport().criteria[0],
        criterion_key: "w1",
        weight: "40.50",
      },
      {
        ...sufficientReport().criteria[1],
        criterion_key: "w2",
        weight: "33.333",
      },
      { ...sufficientReport().criteria[2], criterion_key: "w3", weight: "100" },
      { ...sufficientReport().criteria[2], criterion_key: "w4", weight: "0" },
      { ...sufficientReport().criteria[2], criterion_key: "w5", weight: "" },
      { ...sufficientReport().criteria[2], criterion_key: "w6", weight: "   " },
    ],
  });
  const weightHtml = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report: weightReport },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );
  assert.ok(weightHtml.includes("Trọng số 40,50%"));
  assert.ok(weightHtml.includes("Trọng số 33,333%"));
  assert.ok(weightHtml.includes("Trọng số 100%"));
  assert.ok(weightHtml.includes("Trọng số 0%"));
  assert.equal(
    (weightHtml.match(/Chưa khai báo trọng số/gu) ?? []).length,
    2,
    'both "" and "   " weights must render "Chưa khai báo trọng số"',
  );
  assert.equal(
    stripWeightMeta(weightHtml).includes("%"),
    false,
    "sufficient report must have ZERO '%' anywhere outside weight meta",
  );
  assert.equal(weightHtml.includes("(N = 10) hồ sơ"), false);
  assert.equal(weightHtml.includes("Mở trình sửa bộ tiêu chí"), false);
  assert.equal(weightHtml.includes("Bản nháp"), false);

  // 2. Full-cell n = 0 audit.
  const zeroReport = insufficientReport({
    applications_count: 2,
    assessed_count: 0,
    ai_assisted_count: 0,
    criteria: [
      {
        criterion_key: "mandatory_zero",
        criterion_title: "Tiêu chí bắt buộc N=0",
        weight: "60",
        mandatory_kind: "minimum_level",
        assessed_count: 0,
        level_histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        unknown_count: 0,
        mandatory_pass_count: 0,
        mandatory_fail_count: 0,
        mandatory_unknown_count: 0,
        ai_compared_count: 0,
        ai_confirmed_count: 0,
        ai_overridden_count: 0,
        ai_overridden_unknown_count: 0,
        flags: [],
        hints_vi: [],
      },
      {
        criterion_key: "optional_zero",
        criterion_title: "Tiêu chí thường N=0",
        weight: "40",
        mandatory_kind: null,
        assessed_count: 0,
        level_histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        unknown_count: 0,
        mandatory_pass_count: 0,
        mandatory_fail_count: 0,
        mandatory_unknown_count: 0,
        ai_compared_count: 0,
        ai_confirmed_count: 0,
        ai_overridden_count: 0,
        ai_overridden_unknown_count: 0,
        flags: [],
        hints_vi: [],
      },
    ],
  });
  const zeroHtml = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report: zeroReport },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  const zeroSummary =
    /<div class="[^"]*\brubric-health-summary\b[^"]*">([\s\S]*?)<\/div>/u
      .exec(zeroHtml)?.[1]
      ?.replace(/<[^>]+>/gu, "");
  assert.ok(zeroSummary);
  assert.ok(
    zeroSummary.includes("Đã chấm theo phiên bản 2: 0/2 hồ sơ (N = 0)"),
  );
  assert.ok(zeroSummary.includes("Có tham khảo AI: 0 hồ sơ"));
  assert.ok(
    zeroHtml.includes("Mới chấm 0 hồ sơ, cần ít nhất 5 hồ sơ để nhận xét."),
  );
  assert.equal(zeroHtml.includes("0/5"), false);

  const zeroTbody = /<tbody[^>]*>([\s\S]*?)<\/tbody>/u.exec(zeroHtml)?.[1];
  assert.ok(zeroTbody);
  const zeroRows = [...zeroTbody.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gu)];
  assert.equal(zeroRows.length, 2);
  for (let i = 0; i < zeroRows.length; i += 1) {
    const cells = [
      ...zeroRows[i][1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gu),
    ].map((m) => m[1].replace(/<[^>]+>/gu, ""));
    assert.equal(cells.length, 5);
    assert.equal(cells[0], "Chưa đủ dữ liệu");
    for (const lvl of HISTOGRAM_LEVELS) {
      assert.ok(cells[1].includes(`Mức ${lvl}: 0`));
    }
    assert.equal(cells[2], "0 hồ sơ");
    assert.equal(
      cells[3],
      i === 0 ? "Đạt 0, chưa đạt 0, chưa rõ 0" : "Không áp dụng",
    );
    assert.equal(cells[4], "Chưa có bản chấm tham khảo AI");
  }
  assert.equal(
    stripWeightMeta(zeroHtml).includes("%"),
    false,
    "n = 0 report must have ZERO '%' anywhere outside weight meta",
  );
  assert.equal(zeroHtml.includes("NaN"), false);
  assert.equal(zeroHtml.includes("Infinity"), false);
  assert.equal(zeroHtml.includes('role="alert"'), false);
});

test("attack 4: <th scope='row' class='... rubric-health-row-head'> DOM uses cv-table-head with wrapping utilities cleanly", () => {
  const html = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report: sufficientReport() },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  // Every criterion row uses <th data-slot="cv-table-head" scope="row" class="... rubric-health-row-head">.
  const rowHeads = [
    ...html.matchAll(
      /<th\b[^>]*data-slot="cv-table-head"[^>]*scope="row"[^>]*>|<th\b[^>]*scope="row"[^>]*data-slot="cv-table-head"[^>]*>/gu,
    ),
  ];
  assert.equal(rowHeads.length, 3);
  for (const m of rowHeads) {
    assert.ok(m[0].includes("rubric-health-row-head"));
    assert.ok(m[0].includes("h-auto"));
    assert.ok(m[0].includes("font-normal"));
    assert.ok(m[0].includes("whitespace-normal"));
    assert.ok(m[0].includes("align-top"));
    assert.ok(m[0].includes("[overflow-wrap:break-word]"));
  }

  // Every table cell allows wrapping so narrow widths never clip columns.
  const bodyCells = [
    ...html.matchAll(/<td\b[^>]*data-slot="cv-table-cell"[^>]*>/gu),
  ];
  assert.equal(bodyCells.length, 15);
  for (const m of bodyCells) {
    assert.ok(m[0].includes("whitespace-normal"));
    assert.ok(m[0].includes("align-top"));
    assert.ok(m[0].includes("[overflow-wrap:break-word]"));
  }
});

test("RubricHealthContent wraps only column headers over 24 chars", () => {
  const html = renderWithUi(
    React.createElement(RubricHealthContent, {
      companyId: COMPANY_ID,
      versionsState: {
        kind: "ready",
        versions: sampleVersions(),
        approvedRubricId: RUBRIC_V2,
      },
      selectedRubricId: RUBRIC_V2,
      reportState: { kind: "ready", report: sufficientReport() },
      onSelectRubric() {},
      onRetryVersions() {},
      onRetryReport() {},
    }),
  );

  const thead = /<thead\b[^>]*>([\s\S]*?)<\/thead>/u.exec(html)?.[1];
  assert.ok(thead, "RubricHealthContent must render <thead>");
  const headMatches = [...thead.matchAll(/<th\b([^>]*)>([\s\S]*?)<\/th>/gu)];
  assert.equal(headMatches.length, 6);

  for (const match of headMatches) {
    const cls = /\bclass="([^"]*)"/u.exec(match[1])?.[1] ?? "";
    const classes = cls.split(/\s+/u);
    const label = match[2].replace(/<[^>]+>/gu, "").trim();
    assert.ok(classes.includes("text-sm"), label);
    assert.equal(classes.includes("text-xs"), false, label);
    if (label.length <= 24) {
      assert.ok(classes.includes("whitespace-nowrap"), label);
      assert.equal(classes.includes("whitespace-normal"), false, label);
    } else {
      assert.ok(classes.includes("whitespace-normal"), label);
      assert.ok(
        classes.some((c) => c.startsWith("min-w-")),
        label,
      );
    }
  }
});
