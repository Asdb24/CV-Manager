import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

// Node test-only TypeScript/TSX/CSS/Vite-query hook to import and SSR-render
// the real Batch 3 screens without a browser or login stack.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.includes("?worker") || specifier.includes("?url")) {
      return {
        url: "data:text/javascript,export default '';",
        shortCircuit: true,
      };
    }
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
          fileName: url,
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

const { MemorySessionState } = await import("@cv/api-client/session");
const { UIProvider } = await import("@cv/ui");
const { TooltipProvider } = await import("@cv/ui/components/ui/tooltip");

const { blindAlias, setBlindScoring } =
  await import("../apps/desktop/src/applications/blind.ts");
const { ReviewScreen } =
  await import("../apps/desktop/src/applications/review.tsx");
const { ReviewHeader } =
  await import("../apps/desktop/src/applications/review/review-header.tsx");
const { AiTab, JOB_ERROR_MESSAGES } =
  await import("../apps/desktop/src/applications/review/ai-tab.tsx");
const { BlindNameProvider } =
  await import("../apps/desktop/src/applications/review/blind-pane.tsx");
const { CriterionRow } =
  await import("../apps/desktop/src/applications/review/criterion-row.tsx");
const { HistoryTab } =
  await import("../apps/desktop/src/applications/review/history-tab.tsx");
const { IntegrityTab } =
  await import("../apps/desktop/src/applications/review/integrity-tab.tsx");
const { ScoreBar } =
  await import("../apps/desktop/src/applications/review/score-bar.tsx");
const { TimelineSection } =
  await import("../apps/desktop/src/applications/review/timeline-section.tsx");
const { ApplicationsWorkspace } =
  await import("../apps/desktop/src/applications/workspace.tsx");
const { ComparePage } = await import("../apps/desktop/src/compare/page.tsx");
const { CompareBar } =
  await import("../apps/desktop/src/compare/selection.tsx");
const { CompareTable, RubricMismatch } =
  await import("../apps/desktop/src/compare/table.tsx");
const { ReportsPage } = await import("../apps/desktop/src/reports/page.tsx");
const { PositionApplications } =
  await import("../apps/desktop/src/reports/position-applications.tsx");
const { ReportTable } = await import("../apps/desktop/src/reports/table.tsx");
const { ReviewStart } =
  await import("../apps/desktop/src/unavailable-views.tsx");

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const REAL_NAME = "Nguyễn Minh Anh (giả định)";
const APP_1 = "11111111-1111-4111-8111-111111111101";
const APP_2 = "11111111-1111-4111-8111-111111111102";
const POS_1 = "22222222-2222-4222-8222-222222222201";
const RUBRIC_1 = "33333333-3333-4333-8333-333333333301";
const RUBRIC_2 = "33333333-3333-4333-8333-333333333302";

function renderWithUi(element) {
  return renderToStaticMarkup(
    React.createElement(
      UIProvider,
      null,
      React.createElement(TooltipProvider, null, element),
    ),
  );
}

function makeSession(role = "recruiter") {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "synthetic-staff",
    role,
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-review-screens-ui",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), { token: "synthetic-token", identity });
  return session;
}

function makeMockSession(handlers, role = "recruiter") {
  const session = makeSession(role);
  session.client = () => ({
    GET: async (apiPath, options) =>
      handlers.GET
        ? handlers.GET(apiPath, options)
        : { response: { ok: false, status: 404 }, error: {} },
    POST: async (apiPath, options) =>
      handlers.POST
        ? handlers.POST(apiPath, options)
        : { response: { ok: false, status: 404 }, error: {} },
  });
  return session;
}

function sampleContext(overrides = {}) {
  return {
    application_id: APP_1,
    archived: false,
    ai: "idle",
    ai_reason: null,
    criteria: [
      {
        key: "python",
        title: "Kinh nghiệm Python",
        description: "Phát triển hệ thống Python",
        weight: "60",
        mandatory: { kind: "minimum_level", level: 3 },
        levels: [1, 2, 3, 4, 5].map((level) => ({
          level,
          description: `Mức ${String(level)} Python`,
        })),
      },
      {
        key: "sql",
        title: "Cơ sở dữ liệu",
        description: "Thiết kế PostgreSQL",
        weight: "40",
        mandatory: null,
        levels: [1, 2, 3, 4, 5].map((level) => ({
          level,
          description: `Mức ${String(level)} SQL`,
        })),
      },
    ],
    current_revision: 1,
    evidence_policy: {
      levels_by_citations: [3, 4, 5],
      experience_kinds: ["work_period", "job_text"],
      skill_only_max_level: 2,
    },
    facts: [],
    history: [
      {
        id: "rev-1",
        application_id: APP_1,
        revision: 1,
        previous_id: null,
        rubric_definition_id: RUBRIC_1,
        actor_id: "u1",
        actor_login_name: "tuyendung",
        created_at: "2026-12-10T09:00:00+07:00",
        total: null,
        exact_total: null,
        recommendation: "pending",
        mandatory: { python: "pass" },
        reasons: [],
        reason: `Cần hỏi thêm ${REAL_NAME}`,
        ai_proposal_id: null,
        ratings: [
          {
            criterion_key: "python",
            level: 4,
            source: "staff",
            evidence_confirmed: true,
            override_reason: null,
            evidence: [],
          },
          {
            criterion_key: "sql",
            level: null,
            source: "staff",
            evidence_confirmed: false,
            override_reason: null,
            evidence: [],
          },
        ],
      },
    ],
    job: null,
    proposal: null,
    reason_characters: 500,
    reviewable_facts: 0,
    rubric_id: RUBRIC_1,
    rubric_version: 2,
    unavailable_reason: null,
    ...overrides,
  };
}

function sampleRow(overrides = {}) {
  return {
    application_id: APP_1,
    application_revision: 1,
    candidate_id: "cand-1",
    candidate_name: REAL_NAME,
    company_id: "comp-1",
    company_name: "Công ty Mẫu Phương Đông",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "evaluating",
    stage_label: "Đang đánh giá",
    rubric_version: 2,
    score_group: "scored",
    assessment: {
      revision: 1,
      total: "4.20",
      exact_total: "21/5",
      recommendation: "tot",
      mandatory: "pass",
      rubric_version: 2,
      assessed_at: "2026-12-10T09:00:00+07:00",
      ai_assisted: true,
    },
    ai_job_state: "completed",
    ...overrides,
  };
}

test("migrated Batch 3 screen roots carry data-cv-screen and accessible loading/empty states", () => {
  const session = makeSession();
  const reviewHtml = renderWithUi(
    React.createElement(ReviewScreen, {
      session,
      applicationId: APP_1,
      openReview() {},
      blocked: false,
    }),
  );
  assert.ok(reviewHtml.includes("data-cv-screen="));
  assert.match(reviewHtml, /<h1\b[^>]*tabindex="-1"[^>]*>Chấm điểm<\/h1>/u);
  assert.ok(reviewHtml.includes("Đang mở hồ sơ ứng tuyển…"));

  const startHtml = renderWithUi(
    React.createElement(ReviewStart, {
      session,
      openCandidates() {},
      openPositions() {},
    }),
  );
  assert.ok(startHtml.includes("data-cv-screen="));
  assert.ok(startHtml.includes("Chọn hồ sơ để chấm điểm"));
  assert.ok(startHtml.includes("Đang tải hồ sơ ứng tuyển…"));

  const compareStartHtml = renderWithUi(
    React.createElement(ComparePage, {
      session,
      positionId: null,
      applicationIds: [],
      onGoReview() {},
    }),
  );
  assert.ok(compareStartHtml.includes("data-cv-screen="));
  assert.ok(compareStartHtml.includes("Chọn hồ sơ để so sánh"));

  const compareMissingPosHtml = renderWithUi(
    React.createElement(ComparePage, {
      session,
      positionId: null,
      applicationIds: [APP_1, APP_2],
      onGoReview() {},
    }),
  );
  assert.ok(compareMissingPosHtml.includes("data-cv-screen="));
  assert.ok(compareMissingPosHtml.includes('role="alert"'));
  assert.ok(
    compareMissingPosHtml.includes("Đường dẫn chưa nêu vị trí tuyển dụng"),
  );

  const reportsHtml = renderWithUi(
    React.createElement(ReportsPage, { session, blocked: false }),
  );
  assert.ok(reportsHtml.includes("data-cv-screen="));
  assert.ok(reportsHtml.includes("Đang tổng hợp báo cáo…"));
  assert.ok(reportsHtml.includes("Nâng cao: kiểm tra bộ tiêu chí"));
  assert.equal(reportsHtml.includes("Bộ tiêu chí có dễ chấm không?"), false);

  const posAppsHtml = renderWithUi(
    React.createElement(PositionApplications, {
      session,
      positionId: POS_1,
      positionTitle: "Kỹ sư Backend",
    }),
  );
  assert.ok(posAppsHtml.includes("data-cv-screen="));
  assert.ok(posAppsHtml.includes("Hồ sơ gắn với vị trí"));

  const candidate = {
    id: "cand-1",
    display_name: REAL_NAME,
    consent_status: "withdrawn",
    archived_at: null,
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 1,
  };
  const access = {
    identity: session.identity(),
    permissions: ["candidate.read", "candidate.write"],
    constraints: { reason_characters: 500 },
  };
  const workspaceBlockedHtml = renderWithUi(
    React.createElement(ApplicationsWorkspace, {
      session,
      candidate,
      access,
      blocked: false,
      onOpenCandidate() {},
    }),
  );
  assert.ok(workspaceBlockedHtml.includes("data-cv-screen="));
  assert.ok(
    workspaceBlockedHtml.includes(
      "Chưa thể mở ứng tuyển khi quyền hoặc đồng ý chưa có hiệu lực.",
    ),
  );

  const { CONSENT_EXPIRED_NOTICE } = loadTsxModule(
    "apps/desktop/src/candidates/consent.ts",
  );
  const workspaceExpiredHtml = renderWithUi(
    React.createElement(ApplicationsWorkspace, {
      session,
      candidate: { ...candidate, consent_status: "expired" },
      access,
      blocked: false,
      onOpenCandidate() {},
    }),
  );
  assert.ok(workspaceExpiredHtml.includes(CONSENT_EXPIRED_NOTICE));

  const workspaceReadyHtml = renderWithUi(
    React.createElement(ApplicationsWorkspace, {
      session,
      candidate: { ...candidate, consent_status: "active" },
      access,
      blocked: false,
      onOpenCandidate() {},
    }),
  );
  assert.ok(workspaceReadyHtml.includes("data-cv-screen="));
  assert.ok(workspaceReadyHtml.includes("Đưa vào vị trí tuyển dụng"));
});

test("ScoreBar and HistoryTab never count Unknown as 0 and never apply font-mono to Vietnamese labels", () => {
  const unassessedCtx = sampleContext({ current_revision: 0, history: [] });
  const unassessedReview = {
    draft: {
      python: { level: null, evidence: false, facts: [] },
      sql: { level: null, evidence: false, facts: [] },
    },
    reason: "",
    setReason() {},
    message: null,
    conflict: false,
    conflictCount: 0,
    saving: false,
    savedCount: 0,
    savedHere: false,
    appliedProposal: null,
    dirty: false,
    save: async () => {},
  };
  const unassessedHtml = renderWithUi(
    React.createElement(ScoreBar, {
      context: unassessedCtx,
      review: unassessedReview,
      editable: true,
    }),
  );
  assert.ok(unassessedHtml.includes("Chưa chấm"));
  assert.equal(
    /<dd\b[^>]*font-mono[^>]*>Chưa chấm<\/dd>/u.test(unassessedHtml),
    false,
    "Vietnamese placeholder 'Chưa chấm' must not use font-mono",
  );

  const unknownTotalCtx = sampleContext();
  const unknownBarHtml = renderWithUi(
    React.createElement(ScoreBar, {
      context: unknownTotalCtx,
      review: { ...unassessedReview, dirty: true },
      editable: true,
    }),
  );
  assert.ok(unknownBarHtml.includes("Chưa đủ thông tin để tính tổng"));
  assert.equal(unknownBarHtml.includes("Chưa đủ dữ kiện"), false);
  assert.ok(unknownBarHtml.includes("Còn tiêu chí Chưa rõ nên chưa tính tổng"));
  assert.equal(
    /<dd\b[^>]*font-mono[^>]*>Chưa đủ thông tin để tính tổng<\/dd>/u.test(
      unknownBarHtml,
    ),
    false,
    "Vietnamese placeholder must not use font-mono",
  );

  const cleanScoredBarHtml = renderWithUi(
    React.createElement(ScoreBar, {
      context: unknownTotalCtx,
      review: unassessedReview,
      editable: true,
    }),
  );
  assert.ok(cleanScoredBarHtml.includes("Đã chấm"));
  assert.equal(cleanScoredBarHtml.includes("Đã lưu đánh giá."), false);

  const historyHtml = renderWithUi(
    React.createElement(HistoryTab, {
      context: unknownTotalCtx,
      headingLevel: 3,
    }),
  );
  assert.ok(historyHtml.includes("Chưa đủ thông tin để tính tổng"));
  assert.equal(historyHtml.includes("Chưa đủ dữ kiện để tính tổng"), false);
  assert.ok(historyHtml.includes("Chưa rõ, không có điểm đóng góp"));
  assert.ok(historyHtml.includes("Chưa có tổng điểm vì còn tiêu chí Chưa rõ."));
  assert.ok(historyHtml.includes("score-unknown-hatch"));
  assert.equal(
    /<span\b[^>]*font-mono[^>]*>Chưa rõ<\/span>/u.test(historyHtml),
    false,
    "'Chưa rõ' must not use font-mono",
  );
  assert.equal(
    /<span\b[^>]*font-mono[^>]*>Mức 4\/5<\/span>/u.test(historyHtml),
    false,
    "Vietnamese 'Mức 4/5' must not use font-mono",
  );
});

test("AiTab preserves live announcements, proposal disclaimer, probability mark, and blind redaction", () => {
  const ctx = sampleContext();
  const proposal = {
    id: "prop-1",
    job_id: "job-1",
    rubric_definition_id: RUBRIC_1,
    created_at: "2026-12-10T10:00:00+07:00",
    rejected_quotes: 0,
    source: {
      document_id: "doc-1",
      version_number: 1,
      state: "current",
    },
    summary_vi: `Ứng viên ${REAL_NAME} có kinh nghiệm backend.`,
    verify_items_vi: [`Xác minh dự án của ${REAL_NAME}.`],
    interview_questions_vi: [`Hỏi ${REAL_NAME} về tối ưu SQL.`],
    criteria: [
      {
        criterion_key: "python",
        level: 4,
        status: "MATCH",
        reason: "ok",
        explanation_vi: "Khớp tốt",
        missing_vi: "",
        jd_keywords: ["Python"],
        quotes: [],
        suggested_review_ids: [],
        probabilities: { 1: 0.05, 2: 0.1, 3: 0.15, 4: 0.6, 5: 0.1 },
      },
    ],
  };
  const aiState = {
    state: "idle",
    errorCode: null,
    unavailableReason: null,
    checkingModels: false,
    readinessNote: null,
    finished: "proposal",
    job: {
      id: "job-1",
      application_id: APP_1,
      state: "completed",
      error_code: null,
      created_at: "2026-12-10T09:55:00+07:00",
      finished_at: "2026-12-10T10:00:00+07:00",
    },
    proposal,
    busy: null,
    requesting: false,
    notice: null,
    rubricReady: true,
    runDisabled: false,
    stale: false,
    run: async () => {},
    quotes: {
      open() {},
      notice: null,
    },
  };
  const aiSession = makeSession();

  setBlindScoring(true);
  try {
    const html = renderWithUi(
      React.createElement(
        BlindNameProvider,
        { value: REAL_NAME },
        React.createElement(AiTab, {
          session: aiSession,
          applicationId: APP_1,
          canWrite: true,
          ai: aiState,
          context: ctx,
          editable: true,
          reviewFirst: false,
          mustAttest: false,
          headingLevel: 3,
        }),
      ),
    );
    assert.ok(html.includes('aria-live="polite"'));
    assert.ok(html.includes("Đề xuất của AI chỉ để tham khảo"));
    assert.ok(html.includes("AI đã đề xuất xong lúc"));
    assert.ok(html.includes("Cho AI đọc lại"));
    assert.ok(html.includes("Chi tiết kỹ thuật"));
    assert.ok(html.includes("Kiểm tra công bằng"));
    assert.ok(html.includes("[đã ẩn]"));
    assert.equal(
      html.includes("Nguyễn Minh Anh"),
      false,
      "blind scoring must redact candidate name in AiTab",
    );
  } finally {
    setBlindScoring(false);
  }

  const reviewFirstHtml = renderWithUi(
    React.createElement(AiTab, {
      session: aiSession,
      applicationId: APP_1,
      canWrite: true,
      ai: { ...aiState, proposal: null, finished: null },
      context: ctx,
      editable: true,
      reviewFirst: true,
      mustAttest: false,
      headingLevel: 3,
    }),
  );
  assert.ok(reviewFirstHtml.includes("Cho AI đọc CV này"));
  assert.ok(
    reviewFirstHtml.includes(
      "Xác nhận thông tin CV ở tab Chấm điểm trước khi dùng đề xuất AI.",
    ),
  );

  const failedHtml = renderWithUi(
    React.createElement(AiTab, {
      session: aiSession,
      applicationId: APP_1,
      canWrite: true,
      ai: {
        ...aiState,
        state: "failed",
        errorCode: "AI_TIMEOUT",
        finished: null,
        proposal: null,
      },
      context: ctx,
      editable: true,
      reviewFirst: false,
      mustAttest: false,
      headingLevel: 3,
    }),
  );
  assert.ok(failedHtml.includes('role="alert"'));
  assert.ok(failedHtml.includes("Chạy đề xuất AI không thành công"));
  assert.ok(failedHtml.includes("Chạy lại"));

  const screeningDoneHtml = renderWithUi(
    React.createElement(AiTab, {
      session: aiSession,
      applicationId: APP_1,
      canWrite: true,
      ai: { ...aiState, proposal: null, finished: "screening" },
      context: ctx,
      editable: true,
      reviewFirst: false,
      mustAttest: false,
      headingLevel: 3,
    }),
  );
  assert.ok(
    screeningDoneHtml.includes("Bạn có thể chạy đề xuất AI cho hồ sơ này."),
  );
  assert.equal(screeningDoneHtml.includes("Lượt sàng lọc đã chạy xong"), false);
});

test("TimelineSection and IntegrityTab hide candidate name in blind mode and avoid monospace on Vietnamese excerpts", () => {
  setBlindScoring(true);
  try {
    const timelineHtml = renderWithUi(
      React.createElement(
        BlindNameProvider,
        { value: REAL_NAME },
        React.createElement(TimelineSection, {
          state: {
            kind: "ready",
            report: {
              application_id: APP_1,
              state: "ready",
              document_id: "doc-1",
              version_number: 1,
              version: "tl-v1",
              as_of: { year: 2026, month: 12 },
              work_months: 24,
              omitted: 0,
              notes_omitted: 0,
              spans: [
                {
                  kind: "work",
                  start: { year: 2024, month: 1 },
                  end: { year: 2025, month: 12 },
                  open_ended: false,
                  approximate: false,
                  quote: `2024–2025: ${REAL_NAME} làm kỹ sư backend`,
                  page: 1,
                },
              ],
              notes: [],
            },
          },
          retry() {},
          shownDocumentId: "doc-1",
          goTo() {},
          headingLevel: 3,
        }),
      ),
    );
    assert.ok(timelineHtml.includes("[đã ẩn]"));
    assert.equal(
      timelineHtml.includes("Nguyễn Minh Anh"),
      false,
      "TimelineSection aria-label must redact candidate name when blind scoring is on",
    );

    const integrityHtml = renderWithUi(
      React.createElement(
        BlindNameProvider,
        { value: REAL_NAME },
        React.createElement(IntegrityTab, {
          state: {
            kind: "ready",
            report: {
              application_id: APP_1,
              state: "ready",
              document_id: "doc-1",
              version_number: 1,
              version: "ig-v1",
              items: [
                {
                  code: "KEYWORD_STUFFING",
                  page: 1,
                  detail: "Nên xem lại phần liệt kê kỹ năng.",
                  excerpt: `Hồ sơ ${REAL_NAME}: Python Python Python`,
                },
              ],
            },
          },
          retry() {},
          shownDocumentId: "doc-1",
          goTo() {},
          headingLevel: 3,
        }),
      ),
    );
    assert.ok(integrityHtml.includes("[đã ẩn]"));
    assert.equal(
      integrityHtml.includes("Nguyễn Minh Anh"),
      false,
      "IntegrityTab excerpt must redact candidate name when blind scoring is on",
    );
    assert.equal(
      /<blockquote\b[^>]*font-mono/u.test(integrityHtml),
      false,
      "IntegrityTab Vietnamese excerpt must not use font-mono",
    );
  } finally {
    setBlindScoring(false);
  }
});

test("ReportTable, CompareBar, CompareTable, and ReviewHeader keep blind privacy, accessible selection, and advice-only AI labels", () => {
  const session = makeSession();
  const scoredRow = sampleRow();
  const unknownRow = sampleRow({
    application_id: APP_2,
    candidate_name: "Trần Quốc Bảo (giả định)",
    score_group: "insufficient",
    assessment: null,
    ai_job_state: null,
  });
  const assessedUnknownRow = sampleRow({
    application_id: "11111111-1111-4111-8111-111111111109",
    candidate_name: "Phạm Thị Chưa Rõ (giả định)",
    score_group: "insufficient",
    assessment: {
      revision: 1,
      total: null,
      exact_total: null,
      recommendation: "pending",
      mandatory: "unknown",
      rubric_version: 2,
      assessed_at: "2026-12-10T09:30:00+07:00",
      ai_assisted: false,
    },
    ai_job_state: null,
  });

  const select = {
    chosen: (row) => row.application_id === APP_1,
    block: (row) =>
      row.application_id === APP_2 ? "Chỉ so sánh hồ sơ cùng vị trí" : null,
    toggle() {},
  };

  const barHtml = renderWithUi(
    React.createElement(CompareBar, {
      chosen: [scoredRow],
      clear() {},
      refused: "Không chọn được hồ sơ này: chỉ so sánh hồ sơ cùng vị trí.",
    }),
  );
  assert.ok(barHtml.includes('aria-live="polite"'));
  assert.ok(
    barHtml.includes(
      "Không chọn được hồ sơ này: chỉ so sánh hồ sơ cùng vị trí.",
    ),
  );

  const tableHtml = renderWithUi(
    React.createElement(ReportTable, {
      rows: [scoredRow, assessedUnknownRow, unknownRow],
      showPosition: true,
      label: "Hồ sơ ứng tuyển trong báo cáo",
      select,
    }),
  );
  assert.ok(tableHtml.includes("4,20"));
  assert.ok(tableHtml.includes("Đã chấm, còn mục Chưa rõ (1)"));
  assert.ok(tableHtml.includes("Chưa có tổng"));
  assert.ok(tableHtml.includes("Chưa chấm (1)"));
  assert.equal(tableHtml.includes("Chưa đủ dữ liệu"), false);
  assert.equal(tableHtml.includes("Chưa xác định"), false);
  assert.equal(
    /<td\b[^>]*font-mono[^>]*>(?:Chưa chấm|Chưa có tổng)<\/td>/u.test(
      tableHtml,
    ),
    false,
    "Vietnamese total placeholders in ReportTable must not use font-mono",
  );
  assert.ok(
    tableHtml.includes('aria-disabled="true"'),
    "blocked compare checkbox must use aria-disabled so it stays keyboard-focusable",
  );
  assert.equal(
    /<button\b[^>]*role="checkbox"[^>]*\sdisabled=""/u.test(tableHtml),
    false,
    "blocked compare checkbox must not be hard-disabled",
  );

  setBlindScoring(true);
  try {
    const blindTableHtml = renderWithUi(
      React.createElement(ReportTable, {
        rows: [scoredRow],
        showPosition: true,
        label: "Hồ sơ ứng tuyển trong báo cáo",
        select,
      }),
    );
    assert.ok(blindTableHtml.includes(blindAlias(APP_1)));
    assert.equal(blindTableHtml.includes("Nguyễn Minh Anh"), false);

    const blindHeaderHtml = renderWithUi(
      React.createElement(ReviewHeader, {
        session,
        loaded: {
          application: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu Phương Đông",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            score: null,
            archived_at: null,
          },
          candidate: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            consent_expires_at: "2099-01-01T00:00:00Z",
            archived_at: null,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            revision: 1,
          },
          access: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        },
        runId: null,
        blocked: false,
        blindOn: true,
        timelineReport: null,
        integrityReport: null,
        reportsLoading: false,
        onOpenIntegrity() {},
        onMoved() {},
        onAccessLost() {},
      }),
    );
    assert.ok(blindHeaderHtml.includes(blindAlias(APP_1)));
    assert.ok(
      blindHeaderHtml.includes(
        `aria-label="Mở hồ sơ ứng viên ${blindAlias(APP_1)}"`,
      ),
    );
    assert.equal(blindHeaderHtml.includes("Nguyễn Minh Anh"), false);
    assert.equal(blindHeaderHtml.includes("· Giai đoạn:"), false);
    assert.equal(blindHeaderHtml.includes("Kiểm tra công bằng"), false);

    const ctx1 = sampleContext({
      application_id: APP_1,
      proposal: {
        id: "p1",
        job_id: "j1",
        rubric_definition_id: RUBRIC_1,
        created_at: "2026-12-10T10:00:00+07:00",
        rejected_quotes: 0,
        source: { document_id: "d1", version_number: 1, state: "current" },
        summary_vi: "",
        verify_items_vi: [],
        interview_questions_vi: [],
        criteria: [
          {
            criterion_key: "python",
            level: 3,
            status: "PARTIAL",
            reason: "ok",
            explanation_vi: "",
            missing_vi: "",
            jd_keywords: [],
            quotes: [
              {
                page: 1,
                start: 0,
                end: 20,
                text: `${REAL_NAME} thiết kế API`,
                kind: "SUPPORTED",
              },
            ],
            suggested_review_ids: [],
            probabilities: null,
          },
        ],
      },
    });
    const ctx2 = sampleContext({
      application_id: APP_2,
      history: [],
    });
    const compareHtml = renderWithUi(
      React.createElement(CompareTable, {
        columns: [
          {
            context: ctx1,
            name: blindAlias(APP_1),
            realName: REAL_NAME,
          },
          {
            context: ctx2,
            name: blindAlias(APP_2),
            realName: "Trần Quốc Bảo (giả định)",
          },
        ],
        pdf: { opening: false, open() {}, refuse() {} },
      }),
    );
    assert.ok(compareHtml.includes(blindAlias(APP_1)));
    assert.ok(compareHtml.includes("[đã ẩn]"));
    assert.equal(
      compareHtml.includes("Nguyễn Minh Anh"),
      false,
      "CompareTable must not leak candidate name in blind mode",
    );
    assert.ok(compareHtml.includes("Mức </span>4"));
    assert.ok(compareHtml.includes(" trên 5</span>"));
    assert.ok(compareHtml.includes("AI đề xuất: Mức 3"));
    assert.ok(compareHtml.includes("score-unknown-hatch"));
    assert.ok(
      compareHtml.includes(
        "Bảng so sánh hồ sơ theo tiêu chí, có thể cuộn ngang",
      ),
    );

    const mismatchHtml = renderWithUi(
      React.createElement(RubricMismatch, {
        positionId: POS_1,
        columns: [
          { context: ctx1, name: blindAlias(APP_1), realName: REAL_NAME },
          {
            context: sampleContext({
              application_id: APP_2,
              rubric_id: RUBRIC_2,
              rubric_version: 3,
            }),
            name: blindAlias(APP_2),
            realName: "Trần Quốc Bảo (giả định)",
          },
          {
            context: sampleContext({
              application_id: "11111111-1111-4111-8111-111111111103",
              rubric_id: null,
              rubric_version: null,
            }),
            name: blindAlias("11111111-1111-4111-8111-111111111103"),
            realName: "Lê Minh (giả định)",
          },
        ],
      }),
    );
    assert.ok(mismatchHtml.includes('role="alert"'));
    assert.ok(mismatchHtml.includes("Bộ tiêu chí phiên bản 2"));
    assert.ok(mismatchHtml.includes("Bộ tiêu chí phiên bản 3"));
    assert.ok(mismatchHtml.includes("Chưa gắn bộ tiêu chí"));
    assert.equal(mismatchHtml.includes("Nguyễn Minh Anh"), false);
  } finally {
    setBlindScoring(false);
  }
});

test("Batch 3 source guardrails: data-cv-screen on portals, draft safety, under 700 lines, and zero forbidden design-branch leftovers", () => {
  const batch3Files = [
    "apps/desktop/src/applications/create-dialog.tsx",
    "apps/desktop/src/applications/integrity-badge.tsx",
    "apps/desktop/src/applications/print-sheet.tsx",
    "apps/desktop/src/applications/review.tsx",
    "apps/desktop/src/applications/review-route.ts",
    "apps/desktop/src/applications/stage-dialog.tsx",
    "apps/desktop/src/applications/use-application-command.ts",
    "apps/desktop/src/applications/workspace.tsx",
    "apps/desktop/src/applications/workspace-sections.tsx",
    "apps/desktop/src/applications/review/ai-tab.tsx",
    "apps/desktop/src/applications/review/assessment-panel.tsx",
    "apps/desktop/src/applications/review/blind-pane.tsx",
    "apps/desktop/src/applications/review/criterion-row.tsx",
    "apps/desktop/src/applications/review/fact-chips.tsx",
    "apps/desktop/src/applications/review/facts-tab.tsx",
    "apps/desktop/src/applications/review/fairness-dialog.tsx",
    "apps/desktop/src/applications/review/github-matches.tsx",
    "apps/desktop/src/applications/review/history-tab.tsx",
    "apps/desktop/src/applications/review/integrity-tab.tsx",
    "apps/desktop/src/applications/review/interview-kit-model.ts",
    "apps/desktop/src/applications/review/interview-kit-print.tsx",
    "apps/desktop/src/applications/review/level-segments.tsx",
    "apps/desktop/src/applications/review/next-application.ts",
    "apps/desktop/src/applications/review/next-application-view.tsx",
    "apps/desktop/src/applications/review/report-print.tsx",
    "apps/desktop/src/applications/review/review-header.tsx",
    "apps/desktop/src/applications/review/score-bar.tsx",
    "apps/desktop/src/applications/review/stage-control.tsx",
    "apps/desktop/src/applications/review/timeline-section.tsx",
    "apps/desktop/src/applications/review/use-assessment-draft.ts",
    "apps/desktop/src/compare/page.tsx",
    "apps/desktop/src/compare/selection.tsx",
    "apps/desktop/src/compare/shortlist-model.ts",
    "apps/desktop/src/compare/shortlist-print.tsx",
    "apps/desktop/src/compare/table.tsx",
    "apps/desktop/src/documents/github-client.ts",
    "apps/desktop/src/documents/github-model.ts",
    "apps/desktop/src/documents/github-store.ts",
    "apps/desktop/src/documents/github.tsx",
    "apps/desktop/src/documents/links-model.ts",
    "apps/desktop/src/documents/links.tsx",
    "apps/desktop/src/reports/list.tsx",
    "apps/desktop/src/reports/page.tsx",
    "apps/desktop/src/reports/position-applications.tsx",
    "apps/desktop/src/reports/row-filter.ts",
    "apps/desktop/src/reports/rubric-health.tsx",
    "apps/desktop/src/reports/table.tsx",
    "apps/desktop/src/reports/use-rows.ts",
    "apps/desktop/src/unavailable-views.tsx",
    "apps/desktop/src/unsaved-guard.tsx",
  ];

  const forbidden = [
    new RegExp("\\bsk" + "etch\\b", "iu"),
    /AiWorkerStatusChip/u,
    /ai\.queue/u,
    /ai\.worker\.manage/u,
    /application\.read\.assigned/u,
    /BATCH_ACCESS_REVOKED/u,
    /RecruiterReviewStart/u,
    /AssignedPositionApplications/u,
    /loadAssignedRows/u,
    /@cv\/ui\/reference\/components\/ui\//u,
    /data-slot=(?:tabs-trigger|dialog-footer|select-item|button)\b/u,
  ];

  const portalTags = [
    "DialogContent",
    "PopoverContent",
    "SelectContent",
    "TooltipContent",
  ];

  for (const rel of batch3Files) {
    const content = readFileSync(path.join(REPO_ROOT, rel), "utf8");
    const lines = content.split(/\r?\n/u).length;
    assert.ok(
      lines <= 700,
      `${rel} must stay <= 700 lines (currently ${String(lines)})`,
    );
    for (const pattern of forbidden) {
      assert.equal(
        pattern.test(content),
        false,
        `${rel} must not contain forbidden pattern ${String(pattern)}`,
      );
    }
    for (const tag of portalTags) {
      const openingTags = [
        ...content.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "gu")),
      ];
      for (const match of openingTags) {
        assert.ok(
          match[0].includes("data-cv-screen"),
          `${rel}: <${tag}> portal must carry data-cv-screen`,
        );
      }
    }
  }

  // Draft persistence across tabs and unsaved leave warning hooks remain wired.
  const panelSrc = readFileSync(
    path.join(
      REPO_ROOT,
      "apps/desktop/src/applications/review/assessment-panel.tsx",
    ),
    "utf8",
  );
  assert.ok(panelSrc.includes("forceMount: true"));
  assert.ok(panelSrc.includes("flex-wrap"));
  assert.ok(panelSrc.includes("cv-tabs-trigger"));

  const draftSrc = readFileSync(
    path.join(
      REPO_ROOT,
      "apps/desktop/src/applications/review/use-assessment-draft.ts",
    ),
    "utf8",
  );
  assert.ok(draftSrc.includes("beforeunload"));

  // Only one shared unsaved-draft confirmation dialog exists (in unsaved-guard.tsx, not duplicated in review-header.tsx).
  const headerSrc = readFileSync(
    path.join(
      REPO_ROOT,
      "apps/desktop/src/applications/review/review-header.tsx",
    ),
    "utf8",
  );
  assert.equal(headerSrc.includes("<Dialog"), false);
});

test("JOB_ERROR_MESSAGES covers every MESSAGES_VI code in supervisor.py except those of the other AI tasks", () => {
  const supervisorSrc = readFileSync(
    path.join(REPO_ROOT, "apps/worker/src/cv_worker/local_ai/supervisor.py"),
    "utf8",
  );
  const blockMatch = supervisorSrc.match(
    /MESSAGES_VI\s*=\s*\{([\s\S]*?)\r?\n\}/u,
  );
  assert.ok(blockMatch, "MESSAGES_VI dictionary must exist in supervisor.py");
  const excluded = new Set([
    "AI_TASK_BUSY",
    "RUBRIC_DRAFT_INPUT_TOO_LONG",
    "GITHUB_SUMMARY_INPUT_TOO_LONG",
    "GITHUB_MATCHES_INPUT_TOO_LONG",
  ]);
  const codes = [...blockMatch[1].matchAll(/^\s*"([A-Z0-9_]+)"\s*:/gmu)].map(
    (match) => match[1],
  );
  assert.ok(codes.length >= 16, "Expected MESSAGES_VI error codes");
  for (const code of codes) {
    if (excluded.has(code)) continue;
    assert.equal(
      typeof JOB_ERROR_MESSAGES[code],
      "string",
      `JOB_ERROR_MESSAGES missing ${code}`,
    );
    assert.ok(
      JOB_ERROR_MESSAGES[code].trim().length > 0,
      `JOB_ERROR_MESSAGES[${code}] must be non-empty`,
    );
  }
  assert.equal(
    JOB_ERROR_MESSAGES.AI_DEVICE_UNAVAILABLE,
    "Không dùng được GPU đã chọn. Kiểm tra GPU hoặc chuyển sang CPU rồi chạy lại.",
  );
});

test("TimelineSection redacts candidate name inside UNDATED and UNORDERED notes while blind scoring is ON", () => {
  try {
    setBlindScoring(true);
    const html = renderWithUi(
      React.createElement(
        BlindNameProvider,
        { value: REAL_NAME },
        React.createElement(TimelineSection, {
          state: {
            kind: "ready",
            report: {
              application_id: APP_1,
              state: "ready",
              document_id: "doc-1",
              version_number: 1,
              version: "tl-v1",
              as_of: { year: 2026, month: 12 },
              spans: [],
              work_months: 0,
              omitted: 0,
              notes_omitted: 0,
              notes: [
                {
                  code: "UNDATED",
                  start: null,
                  end: null,
                  months: null,
                  text: "Chưa đọc được mốc thời gian của: «03.2020 – 11.2025: Nguyễn Minh Anh quản lý đội ngũ».",
                },
              ],
            },
          },
          retry: () => {},
          shownDocumentId: "doc-1",
          goTo: () => {},
          headingLevel: 3,
        }),
      ),
    );
    assert.equal(html.includes("Nguyễn Minh Anh"), false);
    assert.ok(html.includes("[đã ẩn] quản lý đội ngũ"));
  } finally {
    setBlindScoring(false);
  }
});

test("FactsTab keeps a fact that names the candidate from being corrected while blind scoring is ON", async () => {
  const { FactsTab: HarnessFactsTab } = loadTsxModule(
    "apps/desktop/src/applications/review/facts-tab.tsx",
  );
  const { usePdfFacts: useHarnessPdfFacts } = loadTsxModule(
    "apps/desktop/src/documents/facts.tsx",
  );
  const { BlindNameProvider: HarnessBlindNameProvider } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const session = {
    client: () => ({
      GET: async (apiPath) => {
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              document_id: "doc-1",
              version_number: 1,
              facts: [
                {
                  item: 1,
                  assertion: {
                    section: "work",
                    kind: "job_text",
                    polarity: "asserted",
                    locator: {
                      namespace: "candidate_pdf",
                      content_digest: "d",
                      page: 1,
                      start: 0,
                      end: 42,
                      quote_digest: "q",
                    },
                    quote: "Nguyễn Minh Anh xây dựng dịch vụ Python",
                    alias: null,
                    quantity: null,
                    period: null,
                    normalized_value: null,
                  },
                  history: [],
                },
              ],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    }),
  };

  function Wrapper() {
    const facts = useHarnessPdfFacts({
      session,
      target: { candidate_id: "cand-1", revision: 1 },
      documentId: "doc-1",
      onChanged: () => {},
    });
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: REAL_NAME },
      HarnessReact.createElement(HarnessFactsTab, {
        facts,
        canWrite: true,
        goTo: () => {},
        headingLevel: 3,
      }),
    );
  }

  setHarnessBlind(true);
  const view = mount(Wrapper, {});
  try {
    await view.waitFor(() =>
      view.find(
        (n) =>
          n.type === "button" &&
          String(n.props["aria-label"] ?? "").startsWith("Sửa:"),
      ),
    );
    const editBtn = view.find(
      (n) =>
        n.type === "button" &&
        String(n.props["aria-label"] ?? "").startsWith("Sửa:"),
    );
    editBtn.props.onClick();
    await view.flush();

    // The field would hold the name, or store the marker in its place.
    assert.equal(editBtn.props["aria-disabled"], true);
    assert.equal(
      view.find((n) => n.type === "input"),
      null,
    );

    // Blind scoring turned on in the middle of a correction hides the form and keeps its text.
    setHarnessBlind(false);
    await view.flush();
    const openEditBtn = view.find(
      (n) =>
        n.type === "button" &&
        String(n.props["aria-label"] ?? "").startsWith("Sửa:"),
    );
    openEditBtn.props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.type === "input")?.props.value,
      "Nguyễn Minh Anh xây dựng dịch vụ Python",
    );

    setHarnessBlind(true);
    await view.flush();
    assert.equal(
      view.find((n) => n.type === "input"),
      null,
    );
    setHarnessBlind(false);
    await view.flush();
    assert.equal(
      view.find((n) => n.type === "input")?.props.value,
      "Nguyễn Minh Anh xây dựng dịch vụ Python",
    );
  } finally {
    view.unmount();
    setHarnessBlind(false);
  }
});

test("ComparePage waits for rows before rendering CompareTable and never leaks unredacted quotes while rows load or fail", async () => {
  const { ComparePage: HarnessComparePage } = loadTsxModule(
    "apps/desktop/src/compare/page.tsx",
  );
  const { blindAlias: harnessAlias, setBlindScoring: setHarnessBlind } =
    loadTsxModule("apps/desktop/src/applications/blind.ts");

  let resolveRows;
  let rowsCalls = 0;
  let failRows = false;
  const ctx1 = sampleContext({
    application_id: APP_1,
    proposal: {
      id: "prop-1",
      job_id: "job-1",
      rubric_definition_id: RUBRIC_1,
      created_at: "2026-12-10T08:00:00Z",
      rejected_quotes: 0,
      summary_vi: "",
      verify_items_vi: [],
      interview_questions_vi: [],
      source: {
        state: "current",
        document_id: "doc-1",
        version_number: 1,
      },
      criteria: [
        {
          criterion_key: "python",
          level: 4,
          status: "MATCH",
          reason: "supported",
          explanation_vi: "",
          missing_vi: "",
          jd_keywords: [],
          suggested_review_ids: [],
          probabilities: null,
          quotes: [
            {
              page: 1,
              start: 0,
              end: 36,
              kind: "SUPPORTED",
              text: "Nguyễn Minh Anh triển khai API Python",
            },
          ],
        },
      ],
    },
  });
  const ctx2 = sampleContext({ application_id: APP_2 });
  const rowItems = [
    {
      application_id: APP_1,
      application_revision: 1,
      candidate_id: "cand-1",
      candidate_name: REAL_NAME,
      company_id: "comp-1",
      company_name: "Công ty Mẫu",
      position_id: POS_1,
      position_title: "Kỹ sư Backend",
      stage: "evaluating",
      stage_label: "Đang đánh giá",
      rubric_version: 2,
      score_group: "scored",
      ai_job_state: "completed",
      assessment: null,
    },
    {
      application_id: APP_2,
      application_revision: 1,
      candidate_id: "cand-2",
      candidate_name: "Trần Quốc Bảo (giả định)",
      company_id: "comp-1",
      company_name: "Công ty Mẫu",
      position_id: POS_1,
      position_title: "Kỹ sư Backend",
      stage: "evaluating",
      stage_label: "Đang đánh giá",
      rubric_version: 2,
      score_group: "scored",
      ai_job_state: null,
      assessment: null,
    },
  ];
  const session = makeMockSession({
    GET: (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options.params.path.application_id;
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: appId === APP_1 ? ctx1 : ctx2,
        });
      }
      if (apiPath === "/staff/v1/reports/applications") {
        rowsCalls += 1;
        if (failRows) {
          return Promise.resolve({
            response: { ok: false, status: 503 },
            error: {
              code: "REPORT_UNAVAILABLE",
              message: "Không đọc được danh sách vị trí.",
            },
          });
        }
        return new Promise((resolve) => {
          resolveRows = () =>
            resolve({
              response: { ok: true, status: 200 },
              data: {
                as_of: "2026-12-22T02:00:00Z",
                sort: "total_desc",
                limit: 25,
                next_after: null,
                constraints: { page_size: 25, max_page_size: 100 },
                items: rowItems,
              },
            });
        });
      }
      return Promise.resolve({ response: { ok: false, status: 404 } });
    },
  });

  setHarnessBlind(true);
  const view = mount(HarnessComparePage, {
    session,
    positionId: POS_1,
    applicationIds: [APP_1, APP_2],
    onGoReview: () => {},
  });
  try {
    await view.flush();
    // Contexts already resolved while rows are still pending -> table must NOT render unredacted quotes.
    assert.equal(
      view.find((n) => n.type === "table"),
      null,
    );
    assert.ok(view.text().includes("Đang tải bản đánh giá của các hồ sơ"));
    assert.equal(view.text().includes("Nguyễn Minh Anh"), false);

    resolveRows();
    await view.waitFor(() => view.find((n) => n.type === "table"));
    assert.ok(view.text().includes(harnessAlias(APP_1)));
    assert.ok(view.text().includes("[đã ẩn] triển khai API Python"));
    assert.equal(view.text().includes("Nguyễn Minh Anh"), false);
  } finally {
    view.unmount();
  }

  // When rows fail, ComparePage shows Failure + Retry instead of bypassing foreignRows or leaking names.
  failRows = true;
  const failedView = mount(HarnessComparePage, {
    session,
    positionId: POS_1,
    applicationIds: [APP_1, APP_2],
    onGoReview: () => {},
  });
  try {
    await failedView.waitFor(() =>
      failedView.text().includes("Không đọc được danh sách vị trí."),
    );
    assert.equal(
      failedView.find((n) => n.type === "table"),
      null,
    );
    assert.equal(failedView.text().includes("Nguyễn Minh Anh"), false);
    assert.ok(rowsCalls >= 2);
  } finally {
    failedView.unmount();
    setHarnessBlind(false);
    session.clear();
  }
});

test("ReportsPage says the CSV file holds real names while blind scoring is ON", async () => {
  const { ReportsPage: HarnessReportsPage } = loadTsxModule(
    "apps/desktop/src/reports/page.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            filter: {
              company_id: null,
              company_name: null,
              position_id: null,
              position_title: null,
            },
            applications: 0,
            rubric_versions: [],
            stages: {
              received: 0,
              evaluating: 0,
              interview: 0,
              hired: 0,
              not_continuing: 0,
            },
            assessments: {
              scored: 0,
              not_assessed: 0,
              total_unknown: 0,
              ai_assisted: 0,
            },
            recommendations: { tot: 0, xem_xet: 0, pending: 0, loai: 0 },
            mandatory: { pass: 0, fail: 0, unknown: 0, not_required: 0 },
            ai_jobs: {
              completed: 0,
              queued: 0,
              running: 0,
              none: 0,
              failed: 0,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: [],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  clearScreenMemory();
  setHarnessBlind(true);
  const view = mount(HarnessReportsPage, { session, blocked: false });
  try {
    await view.waitFor(() =>
      view.text().includes("Chưa có hồ sơ ứng tuyển trong phạm vi đã chọn."),
    );
    const csvBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Tải bảng Excel (.csv)"),
    );
    assert.ok(csvBtn);
    const note = view.find(
      (n) => n.props.id === csvBtn.props["aria-describedby"],
    );
    assert.equal(
      note?.text().trim(),
      "Đang ẩn tên khi chấm, nhưng tệp tải về vẫn ghi tên thật của ứng viên.",
    );
    setHarnessBlind(false);
    await view.flush();
    assert.equal(view.text().includes("tên thật của ứng viên"), false);
  } finally {
    view.unmount();
    setHarnessBlind(false);
    clearScreenMemory();
    session.clear();
  }
});

test("ReportPrintButton uses the latest blind alias if blind scoring turns ON while fetching assessment context", async () => {
  const { ReportPrintButton: HarnessPrintButton } = loadTsxModule(
    "apps/desktop/src/applications/review/report-print.tsx",
  );
  const { useSavedAssessmentPrint: useHarnessSavedAssessmentPrint } =
    loadTsxModule("apps/desktop/src/applications/print-sheet.tsx");
  const {
    BlindNameProvider: HarnessBlindNameProvider,
    useBlindScoring: useHarnessBlindScoring,
  } = loadTsxModule("apps/desktop/src/applications/review/blind-pane.tsx");
  const { blindAlias: harnessAlias, setBlindScoring: setHarnessBlind } =
    loadTsxModule("apps/desktop/src/applications/blind.ts");

  let resolveContext;
  const session = {
    client: () => ({
      GET: () =>
        new Promise((resolve) => {
          resolveContext = () =>
            resolve({
              response: { ok: true, status: 200 },
              data: sampleContext({ application_id: APP_1 }),
            });
        }),
    }),
  };

  function Wrapper({ name }) {
    const blindOn = useHarnessBlindScoring();
    const print = useHarnessSavedAssessmentPrint({
      session,
      applicationId: APP_1,
      blindOn,
    });
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: REAL_NAME },
      HarnessReact.createElement(HarnessPrintButton, {
        print,
        candidateName: name,
        positionTitle: "Kỹ sư Backend",
        companyName: "Công ty Mẫu",
        stageLabel: "Đang đánh giá",
      }),
      print.portal,
    );
  }

  setHarnessBlind(false);
  const view = mount(Wrapper, { name: REAL_NAME });
  const prevBody = globalThis.document.body;
  const prevTitle = globalThis.document.title;
  const prevPrint = globalThis.window.print;
  const printedTitles = [];
  const printedTexts = [];
  globalThis.document.body = { nodeType: 1 };
  globalThis.document.title = "Đánh giá — Hồ sơ tuyển dụng";
  globalThis.window.print = () => {
    printedTitles.push(globalThis.document.title);
    printedTexts.push(view.text());
    globalThis.window.dispatchEvent({ type: "afterprint" });
  };
  try {
    const printBtn = view.find(
      (n) => n.type === "button" && n.text().includes("In hoặc lưu PDF"),
    );
    assert.ok(printBtn);
    printBtn.props.onClick();
    await view.flush();

    // Toggle blind scoring ON before the assessment fetch settles.
    setHarnessBlind(true);
    view.rerender({ name: harnessAlias(APP_1) });
    await view.flush();

    resolveContext();
    await view.waitFor(() => printedTitles.length === 1);
    assert.ok(printedTitles[0].includes(harnessAlias(APP_1)));
    assert.equal(printedTitles[0].includes("Nguyễn Minh Anh"), false);
    assert.ok(printedTexts[0].includes("Cần hỏi thêm [đã ẩn]"));
    assert.equal(printedTexts[0].includes("Nguyễn Minh Anh"), false);
    assert.equal(globalThis.document.title, "Đánh giá — Hồ sơ tuyển dụng");
  } finally {
    globalThis.document.body = prevBody;
    globalThis.document.title = prevTitle;
    globalThis.window.print = prevPrint;
    view.unmount();
    setHarnessBlind(false);
  }
});

test("InterviewKitButton handles mid-fetch blind toggle, active portal blind toggle, application switch abort, reportsLoading, missingParts, savedNote, and fetch error", async () => {
  const { InterviewKitButton: HarnessKitButton } = loadTsxModule(
    "apps/desktop/src/applications/review/interview-kit-print.tsx",
  );
  const { useSavedAssessmentPrint: useHarnessSavedAssessmentPrint } =
    loadTsxModule("apps/desktop/src/applications/print-sheet.tsx");
  const { BlindNameProvider: HarnessBlindNameProvider } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
  const { blindAlias: harnessAlias, setBlindScoring: setHarnessBlind } =
    loadTsxModule("apps/desktop/src/applications/blind.ts");

  const pending = [];
  let failNext = false;
  const session = {
    client: () => ({
      GET: (_path, options) =>
        new Promise((resolve, reject) => {
          if (failNext) {
            failNext = false;
            reject(new Error("network down"));
            return;
          }
          pending.push({
            signal: options?.signal,
            resolve: (appId) =>
              resolve({
                response: { ok: true, status: 200 },
                data: sampleContext({
                  application_id: appId,
                  proposal: {
                    id: "p-kit",
                    application_id: appId,
                    job_id: "j-kit",
                    rubric_definition_id: RUBRIC_1,
                    manifest_digest: "sha256:kit",
                    runtime_tag: "local",
                    created_at: "2026-12-24T09:00:00+07:00",
                    rejected_quotes: 0,
                    summary_vi: "",
                    source: {
                      document_id: "d1",
                      version_number: 1,
                      state: "current",
                    },
                    criteria: [],
                    verify_items_vi: [`Xác minh kinh nghiệm của ${REAL_NAME}`],
                    interview_questions_vi: [
                      `Hỏi ${REAL_NAME} về dự án gần nhất`,
                    ],
                  },
                }),
              }),
          });
        }),
    }),
  };

  function Wrapper({
    appId,
    name,
    blindOn,
    timelineReport = null,
    integrityReport = null,
    reportsLoading = false,
  }) {
    const print = useHarnessSavedAssessmentPrint({
      session,
      applicationId: appId,
      blindOn,
    });
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: REAL_NAME },
      HarnessReact.createElement(HarnessKitButton, {
        print,
        candidateName: name,
        positionTitle: "Kỹ sư Backend",
        companyName: "Công ty Mẫu",
        stageLabel: "Phỏng vấn",
        blindOn,
        timelineReport,
        integrityReport,
        reportsLoading,
      }),
      print.portal,
    );
  }

  setHarnessBlind(false);
  const view = mount(Wrapper, {
    appId: APP_1,
    name: REAL_NAME,
    blindOn: false,
  });
  const prevBody = globalThis.document.body;
  const prevTitle = globalThis.document.title;
  const prevPrint = globalThis.window.print;
  const printedTitles = [];
  const printedTexts = [];
  let autoAfterPrint = true;
  globalThis.document.body = { nodeType: 1 };
  globalThis.document.title = "Đánh giá — Hồ sơ tuyển dụng";
  globalThis.window.print = () => {
    printedTitles.push(globalThis.document.title);
    printedTexts.push(view.text());
    if (autoAfterPrint) {
      globalThis.window.dispatchEvent({ type: "afterprint" });
    }
  };
  try {
    // 0. While CV reports are still loading, button is disabled and shows 'Đang đọc CV…'.
    view.rerender({
      appId: APP_1,
      name: REAL_NAME,
      blindOn: false,
      reportsLoading: true,
    });
    await view.flush();
    const loadingBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Đang đọc CV…"),
    );
    assert.ok(loadingBtn);
    assert.equal(loadingBtn.props.disabled, true);
    view.rerender({
      appId: APP_1,
      name: REAL_NAME,
      blindOn: false,
      reportsLoading: false,
    });
    await view.flush();

    // 1. Blind toggled ON mid-fetch: snapshots alias, redacts name, and prints savedNote & missingParts.
    const btn = () =>
      view.find(
        (n) =>
          n.type === "button" &&
          (n.text().includes("Phiếu phỏng vấn") ||
            n.text().includes("Đang tạo phiếu")),
      );
    btn().props.onClick();
    await view.flush();
    assert.equal(btn().props["aria-busy"], true);

    setHarnessBlind(true);
    view.rerender({
      appId: APP_1,
      name: harnessAlias(APP_1),
      blindOn: true,
    });
    await view.flush();

    pending.shift().resolve(APP_1);
    await view.waitFor(() => printedTitles.length === 1);
    assert.ok(printedTitles[0].includes(harnessAlias(APP_1)));
    assert.equal(printedTitles[0].includes(REAL_NAME), false);
    assert.ok(printedTexts[0].includes("[đã ẩn]"));
    assert.ok(printedTexts[0].includes("Theo bản đánh giá lưu lúc"));
    assert.ok(printedTexts[0].includes("không gồm thay đổi chưa lưu."));
    assert.ok(printedTexts[0].includes("Chưa có dòng thời gian của CV."));
    assert.ok(printedTexts[0].includes("Chưa có kết quả kiểm tra CV."));
    assert.equal(printedTexts[0].includes(REAL_NAME), false);
    assert.equal(globalThis.document.title, "Đánh giá — Hồ sơ tuyển dụng");

    // 2. Blind toggled ON while a non-blind portal is mounted: clears portal & restores title.
    setHarnessBlind(false);
    view.rerender({ appId: APP_1, name: REAL_NAME, blindOn: false });
    await view.flush();
    autoAfterPrint = false;
    btn().props.onClick();
    await view.flush();
    pending.shift().resolve(APP_1);
    await view.waitFor(() => printedTitles.length === 2);
    assert.ok(view.text().includes("Phiếu phỏng vấn ứng viên"));

    setHarnessBlind(true);
    view.rerender({
      appId: APP_1,
      name: harnessAlias(APP_1),
      blindOn: true,
    });
    await view.flush();
    assert.equal(view.text().includes("Phiếu phỏng vấn ứng viên"), false);
    assert.equal(globalThis.document.title, "Đánh giá — Hồ sơ tuyển dụng");

    // 3. Switching applicationId aborts in-flight fetch so no print occurs when it settles.
    autoAfterPrint = true;
    btn().props.onClick();
    await view.flush();
    const inFlight = pending.shift();
    view.rerender({
      appId: APP_2,
      name: harnessAlias(APP_2),
      blindOn: true,
    });
    await view.flush();
    assert.equal(inFlight.signal.aborted, true);
    inFlight.resolve(APP_1);
    await view.flush();
    assert.equal(printedTitles.length, 2);

    // 4. Fetch failure displays an accessible alert.
    failNext = true;
    btn().props.onClick();
    await view.waitFor(() =>
      view.text().includes("Chưa tạo được phiếu phỏng vấn"),
    );
    const alertNode = view.find((n) => n.props.role === "alert");
    assert.ok(alertNode);
  } finally {
    globalThis.document.body = prevBody;
    globalThis.document.title = prevTitle;
    globalThis.window.print = prevPrint;
    view.unmount();
    setHarnessBlind(false);
  }
});

test("Keyboard focus returns cleanly on ReviewHeader dialog cancel, FactChips removal, PdfViewer close, and removed AssessmentPanel tabs", async () => {
  const { ReviewHeader: HarnessReviewHeader } = loadTsxModule(
    "apps/desktop/src/applications/review/review-header.tsx",
  );
  const {
    UnsavedDraftProvider: HarnessUnsavedDraftProvider,
    useRegisterUnsavedDraft: useHarnessRegisterUnsavedDraft,
    useGuardedRoute: useHarnessGuardedRoute,
  } = loadTsxModule("apps/desktop/src/unsaved-guard.tsx");
  const { FactChips: HarnessFactChips } = loadTsxModule(
    "apps/desktop/src/applications/review/fact-chips.tsx",
  );
  const { PdfViewer: HarnessPdfViewer } = loadTsxModule(
    "apps/desktop/src/documents/viewer.tsx",
  );
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );

  // 1. The header's back link: staying gives the link the focus again, leaving goes.
  const headerSession = makeSession();
  function DirtyHeader() {
    useHarnessRegisterUnsavedDraft(true);
    const { route } = useHarnessGuardedRoute((hash) => hash);
    return HarnessReact.createElement(
      "div",
      { "data-route": route },
      HarnessReact.createElement(HarnessReviewHeader, {
        session: headerSession,
        loaded: {
          application: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            score: null,
            archived_at: null,
          },
          candidate: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            revision: 1,
          },
          access: {
            identity: headerSession.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        },
        runId: null,
        blocked: false,
        blindOn: false,
        timelineReport: null,
        integrityReport: null,
        reportsLoading: false,
        onOpenIntegrity: () => {},
        onMoved: () => {},
        onAccessLost: () => {},
      }),
    );
  }
  const headerView = mount(
    () =>
      HarnessReact.createElement(
        HarnessUnsavedDraftProvider,
        null,
        HarnessReact.createElement(DirtyHeader, null),
      ),
    {},
  );
  try {
    const backLink = headerView.find(
      (n) => n.type === "a" && n.text().includes("Về danh sách chấm điểm"),
    );
    assert.ok(backLink);
    const nameLink = headerView.find(
      (n) =>
        n.type === "a" &&
        n.props["aria-label"] === `Mở hồ sơ ứng viên ${REAL_NAME}`,
    );
    assert.ok(nameLink);
    assert.equal(nameLink.props.href, "#candidates/cand-1");
    const follow = async () => {
      backLink.focus();
      window.location.hash = backLink.props.href;
      await headerView.flush();
    };
    const press = async (label) => {
      headerView
        .find((n) => n.type === "button" && n.text().includes(label))
        .props.onClick();
      await headerView.flush();
    };
    const route = () =>
      headerView.find((n) => n.props["data-route"] !== undefined).props[
        "data-route"
      ];
    await follow();
    const dialog = headerView.find((n) => n.props.role === "dialog");
    globalThis.document.activeElement = null;
    dialog.props.onCloseAutoFocus({ preventDefault() {} });
    assert.equal(globalThis.document.activeElement, backLink);
    await press("Ở lại tiếp tục chấm");
    assert.equal(route(), "");
    await follow();
    await press("Rời màn hình");
    assert.equal(route(), "#review");
  } finally {
    headerView.unmount();
  }

  // 2. FactChips moves focus to next chip remove button, then to picker button when last chip is removed.
  const chipFacts = [
    {
      review_id: "rev-1",
      document_id: "doc-1",
      item: 1,
      kind: "skill",
      alias: "Python",
      decision: "confirmed",
      page: 1,
      quote: "Python",
      value: null,
    },
    {
      review_id: "rev-2",
      document_id: "doc-1",
      item: 2,
      kind: "skill",
      alias: "SQL",
      decision: "confirmed",
      page: 1,
      quote: "SQL",
      value: null,
    },
  ];
  const chipContext = sampleContext({ facts: chipFacts });
  function ChipWrapper() {
    const [cited, setCited] = HarnessReact.useState(["rev-1", "rev-2"]);
    return HarnessReact.createElement(HarnessFactChips, {
      context: chipContext,
      title: "Kinh nghiệm Python",
      cited,
      disabled: false,
      onChange: setCited,
    });
  }
  const chipView = mount(ChipWrapper, {});
  try {
    assert.ok(
      chipView.find(
        (n) => n.type === "button" && n.text().includes("Thêm bằng chứng"),
      ),
    );
    const remove1 = chipView.find(
      (n) =>
        n.type === "button" &&
        String(n.props["aria-label"] ?? "").startsWith("Bỏ bằng chứng:") &&
        String(n.props["aria-label"] ?? "").includes("Python"),
    );
    assert.ok(remove1);
    remove1.props.onClick();
    await chipView.flush();
    assert.ok(
      String(globalThis.document.activeElement?.props["aria-label"]).includes(
        "SQL",
      ),
    );

    const remove2 = chipView.find(
      (n) =>
        n.type === "button" &&
        String(n.props["aria-label"] ?? "").startsWith("Bỏ bằng chứng:") &&
        String(n.props["aria-label"] ?? "").includes("SQL"),
    );
    assert.ok(remove2);
    remove2.props.onClick();
    await chipView.flush();
    assert.ok(
      globalThis.document.activeElement
        ?.text()
        .includes("Chọn bằng chứng trong CV"),
    );
  } finally {
    chipView.unmount();
  }

  // 3. PdfViewer falls back to returnFocusTo when #pdf-preview-<id> is absent (ComparePage / QuotePdfDialog).
  const fakeTrigger = {
    isConnected: true,
    focused: false,
    focus() {
      this.focused = true;
      globalThis.document.activeElement = this;
    },
  };
  const pendingPdfSession = {
    ticket: () => 1,
    isCurrent: () => true,
    client: () => ({
      GET: () => new Promise(() => {}),
    }),
  };
  const viewerView = mount(HarnessPdfViewer, {
    session: pendingPdfSession,
    target: { candidate_id: "cand-1", revision: 1 },
    record: {
      id: "doc-compare-1",
      file_name: "cv-mau.pdf",
      version_number: 1,
      page_count: 2,
      revision: 1,
      removed_at: null,
      invalidated_at: null,
      security_state: "not_required",
    },
    close: () => {},
    returnFocusTo: fakeTrigger,
  });
  try {
    const dialog = viewerView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    let prevented = false;
    dialog.props.onCloseAutoFocus({
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(prevented, true);
    assert.equal(fakeTrigger.focused, true);
  } finally {
    viewerView.unmount();
  }

  // 4. AssessmentPanel falls back to "score" when an active optional tab is removed.
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  const panelSession = {
    client: () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({ application_id: APP_1 }),
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, proposal: null, busy: null },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    }),
  };
  const panelView = mount(HarnessAssessmentPanel, {
    session: panelSession,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: null,
    factsState: null,
    factsVersionNumber: null,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: () =>
      HarnessReact.createElement("p", null, "Nội dung kiểm tra CV"),
    integrityCount: 0,
    openIntegrity: 1,
    afterSave: null,
  });
  try {
    await panelView.waitFor(() =>
      panelView.find(
        (n) =>
          n.props.role === "tab" &&
          n.text().includes("Kiểm tra CV") &&
          n.props["aria-selected"] === true,
      ),
    );
    panelView.rerender({
      session: panelSession,
      applicationId: APP_1,
      canWrite: true,
      headingLevel: 2,
      refreshKey: 0,
      facts: null,
      factsState: null,
      factsVersionNumber: null,
      viewingNewestCv: true,
      otherCvVersions: [],
      onOpenCv: null,
      integrity: null,
      integrityCount: 0,
      openIntegrity: 1,
      afterSave: null,
    });
    await panelView.flush();
    const scoreTab = panelView.find(
      (n) => n.props.role === "tab" && n.text().includes("Chấm điểm"),
    );
    assert.equal(scoreTab?.props["aria-selected"], true);
  } finally {
    panelView.unmount();
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});

test("AssessmentPanel clears applied AI proposal, override reasons, revision reason, and dirty state on 409 ASSESSMENT_REVISION_CONFLICT", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );

  const proposal = {
    id: "prop-conflict-1",
    job_id: "job-1",
    rubric_definition_id: RUBRIC_1,
    created_at: "2026-12-10T10:00:00+07:00",
    rejected_quotes: 0,
    source: { document_id: "doc-1", version_number: 1, state: "current" },
    summary_vi: "Khớp tốt",
    verify_items_vi: [],
    interview_questions_vi: [],
    criteria: [
      {
        criterion_key: "python",
        level: 5,
        status: "MATCH",
        reason: "ok",
        explanation_vi: "Tốt",
        missing_vi: "",
        jd_keywords: ["Python"],
        quotes: [],
        suggested_review_ids: [],
        probabilities: null,
      },
      {
        criterion_key: "sql",
        level: 4,
        status: "MATCH",
        reason: "ok",
        explanation_vi: "Tốt",
        missing_vi: "",
        jd_keywords: ["SQL"],
        quotes: [],
        suggested_review_ids: [],
        probabilities: null,
      },
    ],
  };

  const rev1 = sampleContext({
    application_id: APP_1,
    current_revision: 1,
    facts: [],
    reviewable_facts: 0,
  });
  const rev2 = sampleContext({
    application_id: APP_1,
    current_revision: 2,
    facts: [],
    reviewable_facts: 0,
    history: [
      {
        ...rev1.history[0],
        id: "rev-2",
        revision: 2,
        previous_id: "rev-1",
        ratings: [
          {
            criterion_key: "python",
            level: 3,
            source: "staff",
            evidence_confirmed: true,
            override_reason: null,
            evidence: [],
          },
          {
            criterion_key: "sql",
            level: 4,
            source: "staff",
            evidence_confirmed: true,
            override_reason: null,
            evidence: [],
          },
        ],
      },
      ...rev1.history,
    ],
  });

  let getCount = 0;
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        getCount += 1;
        return {
          response: { ok: true, status: 200 },
          data: getCount === 1 ? rev1 : rev2,
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            job: {
              id: "job-1",
              application_id: APP_1,
              state: "completed",
              error_code: null,
              created_at: "2026-12-10T09:55:00+07:00",
              finished_at: "2026-12-10T10:00:00+07:00",
            },
            proposal,
            busy: null,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "ASSESSMENT_REVISION_CONFLICT",
            message: "Đánh giá đã có phiên bản mới hơn.",
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessAssessmentPanel, {
    session,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: null,
    factsState: null,
    factsVersionNumber: null,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  try {
    await view.waitFor(() =>
      view.find(
        (n) => n.type === "button" && n.text().includes("Dùng tất cả đề xuất"),
      ),
    );
    // Apply AI proposal, then diverge so the optional override link appears.
    view
      .find(
        (n) => n.type === "button" && n.text().includes("Dùng tất cả đề xuất"),
      )
      .props.onClick();
    await view.flush();
    assert.ok(
      view.find(
        (n) => n.type === "button" && n.text().includes("Lưu không kèm AI"),
      ),
    );

    // Diverging from AI's level exposes the optional override link
    // (textarea opens only after clicking it).
    view
      .find(
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 2",
      )
      .props.onClick();
    await view.waitFor(() =>
      view.find(
        (n) =>
          n.type === "button" &&
          n.text().includes("Ghi lý do khác AI (không bắt buộc)"),
      ),
    );
    assert.equal(
      view.find((n) => n.type === "textarea"),
      null,
    );
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text().includes("Ghi lý do khác AI (không bắt buộc)"),
      )
      .props.onClick();
    await view.waitFor(() => view.find((n) => n.type === "textarea"));
    view
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Thiếu bằng chứng Python" } });
    const reasonInput = view.find((n) => n.type === "input");
    assert.ok(reasonInput);
    reasonInput.props.onChange({ target: { value: "Cập nhật sau trao đổi" } });
    await view.flush();

    // Save -> 409 conflict -> reloads rev2 and drops bound AI proposal, override reasons, and reason.
    view
      .find((n) => n.type === "button" && n.text().includes("Lưu điểm đã sửa"))
      .props.onClick();
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "Người khác vừa lưu bản đánh giá mới và đã tải lên bảng. Nhập lại thay đổi nếu cần.",
        ),
    );

    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text().includes("Lưu không kèm AI"),
      ),
      null,
      "409 conflict must unbind applied AI proposal",
    );
    assert.equal(
      view.find((n) => n.type === "textarea"),
      null,
      "409 conflict must remove stale AI override reason input",
    );
    assert.equal(
      view.find((n) => n.type === "input"),
      null,
      "409 conflict reload must collapse the revision reason input once draft is clean",
    );
    assert.equal(
      view.text().includes("Đã lưu đánh giá."),
      false,
      "409 conflict must never announce Đã lưu.",
    );
    assert.ok(view.text().includes("Đã chấm"));
    const conflictAlert = view.find(
      (n) =>
        n.type === "p" &&
        n.props.role === "alert" &&
        n
          .text()
          .includes("Người khác vừa lưu bản đánh giá mới và đã tải lên bảng."),
    );
    assert.ok(conflictAlert);
    assert.equal(conflictAlert.props.tabIndex, -1);
    assert.equal(globalThis.document.activeElement, conflictAlert);
    assert.equal(
      view.text().includes("Bản đang sửa"),
      false,
      "409 conflict must leave draft clean once new revision loads",
    );
  } finally {
    view.unmount();
  }
});

test("409 conflict on first save or after an earlier save never shows Đã lưu. or Hồ sơ tiếp theo and focuses the conflict alert", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );
  const rev0 = sampleContext({
    application_id: APP_1,
    current_revision: 0,
    history: [],
    facts: [],
    reviewable_facts: 0,
  });
  const rev1 = sampleContext({
    application_id: APP_1,
    current_revision: 1,
    facts: [],
    reviewable_facts: 0,
  });
  const rev2 = sampleContext({
    application_id: APP_1,
    current_revision: 2,
    facts: [],
    reviewable_facts: 0,
    history: [
      { ...rev1.history[0], id: "rev-2", revision: 2, previous_id: "rev-1" },
      ...rev1.history,
    ],
  });

  // 1. First save (rev 0 -> 1) refused with 409.
  let getCallsFirst = 0;
  const firstConflictSession = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        getCallsFirst += 1;
        return {
          response: { ok: true, status: 200 },
          data: getCallsFirst === 1 ? rev0 : rev1,
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "ASSESSMENT_REVISION_CONFLICT",
            message: "Xung đột phiên bản.",
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view1 = mount(HarnessAssessmentPanel, {
    session: firstConflictSession,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: null,
    factsState: null,
    factsVersionNumber: null,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: HarnessReact.createElement(
      "button",
      { type: "button" },
      "Hồ sơ tiếp theo: Mẫu",
    ),
  });
  try {
    await view1.waitFor(() =>
      view1.find(
        (n) => n.type === "button" && n.text().includes("Lưu đánh giá"),
      ),
    );
    view1
      .find((n) => n.type === "button" && n.text().includes("Lưu đánh giá"))
      .props.onClick();
    await view1.waitFor(() =>
      view1
        .text()
        .includes("Người khác vừa lưu bản đánh giá mới và đã tải lên bảng."),
    );
    assert.equal(view1.text().includes("Đã lưu đánh giá."), false);
    assert.equal(view1.text().includes("Hồ sơ tiếp theo"), false);
    assert.ok(view1.text().includes("Đã chấm"));
    const conflictAlert = view1.find(
      (n) =>
        n.type === "p" &&
        n.props.role === "alert" &&
        n
          .text()
          .includes("Người khác vừa lưu bản đánh giá mới và đã tải lên bảng."),
    );
    assert.ok(conflictAlert);
    assert.equal(conflictAlert.props.tabIndex, -1);
    assert.equal(globalThis.document.activeElement, conflictAlert);
  } finally {
    view1.unmount();
  }

  // 2. First save succeeds (savedCount becomes 1), then second save hits 409.
  let getCallsSecond = 0;
  let postCallsSecond = 0;
  const secondConflictSession = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        getCallsSecond += 1;
        return {
          response: { ok: true, status: 200 },
          data:
            getCallsSecond === 1 ? rev0 : getCallsSecond === 2 ? rev1 : rev2,
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        postCallsSecond += 1;
        if (postCallsSecond === 1) {
          return {
            response: { ok: true, status: 201 },
            data: { assessment: rev1.history[0], replayed: false },
          };
        }
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "ASSESSMENT_REVISION_CONFLICT",
            message: "Xung đột phiên bản.",
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view2 = mount(HarnessAssessmentPanel, {
    session: secondConflictSession,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: null,
    factsState: null,
    factsVersionNumber: null,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: HarnessReact.createElement(
      "button",
      { type: "button" },
      "Hồ sơ tiếp theo: Mẫu",
    ),
  });
  try {
    await view2.waitFor(() =>
      view2.find(
        (n) => n.type === "button" && n.text().includes("Lưu đánh giá"),
      ),
    );
    view2
      .find((n) => n.type === "button" && n.text().includes("Lưu đánh giá"))
      .props.onClick();
    await view2.waitFor(
      () =>
        view2.text().includes("Đã lưu đánh giá.") &&
        view2.text().includes("Hồ sơ tiếp theo: Mẫu"),
    );
    assert.equal(globalThis.document.activeElement?.text(), "Đã lưu đánh giá.");
    await view2.flush(); // the levels open again once the save has settled

    view2
      .find(
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 5",
      )
      .props.onClick();
    await view2.waitFor(() => view2.find((n) => n.type === "input"));
    view2
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "Sửa điểm lần 2" } });
    await view2.flush();
    view2
      .find((n) => n.type === "button" && n.text().includes("Lưu điểm đã sửa"))
      .props.onClick();
    await view2.waitFor(() =>
      view2
        .text()
        .includes("Người khác vừa lưu bản đánh giá mới và đã tải lên bảng."),
    );
    assert.equal(view2.text().includes("Đã lưu đánh giá."), false);
    assert.equal(view2.text().includes("Hồ sơ tiếp theo"), false);
    assert.ok(view2.text().includes("Đã chấm"));
    const conflictAlert = view2.find(
      (n) =>
        n.type === "p" &&
        n.props.role === "alert" &&
        n
          .text()
          .includes("Người khác vừa lưu bản đánh giá mới và đã tải lên bảng."),
    );
    assert.ok(conflictAlert);
    assert.equal(conflictAlert.props.tabIndex, -1);
    assert.equal(globalThis.document.activeElement, conflictAlert);
  } finally {
    view2.unmount();
  }
});

test("AssessmentPanel tells both save/conflict outcome and reload failure when reload fails after 201 or 409", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );

  // 1. POST 201 succeeds, but immediate GET reload fails with 503.
  let getCalls1 = 0;
  const sessionAfterSaveFail = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        getCalls1 += 1;
        if (getCalls1 === 1) {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 0,
              history: [],
              facts: [],
              reviewable_facts: 0,
            }),
          };
        }
        return {
          response: { ok: false, status: 503 },
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "Dịch vụ tạm gián đoạn.",
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 201 },
          data: {
            assessment: {
              ...sampleContext().history[0],
              id: "rev-1",
              revision: 1,
              reason: null,
              ratings: [
                {
                  criterion_key: "python",
                  level: null,
                  source: "staff",
                  evidence_confirmed: false,
                  override_reason: null,
                  evidence: [],
                },
                {
                  criterion_key: "sql",
                  level: null,
                  source: "staff",
                  evidence_confirmed: false,
                  override_reason: null,
                  evidence: [],
                },
              ],
            },
            replayed: false,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view1 = mount(HarnessAssessmentPanel, {
    session: sessionAfterSaveFail,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: null,
    factsState: null,
    factsVersionNumber: null,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  try {
    await view1.waitFor(() =>
      view1.find(
        (n) => n.type === "button" && n.text().includes("Lưu đánh giá"),
      ),
    );
    view1
      .find((n) => n.type === "button" && n.text().includes("Lưu đánh giá"))
      .props.onClick();
    await view1.waitFor(() =>
      view1.text().includes("chưa tải lại được dữ liệu mới"),
    );
    const statusText = view1
      .findAll((n) => n.props.role === "status")
      .map((n) => n.text())
      .join(" ");
    assert.ok(statusText.includes("Đã lưu đánh giá"));
    assert.ok(statusText.includes("chưa tải lại được dữ liệu mới"));
    assert.ok(view1.text().includes("Đã lưu đánh giá."));
  } finally {
    view1.unmount();
  }

  // 2. POST 409 conflict, and immediate GET reload fails with 503.
  let getCalls2 = 0;
  const sessionAfterConflictFail = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        getCalls2 += 1;
        if (getCalls2 === 1) {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 1,
              facts: [],
              reviewable_facts: 0,
            }),
          };
        }
        return {
          response: { ok: false, status: 503 },
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "Dịch vụ tạm gián đoạn.",
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "ASSESSMENT_REVISION_CONFLICT",
            message: "Xung đột phiên bản.",
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view2 = mount(HarnessAssessmentPanel, {
    session: sessionAfterConflictFail,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: null,
    factsState: null,
    factsVersionNumber: null,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  try {
    // Modify a criterion so the revision reason field and save button open.
    await view2.waitFor(() =>
      view2.find(
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 5",
      ),
    );
    view2
      .find(
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 5",
      )
      .props.onClick();
    await view2.waitFor(() => view2.find((n) => n.type === "input"));
    view2
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "Cập nhật điểm" } });
    await view2.flush();
    view2
      .find((n) => n.type === "button" && n.text().includes("Lưu điểm đã sửa"))
      .props.onClick();
    await view2.waitFor(() => view2.text().includes("nhưng chưa tải lại được"));
    assert.equal(view2.text().includes("đã tải lên bảng"), false);
    assert.equal(view2.find((n) => n.type === "input")?.props.value, "");
  } finally {
    view2.unmount();
  }
});

test("ReviewScreen in blind mode syncs FactsTab, TimelineSection, IntegrityTab, and shownFacts with the CV shown in BlindPane", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  const factsRequestedFor = [];
  const session = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
            constraints: { reason_characters: 500 },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-2",
                file_name: "cv-v2.pdf",
                version_number: 2,
                page_count: 2,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
              {
                id: "doc-1",
                file_name: "cv-v1.pdf",
                version_number: 1,
                page_count: 1,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
            ],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            job: null,
            busy: null,
            proposal: {
              id: "prop-v1",
              job_id: "job-v1",
              rubric_definition_id: RUBRIC_1,
              created_at: "2026-12-10T10:00:00+07:00",
              rejected_quotes: 0,
              source: {
                document_id: "doc-1",
                version_number: 1,
                state: "replaced",
              },
              summary_vi: "",
              verify_items_vi: [],
              interview_questions_vi: [],
              criteria: [],
            },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            facts: [],
            reviewable_facts: 0,
          }),
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/blind-pages") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "ready",
            document_id: "doc-2",
            version_number: 2,
            marker: "[đã ẩn]",
            pages: [{ page: 1, text: "Bản chữ CV phiên bản 2: Rust và Go" }],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "ready",
            document_id: "doc-2",
            version_number: 2,
            version: "tl-v1",
            as_of: { year: 2026, month: 12 },
            work_months: 12,
            omitted: 0,
            notes_omitted: 0,
            spans: [
              {
                kind: "work",
                start: { year: 2025, month: 1 },
                end: { year: 2025, month: 12 },
                open_ended: false,
                approximate: false,
                quote: "2025: Kỹ sư hệ thống bản 2",
                page: 1,
              },
            ],
            notes: [],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "ready",
            document_id: "doc-2",
            version_number: 2,
            version: "ig-v1",
            items: [
              {
                code: "KEYWORD_STUFFING",
                page: 1,
                detail: "Nên xem lại phần liệt kê kỹ năng.",
                excerpt: "Rust Rust Rust",
              },
            ],
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        const docId = options.params.path.document_id;
        factsRequestedFor.push(docId);
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: docId,
            version_number: docId === "doc-2" ? 2 : 1,
            facts: [
              {
                item: 1,
                assertion: {
                  section: "work",
                  kind: "job_text",
                  polarity: "asserted",
                  locator: {
                    namespace: "candidate_pdf",
                    content_digest: "d",
                    page: 1,
                    start: 0,
                    end: 24,
                    quote_digest: "q",
                  },
                  quote:
                    docId === "doc-2"
                      ? "Kinh nghiệm Rust bản 2"
                      : "Kinh nghiệm PHP bản 1",
                  alias: docId === "doc-2" ? "Rust" : "PHP",
                  quantity: null,
                  period: null,
                  normalized_value: null,
                },
                history: [],
              },
            ],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  setHarnessBlind(true);
  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Bản chữ CV phiên bản 2") &&
        view.text().includes("Kinh nghiệm Rust bản 2") &&
        view.text().includes("Thời gian đi làm theo các mốc trong CV") &&
        view.text().includes("Rust Rust Rust") &&
        view.find(
          (n) =>
            n.props.role === "tab" &&
            n.text().includes("Thông tin trong CV (1)"),
        ) !== null,
    );
    assert.ok(factsRequestedFor.includes("doc-2"));
    assert.equal(
      factsRequestedFor.includes("doc-1"),
      false,
      "blind mode must load facts for doc-2 (shown by BlindPane), not AI's older doc-1",
    );
    assert.equal(view.text().includes("Kinh nghiệm PHP bản 1"), false);
    assert.equal(
      view.text().includes("khác bản đang xem"),
      false,
      "TimelineSection and IntegrityTab must agree with BlindPane's doc-2",
    );
  } finally {
    view.unmount();
    setHarnessBlind(false);
  }
});

test("blind mode shows the CV version the reader opened", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { BlindPane: HarnessBlindPane } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  const blindRequests = [];
  const session = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
            constraints: { reason_characters: 500 },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-2",
                file_name: "cv-v2.pdf",
                version_number: 2,
                page_count: 1,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
              {
                id: "doc-1",
                file_name: "cv-v1.pdf",
                version_number: 1,
                page_count: 1,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
            ],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            job: null,
            busy: null,
            proposal: {
              id: "prop-v2",
              job_id: "job-v2",
              rubric_definition_id: RUBRIC_1,
              created_at: "2026-12-10T10:00:00+07:00",
              rejected_quotes: 0,
              source: {
                document_id: "doc-2",
                version_number: 2,
                state: "current",
              },
              summary_vi: "",
              verify_items_vi: [],
              interview_questions_vi: [],
              criteria: [],
            },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            facts: [],
            reviewable_facts: 1,
          }),
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/blind-pages") {
        blindRequests.push(options?.params?.query);
        const docId = options?.params?.query?.document_id ?? "doc-2";
        if (docId === "doc-1") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "ready",
              document_id: "doc-1",
              version_number: 1,
              marker: "[đã ẩn]",
              pages: [
                {
                  page: 1,
                  text: "Bản chữ CV phiên bản 1: Kinh nghiệm PHP bản 1 tại Công ty A",
                },
              ],
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "ready",
            document_id: "doc-2",
            version_number: 2,
            marker: "[đã ẩn]",
            pages: [
              {
                page: 1,
                text: "Bản chữ CV phiên bản 2: Kinh nghiệm Rust bản 2 tại Công ty B",
              },
            ],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "tl-v1",
            as_of: { year: 2026, month: 12 },
            work_months: 0,
            omitted: 0,
            notes_omitted: 0,
            spans: [],
            notes: [],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "ig-v1",
            items: [],
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        const docId = options.params.path.document_id;
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: docId,
            version_number: docId === "doc-2" ? 2 : 1,
            facts:
              docId === "doc-1"
                ? [
                    {
                      item: 1,
                      assertion: {
                        section: "work",
                        kind: "job_text",
                        polarity: "asserted",
                        locator: {
                          namespace: "candidate_pdf",
                          content_digest: "d",
                          page: 1,
                          start: 0,
                          end: 21,
                          quote_digest: "q",
                        },
                        quote: "Kinh nghiệm PHP bản 1",
                        alias: "PHP",
                        quantity: null,
                        period: null,
                        normalized_value: null,
                      },
                      history: [],
                    },
                  ]
                : [],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  setHarnessBlind(true);
  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Phiên bản 2") &&
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Mở CV bản 1",
        ) !== null,
    );
    assert.equal(blindRequests.at(-1), undefined);

    view
      .find((n) => n.type === "button" && n.text().trim() === "Mở CV bản 1")
      .props.onClick();
    await view.flush();

    await view.waitFor(
      () =>
        view.text().includes("Phiên bản 1") &&
        view.text().includes("Bản chữ CV phiên bản 1") &&
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang 1",
        ) !== null,
    );
    assert.equal(blindRequests.at(-1)?.document_id, "doc-1");
    assert.ok(view.text().includes("Phiên bản 1"));
    assert.ok(view.text().includes("Bản chữ CV phiên bản 1"));
    assert.equal(view.text().includes("Bản chữ CV phiên bản 2"), false);
    const aiNote =
      "Đề xuất AI gần nhất đọc phiên bản 2, không phải bản đang xem.";
    assert.ok(view.text().includes(aiNote));
    assert.equal(view.text().includes("Đây là bản CV hiện tại"), false);

    view
      .find((n) => n.type === "button" && n.text().trim() === "Trang 1")
      .props.onClick();
    await view.flush();

    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.type === "mark" &&
            String(n.props.className ?? "").includes("blind-quote"),
        ) !== null,
    );
    const quoteMark = view.find(
      (n) =>
        n.type === "mark" &&
        String(n.props.className ?? "").includes("blind-quote"),
    );
    assert.equal(quoteMark?.text(), "Kinh nghiệm PHP bản 1");
    assert.equal(
      view.text().includes("Trích dẫn thuộc phiên bản CV khác bản đang xem."),
      false,
    );
  } finally {
    view.unmount();
  }

  const unavailableQueries = [];
  const unavailableSession = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/blind-pages") {
        unavailableQueries.push(options?.params?.query);
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            marker: "[đã ẩn]",
            pages: [],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const pickedView = mount(HarnessBlindPane, {
    session: unavailableSession,
    applicationId: APP_1,
    requestedId: "doc-1",
    refreshKey: 0,
    documentId: null,
    page: 1,
    jump: 0,
    quote: null,
    aiSource: null,
    clearQuote() {},
  });
  try {
    await pickedView.waitFor(() =>
      pickedView.text().includes("Chưa có bản chữ của CV"),
    );
    assert.equal(unavailableQueries.at(-1)?.document_id, "doc-1");
    assert.ok(pickedView.text().includes("Bản CV này chưa được đọc"));
    assert.equal(pickedView.text().includes("CV hiện tại"), false);
  } finally {
    pickedView.unmount();
    setHarnessBlind(false);
  }
});

test("blind mode switches to another openable CV on citation click and keeps notice for unopenable CV", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  const doc1Fact = {
    review_id: "rev-doc-1",
    document_id: "doc-1",
    version_number: 1,
    page: 1,
    quote: "Kinh nghiệm PHP bản 1",
    value: null,
    kind: "job_text",
    decision: "confirmed",
    alias: null,
  };
  const doc2Fact = {
    review_id: "rev-doc-2",
    document_id: "doc-2",
    version_number: 2,
    page: 1,
    quote: "Kinh nghiệm Rust bản 2",
    value: null,
    kind: "job_text",
    decision: "confirmed",
    alias: null,
  };
  const removedFact = {
    review_id: "rev-removed",
    document_id: "doc-removed",
    version_number: 1,
    page: 1,
    quote: "Trích dẫn bản đã gỡ",
    value: null,
    kind: "job_text",
    decision: "confirmed",
    alias: null,
  };

  const blindRequests = [];
  const session = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
            constraints: { reason_characters: 500 },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-2",
                file_name: "cv-v2.pdf",
                version_number: 2,
                page_count: 1,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
              {
                id: "doc-1",
                file_name: "cv-v1.pdf",
                version_number: 1,
                page_count: 1,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
            ],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, busy: null, proposal: null },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const base = sampleContext({
          application_id: APP_1,
          facts: [doc1Fact, doc2Fact, removedFact],
          reviewable_facts: 0,
        });
        base.history[0].ratings[0].evidence = [doc1Fact, doc2Fact, removedFact];
        return { response: { ok: true, status: 200 }, data: base };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/blind-pages") {
        blindRequests.push(options?.params?.query);
        const docId = options?.params?.query?.document_id ?? "doc-2";
        if (docId === "doc-1") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "ready",
              document_id: "doc-1",
              version_number: 1,
              marker: "[đã ẩn]",
              pages: [
                {
                  page: 1,
                  text: "Bản chữ CV phiên bản 1: Kinh nghiệm PHP bản 1 tại Công ty A",
                },
              ],
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "ready",
            document_id: "doc-2",
            version_number: 2,
            marker: "[đã ẩn]",
            pages: [
              {
                page: 1,
                text: "Bản chữ CV phiên bản 2: Kinh nghiệm Rust bản 2 tại Công ty B",
              },
            ],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "tl-v1",
            as_of: { year: 2026, month: 12 },
            work_months: 0,
            omitted: 0,
            notes_omitted: 0,
            spans: [],
            notes: [],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "ig-v1",
            items: [],
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        const docId = options.params.path.document_id;
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: docId,
            version_number: docId === "doc-2" ? 2 : 1,
            facts: [],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const findChip = (root, snippet) =>
    root.find(
      (n) =>
        n.type === "button" &&
        String(n.props["aria-label"] ?? "").includes(snippet),
    );
  const findMark = (root) =>
    root.find(
      (n) =>
        n.type === "mark" &&
        String(n.props.className ?? "").includes("blind-quote"),
    );

  setHarnessBlind(true);
  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Phiên bản 2") &&
        findChip(view, "Kinh nghiệm PHP bản 1") !== null &&
        findChip(view, "Kinh nghiệm Rust bản 2") !== null &&
        findChip(view, "Trích dẫn bản đã gỡ") !== null,
    );

    // Citation of another openable version (doc-1) switches the blind pane to doc-1 and marks it.
    findChip(view, "Kinh nghiệm PHP bản 1").props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("Phiên bản 1") &&
        findMark(view)?.text() === "Kinh nghiệm PHP bản 1",
    );
    assert.equal(blindRequests.at(-1)?.document_id, "doc-1");
    assert.equal(
      view.text().includes("Trích dẫn thuộc phiên bản CV khác bản đang xem."),
      false,
    );

    // Citation of the newest openable version (doc-2) switches back to doc-2 and marks it.
    findChip(view, "Kinh nghiệm Rust bản 2").props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("Phiên bản 2") &&
        findMark(view)?.text() === "Kinh nghiệm Rust bản 2",
    );
    assert.equal(blindRequests.at(-1)?.document_id, "doc-2");
    assert.equal(
      view.text().includes("Trích dẫn thuộc phiên bản CV khác bản đang xem."),
      false,
    );

    // Clicking a citation of the already-shown version does not refetch blind-pages.
    const countBeforeSame = blindRequests.length;
    findChip(view, "Kinh nghiệm Rust bản 2").props.onClick();
    await view.flush();
    assert.equal(blindRequests.length, countBeforeSame);

    // Citation of an unopenable CV keeps the shown CV and displays the other-version notice.
    const otherVersion = "Trích dẫn thuộc phiên bản CV khác bản đang xem.";
    findChip(view, "Trích dẫn bản đã gỡ").props.onClick();
    await view.flush();
    await view.waitFor(() => view.text().includes(otherVersion));
    assert.equal(blindRequests.length, countBeforeSame);
    assert.ok(view.text().includes("Phiên bản 2"));
    assert.equal(findMark(view), null);
  } finally {
    view.unmount();
    setHarnessBlind(false);
  }
});

test("BlindPane unavailable state points to tab Thông tin trong CV instead of tab Dữ kiện", async () => {
  const { BlindPane: HarnessBlindPane } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/blind-pages") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            marker: "[đã ẩn]",
            pages: [],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const view = mount(HarnessBlindPane, {
    session,
    applicationId: APP_1,
    requestedId: null,
    refreshKey: 0,
    documentId: null,
    page: 1,
    jump: 0,
    quote: null,
    aiSource: null,
    clearQuote() {},
  });
  try {
    await view.waitFor(() => view.text().includes("Chưa có bản chữ của CV"));
    assert.ok(view.text().includes("tab Thông tin trong CV."));
    assert.ok(view.text().includes("Hiện lại tên ứng viên"));
    assert.equal(view.text().includes("chấm ẩn danh"), false);
    assert.equal(view.text().includes("tab Dữ kiện"), false);
  } finally {
    view.unmount();
  }
});

test("ReviewScreen distinguishes 500/503 service errors (with Retry) from 403/404 errors (without Retry)", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );

  // 1. A service error says so and can be tried again.
  let appAttempts = 0;
  const outageSession = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: outageSession.identity(),
            permissions: ["candidate.read", "candidate.write"],
            constraints: { reason_characters: 500 },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        appAttempts += 1;
        if (appAttempts === 1) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "SERVICE_UNAVAILABLE" },
          };
        }
        return {
          response: { ok: false, status: 500 },
          error: {},
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const outageView = mount(HarnessReviewScreen, {
    session: outageSession,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  try {
    await outageView.waitFor(() =>
      outageView.text().includes("Chưa đọc được hồ sơ ứng tuyển."),
    );
    assert.equal(
      outageView
        .text()
        .includes(
          "Không tìm thấy hồ sơ ứng tuyển này hoặc bạn không có quyền xem.",
        ),
      false,
    );
    const retryBtn = outageView.find(
      (n) => n.type === "button" && n.text().includes("Thử lại"),
    );
    assert.ok(retryBtn, "503 service error must show Thử lại button");

    retryBtn.props.onClick();
    await outageView.waitFor(
      () =>
        appAttempts === 2 &&
        outageView.text().includes("Chưa đọc được hồ sơ ứng tuyển."),
    );
    assert.ok(
      outageView.find(
        (n) => n.type === "button" && n.text().includes("Thử lại"),
      ),
      "500 service error must also show Thử lại button",
    );
  } finally {
    outageView.unmount();
  }

  // 2. 403 and 404 show missing/forbidden message and NO Retry button.
  for (const status of [403, 404]) {
    const deniedSession = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: deniedSession.identity(),
              permissions: ["candidate.read", "candidate.write"],
              constraints: { reason_characters: 500 },
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return {
            response: { ok: false, status },
            error: { code: "DENIED", message: "Từ chối." },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const deniedView = mount(HarnessReviewScreen, {
      session: deniedSession,
      applicationId: APP_1,
      openReview: () => {},
      blocked: false,
    });
    try {
      await deniedView.waitFor(() =>
        deniedView
          .text()
          .includes(
            "Không tìm thấy hồ sơ ứng tuyển này hoặc bạn không có quyền xem.",
          ),
      );
      assert.equal(
        deniedView.find(
          (n) => n.type === "button" && n.text().includes("Thử lại"),
        ),
        null,
        `${String(status)} must not offer Thử lại button`,
      );
    } finally {
      deniedView.unmount();
    }
  }
});

test("ReportRepository.csv forwards AbortSignal and rethrows abort errors without wrapping", async () => {
  const { ReportRepository: HarnessReportRepository, ReportRequestError } =
    loadTsxModule("packages/api-client/src/report.ts");
  const seen = [];
  const abortError = new DOMException("Aborted", "AbortError");
  let mode = "ok";
  const session = {
    client: () => ({
      GET: async (apiPath, options) => {
        seen.push({ apiPath, options });
        if (mode === "abort") throw abortError;
        if (mode === "network") throw new TypeError("Failed to fetch");
        return {
          response: {
            ok: true,
            status: 200,
            headers: new Headers({
              "Content-Disposition": 'attachment; filename="company-a.csv"',
            }),
          },
          data: new Blob(["a,b\n"]),
        };
      },
    }),
  };
  const repo = new HarnessReportRepository(session);
  const scope = { companyId: "comp-a", positionId: null };

  const okResult = await repo.csv(scope);
  assert.equal(okResult.fileName, "company-a.csv");
  assert.equal(seen[0].apiPath, "/staff/v1/reports/applications.csv");
  assert.equal(seen[0].options.parseAs, "blob");
  assert.equal(seen[0].options.signal, null);

  mode = "abort";
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => repo.csv(scope, "total_desc", controller.signal),
    (err) => err === abortError && !(err instanceof ReportRequestError),
  );
  assert.equal(seen[1].options.signal, controller.signal);

  mode = "network";
  const liveController = new AbortController();
  await assert.rejects(
    () => repo.csv(scope, "total_desc", liveController.signal),
    (err) =>
      err instanceof ReportRequestError &&
      err.status === 0 &&
      err.code === "REPORT_CONNECTION_LOST",
  );
  assert.equal(seen[2].options.signal, liveController.signal);
});

test("ReportRepository.csv passes LARGE_OPERATION_TIMEOUT_MS exceeding the server statement timeout", async () => {
  const { ReportRepository: HarnessReportRepository } = loadTsxModule(
    "packages/api-client/src/report.ts",
  );
  const { LARGE_OPERATION_TIMEOUT_MS } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const [, limit] = /LARGE_OPERATION_TIMEOUT_MS = ([\d_]+)/u.exec(
    readFileSync(
      path.join(REPO_ROOT, "apps/api/src/cv_api/time_limits.py"),
      "utf8",
    ),
  );
  const serverLimit = Number(limit.replaceAll("_", ""));
  const seenOptions = [];
  const session = {
    client: (options) => {
      seenOptions.push(options);
      return {
        GET: async () => ({
          response: {
            ok: true,
            status: 200,
            headers: new Headers({
              "Content-Disposition": 'attachment; filename="company-a.csv"',
            }),
          },
          data: new Blob(["a,b\n"]),
        }),
      };
    },
  };
  const repo = new HarnessReportRepository(session);
  const result = await repo.csv({ companyId: "comp-a", positionId: null });
  assert.equal(result.fileName, "company-a.csv");
  assert.equal(seenOptions.length, 1);
  assert.equal(seenOptions[0]?.timeoutMs, LARGE_OPERATION_TIMEOUT_MS);
  assert.ok(seenOptions[0].timeoutMs > serverLimit);
});

test("ReportsPage clears stale CSV status on filter change and aborts pending CSV exports on filter change or unmount", async () => {
  const { ReportsPage: HarnessReportsPage } = loadTsxModule(
    "apps/desktop/src/reports/page.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const COMP_A = "comp-a";
  const COMP_B = "comp-b";
  const POS_A1 = "pos-a1";
  const csvCalls = [];
  let csvHandler = async () => ({
    response: {
      ok: true,
      status: 200,
      headers: new Headers({
        "Content-Disposition": 'attachment; filename="cong-ty-a.csv"',
      }),
    },
    data: new Blob(["id\n1\n"]),
  });

  const session = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              { id: COMP_A, name: "Công ty A" },
              { id: COMP_B, name: "Công ty B" },
            ],
            next_after: null,
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        const companyId = options?.params?.path?.company_id;
        return {
          response: { ok: true, status: 200 },
          data: {
            items:
              companyId === COMP_A ? [{ id: POS_A1, title: "Vị trí A1" }] : [],
            next_after: null,
          },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: options?.params?.path?.position_id ?? POS_A1,
            readiness: { rubric_id: null },
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        const query = options?.params?.query ?? {};
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            filter: {
              company_id: query.company_id ?? null,
              company_name: null,
              position_id: query.position_id ?? null,
              position_title: null,
            },
            applications: 0,
            rubric_versions: [],
            stages: {
              received: 0,
              evaluating: 0,
              interview: 0,
              hired: 0,
              not_continuing: 0,
            },
            assessments: {
              scored: 0,
              not_assessed: 0,
              total_unknown: 0,
              ai_assisted: 0,
            },
            recommendations: { tot: 0, xem_xet: 0, pending: 0, loai: 0 },
            mandatory: { pass: 0, fail: 0, unknown: 0, not_required: 0 },
            ai_jobs: {
              completed: 0,
              queued: 0,
              running: 0,
              none: 0,
              failed: 0,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: [],
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications.csv") {
        csvCalls.push({
          query: options?.params?.query ?? {},
          signal: options?.signal ?? null,
        });
        return csvHandler(options);
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  clearScreenMemory();
  const view = mount(HarnessReportsPage, { session, blocked: false });
  const createdUrls = [];
  const clickedDownloads = [];
  const prevCreateElement = globalThis.document.createElement;
  const prevBody = globalThis.document.body;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  globalThis.document.createElement = (tag) => ({
    tag,
    href: "",
    download: "",
    click() {
      clickedDownloads.push({ href: this.href, download: this.download });
    },
    remove() {},
  });
  globalThis.document.body = { append() {} };
  URL.createObjectURL = () => {
    const url = `blob:test-csv-${String(createdUrls.length + 1)}`;
    createdUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = () => {};

  const csvButton = () =>
    view.find(
      (n) => n.type === "button" && n.text().includes("Tải bảng Excel (.csv)"),
    );
  const option = (value) =>
    view.find(
      (n) => n.props.role === "option" && n.props["data-value"] === value,
    );

  try {
    await view.waitFor(
      () =>
        option(COMP_A) !== null &&
        csvButton() !== null &&
        !csvButton().props.disabled,
    );

    // Select Company A and wait for its positions and report data.
    option(COMP_A).props.onClick();
    await view.waitFor(
      () =>
        option(POS_A1) !== null &&
        csvButton() !== null &&
        !csvButton().props.disabled,
    );

    // 1a. Completed CSV status clears when the Position filter changes.
    csvButton().props.onClick();
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "Đã lưu cong-ty-a.csv vào thư mục Tải xuống. Mở bằng Excel để xem.",
        ),
    );
    assert.equal(clickedDownloads.length, 1);
    assert.equal(clickedDownloads[0].download, "cong-ty-a.csv");
    await new Promise((resolve) => setTimeout(resolve, 0));

    option(POS_A1).props.onClick();
    await view.waitFor(
      () =>
        !view.text().includes("cong-ty-a.csv") &&
        csvButton() !== null &&
        !csvButton().props.disabled,
    );
    assert.equal(view.text().includes("Đã lưu"), false);

    // 1b. Failed CSV 409 error clears when the Company filter changes.
    csvHandler = async () => ({
      response: { ok: false, status: 409, headers: new Headers() },
      error: {
        code: "REPORT_CSV_TOO_LARGE",
        message: "Vượt quá 5.000 hồ sơ trong phạm vi.",
      },
    });
    csvButton().props.onClick();
    await view.waitFor(() =>
      view.text().includes("Vượt quá 5.000 hồ sơ trong phạm vi."),
    );

    option(COMP_B).props.onClick();
    await view.waitFor(
      () =>
        !view.text().includes("Vượt quá 5.000 hồ sơ trong phạm vi.") &&
        csvButton() !== null &&
        !csvButton().props.disabled,
    );
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );

    // 2a. Pending CSV aborts on filter change; late resolve neither downloads nor shows notice.
    let resolveStale;
    csvHandler = () =>
      new Promise((resolve) => {
        resolveStale = resolve;
      });
    csvButton().props.onClick();
    await view.waitFor(
      () => csvCalls.length === 3 && view.text().includes("Đang tạo tệp…"),
    );
    const staleSignal = csvCalls[2].signal;
    assert.ok(staleSignal);
    assert.equal(staleSignal.aborted, false);

    option(COMP_A).props.onClick();
    await view.waitFor(
      () =>
        staleSignal.aborted &&
        csvButton() !== null &&
        !csvButton().props.disabled,
    );
    resolveStale({
      response: {
        ok: true,
        status: 200,
        headers: new Headers({
          "Content-Disposition": 'attachment; filename="stale-b.csv"',
        }),
      },
      data: new Blob(["stale\n"]),
    });
    await view.flush();
    assert.equal(clickedDownloads.length, 1);
    assert.equal(createdUrls.length, 1);
    assert.equal(view.text().includes("stale-b.csv"), false);
    assert.equal(view.text().includes("Đã lưu"), false);

    // 2b. Late abort rejection after filter change does not render a spurious error alert.
    let rejectStale;
    csvHandler = () =>
      new Promise((_, reject) => {
        rejectStale = reject;
      });
    csvButton().props.onClick();
    await view.waitFor(
      () => csvCalls.length === 4 && view.text().includes("Đang tạo tệp…"),
    );
    const rejectedSignal = csvCalls[3].signal;
    assert.ok(rejectedSignal);
    assert.equal(rejectedSignal.aborted, false);

    option(COMP_B).props.onClick();
    await view.waitFor(
      () =>
        rejectedSignal.aborted &&
        csvButton() !== null &&
        !csvButton().props.disabled,
    );
    rejectStale(new DOMException("Aborted", "AbortError"));
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );

    // 3. Unmounting while CSV is pending aborts it and ignores any late resolution.
    let resolveAfterUnmount;
    csvHandler = () =>
      new Promise((resolve) => {
        resolveAfterUnmount = resolve;
      });
    csvButton().props.onClick();
    await view.waitFor(
      () => csvCalls.length === 5 && view.text().includes("Đang tạo tệp…"),
    );
    const unmountSignal = csvCalls[4].signal;
    assert.ok(unmountSignal);
    assert.equal(unmountSignal.aborted, false);

    view.unmount();
    assert.equal(unmountSignal.aborted, true);

    resolveAfterUnmount({
      response: {
        ok: true,
        status: 200,
        headers: new Headers({
          "Content-Disposition": 'attachment; filename="after-unmount.csv"',
        }),
      },
      data: new Blob(["late\n"]),
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(clickedDownloads.length, 1);
    assert.equal(createdUrls.length, 1);
  } finally {
    if (globalThis.document) {
      globalThis.document.createElement = prevCreateElement;
      globalThis.document.body = prevBody;
    }
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("ReportsPage resets a remembered scope when the server returns 404 REPORT_FILTER_NOT_FOUND", async () => {
  const { ReportsPage: HarnessReportsPage } = loadTsxModule(
    "apps/desktop/src/reports/page.tsx",
  );
  const { clearScreenMemory, rememberScreen } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const summaryQueries = [];
  const rowQueries = [];
  const session = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [{ id: "comp-1", name: "Công ty Mẫu Phương Đông" }],
            next_after: null,
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: false, status: 404 },
          error: { code: "COMPANY_NOT_FOUND", message: "Không tìm thấy." },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        const query = options?.params?.query ?? {};
        summaryQueries.push({ ...query });
        if (query.company_id === "comp-deleted") {
          return {
            response: { ok: false, status: 404 },
            error: {
              code: "REPORT_FILTER_NOT_FOUND",
              message:
                "Không tìm thấy công ty hoặc vị trí trong phạm vi được phép.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            filter: {
              company_id: null,
              company_name: null,
              position_id: null,
              position_title: null,
            },
            applications: 1,
            rubric_versions: [2],
            stages: {
              received: 0,
              evaluating: 1,
              interview: 0,
              hired: 0,
              not_continuing: 0,
            },
            assessments: {
              scored: 1,
              not_assessed: 0,
              total_unknown: 0,
              ai_assisted: 1,
            },
            recommendations: { tot: 1, xem_xet: 0, pending: 0, loai: 0 },
            mandatory: { pass: 1, fail: 0, unknown: 0, not_required: 0 },
            ai_jobs: {
              completed: 1,
              queued: 0,
              running: 0,
              none: 0,
              failed: 0,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        const query = options?.params?.query ?? {};
        rowQueries.push({ ...query });
        if (query.company_id === "comp-deleted") {
          return {
            response: { ok: false, status: 404 },
            error: {
              code: "REPORT_FILTER_NOT_FOUND",
              message:
                "Không tìm thấy công ty hoặc vị trí trong phạm vi được phép.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: [sampleRow()],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const resetMsg = "Công ty hoặc vị trí đang lọc không còn; đang hiện tất cả.";
  clearScreenMemory();
  rememberScreen(session, "reports.scope", {
    companyId: "comp-deleted",
    positionId: null,
  });
  const view = mount(HarnessReportsPage, { session, blocked: false });
  let view2 = null;
  try {
    await view.waitFor(
      () => view.text().includes(resetMsg) && view.text().includes(REAL_NAME),
    );
    assert.equal(summaryQueries[0].company_id, "comp-deleted");
    assert.equal(summaryQueries.at(-1).company_id, undefined);
    assert.equal(summaryQueries.at(-1).position_id, undefined);
    assert.equal(rowQueries.at(-1).company_id, undefined);
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
    assert.ok(
      view
        .findAll((n) => n.props.role === "status")
        .some((n) => n.text().includes(resetMsg)),
    );

    // Remounting sends the unfiltered request immediately (deleted scope was cleared).
    view.unmount();
    summaryQueries.length = 0;
    view2 = mount(HarnessReportsPage, { session, blocked: false });
    await view2.waitFor(
      () => summaryQueries.length >= 1 && view2.text().includes(REAL_NAME),
    );
    assert.equal(summaryQueries[0].company_id, undefined);
  } finally {
    view.unmount();
    view2?.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("ReportsPage retries failed company and position filters when retrying a failed report", async () => {
  const { ReportsPage: HarnessReportsPage } = loadTsxModule(
    "apps/desktop/src/reports/page.tsx",
  );
  const { clearScreenMemory, rememberScreen } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  let failAll = true;
  let companyCalls = 0;
  let positionCalls = 0;
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies") {
        companyCalls += 1;
        if (failAll) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "UNAVAILABLE", message: "Tạm gián đoạn." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              { id: "comp-1", name: "Công ty A" },
              { id: "comp-2", name: "Công ty B" },
            ],
            next_after: null,
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        positionCalls += 1;
        if (failAll) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "UNAVAILABLE", message: "Tạm gián đoạn." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              { id: "pos-1", title: "Kỹ sư Backend" },
              { id: "pos-2", title: "Chuyên viên QA" },
            ],
            next_after: null,
          },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        if (failAll) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "REPORT_UNAVAILABLE", message: "Tạm gián đoạn." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            filter: {
              company_id: "comp-1",
              company_name: "Công ty A",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
            },
            applications: 1,
            rubric_versions: [2],
            stages: {
              received: 0,
              evaluating: 1,
              interview: 0,
              hired: 0,
              not_continuing: 0,
            },
            assessments: {
              scored: 1,
              not_assessed: 0,
              total_unknown: 0,
              ai_assisted: 1,
            },
            recommendations: { tot: 1, xem_xet: 0, pending: 0, loai: 0 },
            mandatory: { pass: 1, fail: 0, unknown: 0, not_required: 0 },
            ai_jobs: {
              completed: 1,
              queued: 0,
              running: 0,
              none: 0,
              failed: 0,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        if (failAll) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "REPORT_UNAVAILABLE", message: "Tạm gián đoạn." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: [sampleRow()],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  clearScreenMemory();
  rememberScreen(session, "reports.scope", {
    companyId: "comp-1",
    positionId: "pos-1",
  });
  const view = mount(HarnessReportsPage, { session, blocked: false });
  try {
    await view.waitFor(
      () =>
        companyCalls === 1 &&
        positionCalls === 1 &&
        view.find((n) => n.props.role === "alert") !== null,
    );

    failAll = false;
    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Thử lại",
    );
    assert.ok(retryBtn);
    retryBtn.props.onClick();
    await view.flush();

    await view.waitFor(
      () =>
        companyCalls === 2 &&
        positionCalls === 2 &&
        view.text().includes("Công ty B") &&
        view.text().includes("Chuyên viên QA"),
    );
    const optionValues = view
      .findAll((n) => n.props.role === "option")
      .map((n) => n.props["data-value"]);
    assert.ok(optionValues.includes("comp-1"));
    assert.ok(optionValues.includes("comp-2"));
    assert.ok(optionValues.includes("pos-1"));
    assert.ok(optionValues.includes("pos-2"));
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("ReportsPage shows filter alert with retry and fallback scope labels when only filter endpoints fail", async () => {
  const { ReportsPage: HarnessReportsPage } = loadTsxModule(
    "apps/desktop/src/reports/page.tsx",
  );
  const { clearScreenMemory, rememberScreen } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  let filtersFail = true;
  let companyCalls = 0;
  let positionCalls = 0;
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies") {
        companyCalls += 1;
        if (filtersFail) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "UNAVAILABLE", message: "Tạm gián đoạn." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              { id: "comp-1", name: "Công ty A" },
              { id: "comp-2", name: "Công ty B" },
            ],
            next_after: null,
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        positionCalls += 1;
        if (filtersFail) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "UNAVAILABLE", message: "Tạm gián đoạn." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              { id: "pos-1", title: "Kỹ sư Backend" },
              { id: "pos-2", title: "Chuyên viên QA" },
            ],
            next_after: null,
          },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            filter: {
              company_id: "comp-1",
              company_name: "Công ty A",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
            },
            applications: 1,
            rubric_versions: [2],
            stages: {
              received: 0,
              evaluating: 1,
              interview: 0,
              hired: 0,
              not_continuing: 0,
            },
            assessments: {
              scored: 1,
              not_assessed: 0,
              total_unknown: 0,
              ai_assisted: 1,
            },
            recommendations: { tot: 1, xem_xet: 0, pending: 0, loai: 0 },
            mandatory: { pass: 1, fail: 0, unknown: 0, not_required: 0 },
            ai_jobs: {
              completed: 1,
              queued: 0,
              running: 0,
              none: 0,
              failed: 0,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: [sampleRow()],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  clearScreenMemory();
  rememberScreen(session, "reports.scope", {
    companyId: "comp-1",
    positionId: "pos-1",
  });
  const view = mount(HarnessReportsPage, { session, blocked: false });
  try {
    await view.waitFor(
      () =>
        view.text().includes(REAL_NAME) &&
        view.find((n) => n.props.role === "alert") !== null,
    );
    const fallbackCompany = view.find(
      (n) => n.props.role === "option" && n.props["data-value"] === "comp-1",
    );
    const fallbackPosition = view.find(
      (n) => n.props.role === "option" && n.props["data-value"] === "pos-1",
    );
    assert.equal(fallbackCompany?.text(), "Công ty A");
    assert.equal(fallbackPosition?.text(), "Kỹ sư Backend");

    filtersFail = false;
    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Thử lại",
    );
    assert.ok(retryBtn);
    retryBtn.props.onClick();
    await view.flush();

    await view.waitFor(
      () =>
        companyCalls === 2 &&
        positionCalls === 2 &&
        view.find((n) => n.props.role === "alert") === null,
    );
    const optionValues = view
      .findAll((n) => n.props.role === "option")
      .map((n) => n.props["data-value"]);
    assert.ok(optionValues.includes("comp-1"));
    assert.ok(optionValues.includes("comp-2"));
    assert.ok(optionValues.includes("pos-1"));
    assert.ok(optionValues.includes("pos-2"));
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("ReportsPage filter retry keeps alert and keyboard focus while reloading or failing again, then moves focus to the company filter on success", async () => {
  const { ReportsPage: HarnessReportsPage } = loadTsxModule(
    "apps/desktop/src/reports/page.tsx",
  );
  const { clearScreenMemory, rememberScreen } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };
  let filtersFail = true;
  let companyCalls = 0;
  let positionCalls = 0;
  let pendingCompanies = null;
  let pendingPositions = null;
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies") {
        companyCalls += 1;
        if (pendingCompanies) await pendingCompanies.promise;
        if (filtersFail) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "UNAVAILABLE", message: "Tạm gián đoạn." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              { id: "comp-1", name: "Công ty A" },
              { id: "comp-2", name: "Công ty B" },
            ],
            next_after: null,
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        positionCalls += 1;
        if (pendingPositions) await pendingPositions.promise;
        if (filtersFail) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "UNAVAILABLE", message: "Tạm gián đoạn." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              { id: "pos-1", title: "Kỹ sư Backend" },
              { id: "pos-2", title: "Chuyên viên QA" },
            ],
            next_after: null,
          },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            filter: {
              company_id: "comp-1",
              company_name: "Công ty A",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
            },
            applications: 1,
            rubric_versions: [2],
            stages: {
              received: 0,
              evaluating: 1,
              interview: 0,
              hired: 0,
              not_continuing: 0,
            },
            assessments: {
              scored: 1,
              not_assessed: 0,
              total_unknown: 0,
              ai_assisted: 1,
            },
            recommendations: { tot: 1, xem_xet: 0, pending: 0, loai: 0 },
            mandatory: { pass: 1, fail: 0, unknown: 0, not_required: 0 },
            ai_jobs: {
              completed: 1,
              queued: 0,
              running: 0,
              none: 0,
              failed: 0,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: [sampleRow()],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  clearScreenMemory();
  rememberScreen(session, "reports.scope", {
    companyId: "comp-1",
    positionId: "pos-1",
  });
  const view = mount(HarnessReportsPage, { session, blocked: false });
  try {
    await view.waitFor(
      () =>
        view.text().includes(REAL_NAME) &&
        view.find((n) => n.props.role === "alert") !== null,
    );
    const companyLabel = view.find(
      (n) => n.type === "label" && n.text().trim() === "Công ty",
    );
    assert.ok(companyLabel);
    const companyTrigger = view.find(
      (n) => n.type === "button" && n.props.id === companyLabel.props.htmlFor,
    );
    assert.ok(companyTrigger);
    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Thử lại",
    );
    assert.ok(retryBtn);

    retryBtn.focus();
    assert.equal(globalThis.document.activeElement, retryBtn);

    // 1. Retry while in flight and failing again keeps the alert mounted and focused.
    pendingCompanies = deferred();
    pendingPositions = deferred();
    retryBtn.props.onClick();
    await view.flush();
    assert.equal(companyCalls, 2);
    assert.equal(positionCalls, 2);
    assert.ok(view.find((n) => n.props.role === "alert"));
    assert.equal(retryBtn.isConnected, true);
    assert.equal(globalThis.document.activeElement, retryBtn);

    pendingCompanies.resolve();
    pendingPositions.resolve();
    pendingCompanies = null;
    pendingPositions = null;
    await new Promise((resolve) => setTimeout(resolve, 0));
    await view.flush();
    assert.ok(view.find((n) => n.props.role === "alert"));
    assert.equal(retryBtn.isConnected, true);
    assert.equal(globalThis.document.activeElement, retryBtn);

    // 2. Retry succeeding keeps alert until all filter lists finish, then moves focus to the company filter.
    filtersFail = false;
    pendingCompanies = deferred();
    pendingPositions = deferred();
    retryBtn.props.onClick();
    await view.flush();
    assert.equal(companyCalls, 3);
    assert.equal(positionCalls, 3);
    assert.ok(view.find((n) => n.props.role === "alert"));
    assert.equal(retryBtn.isConnected, true);
    assert.equal(globalThis.document.activeElement, retryBtn);

    pendingCompanies.resolve();
    pendingCompanies = null;
    await view.waitFor(() => view.text().includes("Công ty B"));
    assert.ok(view.find((n) => n.props.role === "alert"));
    assert.equal(retryBtn.isConnected, true);
    assert.equal(globalThis.document.activeElement, retryBtn);

    pendingPositions.resolve();
    pendingPositions = null;
    await view.waitFor(
      () => view.find((n) => n.props.role === "alert") === null,
    );
    const optionValues = view
      .findAll((n) => n.props.role === "option")
      .map((n) => n.props["data-value"]);
    assert.ok(optionValues.includes("comp-1"));
    assert.ok(optionValues.includes("comp-2"));
    assert.ok(optionValues.includes("pos-1"));
    assert.ok(optionValues.includes("pos-2"));
    assert.equal(globalThis.document.activeElement, companyTrigger);
  } finally {
    pendingCompanies?.resolve();
    pendingPositions?.resolve();
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("StageDialog normalizes single-paragraph reason, counts normalized characters, and sends null for optional blank text", async () => {
  const { StageDialog: HarnessStageDialog } = loadTsxModule(
    "apps/desktop/src/applications/stage-dialog.tsx",
  );
  const submitted = [];
  const view = mount(HarnessStageDialog, {
    record: {
      id: APP_1,
      candidate_id: "cand-1",
      company_id: "comp-1",
      company_name: "Công ty Mẫu Phương Đông",
      position_id: POS_1,
      position_title: "Kỹ sư Backend",
      revision: 4,
      scope_id: "scope-1",
      score: null,
      stage: "evaluating",
      stage_label: "Đang đánh giá",
      jd_id: "jd-1",
      jd_version: 1,
      rubric_definition_id: RUBRIC_1,
      rubric_version: 2,
    },
    constraints: {
      max_page_size: 100,
      page_size: 25,
      reason_characters: 20,
    },
    role: "recruiter",
    writable: true,
    pending: false,
    locked: false,
    error: null,
    notice: null,
    onClose: () => {},
    onReload: () => {},
    onRetry: () => {},
    onSubmit: (body) => {
      submitted.push(body);
    },
    onRestoreFocus: () => {},
  });

  const stageLabelByKey = {
    interview: "Phỏng vấn",
    received: "Đã nhận",
    not_continuing: "Không tiếp tục",
  };
  const selectStage = async (stage) => {
    const label = stageLabelByKey[stage];
    const radio = view.find(
      (n) => n.props.role === "radio" && n.text().trim() === label,
    );
    assert.ok(radio, `Missing stage radio ${stage}`);
    radio.props.onClick();
    await view.flush();
  };
  const setReason = async (value) => {
    const area = view.find((n) => n.type === "textarea");
    assert.ok(area);
    area.props.onChange({ target: { value } });
    await view.flush();
  };
  const counterText = () => {
    const area = view.find((n) => n.type === "textarea");
    const limit = view.find(
      (n) => n.props.id === area.props["aria-describedby"],
    );
    return limit?.text() ?? "";
  };
  const submitBtn = () =>
    view.find(
      (n) =>
        n.type === "button" && n.text().includes("Xác nhận chuyển giai đoạn"),
    );
  const submitForm = async () => {
    const form = view.find((n) => n.type === "form");
    assert.ok(form);
    form.props.onSubmit({ preventDefault() {} });
    await view.flush();
  };

  try {
    // On open, no stage radio is active and submit is disabled until a stage is picked.
    const initialRadios = view.findAll((n) => n.props.role === "radio");
    assert.ok(initialRadios.length > 0);
    assert.equal(
      initialRadios.some((n) => n.props["data-state"] === "on"),
      false,
    );
    assert.equal(submitBtn()?.props.disabled, true);

    // Optional stage move ("evaluating" -> "interview").
    await selectStage("interview");

    await setReason("   \n\t  ");
    assert.ok(counterText().startsWith("0/20 ký tự."));
    assert.equal(submitBtn()?.props.disabled, false);
    await submitForm();
    assert.deepEqual(submitted.at(-1), {
      expected_revision: 4,
      target_stage: "interview",
      reason: null,
    });

    await setReason("  Dòng 1\r\n\n   Dòng 2  ");
    assert.ok(counterText().startsWith("13/20 ký tự."));
    assert.equal(submitBtn()?.props.disabled, false);
    await submitForm();
    assert.deepEqual(submitted.at(-1), {
      expected_revision: 4,
      target_stage: "interview",
      reason: "Dòng 1 Dòng 2",
    });

    // Raw text > 20 chars because of extra newlines/spaces, normalized ("a b") is 3 <= 20.
    await setReason("   a\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n   b   ");
    assert.ok(counterText().startsWith("3/20 ký tự."));
    assert.equal(
      view.find((n) => n.type === "textarea")?.props["aria-invalid"],
      undefined,
    );
    assert.equal(submitBtn()?.props.disabled, false);
    await submitForm();
    assert.deepEqual(submitted.at(-1), {
      expected_revision: 4,
      target_stage: "interview",
      reason: "a b",
    });

    // Normalized text > 20 chars disables submit and refuses submission.
    await setReason("123456789012345678901");
    assert.ok(counterText().startsWith("21/20 ký tự."));
    assert.equal(
      view.find((n) => n.type === "textarea")?.props["aria-invalid"],
      true,
    );
    assert.equal(submitBtn()?.props.disabled, true);
    const beforeOverLimit = submitted.length;
    await submitForm();
    assert.equal(submitted.length, beforeOverLimit);

    // Required stage move ("evaluating" -> "received").
    await selectStage("received");

    await setReason("   \n  ");
    assert.ok(counterText().startsWith("0/20 ký tự."));
    assert.equal(submitBtn()?.props.disabled, true);
    const beforeBlankRequired = submitted.length;
    await submitForm();
    assert.equal(submitted.length, beforeBlankRequired);

    await setReason("  Quay lại\n  xem xét  ");
    assert.ok(counterText().startsWith("16/20 ký tự."));
    assert.equal(submitBtn()?.props.disabled, false);
    await submitForm();
    assert.deepEqual(submitted.at(-1), {
      expected_revision: 4,
      target_stage: "received",
      reason: "Quay lại xem xét",
    });
  } finally {
    view.unmount();
  }
});

test("AssessmentPanel keeps its unsaved draft registered when canWrite turns false mid-edit (R19)", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );
  const {
    UnsavedDraftProvider: HarnessUnsavedDraftProvider,
    useUnsavedDraft: useHarnessUnsavedDraft,
  } = loadTsxModule("apps/desktop/src/unsaved-guard.tsx");

  const makePanelSession = (archived = false) =>
    makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              archived,
              current_revision: 0,
              history: [],
              facts: [],
              reviewable_facts: 0,
            }),
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, proposal: null, busy: null },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

  let guard = null;
  function GuardProbe() {
    guard = useHarnessUnsavedDraft();
    return null;
  }

  const session = makePanelSession(false);
  function Wrapper({ canWrite }) {
    return HarnessReact.createElement(
      HarnessUnsavedDraftProvider,
      null,
      HarnessReact.createElement(GuardProbe, null),
      HarnessReact.createElement(HarnessAssessmentPanel, {
        session,
        applicationId: APP_1,
        canWrite,
        headingLevel: 2,
        refreshKey: 0,
        facts: null,
        factsState: null,
        factsVersionNumber: null,
        viewingNewestCv: true,
        otherCvVersions: [],
        onOpenCv: null,
        integrity: null,
        integrityCount: 0,
        openIntegrity: 0,
        afterSave: null,
      }),
    );
  }

  const view = mount(Wrapper, { canWrite: true });
  try {
    await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
    assert.equal(guard.isDirty(), false);

    // Edit scoring draft so review.dirty becomes true.
    view.find((n) => n.props.role === "checkbox").props.onClick();
    await view.waitFor(() => view.text().includes("Bản đang sửa"));
    assert.equal(guard.isDirty(), true);

    // Simulate a transient disconnect (blocked = true -> canWrite = false -> editable = false).
    view.rerender({ canWrite: false });
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "checkbox")?.props.disabled,
      true,
    );
    assert.equal(
      guard.isDirty(),
      true,
      "unsaved draft must stay registered while editable temporarily drops to false",
    );

    let left = 0;
    guard.confirmLeave(() => {
      left += 1;
    });
    await view.flush();
    assert.equal(left, 0);
    const dialog = view.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.ok(dialog.text().includes("Bản nháp đánh giá chưa lưu"));

    view
      .find(
        (n) => n.type === "button" && n.text().includes("Ở lại tiếp tục chấm"),
      )
      .props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.equal(left, 0);
    assert.equal(guard.isDirty(), true);

    guard.confirmLeave(() => {
      left += 1;
    });
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Rời màn hình"))
      .props.onClick();
    await view.flush();
    assert.equal(left, 1);
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
  } finally {
    view.unmount();
  }

  // Read-only / archived from the start never marks the draft dirty.
  let archivedGuard = null;
  function ArchivedProbe() {
    archivedGuard = useHarnessUnsavedDraft();
    return null;
  }
  const archivedSession = makePanelSession(true);
  const archivedView = mount(
    () =>
      HarnessReact.createElement(
        HarnessUnsavedDraftProvider,
        null,
        HarnessReact.createElement(ArchivedProbe, null),
        HarnessReact.createElement(HarnessAssessmentPanel, {
          session: archivedSession,
          applicationId: APP_1,
          canWrite: false,
          headingLevel: 2,
          refreshKey: 0,
          facts: null,
          factsState: null,
          factsVersionNumber: null,
          viewingNewestCv: true,
          otherCvVersions: [],
          onOpenCv: null,
          integrity: null,
          integrityCount: 0,
          openIntegrity: 0,
          afterSave: null,
        }),
      ),
    {},
  );
  try {
    await archivedView.waitFor(() =>
      archivedView.text().includes("Hồ sơ đã lưu trữ."),
    );
    assert.equal(archivedGuard.isDirty(), false);
    let archivedLeft = 0;
    archivedGuard.confirmLeave(() => {
      archivedLeft += 1;
    });
    await archivedView.flush();
    assert.equal(archivedLeft, 1);
    assert.equal(
      archivedView.find((n) => n.props.role === "dialog"),
      null,
    );
  } finally {
    archivedView.unmount();
  }
});

test("FactsTab allows correcting NFD facts when blind scoring is OFF and still locks candidate-naming facts when ON", async () => {
  const { FactsTab: HarnessFactsTab } = loadTsxModule(
    "apps/desktop/src/applications/review/facts-tab.tsx",
  );
  const { usePdfFacts: useHarnessPdfFacts } = loadTsxModule(
    "apps/desktop/src/documents/facts.tsx",
  );
  const { BlindNameProvider: HarnessBlindNameProvider } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  const nfdNoName = "Kỹ năng thiết kế hệ thống".normalize("NFD");
  const nfdWithName = "Nguyễn Minh Anh thiết kế hệ thống".normalize("NFD");
  assert.notEqual(nfdNoName, nfdNoName.normalize("NFC"));
  assert.notEqual(nfdWithName, nfdWithName.normalize("NFC"));

  const session = {
    client: () => ({
      GET: async (apiPath) => {
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              document_id: "doc-nfd-1",
              version_number: 1,
              facts: [
                {
                  item: 1,
                  assertion: {
                    section: "work",
                    kind: "job_text",
                    polarity: "asserted",
                    locator: {
                      namespace: "candidate_pdf",
                      content_digest: "d",
                      page: 1,
                      start: 0,
                      end: 25,
                      quote_digest: "q1",
                    },
                    quote: nfdNoName,
                    alias: "Python",
                    quantity: null,
                    period: null,
                    normalized_value: null,
                  },
                  history: [],
                },
                {
                  item: 2,
                  assertion: {
                    section: "work",
                    kind: "job_text",
                    polarity: "asserted",
                    locator: {
                      namespace: "candidate_pdf",
                      content_digest: "d",
                      page: 1,
                      start: 30,
                      end: 65,
                      quote_digest: "q2",
                    },
                    quote: nfdWithName,
                    alias: "Backend",
                    quantity: null,
                    period: null,
                    normalized_value: null,
                  },
                  history: [],
                },
              ],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    }),
  };

  function Wrapper({ candidateName }) {
    const facts = useHarnessPdfFacts({
      session,
      target: { candidate_id: "cand-1", revision: 1 },
      documentId: "doc-nfd-1",
      onChanged: () => {},
    });
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: candidateName },
      HarnessReact.createElement(HarnessFactsTab, {
        facts,
        canWrite: true,
        goTo: () => {},
        headingLevel: 3,
      }),
    );
  }

  const findEdit = (mounted, alias) =>
    mounted.find(
      (n) =>
        n.type === "button" &&
        String(n.props["aria-label"] ?? "").startsWith("Sửa:") &&
        String(n.props["aria-label"] ?? "").includes(alias),
    );

  setHarnessBlind(false);
  const view = mount(Wrapper, { candidateName: REAL_NAME });
  try {
    await view.waitFor(() => findEdit(view, "Python") !== null);

    // Blind scoring OFF: NFD strings must NOT lock Sửa or show the blind-mode tooltip.
    const offEditNoName = findEdit(view, "Python");
    const offEditWithName = findEdit(view, "Backend");
    assert.ok(offEditNoName);
    assert.ok(offEditWithName);
    assert.equal(offEditNoName.props["aria-disabled"], undefined);
    assert.equal(offEditWithName.props["aria-disabled"], undefined);
    assert.equal(
      view
        .text()
        .includes(
          "Thông tin này có tên ứng viên: bấm Hiện lại tên ứng viên để sửa",
        ),
      false,
    );

    offEditNoName.props.onClick();
    await view.flush();
    assert.equal(view.find((n) => n.type === "input")?.props.value, nfdNoName);
    view.find((n) => n.type === "button" && n.text() === "Hủy").props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.type === "input"),
      null,
    );

    // Blind scoring ON: NFD fact naming the candidate is locked; NFD fact without the name stays editable.
    setHarnessBlind(true);
    await view.flush();
    const onEditNoName = findEdit(view, "Python");
    const onEditWithName = findEdit(view, "Backend");
    assert.equal(onEditNoName?.props["aria-disabled"], undefined);
    assert.equal(onEditWithName?.props["aria-disabled"], true);
    assert.equal(
      view
        .text()
        .includes(
          "Thông tin này có tên ứng viên: bấm Hiện lại tên ứng viên để sửa",
        ),
      true,
    );

    onEditWithName.props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.type === "input"),
      null,
    );

    onEditNoName.props.onClick();
    await view.flush();
    assert.equal(view.find((n) => n.type === "input")?.props.value, nfdNoName);
    view.find((n) => n.type === "button" && n.text() === "Hủy").props.onClick();
    await view.flush();

    // Blind scoring ON without a candidate name in context: NFD facts are not falsely locked.
    view.rerender({ candidateName: null });
    await view.flush();
    assert.equal(findEdit(view, "Python")?.props["aria-disabled"], undefined);
    assert.equal(findEdit(view, "Backend")?.props["aria-disabled"], undefined);
    assert.equal(
      view
        .text()
        .includes(
          "Thông tin này có tên ứng viên: bấm Hiện lại tên ứng viên để sửa",
        ),
      false,
    );
  } finally {
    view.unmount();
    setHarnessBlind(false);
  }
});

test("FactsTab clears stale correction note when switching directly to edit another fact without canceling", async () => {
  const { FactsTab: HarnessFactsTab } = loadTsxModule(
    "apps/desktop/src/applications/review/facts-tab.tsx",
  );
  const { usePdfFacts: useHarnessPdfFacts } = loadTsxModule(
    "apps/desktop/src/documents/facts.tsx",
  );
  const { BlindNameProvider: HarnessBlindNameProvider } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  const posted = [];
  const makeFact = (item, alias, quote, history) => ({
    item,
    assertion: {
      section: "work",
      kind: "job_text",
      polarity: "asserted",
      locator: {
        namespace: "candidate_pdf",
        content_digest: "d",
        page: 1,
        start: item * 10,
        end: item * 10 + 9,
        quote_digest: `q${String(item)}`,
      },
      quote,
      alias,
      quantity: null,
      period: null,
      normalized_value: null,
    },
    history,
  });
  const historyOne = [
    {
      revision: 1,
      decision: "confirmed",
      value: null,
      note: null,
      actor_login_name: "nv.1",
      created_at: "2026-12-20T09:00:00Z",
    },
  ];
  const session = {
    client: () => ({
      GET: async (apiPath) => {
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              document_id: "doc-note-1",
              version_number: 1,
              facts: [
                makeFact(1, "Kỹ năng A", "Kinh nghiệm A", historyOne),
                makeFact(2, "Kỹ năng B", "Kinh nghiệm B", []),
                makeFact(3, "Kỹ năng C", "Kinh nghiệm C", historyOne),
              ],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts/{item}"
        ) {
          posted.push({
            item: options.params.path.item,
            body: options.body,
          });
          return { response: { ok: true, status: 200 }, data: {} };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    }),
  };

  function Wrapper() {
    const facts = useHarnessPdfFacts({
      session,
      target: { candidate_id: "cand-1", revision: 1 },
      documentId: "doc-note-1",
      onChanged: () => {},
    });
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: REAL_NAME },
      HarnessReact.createElement(HarnessFactsTab, {
        facts,
        canWrite: true,
        goTo: () => {},
        headingLevel: 3,
      }),
    );
  }

  const findEdit = (mounted, alias) =>
    mounted.find(
      (n) =>
        n.type === "button" &&
        String(n.props["aria-label"] ?? "").startsWith("Sửa:") &&
        String(n.props["aria-label"] ?? "").includes(alias),
    );

  setHarnessBlind(false);
  const view = mount(Wrapper, {});
  try {
    await view.waitFor(() => findEdit(view, "Kỹ năng A") !== null);

    // 1. Switching directly from reviewed fact A to reviewed fact C clears the note textarea.
    findEdit(view, "Kỹ năng A").props.onClick();
    await view.flush();
    const noteA = view.find((n) => n.type === "textarea");
    assert.ok(noteA);
    noteA.props.onChange({ target: { value: "Ghi chú của A" } });
    await view.flush();
    assert.equal(
      view.find((n) => n.type === "textarea")?.props.value,
      "Ghi chú của A",
    );

    findEdit(view, "Kỹ năng C").props.onClick();
    await view.flush();
    assert.equal(view.find((n) => n.type === "textarea")?.props.value, "");

    // 2. Switching directly from reviewed fact A to unreviewed fact B does not leak note into POST payload.
    findEdit(view, "Kỹ năng A").props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Ghi chú của A" } });
    await view.flush();

    findEdit(view, "Kỹ năng B").props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.type === "textarea"),
      null,
    );
    view
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "Giá trị đúng cho B" } });
    await view.flush();
    view.find((n) => n.type === "button" && n.text() === "Lưu").props.onClick();
    await view.waitFor(() => posted.length === 1);

    assert.equal(posted[0].item, 2);
    assert.equal(posted[0].body.expected_revision, 0);
    assert.equal(posted[0].body.decision, "corrected");
    assert.equal(posted[0].body.value, "Giá trị đúng cho B");
    assert.equal(posted[0].body.note, null);
  } finally {
    view.unmount();
    setHarnessBlind(false);
  }
});

test("PdfViewer prioritizes connected returnFocusTo over #pdf-preview-<id> and falls back when absent or detached", () => {
  const { PdfViewer: HarnessPdfViewer } = loadTsxModule(
    "apps/desktop/src/documents/viewer.tsx",
  );
  const makeTarget = (isConnected = true) => ({
    isConnected,
    focused: false,
    focus() {
      this.focused = true;
      globalThis.document.activeElement = this;
    },
  });
  const pendingPdfSession = {
    ticket: () => 1,
    isCurrent: () => true,
    client: () => ({
      GET: () => new Promise(() => {}),
    }),
  };
  const record = {
    id: "doc-inline-1",
    file_name: "cv-mau.pdf",
    version_number: 1,
    page_count: 2,
    revision: 1,
    removed_at: null,
    invalidated_at: null,
    security_state: "not_required",
  };
  const baseProps = {
    session: pendingPdfSession,
    target: { candidate_id: "cand-1", revision: 1 },
    record,
    close: () => {},
  };

  const quoteBtn = makeTarget(true);
  const previewBtn = makeTarget(true);
  const view = mount(HarnessPdfViewer, {
    ...baseProps,
    returnFocusTo: quoteBtn,
  });
  const prevGetElementById = window.document.getElementById;
  try {
    window.document.getElementById = (id) =>
      id === `pdf-preview-${record.id}` ? previewBtn : null;

    const triggerCloseAutoFocus = () => {
      const dialog = view.find((n) => n.props.role === "dialog");
      assert.ok(dialog);
      let prevented = false;
      dialog.props.onCloseAutoFocus({
        preventDefault() {
          prevented = true;
        },
      });
      return prevented;
    };

    // 1. Both returnFocusTo (connected) and #pdf-preview-<id> exist -> focus goes to returnFocusTo.
    assert.equal(triggerCloseAutoFocus(), true);
    assert.equal(quoteBtn.focused, true);
    assert.equal(previewBtn.focused, false);
    assert.equal(globalThis.document.activeElement, quoteBtn);

    // 2. returnFocusTo is detached (isConnected = false) -> falls back to #pdf-preview-<id>.
    const detachedQuoteBtn = makeTarget(false);
    previewBtn.focused = false;
    globalThis.document.activeElement = null;
    view.rerender({ ...baseProps, returnFocusTo: detachedQuoteBtn });
    assert.equal(triggerCloseAutoFocus(), true);
    assert.equal(detachedQuoteBtn.focused, false);
    assert.equal(previewBtn.focused, true);
    assert.equal(globalThis.document.activeElement, previewBtn);

    // 3. returnFocusTo omitted -> falls back to #pdf-preview-<id>.
    previewBtn.focused = false;
    globalThis.document.activeElement = null;
    view.rerender({ ...baseProps, returnFocusTo: undefined });
    assert.equal(triggerCloseAutoFocus(), true);
    assert.equal(previewBtn.focused, true);
    assert.equal(globalThis.document.activeElement, previewBtn);

    // 4. Both detached / missing -> does not prevent default focus handling.
    window.document.getElementById = () => null;
    view.rerender({ ...baseProps, returnFocusTo: detachedQuoteBtn });
    assert.equal(triggerCloseAutoFocus(), false);
    assert.equal(detachedQuoteBtn.focused, false);
  } finally {
    window.document.getElementById = prevGetElementById;
    view.unmount();
  }
});

test("ShortlistPrintControls adversarial lifecycle: toggle safety, screen-only warning, blind/local-anon close, rapid double-print, throw cleanup, and zero listener leaks", async () => {
  const { ShortlistPrintControls: HarnessShortlistControls } = loadTsxModule(
    "apps/desktop/src/compare/shortlist-print.tsx",
  );
  const { SHORTLIST_ANONYMOUS_NOTE: HARNESS_ANON_NOTE } = loadTsxModule(
    "apps/desktop/src/compare/shortlist-model.ts",
  );
  const { blindAlias: harnessAlias } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  const metaName = "Nguyễn (A+B)";
  const nfdName = "Trần Quốc Bảo".normalize("NFD");
  const ctx1 = sampleContext({
    application_id: APP_1,
    history: [
      {
        ...sampleContext({ application_id: APP_1 }).history[0],
        ratings: [
          {
            criterion_key: "python",
            level: 5,
            source: "staff",
            evidence_confirmed: true,
            override_reason: null,
            evidence: [
              {
                review_id: "f-meta",
                document_id: "d1",
                item: 1,
                kind: "work_period",
                alias: null,
                decision: "confirmed",
                page: 1,
                quote: `${metaName} xây API FastAPI cùng ${nfdName}`,
                value: null,
              },
            ],
          },
          {
            criterion_key: "sql",
            level: null,
            source: "staff",
            evidence_confirmed: false,
            override_reason: null,
            evidence: [],
          },
        ],
      },
    ],
  });
  const ctx2 = sampleContext({ application_id: APP_2, history: [] });
  const columns = [
    { context: ctx1, name: metaName, realName: metaName },
    { context: ctx2, name: nfdName, realName: nfdName },
  ];

  const baseProps = {
    positionTitle: `Kỹ sư cho ${metaName}`,
    companyName: "Công ty Mẫu",
    columns,
    blindOn: false,
  };

  const view = mount(HarnessShortlistControls, baseProps);
  const prevBody = globalThis.document.body;
  const prevTitle = globalThis.document.title;
  const prevPrint = globalThis.window.print;
  const prevAdd = globalThis.window.addEventListener;
  const prevRemove = globalThis.window.removeEventListener;

  const activeAfterPrint = new Set();
  const printedTitles = [];
  const printedTexts = [];
  const printedArticleTexts = [];
  let autoAfterPrint = false;
  let throwOnPrint = false;

  const findPrintArticle = () =>
    view.find(
      (n) =>
        n.type === "article" &&
        String(n.props.className ?? "").includes("print-report"),
    );

  globalThis.document.body = { nodeType: 1 };
  globalThis.document.title = "So sánh — Hồ sơ tuyển dụng";
  globalThis.window.addEventListener = (type, fn, opts) => {
    if (type === "afterprint") activeAfterPrint.add(fn);
    return prevAdd.call(globalThis.window, type, fn, opts);
  };
  globalThis.window.removeEventListener = (type, fn, opts) => {
    if (type === "afterprint") activeAfterPrint.delete(fn);
    return prevRemove.call(globalThis.window, type, fn, opts);
  };
  globalThis.window.print = () => {
    if (throwOnPrint) {
      throwOnPrint = false;
      throw new Error("print dialog unavailable");
    }
    printedTitles.push(globalThis.document.title);
    printedTexts.push(view.text());
    printedArticleTexts.push(findPrintArticle()?.text() ?? "");
    if (autoAfterPrint) {
      globalThis.window.dispatchEvent({ type: "afterprint" });
    }
  };

  const checkbox = () => view.find((n) => n.props.role === "checkbox");
  const printBtn = () =>
    view.find(
      (n) => n.type === "button" && n.text().includes("In danh sách đề xuất"),
    );

  try {
    // 1. Toggling hideNames checkbox NEVER triggers window.print(), and shows staff warning only on screen.
    assert.equal(checkbox().props["aria-checked"], false);
    assert.equal(checkbox().props.disabled, false);
    assert.equal(view.text().includes(HARNESS_ANON_NOTE), false);
    assert.equal(view.text().includes("Shortlist"), false);
    checkbox().props.onClick();
    await view.flush();
    assert.equal(checkbox().props["aria-checked"], true);
    assert.equal(view.text().includes(HARNESS_ANON_NOTE), true);
    assert.equal(printedTitles.length, 0);
    checkbox().props.onClick();
    await view.flush();
    assert.equal(checkbox().props["aria-checked"], false);
    assert.equal(view.text().includes(HARNESS_ANON_NOTE), false);
    assert.equal(printedTitles.length, 0);

    // 2. Rapidly clicking print twice before afterprint does not corrupt document.title or leak listeners.
    printBtn().props.onClick();
    await view.flush();
    assert.equal(printedTitles.length, 1);
    assert.equal(activeAfterPrint.size, 1);
    assert.ok(globalThis.document.title.startsWith("Danh sách đề xuất - "));
    const article = findPrintArticle();
    assert.ok(article);
    assert.ok(
      view.find(
        (n) =>
          n.type === "table" && n.props.className === "print-report-compare",
      ),
    );
    assert.ok(
      view.find(
        (n) =>
          n.type === "th" &&
          n.props.className === "print-criterion-col" &&
          n.text().includes("Tiêu chí"),
      ),
    );
    assert.equal(article.text().includes("Shortlist"), false);
    assert.equal(article.text().includes("Giai đoạn"), false);
    assert.equal(
      article.text().includes("Chênh lệch lớn nhất giữa ứng viên"),
      false,
    );
    assert.ok(article.text().includes("Chưa đánh giá"));
    assert.equal(article.text().includes("Chưa chấm"), false);

    printBtn().props.onClick();
    await view.flush();
    assert.equal(printedTitles.length, 2);
    assert.equal(activeAfterPrint.size, 1);
    assert.equal(printedTitles[1], printedTitles[0]);

    globalThis.window.dispatchEvent({ type: "afterprint" });
    await view.flush();
    assert.equal(activeAfterPrint.size, 0);
    assert.equal(globalThis.document.title, "So sánh — Hồ sơ tuyển dụng");
    assert.equal(view.text().includes("Danh sách ứng viên đề xuất"), false);

    // 3. Turning global blindOn ON while non-anonymous portal is open clears portal & restores title.
    printBtn().props.onClick();
    await view.flush();
    assert.ok(view.text().includes("Danh sách ứng viên đề xuất"));
    assert.equal(activeAfterPrint.size, 1);

    view.rerender({ ...baseProps, blindOn: true });
    await view.flush();
    assert.equal(view.text().includes("Danh sách ứng viên đề xuất"), false);
    assert.equal(globalThis.document.title, "So sánh — Hồ sơ tuyển dụng");
    assert.equal(activeAfterPrint.size, 0);
    // blindOn=true checks & disables the checkbox and shows the staff-only warning on screen.
    assert.equal(checkbox().props["aria-checked"], true);
    assert.equal(checkbox().props.disabled, true);
    assert.ok(view.text().includes("Ẩn tên ứng viên (đang ẩn tên khi chấm)"));
    assert.equal(view.text().includes("chấm ẩn danh"), false);
    assert.equal(view.text().includes(HARNESS_ANON_NOTE), true);

    // 4. Printing with blindOn=true scrubs metaName and NFD name everywhere and keeps warning off .print-report.
    autoAfterPrint = true;
    printBtn().props.onClick();
    await view.flush();
    assert.equal(printedTitles.length, 4);
    assert.ok(printedTitles[3].includes("Ẩn danh"));
    assert.equal(printedTitles[3].includes("Shortlist"), false);
    assert.equal(printedTitles[3].includes(metaName), false);
    assert.ok(printedArticleTexts[3].includes("Danh sách ứng viên đề xuất"));
    assert.ok(printedArticleTexts[3].includes(" — Ẩn danh"));
    assert.ok(printedArticleTexts[3].includes(harnessAlias(APP_1)));
    assert.ok(printedArticleTexts[3].includes("[đã ẩn]"));
    assert.equal(printedArticleTexts[3].includes(metaName), false);
    assert.equal(printedArticleTexts[3].includes("Trần Quốc Bảo"), false);
    assert.equal(printedArticleTexts[3].includes(HARNESS_ANON_NOTE), false);
    assert.equal(printedArticleTexts[3].includes("gửi khách hàng"), false);
    assert.ok(printedTexts[3].includes(HARNESS_ANON_NOTE));
    assert.equal(globalThis.document.title, "So sánh — Hồ sơ tuyển dụng");
    assert.equal(activeAfterPrint.size, 0);

    // 5. Turning local hideNames ON while non-anonymous portal is open clears it immediately.
    autoAfterPrint = false;
    view.rerender({ ...baseProps, blindOn: false });
    await view.flush();
    printBtn().props.onClick();
    await view.flush();
    assert.ok(view.text().includes("Danh sách ứng viên đề xuất"));
    checkbox().props.onClick();
    await view.flush();
    assert.equal(view.text().includes("Danh sách ứng viên đề xuất"), false);
    assert.equal(globalThis.document.title, "So sánh — Hồ sơ tuyển dụng");
    assert.equal(activeAfterPrint.size, 0);

    // 6. Synchronous window.print() throw cleans up title, listener, and portal.
    throwOnPrint = true;
    printBtn().props.onClick();
    await view.flush();
    assert.equal(globalThis.document.title, "So sánh — Hồ sơ tuyển dụng");
    assert.equal(activeAfterPrint.size, 0);
    assert.equal(view.text().includes("Danh sách ứng viên đề xuất"), false);

    // 7. Empty columns disables print button.
    view.rerender({ ...baseProps, columns: [] });
    await view.flush();
    assert.equal(printBtn().props.disabled, true);
  } finally {
    globalThis.document.body = prevBody;
    globalThis.document.title = prevTitle;
    globalThis.window.print = prevPrint;
    globalThis.window.addEventListener = prevAdd;
    globalThis.window.removeEventListener = prevRemove;
    view.unmount();
  }
});

test("ComparePage clears open proposal print portal and restores document.title immediately when switching positionId", async () => {
  const { ComparePage: HarnessComparePage } = loadTsxModule(
    "apps/desktop/src/compare/page.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  const POS_2 = "22222222-2222-4222-8222-222222222202";
  const ctx1 = sampleContext({ application_id: APP_1 });
  const ctx2 = sampleContext({ application_id: APP_2 });
  const pos1Rows = [
    sampleRow({
      application_id: APP_1,
      position_id: POS_1,
      position_title: "Backend Python",
      company_name: "Công ty A",
    }),
    sampleRow({
      application_id: APP_2,
      candidate_name: "Trần Quốc Bảo",
      position_id: POS_1,
      position_title: "Backend Python",
      company_name: "Công ty A",
    }),
  ];
  const session = makeMockSession({
    GET: (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options.params.path.application_id;
        if (appId === APP_1)
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: ctx1,
          });
        if (appId === APP_2)
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: ctx2,
          });
        return new Promise(() => {});
      }
      if (apiPath === "/staff/v1/reports/applications") {
        if (options?.params?.query?.position_id === POS_1) {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: {
              as_of: "2026-12-24T09:00:00Z",
              sort: "total_desc",
              limit: 25,
              next_after: null,
              constraints: { page_size: 25, max_page_size: 100 },
              items: pos1Rows,
            },
          });
        }
        // Pending load for POS_2.
        return new Promise(() => {});
      }
      return Promise.resolve({ response: { ok: false, status: 404 } });
    },
  });

  setHarnessBlind(false);
  const view = mount(HarnessComparePage, {
    session,
    positionId: POS_1,
    applicationIds: [APP_1, APP_2],
    onGoReview: () => {},
  });
  const prevBody = globalThis.document.body;
  const prevTitle = globalThis.document.title;
  const prevPrint = globalThis.window.print;
  globalThis.document.body = { nodeType: 1 };
  globalThis.document.title = "So sánh — CV Manager";
  globalThis.window.print = () => {};

  try {
    await view.waitFor(() =>
      view.find(
        (n) => n.type === "button" && n.text().includes("In danh sách đề xuất"),
      ),
    );
    const btn = view.find(
      (n) => n.type === "button" && n.text().includes("In danh sách đề xuất"),
    );
    btn.props.onClick();
    await view.flush();
    assert.ok(view.text().includes("Danh sách ứng viên đề xuất"));
    assert.ok(globalThis.document.title.includes("Backend Python"));

    // Switch to POS_2 while portal is open: must unmount portal, restore title, and show loading (no false foreignRows alert).
    view.rerender({
      session,
      positionId: POS_2,
      applicationIds: [APP_1, APP_2],
      onGoReview: () => {},
    });
    await view.flush();
    assert.equal(view.text().includes("Danh sách ứng viên đề xuất"), false);
    assert.equal(globalThis.document.title, "So sánh — CV Manager");
    assert.equal(
      view.text().includes("Có hồ sơ không thuộc vị trí này"),
      false,
    );
    assert.ok(view.text().includes("Đang tải bản đánh giá của các hồ sơ"));
  } finally {
    globalThis.document.body = prevBody;
    globalThis.document.title = prevTitle;
    globalThis.window.print = prevPrint;
    view.unmount();
    setHarnessBlind(false);
    session.clear();
  }
});

test("InterviewKitButton adversarial lifecycle: rapid double-click mid-fetch, session switch while portal open, print throw cleanup, and print.css rules", async () => {
  const { InterviewKitButton: HarnessKitButton } = loadTsxModule(
    "apps/desktop/src/applications/review/interview-kit-print.tsx",
  );
  const { useSavedAssessmentPrint: useHarnessSavedAssessmentPrint } =
    loadTsxModule("apps/desktop/src/applications/print-sheet.tsx");
  const { BlindNameProvider: HarnessBlindNameProvider } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  let fetchCount = 0;
  const pending = [];
  const makeKitSession = () => ({
    client: () => ({
      GET: (_path, options) => {
        fetchCount += 1;
        return new Promise((resolve) => {
          pending.push({
            signal: options?.signal,
            resolve: () =>
              resolve({
                response: { ok: true, status: 200 },
                data: sampleContext({ application_id: APP_1 }),
              }),
          });
        });
      },
    }),
  });

  const sessionA = makeKitSession();
  const sessionB = makeKitSession();

  function Wrapper({ session, appId }) {
    const print = useHarnessSavedAssessmentPrint({
      session,
      applicationId: appId,
      blindOn: false,
    });
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: REAL_NAME },
      HarnessReact.createElement(HarnessKitButton, {
        print,
        candidateName: REAL_NAME,
        positionTitle: "Kỹ sư Backend",
        companyName: "Công ty Mẫu",
        stageLabel: "Phỏng vấn",
        blindOn: false,
        timelineReport: null,
        integrityReport: null,
      }),
      print.portal,
    );
  }

  setHarnessBlind(false);
  const view = mount(Wrapper, { session: sessionA, appId: APP_1 });
  const prevBody = globalThis.document.body;
  const prevTitle = globalThis.document.title;
  const prevPrint = globalThis.window.print;
  const prevAdd = globalThis.window.addEventListener;
  const prevRemove = globalThis.window.removeEventListener;

  const activeAfterPrint = new Set();
  let printCount = 0;
  let throwOnPrint = false;

  globalThis.document.body = { nodeType: 1 };
  globalThis.document.title = "Đánh giá — Hồ sơ";
  globalThis.window.addEventListener = (type, fn, opts) => {
    if (type === "afterprint") activeAfterPrint.add(fn);
    return prevAdd.call(globalThis.window, type, fn, opts);
  };
  globalThis.window.removeEventListener = (type, fn, opts) => {
    if (type === "afterprint") activeAfterPrint.delete(fn);
    return prevRemove.call(globalThis.window, type, fn, opts);
  };
  globalThis.window.print = () => {
    if (throwOnPrint) {
      throwOnPrint = false;
      throw new Error("print unavailable");
    }
    printCount += 1;
  };

  const btn = () =>
    view.find(
      (n) =>
        n.type === "button" &&
        (n.text().includes("Phiếu phỏng vấn") ||
          n.text().includes("Đang tạo phiếu")),
    );

  try {
    // 1. Rapid double-click in same tick before React disables button -> single fetch, single print.
    btn().props.onClick();
    btn().props.onClick();
    await view.flush();
    assert.equal(fetchCount, 1);
    assert.equal(pending[0].signal.aborted, false);

    pending.shift().resolve();
    await view.waitFor(() => printCount === 1);
    assert.equal(activeAfterPrint.size, 1);
    assert.ok(globalThis.document.title.startsWith("Phiếu phỏng vấn - "));
    assert.ok(view.text().includes("Phiếu phỏng vấn ứng viên"));

    // 2. Switching session while portal is open clears portal, removes listener, and restores title.
    view.rerender({ session: sessionB, appId: APP_1 });
    await view.flush();
    assert.equal(view.text().includes("Phiếu phỏng vấn ứng viên"), false);
    assert.equal(globalThis.document.title, "Đánh giá — Hồ sơ");
    assert.equal(activeAfterPrint.size, 0);

    // 3. Switching applicationId while portal is open clears portal, removes listener, and restores title.
    btn().props.onClick();
    await view.flush();
    pending.shift().resolve();
    await view.waitFor(() => printCount === 2);
    assert.equal(activeAfterPrint.size, 1);
    view.rerender({ session: sessionB, appId: APP_2 });
    await view.flush();
    assert.equal(view.text().includes("Phiếu phỏng vấn ứng viên"), false);
    assert.equal(globalThis.document.title, "Đánh giá — Hồ sơ");
    assert.equal(activeAfterPrint.size, 0);

    // 4. Synchronous window.print() throw cleans up title, listener, and portal.
    throwOnPrint = true;
    btn().props.onClick();
    await view.flush();
    pending.shift().resolve();
    await view.flush();
    await view.flush();
    assert.equal(globalThis.document.title, "Đánh giá — Hồ sơ");
    assert.equal(activeAfterPrint.size, 0);
    assert.equal(view.text().includes("Phiếu phỏng vấn ứng viên"), false);

    // 5. print.css rules cover screen hiding, print isolation, fixed compare columns, dark-mode paragraph reset, and notes.
    const printCss = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/applications/print.css"),
      "utf8",
    );
    assert.ok(
      printCss.includes(".print-report {\n  display: none;\n}") ||
        printCss.includes(".print-report {\r\n  display: none;\r\n}"),
    );
    assert.ok(printCss.includes("@media print"));
    assert.ok(printCss.includes("body > *:not(.print-report)"));
    assert.ok(printCss.includes("display: table-header-group;"));
    assert.ok(printCss.includes(".print-report-flow"));
    assert.ok(printCss.includes(".print-notes-col"));
    assert.ok(printCss.includes(".print-report .print-report-compare"));
    assert.ok(printCss.includes("table-layout: fixed;"));
    assert.ok(printCss.includes(".print-report .print-criterion-col"));
    assert.ok(printCss.includes("width: 24%;"));
    assert.ok(printCss.includes(".print-report p"));
    assert.ok(printCss.includes("color: inherit;"));
    assert.ok(printCss.includes(".print-report .print-report-note"));
  } finally {
    globalThis.document.body = prevBody;
    globalThis.document.title = prevTitle;
    globalThis.window.print = prevPrint;
    globalThis.window.addEventListener = prevAdd;
    globalThis.window.removeEventListener = prevRemove;
    view.unmount();
    setHarnessBlind(false);
  }
});

test("ReportPrintButton adversarial lifecycle: no duplicate print on prop change, blind toggle unmounts active portal, rapid double-click lock, session/app switch cleanup, and print throw recovery", async () => {
  const { ReportPrintButton: HarnessPrintButton } = loadTsxModule(
    "apps/desktop/src/applications/review/report-print.tsx",
  );
  const { useSavedAssessmentPrint: useHarnessSavedAssessmentPrint } =
    loadTsxModule("apps/desktop/src/applications/print-sheet.tsx");
  const {
    BlindNameProvider: HarnessBlindNameProvider,
    useBlindScoring: useHarnessBlindScoring,
  } = loadTsxModule("apps/desktop/src/applications/review/blind-pane.tsx");
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  let fetchCount = 0;
  const pending = [];
  const makeSession = () => ({
    client: () => ({
      GET: (_path, options) => {
        fetchCount += 1;
        return new Promise((resolve) => {
          pending.push({
            signal: options?.signal,
            resolve: () =>
              resolve({
                response: { ok: true, status: 200 },
                data: sampleContext({ application_id: APP_1 }),
              }),
          });
        });
      },
    }),
  });

  const sessionA = makeSession();
  const sessionB = makeSession();

  function Wrapper({ session, appId, stage }) {
    const blindOn = useHarnessBlindScoring();
    const print = useHarnessSavedAssessmentPrint({
      session,
      applicationId: appId,
      blindOn,
    });
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: REAL_NAME },
      HarnessReact.createElement(HarnessPrintButton, {
        print,
        candidateName: REAL_NAME,
        positionTitle: "Kỹ sư Backend",
        companyName: "Công ty Mẫu",
        stageLabel: stage,
      }),
      print.portal,
    );
  }

  setHarnessBlind(false);
  const view = mount(Wrapper, {
    session: sessionA,
    appId: APP_1,
    stage: "Đang đánh giá",
  });
  const prevBody = globalThis.document.body;
  const prevTitle = globalThis.document.title;
  const prevPrint = globalThis.window.print;
  const prevAdd = globalThis.window.addEventListener;
  const prevRemove = globalThis.window.removeEventListener;

  const activeAfterPrint = new Set();
  let printCount = 0;
  let throwOnPrint = false;

  globalThis.document.body = { nodeType: 1 };
  globalThis.document.title = "Đánh giá — Hồ sơ";
  globalThis.window.addEventListener = (type, fn, opts) => {
    if (type === "afterprint") activeAfterPrint.add(fn);
    return prevAdd.call(globalThis.window, type, fn, opts);
  };
  globalThis.window.removeEventListener = (type, fn, opts) => {
    if (type === "afterprint") activeAfterPrint.delete(fn);
    return prevRemove.call(globalThis.window, type, fn, opts);
  };
  globalThis.window.print = () => {
    if (throwOnPrint) {
      throwOnPrint = false;
      throw new Error("print unavailable");
    }
    printCount += 1;
  };

  const btn = () =>
    view.find(
      (n) => n.type === "button" && n.text().includes("In hoặc lưu PDF"),
    );

  try {
    // 1. Rapid double-click in same tick -> single fetch, single print.
    btn().props.onClick();
    btn().props.onClick();
    await view.flush();
    assert.equal(fetchCount, 1);
    assert.equal(pending[0].signal.aborted, false);

    pending.shift().resolve();
    await view.waitFor(() => printCount === 1);
    assert.equal(activeAfterPrint.size, 1);
    assert.ok(view.text().includes("Báo cáo đánh giá hồ sơ"));

    // 2. Prop update while portal is mounted must NOT trigger duplicate window.print().
    view.rerender({
      session: sessionA,
      appId: APP_1,
      stage: "Phỏng vấn",
    });
    await view.flush();
    assert.equal(printCount, 1);

    // 3. Turning blind scoring ON while unredacted report is open unmounts portal and restores title immediately.
    setHarnessBlind(true);
    await view.flush();
    await view.flush();
    assert.equal(printCount, 1);
    assert.equal(view.text().includes("Báo cáo đánh giá hồ sơ"), false);
    assert.equal(globalThis.document.title, "Đánh giá — Hồ sơ");
    assert.equal(activeAfterPrint.size, 0);

    // 4. Switching session/applicationId while portal is open clears portal, listener, and title.
    setHarnessBlind(false);
    await view.flush();
    btn().props.onClick();
    await view.flush();
    pending.shift().resolve();
    await view.waitFor(() => printCount === 2);
    view.rerender({
      session: sessionB,
      appId: APP_2,
      stage: "Phỏng vấn",
    });
    await view.flush();
    assert.equal(view.text().includes("Báo cáo đánh giá hồ sơ"), false);
    assert.equal(globalThis.document.title, "Đánh giá — Hồ sơ");
    assert.equal(activeAfterPrint.size, 0);

    // 5. Synchronous window.print() throw cleans up title, listener, and portal.
    throwOnPrint = true;
    btn().props.onClick();
    await view.flush();
    pending.shift().resolve();
    await view.flush();
    await view.flush();
    assert.equal(globalThis.document.title, "Đánh giá — Hồ sơ");
    assert.equal(activeAfterPrint.size, 0);
    assert.equal(view.text().includes("Báo cáo đánh giá hồ sơ"), false);
  } finally {
    globalThis.document.body = prevBody;
    globalThis.document.title = prevTitle;
    globalThis.window.print = prevPrint;
    globalThis.window.addEventListener = prevAdd;
    globalThis.window.removeEventListener = prevRemove;
    view.unmount();
    setHarnessBlind(false);
  }
});

test("ReviewHeader shares one print controller between InterviewKitButton and ReportPrintButton", async () => {
  const { ReviewHeader: HarnessReviewHeader } = loadTsxModule(
    "apps/desktop/src/applications/review/review-header.tsx",
  );
  const { BlindNameProvider: HarnessBlindNameProvider } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  let fetchCount = 0;
  let failNext = false;
  const pending = [];
  const session = makeMockSession({
    GET: (_path, options) => {
      fetchCount += 1;
      return new Promise((resolve, reject) => {
        if (failNext) {
          failNext = false;
          reject(new Error("network down"));
          return;
        }
        pending.push({
          signal: options?.signal,
          resolve: () =>
            resolve({
              response: { ok: true, status: 200 },
              data: sampleContext({ application_id: APP_1 }),
            }),
        });
      });
    },
  });

  function Wrapper({ reportsLoading }) {
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: REAL_NAME },
      HarnessReact.createElement(HarnessReviewHeader, {
        session,
        loaded: {
          application: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            score: null,
            archived_at: null,
          },
          candidate: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            consent_expires_at: "2099-01-01T00:00:00Z",
            archived_at: null,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            revision: 1,
          },
          access: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        },
        runId: null,
        candidateId: "cand-1",
        blocked: false,
        blindOn: false,
        timelineReport: null,
        integrityReport: null,
        reportsLoading,
        onOpenIntegrity: () => {},
        onMoved: () => {},
        onAccessLost: () => {},
      }),
    );
  }

  setHarnessBlind(false);
  const view = mount(Wrapper, { reportsLoading: false });
  const prevBody = globalThis.document.body;
  const prevTitle = globalThis.document.title;
  const prevPrint = globalThis.window.print;
  let printCount = 0;
  globalThis.document.body = { nodeType: 1 };
  globalThis.document.title = "Đánh giá — Hồ sơ";
  globalThis.window.print = () => {
    printCount += 1;
  };

  const kitBtn = () =>
    view.find(
      (n) =>
        n.type === "button" &&
        (n.text().includes("Phiếu phỏng vấn") ||
          n.text().includes("Đang tạo phiếu") ||
          n.text().includes("Đang đọc CV")),
    );
  const reportBtn = () =>
    view.find(
      (n) => n.type === "button" && n.text().includes("In hoặc lưu PDF"),
    );

  try {
    // 1. Clicking both buttons in the same tick runs only one fetch, disables both, and mounts one .print-report.
    kitBtn().props.onClick();
    reportBtn().props.onClick();
    await view.flush();
    assert.equal(fetchCount, 1);
    assert.equal(kitBtn().props.disabled, true);
    assert.equal(reportBtn().props.disabled, true);

    pending.shift().resolve();
    await view.waitFor(() => printCount === 1);
    assert.equal(
      view.findAll(
        (n) =>
          n.type === "article" &&
          String(n.props.className ?? "").includes("print-report"),
      ).length,
      1,
    );
    assert.ok(view.text().includes("Phiếu phỏng vấn ứng viên"));

    // 2. Starting the other print replaces the mounted sheet instead of stacking two .print-report articles.
    reportBtn().props.onClick();
    await view.flush();
    assert.equal(
      view.findAll(
        (n) =>
          n.type === "article" &&
          String(n.props.className ?? "").includes("print-report"),
      ).length,
      0,
    );
    pending.shift().resolve();
    await view.waitFor(() => printCount === 2);
    assert.equal(
      view.findAll(
        (n) =>
          n.type === "article" &&
          String(n.props.className ?? "").includes("print-report"),
      ).length,
      1,
    );
    assert.ok(view.text().includes("Báo cáo đánh giá hồ sơ"));
    globalThis.window.dispatchEvent({ type: "afterprint" });
    await view.flush();

    // 3. A failure on one button renders only its own alert.
    failNext = true;
    reportBtn().props.onClick();
    await view.waitFor(() => view.text().includes("Chưa tạo được báo cáo."));
    assert.equal(view.text().includes("Chưa tạo được phiếu phỏng vấn"), false);

    // 4. reportsLoading disables only InterviewKitButton with label 'Đang đọc CV…'.
    view.rerender({ reportsLoading: true });
    await view.flush();
    assert.equal(kitBtn().props.disabled, true);
    assert.ok(kitBtn().text().includes("Đang đọc CV…"));
    assert.equal(reportBtn().props.disabled, false);
  } finally {
    globalThis.document.body = prevBody;
    globalThis.document.title = prevTitle;
    globalThis.window.print = prevPrint;
    view.unmount();
    setHarnessBlind(false);
  }
});

test("N3: ReportsPage mounts and loads RubricHealthPanel only when the fold is opened, and simplifies summary/CSV copy", async () => {
  const { ReportsPage: HarnessReportsPage } = loadTsxModule(
    "apps/desktop/src/reports/page.tsx",
  );
  const COMP = "comp-n3";
  const POS = "pos-n3";
  const RUBRIC = "rub-n3";
  const healthRequests = [];

  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [{ id: COMP, name: "Công ty N3" }], next_after: null },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [{ id: POS, title: "Vị trí N3" }], next_after: null },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        healthRequests.push("position");
        return {
          response: { ok: true, status: 200 },
          data: { id: POS, readiness: { rubric_id: RUBRIC } },
        };
      }
      if (
        apiPath ===
        "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
      ) {
        healthRequests.push("rubric-definitions");
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: RUBRIC,
                version: 2,
                status: "approved",
                definition: { title: "Bộ tiêu chí N3" },
              },
            ],
            next_after_version: null,
          },
        };
      }
      if (apiPath === "/staff/v1/reports/rubric-health") {
        healthRequests.push("rubric-health");
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            company_id: COMP,
            company_name: "Công ty N3",
            position_id: POS,
            position_title: "Vị trí N3",
            rubric_definition_id: RUBRIC,
            rubric_version: 2,
            rubric_title: "Bộ tiêu chí N3",
            rubric_status: "approved",
            applications_count: 4,
            assessed_count: 3,
            ai_assisted_count: 1,
            min_sample_size: 5,
            sample_status: "insufficient",
            ai_disclaimer_vi: "AI chưa được kiểm định độc lập",
            criteria: [],
          },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            filter: {
              company_id: COMP,
              company_name: "Công ty N3",
              position_id: POS,
              position_title: "Vị trí N3",
            },
            applications: 4,
            rubric_versions: [2],
            stages: {
              received: 1,
              evaluating: 1,
              interview: 1,
              hired: 1,
              not_continuing: 0,
            },
            assessments: {
              scored: 2,
              not_assessed: 1,
              total_unknown: 1,
              ai_assisted: 1,
            },
            recommendations: { tot: 1, xem_xet: 1, pending: 1, loai: 0 },
            mandatory: { pass: 2, fail: 0, unknown: 1, not_required: 0 },
            ai_jobs: {
              completed: 1,
              queued: 0,
              running: 0,
              none: 3,
              failed: 0,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: [],
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications.csv") {
        throw new Error("NETWORK_DOWN");
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessReportsPage, { session, blocked: false });
  const option = (value) =>
    view.find(
      (n) => n.props.role === "option" && n.props["data-value"] === value,
    );
  const foldBtn = () =>
    view.find(
      (n) =>
        n.type === "button" &&
        n.text().includes("Nâng cao: kiểm tra bộ tiêu chí"),
    );

  try {
    await view.waitFor(
      () => option(COMP) !== null && view.text().includes("4 hồ sơ"),
    );
    const text = view.text();
    assert.equal(text.includes("4 hồ sơ trong phạm vi"), false);
    assert.equal(text.includes("Có tổng điểm"), false);
    assert.ok(text.includes("Đã chấm nhưng còn mục Chưa rõ"));
    assert.equal(text.includes("Bộ tiêu chí phiên bản 2"), false);
    assert.equal(
      text.includes("Chỉ bản đánh giá do nhân viên lưu mới được tính điểm"),
      false,
    );

    // Select Company + Position while the rubric-health fold is closed: ZERO health fetches.
    option(COMP).props.onClick();
    await view.waitFor(() => option(POS) !== null);
    option(POS).props.onClick();
    await view.flush();
    assert.equal(foldBtn()?.props["aria-expanded"], false);
    assert.deepEqual(healthRequests, []);
    assert.equal(view.text().includes("Bộ tiêu chí có dễ chấm không?"), false);

    // Opening the fold mounts RubricHealthPanel and loads versions + health report.
    foldBtn().props.onClick();
    await view.waitFor(() =>
      view
        .text()
        .includes("Bộ tiêu chí có dễ chấm không? (Sức khỏe bộ tiêu chí)"),
    );
    assert.equal(foldBtn()?.props["aria-expanded"], true);
    await view.waitFor(() => healthRequests.includes("rubric-health"));
    assert.ok(healthRequests.includes("rubric-definitions"));

    // CSV failure shows the plain-language retry message.
    view
      .find(
        (n) =>
          n.type === "button" && n.text().includes("Tải bảng Excel (.csv)"),
      )
      .props.onClick();
    await view.waitFor(() =>
      view.text().includes("Chưa tạo được tệp. Bấm lại để thử."),
    );
  } finally {
    view.unmount();
  }
});

test("ReportsPage loads > 400 companies and positions across 21 pages, forwards max_page_size, and stops on repeated cursors", async () => {
  const { ReportsPage: HarnessReportsPage } = loadTsxModule(
    "apps/desktop/src/reports/page.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const emptySummary = (query) => ({
    as_of: "2026-12-22T02:00:00Z",
    filter: {
      company_id: query.company_id ?? null,
      company_name: null,
      position_id: query.position_id ?? null,
      position_title: null,
    },
    applications: 0,
    rubric_versions: [],
    stages: {
      received: 0,
      evaluating: 0,
      interview: 0,
      hired: 0,
      not_continuing: 0,
    },
    assessments: {
      scored: 0,
      not_assessed: 0,
      total_unknown: 0,
      ai_assisted: 0,
    },
    recommendations: { tot: 0, xem_xet: 0, pending: 0, loai: 0 },
    mandatory: { pass: 0, fail: 0, unknown: 0, not_required: 0 },
    ai_jobs: { completed: 0, queued: 0, running: 0, none: 0, failed: 0 },
  });
  const emptyRows = {
    as_of: "2026-12-22T02:00:00Z",
    sort: "total_desc",
    limit: 25,
    next_after: null,
    constraints: { page_size: 25, max_page_size: 100 },
    items: [],
  };

  const companyCalls = [];
  const positionCalls = [];
  const summaryScopes = [];
  const session = makeMockSession({
    GET: async (apiPath, options) => {
      const query = options?.params?.query ?? {};
      if (apiPath === "/staff/v1/companies") {
        const after = query.after ?? null;
        companyCalls.push({ after, limit: query.limit ?? null });
        const start = after === null ? 0 : Number(after.slice(5));
        const items = Array.from({ length: 20 }, (_, i) => {
          const n = start + i + 1;
          return { id: `comp-${String(n)}`, name: `Công ty ${String(n)}` };
        });
        return {
          response: { ok: true, status: 200 },
          data: {
            items,
            next_after: start + 20 < 420 ? `comp-${String(start + 20)}` : null,
            constraints: { max_page_size: 20 },
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        const after = query.after ?? null;
        positionCalls.push({ after, limit: query.limit ?? null });
        const start = after === null ? 0 : Number(after.slice(4));
        const items = Array.from({ length: 20 }, (_, i) => {
          const n = start + i + 1;
          return { id: `pos-${String(n)}`, title: `Vị trí ${String(n)}` };
        });
        return {
          response: { ok: true, status: 200 },
          data: {
            items,
            next_after: start + 20 < 420 ? `pos-${String(start + 20)}` : null,
            constraints: { max_page_size: 20 },
          },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        summaryScopes.push({
          company_id: query.company_id ?? null,
          position_id: query.position_id ?? null,
        });
        return {
          response: { ok: true, status: 200 },
          data: emptySummary(query),
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return { response: { ok: true, status: 200 }, data: emptyRows };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  clearScreenMemory();
  let view;
  let viewRepeat;
  try {
    view = mount(HarnessReportsPage, { session, blocked: false });
    const option = (value) =>
      view.find(
        (n) => n.props.role === "option" && n.props["data-value"] === value,
      );

    await view.waitFor(() => option("comp-420") !== null);
    assert.equal(companyCalls.length, 21);
    assert.equal(companyCalls[0].limit, null);
    assert.equal(companyCalls[1].limit, 20);
    assert.ok(option("comp-401"));
    assert.ok(option("comp-420"));

    option("comp-401").props.onClick();
    await view.flush();
    await view.waitFor(() => option("pos-420") !== null);
    assert.equal(positionCalls.length, 21);
    assert.equal(positionCalls[0].limit, null);
    assert.equal(positionCalls[1].limit, 20);
    assert.ok(option("pos-401"));

    option("pos-401").props.onClick();
    await view.flush();
    await view.waitFor(() =>
      summaryScopes.some(
        (s) => s.company_id === "comp-401" && s.position_id === "pos-401",
      ),
    );

    view.unmount();
    view = undefined;
    clearScreenMemory();

    // Repeated next_after cursor must terminate cleanly and deduplicate ids.
    let repeatCalls = 0;
    const repeatSession = makeMockSession({
      GET: async (apiPath, options) => {
        const query = options?.params?.query ?? {};
        if (apiPath === "/staff/v1/companies") {
          repeatCalls += 1;
          const after = query.after ?? null;
          return {
            response: { ok: true, status: 200 },
            data: {
              items:
                after === null
                  ? [{ id: "dup-1", name: "Công ty Lặp 1" }]
                  : [
                      { id: "dup-1", name: "Công ty Lặp 1" },
                      { id: "dup-2", name: "Công ty Lặp 2" },
                    ],
              next_after: "cursor-repeat",
              constraints: { max_page_size: 50 },
            },
          };
        }
        if (apiPath === "/staff/v1/reports/summary") {
          return {
            response: { ok: true, status: 200 },
            data: emptySummary(query),
          };
        }
        if (apiPath === "/staff/v1/reports/applications") {
          return { response: { ok: true, status: 200 }, data: emptyRows };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    viewRepeat = mount(HarnessReportsPage, {
      session: repeatSession,
      blocked: false,
    });
    await viewRepeat.waitFor(
      () =>
        viewRepeat.find(
          (n) => n.props.role === "option" && n.props["data-value"] === "dup-2",
        ) !== null,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    await viewRepeat.flush();
    assert.equal(repeatCalls, 2);
    assert.equal(
      viewRepeat.findAll(
        (n) => n.props.role === "option" && n.props["data-value"] === "dup-1",
      ).length,
      1,
    );
  } finally {
    view?.unmount();
    viewRepeat?.unmount();
    clearScreenMemory();
  }
});

test("N1 & N2: FactsTab shows Đọc CV when extraction is missing and StageDialog names its 409 reload button Tải lại", async () => {
  const { FactsTab: HarnessFactsTab } = loadTsxModule(
    "apps/desktop/src/applications/review/facts-tab.tsx",
  );
  const { FACTS_EMPTY_MESSAGE, usePdfFacts: useHarnessPdfFacts } =
    loadTsxModule("apps/desktop/src/documents/facts.tsx");
  const { StageDialog: HarnessStageDialog } = loadTsxModule(
    "apps/desktop/src/applications/stage-dialog.tsx",
  );

  let extractCalls = 0;
  let extracted = false;
  const factsSession = makeMockSession({
    GET: async (apiPath) => {
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        if (!extracted) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "FACT_EXTRACTION_REQUIRED",
              message: "CV chưa được đọc. Hãy đọc CV trước.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { document_id: "doc-old", version_number: 1, facts: [] },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
      ) {
        extractCalls += 1;
        extracted = true;
        return {
          response: { ok: true, status: 200 },
          data: { state: "complete" },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  function FactsHost() {
    const facts = useHarnessPdfFacts({
      session: factsSession,
      target: { candidate_id: "cand-1", revision: 1 },
      documentId: "doc-old",
      onChanged: () => {},
    });
    return HarnessReact.createElement(HarnessFactsTab, {
      facts,
      canWrite: true,
      goTo: () => {},
      headingLevel: 3,
    });
  }

  const factsView = mount(FactsHost, {});
  try {
    await factsView.waitFor(() =>
      factsView.text().includes("CV này chưa được đọc."),
    );
    const readBtn = factsView.find(
      (n) => n.type === "button" && n.text().trim() === "Đọc CV",
    );
    assert.ok(readBtn);
    readBtn.props.onClick();
    await factsView.waitFor(() => extractCalls === 1);
    await factsView.waitFor(() =>
      factsView.text().includes(FACTS_EMPTY_MESSAGE),
    );
    assert.equal(factsView.text().includes("0/0"), false);
  } finally {
    factsView.unmount();
  }

  let reloaded = 0;
  const stageView = mount(HarnessStageDialog, {
    record: {
      id: APP_1,
      candidate_id: "cand-1",
      company_id: "comp-1",
      company_name: "Công ty Mẫu",
      position_id: POS_1,
      position_title: "Kỹ sư Backend",
      revision: 2,
      scope_id: "scope-1",
      score: null,
      stage: "evaluating",
      stage_label: "Đang đánh giá",
      jd_id: "jd-1",
      jd_version: 1,
      rubric_definition_id: RUBRIC_1,
      rubric_version: 2,
    },
    constraints: { max_page_size: 100, page_size: 25, reason_characters: 500 },
    role: "recruiter",
    writable: true,
    pending: false,
    locked: false,
    error: {
      status: 409,
      record: {
        code: "APPLICATION_REVISION_CONFLICT",
        message: "Người khác vừa sửa mục này. Bấm Tải lại để xem bản mới.",
      },
    },
    notice: null,
    onClose: () => {},
    onReload: () => {
      reloaded += 1;
    },
    onRetry: () => {},
    onSubmit: () => {},
    onRestoreFocus: () => {},
  });
  try {
    const reloadBtn = stageView.find(
      (n) => n.type === "button" && n.text().trim() === "Tải lại",
    );
    assert.ok(reloadBtn);
    reloadBtn.props.onClick();
    assert.equal(reloaded, 1);
  } finally {
    stageView.unmount();
  }
});

test("Lỗi 7, 9, 14: AI/Assessment instructions name Đọc CV and Xem CV, ReportTable caption states Chưa rõ is not 0, and cross-candidate waiting notice names Mở ứng viên của thao tác", async () => {
  // Lỗi 7: AI_CV_TEXT_MISSING / AI_CV_TEXT_INVALID and AssessmentPanel hint.
  assert.ok(JOB_ERROR_MESSAGES.AI_CV_TEXT_MISSING.includes("“Đọc CV”"));
  assert.equal(
    JOB_ERROR_MESSAGES.AI_CV_TEXT_MISSING.includes("Trích xuất dữ kiện"),
    false,
  );
  assert.equal(
    JOB_ERROR_MESSAGES.AI_CV_TEXT_INVALID,
    "Không kiểm chứng được phần chữ đọc từ CV. Hãy chấm tay.",
  );

  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );
  const ctxWithUnreviewed = sampleContext({
    reviewable_facts: 2,
    facts: [],
    history: [],
    current_revision: 0,
    ai: "failed",
    ai_reason: "AI_CV_TEXT_MISSING",
    job: {
      id: "job-1",
      application_id: APP_1,
      state: "failed",
      error_code: "AI_CV_TEXT_MISSING",
      created_at: "2026-12-20T09:00:00Z",
      finished_at: "2026-12-20T09:01:00Z",
    },
  });
  const assessmentSession = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return { response: { ok: true, status: 200 }, data: ctxWithUnreviewed };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: ctxWithUnreviewed.job, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const assessView = mount(HarnessAssessmentPanel, {
    session: assessmentSession,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: () => HarnessReact.createElement("p", null, "Tab thông tin"),
    factsState: null,
    factsVersionNumber: null,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  try {
    await assessView.waitFor(() => assessView.text().includes("Xem từng mục"));
    assert.equal(assessView.text().includes("Xem PDF"), false);
    assert.equal(assessView.text().includes("Mở tab Dữ kiện"), false);
    const aiTabTrigger = assessView.find(
      (n) => n.props?.role === "tab" && n.text().trim() === "AI",
    );
    assert.ok(aiTabTrigger);
    aiTabTrigger.props.onClick();
    await assessView.waitFor(() => assessView.text().includes("“Đọc CV”"));
    assert.ok(assessView.text().includes("Thông tin trong CV"));
    assert.equal(assessView.text().includes("Trích xuất dữ kiện"), false);
  } finally {
    assessView.unmount();
  }

  // Lỗi 9: ReportTable caption states the sort order concisely.
  const tableHtml = renderWithUi(
    React.createElement(ReportTable, {
      rows: [sampleRow()],
      showPosition: true,
      label: "Bảng hồ sơ mẫu",
    }),
  );
  assert.ok(tableHtml.includes("Sắp xếp theo tổng điểm đã chấm."));

  // Lỗi 14: ApplicationsWorkspace waiting banner for another candidate names Mở ứng viên của thao tác.
  const { ApplicationsWorkspace: HarnessApplicationsWorkspace } = loadTsxModule(
    "apps/desktop/src/applications/workspace.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { MemorySessionState: HarnessSessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "synthetic-staff",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const appSession = new HarnessSessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-review-screens-ui",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  appSession.accept(appSession.ticket(), {
    token: "synthetic-token",
    identity,
  });
  appSession.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [],
            next_after: null,
            constraints: {
              page_size: 25,
              max_page_size: 100,
              reason_characters: 500,
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
  });

  const authority = staffAuthorityKey(appSession);
  const candA = {
    id: "cand-a",
    display_name: "Ứng viên A",
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-a",
    privacy_epoch: "epoch-a",
    revision: 1,
  };
  const candB = {
    id: "cand-b",
    display_name: "Ứng viên B",
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-b",
    privacy_epoch: "epoch-b",
    revision: 1,
  };
  const access = {
    identity,
    permissions: [
      "candidate.read",
      "candidate.write",
      "company.read",
      "position.read",
    ],
  };
  const opened = [];
  applicationCommands.begin(appSession, candA.id, {
    kind: "move",
    ticket: appSession.ticket(),
    key: "key-cand-a",
    authority,
    candidateId: candA.id,
    scopeId: candA.scope_id,
    privacyEpoch: candA.privacy_epoch,
    selectionAtStart: APP_1,
    applicationId: APP_1,
    body: { expected_revision: 1, target_stage: "interview", reason: null },
    active: false,
    completion: null,
  });

  const wsView = mount(HarnessApplicationsWorkspace, {
    session: appSession,
    candidate: candB,
    access,
    blocked: false,
    onOpenCandidate: (id) => {
      opened.push(id);
    },
  });
  try {
    await wsView.waitFor(() =>
      wsView
        .text()
        .includes("Chưa biết lần lưu của ứng viên khác đã xong chưa."),
    );
    assert.equal(wsView.text().includes("Bấm Kiểm tra lại"), false);
    const openOtherBtn = wsView.find(
      (n) =>
        n.type === "button" && n.text().trim() === "Mở ứng viên của thao tác",
    );
    assert.ok(openOtherBtn);
    openOtherBtn.props.onClick();
    assert.deepEqual(opened, [candA.id]);

    // On candidate A itself, the notice and button both refer to Kiểm tra lại.
    wsView.rerender({
      session: appSession,
      candidate: candA,
      access,
      blocked: false,
      onOpenCandidate: (id) => {
        opened.push(id);
      },
    });
    await wsView.flush();
    assert.ok(wsView.text().includes("Chưa biết đã lưu được chưa."));
    assert.ok(
      wsView.find(
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
      ),
    );
  } finally {
    applicationCommands.purge(appSession);
    wsView.unmount();
    appSession.clear();
  }
});

function findInside(node, pred) {
  if (!node || typeof node !== "object") return null;
  if (pred(node)) return node;
  for (const child of node.children ?? []) {
    const hit = findInside(child, pred);
    if (hit) return hit;
  }
  return null;
}

function findAllInside(node, pred, out = []) {
  if (!node || typeof node !== "object") return out;
  if (pred(node)) out.push(node);
  for (const child of node.children ?? []) findAllInside(child, pred, out);
  return out;
}

test("the shared list shows 25 rows and grows by 25", async () => {
  const { ReportList: HarnessReportList } = loadTsxModule(
    "apps/desktop/src/reports/list.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const { MemorySessionState: HarnessSessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );
  const session = new HarnessSessionState({
    instanceId: "inst-list",
    realmKey: "synthetic-list",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), {
    token: "tok",
    identity: {
      instance_id: "inst-list",
      tenant_id: "t1",
      user_id: "u1",
      session_id: "s-list-1",
      login_name: "recruiter.list",
      role: "recruiter",
      expires_at: "2099-01-01T00:00:00Z",
    },
  });

  const rows = [
    ...Array.from({ length: 20 }, (_, i) =>
      sampleRow({
        application_id: `scored-${String(i + 1)}`,
        candidate_name: `Ứng viên Đã Chấm ${String(i + 1)}`,
      }),
    ),
    ...Array.from({ length: 40 }, (_, i) =>
      sampleRow({
        application_id: `pending-${String(i + 1)}`,
        candidate_name: `Ứng viên Chưa Chấm ${String(i + 1)}`,
        score_group: "insufficient",
        assessment: null,
        ai_job_state: null,
      }),
    ),
  ];

  clearScreenMemory();
  const view = mount(HarnessReportList, {
    session,
    memoryKey: "reports.list",
    rows,
    showPosition: true,
    label: "Hồ sơ ứng tuyển",
    initialFilter: "all",
    comparable: false,
  });
  try {
    const root = view.find((n) => n.type === "div");
    assert.ok(root);
    root.querySelector = (selector) => {
      const match = /^\[data-report-open="([^"]+)"\]$/u.exec(selector);
      if (!match) return null;
      const id = match[1].replace(/\\(["\\])/gu, "$1");
      return findInside(root, (n) => n.props?.["data-report-open"] === id);
    };
    const openLinks = () =>
      view.findAll(
        (n) => n.type === "a" && n.props["data-report-open"] !== undefined,
      );
    assert.equal(openLinks().length, 25);
    assert.ok(view.text().includes("Chưa chấm (40)"));
    assert.ok(view.text().includes("Đang hiện 25 trên 60 hồ sơ"));

    globalThis.document.activeElement = null;
    const more1 = view.find(
      (n) => n.type === "button" && n.text().trim() === "Xem thêm 25 hồ sơ",
    );
    assert.ok(more1);
    more1.props.onClick();
    await view.flush();
    assert.equal(openLinks().length, 50);
    assert.ok(view.text().includes("Đang hiện 50 trên 60 hồ sơ"));
    assert.equal(
      globalThis.document.activeElement?.props?.["data-report-open"],
      "pending-6",
    );

    globalThis.document.activeElement = null;
    const more2 = view.find(
      (n) => n.type === "button" && n.text().trim() === "Xem thêm 10 hồ sơ",
    );
    assert.ok(more2);
    more2.props.onClick();
    await view.flush();
    assert.equal(openLinks().length, 60);
    assert.equal(
      globalThis.document.activeElement?.props?.["data-report-open"],
      "pending-31",
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.text().includes("Xem thêm")),
      null,
    );
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("ReportList hides a remembered search term when blind scoring mode changes", async () => {
  const { ReportList: HarnessReportList } = loadTsxModule(
    "apps/desktop/src/reports/list.tsx",
  );
  const { blindAlias: harnessAlias, setBlindScoring: setHarnessBlind } =
    loadTsxModule("apps/desktop/src/applications/blind.ts");
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const session = makeSession();
  const rows = [
    sampleRow({
      application_id: APP_1,
      candidate_name: "Nguyễn Văn An",
    }),
    sampleRow({
      application_id: APP_2,
      candidate_name: "Trần Quốc Bảo",
    }),
  ];

  setHarnessBlind(false);
  clearScreenMemory();
  const mountList = () =>
    mount(HarnessReportList, {
      session,
      memoryKey: "review.list",
      rows,
      showPosition: true,
      label: "Hồ sơ ứng tuyển",
      initialFilter: "all",
      comparable: false,
    });
  let view1 = null;
  let view2 = null;
  let view3 = null;
  try {
    view1 = mountList();
    view1
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "Nguyễn Văn An" } });
    await view1.flush();
    assert.equal(
      view1.findAll((n) => n.props["data-report-open"] !== undefined).length,
      1,
    );
    view1.unmount();
    view1 = null;

    // Turning blind scoring on before returning clears the real name and shows all rows.
    setHarnessBlind(true);
    view2 = mountList();
    assert.equal(view2.find((n) => n.type === "input")?.props.value, "");
    assert.equal(view2.text().includes("Nguyễn Văn An"), false);
    assert.equal(
      view2.findAll((n) => n.props["data-report-open"] !== undefined).length,
      2,
    );

    // Reverse: an alias typed under blind scoring clears once blind scoring turns off.
    const aliasFragment = harnessAlias(APP_2).slice(-4);
    view2
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: aliasFragment } });
    await view2.flush();
    assert.equal(
      view2.findAll((n) => n.props["data-report-open"] !== undefined).length,
      1,
    );
    view2.unmount();
    view2 = null;

    setHarnessBlind(false);
    view3 = mountList();
    assert.equal(view3.find((n) => n.type === "input")?.props.value, "");
    assert.equal(
      view3.findAll((n) => n.props["data-report-open"] !== undefined).length,
      2,
    );
  } finally {
    view1?.unmount();
    view2?.unmount();
    view3?.unmount();
    setHarnessBlind(false);
    clearScreenMemory();
    session.clear();
  }
});

test("ReportList keeps its live status mounted on empty results and moves focus to Tất cả on Xem tất cả", async () => {
  const { ReportList: HarnessReportList } = loadTsxModule(
    "apps/desktop/src/reports/list.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const session = makeSession();
  const rows = [
    sampleRow({
      application_id: APP_1,
      candidate_name: "Nguyễn Minh Anh",
    }),
    sampleRow({
      application_id: APP_2,
      candidate_name: "Trần Quốc Bảo",
      score_group: "insufficient",
      assessment: null,
      ai_job_state: null,
    }),
  ];

  clearScreenMemory();
  const view = mount(HarnessReportList, {
    session,
    memoryKey: "reports.list.focus",
    rows,
    showPosition: true,
    label: "Hồ sơ ứng tuyển",
    initialFilter: "all",
    comparable: false,
  });
  try {
    const statusNode = view.find((n) => n.props.role === "status");
    assert.ok(statusNode);
    assert.ok(statusNode.text().includes("Đang hiện 2 trên 2 hồ sơ"));

    view
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "không khớp ai" } });
    await view.flush();

    assert.equal(
      view.find((n) => n.props.role === "status"),
      statusNode,
    );
    assert.equal(statusNode.text().trim(), "Không có hồ sơ nào khớp.");

    const resetBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Xem tất cả",
    );
    assert.ok(resetBtn);
    resetBtn.focus();
    resetBtn.props.onClick();
    await view.flush();

    const allRadio = view.find(
      (n) => n.props.role === "radio" && n.text().includes("Tất cả (2)"),
    );
    assert.ok(allRadio);
    assert.equal(globalThis.document.activeElement, allRadio);
    assert.equal(allRadio.props["aria-checked"], true);
    assert.equal(
      view.find((n) => n.props.role === "status"),
      statusNode,
    );
    assert.ok(statusNode.text().includes("Đang hiện 2 trên 2 hồ sơ"));
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("ticks survive a filter", async () => {
  const { ReportList: HarnessReportList } = loadTsxModule(
    "apps/desktop/src/reports/list.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const { MemorySessionState: HarnessSessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );
  const session = new HarnessSessionState({
    instanceId: "inst-ticks",
    realmKey: "synthetic-ticks",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), {
    token: "tok",
    identity: {
      instance_id: "inst-ticks",
      tenant_id: "t1",
      user_id: "u1",
      session_id: "s-ticks-1",
      login_name: "recruiter.ticks",
      role: "recruiter",
      expires_at: "2099-01-01T00:00:00Z",
    },
  });

  const rows = [
    sampleRow({
      application_id: APP_1,
      candidate_name: "Nguyễn Minh Anh",
    }),
    sampleRow({
      application_id: APP_2,
      candidate_name: "Trần Quốc Bảo",
      score_group: "insufficient",
      assessment: null,
      ai_job_state: null,
    }),
  ];

  clearScreenMemory();
  const view = mount(HarnessReportList, {
    session,
    memoryKey: "position.list:pos-1",
    rows,
    showPosition: false,
    label: "Hồ sơ gắn với vị trí",
    initialFilter: "all",
    comparable: true,
  });
  try {
    // Compare checkboxes and CompareBar stay hidden until "So sánh ứng viên" is pressed.
    assert.equal(view.findAll((n) => n.props.role === "checkbox").length, 0);
    assert.equal(
      view.find((n) => n.props["aria-label"] === "So sánh hồ sơ"),
      null,
    );

    const toggleCompare = () =>
      view.find(
        (n) => n.type === "button" && n.text().trim() === "So sánh ứng viên",
      );
    assert.ok(toggleCompare());
    toggleCompare().props.onClick();
    await view.flush();

    const boxes = view.findAll((n) => n.props.role === "checkbox");
    assert.equal(boxes.length, 2);
    boxes[0].props.onClick();
    await view.flush();
    view.findAll((n) => n.props.role === "checkbox")[1].props.onClick();
    await view.flush();
    assert.ok(
      view.find((n) => n.type === "a" && n.text().trim() === "So sánh 2 hồ sơ"),
    );

    // Turning compare mode off and back on preserves ticked rows.
    toggleCompare().props.onClick();
    await view.flush();
    assert.equal(view.findAll((n) => n.props.role === "checkbox").length, 0);
    toggleCompare().props.onClick();
    await view.flush();
    assert.ok(
      view.find((n) => n.type === "a" && n.text().trim() === "So sánh 2 hồ sơ"),
    );

    // Filtering to "Đã chấm (1)" hides row 2 from the table, yet CompareBar still keeps 2 ticked.
    const scoredRadio = view.find(
      (n) => n.props.role === "radio" && n.text().includes("Đã chấm (1)"),
    );
    assert.ok(scoredRadio);
    scoredRadio.props.onClick();
    await view.flush();
    assert.equal(view.findAll((n) => n.props.role === "checkbox").length, 1);
    assert.ok(
      view.find((n) => n.type === "a" && n.text().trim() === "So sánh 2 hồ sơ"),
    );
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("ReportList reopens compare mode on remount when ticked rows are remembered", async () => {
  const { ReportList: HarnessReportList } = loadTsxModule(
    "apps/desktop/src/reports/list.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const session = makeSession();
  const rows = [
    sampleRow({ application_id: APP_1, candidate_name: "Nguyễn Minh Anh" }),
    sampleRow({ application_id: APP_2, candidate_name: "Trần Quốc Bảo" }),
  ];

  clearScreenMemory();
  const mountList = () =>
    mount(HarnessReportList, {
      session,
      memoryKey: "review.list.compare",
      rows,
      showPosition: true,
      label: "Hồ sơ ứng tuyển",
      initialFilter: "all",
      comparable: true,
    });
  let view1 = null;
  let view2 = null;
  try {
    view1 = mountList();
    view1
      .find(
        (n) => n.type === "button" && n.text().trim() === "So sánh ứng viên",
      )
      .props.onClick();
    await view1.flush();
    view1.findAll((n) => n.props.role === "checkbox")[0].props.onClick();
    await view1.flush();
    view1.findAll((n) => n.props.role === "checkbox")[1].props.onClick();
    await view1.flush();
    view1.unmount();
    view1 = null;

    view2 = mountList();
    const compareToggle = view2.find(
      (n) => n.type === "button" && n.text().trim() === "So sánh ứng viên",
    );
    assert.equal(compareToggle?.props["aria-pressed"], true);
    assert.equal(view2.findAll((n) => n.props.role === "checkbox").length, 2);
    assert.ok(
      view2.find(
        (n) => n.type === "a" && n.text().trim() === "So sánh 2 hồ sơ",
      ),
    );
  } finally {
    view1?.unmount();
    view2?.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("the scoring list opens on waiting applications", async () => {
  const { ReviewStart: HarnessReviewStart } = loadTsxModule(
    "apps/desktop/src/unavailable-views.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const { MemorySessionState: HarnessSessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );
  const session = new HarnessSessionState({
    instanceId: "inst-review-start",
    realmKey: "synthetic-review-start",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), {
    token: "tok",
    identity: {
      instance_id: "inst-review-start",
      tenant_id: "t1",
      user_id: "u1",
      session_id: "s-rs-1",
      login_name: "recruiter.rs",
      role: "recruiter",
      expires_at: "2099-01-01T00:00:00Z",
    },
  });
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            items: [
              sampleRow({
                application_id: APP_1,
                candidate_name: "Nguyễn Đã Chấm",
              }),
              sampleRow({
                application_id: APP_2,
                candidate_name: "Trần Chờ Chấm",
                score_group: "insufficient",
                assessment: null,
                ai_job_state: null,
              }),
            ],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  clearScreenMemory();
  const view = mount(HarnessReviewStart, {
    session,
    openCandidates: () => {},
    openPositions: () => {},
  });
  try {
    await view.waitFor(() => view.text().includes("Trần Chờ Chấm"));
    const pendingBtn = view.find(
      (n) => n.props.role === "radio" && n.text().includes("Chờ chấm (1)"),
    );
    assert.ok(pendingBtn);
    assert.equal(pendingBtn.props["aria-checked"], true);
    assert.equal(pendingBtn.props["data-state"], "on");
    assert.equal(view.text().includes("Nguyễn Đã Chấm"), false);
    // Compare controls stay opt-in on ReviewStart.
    assert.equal(view.findAll((n) => n.props.role === "checkbox").length, 0);
    assert.ok(
      view.find(
        (n) => n.type === "button" && n.text().trim() === "So sánh ứng viên",
      ),
    );
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("ReviewStart checks locked_by_consent before using newcomer empty text", async () => {
  const { ReviewStart: HarnessReviewStart } = loadTsxModule(
    "apps/desktop/src/unavailable-views.tsx",
  );
  const { MemorySessionState: HarnessSessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );

  function makeEmptySession(getSummary) {
    const session = new HarnessSessionState({
      instanceId: "inst-review-empty",
      realmKey: "synthetic-review-empty",
      mode: "standalone",
      origin: "http://127.0.0.1:1",
      timeoutMs: 1000,
    });
    session.accept(session.ticket(), {
      token: "tok",
      identity: {
        instance_id: "inst-review-empty",
        tenant_id: "t1",
        user_id: "u1",
        session_id: "s-re-1",
        login_name: "recruiter.re",
        role: "recruiter",
        expires_at: "2099-01-01T00:00:00Z",
      },
    });
    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/reports/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              as_of: "2026-12-22T02:00:00Z",
              sort: "total_desc",
              limit: 25,
              next_after: null,
              items: [],
            },
          };
        }
        if (apiPath === "/staff/v1/reports/summary") {
          return getSummary();
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    return session;
  }

  const zeroSummary = (lockedByConsent) => ({
    response: { ok: true, status: 200 },
    data: {
      as_of: "2026-12-22T02:00:00Z",
      filter: {
        company_id: null,
        company_name: null,
        position_id: null,
        position_title: null,
      },
      applications: 0,
      locked_by_consent: lockedByConsent,
      stages: {
        received: 0,
        evaluating: 0,
        interview: 0,
        hired: 0,
        not_continuing: 0,
      },
      assessments: {
        scored: 0,
        total_unknown: 0,
        not_assessed: 0,
        ai_assisted: 0,
      },
      recommendations: { tot: 0, xem_xet: 0, loai: 0, pending: 0 },
      mandatory: { passed: 0, failed: 0, unknown: 0, not_required: 0 },
      ai_jobs: { none: 0, queued: 0, running: 0, completed: 0, failed: 0 },
      rubric_versions: [],
    },
  });

  // 1. Locked profiles > 0: shows expired-consent notice and button to Ứng viên.
  {
    let candidatesOpened = 0;
    let resolveSummary;
    const summaryPromise = new Promise((resolve) => {
      resolveSummary = resolve;
    });
    const session = makeEmptySession(() => summaryPromise);
    const view = mount(HarnessReviewStart, {
      session,
      openCandidates: () => {
        candidatesOpened += 1;
      },
      openPositions: () => {},
    });
    try {
      await view.flush();
      assert.equal(view.text().includes("Chưa có CV nào để chấm"), false);

      resolveSummary(zeroSummary(4));
      await view.waitFor(() =>
        view
          .text()
          .includes(
            "4 hồ sơ đang khóa vì đồng ý đã hết hạn. Mở Ứng viên để gia hạn.",
          ),
      );
      assert.equal(view.text().includes("Chưa có CV nào để chấm"), false);
      const openBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Mở Ứng viên",
      );
      assert.ok(openBtn);
      openBtn.props.onClick();
      assert.equal(candidatesOpened, 1);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 2. Locked profiles === 0: shows newcomer copy and opens positions.
  {
    let positionsOpened = 0;
    let summaryCalls = 0;
    const session = makeEmptySession(async () => {
      summaryCalls += 1;
      if (summaryCalls === 1) {
        return {
          response: { ok: false, status: 503 },
          error: { code: "REPORT_UNAVAILABLE", message: "Tạm gián đoạn." },
        };
      }
      return zeroSummary(0);
    });
    const view = mount(HarnessReviewStart, {
      session,
      openCandidates: () => {},
      openPositions: () => {
        positionsOpened += 1;
      },
    });
    try {
      await view.waitFor(() => view.text().includes("Tạm gián đoạn."));
      const retryBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Thử lại",
      );
      assert.ok(retryBtn);
      retryBtn.props.onClick();
      await view.flush();

      await view.waitFor(() =>
        view
          .text()
          .includes("Chưa có CV nào để chấm. Mở một vị trí rồi bấm Nạp CV."),
      );
      const posBtn = view.find(
        (n) =>
          n.type === "button" && n.text().trim() === "Mở vị trí tuyển dụng",
      );
      assert.ok(posBtn);
      posBtn.props.onClick();
      assert.equal(positionsOpened, 1);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("after a save the scoring bar offers the next application", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { blindAlias: harnessAlias, setBlindScoring: setHarnessBlind } =
    loadTsxModule("apps/desktop/src/applications/blind.ts");
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );

  let savedRevision = 0;
  let boardCalls = 0;
  let boardStatus = 200;
  const opened = [];

  const makeCtx = () =>
    sampleContext({
      application_id: APP_1,
      current_revision: savedRevision,
      history:
        savedRevision > 0
          ? [
              {
                ...sampleContext().history[0],
                revision: savedRevision,
              },
            ]
          : [],
      facts: [],
      reviewable_facts: 0,
    });

  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
            constraints: { reason_characters: 500 },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return { response: { ok: true, status: 200 }, data: makeCtx() };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "none",
            document_id: null,
            version_number: null,
            version: "tl-v1",
            as_of: { year: 2026, month: 12 },
            work_months: 0,
            omitted: 0,
            notes_omitted: 0,
            spans: [],
            notes: [],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "none",
            document_id: null,
            version_number: null,
            version: "ig-v1",
            items: [],
          },
        };
      }
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        boardCalls += 1;
        if (boardStatus !== 200) {
          return { response: { ok: false, status: boardStatus }, error: {} };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-1",
              company_id: "comp-1",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              title: "Lô 1",
              rubric_version: 2,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: [
              {
                application_id: APP_1,
                candidate_id: "cand-1",
                candidate_name: REAL_NAME,
                added_at: "2026-12-10T08:00:00Z",
                stage: "evaluating",
                integrity: null,
                rubric_version: 2,
                rubric_matches_run: true,
                document: {
                  upload: "ready",
                  document_id: null,
                  extraction: "complete",
                },
                confirmed: { total: null, exact_total: null },
                confirmed_elsewhere: null,
                ai_job: null,
                pinned_job: null,
                ai_proposal: null,
                ai_estimate: null,
                ai_partial_estimate: null,
                ai_coverage: null,
              },
              {
                application_id: "app-2",
                candidate_id: "cand-2",
                candidate_name: "Trần Bình",
                added_at: "2026-12-10T08:01:00Z",
                stage: "received",
                integrity: null,
                rubric_version: 2,
                rubric_matches_run: true,
                document: {
                  upload: "ready",
                  document_id: null,
                  extraction: "complete",
                },
                confirmed: null,
                confirmed_elsewhere: null,
                ai_job: null,
                pinned_job: null,
                ai_proposal: null,
                ai_estimate: { total: "4.10", exact_total: "4.10" },
                ai_partial_estimate: null,
                ai_coverage: null,
              },
            ],
            partial_rule: { min_weight_percent: 60, min_known: 2 },
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        savedRevision += 1;
        return {
          response: { ok: true, status: 201 },
          data: {
            assessment: {
              ...sampleContext().history[0],
              id: `rev-${String(savedRevision)}`,
              revision: savedRevision,
            },
            replayed: false,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  setHarnessBlind(false);
  clearScreenMemory();
  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    runId: "run-1",
    openReview: (appId, rId) => {
      opened.push([appId, rId]);
    },
    blocked: false,
  });
  try {
    // 1. Before saving: no "Hồ sơ tiếp theo", back link points to screening run.
    await view.waitFor(() =>
      view.find(
        (n) => n.type === "button" && n.text().includes("Lưu đánh giá"),
      ),
    );
    assert.equal(view.text().includes("Hồ sơ tiếp theo"), false);
    assert.equal(boardCalls, 0);
    const backLink = view.find(
      (n) => n.type === "a" && n.text().includes("Về lượt sàng lọc"),
    );
    assert.ok(backLink);
    assert.equal(backLink.props.href, "#screening/run-1");

    // 2. Save succeeds: reason field & save button hide, focus moves to "Đã lưu đánh giá.", GET board called once.
    view
      .find((n) => n.type === "button" && n.text().includes("Lưu đánh giá"))
      .props.onClick();
    await view.waitFor(() =>
      view.find(
        (n) =>
          n.type === "button" &&
          n.text().includes("Hồ sơ tiếp theo: Trần Bình"),
      ),
    );
    assert.equal(boardCalls, 1);
    assert.equal(
      view.find((n) => n.type === "input"),
      null,
    );
    assert.equal(globalThis.document.activeElement?.text(), "Đã lưu đánh giá.");

    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text().includes("Hồ sơ tiếp theo: Trần Bình"),
      )
      .props.onClick();
    assert.deepEqual(opened, [["app-2", "run-1"]]);

    // 3. Blind mode shows alias instead of real name on the next-application button.
    setHarnessBlind(true);
    await view.flush();
    assert.ok(
      view.find(
        (n) =>
          n.type === "button" &&
          n.text().includes(`Hồ sơ tiếp theo: ${harnessAlias("app-2")}`),
      ),
    );
    assert.equal(view.text().includes("Trần Bình"), false);
    setHarnessBlind(false);
    await view.flush();

    // 4. Editing again opens reason field & "Lưu điểm đã sửa"; reverting back to clean keeps field open.
    const pickPythonLevel = (level) => {
      view
        .find(
          (n) =>
            n.props.role === "radio" &&
            n.props["aria-label"] === `Mức ${String(level)}`,
        )
        .props.onClick();
    };
    pickPythonLevel(5);
    await view.waitFor(() => view.find((n) => n.type === "input"));
    assert.ok(view.text().includes("Vì sao bạn sửa điểm? (bắt buộc)"));
    assert.ok(
      view.find(
        (n) => n.type === "button" && n.text().includes("Lưu điểm đã sửa"),
      ),
    );
    assert.ok(view.text().includes("Ghi vì sao sửa rồi mới lưu được."));
    // Back to the saved level: the draft is clean again, the reason field stays open under the cursor.
    pickPythonLevel(4);
    await view.flush();
    assert.equal(view.text().includes("Bản đang sửa"), false);
    assert.ok(view.find((n) => n.type === "input"));

    // 5. Saving again when board returns 500 keeps "Đã lưu đánh giá." and offers "Thử lại".
    boardStatus = 500;
    view
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "Bổ sung nhận xét" } });
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Lưu điểm đã sửa"))
      .props.onClick();
    await view.waitFor(() =>
      view.text().includes("Chưa tìm được hồ sơ tiếp theo."),
    );
    assert.ok(view.text().includes("Đã lưu đánh giá."));
    assert.ok(
      view.find((n) => n.type === "button" && n.text().trim() === "Thử lại"),
    );
  } finally {
    view.unmount();
    setHarnessBlind(false);
    clearScreenMemory();
  }
});

test("NextApplicationLine keeps a live status region for loading, error and empty states and moves focus there on Thử lại", async () => {
  const { NextApplicationLine: HarnessNextLine } = loadTsxModule(
    "apps/desktop/src/applications/review/next-application-view.tsx",
  );
  let boardCalls = 0;
  let releaseRetry;
  const retryGate = new Promise((resolve) => {
    releaseRetry = resolve;
  });
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        boardCalls += 1;
        if (boardCalls === 1) {
          return { response: { ok: false, status: 500 }, error: {} };
        }
        await retryGate;
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-1",
              company_id: "comp-1",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              title: "Lô mẫu",
              rubric_version: 2,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: [],
            partial_rule: { min_weight_percent: 60, min_known: 2 },
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessNextLine, {
    session,
    current: { applicationId: APP_1, positionId: POS_1 },
    runId: "run-1",
    open() {},
  });
  try {
    await view.waitFor(() =>
      view.text().includes("Chưa tìm được hồ sơ tiếp theo."),
    );
    const statusNode = view.find((n) => n.props.role === "status");
    assert.ok(statusNode);
    assert.equal(statusNode.props.tabIndex, -1);
    assert.equal(statusNode.text(), "Chưa tìm được hồ sơ tiếp theo.");

    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Thử lại",
    );
    assert.ok(retryBtn);
    retryBtn.focus();
    retryBtn.props.onClick();
    await view.flush();

    assert.equal(
      view.find((n) => n.type === "button" && n.text().trim() === "Thử lại"),
      null,
    );
    assert.equal(globalThis.document.activeElement, statusNode);
    assert.equal(statusNode.isConnected, true);
    assert.equal(statusNode.text(), "Đang tìm hồ sơ tiếp theo…");

    releaseRetry();
    await view.waitFor(() =>
      view.text().includes("Không còn hồ sơ nào cần chấm tiếp trong lượt này."),
    );
    assert.equal(
      view.find((n) => n.props.role === "status"),
      statusNode,
    );
    assert.equal(
      statusNode.text(),
      "Không còn hồ sơ nào cần chấm tiếp trong lượt này.",
    );
  } finally {
    releaseRetry();
    view.unmount();
  }

  const posView = mount(HarnessNextLine, {
    session,
    current: { applicationId: APP_1, positionId: POS_1 },
    runId: null,
    open() {},
  });
  try {
    await posView.waitFor(() =>
      posView
        .text()
        .includes("Không còn hồ sơ nào cần chấm tiếp ở vị trí này."),
    );
    const statusNode = posView.find((n) => n.props.role === "status");
    assert.ok(statusNode);
    assert.equal(
      statusNode.text(),
      "Không còn hồ sơ nào cần chấm tiếp ở vị trí này.",
    );
  } finally {
    posView.unmount();
  }
});

test("compare start picks the position with the most scored applications when no position is in the route", async () => {
  const { ComparePage: HarnessComparePage } = loadTsxModule(
    "apps/desktop/src/compare/page.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const { MemorySessionState: HarnessSessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );

  const session = new HarnessSessionState({
    instanceId: "inst-cmp-n2",
    realmKey: "synthetic-cmp-n2",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), {
    token: "tok",
    identity: {
      instance_id: "inst-cmp-n2",
      tenant_id: "t1",
      user_id: "u1",
      session_id: "s-cmp-n2",
      login_name: "recruiter.cmp",
      role: "recruiter",
      expires_at: "2099-01-01T00:00:00Z",
    },
  });

  const rows = [
    sampleRow({
      application_id: "pos-a-1",
      position_id: "pos-a",
      position_title: "Vị trí A",
      candidate_name: "An A1",
    }),
    sampleRow({
      application_id: "pos-a-2",
      position_id: "pos-a",
      position_title: "Vị trí A",
      candidate_name: "Bình A2",
      score_group: "insufficient",
      assessment: null,
    }),
    sampleRow({
      application_id: "pos-b-1",
      position_id: "pos-b",
      position_title: "Vị trí B",
      candidate_name: "Chi B1",
    }),
    sampleRow({
      application_id: "pos-b-2",
      position_id: "pos-b",
      position_title: "Vị trí B",
      candidate_name: "Dũng B2",
    }),
  ];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 50,
            next_after: null,
            items: rows,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  let wentReview = 0;
  clearScreenMemory();
  const view = mount(HarnessComparePage, {
    session,
    positionId: null,
    applicationIds: [],
    onGoReview: () => {
      wentReview += 1;
    },
  });
  try {
    await view.waitFor(() => view.text().includes("Chi B1"));
    // Preselected position B (2 scored > 1 scored), filter starts at "Đã chấm", compare checkboxes shown immediately.
    assert.ok(view.text().includes("Dũng B2"));
    assert.equal(view.text().includes("An A1"), false);
    const scoredRadio = view.find(
      (n) => n.props.role === "radio" && n.text().includes("Đã chấm (2)"),
    );
    assert.ok(scoredRadio);
    assert.equal(scoredRadio.props["aria-checked"], true);
    assert.equal(view.findAll((n) => n.props.role === "checkbox").length, 2);

    // Switching to position A (only 1 scored) shows the N2 too-few message and "Đi chấm điểm" button.
    const posAOption = view.find(
      (n) => n.props.role === "option" && n.props["data-value"] === "pos-a",
    );
    assert.ok(posAOption);
    posAOption.props.onClick();
    await view.flush();
    assert.ok(view.text().includes("Vị trí này chưa đủ 2 hồ sơ đã chấm."));
    const goReviewBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Đi chấm điểm",
    );
    assert.ok(goReviewBtn);
    goReviewBtn.props.onClick();
    assert.equal(wentReview, 1);
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("compare start counts Unknown-total assessments as scored and opens on all rows when fewer than two have a total", async () => {
  const { ComparePage: HarnessComparePage } = loadTsxModule(
    "apps/desktop/src/compare/page.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const unknownAssessment = {
    revision: 1,
    total: null,
    exact_total: null,
    recommendation: "pending",
    mandatory: "unknown",
    rubric_version: 2,
    assessed_at: "2026-12-10T09:00:00+07:00",
    ai_assisted: false,
  };
  const rows = [
    sampleRow({
      application_id: "pos-a-1",
      position_id: "pos-a",
      position_title: "Vị trí A",
      candidate_name: "An A1",
    }),
    sampleRow({
      application_id: "pos-a-2",
      position_id: "pos-a",
      position_title: "Vị trí A",
      candidate_name: "Bình A2",
      score_group: "insufficient",
      assessment: null,
    }),
    sampleRow({
      application_id: "pos-b-1",
      position_id: "pos-b",
      position_title: "Vị trí B",
      candidate_name: "Chi B1",
      score_group: "insufficient",
      assessment: unknownAssessment,
    }),
    sampleRow({
      application_id: "pos-b-2",
      position_id: "pos-b",
      position_title: "Vị trí B",
      candidate_name: "Dũng B2",
      score_group: "insufficient",
      assessment: unknownAssessment,
    }),
  ];
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 50,
            next_after: null,
            items: rows,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  clearScreenMemory();
  const view = mount(HarnessComparePage, {
    session,
    positionId: null,
    applicationIds: [],
    onGoReview: () => {},
  });
  try {
    await view.waitFor(() => view.text().includes("Chi B1"));
    assert.ok(view.text().includes("Dũng B2"));
    assert.ok(view.text().includes("Đã chấm, còn mục Chưa rõ (2)"));
    assert.equal(
      view.text().includes("Vị trí này chưa đủ 2 hồ sơ đã chấm."),
      false,
    );
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Đi chấm điểm",
      ),
      null,
    );
    const allRadio = view.find(
      (n) => n.props.role === "radio" && n.text().includes("Tất cả (2)"),
    );
    assert.equal(allRadio?.props["aria-checked"], true);
    assert.equal(view.findAll((n) => n.props.role === "checkbox").length, 2);
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("compare start remembers chosen position and keeps #compare/<id> at Tất cả after visiting #compare", async () => {
  const { ComparePage: HarnessComparePage } = loadTsxModule(
    "apps/desktop/src/compare/page.tsx",
  );
  const { clearScreenMemory, rememberScreen } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const rows = [
    sampleRow({
      application_id: "pos-a-1",
      position_id: "pos-a",
      position_title: "Vị trí A",
      candidate_name: "An A1",
    }),
    sampleRow({
      application_id: "pos-a-2",
      position_id: "pos-a",
      position_title: "Vị trí A",
      candidate_name: "Bình A2",
    }),
    sampleRow({
      application_id: "pos-a-3",
      position_id: "pos-a",
      position_title: "Vị trí A",
      candidate_name: "Cúc A3",
    }),
    sampleRow({
      application_id: "pos-b-1",
      position_id: "pos-b",
      position_title: "Vị trí B",
      candidate_name: "Chi B1",
    }),
    sampleRow({
      application_id: "pos-b-2",
      position_id: "pos-b",
      position_title: "Vị trí B",
      candidate_name: "Dũng B2",
    }),
    sampleRow({
      application_id: "pos-b-3",
      position_id: "pos-b",
      position_title: "Vị trí B",
      candidate_name: "Em B3",
      score_group: "insufficient",
      assessment: null,
    }),
  ];
  const session = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/reports/applications") {
        const positionId = options?.params?.query?.position_id;
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 50,
            next_after: null,
            items: positionId
              ? rows.filter((row) => row.position_id === positionId)
              : rows,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  clearScreenMemory();
  let view1 = null;
  let view2 = null;
  let view3 = null;
  try {
    // 1. Default is pos-a (3 scored); switch to pos-b, tick two people, unmount.
    view1 = mount(HarnessComparePage, {
      session,
      positionId: null,
      applicationIds: [],
      onGoReview: () => {},
    });
    await view1.waitFor(() => view1.text().includes("An A1"));
    view1
      .find(
        (n) => n.props.role === "option" && n.props["data-value"] === "pos-b",
      )
      .props.onClick();
    await view1.flush();
    assert.ok(view1.text().includes("Chi B1"));
    assert.equal(view1.text().includes("Em B3"), false);
    const bBoxes = view1.findAll((n) => n.props.role === "checkbox");
    bBoxes[0].props.onClick();
    await view1.flush();
    view1.findAll((n) => n.props.role === "checkbox")[1].props.onClick();
    await view1.flush();
    view1.unmount();
    view1 = null;

    // 2. Remounting #compare restores pos-b and its two ticks.
    view2 = mount(HarnessComparePage, {
      session,
      positionId: null,
      applicationIds: [],
      onGoReview: () => {},
    });
    await view2.waitFor(() => view2.text().includes("Chi B1"));
    assert.equal(view2.text().includes("An A1"), false);
    assert.ok(
      view2.find(
        (n) => n.type === "a" && n.text().trim() === "So sánh 2 hồ sơ",
      ),
    );
    view2.unmount();
    view2 = null;

    // 3. Opening #compare/pos-b ("Chọn lại hồ sơ") still opens at "Tất cả" so unscored ticked rows are visible.
    rememberScreen(session, "compare.chosen:pos-b", ["pos-b-1", "pos-b-3"]);
    view3 = mount(HarnessComparePage, {
      session,
      positionId: "pos-b",
      applicationIds: [],
      onGoReview: () => {},
    });
    await view3.waitFor(() => view3.text().includes("Em B3"));
    const allRadio = view3.find(
      (n) => n.props.role === "radio" && n.text().includes("Tất cả (3)"),
    );
    assert.equal(allRadio?.props["aria-checked"], true);
    assert.ok(
      view3.find(
        (n) => n.type === "a" && n.text().trim() === "So sánh 2 hồ sơ",
      ),
    );
  } finally {
    view1?.unmount();
    view2?.unmount();
    view3?.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("E3 & N4: ReviewHeader warns when active consent ends within 2 days, stays silent at 5 days, and keeps warning + Hiện lại tên ứng viên in blind mode", () => {
  const session = makeSession();
  const soonIso = new Date(Date.now() + 30 * 60 * 60 * 1000).toISOString();
  const laterIso = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  const warningText =
    "Đồng ý của ứng viên còn 1 ngày, gia hạn trong hồ sơ ứng viên.";

  const renderHeader = ({ consentExpiresAt, blindOn }) =>
    renderWithUi(
      React.createElement(ReviewHeader, {
        session,
        loaded: {
          application: {
            id: APP_1,
            candidate_id: "cand-1",
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            company_name: "Công ty Mẫu Phương Đông",
            stage_label: "Đang đánh giá",
          },
          candidate: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            consent_expires_at: consentExpiresAt,
          },
          access: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
            constraints: { reason_characters: 500 },
          },
        },
        runId: null,
        candidateId: "cand-1",
        blocked: false,
        blindOn,
        timelineReport: null,
        integrityReport: null,
        reportsLoading: false,
        onOpenIntegrity() {},
        onMoved() {},
        onAccessLost() {},
      }),
    );

  // Active consent ending in 30 hours shows the 1-day warning and "Ẩn tên khi chấm" without aria-pressed.
  const soonHtml = renderHeader({
    consentExpiresAt: soonIso,
    blindOn: false,
  });
  assert.ok(soonHtml.includes(warningText));
  assert.ok(soonHtml.includes("Ẩn tên khi chấm"));
  assert.equal(soonHtml.includes("aria-pressed"), false);

  // Active consent with 5 days left shows no warning.
  const laterHtml = renderHeader({
    consentExpiresAt: laterIso,
    blindOn: false,
  });
  assert.equal(laterHtml.includes("Đồng ý của ứng viên"), false);
  assert.equal(laterHtml.includes("gia hạn trong hồ sơ ứng viên"), false);

  // Active consent ending in 30 hours with blind scoring ON keeps warning, hides real name, and renders "Hiện lại tên ứng viên" in place with BLIND_NOTE in role="status".
  const { BLIND_NOTE } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  setBlindScoring(true);
  let blindSoonHtml;
  try {
    blindSoonHtml = renderHeader({
      consentExpiresAt: soonIso,
      blindOn: true,
    });
  } finally {
    setBlindScoring(false);
  }
  assert.ok(blindSoonHtml.includes(warningText));
  assert.equal(blindSoonHtml.includes(REAL_NAME), false);
  assert.equal(blindSoonHtml.includes("Nguyễn Minh Anh"), false);
  assert.ok(blindSoonHtml.includes(blindAlias(APP_1)));
  assert.ok(blindSoonHtml.includes("Hiện lại tên ứng viên"));
  assert.equal(blindSoonHtml.includes("Ẩn tên khi chấm"), false);
  assert.equal(blindSoonHtml.includes("aria-pressed"), false);
  assert.ok(blindSoonHtml.includes(BLIND_NOTE));
  assert.equal(soonHtml.includes(BLIND_NOTE), false);
});

test("BlindToggle in ReviewHeader keeps focus on the same button and updates the always-mounted status notice", async () => {
  const { ReviewHeader: HarnessReviewHeader } = loadTsxModule(
    "apps/desktop/src/applications/review/review-header.tsx",
  );
  const { useBlindScoring: useHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
  const { BLIND_NOTE, setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const session = makeSession();
  function Wrapper() {
    const blindOn = useHarnessBlind();
    return HarnessReact.createElement(HarnessReviewHeader, {
      session,
      loaded: {
        application: {
          id: APP_1,
          candidate_id: "cand-1",
          company_id: "comp-1",
          company_name: "Công ty Mẫu Phương Đông",
          position_id: POS_1,
          position_title: "Kỹ sư Backend",
          stage: "evaluating",
          stage_label: "Đang đánh giá",
          revision: 1,
          score: null,
        },
        candidate: {
          id: "cand-1",
          display_name: REAL_NAME,
          consent_status: "active",
          consent_expires_at: "2099-01-01T00:00:00Z",
          archived_at: null,
          scope_id: "scope-1",
          privacy_epoch: "epoch-1",
          revision: 1,
        },
        access: {
          identity: session.identity(),
          permissions: ["candidate.read", "candidate.write"],
          constraints: { reason_characters: 500 },
        },
      },
      runId: null,
      blocked: false,
      blindOn,
      timelineReport: null,
      integrityReport: null,
      reportsLoading: false,
      onOpenIntegrity() {},
      onMoved() {},
      onAccessLost() {},
    });
  }

  setHarnessBlind(false);
  const view = mount(Wrapper);
  try {
    const toggleBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Ẩn tên khi chấm"),
    );
    const statusNode = view.find((n) => n.props.role === "status");
    assert.ok(toggleBtn);
    assert.ok(statusNode);
    assert.equal(statusNode.text(), "");

    toggleBtn.focus();
    toggleBtn.props.onClick();
    await view.flush();

    assert.equal(globalThis.document.activeElement, toggleBtn);
    assert.equal(toggleBtn.isConnected, true);
    assert.ok(toggleBtn.text().includes("Hiện lại tên ứng viên"));
    assert.equal(
      view.findAll(
        (n) =>
          n.type === "button" &&
          (n.text().includes("Ẩn tên khi chấm") ||
            n.text().includes("Hiện lại tên ứng viên")),
      ).length,
      1,
    );
    assert.equal(
      view.find((n) => n.props.role === "status"),
      statusNode,
    );
    assert.equal(statusNode.text(), BLIND_NOTE);

    toggleBtn.props.onClick();
    await view.flush();

    assert.equal(globalThis.document.activeElement, toggleBtn);
    assert.equal(toggleBtn.isConnected, true);
    assert.ok(toggleBtn.text().includes("Ẩn tên khi chấm"));
    assert.equal(
      view.find((n) => n.props.role === "status"),
      statusNode,
    );
    assert.equal(statusNode.text(), "");
  } finally {
    view.unmount();
    setHarnessBlind(false);
  }
});

test("AssessmentPanel prompts through UnsavedDraftProvider when leaving while dirty, and switching AssessmentPanel tabs never prompts or drops the draft", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );
  const {
    UnsavedDraftProvider: HarnessUnsavedDraftProvider,
    useUnsavedDraft: useHarnessUnsavedDraft,
  } = loadTsxModule("apps/desktop/src/unsaved-guard.tsx");

  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            current_revision: 0,
            history: [],
            facts: [],
            reviewable_facts: 0,
          }),
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  let guard = null;
  function PanelHost() {
    guard = useHarnessUnsavedDraft();
    return HarnessReact.createElement(HarnessAssessmentPanel, {
      session,
      applicationId: APP_1,
      canWrite: true,
      headingLevel: 2,
      refreshKey: 0,
      facts: null,
      factsState: null,
      factsVersionNumber: null,
      viewingNewestCv: true,
      otherCvVersions: [],
      onOpenCv: null,
      integrity: null,
      integrityCount: 0,
      openIntegrity: 0,
      afterSave: null,
    });
  }

  function Wrapper() {
    return HarnessReact.createElement(
      HarnessUnsavedDraftProvider,
      null,
      HarnessReact.createElement(PanelHost, null),
    );
  }

  const view = mount(Wrapper, {});
  try {
    await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
    assert.equal(guard.isDirty(), false);

    // Check whole-CV attestation and pick level 3 on criterion 1.
    view.find((n) => n.props.role === "checkbox").props.onClick();
    await view.waitFor(() => view.text().includes("Bản đang sửa"));
    const level3 = view.find(
      (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 3",
    );
    assert.ok(level3);
    level3.props.onClick();
    await view.flush();
    assert.equal(guard.isDirty(), true);

    // Switching tabs inside AssessmentPanel while dirty must NOT prompt or lose the draft.
    const historyTab = view.find(
      (n) => n.props.role === "tab" && n.text().includes("Lịch sử"),
    );
    assert.ok(historyTab);
    historyTab.props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    const scoreTab = view.find(
      (n) => n.props.role === "tab" && n.text().includes("Chấm điểm"),
    );
    scoreTab.props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.ok(view.text().includes("Bản đang sửa"));
    assert.equal(
      view.find(
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 3",
      )?.props["data-state"],
      "on",
    );

    // Attempting to leave opens the shared confirmation dialog.
    let left = 0;
    guard.confirmLeave(() => {
      left += 1;
    });
    await view.flush();
    const dialog = view.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.ok(dialog.text().includes("Bản nháp đánh giá chưa lưu"));
    assert.equal(left, 0);

    // Staying keeps the draft intact.
    view
      .find(
        (n) => n.type === "button" && n.text().includes("Ở lại tiếp tục chấm"),
      )
      .props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.equal(left, 0);
    assert.ok(view.text().includes("Bản đang sửa"));
    assert.equal(
      view.find(
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 3",
      )?.props["data-state"],
      "on",
    );

    // Confirming runs the leave action and closes the dialog.
    guard.confirmLeave(() => {
      left += 1;
    });
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Rời màn hình"))
      .props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.equal(left, 1);
  } finally {
    view.unmount();
  }
});

test("the stage changes from the scoring screen", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );

  const stagePosts = [];
  const assessmentPosts = [];
  let app = {
    id: APP_1,
    candidate_id: "cand-1",
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 3,
    jd_version: 1,
    rubric_version: 2,
    score: null,
    archived_at: null,
  };
  let savedRevision = 0;

  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return { response: { ok: true, status: 200 }, data: app };
      }
      if (apiPath === "/staff/v1/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [app],
            next_after: null,
            constraints: {
              page_size: 25,
              max_page_size: 100,
              reason_characters: 500,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            facts: [],
            reviewable_facts: 0,
            current_revision: savedRevision,
            history:
              savedRevision > 0
                ? [
                    {
                      ...sampleContext().history[0],
                      revision: 1,
                      ratings: [
                        {
                          criterion_key: "python",
                          level: 3,
                          source: "staff",
                          evidence_confirmed: true,
                          override_reason: null,
                          evidence: [],
                        },
                        {
                          criterion_key: "sql",
                          level: null,
                          source: "staff",
                          evidence_confirmed: true,
                          override_reason: null,
                          evidence: [],
                        },
                      ],
                    },
                  ]
                : [],
          }),
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "tl-v1",
            as_of: { year: 2026, month: 12 },
            work_months: 0,
            omitted: 0,
            notes_omitted: 0,
            spans: [],
            notes: [],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "ig-v1",
            items: [],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/stage") {
        stagePosts.push(options?.body);
        app = {
          ...app,
          stage: "evaluating",
          stage_label: "Đang đánh giá",
          revision: 4,
        };
        return {
          response: { ok: true, status: 200 },
          data: { application: app },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        assessmentPosts.push(options?.body);
        savedRevision = 1;
        return {
          response: { ok: true, status: 201 },
          data: {
            assessment: {
              ...sampleContext().history[0],
              id: "rev-1",
              revision: 1,
              reason: null,
              ratings: (options?.body?.ratings ?? []).map((r) => ({
                criterion_key: r.criterion_key,
                level: r.level,
                source: "staff",
                evidence_confirmed: r.evidence_confirmed,
                override_reason: r.override_reason ?? null,
                evidence: [],
              })),
            },
            replayed: false,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  const firstCriterion = () => {
    const list = view.find(
      (n) => n.type === "ol" && n.props["aria-label"] === "Tiêu chí chấm",
    );
    return list ? findInside(list, (n) => n.type === "li") : null;
  };
  try {
    await view.waitFor(
      () =>
        view.text().includes("Tôi đã đọc CV và chấm theo CV này") &&
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Đã nhận · Chuyển giai đoạn"),
        ) !== null,
    );

    // Attest the whole CV and pick unsaved level 3 on criterion 1.
    const attestLabel = view.find(
      (n) =>
        n.type === "label" &&
        n.text().includes("Tôi đã đọc CV và chấm theo CV này"),
    );
    const attestBox = findInside(
      attestLabel,
      (n) => n.props.role === "checkbox",
    );
    assert.ok(attestBox);
    attestBox.props.onClick();
    await view.flush();

    const level3Btn = () =>
      findInside(
        firstCriterion(),
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 3",
      );
    assert.ok(level3Btn());
    level3Btn().props.onClick();
    await view.flush();
    assert.equal(level3Btn()?.props["data-state"], "on");

    // Open StageDialog from header stage button.
    const stageBtn = view.find(
      (n) =>
        n.type === "button" && n.text().includes("Đã nhận · Chuyển giai đoạn"),
    );
    assert.ok(stageBtn);
    stageBtn.props.onClick();
    await view.waitFor(
      () => view.find((n) => n.props.role === "dialog") !== null,
    );

    const dialog = view.find((n) => n.props.role === "dialog");
    const dialogRadios = findAllInside(dialog, (n) => n.props.role === "radio");
    assert.ok(dialogRadios.length > 0);
    assert.equal(
      dialogRadios.some((n) => n.props["data-state"] === "on"),
      false,
    );

    const evalRadio = dialogRadios.find(
      (n) => n.text().trim() === "Đang đánh giá",
    );
    assert.ok(evalRadio);
    evalRadio.props.onClick();
    await view.flush();

    const form = findInside(
      view.find((n) => n.props.role === "dialog"),
      (n) => n.type === "form",
    );
    assert.ok(form);
    form.props.onSubmit({ preventDefault() {} });

    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Đang đánh giá · Chuyển giai đoạn"),
        ) !== null && view.find((n) => n.props.role === "dialog") === null,
    );
    assert.equal(stagePosts.length, 1);
    assert.equal(stagePosts[0].expected_revision, 3);
    assert.equal(stagePosts[0].target_stage, "evaluating");

    // Unsaved level 3 on criterion 1 survived the stage transition.
    assert.equal(level3Btn()?.props["data-state"], "on");

    // Saving the assessment succeeds (201) with level 3 and expected_revision: 0.
    view
      .find((n) => n.type === "button" && n.text().includes("Lưu đánh giá"))
      .props.onClick();
    await view.waitFor(
      () =>
        assessmentPosts.length === 1 &&
        view.text().includes("Đã lưu đánh giá."),
    );
    assert.equal(assessmentPosts[0].expected_revision, 0);
    const pythonRating = assessmentPosts[0].ratings.find(
      (r) => r.criterion_key === "python",
    );
    assert.equal(pythonRating?.level, 3);
    assert.equal(pythonRating?.evidence_confirmed, true);
  } finally {
    applicationCommands.purge(session);
    view.unmount();
  }
});

test("StageDialog ignores document.body as invoker and StageControl keeps first-open trigger focusable", async () => {
  const { StageDialog: HarnessStageDialog } = loadTsxModule(
    "apps/desktop/src/applications/stage-dialog.tsx",
  );
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );

  // Part A: when activeElement is document.body at mount, StageDialog calls onRestoreFocus.
  const fakeBody = {
    isConnected: true,
    focused: false,
    focus() {
      this.focused = true;
      globalThis.document.activeElement = this;
    },
    matches() {
      return false;
    },
  };
  const prevBody = globalThis.document?.body;
  const prevActive = globalThis.document?.activeElement;
  let restored = 0;
  let dialogView = null;
  try {
    dialogView = mount(HarnessStageDialog, {
      record: {
        id: APP_1,
        candidate_id: "cand-1",
        company_id: "comp-1",
        company_name: "Công ty Mẫu",
        position_id: POS_1,
        position_title: "Kỹ sư Backend",
        revision: 1,
        scope_id: "scope-1",
        score: null,
        stage: "received",
        stage_label: "Đã nhận",
        jd_id: "jd-1",
        jd_version: 1,
        rubric_definition_id: RUBRIC_1,
        rubric_version: 2,
      },
      constraints: {
        max_page_size: 100,
        page_size: 25,
        reason_characters: 500,
      },
      role: "recruiter",
      writable: true,
      pending: false,
      locked: false,
      error: null,
      notice: null,
      onClose() {},
      onReload() {},
      onRetry() {},
      onSubmit() {},
      onRestoreFocus() {
        restored += 1;
      },
    });
    Object.setPrototypeOf(fakeBody, globalThis.HTMLElement.prototype);
    globalThis.document.body = fakeBody;
    globalThis.document.activeElement = fakeBody;
    dialogView.unmount();

    restored = 0;
    dialogView = mount(HarnessStageDialog, {
      record: {
        id: APP_1,
        candidate_id: "cand-1",
        company_id: "comp-1",
        company_name: "Công ty Mẫu",
        position_id: POS_1,
        position_title: "Kỹ sư Backend",
        revision: 1,
        scope_id: "scope-1",
        score: null,
        stage: "received",
        stage_label: "Đã nhận",
        jd_id: "jd-1",
        jd_version: 1,
        rubric_definition_id: RUBRIC_1,
        rubric_version: 2,
      },
      constraints: {
        max_page_size: 100,
        page_size: 25,
        reason_characters: 500,
      },
      role: "recruiter",
      writable: true,
      pending: false,
      locked: false,
      error: null,
      notice: null,
      onClose() {},
      onReload() {},
      onRetry() {},
      onSubmit() {},
      onRestoreFocus() {
        restored += 1;
      },
    });
    const dialog = dialogView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    dialog.props.onCloseAutoFocus({ preventDefault() {} });
    assert.equal(fakeBody.focused, false);
    assert.equal(restored, 1);
  } finally {
    dialogView?.unmount();
    if (globalThis.document) {
      globalThis.document.body = prevBody;
      globalThis.document.activeElement = prevActive;
    }
  }

  // Part B: StageControl uses aria-disabled while loading constraints, returns focus
  // to the stage button on first close, and falls back to main h1 when the button leaves.
  let resolveList;
  const app = {
    id: APP_1,
    candidate_id: "cand-1",
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 1,
    jd_version: 1,
    rubric_version: 2,
    score: null,
    archived_at: null,
  };
  const session = makeMockSession({
    GET: (apiPath) => {
      if (apiPath === "/staff/v1/applications") {
        return new Promise((resolve) => {
          resolveList = () =>
            resolve({
              response: { ok: true, status: 200 },
              data: {
                items: [app],
                next_after: null,
                constraints: {
                  page_size: 25,
                  max_page_size: 100,
                  reason_characters: 500,
                },
              },
            });
        });
      }
      return Promise.resolve({
        response: { ok: false, status: 404 },
        error: {},
      });
    },
  });
  const candidate = {
    id: "cand-1",
    display_name: REAL_NAME,
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 1,
  };
  const access = {
    identity: session.identity(),
    permissions: ["candidate.read", "candidate.write"],
  };
  const view = mount(HarnessStageControl, {
    session,
    application: app,
    candidate,
    access,
    blocked: false,
    onMoved() {},
    onAccessLost() {},
  });
  const prevQuerySelector = globalThis.document.querySelector;
  const prevBodyB = globalThis.document.body;
  const prevActiveB = globalThis.document.activeElement;
  try {
    const trigger = view.find(
      (n) =>
        n.type === "button" && n.text().includes("Đã nhận · Chuyển giai đoạn"),
    );
    assert.ok(trigger);
    trigger.focus();
    trigger.props.onClick();
    await view.flush();

    assert.equal(Boolean(trigger.props.disabled), false);
    assert.equal(trigger.props["aria-disabled"], true);
    assert.equal(globalThis.document.activeElement, trigger);

    // Simulate focus slipping to document.body before constraints resolve.
    const bodyEl = Object.assign(
      Object.create(globalThis.HTMLElement.prototype),
      {
        isConnected: true,
        focus() {
          globalThis.document.activeElement = this;
        },
        matches() {
          return false;
        },
      },
    );
    globalThis.document.body = bodyEl;
    globalThis.document.activeElement = bodyEl;

    resolveList();
    await view.waitFor(
      () => view.find((n) => n.props.role === "dialog") !== null,
    );

    view
      .find((n) => n.type === "button" && n.text().trim() === "Đóng")
      .props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.equal(globalThis.document.activeElement, trigger);

    // When the stage moves to a terminal state with no trigger button, focus goes to main h1.
    const mainH1 = {
      focused: false,
      focus() {
        this.focused = true;
        globalThis.document.activeElement = this;
      },
    };
    globalThis.document.querySelector = (sel) =>
      sel === "main h1" ? mainH1 : null;
    trigger.props.onClick();
    await view.waitFor(
      () => view.find((n) => n.props.role === "dialog") !== null,
    );
    view.rerender({
      session,
      application: { ...app, stage: "hired", stage_label: "Đã tuyển" },
      candidate,
      access,
      blocked: false,
      onMoved() {},
      onAccessLost() {},
    });
    await view.flush();
    globalThis.document.activeElement = bodyEl;
    view
      .find((n) => n.type === "button" && n.text().trim() === "Đóng")
      .props.onClick();
    await view.flush();
    assert.equal(mainH1.focused, true);
  } finally {
    globalThis.document.querySelector = prevQuerySelector;
    globalThis.document.body = prevBodyB;
    globalThis.document.activeElement = prevActiveB;
    applicationCommands.purge(session);
    view.unmount();
  }
});

test("StageControl keeps typed reason and disables submit/retry when connection is lost", async () => {
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );
  const posts = [];
  const app = {
    id: APP_1,
    candidate_id: "cand-1",
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "interview",
    stage_label: "Phỏng vấn",
    revision: 2,
    jd_version: 1,
    rubric_version: 2,
    score: null,
    archived_at: null,
  };
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [app],
            next_after: null,
            constraints: {
              page_size: 25,
              max_page_size: 100,
              reason_characters: 500,
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/stage") {
        posts.push(options?.body);
        return {
          response: { ok: false, status: 503 },
          error: {
            code: "DATABASE_UNAVAILABLE",
            message: "Chưa biết kết quả.",
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const candidate = {
    id: "cand-1",
    display_name: REAL_NAME,
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 1,
  };
  const access = {
    identity: session.identity(),
    permissions: ["candidate.read", "candidate.write"],
  };
  const view = mount(HarnessStageControl, {
    session,
    application: app,
    candidate,
    access,
    blocked: false,
    onMoved() {},
    onAccessLost() {},
  });
  const submitBtn = () =>
    view.find((n) => n.type === "button" && n.props.type === "submit");
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text().includes("Phỏng vấn · Chuyển giai đoạn"),
      )
      .props.onClick();
    await view.waitFor(
      () => view.find((n) => n.props.role === "dialog") !== null,
    );
    view
      .find(
        (n) => n.props.role === "radio" && n.text().trim() === "Đang đánh giá",
      )
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Cần xem lại phần SQL" } });
    await view.flush();
    assert.equal(submitBtn().props.disabled, false);

    // Connection drops -> dialog stays open, reason stays, submit disables with message.
    view.rerender({
      session,
      application: app,
      candidate,
      access,
      blocked: true,
      onMoved() {},
      onAccessLost() {},
    });
    await view.flush();
    assert.ok(view.find((n) => n.props.role === "dialog"));
    assert.equal(
      view.find((n) => n.type === "textarea")?.props.value,
      "Cần xem lại phần SQL",
    );
    assert.ok(
      view
        .text()
        .includes(
          "Đang mất kết nối. Lý do đã nhập vẫn giữ; gửi lại được khi có kết nối.",
        ),
    );
    assert.equal(submitBtn().props.disabled, true);
    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.flush();
    assert.equal(posts.length, 0);

    // Reconnect -> submit runs and hits 503 (locked retry mode); dropping again disables retry.
    view.rerender({
      session,
      application: app,
      candidate,
      access,
      blocked: false,
      onMoved() {},
      onAccessLost() {},
    });
    await view.flush();
    assert.equal(submitBtn().props.disabled, false);
    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.waitFor(
      () =>
        posts.length === 1 && submitBtn()?.text().trim() === "Thử lại thao tác",
    );
    view.rerender({
      session,
      application: app,
      candidate,
      access,
      blocked: true,
      onMoved() {},
      onAccessLost() {},
    });
    await view.flush();
    assert.equal(submitBtn().props.disabled, true);
    assert.ok(view.text().includes("Đang mất kết nối."));
  } finally {
    applicationCommands.purge(session);
    view.unmount();
  }
});

test("StageControl Tải lại after 409 keeps dialog open with typed reason, drops invalid target, and closes only when no moves remain", async () => {
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );
  let serverApp = {
    id: APP_1,
    candidate_id: "cand-1",
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "interview",
    stage_label: "Phỏng vấn",
    revision: 2,
    jd_version: 1,
    rubric_version: 2,
    score: null,
    archived_at: null,
  };
  let nextFresh = {
    ...serverApp,
    stage: "evaluating",
    stage_label: "Đang đánh giá",
    revision: 3,
  };
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [serverApp],
            next_after: null,
            constraints: {
              page_size: 25,
              max_page_size: 100,
              reason_characters: 500,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        serverApp = nextFresh;
        return { response: { ok: true, status: 200 }, data: serverApp };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/stage") {
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "APPLICATION_REVISION_CONFLICT",
            message: "Người khác vừa chuyển giai đoạn. Bấm Tải lại.",
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const candidate = {
    id: "cand-1",
    display_name: REAL_NAME,
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 1,
  };
  const access = {
    identity: session.identity(),
    permissions: ["candidate.read", "candidate.write"],
  };
  function Host() {
    const [app, setApp] = HarnessReact.useState(serverApp);
    return HarnessReact.createElement(HarnessStageControl, {
      session,
      application: app,
      candidate,
      access,
      blocked: false,
      onMoved: setApp,
      onAccessLost() {},
    });
  }
  const view = mount(Host, {});
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text().includes("Phỏng vấn · Chuyển giai đoạn"),
      )
      .props.onClick();
    await view.waitFor(
      () => view.find((n) => n.props.role === "dialog") !== null,
    );
    view
      .find(
        (n) => n.props.role === "radio" && n.text().trim() === "Đang đánh giá",
      )
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Quay lại đánh giá thêm" } });
    await view.flush();
    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Tải lại",
        ) !== null,
    );

    // Reload onto 'evaluating' -> dialog stays open, reason is kept, invalid target dropped.
    view
      .find((n) => n.type === "button" && n.text().trim() === "Tải lại")
      .props.onClick();
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "Đã tải lại, chưa chuyển giai đoạn. Hiện tại: Đang đánh giá.",
        ),
    );
    assert.ok(view.find((n) => n.props.role === "dialog"));
    assert.equal(
      view.find((n) => n.type === "textarea")?.props.value,
      "Quay lại đánh giá thêm",
    );
    const radiosAfter = view.findAll((n) => n.props.role === "radio");
    assert.equal(
      radiosAfter.some((n) => n.props["data-state"] === "on"),
      false,
    );

    // Second 409 where colleague moved to 'hired' (no recruiter moves) -> dialog closes with notice.
    nextFresh = {
      ...serverApp,
      stage: "hired",
      stage_label: "Đã tuyển",
      revision: 4,
    };
    radiosAfter.find((n) => n.text().trim() === "Phỏng vấn").props.onClick();
    await view.flush();
    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Tải lại",
        ) !== null,
    );
    view
      .find((n) => n.type === "button" && n.text().trim() === "Tải lại")
      .props.onClick();
    await view.waitFor(
      () =>
        view.find((n) => n.props.role === "dialog") === null &&
        view
          .text()
          .includes("Đã tải lại, chưa chuyển giai đoạn. Hiện tại: Đã tuyển."),
    );
  } finally {
    applicationCommands.purge(session);
    view.unmount();
  }
});

test("StageControl identifies another application's unresolved command in status, success, and failure messages", async () => {
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const appA = {
    id: APP_1,
    candidate_id: "cand-1",
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Frontend",
    stage: "evaluating",
    stage_label: "Đang đánh giá",
    revision: 1,
    jd_version: 1,
    rubric_version: 2,
    score: null,
    archived_at: null,
  };
  const appB = {
    ...appA,
    id: APP_2,
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
  };
  const candidate = {
    id: "cand-1",
    display_name: REAL_NAME,
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 1,
  };
  let createMode = false;
  const session = makeMockSession({
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/stage") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application: {
              ...appA,
              stage: "interview",
              stage_label: "Phỏng vấn",
              revision: 2,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/applications" && createMode) {
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "APPLICATION_DUPLICATE",
            message: "Ứng viên đã có hồ sơ cho vị trí này.",
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const access = {
    identity: session.identity(),
    permissions: ["candidate.read", "candidate.write"],
  };
  const authority = staffAuthorityKey(session);
  let movedCount = 0;

  // Part A: unresolved move on A viewed from B.
  applicationCommands.begin(session, candidate.id, {
    kind: "move",
    id: appA.id,
    base: appA,
    body: { expected_revision: 1, target_stage: "interview", reason: null },
    key: "key-move-a",
    authority,
    ticket: session.ticket(),
    candidateId: candidate.id,
    scopeId: candidate.scope_id,
    privacyEpoch: candidate.privacy_epoch,
    selectionAtStart: appA.id,
    active: false,
    completion: null,
  });
  const viewA = mount(HarnessStageControl, {
    session,
    application: appB,
    candidate,
    access,
    blocked: false,
    onMoved() {
      movedCount += 1;
    },
    onAccessLost() {},
  });
  try {
    assert.ok(
      viewA
        .text()
        .includes(
          "Chưa rõ kết quả chuyển giai đoạn hồ sơ vị trí Kỹ sư Frontend. Bấm Kiểm tra lại.",
        ),
    );
    assert.equal(
      viewA.text().includes("Chưa rõ đã chuyển giai đoạn chưa."),
      false,
    );
    viewA
      .find((n) => n.type === "button" && n.text().trim() === "Kiểm tra lại")
      .props.onClick();
    await viewA.waitFor(() =>
      viewA
        .text()
        .includes("Đã chuyển hồ sơ vị trí Kỹ sư Frontend sang Phỏng vấn."),
    );
    assert.equal(movedCount, 0);
  } finally {
    applicationCommands.purge(session);
    viewA.unmount();
  }

  // Part B: unresolved create for this candidate viewed from B -> failure prefixes operation.
  createMode = true;
  applicationCommands.begin(session, candidate.id, {
    kind: "create",
    body: { candidate_id: candidate.id, position_id: "pos-new" },
    key: "key-create-c",
    authority,
    ticket: session.ticket(),
    candidateId: candidate.id,
    scopeId: candidate.scope_id,
    privacyEpoch: candidate.privacy_epoch,
    selectionAtStart: null,
    active: false,
    completion: null,
  });
  const viewB = mount(HarnessStageControl, {
    session,
    application: appB,
    candidate,
    access,
    blocked: false,
    onMoved() {},
    onAccessLost() {},
  });
  try {
    assert.ok(viewB.text().includes("đưa ứng viên vào vị trí mới"));
    viewB
      .find((n) => n.type === "button" && n.text().trim() === "Kiểm tra lại")
      .props.onClick();
    await viewB.waitFor(() =>
      viewB
        .text()
        .includes(
          "Thao tác đưa ứng viên vào vị trí mới không thành công: Ứng viên đã có hồ sơ cho vị trí này.",
        ),
    );
  } finally {
    applicationCommands.purge(session);
    viewB.unmount();
  }
});

test("pressing Kiểm tra lại in StageControl header restores focus to stage button after completion", async () => {
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const app = {
    id: APP_1,
    candidate_id: "cand-1",
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 1,
    jd_version: 1,
    rubric_version: 2,
    score: null,
    archived_at: null,
  };
  const candidate = {
    id: "cand-1",
    display_name: REAL_NAME,
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 1,
  };
  const session = makeMockSession({
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/stage") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application: {
              ...app,
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              revision: 2,
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const access = {
    identity: session.identity(),
    permissions: ["candidate.read", "candidate.write"],
  };
  applicationCommands.begin(session, candidate.id, {
    kind: "move",
    id: app.id,
    base: app,
    body: { expected_revision: 1, target_stage: "evaluating", reason: null },
    key: "key-header-retry",
    authority: staffAuthorityKey(session),
    ticket: session.ticket(),
    candidateId: candidate.id,
    scopeId: candidate.scope_id,
    privacyEpoch: candidate.privacy_epoch,
    selectionAtStart: app.id,
    active: false,
    completion: null,
  });
  function Host() {
    const [cur, setCur] = HarnessReact.useState(app);
    return HarnessReact.createElement(HarnessStageControl, {
      session,
      application: cur,
      candidate,
      access,
      blocked: false,
      onMoved: setCur,
      onAccessLost() {},
    });
  }
  const view = mount(Host, {});
  try {
    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
    );
    assert.ok(retryBtn);
    retryBtn.focus();
    retryBtn.props.onClick();
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
        ) === null,
    );
    const stageBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.text().includes("Đang đánh giá · Chuyển giai đoạn"),
    );
    assert.ok(stageBtn);
    assert.equal(globalThis.document.activeElement, stageBtn);
  } finally {
    applicationCommands.purge(session);
    view.unmount();
  }
});

test("without the write permission the stage is only shown", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read"],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "received",
            stage_label: "Đã nhận",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
            archived_at: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            facts: [],
            reviewable_facts: 0,
            current_revision: 0,
            history: [],
          }),
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Đã nhận") &&
        view.text().includes("Kinh nghiệm Python"),
    );
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text().includes("Chuyển giai đoạn"),
      ),
      null,
    );
  } finally {
    view.unmount();
  }
});

test("facts are confirmed from the scoring tab", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );

  const confirmedItems = new Set();
  const factPosts = [];
  const rawFacts = [
    { item: 1, kind: "skill", alias: "Python", quote: "Python 5 năm" },
    {
      item: 2,
      kind: "work_period",
      alias: null,
      quote: "2021–2025: Kỹ sư Backend tại Công ty A",
    },
    {
      item: 3,
      kind: "job_text",
      alias: null,
      quote: "Thiết kế dịch vụ API chịu tải cao",
    },
  ];
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
            archived_at: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-v2",
                file_name: "cv-v2.pdf",
                version_number: 2,
                page_count: 2,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
            ],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
      ) {
        return new Promise(() => {});
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: "doc-v2",
            version_number: 2,
            facts: rawFacts.map((f) => ({
              item: f.item,
              assertion: {
                section: "work",
                kind: f.kind,
                polarity: "asserted",
                locator: { page: 1 },
                quote: f.quote,
                alias: f.alias,
                quantity: null,
              },
              history: confirmedItems.has(f.item)
                ? [
                    {
                      revision: 1,
                      decision: "confirmed",
                      value: null,
                      note: null,
                      actor_login_name: "synthetic-staff",
                      created_at: "2026-12-20T09:00:00+07:00",
                    },
                  ]
                : [],
            })),
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            current_revision: 0,
            history: [],
            reviewable_facts: rawFacts.length - confirmedItems.size,
            facts: rawFacts
              .filter((f) => confirmedItems.has(f.item))
              .map((f) => ({
                review_id: `rev-${String(f.item)}`,
                document_id: "doc-v2",
                kind: f.kind,
                alias: f.alias,
                value: null,
                quote: f.quote,
                page: 1,
              })),
          }),
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: (apiPath, options) => {
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts/{item}"
      ) {
        const item = options?.params?.path?.item;
        return new Promise((resolve) => {
          factPosts.push({
            item,
            body: options?.body,
            release: () => {
              confirmedItems.add(item);
              resolve({ response: { ok: true, status: 200 }, data: {} });
            },
          });
        });
      }
      return Promise.resolve({
        response: { ok: false, status: 404 },
        error: {},
      });
    },
  });

  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  const scorePanel = () =>
    view.find((n) => n.props.role === "tabpanel" && !n.props.hidden);
  try {
    await view.waitFor(
      () =>
        scorePanel()?.text().includes("CV bản 2") &&
        findInside(
          scorePanel(),
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Xác nhận máy đọc đúng 3 mục",
        ) !== null &&
        findInside(
          scorePanel(),
          (n) => n.type === "button" && n.text().trim() === "Xem từng mục",
        ) !== null,
    );
    assert.equal(factPosts.length, 0);

    findInside(
      scorePanel(),
      (n) =>
        n.type === "button" &&
        n.text().trim() === "Xác nhận máy đọc đúng 3 mục",
    ).props.onClick();

    await view.waitFor(() => factPosts.length === 1);
    assert.equal(factPosts[0].item, 1);
    assert.equal(factPosts[0].body.decision, "confirmed");
    assert.equal(factPosts[0].body.expected_revision, 0);

    // Release 1st POST -> 2nd POST starts, button disabled & reads "Đang xác nhận 1/3…".
    factPosts[0].release();
    await view.waitFor(
      () =>
        factPosts.length === 2 &&
        findInside(
          scorePanel(),
          (n) =>
            n.type === "button" && n.text().trim() === "Đang xác nhận 1/3…",
        ) !== null,
    );
    const midBtn = findInside(
      scorePanel(),
      (n) => n.type === "button" && n.text().trim() === "Đang xác nhận 1/3…",
    );
    assert.equal(midBtn?.props.disabled, true);
    assert.equal(factPosts[1].item, 2);
    assert.equal(factPosts[1].body.decision, "confirmed");
    assert.equal(factPosts[1].body.expected_revision, 0);

    // Release 2nd POST -> 3rd POST starts, button disabled & reads "Đang xác nhận 2/3…".
    factPosts[1].release();
    await view.waitFor(
      () =>
        factPosts.length === 3 &&
        findInside(
          scorePanel(),
          (n) =>
            n.type === "button" && n.text().trim() === "Đang xác nhận 2/3…",
        ) !== null,
    );
    assert.equal(factPosts[2].item, 3);
    assert.equal(factPosts[2].body.decision, "confirmed");
    assert.equal(factPosts[2].body.expected_revision, 0);

    // Release 3rd POST -> success notice appears, yellow notice disappears, citation picker unlocks.
    factPosts[2].release();
    await view.waitFor(
      () =>
        scorePanel()
          ?.text()
          .includes("Đã xác nhận 3 mục. Bạn có thể chấm điểm.") &&
        findInside(
          scorePanel(),
          (n) =>
            n.type === "button" &&
            n.props["aria-label"] ===
              "Chọn bằng chứng trong CV cho Kinh nghiệm Python",
        ) !== null,
    );
    assert.equal(scorePanel().text().includes("Xác nhận máy đọc đúng"), false);
    assert.equal(
      scorePanel().text().includes("CV có 3 thông tin chưa xem."),
      false,
    );

    const pickBtn = findInside(
      scorePanel(),
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] ===
          "Chọn bằng chứng trong CV cho Kinh nghiệm Python",
    );
    assert.equal(pickBtn?.props.disabled, false);

    const criterion1 = () => {
      const list = findInside(
        scorePanel(),
        (n) => n.type === "ol" && n.props["aria-label"] === "Tiêu chí chấm",
      );
      return list ? findInside(list, (n) => n.type === "li") : null;
    };
    const level1Btn = () =>
      findInside(
        criterion1(),
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 1",
      );
    assert.equal(level1Btn()?.props.disabled, true);

    const firstFactBox = findInside(
      criterion1(),
      (n) => n.props.role === "checkbox",
    );
    assert.ok(firstFactBox);
    firstFactBox.props.onClick();
    await view.flush();
    assert.equal(level1Btn()?.props.disabled, false);
  } finally {
    view.unmount();
  }
});

test("a stop halfway says how far it got", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );

  const confirmedItems = new Set();
  const postedItems = [];
  const rawFacts = [
    { item: 1, kind: "skill", alias: "Python", quote: "Python 5 năm" },
    {
      item: 2,
      kind: "work_period",
      alias: null,
      quote: "2021–2025: Kỹ sư Backend",
    },
    {
      item: 3,
      kind: "job_text",
      alias: null,
      quote: "Thiết kế dịch vụ API",
    },
  ];
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
            archived_at: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-v2",
                file_name: "cv-v2.pdf",
                version_number: 2,
                page_count: 2,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
            ],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
      ) {
        return new Promise(() => {});
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: "doc-v2",
            version_number: 2,
            facts: rawFacts.map((f) => ({
              item: f.item,
              assertion: {
                section: "work",
                kind: f.kind,
                polarity: "asserted",
                locator: { page: 1 },
                quote: f.quote,
                alias: f.alias,
                quantity: null,
              },
              history: confirmedItems.has(f.item)
                ? [
                    {
                      revision: 1,
                      decision: "confirmed",
                      value: null,
                      note: null,
                      actor_login_name: "synthetic-staff",
                      created_at: "2026-12-20T09:00:00+07:00",
                    },
                  ]
                : [],
            })),
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            current_revision: 0,
            history: [],
            reviewable_facts: rawFacts.length - confirmedItems.size,
            facts: rawFacts
              .filter((f) => confirmedItems.has(f.item))
              .map((f) => ({
                review_id: `rev-${String(f.item)}`,
                document_id: "doc-v2",
                kind: f.kind,
                alias: f.alias,
                value: null,
                quote: f.quote,
                page: 1,
              })),
          }),
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts/{item}"
      ) {
        const item = options?.params?.path?.item;
        postedItems.push(item);
        if (postedItems.length === 1) {
          confirmedItems.add(item);
          return { response: { ok: true, status: 200 }, data: {} };
        }
        return {
          response: { ok: false, status: 500 },
          error: { code: "INTERNAL_ERROR", message: "Lỗi máy chủ." },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  const scorePanel = () =>
    view.find((n) => n.props.role === "tabpanel" && !n.props.hidden);
  try {
    await view.waitFor(
      () =>
        findInside(
          scorePanel(),
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Xác nhận máy đọc đúng 3 mục",
        ) !== null,
    );
    findInside(
      scorePanel(),
      (n) =>
        n.type === "button" &&
        n.text().trim() === "Xác nhận máy đọc đúng 3 mục",
    ).props.onClick();

    await view.waitFor(
      () =>
        scorePanel()?.text().includes("Đã xác nhận 1/3 mục rồi dừng lại.") &&
        findInside(
          scorePanel(),
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Xác nhận máy đọc đúng 2 mục",
        ) !== null,
    );
    assert.deepEqual(postedItems, [1, 2]);
  } finally {
    view.unmount();
  }
});

test("confirm all on scoring tab skips the item being corrected and preserves the typed correction", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const confirmedItems = new Set();
  const postedItems = [];
  const rawFacts = [
    { item: 1, kind: "skill", alias: "Python", quote: "Python 3 năm" },
    { item: 2, kind: "work_period", alias: null, quote: "2021–2025 Backend" },
    { item: 3, kind: "job_text", alias: null, quote: "Thiết kế API" },
  ];
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
            archived_at: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-v2",
                file_name: "cv-v2.pdf",
                version_number: 2,
                page_count: 2,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
            ],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
      ) {
        return new Promise(() => {});
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: "doc-v2",
            version_number: 2,
            facts: rawFacts.map((f) => ({
              item: f.item,
              assertion: {
                section: "work",
                kind: f.kind,
                polarity: "asserted",
                locator: { page: 1 },
                quote: f.quote,
                alias: f.alias,
                quantity: null,
              },
              history: confirmedItems.has(f.item)
                ? [
                    {
                      revision: 1,
                      decision: "confirmed",
                      value: null,
                      note: null,
                      actor_login_name: "synthetic-staff",
                      created_at: "2026-12-20T09:00:00+07:00",
                    },
                  ]
                : [],
            })),
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            current_revision: 0,
            history: [],
            reviewable_facts: rawFacts.length - confirmedItems.size,
            facts: rawFacts
              .filter((f) => confirmedItems.has(f.item))
              .map((f) => ({
                review_id: `rev-${String(f.item)}`,
                document_id: "doc-v2",
                kind: f.kind,
                alias: f.alias,
                value: null,
                quote: f.quote,
                page: 1,
              })),
          }),
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts/{item}"
      ) {
        const item = options?.params?.path?.item;
        postedItems.push(item);
        confirmedItems.add(item);
        return { response: { ok: true, status: 200 }, data: {} };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview() {},
    blocked: false,
  });
  const activePanel = () =>
    view.find((n) => n.props.role === "tabpanel" && !n.props.hidden);
  try {
    await view.waitFor(() =>
      activePanel()?.text().includes("Xác nhận máy đọc đúng 3 mục"),
    );

    // Open FactsTab, start correcting item 1 and type a correction without saving.
    view
      .find(
        (n) =>
          n.props.role === "tab" && n.text().includes("Thông tin trong CV"),
      )
      .props.onClick();
    await view.flush();
    findInside(
      activePanel(),
      (n) =>
        n.type === "button" && n.props["aria-label"] === "Sửa: Kỹ năng Python",
    ).props.onClick();
    await view.flush();
    findInside(activePanel(), (n) => n.type === "input").props.onChange({
      target: { value: "Python 6 năm" },
    });
    await view.flush();

    // Return to ScoreTab: note warns 1 item is being corrected, bulk button says 2 items.
    view
      .find((n) => n.props.role === "tab" && n.text().includes("Chấm điểm"))
      .props.onClick();
    await view.flush();
    assert.ok(
      activePanel()
        ?.text()
        .includes("Đang sửa dở 1 mục trong tab Thông tin trong CV"),
    );
    const bulkBtn = findInside(
      activePanel(),
      (n) =>
        n.type === "button" &&
        n.text().trim() === "Xác nhận máy đọc đúng 2 mục",
    );
    assert.ok(bulkBtn);
    bulkBtn.props.onClick();
    await view.waitFor(() =>
      activePanel()
        ?.text()
        .includes("Đã xác nhận 2 mục. Bạn có thể chấm điểm."),
    );
    assert.deepEqual(postedItems, [2, 3]);

    // Back in FactsTab, item 1's correction form is still open with the typed value.
    view
      .find(
        (n) =>
          n.props.role === "tab" && n.text().includes("Thông tin trong CV"),
      )
      .props.onClick();
    await view.flush();
    assert.equal(
      findInside(activePanel(), (n) => n.type === "input")?.props.value,
      "Python 6 năm",
    );
  } finally {
    view.unmount();
  }
});

test("confirm all on scoring tab keeps visible focus on the notice while running and moves it to the done message", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const confirmedItems = new Set();
  const pendingPosts = [];
  let failNext = false;
  const rawFacts = [
    { item: 1, kind: "skill", alias: "Python", quote: "Python 5 năm" },
    { item: 2, kind: "work_period", alias: null, quote: "2021–2025 Backend" },
  ];
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
            archived_at: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-v2",
                file_name: "cv-v2.pdf",
                version_number: 2,
                page_count: 1,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
            ],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
      ) {
        return new Promise(() => {});
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: "doc-v2",
            version_number: 2,
            facts: rawFacts.map((f) => ({
              item: f.item,
              assertion: {
                section: "work",
                kind: f.kind,
                polarity: "asserted",
                locator: { page: 1 },
                quote: f.quote,
                alias: f.alias,
                quantity: null,
              },
              history: confirmedItems.has(f.item)
                ? [
                    {
                      revision: 1,
                      decision: "confirmed",
                      value: null,
                      note: null,
                      actor_login_name: "synthetic-staff",
                      created_at: "2026-12-20T09:00:00+07:00",
                    },
                  ]
                : [],
            })),
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            current_revision: 0,
            history: [],
            reviewable_facts: rawFacts.length - confirmedItems.size,
            facts: rawFacts
              .filter((f) => confirmedItems.has(f.item))
              .map((f) => ({
                review_id: `rev-${String(f.item)}`,
                document_id: "doc-v2",
                kind: f.kind,
                alias: f.alias,
                value: null,
                quote: f.quote,
                page: 1,
              })),
          }),
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: (apiPath, options) => {
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts/{item}"
      ) {
        const item = options?.params?.path?.item;
        if (failNext) {
          failNext = false;
          return Promise.resolve({
            response: { ok: false, status: 500 },
            error: { code: "INTERNAL_ERROR", message: "Lỗi máy chủ." },
          });
        }
        return new Promise((resolve) => {
          pendingPosts.push(() => {
            confirmedItems.add(item);
            resolve({ response: { ok: true, status: 200 }, data: {} });
          });
        });
      }
      return Promise.resolve({
        response: { ok: false, status: 404 },
        error: {},
      });
    },
  });

  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview() {},
    blocked: false,
  });
  const scorePanel = () =>
    view.find((n) => n.props.role === "tabpanel" && !n.props.hidden);
  try {
    await view.waitFor(
      () =>
        findInside(
          scorePanel(),
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Xác nhận máy đọc đúng 2 mục",
        ) !== null,
    );

    // Clicking confirm all focuses the visible notice paragraph, never an sr-only box.
    findInside(
      scorePanel(),
      (n) =>
        n.type === "button" &&
        n.text().trim() === "Xác nhận máy đọc đúng 2 mục",
    ).props.onClick();
    await view.waitFor(() => pendingPosts.length === 1);
    const activeDuring = globalThis.document.activeElement;
    assert.ok(activeDuring);
    assert.equal(activeDuring.type, "p");
    assert.equal(activeDuring.props.tabIndex, -1);
    assert.equal(
      String(activeDuring.props.className ?? "").includes("sr-only"),
      false,
    );
    assert.ok(activeDuring.text().includes("CV có 2 thông tin chưa xem."));

    // Halfway failure leaves focus on the visible notice paragraph.
    failNext = true;
    pendingPosts.shift()();
    await view.waitFor(() =>
      scorePanel()?.text().includes("Đã xác nhận 1/2 mục rồi dừng lại."),
    );
    assert.equal(globalThis.document.activeElement, activeDuring);
    assert.equal(activeDuring.isConnected, true);

    // Confirming the last item removes the notice and moves focus to the visible done banner.
    findInside(
      scorePanel(),
      (n) =>
        n.type === "button" &&
        n.text().trim() === "Xác nhận máy đọc đúng 1 mục",
    ).props.onClick();
    await view.waitFor(() => pendingPosts.length === 1);
    pendingPosts.shift()();
    await view.waitFor(
      () =>
        scorePanel()
          ?.text()
          .includes("Đã xác nhận 1 mục. Bạn có thể chấm điểm.") &&
        findInside(
          scorePanel(),
          (n) => n.type === "button" && n.text().trim() === "Xem từng mục",
        ) === null,
    );
    const activeDone = globalThis.document.activeElement;
    assert.ok(activeDone);
    assert.equal(activeDone.isConnected, true);
    assert.equal(
      String(activeDone.props.className ?? "").includes("sr-only"),
      false,
    );
    assert.ok(
      activeDone.text().includes("Đã xác nhận 1 mục. Bạn có thể chấm điểm."),
    );
  } finally {
    view.unmount();
  }
});

test("facts of another CV are never shown", async () => {
  const { usePdfFacts: useHarnessPdfFacts } = loadTsxModule(
    "apps/desktop/src/documents/facts.tsx",
  );
  const pending = [];
  const session = makeMockSession({
    GET: (_apiPath, options) =>
      new Promise((resolve) => {
        pending.push({
          docId: options?.params?.path?.document_id,
          signal: options?.signal,
          resolve,
        });
      }),
  });
  const target = { candidate_id: "cand-1", revision: 1 };
  let latest = null;
  function Probe({ documentId }) {
    latest = useHarnessPdfFacts({ session, target, documentId });
    return null;
  }

  const view = mount(Probe, { documentId: "doc-1" });
  try {
    await view.waitFor(() => pending.length === 1);
    assert.equal(pending[0].docId, "doc-1");

    // Switch to doc-2 before doc-1 responds.
    view.rerender({ documentId: "doc-2" });
    await view.waitFor(() => pending.length === 2);
    assert.equal(pending[0].signal.aborted, true);
    assert.equal(pending[1].docId, "doc-2");

    // Late doc-1 response arrives -> must never populate doc-2's list or count.
    pending[0].resolve({
      response: { ok: true, status: 200 },
      data: {
        document_id: "doc-1",
        version_number: 1,
        facts: [
          {
            item: 1,
            assertion: { kind: "skill", quote: "CV cũ", locator: { page: 1 } },
            history: [],
          },
        ],
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    await view.flush();
    assert.equal(latest.list, null);
    assert.equal(latest.count, null);
  } finally {
    view.unmount();
  }
});

test("viewing an older CV with unreviewed items confirms that version and opens its facts", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = clearTimeout;

  const factsRequested = [];
  const session = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
            archived_at: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: 1,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-2",
                file_name: "cv-v2.pdf",
                version_number: 2,
                page_count: 2,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
              {
                id: "doc-1",
                file_name: "cv-v1.pdf",
                version_number: 1,
                page_count: 1,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
            ],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
      ) {
        return new Promise(() => {});
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            job: null,
            busy: null,
            proposal: {
              id: "prop-old",
              job_id: "job-old",
              rubric_definition_id: RUBRIC_1,
              created_at: "2026-12-10T10:00:00+07:00",
              rejected_quotes: 0,
              source: {
                document_id: "doc-1",
                version_number: 1,
                state: "replaced",
              },
              summary_vi: "",
              verify_items_vi: [],
              interview_questions_vi: [],
              criteria: [],
            },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            current_revision: 0,
            history: [],
            reviewable_facts: 2,
            facts: [],
          }),
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        const docId = options?.params?.path?.document_id;
        factsRequested.push(docId);
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: docId,
            version_number: docId === "doc-2" ? 2 : 1,
            facts: [
              {
                item: 1,
                assertion: {
                  section: "work",
                  kind: "skill",
                  polarity: "asserted",
                  locator: { page: 1 },
                  quote:
                    docId === "doc-2"
                      ? "Kinh nghiệm bản 2 mới nhất"
                      : "Kinh nghiệm bản 1 cũ",
                  alias: null,
                  quantity: null,
                },
                history: [],
              },
              {
                item: 2,
                assertion: {
                  section: "work",
                  kind: "work_period",
                  polarity: "asserted",
                  locator: { page: 1 },
                  quote:
                    docId === "doc-2" ? "2024–2026 bản 2" : "2020–2022 bản 1",
                  alias: null,
                  quantity: null,
                },
                history: [],
              },
            ],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  const activePanel = () =>
    view.find((n) => n.props.role === "tabpanel" && !n.props.hidden);
  try {
    await view.waitFor(
      () =>
        activePanel()?.text().includes("CV có 2 thông tin chưa xem.") &&
        activePanel()?.text().includes("Đây là bản CV cũ.") &&
        activePanel()?.text().includes("CV bản 1") &&
        findInside(
          activePanel(),
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Xác nhận máy đọc đúng 2 mục",
        ) !== null,
    );

    // Click "Xem từng mục" -> opens FactsTab for the CV on view (bản 1), not jumping to doc-2.
    findInside(
      activePanel(),
      (n) => n.type === "button" && n.text().trim() === "Xem từng mục",
    ).props.onClick();

    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.props.role === "tab" &&
            n.text().includes("Thông tin trong CV") &&
            n.props["aria-selected"] === true,
        ) !== null && activePanel()?.text().includes("Kinh nghiệm bản 1 cũ"),
    );
    assert.equal(factsRequested.includes("doc-2"), false);

    // Switching back to ScoreTab and clicking "Mở CV bản 2" loads the newest version.
    view
      .find((n) => n.props.role === "tab" && n.text().includes("Chấm điểm"))
      .props.onClick();
    await view.flush();
    findInside(
      activePanel(),
      (n) => n.type === "button" && n.text().trim() === "Mở CV bản 2",
    ).props.onClick();
    await view.waitFor(
      () =>
        factsRequested.includes("doc-2") &&
        activePanel()?.text().includes("CV bản 2"),
    );
  } finally {
    view.unmount();
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});

test("scoring notice handles an empty newest CV with facts in an older version and a CV where every item was rejected", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );

  // Part A: newest CV (bản 2) is a scan with 0 facts, older CV (bản 1) has 2 unreviewed items, no AI proposal.
  {
    const session = makeMockSession({
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["candidate.read", "candidate.write"],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: APP_1,
              candidate_id: "cand-1",
              company_id: "comp-1",
              company_name: "Công ty Mẫu",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              revision: 1,
              jd_version: 1,
              rubric_version: 2,
              score: null,
              archived_at: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: "cand-1",
              display_name: REAL_NAME,
              consent_status: "active",
              archived_at: null,
              revision: 1,
              scope_id: "scope-1",
              privacy_epoch: "epoch-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: "doc-2",
                  file_name: "cv-v2-scan.pdf",
                  version_number: 2,
                  page_count: 1,
                  revision: 1,
                  removed_at: null,
                  invalidated_at: null,
                  security_state: "not_required",
                },
                {
                  id: "doc-1",
                  file_name: "cv-v1.pdf",
                  version_number: 1,
                  page_count: 1,
                  revision: 1,
                  removed_at: null,
                  invalidated_at: null,
                  security_state: "not_required",
                },
              ],
              next_after: null,
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
        ) {
          return new Promise(() => {});
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, busy: null, proposal: null },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 0,
              history: [],
              reviewable_facts: 2,
              facts: [],
            }),
          };
        }
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
        ) {
          const docId = options?.params?.path?.document_id;
          return {
            response: { ok: true, status: 200 },
            data: {
              document_id: docId,
              version_number: docId === "doc-2" ? 2 : 1,
              facts:
                docId === "doc-2"
                  ? []
                  : [1, 2].map((item) => ({
                      item,
                      assertion: {
                        section: "work",
                        kind: "skill",
                        polarity: "asserted",
                        locator: { page: 1 },
                        quote: `Mục bản 1 số ${String(item)}`,
                        alias: null,
                        quantity: null,
                      },
                      history: [],
                    })),
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const view = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview() {},
      blocked: false,
    });
    const scorePanel = () =>
      view.find((n) => n.props.role === "tabpanel" && !n.props.hidden);
    try {
      await view.waitFor(
        () =>
          scorePanel()?.text().includes("không có thông tin máy đọc được") &&
          findInside(
            scorePanel(),
            (n) => n.type === "button" && n.text().trim() === "Mở CV bản 1",
          ) !== null,
      );
      assert.equal(scorePanel().text().includes("thông tin chưa xem"), false);
      assert.equal(
        findInside(
          scorePanel(),
          (n) => n.type === "button" && n.text().trim() === "Xem từng mục",
        ),
        null,
      );

      // Opening bản 1 loads its 2 unreviewed items and unlocks bulk confirmation right away.
      findInside(
        scorePanel(),
        (n) => n.type === "button" && n.text().trim() === "Mở CV bản 1",
      ).props.onClick();
      await view.waitFor(
        () =>
          scorePanel()?.text().includes("CV có 2 thông tin chưa xem.") &&
          scorePanel()?.text().includes("CV bản 1") &&
          findInside(
            scorePanel(),
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Xác nhận máy đọc đúng 2 mục",
          ) !== null,
      );
    } finally {
      view.unmount();
    }
  }

  // Part B: every item of the only CV was rejected -> says all rejected and points to list.
  {
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["candidate.read", "candidate.write"],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: APP_1,
              candidate_id: "cand-1",
              company_id: "comp-1",
              company_name: "Công ty Mẫu",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              revision: 1,
              jd_version: 1,
              rubric_version: 2,
              score: null,
              archived_at: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: "cand-1",
              display_name: REAL_NAME,
              consent_status: "active",
              archived_at: null,
              revision: 1,
              scope_id: "scope-1",
              privacy_epoch: "epoch-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: "doc-1",
                  file_name: "cv-v1.pdf",
                  version_number: 1,
                  page_count: 1,
                  revision: 1,
                  removed_at: null,
                  invalidated_at: null,
                  security_state: "not_required",
                },
              ],
              next_after: null,
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
        ) {
          return new Promise(() => {});
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, busy: null, proposal: null },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 0,
              history: [],
              reviewable_facts: 2,
              facts: [],
            }),
          };
        }
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              document_id: "doc-1",
              version_number: 1,
              facts: [1, 2].map((item) => ({
                item,
                assertion: {
                  section: "work",
                  kind: "skill",
                  polarity: "asserted",
                  locator: { page: 1 },
                  quote: `Mục bị bỏ ${String(item)}`,
                  alias: null,
                  quantity: null,
                },
                history: [
                  {
                    revision: 1,
                    decision: "rejected",
                    value: null,
                    note: null,
                    actor_login_name: "synthetic-staff",
                    created_at: "2026-12-20T09:00:00+07:00",
                  },
                ],
              })),
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const view = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview() {},
      blocked: false,
    });
    const scorePanel = () =>
      view.find((n) => n.props.role === "tabpanel" && !n.props.hidden);
    try {
      await view.waitFor(
        () =>
          scorePanel()?.text().includes("đều đã bị bỏ") &&
          findInside(
            scorePanel(),
            (n) => n.type === "button" && n.text().trim() === "Xem từng mục",
          ) !== null,
      );
      assert.equal(scorePanel().text().includes("thông tin chưa xem"), false);
      assert.equal(
        findInside(
          scorePanel(),
          (n) =>
            n.type === "button" && n.text().includes("Xác nhận máy đọc đúng"),
        ),
        null,
      );
    } finally {
      view.unmount();
    }
  }
});

test("assessment panel tells staff to re-read CV when only one CV version exists and facts are missing", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );
  const noop = () => {};
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            facts: [],
            reviewable_facts: 3,
            current_revision: 0,
            history: [],
          }),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const missingFactsState = {
    list: null,
    missing: true,
    message: "",
    busy: false,
    draft: null,
    value: "",
    note: "",
    progress: null,
    doneNotice: "",
    stoppedHalfway: false,
    reading: false,
    unreviewed: [],
    confirmable: [],
    count: null,
    setValue: noop,
    setNote: noop,
    extract: async () => {},
    submit: async () => {},
    confirmAll: async () => {},
    startCorrection: noop,
    cancel: noop,
  };

  // Single CV version (X3-5): must not claim facts are in another CV version.
  const singleView = mount(HarnessAssessmentPanel, {
    session,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: () => null,
    factsState: missingFactsState,
    factsVersionNumber: 1,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  try {
    await singleView.waitFor(() =>
      singleView
        .text()
        .includes("CV bản 1 cần đọc lại, bấm Đọc CV ở tab Thông tin trong CV."),
    );
    assert.equal(singleView.text().includes("nằm ở bản CV khác"), false);
    assert.ok(
      singleView.find(
        (n) => n.type === "button" && n.text().trim() === "Xem từng mục",
      ),
    );
  } finally {
    singleView.unmount();
  }

  // Multiple CV versions (Y4-03): never claim facts lie in another version.
  const multiView = mount(HarnessAssessmentPanel, {
    session,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: () => null,
    factsState: missingFactsState,
    factsVersionNumber: 2,
    viewingNewestCv: true,
    otherCvVersions: [{ id: "doc-1", versionNumber: 1 }],
    onOpenCv: noop,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  try {
    await multiView.waitFor(() =>
      multiView
        .text()
        .includes(
          "CV bản 2 chưa được đọc lại, bấm Đọc CV ở tab Thông tin trong CV hoặc mở bản CV khác.",
        ),
    );
    assert.equal(multiView.text().includes("nằm ở bản CV khác"), false);
    assert.ok(
      multiView.find(
        (n) => n.type === "button" && n.text().trim() === "Xem từng mục",
      ),
    );
    assert.ok(
      multiView.find(
        (n) => n.type === "button" && n.text().trim() === "Mở CV bản 1",
      ),
    );
  } finally {
    multiView.unmount();
  }

  // Older unread CV also points to Đọc CV without a circular claim.
  const oldMultiView = mount(HarnessAssessmentPanel, {
    session,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: () => null,
    factsState: missingFactsState,
    factsVersionNumber: 1,
    viewingNewestCv: false,
    otherCvVersions: [{ id: "doc-2", versionNumber: 2 }],
    onOpenCv: noop,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  try {
    await oldMultiView.waitFor(() =>
      oldMultiView
        .text()
        .includes(
          "CV bản 1 chưa được đọc lại, bấm Đọc CV ở tab Thông tin trong CV hoặc mở bản CV khác. Đây là bản CV cũ.",
        ),
    );
    assert.equal(oldMultiView.text().includes("nằm ở bản CV khác"), false);
    assert.ok(
      oldMultiView.find(
        (n) => n.type === "button" && n.text().trim() === "Xem từng mục",
      ),
    );
    assert.ok(
      oldMultiView.find(
        (n) => n.type === "button" && n.text().trim() === "Mở CV bản 2",
      ),
    );
  } finally {
    oldMultiView.unmount();
  }
});

test("Y4-04: HUONG_DAN_SU_DUNG matches AssessmentPanel showing Xác nhận máy đọc đúng on older CVs", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );
  const guide = readFileSync(
    path.resolve(import.meta.dirname, "../docs/guide/HUONG_DAN_SU_DUNG.md"),
    "utf8",
  );
  const noop = () => {};
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            facts: [],
            reviewable_facts: 2,
            current_revision: 0,
            history: [],
          }),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const unreviewed = [1, 2].map((item) => ({
    item,
    assertion: { kind: "skill", quote: `Mục ${String(item)}` },
    history: [],
  }));
  const view = mount(HarnessAssessmentPanel, {
    session,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: () => null,
    factsState: {
      list: { document_id: "doc-1", version_number: 1, facts: unreviewed },
      missing: false,
      message: "",
      busy: false,
      draft: null,
      value: "",
      note: "",
      progress: null,
      doneNotice: "",
      stoppedHalfway: false,
      reading: false,
      unreviewed,
      confirmable: unreviewed,
      count: 2,
      setValue: noop,
      setNote: noop,
      extract: async () => {},
      submit: async () => {},
      confirmAll: async () => {},
      startCorrection: noop,
      cancel: noop,
    },
    factsVersionNumber: 1,
    viewingNewestCv: false,
    otherCvVersions: [{ id: "doc-2", versionNumber: 2 }],
    onOpenCv: noop,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Xác nhận máy đọc đúng 2 mục",
        ) !== null,
    );
    assert.ok(view.text().includes("CV bản 1"));
    assert.ok(view.text().includes("Đây là bản CV cũ."));
    assert.ok(
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Mở CV bản 2",
      ),
    );
  } finally {
    view.unmount();
  }
  assert.equal(guide.includes("(khi đang xem bản CV mới nhất)"), false);
  assert.equal(guide.includes("(và ứng viên chỉ có một bản CV)"), false);
  assert.ok(guide.includes('ghi thêm "Đây là bản CV cũ."'));
});

test("Y4-05: HUONG_DAN_SU_DUNG matches ReviewHeader toggling Hiện lại tên ứng viên in place", () => {
  const { ReviewHeader: HarnessReviewHeader } = loadTsxModule(
    "apps/desktop/src/applications/review/review-header.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const guide = readFileSync(
    path.resolve(import.meta.dirname, "../docs/guide/HUONG_DAN_SU_DUNG.md"),
    "utf8",
  );
  const noop = () => {};
  const session = makeMockSession({
    GET: async () => ({ response: { ok: false, status: 404 }, error: {} }),
  });

  let view;
  try {
    setHarnessBlind(true);
    view = mount(HarnessReviewHeader, {
      session,
      loaded: null,
      runId: null,
      blocked: false,
      blindOn: true,
      timelineReport: null,
      integrityReport: null,
      reportsLoading: false,
      onOpenIntegrity: noop,
      onMoved: noop,
      onAccessLost: noop,
    });
    const toggle = view.find(
      (n) => n.type === "button" && n.text().trim() === "Hiện lại tên ứng viên",
    );
    const notice = view.find(
      (n) =>
        n.props.role === "status" &&
        n.text().includes("Đang ẩn tên bằng bí danh"),
    );
    assert.ok(toggle);
    assert.ok(notice);
    assert.ok(notice.parent);
    assert.equal(
      notice.parent.find((n) => n.type === "button"),
      null,
    );
  } finally {
    view?.unmount();
    setHarnessBlind(false);
  }
  assert.equal(
    /Hiện lại tên ứng viên\*\*\s+nằm trên dải thông báo/u.test(guide),
    false,
  );
  assert.match(guide, /nút\s+này đổi thành \*\*Hiện lại tên ứng viên\*\*/u);
});

test("a CV without extracted facts uses one whole-CV attestation checkbox", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );
  const posts = [];
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            facts: [],
            reviewable_facts: 0,
            current_revision: 0,
            history: [],
          }),
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        posts.push(options?.body);
        return {
          response: { ok: true, status: 201 },
          data: {
            assessment: {
              ...sampleContext().history[0],
              id: "rev-1",
              revision: 1,
              reason: null,
              ratings: (options?.body?.ratings ?? []).map((r) => ({
                criterion_key: r.criterion_key,
                level: r.level,
                source: "staff",
                evidence_confirmed: r.evidence_confirmed,
                override_reason: r.override_reason ?? null,
                evidence: [],
              })),
            },
            replayed: false,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessAssessmentPanel, {
    session,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: null,
    factsState: null,
    factsVersionNumber: null,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  const criteriaItems = () => {
    const ol = view.find(
      (n) => n.type === "ol" && n.props["aria-label"] === "Tiêu chí chấm",
    );
    return ol ? findAllInside(ol, (n) => n.type === "li") : [];
  };
  try {
    await view.waitFor(() =>
      view.text().includes("Tôi đã đọc CV và chấm theo CV này"),
    );

    const checkboxes = view.findAll((n) => n.props.role === "checkbox");
    assert.equal(checkboxes.length, 1);
    assert.equal(checkboxes[0].props["aria-checked"], false);

    // Initially all level buttons across both criteria are disabled.
    const rows = criteriaItems();
    assert.equal(rows.length, 2);
    for (const row of rows) {
      const radios = findAllInside(row, (n) => n.props.role === "radio");
      assert.ok(radios.length > 0);
      for (const radio of radios) assert.equal(radio.props.disabled, true);
    }

    // Check the attestation box -> unlocks both criteria; select level 4 on criterion 1.
    checkboxes[0].props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "checkbox")?.props["aria-checked"],
      true,
    );
    for (const row of criteriaItems()) {
      const lvl1 = findInside(
        row,
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 1",
      );
      assert.equal(lvl1?.props.disabled, false);
    }
    const c1Level4 = () =>
      findInside(
        criteriaItems()[0],
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 4",
      );
    c1Level4().props.onClick();
    await view.flush();
    assert.equal(c1Level4()?.props["data-state"], "on");

    // Unchecking keeps level 4 selected (greyed/disabled), hides preview, disables save, and explains why.
    view.find((n) => n.props.role === "checkbox").props.onClick();
    await view.flush();
    assert.equal(c1Level4()?.props["data-state"], "on");
    assert.equal(c1Level4()?.props.disabled, true);
    assert.equal(view.text().includes("Bản đang sửa"), false);
    assert.ok(
      view.text().includes("Đánh dấu ô xác nhận để lưu các mức đã chọn."),
    );
    const saveBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text().includes("Lưu đánh giá"),
      );
    assert.equal(saveBtn()?.props.disabled, true);
    for (const row of criteriaItems()) {
      const lvl1 = findInside(
        row,
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 1",
      );
      assert.equal(lvl1?.props.disabled, true);
    }

    // Re-checking restores save with level 4 still selected (no need to re-pick) and saves it.
    view.find((n) => n.props.role === "checkbox").props.onClick();
    await view.flush();
    assert.equal(c1Level4()?.props["data-state"], "on");
    assert.equal(c1Level4()?.props.disabled, false);
    assert.equal(saveBtn()?.props.disabled, false);
    saveBtn().props.onClick();
    await view.waitFor(() => posts.length === 1);
    assert.deepEqual(
      posts[0].ratings.map((r) => [
        r.criterion_key,
        r.level,
        r.evidence_confirmed,
      ]),
      [
        ["python", 4, true],
        ["sql", null, true],
      ],
    );
  } finally {
    view.unmount();
  }
});

test("AI tab button style, technical details, fairness button and optional override link", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );

  // Part A: without a proposal, AI tab shows default-variant "Cho AI đọc CV này" and Fairness button.
  {
    const sessionEmpty = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              facts: [],
              reviewable_facts: 0,
              current_revision: 0,
              history: [],
            }),
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, proposal: null, busy: null },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const view = mount(HarnessAssessmentPanel, {
      session: sessionEmpty,
      applicationId: APP_1,
      canWrite: true,
      headingLevel: 2,
      refreshKey: 0,
      facts: null,
      factsState: null,
      factsVersionNumber: null,
      viewingNewestCv: true,
      otherCvVersions: [],
      onOpenCv: null,
      integrity: null,
      integrityCount: 0,
      openIntegrity: 0,
      afterSave: null,
    });
    try {
      await view.waitFor(() =>
        view.find((n) => n.props.role === "tab" && n.text().trim() === "AI"),
      );
      view
        .find((n) => n.props.role === "tab" && n.text().trim() === "AI")
        .props.onClick();
      await view.flush();

      const aiPanel = view.find(
        (n) => n.props.role === "tabpanel" && !n.props.hidden,
      );
      const runBtn = findInside(
        aiPanel,
        (n) => n.type === "button" && n.text().includes("Cho AI đọc CV này"),
      );
      assert.ok(runBtn);
      assert.equal(runBtn.props["data-variant"], "default");
      assert.ok(
        findInside(
          aiPanel,
          (n) => n.type === "button" && n.text().includes("Kiểm tra công bằng"),
        ),
      );
    } finally {
      view.unmount();
    }
  }

  // Part B: with a current proposal on a scan CV -> apply buttons stay disabled until
  // attestation is ticked, never auto-tick attestation, and opening the override box by
  // hand focuses it without stealing focus while typing.
  {
    const proposal = {
      id: "prop-ai-tab",
      job_id: "job-ai-tab",
      rubric_definition_id: RUBRIC_1,
      created_at: "2026-12-10T10:00:00+07:00",
      rejected_quotes: 0,
      source: { document_id: "doc-1", version_number: 1, state: "current" },
      summary_vi: "Ứng viên có kinh nghiệm Python.",
      verify_items_vi: ["Kiểm tra dự án Python"],
      interview_questions_vi: ["Hỏi về tối ưu SQL"],
      criteria: [
        {
          criterion_key: "python",
          level: 4,
          status: "MATCH",
          reason: "ok",
          explanation_vi: "Khớp tốt",
          missing_vi: "",
          jd_keywords: ["Python"],
          quotes: [],
          suggested_review_ids: [],
          probabilities: { 1: 0.05, 2: 0.1, 3: 0.15, 4: 0.6, 5: 0.1 },
        },
        {
          criterion_key: "sql",
          level: 3,
          status: "PARTIAL",
          reason: "ok",
          explanation_vi: "Khớp một phần",
          missing_vi: "",
          jd_keywords: ["SQL"],
          quotes: [],
          suggested_review_ids: [],
          probabilities: null,
        },
      ],
    };
    const sessionFull = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              facts: [],
              reviewable_facts: 0,
              current_revision: 0,
              history: [],
            }),
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              job: {
                id: "job-ai-tab",
                application_id: APP_1,
                state: "completed",
                error_code: null,
                created_at: "2026-12-10T09:55:00+07:00",
                finished_at: "2026-12-10T10:00:00+07:00",
              },
              proposal,
              busy: null,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const view = mount(HarnessAssessmentPanel, {
      session: sessionFull,
      applicationId: APP_1,
      canWrite: true,
      headingLevel: 2,
      refreshKey: 0,
      facts: null,
      factsState: null,
      factsVersionNumber: null,
      viewingNewestCv: true,
      otherCvVersions: [],
      onOpenCv: null,
      integrity: null,
      integrityCount: 0,
      openIntegrity: 0,
      afterSave: null,
    });
    try {
      await view.waitFor(() =>
        view.find(
          (n) =>
            n.type === "button" && n.text().includes("Dùng tất cả đề xuất"),
        ),
      );

      // Before ticking the attestation box, apply buttons are disabled and note explains why.
      const applyAllBtn = () =>
        view.find(
          (n) =>
            n.type === "button" && n.text().includes("Dùng tất cả đề xuất"),
        );
      const applyOneBtn = () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.props["aria-label"] === "Dùng đề xuất cho Kinh nghiệm Python",
        );
      assert.equal(applyAllBtn().props.disabled, true);
      assert.equal(applyOneBtn().props.disabled, true);
      assert.ok(
        view
          .text()
          .includes(
            "Đánh dấu ô xác nhận đã đọc CV bên dưới để dùng đề xuất AI.",
          ),
      );
      applyOneBtn().props.onClick();
      await view.flush();
      assert.equal(
        view.find((n) => n.props.role === "checkbox")?.props["aria-checked"],
        false,
      );

      // Check AI tab contents: rerun button, technical details, fairness button, and must-attest note.
      view
        .find((n) => n.props.role === "tab" && n.text().trim() === "AI")
        .props.onClick();
      await view.flush();
      const aiPanel = view.find(
        (n) => n.props.role === "tabpanel" && !n.props.hidden,
      );
      const rerunBtn = findInside(
        aiPanel,
        (n) => n.type === "button" && n.text().includes("Cho AI đọc lại"),
      );
      assert.ok(rerunBtn);
      assert.equal(rerunBtn.props["data-variant"], "outline");
      assert.ok(aiPanel.text().includes("Chi tiết kỹ thuật"));
      assert.ok(
        aiPanel
          .text()
          .includes(
            "Đánh dấu ô xác nhận đã đọc CV ở tab Chấm điểm để dùng đề xuất AI.",
          ),
      );
      assert.ok(
        findInside(
          aiPanel,
          (n) => n.type === "button" && n.text().includes("Kiểm tra công bằng"),
        ),
      );

      // Return to Score tab, tick attestation box manually, then apply AI proposal.
      view
        .find((n) => n.props.role === "tab" && n.text().includes("Chấm điểm"))
        .props.onClick();
      await view.flush();
      view.find((n) => n.props.role === "checkbox").props.onClick();
      await view.flush();
      assert.equal(applyAllBtn().props.disabled, false);
      assert.equal(applyOneBtn().props.disabled, false);
      applyAllBtn().props.onClick();
      await view.flush();
      assert.ok(
        view.find(
          (n) => n.type === "button" && n.text().includes("Lưu không kèm AI"),
        ),
      );

      // Diverge both criteria -> optional override links appear, textareas stay closed.
      const ol = view.find(
        (n) => n.type === "ol" && n.props["aria-label"] === "Tiêu chí chấm",
      );
      const [criterion1, criterion2] = findAllInside(
        ol,
        (n) => n.type === "li" && n.props["aria-labelledby"] !== undefined,
      );
      findInside(
        criterion1,
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 2",
      ).props.onClick();
      findInside(
        criterion2,
        (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 1",
      ).props.onClick();
      await view.flush();
      assert.equal(
        view.find((n) => n.type === "textarea"),
        null,
      );

      // Opening criterion 1's override box by hand focuses it, and typing keeps focus there.
      findInside(
        criterion1,
        (n) =>
          n.type === "button" &&
          n.text().includes("Ghi lý do khác AI (không bắt buộc)"),
      ).props.onClick();
      await view.flush();
      const textarea = findInside(criterion1, (n) => n.type === "textarea");
      assert.ok(textarea);
      assert.equal(globalThis.document.activeElement, textarea);
      textarea.props.onChange({
        target: { value: "Phỏng vấn cho thấy mức 2" },
      });
      await view.flush();
      assert.equal(globalThis.document.activeElement, textarea);
      assert.equal(
        findInside(criterion2, (n) => n.type === "textarea"),
        null,
      );
    } finally {
      view.unmount();
    }
  }
});

test("cham-2: in-flight stage move settles vault after leaving candidate A and archiving A clears stuck command for candidate B", async () => {
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { ApplicationsWorkspace: HarnessApplicationsWorkspace } = loadTsxModule(
    "apps/desktop/src/applications/workspace.tsx",
  );
  const { applicationCommands, currentApplicationCommand } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );

  function createDeferred() {
    let resolve;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  const candA = {
    id: "cand-cham2-a",
    display_name: "Ứng viên A",
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-a",
    privacy_epoch: "epoch-a",
    revision: 1,
  };
  const candB = {
    id: "cand-cham2-b",
    display_name: "Ứng viên B",
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-b",
    privacy_epoch: "epoch-b",
    revision: 1,
  };
  const appA = {
    id: APP_1,
    candidate_id: candA.id,
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 1,
    jd_version: 1,
    rubric_version: 2,
    score: null,
    archived_at: null,
  };
  const appB = {
    ...appA,
    id: APP_2,
    candidate_id: candB.id,
  };

  // Part 1 & 2: POST settles with 200 OK or 409 refusal after candidate A unmounts.
  for (const outcome of ["ok", "conflict"]) {
    const postArrived = createDeferred();
    const postRelease = createDeferred();
    const session = makeMockSession({
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/applications") {
          const cid = options?.params?.query?.candidate_id;
          return {
            response: { ok: true, status: 200 },
            data: {
              items: cid === candB.id ? [appB] : [appA],
              next_after: null,
              constraints: {
                page_size: 25,
                max_page_size: 100,
                reason_characters: 500,
              },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/applications/{application_id}/stage") {
          postArrived.resolve();
          await postRelease.promise;
          if (outcome === "ok") {
            return {
              response: { ok: true, status: 200 },
              data: {
                application: {
                  ...appA,
                  stage: "evaluating",
                  stage_label: "Đang đánh giá",
                  revision: 2,
                },
              },
            };
          }
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "APPLICATION_REVISION_CONFLICT",
              message: "Hồ sơ đã thay đổi.",
              field: null,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const access = {
      identity: session.identity(),
      permissions: [
        "candidate.read",
        "candidate.write",
        "company.read",
        "position.read",
      ],
    };
    const authority = staffAuthorityKey(session);
    applicationCommands.begin(session, candA.id, {
      kind: "move",
      id: appA.id,
      base: appA,
      body: { expected_revision: 1, target_stage: "evaluating", reason: null },
      key: `key-cham2-${outcome}`,
      authority,
      ticket: session.ticket(),
      candidateId: candA.id,
      scopeId: candA.scope_id,
      privacyEpoch: candA.privacy_epoch,
      selectionAtStart: appA.id,
      active: false,
      completion: null,
    });

    const viewA = mount(HarnessStageControl, {
      session,
      application: appA,
      candidate: candA,
      access,
      blocked: false,
      onMoved() {},
      onAccessLost() {},
    });
    let stageB = null;
    let wsB = null;
    try {
      const retryBtn = viewA.find(
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
      );
      assert.ok(retryBtn);
      retryBtn.props.onClick();
      await postArrived.promise;
      await viewA.flush();
      viewA.unmount();

      stageB = mount(HarnessStageControl, {
        session,
        application: appB,
        candidate: candB,
        access,
        blocked: false,
        onMoved() {},
        onAccessLost() {},
      });
      wsB = mount(HarnessApplicationsWorkspace, {
        session,
        candidate: candB,
        access,
        blocked: false,
        onOpenCandidate() {},
        onOpenPositions() {},
      });
      await wsB.waitFor(() => wsB.text().includes("Kỹ sư Backend"));

      assert.equal(
        stageB.find(
          (n) => n.type === "button" && n.text().includes("Chuyển giai đoạn"),
        )?.props.disabled,
        true,
      );
      assert.ok(stageB.text().includes("ở ứng viên khác"));
      assert.equal(
        wsB.find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Đưa vào vị trí tuyển dụng"),
        )?.props.disabled,
        true,
      );

      postRelease.resolve();
      await stageB.waitFor(
        () =>
          stageB.find(
            (n) => n.type === "button" && n.text().includes("Chuyển giai đoạn"),
          )?.props.disabled === false,
      );
      await wsB.waitFor(
        () =>
          wsB.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Đưa vào vị trí tuyển dụng"),
          )?.props.disabled === false,
      );
      assert.equal(applicationCommands.current(session), null);
      assert.equal(stageB.text().includes("ở ứng viên khác"), false);
      assert.equal(wsB.text().includes("ứng viên khác"), false);
    } finally {
      applicationCommands.purge(session);
      viewA.unmount();
      stageB?.unmount();
      wsB?.unmount();
      session.clear();
    }
  }

  // Part 3: archiving candidate A purges its stuck command and unlocks candidate B.
  {
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [appB],
              next_after: null,
              constraints: {
                page_size: 25,
                max_page_size: 100,
                reason_characters: 500,
              },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const access = {
      identity: session.identity(),
      permissions: [
        "candidate.read",
        "candidate.write",
        "company.read",
        "position.read",
      ],
    };
    const archivedA = {
      ...candA,
      archived_at: "2026-12-20T10:00:00Z",
    };
    const makeOp = (key) => ({
      kind: "move",
      id: appA.id,
      base: appA,
      body: { expected_revision: 1, target_stage: "evaluating", reason: null },
      key,
      authority: staffAuthorityKey(session),
      ticket: session.ticket(),
      candidateId: candA.id,
      scopeId: candA.scope_id,
      privacyEpoch: candA.privacy_epoch,
      selectionAtStart: appA.id,
      active: false,
      completion: null,
    });
    let wsArchived = null;
    let wsB = null;
    try {
      applicationCommands.begin(session, candA.id, makeOp("key-archived-1"));
      assert.equal(currentApplicationCommand(session, archivedA), null);
      assert.equal(applicationCommands.current(session), null);

      applicationCommands.begin(session, candA.id, makeOp("key-archived-2"));
      wsArchived = mount(HarnessApplicationsWorkspace, {
        session,
        candidate: archivedA,
        access,
        blocked: false,
        onOpenCandidate() {},
        onOpenPositions() {},
      });
      await wsArchived.flush();
      assert.equal(applicationCommands.current(session), null);
      wsArchived.unmount();
      wsArchived = null;

      wsB = mount(HarnessApplicationsWorkspace, {
        session,
        candidate: candB,
        access,
        blocked: false,
        onOpenCandidate() {},
        onOpenPositions() {},
      });
      await wsB.waitFor(() => wsB.text().includes("Kỹ sư Backend"));
      assert.equal(
        wsB.find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Đưa vào vị trí tuyển dụng"),
        )?.props.disabled,
        false,
      );
      assert.equal(wsB.text().includes("ứng viên khác"), false);
    } finally {
      applicationCommands.purge(session);
      wsArchived?.unmount();
      wsB?.unmount();
      session.clear();
    }
  }
});

test("cham-4: retrying failed CV list only reloads pdfs and preserves unsaved assessment draft; reload catch clears ReviewHeader", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  // Part 1: retrying in "Chưa mở được CV" only calls listPdfs and never unmounts AssessmentPanel.
  {
    let accessCalls = 0;
    let pdfCalls = 0;
    let failAccess = false;
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          accessCalls += 1;
          if (failAccess) throw new Error("network down");
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["candidate.read", "candidate.write"],
              constraints: { reason_characters: 500 },
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: APP_1,
              candidate_id: "cand-1",
              company_id: "comp-1",
              company_name: "Công ty Mẫu",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              revision: 1,
              jd_version: 1,
              rubric_version: 2,
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: "cand-1",
              display_name: REAL_NAME,
              consent_status: "active",
              archived_at: null,
              revision: 1,
              scope_id: "scope-1",
              privacy_epoch: "epoch-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          pdfCalls += 1;
          if (pdfCalls === 1) {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "DATABASE_UNAVAILABLE",
                message: "Tạm thời không đọc được danh sách CV.",
              },
            };
          }
          if (pdfCalls === 2) {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "DATABASE_UNAVAILABLE",
                message: "Vẫn chưa đọc được danh sách CV.",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: "doc-1",
                  file_name: "cv-v1.pdf",
                  version_number: 1,
                  page_count: 1,
                  revision: 1,
                  removed_at: null,
                  invalidated_at: null,
                  security_state: "not_required",
                },
              ],
              next_after: null,
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, busy: null, proposal: null },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 0,
              history: [],
              facts: [],
              reviewable_facts: 0,
            }),
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "tl-v1",
              as_of: { year: 2026, month: 12 },
              work_months: 0,
              omitted: 0,
              notes_omitted: 0,
              spans: [],
              notes: [],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "ig-v1",
              items: [],
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { document_id: "doc-1", version_number: 1, facts: [] },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    setHarnessBlind(false);
    const view = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview: () => {},
      blocked: false,
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes("Chưa mở được CV") &&
          view.find((n) => n.props.role === "checkbox") !== null,
      );
      assert.equal(accessCalls, 1);
      assert.equal(pdfCalls, 1);

      view.find((n) => n.props.role === "checkbox").props.onClick();
      await view.flush();

      const firstLevel3 = () => {
        const ol = view.find(
          (n) => n.type === "ol" && n.props["aria-label"] === "Tiêu chí chấm",
        );
        const firstLi = ol
          ? findInside(
              ol,
              (n) =>
                n.type === "li" && n.props["aria-labelledby"] !== undefined,
            )
          : null;
        return firstLi
          ? findInside(
              firstLi,
              (n) =>
                n.props.role === "radio" && n.props["aria-label"] === "Mức 3",
            )
          : null;
      };
      firstLevel3().props.onClick();
      await view.flush();
      assert.equal(firstLevel3()?.props["data-state"], "on");

      // Break /access so a full-screen reload would fail and unmount AssessmentPanel.
      failAccess = true;
      const cvRetryBtn = () => {
        const alertBox = view.find(
          (n) =>
            n.props.role === "alert" && n.text().includes("Chưa mở được CV"),
        );
        return alertBox
          ? findInside(
              alertBox,
              (n) => n.type === "button" && n.text().trim() === "Thử lại",
            )
          : null;
      };
      cvRetryBtn().props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Vẫn chưa đọc được danh sách CV."),
      );
      assert.equal(accessCalls, 1);
      assert.equal(pdfCalls, 2);
      assert.equal(
        view.text().includes("Chưa mở được màn hình chấm điểm"),
        false,
      );
      assert.equal(firstLevel3()?.props["data-state"], "on");

      // A subsequent retry that succeeds loads the PDF while keeping the unsaved score.
      cvRetryBtn().props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("cv-v1.pdf"));
      assert.equal(accessCalls, 1);
      assert.equal(pdfCalls, 3);
      assert.equal(view.text().includes("Chưa mở được CV"), false);
      assert.equal(firstLevel3()?.props["data-state"], "on");
    } finally {
      view.unmount();
      setHarnessBlind(false);
    }
  }

  // Part 2: onAccessLost triggering reload with a network failure clears ReviewHeader.
  {
    let failAccess = false;
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          if (failAccess) throw new Error("offline");
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["candidate.read", "candidate.write"],
              constraints: { reason_characters: 500 },
            },
          };
        }
        if (apiPath === "/staff/v1/applications") {
          return {
            response: { ok: false, status: 403 },
            error: { code: "FORBIDDEN", message: "Hết quyền.", field: null },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: APP_1,
              candidate_id: "cand-1",
              company_id: "comp-1",
              company_name: "Công ty Mẫu",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              revision: 1,
              jd_version: 1,
              rubric_version: 2,
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: "cand-1",
              display_name: REAL_NAME,
              consent_status: "active",
              archived_at: null,
              revision: 1,
              scope_id: "scope-1",
              privacy_epoch: "epoch-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, busy: null, proposal: null },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              facts: [],
              reviewable_facts: 0,
            }),
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "tl-v1",
              as_of: { year: 2026, month: 12 },
              work_months: 0,
              omitted: 0,
              notes_omitted: 0,
              spans: [],
              notes: [],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "ig-v1",
              items: [],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    setHarnessBlind(false);
    const view = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview: () => {},
      blocked: false,
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes(REAL_NAME) &&
          view.find(
            (n) => n.type === "button" && n.text().includes("Chuyển giai đoạn"),
          ) !== null &&
          view.find(
            (n) => n.type === "button" && n.text().includes("In hoặc lưu PDF"),
          ) !== null,
      );

      failAccess = true;
      view
        .find(
          (n) => n.type === "button" && n.text().includes("Chuyển giai đoạn"),
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Chưa mở được màn hình chấm điểm"),
      );
      assert.equal(view.text().includes(REAL_NAME), false);
      assert.equal(
        view.find(
          (n) => n.type === "button" && n.text().includes("Chuyển giai đoạn"),
        ),
        null,
      );
      assert.equal(
        view.find(
          (n) => n.type === "button" && n.text().includes("In hoặc lưu PDF"),
        ),
        null,
      );
    } finally {
      view.unmount();
      setHarnessBlind(false);
    }
  }
});

test("cham-6: saving assessment applies returned AssessmentRecord when follow-up GET fails, clears dirty/beforeunload, and sends expected_revision 1 next", async () => {
  const { useAssessmentDraft } = loadTsxModule(
    "apps/desktop/src/applications/review/use-assessment-draft.ts",
  );
  const { ScoreBar: HarnessScoreBar } = loadTsxModule(
    "apps/desktop/src/applications/review/score-bar.tsx",
  );

  const workFact = {
    review_id: "f-work-1",
    document_id: "doc-1",
    item: 1,
    decision: "confirmed",
    kind: "work_period",
    alias: null,
    value: "2022-2025 Python",
    quote: "2022-2025 Python",
    page: 1,
  };
  const initialCtx = sampleContext({
    application_id: APP_1,
    current_revision: 0,
    history: [],
    facts: [workFact],
    reviewable_facts: 0,
  });
  const savedRev1 = {
    id: "rev-1",
    application_id: APP_1,
    revision: 1,
    previous_id: null,
    rubric_definition_id: RUBRIC_1,
    actor_id: "u1",
    actor_login_name: "tuyendung",
    created_at: "2026-12-20T10:00:00+07:00",
    total: "3.00",
    exact_total: "3",
    recommendation: "xem_xet",
    mandatory: { python: "pass" },
    reasons: [],
    reason: null,
    ai_proposal_id: null,
    ratings: [
      {
        criterion_key: "python",
        level: 3,
        source: "staff",
        evidence_confirmed: true,
        override_reason: null,
        evidence: [workFact],
      },
      {
        criterion_key: "sql",
        level: 3,
        source: "staff",
        evidence_confirmed: true,
        override_reason: null,
        evidence: [workFact],
      },
    ],
  };
  const savedRev2 = {
    ...savedRev1,
    id: "rev-2",
    revision: 2,
    previous_id: "rev-1",
    total: "2.40",
    exact_total: "12/5",
    reason: "Điều chỉnh sau kiểm tra",
    ratings: [{ ...savedRev1.ratings[0], level: 2 }, savedRev1.ratings[1]],
  };

  let getCount = 0;
  const posts = [];
  const session = makeMockSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        getCount += 1;
        if (getCount === 1) {
          return { response: { ok: true, status: 200 }, data: initialCtx };
        }
        if (getCount === 2) {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "DATABASE_UNAVAILABLE",
              message: "Máy chủ tạm bận.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            ...initialCtx,
            current_revision: 2,
            history: [savedRev2, savedRev1],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        posts.push({
          key: options?.params?.header?.["Idempotency-Key"],
          body: options?.body,
        });
        if (posts.length === 1) {
          return {
            response: { ok: true, status: 201 },
            data: { assessment: savedRev1, replayed: false },
          };
        }
        if (options?.body?.expected_revision !== 1) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "ASSESSMENT_REVISION_CONFLICT",
              message: "Đánh giá đã có phiên bản mới.",
            },
          };
        }
        return {
          response: { ok: true, status: 201 },
          data: { assessment: savedRev2, replayed: false },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  function beforeUnloadBlocked() {
    const event = {
      type: "beforeunload",
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    globalThis.window.dispatchEvent(event);
    return event.defaultPrevented;
  }

  let latest = null;
  function Probe() {
    latest = useAssessmentDraft(session, APP_1, 0);
    if (!latest.context) return null;
    return HarnessReact.createElement(HarnessScoreBar, {
      context: latest.context,
      review: latest,
      editable: true,
    });
  }

  const view = mount(Probe, {});
  try {
    await view.waitFor(() => latest?.context !== null);
    latest.setFacts("python", ["f-work-1"]);
    latest.setLevel("python", 3);
    latest.setFacts("sql", ["f-work-1"]);
    latest.setLevel("sql", 3);
    await view.flush();

    assert.equal(latest.dirty, true);
    assert.equal(beforeUnloadBlocked(), true);

    await latest.save();
    await view.flush();

    assert.equal(posts.length, 1);
    assert.equal(posts[0].body.expected_revision, 0);
    assert.equal(getCount, 2);
    assert.equal(latest.dirty, false);
    assert.equal(latest.savedHere, true);
    assert.equal(latest.context.current_revision, 1);
    assert.equal(latest.context.history[0]?.id, "rev-1");
    assert.equal(beforeUnloadBlocked(), false);
    assert.ok(view.text().includes("Đã lưu đánh giá."));
    assert.ok(view.text().includes("3,00 / 5"));
    assert.ok(view.text().includes("Xem xét"));
    assert.equal(view.text().includes("chưa lưu"), false);

    // Subsequent edit + save sends expected_revision 1 instead of causing a false 409.
    latest.setLevel("python", 2);
    latest.setReason("Điều chỉnh sau kiểm tra");
    await view.flush();
    assert.equal(latest.dirty, true);

    await latest.save();
    await view.flush();
    assert.equal(posts.length, 2);
    assert.equal(posts[1].body.expected_revision, 1);
    assert.notEqual(posts[1].key, posts[0].key);
    assert.equal(latest.conflict, false);
    assert.equal(latest.context.current_revision, 2);
    assert.equal(latest.dirty, false);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("cham-10: toggling blind scoring keeps active CV version aligned across pane, FactsTab, and open citations", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  const doc1Fact = {
    review_id: "rev-doc-1",
    document_id: "doc-1",
    version_number: 1,
    page: 1,
    quote: "Kinh nghiệm PHP bản 1",
    value: null,
    kind: "job_text",
    decision: "confirmed",
    alias: null,
  };
  const doc2Fact = {
    review_id: "rev-doc-2",
    document_id: "doc-2",
    version_number: 2,
    page: 1,
    quote: "Kinh nghiệm Rust bản 2",
    value: null,
    kind: "job_text",
    decision: "confirmed",
    alias: null,
  };

  function makeVersionedSession(blindRequests, factsRequests) {
    const session = makeMockSession({
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["candidate.read", "candidate.write"],
              constraints: { reason_characters: 500 },
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: APP_1,
              candidate_id: "cand-1",
              company_id: "comp-1",
              company_name: "Công ty Mẫu",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              revision: 1,
              jd_version: 1,
              rubric_version: 2,
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: "cand-1",
              display_name: REAL_NAME,
              consent_status: "active",
              archived_at: null,
              revision: 1,
              scope_id: "scope-1",
              privacy_epoch: "epoch-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: "doc-2",
                  file_name: "cv-v2.pdf",
                  version_number: 2,
                  page_count: 1,
                  revision: 1,
                  removed_at: null,
                  invalidated_at: null,
                  security_state: "not_required",
                },
                {
                  id: "doc-1",
                  file_name: "cv-v1.pdf",
                  version_number: 1,
                  page_count: 1,
                  revision: 1,
                  removed_at: null,
                  invalidated_at: null,
                  security_state: "not_required",
                },
              ],
              next_after: null,
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              job: null,
              busy: null,
              proposal: {
                id: "prop-v1",
                job_id: "job-v1",
                rubric_definition_id: RUBRIC_1,
                created_at: "2026-12-10T10:00:00+07:00",
                rejected_quotes: 0,
                source: {
                  document_id: "doc-1",
                  version_number: 1,
                  state: "replaced",
                },
                summary_vi: "",
                verify_items_vi: [],
                interview_questions_vi: [],
                criteria: [],
              },
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          const base = sampleContext({
            application_id: APP_1,
            facts: [doc1Fact, doc2Fact],
            reviewable_facts: 0,
          });
          base.history[0].ratings[0].evidence = [doc1Fact, doc2Fact];
          return { response: { ok: true, status: 200 }, data: base };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/blind-pages") {
          blindRequests.push(options?.params?.query);
          const docId = options?.params?.query?.document_id ?? "doc-2";
          return {
            response: { ok: true, status: 200 },
            data:
              docId === "doc-1"
                ? {
                    application_id: APP_1,
                    state: "ready",
                    document_id: "doc-1",
                    version_number: 1,
                    marker: "[đã ẩn]",
                    pages: [
                      {
                        page: 1,
                        text: "Bản chữ CV phiên bản 1: Kinh nghiệm PHP bản 1 tại Công ty A",
                      },
                    ],
                  }
                : {
                    application_id: APP_1,
                    state: "ready",
                    document_id: "doc-2",
                    version_number: 2,
                    marker: "[đã ẩn]",
                    pages: [
                      {
                        page: 1,
                        text: "Bản chữ CV phiên bản 2: Kinh nghiệm Rust bản 2 tại Công ty B",
                      },
                    ],
                  },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "tl-v1",
              as_of: { year: 2026, month: 12 },
              work_months: 0,
              omitted: 0,
              notes_omitted: 0,
              spans: [],
              notes: [],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "ig-v1",
              items: [],
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
        ) {
          const docId = options.params.path.document_id;
          factsRequests.push(docId);
          return {
            response: { ok: true, status: 200 },
            data: {
              document_id: docId,
              version_number: docId === "doc-2" ? 2 : 1,
              facts: [
                {
                  item: 1,
                  assertion: {
                    section: "work",
                    kind: "job_text",
                    polarity: "asserted",
                    locator: {
                      namespace: "candidate_pdf",
                      content_digest: "d",
                      page: 1,
                      start: 0,
                      end: 21,
                      quote_digest: "q",
                    },
                    quote:
                      docId === "doc-2"
                        ? "Kinh nghiệm Rust bản 2"
                        : "Kinh nghiệm PHP bản 1",
                    alias: docId === "doc-2" ? "Rust" : "PHP",
                    quantity: null,
                    period: null,
                    normalized_value: null,
                  },
                  history: [],
                },
              ],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    return session;
  }

  const findChip = (root, snippet) =>
    root.find(
      (n) =>
        n.type === "button" &&
        String(n.props["aria-label"] ?? "").includes(snippet),
    );
  const findMark = (root) =>
    root.find(
      (n) =>
        n.type === "mark" &&
        String(n.props.className ?? "").includes("blind-quote"),
    );

  // Branch A: false -> true keeps doc-1, preserves citation highlight, and never requests doc-2 facts.
  {
    const blindRequests = [];
    const factsRequests = [];
    const session = makeVersionedSession(blindRequests, factsRequests);
    setHarnessBlind(false);
    const view = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview: () => {},
      blocked: false,
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes("Phiên bản 1") &&
          findChip(view, "Kinh nghiệm PHP bản 1") !== null &&
          factsRequests.includes("doc-1"),
      );
      findChip(view, "Kinh nghiệm PHP bản 1").props.onClick();
      await view.flush();

      setHarnessBlind(true);
      await view.flush();
      await view.waitFor(
        () => findMark(view)?.text() === "Kinh nghiệm PHP bản 1",
      );
      assert.equal(blindRequests.at(-1)?.document_id, "doc-1");
      assert.ok(view.text().includes("Phiên bản 1"));
      assert.equal(
        view.text().includes("Trích dẫn thuộc phiên bản CV khác bản đang xem."),
        false,
      );
      assert.equal(factsRequests.includes("doc-2"), false);
    } finally {
      view.unmount();
      setHarnessBlind(false);
    }
  }

  // Branch B: true -> false keeps doc-2 on PdfPane and FactsTab instead of jumping back to doc-1.
  {
    const blindRequests = [];
    const factsRequests = [];
    const session = makeVersionedSession(blindRequests, factsRequests);
    setHarnessBlind(true);
    const view = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview: () => {},
      blocked: false,
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes("Phiên bản 2") &&
          view.text().includes("Bản chữ CV phiên bản 2") &&
          factsRequests.includes("doc-2"),
      );
      assert.equal(factsRequests.includes("doc-1"), false);

      setHarnessBlind(false);
      await view.flush();
      await view.waitFor(
        () =>
          view.text().includes("cv-v2.pdf") &&
          view.text().includes("Phiên bản 2"),
      );
      assert.equal(view.text().includes("cv-v1.pdf"), false);
      assert.equal(factsRequests.includes("doc-1"), false);
    } finally {
      view.unmount();
      setHarnessBlind(false);
    }
  }
});

test("hanhtrinh-12: ComparePage with positionId shows position info, switch link, TooFewScored when < 2 scored, and keeps Tất cả when >= 2 scored", async () => {
  const { ComparePage: HarnessComparePage } = loadTsxModule(
    "apps/desktop/src/compare/page.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );

  // Part 1: 2 unscored rows for pos-1 -> shows position name, switch link, TooFewScored, and Đi chấm điểm.
  {
    const unscoredRows = [
      sampleRow({
        application_id: "pos1-u1",
        position_id: "pos-1",
        position_title: "Kỹ sư Dữ liệu",
        company_name: "Công ty Mẫu Phương Đông",
        candidate_name: "An U1",
        score_group: "insufficient",
        assessment: null,
      }),
      sampleRow({
        application_id: "pos1-u2",
        position_id: "pos-1",
        position_title: "Kỹ sư Dữ liệu",
        company_name: "Công ty Mẫu Phương Đông",
        candidate_name: "Bình U2",
        score_group: "insufficient",
        assessment: null,
      }),
    ];
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/reports/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              as_of: "2026-12-22T02:00:00Z",
              sort: "total_desc",
              limit: 50,
              next_after: null,
              items: unscoredRows,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    let wentReview = 0;
    clearScreenMemory();
    const view = mount(HarnessComparePage, {
      session,
      positionId: "pos-1",
      applicationIds: [],
      onGoReview: () => {
        wentReview += 1;
      },
    });
    try {
      await view.waitFor(() => view.text().includes("An U1"));
      assert.ok(view.text().includes("Kỹ sư Dữ liệu"));
      assert.ok(view.text().includes("Công ty Mẫu Phương Đông"));
      assert.ok(
        view.find((n) => n.type === "a" && n.props.href === "#compare"),
      );
      assert.ok(view.text().includes("Vị trí này chưa đủ 2 hồ sơ đã chấm."));
      const goReviewBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Đi chấm điểm",
      );
      assert.ok(goReviewBtn);
      goReviewBtn.props.onClick();
      assert.equal(wentReview, 1);
    } finally {
      view.unmount();
      clearScreenMemory();
      session.clear();
    }
  }

  // Part 2: 2 scored + 1 unscored for pos-1 -> keeps Tất cả filter without TooFewScored.
  {
    const mixedRows = [
      sampleRow({
        application_id: "pos1-s1",
        position_id: "pos-1",
        position_title: "Kỹ sư Dữ liệu",
        company_name: "Công ty Mẫu Phương Đông",
        candidate_name: "Chi S1",
      }),
      sampleRow({
        application_id: "pos1-s2",
        position_id: "pos-1",
        position_title: "Kỹ sư Dữ liệu",
        company_name: "Công ty Mẫu Phương Đông",
        candidate_name: "Dũng S2",
      }),
      sampleRow({
        application_id: "pos1-s3",
        position_id: "pos-1",
        position_title: "Kỹ sư Dữ liệu",
        company_name: "Công ty Mẫu Phương Đông",
        candidate_name: "Em S3",
        score_group: "insufficient",
        assessment: null,
      }),
    ];
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/reports/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              as_of: "2026-12-22T02:00:00Z",
              sort: "total_desc",
              limit: 50,
              next_after: null,
              items: mixedRows,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    clearScreenMemory();
    const view = mount(HarnessComparePage, {
      session,
      positionId: "pos-1",
      applicationIds: [],
      onGoReview: () => {},
    });
    try {
      await view.waitFor(() => view.text().includes("Chi S1"));
      assert.ok(view.text().includes("Kỹ sư Dữ liệu"));
      assert.ok(
        view.find((n) => n.type === "a" && n.props.href === "#compare"),
      );
      assert.ok(view.text().includes("Dũng S2"));
      assert.ok(view.text().includes("Em S3"));
      const allRadio = view.find(
        (n) => n.props.role === "radio" && n.text().includes("Tất cả (3)"),
      );
      assert.equal(allRadio?.props["aria-checked"], true);
      assert.equal(
        view.text().includes("Vị trí này chưa đủ 2 hồ sơ đã chấm."),
        false,
      );
    } finally {
      view.unmount();
      clearScreenMemory();
      session.clear();
    }
  }
});

test("StageControl delivers a 200 or 409 stage move that settled while blocked once access returns", async () => {
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );

  function createDeferred() {
    let resolve;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  const candidate = {
    id: "cand-blocked-move",
    display_name: REAL_NAME,
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 1,
  };
  const baseApp = {
    id: APP_1,
    candidate_id: candidate.id,
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 1,
    jd_version: 1,
    rubric_version: 2,
    score: null,
    archived_at: null,
  };

  for (const outcome of ["ok", "conflict"]) {
    const postArrived = createDeferred();
    const postRelease = createDeferred();
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [baseApp],
              next_after: null,
              constraints: {
                page_size: 25,
                max_page_size: 100,
                reason_characters: 500,
              },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/applications/{application_id}/stage") {
          postArrived.resolve();
          await postRelease.promise;
          if (outcome === "ok") {
            return {
              response: { ok: true, status: 200 },
              data: {
                application: {
                  ...baseApp,
                  stage: "evaluating",
                  stage_label: "Đang đánh giá",
                  revision: 2,
                },
              },
            };
          }
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "APPLICATION_REVISION_CONFLICT",
              message: "Người khác vừa chuyển giai đoạn. Bấm Tải lại.",
              field: null,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const access = {
      identity: session.identity(),
      permissions: ["candidate.read", "candidate.write"],
    };
    const moved = [];
    function Host({ blocked }) {
      const [cur, setCur] = HarnessReact.useState(baseApp);
      return HarnessReact.createElement(HarnessStageControl, {
        session,
        application: cur,
        candidate,
        access,
        blocked,
        onMoved(next) {
          moved.push(next);
          setCur(next);
        },
        onAccessLost() {},
      });
    }

    const view = mount(Host, { blocked: false });
    try {
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Đã nhận · Chuyển giai đoạn"),
        )
        .props.onClick();
      await view.waitFor(
        () => view.find((n) => n.props.role === "dialog") !== null,
      );
      view
        .find(
          (n) =>
            n.props.role === "radio" && n.text().trim() === "Đang đánh giá",
        )
        .props.onClick();
      await view.flush();
      const form = view.find((n) => n.type === "form");
      form.props.onSubmit({ preventDefault() {} });
      await postArrived.promise;
      await view.flush();

      // Connection drops while POST is in flight; POST settles while blocked=true.
      view.rerender({ blocked: true });
      await view.flush();
      postRelease.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await view.flush();

      assert.equal(applicationCommands.current(session), null, outcome);
      assert.equal(moved.length, 0, outcome);

      // Access returns: the settled outcome is delivered once.
      view.rerender({ blocked: false });
      await view.flush();

      if (outcome === "ok") {
        await view.waitFor(
          () =>
            moved.length === 1 &&
            view.find((n) => n.props.role === "dialog") === null &&
            view.text().includes("Đã chuyển sang giai đoạn Đang đánh giá."),
        );
        assert.equal(moved[0].revision, 2);
        assert.ok(
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Đang đánh giá · Chuyển giai đoạn"),
          ),
        );
        view.rerender({ blocked: true });
        await view.flush();
        view.rerender({ blocked: false });
        await view.flush();
        assert.equal(moved.length, 1);
      } else {
        await view.waitFor(
          () =>
            view
              .text()
              .includes("Người khác vừa chuyển giai đoạn. Bấm Tải lại.") &&
            view.find(
              (n) => n.type === "button" && n.text().trim() === "Tải lại",
            ) !== null,
        );
        assert.equal(moved.length, 0);
      }
    } finally {
      applicationCommands.purge(session);
      view.unmount();
      session.clear();
    }
  }
});

test("local CV retry refreshes candidate revision after 409 STORAGE_CONFLICT and keeps unsaved scores", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );

  let accessCalls = 0;
  let candidateRev = 1;
  let failCandidate = false;
  let pdfCalls = 0;
  const pdfRevisions = [];
  const factsRevisions = [];

  const session = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        accessCalls += 1;
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
            constraints: { reason_characters: 500 },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return {
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            jd_version: 1,
            rubric_version: 2,
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        if (failCandidate) {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "DATABASE_UNAVAILABLE",
              message: "Tạm thời không đọc được ứng viên.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: REAL_NAME,
            consent_status: "active",
            archived_at: null,
            revision: candidateRev,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            score: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        pdfCalls += 1;
        const rev = options?.params?.query?.revision;
        pdfRevisions.push(rev);
        if (pdfCalls === 1) {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "DATABASE_UNAVAILABLE",
              message: "Tạm thời không đọc được danh sách CV.",
            },
          };
        }
        if (rev !== candidateRev) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "STORAGE_CONFLICT",
              message:
                "Hồ sơ hoặc thao tác đã thay đổi. Hãy tải lại rồi thử lại.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-1",
                file_name: "cv-v1.pdf",
                version_number: 1,
                page_count: 1,
                revision: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
              },
            ],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
      ) {
        return new Promise(() => {});
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { job: null, busy: null, proposal: null },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: sampleContext({
            application_id: APP_1,
            current_revision: 0,
            history: [],
            facts: [],
            reviewable_facts: 0,
          }),
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "tl-v1",
            as_of: { year: 2026, month: 12 },
            work_months: 0,
            omitted: 0,
            notes_omitted: 0,
            spans: [],
            notes: [],
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
        return {
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "ig-v1",
            items: [],
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        factsRevisions.push(options?.params?.query?.revision);
        return {
          response: { ok: true, status: 200 },
          data: { document_id: "doc-1", version_number: 1, facts: [] },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  setHarnessBlind(false);
  const view = mount(HarnessReviewScreen, {
    session,
    applicationId: APP_1,
    openReview: () => {},
    blocked: false,
  });
  const firstLevel3 = () => {
    const ol = view.find(
      (n) => n.type === "ol" && n.props["aria-label"] === "Tiêu chí chấm",
    );
    const firstLi = ol
      ? findInside(
          ol,
          (n) => n.type === "li" && n.props["aria-labelledby"] !== undefined,
        )
      : null;
    return firstLi
      ? findInside(
          firstLi,
          (n) => n.props.role === "radio" && n.props["aria-label"] === "Mức 3",
        )
      : null;
  };
  const cvRetryBtn = () => {
    const alertBox = view.find(
      (n) => n.props.role === "alert" && n.text().includes("Chưa mở được CV"),
    );
    return alertBox
      ? findInside(
          alertBox,
          (n) => n.type === "button" && n.text().trim() === "Thử lại",
        )
      : null;
  };
  try {
    await view.waitFor(
      () =>
        view.text().includes("Chưa mở được CV") &&
        view.find((n) => n.props.role === "checkbox") !== null,
    );
    assert.deepEqual(pdfRevisions, [1]);

    view.find((n) => n.props.role === "checkbox").props.onClick();
    await view.flush();
    firstLevel3().props.onClick();
    await view.flush();
    assert.equal(firstLevel3()?.props["data-state"], "on");

    // Someone updates the candidate (revision 1 -> 2), so revision 1 would now 409.
    candidateRev = 2;

    // If the candidate refresh fails, only the CV pane fails; unsaved scores stay intact.
    failCandidate = true;
    cvRetryBtn().props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "Chưa đọc được danh sách CV. Kiểm tra kết nối rồi bấm Thử lại.",
        ),
    );
    assert.equal(accessCalls, 1);
    assert.equal(
      view.text().includes("Chưa mở được màn hình chấm điểm"),
      false,
    );
    assert.equal(firstLevel3()?.props["data-state"], "on");

    // Next retry reads candidate revision 2, lists PDFs with revision 2, and preserves scores.
    failCandidate = false;
    cvRetryBtn().props.onClick();
    await view.flush();
    await view.waitFor(
      () => view.text().includes("cv-v1.pdf") && factsRevisions.includes(2),
    );
    assert.equal(accessCalls, 1);
    assert.deepEqual(pdfRevisions, [1, 2]);
    assert.equal(view.text().includes("Chưa mở được CV"), false);
    assert.equal(firstLevel3()?.props["data-state"], "on");
  } finally {
    view.unmount();
    setHarnessBlind(false);
    session.clear();
  }
});

test("local CV retry closes ReviewScreen on consent/archive/403/404 loss and refreshes BlindNameProvider on scope_id change", async () => {
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const { CONSENT_EXPIRED_NOTICE } = loadTsxModule(
    "apps/desktop/src/candidates/consent.ts",
  );

  const cvRetryBtn = (view) => {
    const alertBox = view.find(
      (n) => n.props.role === "alert" && n.text().includes("Chưa mở được CV"),
    );
    return alertBox
      ? findInside(
          alertBox,
          (n) => n.type === "button" && n.text().trim() === "Thử lại",
        )
      : null;
  };

  // (a) Candidate archived, expired, or withdrawn -> closes ReviewScreen via standard flow.
  for (const mode of [
    {
      name: "archived",
      patch: { archived_at: "2026-12-20T11:00:00Z" },
      expected: "Ứng viên đã lưu trữ.",
    },
    {
      name: "expired",
      patch: { consent_status: "expired" },
      expected: CONSENT_EXPIRED_NOTICE,
    },
    {
      name: "withdrawn",
      patch: { consent_status: "withdrawn" },
      expected: "Quyền hoặc đồng ý của ứng viên chưa có hiệu lực.",
    },
  ]) {
    let candidatePatch = {};
    let pdfCalls = 0;
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["candidate.read", "candidate.write"],
              constraints: { reason_characters: 500 },
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: APP_1,
              candidate_id: "cand-1",
              company_id: "comp-1",
              company_name: "Công ty Mẫu",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              revision: 1,
              jd_version: 1,
              rubric_version: 2,
              scope_id: "scope-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: "cand-1",
              display_name: REAL_NAME,
              consent_status: "active",
              archived_at: null,
              revision: 1,
              scope_id: "scope-1",
              privacy_epoch: "epoch-1",
              score: null,
              ...candidatePatch,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          pdfCalls += 1;
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "DATABASE_UNAVAILABLE",
              message: "Tạm thời không đọc được danh sách CV.",
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, busy: null, proposal: null },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 0,
              history: [],
              facts: [],
              reviewable_facts: 0,
            }),
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "tl-v1",
              as_of: { year: 2026, month: 12 },
              work_months: 0,
              omitted: 0,
              notes_omitted: 0,
              spans: [],
              notes: [],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "ig-v1",
              items: [],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    setHarnessBlind(false);
    const view = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview: () => {},
      blocked: false,
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes("Chưa mở được CV") &&
          view.text().includes(REAL_NAME),
      );
      assert.equal(pdfCalls, 1, mode.name);

      candidatePatch = mode.patch;
      cvRetryBtn(view).props.onClick();
      await view.flush();

      await view.waitFor(() =>
        view.text().includes("Chưa mở được màn hình chấm điểm"),
      );
      assert.equal(pdfCalls, 1, mode.name);
      assert.ok(view.text().includes(mode.expected), mode.name);
      assert.equal(view.text().includes(REAL_NAME), false, mode.name);
      assert.equal(
        view.find((n) => n.type === "button" && n.text().trim() === "Thử lại"),
        null,
        mode.name,
      );
    } finally {
      view.unmount();
      setHarnessBlind(false);
      session.clear();
    }
  }

  // (b) Candidate permanently erased (404) or pinned policy revoked (403) -> closes ReviewScreen.
  for (const deniedStatus of [404, 403]) {
    let denied = false;
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["candidate.read", "candidate.write"],
              constraints: { reason_characters: 500 },
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          if (denied && deniedStatus === 404) {
            return {
              response: { ok: false, status: 404 },
              error: { code: "APPLICATION_NOT_FOUND", message: "Đã xóa." },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              id: APP_1,
              candidate_id: "cand-1",
              company_id: "comp-1",
              company_name: "Công ty Mẫu",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              revision: 1,
              jd_version: 1,
              rubric_version: 2,
              scope_id: "scope-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          if (denied) {
            return {
              response: { ok: false, status: deniedStatus },
              error: {
                code:
                  deniedStatus === 404
                    ? "CANDIDATE_NOT_FOUND"
                    : "CANDIDATE_ACCESS_DENIED",
                message: "Không còn quyền xem.",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              id: "cand-1",
              display_name: REAL_NAME,
              consent_status: "active",
              archived_at: null,
              revision: 1,
              scope_id: "scope-1",
              privacy_epoch: "epoch-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "DATABASE_UNAVAILABLE",
              message: "Tạm thời không đọc được danh sách CV.",
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, busy: null, proposal: null },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 0,
              history: [],
              facts: [],
              reviewable_facts: 0,
            }),
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "tl-v1",
              as_of: { year: 2026, month: 12 },
              work_months: 0,
              omitted: 0,
              notes_omitted: 0,
              spans: [],
              notes: [],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "ig-v1",
              items: [],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    setHarnessBlind(false);
    const view = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview: () => {},
      blocked: false,
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes("Chưa mở được CV") &&
          view.text().includes(REAL_NAME),
      );

      denied = true;
      cvRetryBtn(view).props.onClick();
      await view.flush();

      await view.waitFor(() =>
        view.text().includes("Chưa mở được màn hình chấm điểm"),
      );
      assert.ok(
        view
          .text()
          .includes(
            "Không tìm thấy hồ sơ ứng tuyển này hoặc bạn không có quyền xem.",
          ),
        String(deniedStatus),
      );
      assert.equal(
        view.text().includes("Chưa đọc được danh sách CV"),
        false,
        String(deniedStatus),
      );
      assert.equal(
        view.text().includes(REAL_NAME),
        false,
        String(deniedStatus),
      );
      assert.equal(
        view.find((n) => n.type === "button" && n.text().trim() === "Thử lại"),
        null,
        String(deniedStatus),
      );
    } finally {
      view.unmount();
      setHarnessBlind(false);
      session.clear();
    }
  }

  // (c) Candidate edited with new display_name + scope_id + CV -> reloads candidate so blind mode redacts the new name.
  {
    const oldName = "Nguyễn Tên Cũ";
    const newName = "Trần Tên Mới";
    let edited = false;
    const session = makeMockSession({
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["candidate.read", "candidate.write"],
              constraints: { reason_characters: 500 },
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: APP_1,
              candidate_id: "cand-1",
              company_id: "comp-1",
              company_name: "Công ty Mẫu",
              position_id: POS_1,
              position_title: "Kỹ sư Backend",
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              revision: 1,
              jd_version: 1,
              rubric_version: 2,
              scope_id: edited ? "scope-2" : "scope-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: {
              id: "cand-1",
              display_name: edited ? newName : oldName,
              consent_status: "active",
              archived_at: null,
              revision: edited ? 2 : 1,
              scope_id: edited ? "scope-2" : "scope-1",
              privacy_epoch: edited ? "epoch-2" : "epoch-1",
              score: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          if (!edited) {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "DATABASE_UNAVAILABLE",
                message: "Tạm thời không đọc được danh sách CV.",
              },
            };
          }
          assert.equal(options?.params?.query?.revision, 2);
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: "doc-new",
                  file_name: "cv-moi.pdf",
                  version_number: 1,
                  page_count: 1,
                  revision: 1,
                  removed_at: null,
                  invalidated_at: null,
                  security_state: "not_required",
                },
              ],
              next_after: null,
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
        ) {
          return new Promise(() => {});
        }
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              document_id: "doc-new",
              version_number: 1,
              facts: [
                {
                  item: 1,
                  assertion: {
                    section: "work",
                    kind: "job_text",
                    polarity: "asserted",
                    locator: { page: 1 },
                    quote: `${newName} dẫn dắt nhóm Python`,
                    alias: null,
                    quantity: null,
                  },
                  history: [],
                },
              ],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/blind-pages") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "ready",
              document_id: "doc-new",
              version_number: 1,
              marker: "[đã ẩn]",
              pages: [{ page: 1, text: "[đã ẩn] tóm tắt trang 1" }],
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, busy: null, proposal: null },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 0,
              history: [],
              facts: [],
              reviewable_facts: 1,
            }),
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "tl-v1",
              as_of: { year: 2026, month: 12 },
              work_months: 0,
              omitted: 0,
              notes_omitted: 0,
              spans: [],
              notes: [],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "ig-v1",
              items: [],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    setHarnessBlind(false);
    const view = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview: () => {},
      blocked: false,
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes("Chưa mở được CV") &&
          view.text().includes(oldName),
      );

      edited = true;
      cvRetryBtn(view).props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.text().includes("cv-moi.pdf") && view.text().includes(newName),
      );

      setHarnessBlind(true);
      await view.flush();
      const factsTabBtn = view.find(
        (n) =>
          n.props.role === "tab" && n.text().includes("Thông tin trong CV"),
      );
      assert.ok(factsTabBtn);
      factsTabBtn.props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("[đã ẩn] dẫn dắt nhóm Python"),
      );
      assert.equal(view.text().includes(newName), false);
      assert.equal(view.text().includes(oldName), false);
    } finally {
      view.unmount();
      setHarnessBlind(false);
      session.clear();
    }
  }
});

test("settled stage move delivers once across navigation unmount and blocked remount for 200, 409, and 403 outcomes", async () => {
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { ApplicationsWorkspace: HarnessApplicationsWorkspace } = loadTsxModule(
    "apps/desktop/src/applications/workspace.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );

  function createDeferred() {
    let resolve;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  const candidate = {
    id: "cand-settled-nav",
    display_name: REAL_NAME,
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 1,
  };
  const appRev1 = {
    id: APP_1,
    candidate_id: candidate.id,
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 1,
    jd_version: 1,
    rubric_version: 2,
    scope_id: "scope-1",
    score: null,
    archived_at: null,
  };
  const appRev2 = {
    ...appRev1,
    stage: "evaluating",
    stage_label: "Đang đánh giá",
    revision: 2,
  };

  function seedMove(session, key) {
    applicationCommands.begin(session, candidate.id, {
      kind: "move",
      id: appRev1.id,
      base: appRev1,
      body: { expected_revision: 1, target_stage: "evaluating", reason: null },
      key,
      authority: staffAuthorityKey(session),
      ticket: session.ticket(),
      candidateId: candidate.id,
      scopeId: candidate.scope_id,
      privacyEpoch: candidate.privacy_epoch,
      selectionAtStart: appRev1.id,
      active: false,
      completion: null,
    });
  }

  // Part A: ApplicationsWorkspace retries -> unmounts -> POST settles (200/409/403) before StageControl mounts.
  for (const outcome of ["ok", "conflict", "forbidden"]) {
    const postArrived = createDeferred();
    const postRelease = createDeferred();
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [appRev1],
              next_after: null,
              constraints: {
                page_size: 25,
                max_page_size: 100,
                reason_characters: 500,
              },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/applications/{application_id}/stage") {
          postArrived.resolve();
          await postRelease.promise;
          if (outcome === "ok") {
            return {
              response: { ok: true, status: 200 },
              data: { application: appRev2 },
            };
          }
          if (outcome === "conflict") {
            return {
              response: { ok: false, status: 409 },
              error: {
                code: "APPLICATION_REVISION_CONFLICT",
                message: "Người khác vừa chuyển giai đoạn.",
                field: null,
              },
            };
          }
          return {
            response: { ok: false, status: 403 },
            error: {
              code: "APPLICATION_ACCESS_DENIED",
              message: "Không còn quyền chuyển giai đoạn.",
              field: null,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const access = {
      identity: session.identity(),
      permissions: [
        "candidate.read",
        "candidate.write",
        "company.read",
        "position.read",
      ],
    };
    seedMove(session, `key-nav-${outcome}`);
    const ws = mount(HarnessApplicationsWorkspace, {
      session,
      candidate,
      access,
      blocked: false,
      onOpenCandidate() {},
      onOpenPositions() {},
    });
    let stageView = null;
    try {
      await ws.waitFor(
        () =>
          ws.find(
            (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
          ) !== null,
      );
      const retryBtn = ws.find(
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
      );
      assert.ok(retryBtn);
      retryBtn.props.onClick();
      await postArrived.promise;
      await ws.flush();

      // User navigates away before POST settles.
      ws.unmount();
      postRelease.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(applicationCommands.current(session), null, outcome);

      // ReviewScreen mounts StageControl later with stale rev 1.
      const moved = [];
      let accessLost = 0;
      function StageHost() {
        const [cur, setCur] = HarnessReact.useState(appRev1);
        return HarnessReact.createElement(HarnessStageControl, {
          session,
          application: cur,
          candidate,
          access,
          blocked: false,
          onMoved(next) {
            moved.push(next);
            setCur(next);
          },
          onAccessLost() {
            accessLost += 1;
          },
        });
      }
      stageView = mount(StageHost, {});
      if (outcome === "ok") {
        await stageView.waitFor(
          () =>
            moved.length === 1 &&
            stageView
              .text()
              .includes("Đã chuyển sang giai đoạn Đang đánh giá."),
        );
        assert.equal(moved[0].revision, 2);
        // Consumed once: remounting does not replay onMoved.
        stageView.unmount();
        stageView = mount(StageHost, {});
        await stageView.flush();
        assert.equal(moved.length, 1);
      } else if (outcome === "conflict") {
        await stageView.waitFor(() =>
          stageView.text().includes("Người khác vừa chuyển giai đoạn."),
        );
        assert.equal(moved.length, 0);
        assert.equal(accessLost, 0);
      } else {
        await stageView.waitFor(() => accessLost === 1);
        assert.equal(moved.length, 0);
      }
    } finally {
      applicationCommands.purge(session);
      ws.unmount();
      stageView?.unmount();
      session.clear();
    }
  }

  // Part B: StageControl mounts while blocked during in-flight POST, then delivers once unblocked;
  //         ApplicationsWorkspace unmounted during blocked delivers once remounted.
  for (const targetView of ["stage-blocked", "workspace-remount"]) {
    const postArrived = createDeferred();
    const postRelease = createDeferred();
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [appRev2],
              next_after: null,
              constraints: {
                page_size: 25,
                max_page_size: 100,
                reason_characters: 500,
              },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/applications/{application_id}/stage") {
          postArrived.resolve();
          await postRelease.promise;
          return {
            response: { ok: true, status: 200 },
            data: { application: appRev2 },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const access = {
      identity: session.identity(),
      permissions: [
        "candidate.read",
        "candidate.write",
        "company.read",
        "position.read",
      ],
    };
    seedMove(session, `key-blocked-${targetView}`);
    const starter = mount(HarnessApplicationsWorkspace, {
      session,
      candidate,
      access,
      blocked: false,
      onOpenCandidate() {},
      onOpenPositions() {},
    });
    let followView = null;
    try {
      await starter.waitFor(
        () =>
          starter.find(
            (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
          ) !== null,
      );
      const retryBtn = starter.find(
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
      );
      assert.ok(retryBtn);
      retryBtn.props.onClick();
      await postArrived.promise;
      await starter.flush();
      starter.unmount();

      if (targetView === "stage-blocked") {
        const moved = [];
        followView = mount(HarnessStageControl, {
          session,
          application: appRev1,
          candidate,
          access,
          blocked: true,
          onMoved(next) {
            moved.push(next);
          },
          onAccessLost() {},
        });
        await followView.flush();
        postRelease.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await followView.flush();
        assert.equal(moved.length, 0);

        followView.rerender({
          session,
          application: appRev1,
          candidate,
          access,
          blocked: false,
          onMoved(next) {
            moved.push(next);
          },
          onAccessLost() {},
        });
        await followView.waitFor(() => moved.length === 1);
        assert.equal(moved[0].revision, 2);
      } else {
        postRelease.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        followView = mount(HarnessApplicationsWorkspace, {
          session,
          candidate,
          access,
          blocked: false,
          onOpenCandidate() {},
          onOpenPositions() {},
        });
        await followView.waitFor(() =>
          followView.text().includes("Đã chuyển sang giai đoạn Đang đánh giá."),
        );
      }
    } finally {
      applicationCommands.purge(session);
      starter.unmount();
      followView?.unmount();
      session.clear();
    }
  }
});

test("optimistic assessment save keeps newer AI polling and proposal intact when follow-up GET fails", async () => {
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );

  function createDeferred() {
    let resolve;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  const job1 = {
    id: "job-1",
    application_id: APP_1,
    state: "completed",
    error_code: null,
    created_at: "2026-12-10T09:00:00+07:00",
    finished_at: "2026-12-10T09:05:00+07:00",
  };
  const proposal1 = {
    id: "prop-1",
    job_id: "job-1",
    rubric_definition_id: RUBRIC_1,
    created_at: "2026-12-10T09:05:00+07:00",
    rejected_quotes: 0,
    source: { document_id: "doc-1", version_number: 1, state: "current" },
    summary_vi: "Tóm tắt cũ từ lượt 1",
    verify_items_vi: [],
    interview_questions_vi: [],
    criteria: [],
  };
  const job2Running = {
    id: "job-2",
    application_id: APP_1,
    state: "running",
    error_code: null,
    created_at: "2026-12-10T10:00:00+07:00",
    finished_at: null,
  };
  const job2Done = {
    ...job2Running,
    state: "completed",
    finished_at: "2026-12-10T10:03:00+07:00",
  };
  const proposal2 = {
    id: "prop-2",
    job_id: "job-2",
    rubric_definition_id: RUBRIC_1,
    created_at: "2026-12-10T10:03:00+07:00",
    rejected_quotes: 0,
    source: { document_id: "doc-1", version_number: 1, state: "current" },
    summary_vi: "Tóm tắt mới từ lượt 2",
    verify_items_vi: [],
    interview_questions_vi: [],
    criteria: [],
  };

  let assessmentGetCount = 0;
  let latestCalls = 0;
  let poll2Signal = null;
  const poll2Arrived = createDeferred();
  const poll2Release = createDeferred();
  const posts = [];

  const session = makeMockSession({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        assessmentGetCount += 1;
        if (assessmentGetCount === 1) {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 0,
              history: [],
              facts: [],
              reviewable_facts: 0,
              ai: "idle",
              job: job1,
              proposal: proposal1,
            }),
          };
        }
        return {
          response: { ok: false, status: 503 },
          error: {
            code: "DATABASE_UNAVAILABLE",
            message: "Máy chủ tạm bận.",
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        latestCalls += 1;
        if (latestCalls === 1) {
          return {
            response: { ok: true, status: 200 },
            data: { job: job1, proposal: proposal1, busy: null },
          };
        }
        poll2Signal = options?.signal ?? null;
        poll2Arrived.resolve();
        await poll2Release.promise;
        return {
          response: { ok: true, status: 200 },
          data: { job: job2Done, proposal: proposal2, busy: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (
        apiPath === "/staff/v1/applications/{application_id}/ai-assessments"
      ) {
        return { response: { ok: true, status: 202 }, data: job2Running };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const rev = posts.length + 1;
        posts.push(options?.body);
        return {
          response: { ok: true, status: 201 },
          data: {
            assessment: {
              ...sampleContext().history[0],
              id: `rev-${String(rev)}`,
              revision: rev,
              previous_id: rev > 1 ? `rev-${String(rev - 1)}` : null,
              reason: options?.body?.reason ?? null,
              ratings: (options?.body?.ratings ?? []).map((r) => ({
                criterion_key: r.criterion_key,
                level: r.level,
                source: "staff",
                evidence_confirmed: r.evidence_confirmed,
                override_reason: r.override_reason ?? null,
                evidence: [],
              })),
            },
            replayed: false,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessAssessmentPanel, {
    session,
    applicationId: APP_1,
    canWrite: true,
    headingLevel: 2,
    refreshKey: 0,
    facts: null,
    factsState: null,
    factsVersionNumber: null,
    viewingNewestCv: true,
    otherCvVersions: [],
    onOpenCv: null,
    integrity: null,
    integrityCount: 0,
    openIntegrity: 0,
    afterSave: null,
  });
  const origSetTimeout = globalThis.window.setTimeout;
  const origSetInterval = globalThis.window.setInterval;
  const origClearInterval = globalThis.window.clearInterval;
  globalThis.window.setTimeout = (fn, ms, ...args) =>
    origSetTimeout(fn, ms === 3500 ? 10 : ms, ...args);
  globalThis.window.setInterval = globalThis.setInterval.bind(globalThis);
  globalThis.window.clearInterval = globalThis.clearInterval.bind(globalThis);
  const firstCriterionLevel = (level) => {
    const ol = view.find(
      (n) => n.type === "ol" && n.props["aria-label"] === "Tiêu chí chấm",
    );
    const firstLi = ol
      ? findInside(
          ol,
          (n) => n.type === "li" && n.props["aria-labelledby"] !== undefined,
        )
      : null;
    return firstLi
      ? findInside(
          firstLi,
          (n) =>
            n.props.role === "radio" &&
            n.props["aria-label"] === `Mức ${String(level)}`,
        )
      : null;
  };
  try {
    await view.waitFor(
      () =>
        latestCalls === 1 &&
        view.find((n) => n.props.role === "tab" && n.text().trim() === "AI") !==
          null,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    await view.flush();

    // Start AI rerun (job2 running) and wait for polling to begin.
    view
      .find((n) => n.props.role === "tab" && n.text().trim() === "AI")
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Cho AI đọc lại"))
      .props.onClick();
    await poll2Arrived.promise;
    await view.flush();
    assert.ok(
      view.find(
        (n) => n.props.role === "tab" && n.text().trim() === "AI (đang chạy)",
      ),
    );

    // Save assessment while job2 is running and follow-up GET /assessments fails 503.
    view
      .find((n) => n.props.role === "tab" && n.text().includes("Chấm điểm"))
      .props.onClick();
    await view.flush();
    view.find((n) => n.props.role === "checkbox").props.onClick();
    await view.flush();
    firstCriterionLevel(3).props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Lưu đánh giá"))
      .props.onClick();
    await view.waitFor(
      () => posts.length === 1 && view.text().includes("Đã lưu đánh giá."),
    );

    // job2 must stay running and polling must not be aborted by optimistic setContext.
    assert.equal(poll2Signal?.aborted, false);
    assert.ok(
      view.find(
        (n) => n.props.role === "tab" && n.text().trim() === "AI (đang chạy)",
      ),
    );

    // Polling finishes with job2Done + proposal2 -> announces completion and shows proposal2.
    poll2Release.resolve();
    await view.waitFor(
      () =>
        view.text().includes("Tóm tắt mới từ lượt 2") &&
        view.text().includes("AI đã đề xuất xong lúc"),
    );

    // A second optimistic save with failed GET must keep proposal2 (never revert to proposal1).
    firstCriterionLevel(4).props.onClick();
    await view.flush();
    const reasonInput = view.find((n) => n.type === "input");
    assert.ok(reasonInput);
    reasonInput.props.onChange({ target: { value: "Cập nhật sau đọc kỹ" } });
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Lưu điểm đã sửa"))
      .props.onClick();
    await view.waitFor(
      () => posts.length === 2 && view.text().includes("Đã lưu đánh giá."),
    );
    assert.ok(view.text().includes("Tóm tắt mới từ lượt 2"));
    assert.equal(view.text().includes("Tóm tắt cũ từ lượt 1"), false);
  } finally {
    poll2Release.resolve();
    view.unmount();
    if (globalThis.window) {
      globalThis.window.setTimeout = origSetTimeout;
      globalThis.window.setInterval = origSetInterval;
      globalThis.window.clearInterval = origClearInterval;
    }
    session.clear();
  }
});

test("outcomeUnknown command for an erased (404), denied (403), or archived candidate clears on another candidate and ReviewScreen 404", async () => {
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { ApplicationsWorkspace: HarnessApplicationsWorkspace } = loadTsxModule(
    "apps/desktop/src/applications/workspace.tsx",
  );
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );

  const candA = {
    id: "cand-erased-a",
    display_name: "Ứng viên A",
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-a",
    privacy_epoch: "epoch-a",
    revision: 1,
  };
  const candB = {
    id: "cand-alive-b",
    display_name: "Ứng viên B",
    consent_status: "active",
    archived_at: null,
    scope_id: "scope-b",
    privacy_epoch: "epoch-b",
    revision: 1,
  };
  const appA = {
    id: APP_1,
    candidate_id: candA.id,
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 1,
    jd_version: 1,
    rubric_version: 2,
    scope_id: "scope-a",
    score: null,
    archived_at: null,
  };
  const appB = {
    ...appA,
    id: APP_2,
    candidate_id: candB.id,
    scope_id: "scope-b",
  };

  function seedUnknownA(session, key) {
    const op = {
      kind: "move",
      id: appA.id,
      base: appA,
      body: { expected_revision: 1, target_stage: "evaluating", reason: null },
      key,
      authority: staffAuthorityKey(session),
      ticket: session.ticket(),
      candidateId: candA.id,
      scopeId: candA.scope_id,
      privacyEpoch: candA.privacy_epoch,
      selectionAtStart: appA.id,
      active: false,
      completion: null,
    };
    assert.equal(applicationCommands.begin(session, candA.id, op), true);
    return op;
  }

  // Part A & B: erased (404 CANDIDATE_NOT_FOUND), denied (403), and archived (200) unlock Candidate B.
  for (const mode of ["erased", "denied", "archived"]) {
    const session = makeMockSession({
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [appB],
              next_after: null,
              constraints: {
                page_size: 25,
                max_page_size: 100,
                reason_characters: 500,
              },
            },
          };
        }
        if (
          apiPath === "/staff/v1/candidates/{candidate_id}" &&
          options?.params?.path?.candidate_id === candA.id
        ) {
          if (mode === "erased") {
            return {
              response: { ok: false, status: 404 },
              error: {
                code: "CANDIDATE_NOT_FOUND",
                message: "Không tìm thấy ứng viên.",
              },
            };
          }
          if (mode === "denied") {
            return {
              response: { ok: false, status: 403 },
              error: {
                code: "CANDIDATE_ACCESS_DENIED",
                message: "Quyền đã hết hiệu lực.",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              ...candA,
              archived_at: "2026-12-20T12:00:00Z",
              score: null,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const access = {
      identity: session.identity(),
      permissions: [
        "candidate.read",
        "candidate.write",
        "company.read",
        "position.read",
      ],
    };

    seedUnknownA(session, `key-ws-${mode}`);
    const wsB = mount(HarnessApplicationsWorkspace, {
      session,
      candidate: candB,
      access,
      blocked: false,
      onOpenCandidate() {},
      onOpenPositions() {},
    });
    let stageB = null;
    try {
      await wsB.waitFor(() => {
        const createBtn = wsB.find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Đưa vào vị trí tuyển dụng"),
        );
        return (
          applicationCommands.current(session) === null &&
          createBtn !== null &&
          createBtn.props.disabled === false
        );
      });
      assert.equal(
        wsB.text().includes("Mở ứng viên của thao tác"),
        false,
        mode,
      );
      wsB.unmount();

      seedUnknownA(session, `key-stage-${mode}`);
      stageB = mount(HarnessStageControl, {
        session,
        application: appB,
        candidate: candB,
        access,
        blocked: false,
        onMoved() {},
        onAccessLost() {},
      });
      await stageB.waitFor(() => {
        const moveBtn = stageB.find(
          (n) => n.type === "button" && n.text().includes("Chuyển giai đoạn"),
        );
        return (
          applicationCommands.current(session) === null &&
          moveBtn !== null &&
          moveBtn.props.disabled === false
        );
      });
      assert.equal(stageB.text().includes("ở ứng viên khác"), false, mode);
    } finally {
      applicationCommands.purge(session);
      wsB.unmount();
      stageB?.unmount();
      session.clear();
    }
  }

  // Part C: active Candidate A (200) or transient 503 keeps opA intact so valid retries are never dropped.
  for (const mode of ["alive", "outage"]) {
    let probeCalls = 0;
    const session = makeMockSession({
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [appB],
              next_after: null,
              constraints: {
                page_size: 25,
                max_page_size: 100,
                reason_characters: 500,
              },
            },
          };
        }
        if (
          apiPath === "/staff/v1/candidates/{candidate_id}" &&
          options?.params?.path?.candidate_id === candA.id
        ) {
          probeCalls += 1;
          if (mode === "outage") {
            return {
              response: { ok: false, status: 503 },
              error: { code: "DATABASE_UNAVAILABLE", message: "Tạm bận." },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { ...candA, score: null },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const access = {
      identity: session.identity(),
      permissions: [
        "candidate.read",
        "candidate.write",
        "company.read",
        "position.read",
      ],
    };
    const opA = seedUnknownA(session, `key-keep-${mode}`);
    const wsB = mount(HarnessApplicationsWorkspace, {
      session,
      candidate: candB,
      access,
      blocked: false,
      onOpenCandidate() {},
      onOpenPositions() {},
    });
    try {
      await wsB.waitFor(
        () => probeCalls === 1 && wsB.text().includes("Kỹ sư Backend"),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      await wsB.flush();
      assert.equal(applicationCommands.current(session), opA, mode);
      assert.ok(wsB.text().includes("Mở ứng viên của thao tác"), mode);
      assert.equal(
        wsB.find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Đưa vào vị trí tuyển dụng"),
        )?.props.disabled,
        true,
        mode,
      );
    } finally {
      applicationCommands.purge(session);
      wsB.unmount();
      session.clear();
    }
  }

  // Part D: opening ReviewScreen for an erased application (404) also clears its stuck command.
  {
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["candidate.read", "candidate.write"],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return {
            response: { ok: false, status: 404 },
            error: { code: "APPLICATION_NOT_FOUND", message: "Không thấy." },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    seedUnknownA(session, "key-review-404");
    const reviewView = mount(HarnessReviewScreen, {
      session,
      applicationId: appA.id,
      openReview() {},
      blocked: false,
    });
    try {
      await reviewView.waitFor(() =>
        reviewView.text().includes("Chưa mở được màn hình chấm điểm"),
      );
      assert.equal(applicationCommands.current(session), null);
    } finally {
      applicationCommands.purge(session);
      reviewView.unmount();
      session.clear();
    }
  }
});

test("StageControl and ReviewScreen suppress stale settled stage-move success when the application already advanced to a newer revision", async () => {
  const { StageControl: HarnessStageControl } = loadTsxModule(
    "apps/desktop/src/applications/review/stage-control.tsx",
  );
  const { ReviewScreen: HarnessReviewScreen } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { ApplicationsWorkspace: HarnessApplicationsWorkspace } = loadTsxModule(
    "apps/desktop/src/applications/workspace.tsx",
  );
  const { applicationCommands } = loadTsxModule(
    "apps/desktop/src/applications/commands.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );

  function createDeferred() {
    let resolve;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  const candidate = {
    id: "cand-stale-stage",
    display_name: REAL_NAME,
    consent_status: "active",
    consent_expires_at: "2099-01-01T00:00:00+07:00",
    archived_at: null,
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 1,
    score: null,
  };
  const appRev1 = {
    id: APP_1,
    candidate_id: candidate.id,
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: POS_1,
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 1,
    jd_version: 1,
    rubric_version: 2,
    scope_id: "scope-1",
    score: null,
    archived_at: null,
  };
  const appRev2 = {
    ...appRev1,
    stage: "evaluating",
    stage_label: "Đang đánh giá",
    revision: 2,
  };
  const appRev3Interview = {
    ...appRev1,
    stage: "interview",
    stage_label: "Phỏng vấn",
    revision: 3,
  };
  const appRev3Closed = {
    ...appRev1,
    stage: "not_continuing",
    stage_label: "Không tiếp tục",
    revision: 3,
  };

  async function settleBackgroundMove(serverApp, key) {
    const postArrived = createDeferred();
    const postRelease = createDeferred();
    const session = makeMockSession({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: [
                "candidate.read",
                "candidate.write",
                "company.read",
                "position.read",
              ],
              constraints: { reason_characters: 500 },
            },
          };
        }
        if (apiPath === "/staff/v1/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [appRev1],
              next_after: null,
              constraints: {
                page_size: 25,
                max_page_size: 100,
                reason_characters: 500,
              },
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}") {
          return { response: { ok: true, status: 200 }, data: serverApp };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return { response: { ok: true, status: 200 }, data: candidate };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        if (
          apiPath ===
          "/staff/v1/applications/{application_id}/ai-assessments/latest"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { job: null, busy: null, proposal: null },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
          return {
            response: { ok: true, status: 200 },
            data: sampleContext({
              application_id: APP_1,
              current_revision: 0,
              history: [],
              facts: [],
              reviewable_facts: 0,
            }),
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "tl-v1",
              as_of: { year: 2026, month: 12 },
              work_months: 0,
              omitted: 0,
              notes_omitted: 0,
              spans: [],
              notes: [],
            },
          };
        }
        if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
          return {
            response: { ok: true, status: 200 },
            data: {
              application_id: APP_1,
              state: "unavailable",
              document_id: null,
              version_number: null,
              version: "ig-v1",
              items: [],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/applications/{application_id}/stage") {
          postArrived.resolve();
          await postRelease.promise;
          return {
            response: { ok: true, status: 200 },
            data: { application: appRev2 },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const access = {
      identity: session.identity(),
      permissions: [
        "candidate.read",
        "candidate.write",
        "company.read",
        "position.read",
      ],
    };
    applicationCommands.begin(session, candidate.id, {
      kind: "move",
      id: appRev1.id,
      base: appRev1,
      body: { expected_revision: 1, target_stage: "evaluating", reason: null },
      key,
      authority: staffAuthorityKey(session),
      ticket: session.ticket(),
      candidateId: candidate.id,
      scopeId: candidate.scope_id,
      privacyEpoch: candidate.privacy_epoch,
      selectionAtStart: appRev1.id,
      active: false,
      completion: null,
    });
    const ws = mount(HarnessApplicationsWorkspace, {
      session,
      candidate,
      access,
      blocked: false,
      onOpenCandidate() {},
      onOpenPositions() {},
    });
    try {
      await ws.waitFor(
        () =>
          ws.find(
            (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
          ) !== null,
      );
      ws.find(
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
      ).props.onClick();
      await postArrived.promise;
      await ws.flush();
      ws.unmount();
      postRelease.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(applicationCommands.current(session), null);
      return { session, access };
    } catch (error) {
      postRelease.resolve();
      applicationCommands.purge(session);
      ws.unmount();
      session.clear();
      throw error;
    }
  }

  // Part A: ReviewScreen loads newer revision 3 ("Phỏng vấn" / "Không tiếp tục") -> no contradictory rev 2 success text.
  for (const currentApp of [appRev3Interview, appRev3Closed]) {
    const { session } = await settleBackgroundMove(
      currentApp,
      `key-stale-review-${currentApp.stage}`,
    );
    const reviewView = mount(HarnessReviewScreen, {
      session,
      applicationId: APP_1,
      openReview() {},
      blocked: false,
    });
    try {
      await reviewView.waitFor(() =>
        reviewView.text().includes(currentApp.stage_label),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      await reviewView.flush();
      assert.ok(reviewView.text().includes(currentApp.stage_label));
      assert.equal(
        reviewView.text().includes("Đã chuyển sang giai đoạn Đang đánh giá."),
        false,
        currentApp.stage,
      );
    } finally {
      applicationCommands.purge(session);
      reviewView.unmount();
      session.clear();
    }
  }

  // Part B: Direct StageControl skips onMoved and stale success when revision < current, but shows success when equal.
  {
    const { session, access } = await settleBackgroundMove(
      appRev3Interview,
      "key-stale-direct",
    );
    const moved = [];
    const stageView = mount(HarnessStageControl, {
      session,
      application: appRev3Interview,
      candidate,
      access,
      blocked: false,
      onMoved(next) {
        moved.push(next);
      },
      onAccessLost() {},
    });
    try {
      await stageView.flush();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await stageView.flush();
      assert.equal(moved.length, 0);
      assert.ok(stageView.text().includes("Phỏng vấn · Chuyển giai đoạn"));
      assert.equal(
        stageView.text().includes("Đã chuyển sang giai đoạn Đang đánh giá."),
        false,
      );
    } finally {
      applicationCommands.purge(session);
      stageView.unmount();
      session.clear();
    }
  }

  {
    const { session, access } = await settleBackgroundMove(
      appRev2,
      "key-equal-rev",
    );
    const moved = [];
    const stageView = mount(HarnessStageControl, {
      session,
      application: appRev2,
      candidate,
      access,
      blocked: false,
      onMoved(next) {
        moved.push(next);
      },
      onAccessLost() {},
    });
    try {
      await stageView.waitFor(() =>
        stageView.text().includes("Đã chuyển sang giai đoạn Đang đánh giá."),
      );
      assert.equal(moved.length, 1);
      assert.equal(moved[0].revision, 2);
    } finally {
      applicationCommands.purge(session);
      stageView.unmount();
      session.clear();
    }
  }
});

test("ReportTable labels open link Xem đề xuất only when AI completed and assessment is absent", async () => {
  const { ReportTable: HarnessReportTable } = loadTsxModule(
    "apps/desktop/src/reports/table.tsx",
  );
  const { blindAlias: harnessAlias, setBlindScoring: setHarnessBlind } =
    loadTsxModule("apps/desktop/src/applications/blind.ts");
  const { reviewHash: harnessReviewHash } = loadTsxModule(
    "apps/desktop/src/applications/review-route.ts",
  );

  const rows = [
    sampleRow({
      application_id: "rep-scored-ai",
      candidate_name: "Trần Đã Chấm",
      ai_job_state: "completed",
    }),
    sampleRow({
      application_id: "rep-unknown-ai",
      candidate_name: "Lê Chưa Rõ",
      score_group: "insufficient",
      assessment: {
        ...sampleRow().assessment,
        total: null,
        exact_total: null,
        recommendation: "pending",
        mandatory: "unknown",
      },
      ai_job_state: "completed",
    }),
    sampleRow({
      application_id: "rep-ready-ai",
      candidate_name: "Nguyễn Đề Xuất",
      score_group: "insufficient",
      assessment: null,
      ai_job_state: "completed",
    }),
    sampleRow({
      application_id: "rep-failed-ai",
      candidate_name: "Phạm AI Lỗi",
      score_group: "insufficient",
      assessment: null,
      ai_job_state: "failed",
    }),
    sampleRow({
      application_id: "rep-running-ai",
      candidate_name: "Hoàng AI Chạy",
      score_group: "insufficient",
      assessment: null,
      ai_job_state: "running",
    }),
    sampleRow({
      application_id: "rep-queued-ai",
      candidate_name: "Đỗ AI Chờ",
      score_group: "insufficient",
      assessment: null,
      ai_job_state: "queued",
    }),
    sampleRow({
      application_id: "rep-no-ai",
      candidate_name: "Vũ Chưa AI",
      score_group: "insufficient",
      assessment: null,
      ai_job_state: null,
    }),
  ];

  setHarnessBlind(false);
  const view = mount(HarnessReportTable, {
    rows,
    showPosition: true,
    label: "Hồ sơ ứng tuyển trong báo cáo",
  });
  const linkFor = (id) =>
    view.find((n) => n.type === "a" && n.props["data-report-open"] === id);
  try {
    const cases = [
      ["rep-ready-ai", "Xem đề xuất", "Nguyễn Đề Xuất"],
      ["rep-scored-ai", "Chấm điểm", "Trần Đã Chấm"],
      ["rep-unknown-ai", "Chấm điểm", "Lê Chưa Rõ"],
      ["rep-failed-ai", "Chấm điểm", "Phạm AI Lỗi"],
      ["rep-running-ai", "Chấm điểm", "Hoàng AI Chạy"],
      ["rep-queued-ai", "Chấm điểm", "Đỗ AI Chờ"],
      ["rep-no-ai", "Chấm điểm", "Vũ Chưa AI"],
    ];
    for (const [id, label, name] of cases) {
      const link = linkFor(id);
      assert.ok(link, id);
      assert.equal(link.text().trim(), label, id);
      assert.equal(
        link.props["aria-label"],
        `${label}: mở hồ sơ của ${name}`,
        id,
      );
      assert.equal(link.props.href, `#${harnessReviewHash(id)}`, id);
    }

    setHarnessBlind(true);
    await view.flush();
    assert.equal(linkFor("rep-ready-ai")?.text().trim(), "Xem đề xuất");
    assert.equal(
      linkFor("rep-ready-ai")?.props["aria-label"],
      `Xem đề xuất: mở hồ sơ của ${harnessAlias("rep-ready-ai")}`,
    );
    assert.equal(
      linkFor("rep-scored-ai")?.props["aria-label"],
      `Chấm điểm: mở hồ sơ của ${harnessAlias("rep-scored-ai")}`,
    );
    assert.equal(view.text().includes("Nguyễn Đề Xuất"), false);
  } finally {
    view.unmount();
    setHarnessBlind(false);
  }
});

test("ReportTable sizes headers and group rows without wrapping", () => {
  const rows = [
    sampleRow({
      application_id: "rep-hdr-scored",
      candidate_name: "Trần Đã Chấm",
    }),
    sampleRow({
      application_id: "rep-hdr-unknown",
      candidate_name: "Lê Chưa Rõ",
      score_group: "insufficient",
      assessment: {
        ...sampleRow().assessment,
        total: null,
        exact_total: null,
        recommendation: "pending",
        mandatory: "unknown",
      },
    }),
    sampleRow({
      application_id: "rep-hdr-unassessed",
      candidate_name: "Nguyễn Chưa Chấm",
      score_group: "insufficient",
      assessment: null,
    }),
  ];
  const html = renderWithUi(
    React.createElement(ReportTable, {
      rows,
      showPosition: true,
      label: "Báo cáo thử tiêu đề",
      select: {
        chosen: () => false,
        block: () => null,
        toggle: () => {},
      },
    }),
  );

  const thead = /<thead\b[^>]*>([\s\S]*?)<\/thead>/u.exec(html)?.[1];
  assert.ok(thead, "ReportTable must render <thead>");
  const colMatches = [...thead.matchAll(/<th\b([^>]*)>([\s\S]*?)<\/th>/gu)];
  const colHeads = colMatches.map((m) => ({
    classes: (/\bclass="([^"]*)"/u.exec(m[1])?.[1] ?? "").split(/\s+/u),
    text: m[2].replace(/<[^>]+>/gu, "").trim(),
  }));
  assert.equal(colHeads.length, 8);
  for (const head of colHeads) {
    assert.ok(head.classes.includes("text-sm"), head.text);
    assert.ok(head.classes.includes("whitespace-nowrap"), head.text);
    assert.equal(head.classes.includes("whitespace-normal"), false, head.text);
    assert.equal(head.classes.includes("text-xs"), false, head.text);
  }
  assert.equal(colHeads[0].text, "So sánh");
  assert.ok(colHeads[0].classes.includes("w-px"));

  const firstBody = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/u.exec(html)?.[1];
  assert.ok(firstBody);
  const firstTd = /<td\b([^>]*)>/u.exec(firstBody)?.[1] ?? "";
  const firstTdClass = /\bclass="([^"]*)"/u.exec(firstTd)?.[1] ?? "";
  assert.ok(firstTdClass.split(/\s+/u).includes("w-px"));

  const groupMatches = [
    ...html.matchAll(/<th\b([^>]*scope="colgroup"[^>]*)>/gu),
  ];
  assert.equal(groupMatches.length, 2);
  for (const match of groupMatches) {
    const cls = /\bclass="([^"]*)"/u.exec(match[1])?.[1] ?? "";
    const classes = cls.split(/\s+/u);
    assert.ok(classes.includes("text-sm"));
    assert.ok(classes.includes("font-semibold"));
    assert.ok(classes.includes("whitespace-normal"));
    assert.equal(classes.includes("text-xs"), false);
    assert.equal(classes.includes("font-bold"), false);
  }

  const compareHtml = renderWithUi(
    React.createElement(CompareTable, {
      columns: [
        {
          context: sampleContext({ application_id: APP_1 }),
          name: "Ứng viên 1",
          realName: "Ứng viên 1",
        },
        {
          context: sampleContext({ application_id: APP_2 }),
          name: "Ứng viên 2",
          realName: "Ứng viên 2",
        },
      ],
      pdf: { opening: false, open() {}, refuse() {} },
    }),
  );
  const cHead = /<thead\b[^>]*>([\s\S]*?)<\/thead>/u.exec(compareHtml)?.[1];
  assert.ok(cHead);
  const cFirstTh = /<th\b([^>]*)>/u.exec(cHead)?.[1] ?? "";
  const cFirstCls = /\bclass="([^"]*)"/u.exec(cFirstTh)?.[1] ?? "";
  assert.ok(cFirstCls.split(/\s+/u).includes("whitespace-nowrap"));
  assert.equal(cFirstCls.split(/\s+/u).includes("whitespace-normal"), false);
});

test("CriterionRow places dashed Trên GitHub box after level controls and before Giải thích của AI", () => {
  const ctx = sampleContext();
  const review = {
    draft: {
      python: { level: 4, evidence: true, facts: [] },
      sql: { level: null, evidence: false, facts: [] },
    },
    hints: {},
    overrideReasons: {},
    appliedProposal: null,
    appliedCriteria: new Set(),
    saving: false,
    setLevel() {},
    setFacts() {},
    setOverrideReason() {},
    applyItems() {},
  };
  const ai = {
    proposal: {
      id: "prop-gh-1",
      job_id: "job-gh-1",
      rubric_definition_id: RUBRIC_1,
      created_at: "2026-12-10T10:00:00+07:00",
      rejected_quotes: 0,
      source: { document_id: "doc-1", version_number: 1, state: "current" },
      summary_vi: "",
      verify_items_vi: [],
      interview_questions_vi: [],
      criteria: [
        {
          criterion_key: "python",
          level: 4,
          status: "MATCH",
          reason: "ok",
          explanation_vi: "Có kinh nghiệm thực tế.",
          missing_vi: "",
          jd_keywords: [],
          quotes: [],
          suggested_review_ids: [],
          probabilities: null,
        },
      ],
    },
    quotes: { open() {}, notice: null },
  };
  const matchedHtml = renderWithUi(
    React.createElement(
      "ol",
      null,
      React.createElement(CriterionRow, {
        context: ctx,
        criterion: ctx.criteria[0],
        review,
        ai,
        editable: true,
        reviewFirst: false,
        mustAttest: false,
        githubMatches: [
          {
            account: "ung-vien-mau",
            criterionKey: "python",
            source: "dich-vu-python",
            subtitle: "Dự án của ứng viên · Python · Cập nhật 11/2026",
            quote: "FastAPI backend",
            url: "https://github.com/ung-vien-mau/dich-vu-python",
          },
        ],
      }),
    ),
  );
  const levelPos = matchedHtml.indexOf("Chưa rõ");
  const githubPos = matchedHtml.indexOf("Trên GitHub");
  const explainPos = matchedHtml.indexOf("Giải thích của AI");
  assert.ok(levelPos >= 0 && githubPos > levelPos && explainPos > githubPos);
  assert.ok(matchedHtml.includes("border-dashed"));
  assert.ok(matchedHtml.includes("AI tìm giúp, chưa kiểm chứng"));
  assert.ok(matchedHtml.includes('aria-label="Mở dich-vu-python"'));
  assert.ok(matchedHtml.includes("“FastAPI backend”"));

  const emptyHtml = renderWithUi(
    React.createElement(
      "ol",
      null,
      React.createElement(CriterionRow, {
        context: ctx,
        criterion: ctx.criteria[1],
        review,
        ai,
        editable: true,
        reviewFirst: false,
        mustAttest: false,
        githubMatches: [],
      }),
    ),
  );
  assert.ok(
    emptyHtml.includes(
      "Trên GitHub: không thấy dự án liên quan đến tiêu chí này.",
    ),
  );
});
