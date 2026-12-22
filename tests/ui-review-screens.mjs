import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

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
