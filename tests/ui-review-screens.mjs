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
      blocked: false,
    }),
  );
  assert.ok(reviewHtml.includes("data-cv-screen="));
  assert.match(
    reviewHtml,
    /<h1\b[^>]*tabindex="-1"[^>]*>Đánh giá hồ sơ<\/h1>/u,
  );
  assert.ok(reviewHtml.includes("Đang mở hồ sơ ứng tuyển…"));

  const startHtml = renderWithUi(
    React.createElement(ReviewStart, {
      session,
      openCandidates() {},
    }),
  );
  assert.ok(startHtml.includes("data-cv-screen="));
  assert.ok(startHtml.includes("Chọn hồ sơ ứng tuyển để đánh giá"));
  assert.ok(startHtml.includes("Đang tải hồ sơ ứng tuyển…"));

  const compareStartHtml = renderWithUi(
    React.createElement(ComparePage, {
      session,
      positionId: null,
      applicationIds: [],
    }),
  );
  assert.ok(compareStartHtml.includes("data-cv-screen="));
  assert.ok(compareStartHtml.includes("Chọn hồ sơ để so sánh"));

  const compareMissingPosHtml = renderWithUi(
    React.createElement(ComparePage, {
      session,
      positionId: null,
      applicationIds: [APP_1, APP_2],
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
  assert.ok(reportsHtml.includes("Sức khỏe bộ tiêu chí"));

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
  assert.ok(workspaceReadyHtml.includes("Tạo hồ sơ ứng tuyển"));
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
    saving: false,
    appliedProposal: null,
    overrideError: null,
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
  assert.ok(unknownBarHtml.includes("Chưa đủ dữ kiện để tính tổng"));
  assert.ok(unknownBarHtml.includes("Còn tiêu chí Chưa rõ nên chưa tính tổng"));
  assert.equal(
    /<dd\b[^>]*font-mono[^>]*>Chưa đủ dữ kiện để tính tổng<\/dd>/u.test(
      unknownBarHtml,
    ),
    false,
    "Vietnamese placeholder must not use font-mono",
  );

  const historyHtml = renderWithUi(
    React.createElement(HistoryTab, {
      context: unknownTotalCtx,
      headingLevel: 3,
    }),
  );
  assert.ok(historyHtml.includes("Chưa rõ, không tính là 0"));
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
      inline: true,
      opening: false,
      notice: null,
      open() {},
      viewer: null,
      close() {},
    },
  };

  setBlindScoring(true);
  try {
    const html = renderWithUi(
      React.createElement(
        BlindNameProvider,
        { value: REAL_NAME },
        React.createElement(AiTab, {
          ai: aiState,
          context: ctx,
          editable: true,
          reviewFirst: false,
          headingLevel: 3,
        }),
      ),
    );
    assert.ok(html.includes('aria-live="polite"'));
    assert.ok(html.includes("Đề xuất của AI chỉ để tham khảo"));
    assert.ok(html.includes("AI đã đề xuất xong lúc"));
    assert.ok(html.includes("[đã ẩn]"));
    assert.equal(
      html.includes("Nguyễn Minh Anh"),
      false,
      "blind scoring must redact candidate name in AiTab",
    );
  } finally {
    setBlindScoring(false);
  }

  const failedHtml = renderWithUi(
    React.createElement(AiTab, {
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
      headingLevel: 3,
    }),
  );
  assert.ok(failedHtml.includes('role="alert"'));
  assert.ok(failedHtml.includes("Chạy đề xuất AI không thành công"));
  assert.ok(failedHtml.includes("Chạy lại"));
});

test("TimelineSection and IntegrityTab use UiStateNotice, hide candidate name in blind mode, and avoid monospace on Vietnamese excerpts", () => {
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
    assert.ok(timelineHtml.includes('role="status"'));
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
    assert.ok(integrityHtml.includes('role="status"'));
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
      rows: [scoredRow, unknownRow],
      showPosition: true,
      label: "Hồ sơ ứng tuyển trong báo cáo",
      select,
    }),
  );
  assert.ok(tableHtml.includes("4,20"));
  assert.ok(tableHtml.includes("Chưa xác định"));
  assert.equal(
    /<td\b[^>]*font-mono[^>]*>Chưa xác định<\/td>/u.test(tableHtml),
    false,
    "'Chưa xác định' in ReportTable must not use font-mono",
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
            position_title: "Kỹ sư Backend",
            company_name: "Công ty Mẫu Phương Đông",
            stage_label: "Đang đánh giá",
          },
          candidate: { id: "cand-1", display_name: REAL_NAME },
          canWriteBase: true,
        },
        candidateId: "cand-1",
        blocked: false,
        blindOn: true,
        integrityReport: null,
        dirty: true,
        onOpenIntegrity() {},
      }),
    );
    assert.ok(blindHeaderHtml.includes(blindAlias(APP_1)));
    assert.equal(blindHeaderHtml.includes("Nguyễn Minh Anh"), false);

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
        "Bảng đối chiếu hồ sơ theo tiêu chí, có thể cuộn ngang",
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
        ],
      }),
    );
    assert.ok(mismatchHtml.includes('role="alert"'));
    assert.equal(mismatchHtml.includes("Nguyễn Minh Anh"), false);
  } finally {
    setBlindScoring(false);
  }
});

test("Batch 3 source guardrails: data-cv-screen on portals, draft safety, under 700 lines, and zero forbidden design-branch leftovers", () => {
  const batch3Files = [
    "apps/desktop/src/applications/create-dialog.tsx",
    "apps/desktop/src/applications/integrity-badge.tsx",
    "apps/desktop/src/applications/review.tsx",
    "apps/desktop/src/applications/stage-dialog.tsx",
    "apps/desktop/src/applications/workspace.tsx",
    "apps/desktop/src/applications/workspace-sections.tsx",
    "apps/desktop/src/applications/review/ai-tab.tsx",
    "apps/desktop/src/applications/review/assessment-panel.tsx",
    "apps/desktop/src/applications/review/blind-pane.tsx",
    "apps/desktop/src/applications/review/criterion-row.tsx",
    "apps/desktop/src/applications/review/fact-chips.tsx",
    "apps/desktop/src/applications/review/facts-tab.tsx",
    "apps/desktop/src/applications/review/fairness-dialog.tsx",
    "apps/desktop/src/applications/review/history-tab.tsx",
    "apps/desktop/src/applications/review/integrity-tab.tsx",
    "apps/desktop/src/applications/review/level-segments.tsx",
    "apps/desktop/src/applications/review/report-print.tsx",
    "apps/desktop/src/applications/review/review-header.tsx",
    "apps/desktop/src/applications/review/score-bar.tsx",
    "apps/desktop/src/applications/review/timeline-section.tsx",
    "apps/desktop/src/applications/review/use-assessment-draft.ts",
    "apps/desktop/src/compare/page.tsx",
    "apps/desktop/src/compare/selection.tsx",
    "apps/desktop/src/compare/table.tsx",
    "apps/desktop/src/reports/page.tsx",
    "apps/desktop/src/reports/position-applications.tsx",
    "apps/desktop/src/reports/rubric-health.tsx",
    "apps/desktop/src/reports/table.tsx",
    "apps/desktop/src/reports/use-rows.ts",
    "apps/desktop/src/unavailable-views.tsx",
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
});

test("JOB_ERROR_MESSAGES covers every MESSAGES_VI code in supervisor.py except rubric-assistant-only codes", () => {
  const supervisorSrc = readFileSync(
    path.join(REPO_ROOT, "apps/worker/src/cv_worker/local_ai/supervisor.py"),
    "utf8",
  );
  const blockMatch = supervisorSrc.match(
    /MESSAGES_VI\s*=\s*\{([\s\S]*?)\r?\n\}/u,
  );
  assert.ok(blockMatch, "MESSAGES_VI dictionary must exist in supervisor.py");
  const excluded = new Set(["AI_TASK_BUSY", "RUBRIC_DRAFT_INPUT_TOO_LONG"]);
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
    "Không dùng được GPU đã chọn cho AI. Kiểm tra GPU hoặc chọn chạy bằng CPU, rồi bấm “Chạy lại”.",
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
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: REAL_NAME },
      HarnessReact.createElement(HarnessFactsTab, {
        session,
        target: { candidate_id: "cand-1", revision: 1 },
        documentId: "doc-1",
        canWrite: true,
        goTo: () => {},
        onChanged: () => {},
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
  const session = {
    client: () => ({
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
    }),
  };

  setHarnessBlind(true);
  const view = mount(HarnessComparePage, {
    session,
    positionId: POS_1,
    applicationIds: [APP_1, APP_2],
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
  }
});

test("ReportsPage says the CSV file holds real names while blind scoring is ON", async () => {
  const { ReportsPage: HarnessReportsPage } = loadTsxModule(
    "apps/desktop/src/reports/page.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const session = {
    client: () => ({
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
    }),
  };

  setHarnessBlind(true);
  const view = mount(HarnessReportsPage, { session, blocked: false });
  try {
    await view.waitFor(() =>
      view.text().includes("Chưa có hồ sơ ứng tuyển trong phạm vi đã chọn."),
    );
    const csvBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Tải CSV"),
    );
    assert.ok(csvBtn);
    const note = view.find(
      (n) => n.props.id === csvBtn.props["aria-describedby"],
    );
    assert.ok(note?.text().includes("tệp CSV vẫn ghi tên thật của ứng viên"));
    setHarnessBlind(false);
    await view.flush();
    assert.equal(view.text().includes("tên thật của ứng viên"), false);
  } finally {
    view.unmount();
    setHarnessBlind(false);
  }
});

test("ReportPrintButton uses the latest blind alias if blind scoring turns ON while fetching assessment context", async () => {
  const { ReportPrintButton: HarnessPrintButton } = loadTsxModule(
    "apps/desktop/src/applications/review/report-print.tsx",
  );
  const { BlindNameProvider: HarnessBlindNameProvider } = loadTsxModule(
    "apps/desktop/src/applications/review/blind-pane.tsx",
  );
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
    return HarnessReact.createElement(
      HarnessBlindNameProvider,
      { value: REAL_NAME },
      HarnessReact.createElement(HarnessPrintButton, {
        session,
        applicationId: APP_1,
        candidateName: name,
        positionTitle: "Kỹ sư Backend",
        companyName: "Công ty Mẫu",
        stageLabel: "Đang đánh giá",
      }),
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

test("Keyboard focus returns cleanly on ReviewHeader dialog cancel, FactChips removal, PdfViewer close, and removed AssessmentPanel tabs", async () => {
  const { ReviewHeader: HarnessReviewHeader } = loadTsxModule(
    "apps/desktop/src/applications/review/review-header.tsx",
  );
  const { FactChips: HarnessFactChips } = loadTsxModule(
    "apps/desktop/src/applications/review/fact-chips.tsx",
  );
  const { PdfViewer: HarnessPdfViewer } = loadTsxModule(
    "apps/desktop/src/documents/viewer.tsx",
  );
  const { AssessmentPanel: HarnessAssessmentPanel } = loadTsxModule(
    "apps/desktop/src/applications/review/assessment-panel.tsx",
  );

  // 1. ReviewHeader unsaved-draft dialog restores focus to back link on cancel.
  const headerView = mount(HarnessReviewHeader, {
    session: makeSession(),
    loaded: {
      application: {
        id: APP_1,
        position_title: "Kỹ sư Backend",
        company_name: "Công ty Mẫu",
        stage_label: "Đang đánh giá",
      },
      candidate: { id: "cand-1", display_name: REAL_NAME },
      canWriteBase: true,
    },
    candidateId: "cand-1",
    blocked: false,
    blindOn: false,
    integrityReport: null,
    dirty: true,
    onOpenIntegrity: () => {},
  });
  try {
    const backLink = headerView.find(
      (n) => n.type === "a" && n.text().includes("Về hồ sơ ứng viên"),
    );
    assert.ok(backLink);
    backLink.props.onClick({ preventDefault() {} });
    await headerView.flush();
    const dialog = headerView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    let prevented = false;
    dialog.props.onCloseAutoFocus({
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(prevented, true);
    assert.equal(globalThis.document.activeElement, backLink);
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
    const remove1 = chipView.find(
      (n) =>
        n.type === "button" &&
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
        String(n.props["aria-label"] ?? "").includes("SQL"),
    );
    assert.ok(remove2);
    remove2.props.onClick();
    await chipView.flush();
    assert.ok(
      globalThis.document.activeElement
        ?.text()
        .includes("Chọn dữ kiện làm căn cứ"),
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
    onPreview: () => {},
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
    integrity: () =>
      HarnessReact.createElement("p", null, "Nội dung kiểm tra CV"),
    openIntegrity: 1,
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
      integrity: undefined,
      openIntegrity: 1,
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

test("StageDialog normalizes single-paragraph reason, counts normalized characters, and sends null for optional blank text", async () => {
  const selectMod = loadTsxModule("packages/ui/src/components/ui/select.tsx");
  const origSelect = selectMod.Select;
  const origSelectTrigger = selectMod.SelectTrigger;
  const origSelectItem = selectMod.SelectItem;
  const SelectCtx = HarnessReact.createContext({
    value: "",
    disabled: false,
    onValueChange: undefined,
  });
  selectMod.Select = function MockSelect({
    value,
    disabled,
    onValueChange,
    children,
  }) {
    return HarnessReact.createElement(
      SelectCtx.Provider,
      { value: { value, disabled: Boolean(disabled), onValueChange } },
      children,
    );
  };
  selectMod.SelectTrigger = function MockSelectTrigger({ children, ...rest }) {
    const ctx = HarnessReact.useContext(SelectCtx);
    return HarnessReact.createElement(
      "button",
      { type: "button", role: "combobox", disabled: ctx.disabled, ...rest },
      children,
    );
  };
  selectMod.SelectItem = function MockSelectItem({ value, children, ...rest }) {
    const ctx = HarnessReact.useContext(SelectCtx);
    return HarnessReact.createElement(
      "button",
      {
        type: "button",
        role: "option",
        "data-select-value": value,
        "aria-selected": ctx.value === value,
        disabled: ctx.disabled,
        ...rest,
        onClick: () => {
          if (!ctx.disabled) ctx.onValueChange?.(value);
        },
      },
      children,
    );
  };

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
    pending: false,
    locked: false,
    error: null,
    onClose: () => {},
    onReload: () => {},
    onRetry: () => {},
    onSubmit: (body) => {
      submitted.push(body);
    },
    onRestoreFocus: () => {},
  });

  const selectStage = async (stage) => {
    const option = view.find(
      (n) =>
        n.props.role === "option" && n.props["data-select-value"] === stage,
    );
    assert.ok(option, `Missing stage option ${stage}`);
    option.props.onClick();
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
    selectMod.Select = origSelect;
    selectMod.SelectTrigger = origSelectTrigger;
    selectMod.SelectItem = origSelectItem;
  }
});
