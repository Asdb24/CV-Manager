import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const h = React.createElement;
const noop = () => {};

function resolveTsTarget(basePath) {
  for (const ext of [
    "",
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    "/index.tsx",
    "/index.ts",
  ]) {
    const candidate = basePath + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css")) {
      return {
        url: "data:text/javascript,export default {};",
        shortCircuit: true,
      };
    }
    if (specifier.endsWith("?worker&url")) {
      return {
        url: 'data:text/javascript,export default "";',
        shortCircuit: true,
      };
    }
    if (specifier === "@cv/ui") {
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/index.tsx"),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/components/")) {
      const rel = specifier.slice("@cv/ui/components/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/components", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/reference/")) {
      const rel = specifier.slice("@cv/ui/reference/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/reference", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/lib/")) {
      const rel = specifier.slice("@cv/ui/lib/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/lib", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier === "@cv/ui/presentation") {
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/presentation.ts"),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/api-client/")) {
      const rel = specifier.slice("@cv/api-client/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/api-client/src", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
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
    if (url.includes("/@radix-ui/react-portal/dist/index.")) {
      return {
        format: "module",
        shortCircuit: true,
        source:
          'import * as React from "react"; export const Portal = React.forwardRef(function Portal({ children }, _ref) { return React.createElement(React.Fragment, null, children); }); export const Root = Portal;',
      };
    }
    if (
      url.includes("/react-remove-scroll/dist/") &&
      url.endsWith("/index.js")
    ) {
      return {
        format: "module",
        shortCircuit: true,
        source:
          "export function RemoveScroll({ children }) { return children; } export default RemoveScroll;",
      };
    }
    if (
      url.startsWith("file:") &&
      (url.endsWith(".tsx") || url.endsWith(".ts"))
    ) {
      const filePath = fileURLToPath(url);
      if (!filePath.includes(`${path.sep}node_modules${path.sep}`)) {
        const source = readFileSync(filePath, "utf8");
        const { outputText } = ts.transpileModule(source, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        });
        return { format: "module", source: outputText, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const TEST_CONFIG = {
  profile: "test",
  realm_key: "synthetic-positions-screens",
  execution_mode: "standalone",
  api_origin: "http://127.0.0.1:1",
  request_timeout_ms: 1000,
  company_ui: { session_recheck_ms: 60_000 },
  document_upload: { progress_interval_ms: 1000 },
  screening: { max_files_per_batch: 20 },
};

globalThis.__CLIENT_CONFIGURATION__ = TEST_CONFIG;
globalThis.window ??= new EventTarget();

const { UIProvider } = await import("@cv/ui");
const { MemorySessionState } = await import("@cv/api-client/session");
const { blindAlias, setBlindScoring } =
  await import("../apps/desktop/src/applications/blind.ts");
const { PositionWorkspace } =
  await import("../apps/desktop/src/positions/workspace.tsx");
const { positionReadinessReason, readyForApplications } =
  await import("../apps/desktop/src/positions/readiness.ts");
const { LivePositionDetails } =
  await import("../apps/desktop/src/positions/reference-details.tsx");
const { RubricForm, weightTotal } =
  await import("../apps/desktop/src/positions/rubric-form.tsx");
const { RubricEditorBlock, rubricApprovalBlocker } =
  await import("../apps/desktop/src/positions/rubric-panel.tsx");
const { RubricAssistant } =
  await import("../apps/desktop/src/positions/rubric-assistant.tsx");
const { QuickPositionDialog } =
  await import("../apps/desktop/src/positions/quick-create.tsx");
const { ScreeningEntry } =
  await import("../apps/desktop/src/screening/entry.tsx");
const { ScreeningBoardPage, ESTIMATE_LABEL } =
  await import("../apps/desktop/src/screening/board.tsx");
const { ConfirmedTable, PendingTable } =
  await import("../apps/desktop/src/screening/board-tables.tsx");
const { IntakeDialog } =
  await import("../apps/desktop/src/screening/intake-dialog.tsx");
const { ConfirmTable } =
  await import("../apps/desktop/src/screening/confirm-table.tsx");
const { IntakeProgress } =
  await import("../apps/desktop/src/screening/progress.tsx");
const { RescoreAction } =
  await import("../apps/desktop/src/screening/rescore.tsx");
const { PARTIAL_LABEL } =
  await import("../apps/desktop/src/screening/estimate.ts");
const { draftRow } = await import("../apps/desktop/src/screening/matching.ts");
const { intakeRow } =
  await import("../apps/desktop/src/screening/orchestrator.ts");

function render(element) {
  return renderToStaticMarkup(h(UIProvider, { persist: false }, element));
}

function makeSessionAndAccess(permissions, role = "recruiter") {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "synthetic-recruiter",
    role,
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-positions-screens",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), {
    token: "synthetic-ssr-token",
    identity,
  });
  const access = {
    identity,
    permissions,
    staff_access_version: 1,
  };
  return { session, access };
}

const SAMPLE_BOUNDS = {
  text_characters: 2000,
  decimal_characters: 12,
  criteria_limit: 20,
  interval_limit: 10,
};

const SAMPLE_JD = {
  id: "jd-1",
  position_id: "pos-1",
  version: 2,
  status: "approved",
  content: "Xây dựng dịch vụ Python và PostgreSQL.",
  source: "Phòng kỹ thuật",
  reference_date: "2026-12-01",
  previous_jd_id: null,
  author_id: "user-1",
  approved_by: "user-2",
  created_at: "2026-12-01T09:00:00Z",
};

const SAMPLE_SOURCE = {
  id: "src-1",
  position_id: "pos-1",
  version: 1,
  status: "approved",
  title: "Khung năng lực Backend",
  content: "Tiêu chuẩn thiết kế API và cơ sở dữ liệu.",
  provenance: "Nội bộ kỹ thuật",
  license: "Nội bộ",
  previous_id: null,
  author_id: "user-1",
  approved_by: "user-2",
  created_at: "2026-12-01T09:05:00Z",
  definition_digest: "abc123digest",
};

const SAMPLE_DEFINITION = {
  title: "Bộ tiêu chí Backend v1",
  jd_id: "jd-1",
  calculation: "ordinal-1-5-unknown-v1",
  unknown:
    "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
  rounding: "half_up_once_two_decimal_places",
  criteria: [
    {
      key: "python_backend",
      title: "Kinh nghiệm Python",
      description: "Phát triển dịch vụ API và xử lý dữ liệu.",
      feature_kind: "job_requirement",
      weight: "60",
      levels: [1, 2, 3, 4, 5].map((level) => ({
        level,
        description: `Mức ${String(level)} Python`,
        duration: null,
      })),
      evidence_requirement: "Dự án Python cụ thể trong CV.",
      source_ids: ["src-1"],
      mandatory: { kind: "minimum_level", level: 3 },
    },
    {
      key: "postgres",
      title: "Kỹ năng PostgreSQL",
      description: "Thiết kế lược đồ và tối ưu truy vấn.",
      feature_kind: "job_requirement",
      weight: "40",
      levels: [1, 2, 3, 4, 5].map((level) => ({
        level,
        description: `Mức ${String(level)} Postgres`,
        duration: null,
      })),
      evidence_requirement: "Kinh nghiệm quản trị hoặc tối ưu SQL.",
      source_ids: ["src-1"],
      mandatory: null,
    },
  ],
  policy: {
    intervals: [
      {
        lower: "1",
        upper: "3",
        lower_closed: true,
        upper_closed: false,
        recommendation: "xem_xet",
      },
      {
        lower: "3",
        upper: "5",
        lower_closed: true,
        upper_closed: true,
        recommendation: "tot",
      },
    ],
    mandatory_fail: "loai",
    mandatory_unknown: "pending",
    weighted_unknown: "pending",
    precedence:
      "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
    missing_policy: "pending",
  },
  declared_engine: null,
};

const SAMPLE_RUBRIC = {
  id: "rub-1",
  position_id: "pos-1",
  version: 1,
  status: "approved",
  definition: SAMPLE_DEFINITION,
  quality: { weight_total: "100", issues: [] },
  previous_id: null,
  author_id: "user-1",
  approved_by: "user-2",
  created_at: "2026-12-01T10:00:00Z",
  definition_digest: "rubdigest1",
  policy_id: "pol-1",
  execution_state: "unqualified",
  engine_binding_id: null,
};

const SAMPLE_POSITION = {
  id: "pos-1",
  company_id: "comp-1",
  title: "Kỹ sư Backend (mẫu)",
  revision: 3,
  archived_at: null,
  current_jd_id: "jd-1",
  readiness: {
    authored_requirements: "approved",
    rubric_id: "rub-1",
    recommendation_policy_id: "pol-1",
    rating_contract: "ordinal-1-5-unknown-v1",
    rubric_binding: "defined_unqualified",
    ai_execution: "unavailable",
    total_out_of_5: null,
  },
};

const SAMPLE_PAGE = {
  items: [SAMPLE_POSITION],
  next_after: null,
  constraints: {
    title_characters: 120,
    search_characters: 120,
    jd_content_characters: 8000,
    jd_source_characters: 200,
  },
};

const SAMPLE_PARTIAL_RULE = {
  min_weight_percent: 60,
  min_known: 2,
};

const SAMPLE_CONFIRMED_ROW = {
  application_id: "app-confirmed",
  candidate_id: "cand-1",
  candidate_name: "Nguyễn Văn Mẫu",
  stage: "evaluating",
  integrity: { count: 1, codes: ["HIDDEN_TEXT_PAGE"] },
  rubric_version: 1,
  rubric_matches_run: true,
  document: {
    upload: "ready",
    document_id: "doc-1",
    extraction: "complete",
  },
  confirmed: {
    total: "4.25",
    recommendation: "tot",
    assessed_at: "2026-12-10T08:30:00Z",
    ai_assisted: true,
  },
  confirmed_elsewhere: null,
  ai_job: null,
  pinned_job: null,
  ai_proposal: null,
  ai_estimate: null,
  ai_partial_estimate: null,
  ai_coverage: null,
};

const SAMPLE_CONFIRMED_UNKNOWN_ROW = {
  ...SAMPLE_CONFIRMED_ROW,
  application_id: "app-confirmed-unknown",
  candidate_name: "Trần Thị Chưa Đủ",
  integrity: { count: 0, codes: [] },
  confirmed: {
    total: null,
    recommendation: "xem_xet",
    assessed_at: "2026-12-10T09:00:00Z",
    ai_assisted: false,
  },
};

const SAMPLE_PENDING_FULL_ROW = {
  application_id: "app-pending-full",
  candidate_id: "cand-2",
  candidate_name: "Lê Minh Đủ",
  stage: "received",
  integrity: { count: 0, codes: [] },
  rubric_version: 1,
  rubric_matches_run: true,
  document: {
    upload: "ready",
    document_id: "doc-2",
    extraction: "complete",
  },
  confirmed: null,
  confirmed_elsewhere: null,
  ai_job: {
    id: "job-1",
    state: "completed",
    created_at: "2026-12-10T07:59:00Z",
    started_at: "2026-12-10T08:00:00Z",
    finished_at: "2026-12-10T08:01:00Z",
    step: null,
    step_started_at: null,
    error_code: null,
    error_message: null,
  },
  pinned_job: null,
  ai_proposal: { source_state: "current" },
  ai_estimate: { total: "4.10" },
  ai_partial_estimate: null,
  ai_coverage: {
    known: 2,
    weighted: 2,
    known_weight_percent: 100,
    unknown: [],
    mandatory_unknown: [],
    mandatory_below: [],
  },
};

const SAMPLE_PENDING_PARTIAL_ROW = {
  application_id: "app-pending-partial",
  candidate_id: "cand-3",
  candidate_name: "Phạm Anh Thiếu",
  stage: "received",
  integrity: { count: 1, codes: ["KEYWORD_STUFFING"] },
  rubric_version: 1,
  rubric_matches_run: true,
  document: {
    upload: "ready",
    document_id: "doc-3",
    extraction: "complete",
  },
  confirmed: null,
  confirmed_elsewhere: null,
  ai_job: {
    id: "job-2",
    state: "completed",
    created_at: "2026-12-10T07:59:30Z",
    started_at: "2026-12-10T08:00:00Z",
    finished_at: "2026-12-10T08:01:30Z",
    step: null,
    step_started_at: null,
    error_code: null,
    error_message: null,
  },
  pinned_job: null,
  ai_proposal: { source_state: "current" },
  ai_estimate: null,
  ai_partial_estimate: { value: "3.75" },
  ai_coverage: {
    known: 1,
    weighted: 2,
    known_weight_percent: 60,
    unknown: [{ key: "postgres", title: "Kỹ năng PostgreSQL" }],
    mandatory_unknown: [{ key: "python_backend", title: "Kinh nghiệm Python" }],
    mandatory_below: [],
  },
};

const SAMPLE_BOARD = {
  run: {
    id: "run-1",
    company_id: "comp-1",
    position_id: "pos-1",
    position_title: "Kỹ sư Backend (mẫu)",
    title: "Lô 10/12/2026",
    rubric_version: 1,
    created_at: "2026-12-10T08:00:00Z",
    source: null,
  },
  items: [SAMPLE_CONFIRMED_ROW, SAMPLE_PENDING_FULL_ROW],
  partial_rule: SAMPLE_PARTIAL_RULE,
  ai_median_ms: 45_000,
  newer_rubric: { rubric_version: 2, rescore_run_id: null },
};

test("PositionWorkspace combines company name, Đổi công ty, and Tạo vị trí nhanh into one header row and enforces permissions", () => {
  const headingRef = { current: null };
  const companyHeader = {
    name: "Công ty Mẫu Alpha",
    hint: "Quản lý vị trí của công ty này.",
    readOnly: false,
    headingRef,
    onChangeCompany: noop,
  };

  const writer = makeSessionAndAccess(["position.read", "position.write"]);
  const referenceHtml = render(
    h(PositionWorkspace, {
      session: writer.session,
      access: writer.access,
      companyId: "comp-1",
      archived: false,
      appearance: "reference",
      companyHeader,
    }),
  );
  assert.ok(referenceHtml.includes('data-cv-screen=""'));
  const headerSection =
    referenceHtml.match(/<section\b[^>]*>[\s\S]*?<\/section>/u)?.[0] ?? "";
  assert.ok(headerSection.includes("Công ty Mẫu Alpha"));
  assert.ok(headerSection.includes("Đổi công ty"));
  assert.ok(headerSection.includes("Tạo vị trí nhanh"));
  assert.equal(
    referenceHtml.includes("Tên vị trí mới"),
    false,
    "manual creation form must stay collapsed on initial load",
  );

  // Denied user with companyHeader still gets company name + Đổi công ty, never Tạo vị trí nhanh.
  const denied = makeSessionAndAccess(["company.read"]);
  const deniedHtml = render(
    h(PositionWorkspace, {
      session: denied.session,
      access: denied.access,
      companyId: "comp-1",
      archived: false,
      appearance: "reference",
      companyHeader: { ...companyHeader, readOnly: true },
    }),
  );
  assert.ok(deniedHtml.includes('data-cv-screen=""'));
  assert.ok(deniedHtml.includes("Công ty Mẫu Alpha"));
  assert.ok(deniedHtml.includes("Đổi công ty"));
  assert.ok(deniedHtml.includes("Chưa có quyền xem vị trí tuyển dụng"));
  assert.equal(deniedHtml.includes("Tạo vị trí nhanh"), false);
});

test("LivePositionDetails renders unavailable, loading, empty, search-empty, and master-detail states cleanly", () => {
  const baseProps = {
    page: SAMPLE_PAGE,
    position: SAMPLE_POSITION,
    jds: [SAMPLE_JD],
    rubrics: [SAMPLE_RUBRIC],
    selected: "pos-1",
    search: "",
    loading: false,
    unavailable: false,
    disabled: false,
    canWrite: true,
    companyArchived: false,
    canCreate: true,
    manualCreateOpen: false,
    dirty: false,
    applicants: h("div", null, "Ứng viên mẫu"),
    onSearch: noop,
    onSelect: noop,
    onNextPage: noop,
    onFirstPage: noop,
    hasPreviousPage: false,
    includeArchived: false,
    onArchived: noop,
    onCreate: noop,
    onRefresh: noop,
    onRename: noop,
    onArchive: noop,
    onRestore: noop,
  };

  const detailHtml = render(h(LivePositionDetails, baseProps));
  assert.ok(detailHtml.includes('data-position-detail-heading=""'));
  assert.ok(detailHtml.includes("Kỹ sư Backend (mẫu)"));
  assert.ok(detailHtml.includes("Sửa tên"));
  assert.ok(detailHtml.includes("Lưu trữ vị trí"));
  assert.ok(detailHtml.includes("Mô tả"));
  assert.ok(detailHtml.includes("Nguồn"));
  assert.ok(detailHtml.includes("Tiêu chí"));
  assert.ok(detailHtml.includes("Hồ sơ"));
  assert.ok(detailHtml.includes("Bộ tiêu chí chưa phải kết quả đánh giá."));

  const unavailableHtml = render(
    h(LivePositionDetails, { ...baseProps, unavailable: true }),
  );
  assert.ok(unavailableHtml.includes("Chưa thể hiển thị dữ liệu vị trí"));
  assert.ok(unavailableHtml.includes("Tải lại vị trí"));

  const loadingHtml = render(
    h(LivePositionDetails, { ...baseProps, loading: true, selected: null }),
  );
  assert.ok(loadingHtml.includes('aria-busy="true"'));
  assert.ok(loadingHtml.includes("Đang tải danh sách vị trí…"));

  // Reading the open position again, or failing to, must not take its panels away: they hold
  // typed text and the assistant's exchange. The applications are read again afterwards.
  const panels = {
    jdPanel: h("p", null, "Khối JD"),
    sourcesPanel: h("p", null, "Khối nguồn"),
    rubricPanel: h("p", null, "Khối bộ tiêu chí"),
  };
  for (const state of [{ loading: true }, { unavailable: true }, {}]) {
    const html = render(
      h(LivePositionDetails, { ...baseProps, ...panels, ...state }),
    );
    for (const text of ["Khối JD", "Khối nguồn", "Khối bộ tiêu chí"])
      assert.ok(html.includes(text), `${JSON.stringify(state)}: ${text}`);
  }

  const archivedHtml = render(
    h(LivePositionDetails, {
      ...baseProps,
      position: { ...SAMPLE_POSITION, archived_at: "2026-12-01T00:00:00Z" },
    }),
  );
  assert.ok(archivedHtml.includes("Hồ sơ ứng tuyển liên quan giữ trạng thái"));

  const searchEmptyHtml = render(
    h(LivePositionDetails, {
      ...baseProps,
      page: { ...SAMPLE_PAGE, items: [] },
      position: null,
      selected: null,
      search: "Không có",
    }),
  );
  assert.ok(searchEmptyHtml.includes("Không có vị trí khớp từ khóa"));
  assert.ok(searchEmptyHtml.includes("Xóa từ khóa vị trí"));
});

test("RubricForm, RubricAssistant, and QuickPositionDialog render migrated controls and integrity copy", () => {
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);

  const rubricHtml = render(
    h(RubricForm, {
      value: SAMPLE_DEFINITION,
      change: noop,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      initialDefinition: SAMPLE_DEFINITION,
    }),
  );
  assert.ok(rubricHtml.includes("Bản nháp do AI đề xuất — cần duyệt"));
  assert.ok(rubricHtml.includes("Tổng trọng số:"));
  assert.ok(rubricHtml.includes("100/100"));
  assert.ok(
    rubricHtml.includes(
      "Mức 1 đến 5; thiếu căn cứ thì để mức Chưa rõ, không tính là 0.",
    ),
  );
  assert.ok(rubricHtml.includes("Kinh nghiệm Python"));
  assert.ok(rubricHtml.includes("Thêm tiêu chí"));

  const nearHtml = render(
    h(RubricForm, {
      value: {
        ...SAMPLE_DEFINITION,
        criteria: ["33.333", "33.333", "33.333"].map((weight, index) => ({
          ...SAMPLE_DEFINITION.criteria[0],
          key: `near-${String(index)}`,
          weight,
        })),
      },
      change: noop,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      bounds: SAMPLE_BOUNDS,
      disabled: false,
    }),
  );
  assert.ok(nearHtml.includes("99.999/100"), "99.999 is not shown as 100");

  const assistantHtml = render(
    h(RubricAssistant, {
      session,
      companyId: "comp-1",
      positionId: "pos-1",
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      defaultJdId: "jd-1",
      disabled: false,
      onApply: noop,
    }),
  );
  assert.ok(assistantHtml.includes("Trợ lý AI soạn bộ tiêu chí"));
  assert.ok(assistantHtml.includes('role="status" aria-live="polite"'));
  assert.ok(assistantHtml.includes("Gửi cho AI soạn"));
  assert.ok(assistantHtml.includes("Bắt đầu cuộc trao đổi mới"));

  const dialogHtml = render(
    h(QuickPositionDialog, {
      open: true,
      session,
      permissions: ["position.read", "position.write"],
      onOpenChange: noop,
      onCreated: noop,
    }),
  );
  assert.ok(dialogHtml.includes('role="dialog"'));
  assert.ok(dialogHtml.includes('data-cv-screen=""'));
  assert.equal(dialogHtml.includes("<dialog"), false);
});

test("ScreeningEntry, ScreeningBoardPage, ConfirmedTable, PendingTable, IntakeDialog, ConfirmTable, IntakeProgress, and RescoreAction render cleanly", () => {
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);

  const entryCanIntake = render(
    h(ScreeningEntry, {
      session,
      positionId: "pos-1",
      positionTitle: "Kỹ sư Backend (mẫu)",
      canIntake: true,
      readiness: SAMPLE_POSITION.readiness,
    }),
  );
  assert.ok(entryCanIntake.includes('data-cv-screen=""'));
  assert.ok(entryCanIntake.includes("Sàng lọc lô"));
  assert.match(entryCanIntake, /<button\b[^>]*>[\s\S]*Sàng lọc lô<\/button>/u);

  const entryReadOnly = render(
    h(ScreeningEntry, {
      session,
      positionId: "pos-1",
      positionTitle: "Kỹ sư Backend (mẫu)",
      canIntake: false,
      readiness: SAMPLE_POSITION.readiness,
    }),
  );
  assert.equal(
    /<button\b[^>]*>[\s\S]*Sàng lọc lô<\/button>/u.test(entryReadOnly),
    false,
  );

  const boardHtml = render(
    h(ScreeningBoardPage, {
      session,
      runId: "run-1",
      blocked: false,
      pollMs: 5000,
      aiQueueOrder: "arrival",
    }),
  );
  assert.ok(boardHtml.includes('data-cv-screen=""'));
  assert.ok(boardHtml.includes("Đang tải bảng sàng lọc…"));
  assert.ok(boardHtml.includes("Về vị trí tuyển dụng"));

  const confirmedHtml = render(
    h(ConfirmedTable, {
      rows: [SAMPLE_CONFIRMED_ROW, SAMPLE_CONFIRMED_UNKNOWN_ROW],
    }),
  );
  assert.ok(confirmedHtml.includes("Nguyễn Văn Mẫu"));
  assert.ok(confirmedHtml.includes("4,25"));
  assert.ok(confirmedHtml.includes("Chưa xác định"));
  assert.ok(confirmedHtml.includes("Mở chấm điểm"));
  // Vietnamese fallback must not carry font-mono.
  assert.doesNotMatch(confirmedHtml, /font-mono[^>]*>Chưa xác định/u);

  const changes = new Map([
    [SAMPLE_PENDING_FULL_ROW.application_id, { before: 3, after: 1 }],
  ]);
  const pendingHtml = render(
    h(PendingTable, {
      rows: [SAMPLE_PENDING_FULL_ROW, SAMPLE_PENDING_PARTIAL_ROW],
      runVersion: 1,
      partialRule: SAMPLE_PARTIAL_RULE,
      working: null,
      onRerun: noop,
      onRead: noop,
      intakeActive: false,
      canWrite: true,
      autoQueue: false,
      failures: new Map(),
      changes,
      now: Date.parse("2026-12-10T08:05:00Z"),
      sourceTitle: "Lô trước",
    }),
  );
  assert.ok(pendingHtml.includes('scope="rowgroup"'));
  assert.ok(pendingHtml.includes(ESTIMATE_LABEL));
  assert.ok(pendingHtml.includes(PARTIAL_LABEL));
  assert.ok(pendingHtml.includes("4,10"));
  assert.ok(pendingHtml.includes("3,75"));
  assert.ok(pendingHtml.includes("“Chưa rõ” không được tính là 0."));
  assert.ok(pendingHtml.includes("Kỹ năng PostgreSQL"));
  assert.ok(pendingHtml.includes("Tiêu chí bắt buộc chưa rõ"));
  assert.ok(pendingHtml.includes("Lên 2 bậc"));
  assert.ok(pendingHtml.includes("Trước thứ 3, nay thứ 1"));
  assert.ok(pendingHtml.includes("Cần xem lại CV (1)"));

  const intakeHtml = render(
    h(IntakeDialog, {
      session,
      positionId: "pos-1",
      positionTitle: "Kỹ sư Backend (mẫu)",
      maxFiles: 20,
      progressIntervalMs: 5000,
      syntheticAttestation: true,
      onClose: noop,
      onStarted: noop,
    }),
  );
  assert.ok(intakeHtml.includes('role="dialog"'));
  assert.ok(intakeHtml.includes('data-cv-screen=""'));
  assert.ok(intakeHtml.includes("sr-only w-px! min-w-0! p-0!"));
  assert.ok(intakeHtml.includes("data-choose-files"));
  assert.ok(
    intakeHtml.includes("mỗi ứng viên vẫn được ghi nhận đồng ý riêng."),
  );

  const fakeFile = new File(["%PDF-1.4"], "cv-mau.pdf", {
    type: "application/pdf",
  });
  const confirmRow = {
    ...draftRow(
      "row-1",
      fakeFile,
      { display_name: "", email: "mau@example.com", phone: "" },
      null,
      null,
    ),
    check: "done",
    matches: [
      {
        id: "cand-existing",
        display_name: "Ứng viên Trùng",
        email: "mau@example.com",
        revision: 1,
        scope_id: "scope-1",
      },
    ],
  };
  const confirmHtml = render(
    h(ConfirmTable, {
      rows: [confirmRow],
      disabled: false,
      onPerson: noop,
      onChoice: noop,
      onRecheck: noop,
      onRemove: noop,
    }),
  );
  assert.ok(confirmHtml.includes("cv-mau.pdf"));
  assert.ok(confirmHtml.includes('role="alert"'));
  assert.ok(confirmHtml.includes('role="combobox"'));
  assert.ok(confirmHtml.includes('data-remove-row="row-1"'));

  const failedIntakeRow = {
    ...intakeRow(
      "int-1",
      fakeFile,
      { display_name: "Nguyễn Văn Lỗi", email: "loi@example.com", phone: "" },
      null,
      () => "key-1",
    ),
    failure: {
      code: "CANDIDATE_INPUT_INVALID",
      message: "Email không hợp lệ.",
      refused: true,
    },
  };
  const stoppedIntakeRow = {
    ...intakeRow(
      "int-2",
      fakeFile,
      { display_name: "Trần Thị Dừng", email: "dung@example.com", phone: "" },
      null,
      () => "key-2",
    ),
    failure: {
      code: "INTAKE_STOPPED",
      message: "Đã tạm dừng.",
      refused: false,
    },
  };
  const progressHtml = render(
    h(IntakeProgress, {
      session,
      runId: "run-1",
      snapshot: { active: false, rows: [failedIntakeRow, stoppedIntakeRow] },
      note: "Ghi chú thứ tự hàng đợi AI.",
    }),
  );
  assert.ok(
    progressHtml.indexOf("Ghi chú thứ tự hàng đợi AI.") <
      progressHtml.indexOf("<table"),
  );
  assert.ok(progressHtml.includes("Sửa và thử lại"));
  assert.ok(progressHtml.includes("Tiếp tục 1 CV đã dừng"));

  const rescoreWriterHtml = render(
    h(RescoreAction, {
      session,
      board: SAMPLE_BOARD,
      canWrite: true,
      blocked: false,
    }),
  );
  assert.ok(rescoreWriterHtml.includes("Chấm lại theo bộ tiêu chí mới"));

  const rescoreExistingHtml = render(
    h(RescoreAction, {
      session,
      board: {
        ...SAMPLE_BOARD,
        newer_rubric: { rubric_version: 2, rescore_run_id: "run-2" },
      },
      canWrite: false,
      blocked: false,
    }),
  );
  assert.ok(rescoreExistingHtml.includes("Mở lượt chấm lại theo phiên bản 2"));
});

const UNTOUCHED_LOGIC_TS = new Set([
  "positions/quick-create-flow.ts",
  "positions/assistant-status.ts",
  "screening/client.ts",
  "screening/estimate.ts",
  "screening/matching.ts",
  "screening/orchestrator.ts",
  "screening/queue-note.ts",
  "screening/store.ts",
]);

function part4aFiles() {
  const files = [];
  for (const dir of ["positions", "screening"]) {
    const absDir = path.join(ROOT, "apps/desktop/src", dir);
    for (const entry of readdirSync(absDir)) {
      if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
        files.push(path.join(absDir, entry));
      }
    }
  }
  return files;
}

const hasAttr = (openingEl, name) =>
  openingEl.attributes.properties.some(
    (prop) =>
      ts.isJsxAttribute(prop) &&
      ts.isIdentifier(prop.name) &&
      prop.name.text === name,
  );

test("Part 4a AST & source invariants: portals, focus return, no legacy primitives/classes/sketch/forbidden SK features, <= 700 lines", () => {
  const PORTALS = new Set([
    "DialogContent",
    "AlertDialogContent",
    "SelectContent",
    "PopoverContent",
    "TooltipContent",
  ]);
  const LEGACY_CLASSES =
    /(?<![\w-])(?:cv-(?:dialog|dialog-actions|muted|field|notice|table-caption|status-label)|work-heading|staff-position-[a-z-]+|staff-job-section|positions-workbench|positions-toolbar|position-search|position-master|position-list|position-workspace|position-fields|position-saved|review-tabs|position-detail-tabs|detail-empty|detail-overline)\b/u;
  const FORBIDDEN_SK =
    /\b(?:BatchAssignDialog|BatchSplitAssignDialog|AiWorkerStatusChip|setBatchAiPriority|BATCH_ACCESS_REVOKED)\b|screening\.assign|ai\.queue|ai\.worker\.manage|Chia lô nhanh|Giao \/ Chuyển giao|Ưu tiên AI/u;

  const dialogsChecked = new Set();

  for (const filePath of part4aFiles()) {
    const rel = path.relative(ROOT, filePath).replaceAll("\\", "/");
    const subRel = rel.replace("apps/desktop/src/", "");
    const source = readFileSync(filePath, "utf8");

    if (!UNTOUCHED_LOGIC_TS.has(subRel)) {
      const lines = source.split("\n").length;
      assert.ok(lines <= 700, `${rel} exceeds 700 lines (${String(lines)})`);
    }
    assert.equal(/sketch/iu.test(source), false, `${rel} mentions "sketch"`);
    assert.equal(
      FORBIDDEN_SK.test(source),
      false,
      `${rel} must not include dropped design-only batch assignment or worker features`,
    );
    assert.equal(
      source.includes('closest("dialog")') || source.includes(".showModal("),
      false,
      `${rel} must not rely on native <dialog> APIs`,
    );

    const sf = ts.createSourceFile(
      filePath,
      source,
      ts.ScriptTarget.Latest,
      true,
      filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    if (filePath.endsWith(".tsx")) {
      assert.equal(
        LEGACY_CLASSES.test(source),
        false,
        `${rel} must not use legacy CSS classes`,
      );
    }

    const visit = (node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const mod = node.moduleSpecifier.text;
        assert.equal(
          mod.startsWith("@cv/ui/reference/components/ui/"),
          false,
          `${rel} must not import from @cv/ui/reference/components/ui/*`,
        );
        assert.equal(
          mod.startsWith("@fluentui/"),
          false,
          `${rel} must not import from @fluentui/*`,
        );
        if (
          mod === "@cv/ui" &&
          node.importClause?.namedBindings &&
          ts.isNamedImports(node.importClause.namedBindings)
        ) {
          for (const spec of node.importClause.namedBindings.elements) {
            const imported = (spec.propertyName ?? spec.name).text;
            assert.notEqual(
              imported,
              "StateNotice",
              `${rel} must import UiStateNotice, not legacy StateNotice`,
            );
            for (const legacyControl of [
              "Button",
              "Checkbox",
              "Field",
              "Input",
              "Select",
              "Textarea",
            ]) {
              assert.notEqual(
                imported,
                legacyControl,
                `${rel} must import ${legacyControl} from @cv/ui/components/ui/*, not @cv/ui`,
              );
            }
          }
        }
      }
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(sf);
        if (PORTALS.has(tag)) {
          assert.ok(
            hasAttr(node, "data-cv-screen"),
            `${rel}: <${tag}> must carry data-cv-screen`,
          );
          if (tag === "DialogContent") {
            assert.ok(
              hasAttr(node, "onCloseAutoFocus"),
              `${rel}: <DialogContent> must define onCloseAutoFocus`,
            );
            dialogsChecked.add(rel);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  for (const dialogFile of [
    "apps/desktop/src/positions/quick-create.tsx",
    "apps/desktop/src/positions/workspace-dialogs.tsx",
    "apps/desktop/src/positions/rubric-clone-dialog.tsx",
  ]) {
    assert.ok(
      dialogsChecked.has(dialogFile),
      `Missing dialog check: ${dialogFile}`,
    );
  }

  // Verify companies/workspace.tsx no longer wraps PositionWorkspace in data-cv-legacy.
  const companiesWorkspacePath = path.join(
    ROOT,
    "apps/desktop/src/companies/workspace.tsx",
  );
  const companiesSource = readFileSync(companiesWorkspacePath, "utf8");
  const companiesSf = ts.createSourceFile(
    companiesWorkspacePath,
    companiesSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let sawPositionWorkspace = false;
  const checkCompanies = (node, ancestors) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(companiesSf) === "PositionWorkspace"
    ) {
      sawPositionWorkspace = true;
      const wrapped = ancestors.some(
        (anc) =>
          ts.isJsxElement(anc) && hasAttr(anc.openingElement, "data-cv-legacy"),
      );
      assert.equal(
        wrapped,
        false,
        "companies/workspace.tsx must not wrap PositionWorkspace in data-cv-legacy",
      );
    }
    ts.forEachChild(node, (child) =>
      checkCompanies(child, [...ancestors, node]),
    );
  };
  checkCompanies(companiesSf, []);
  assert.ok(sawPositionWorkspace);

  // Verify reference-live.css removed .position-* and .cv-table-caption rules.
  const liveCss = readFileSync(
    path.join(ROOT, "apps/desktop/src/reference-live.css"),
    "utf8",
  );
  assert.equal(/\.position-/u.test(liveCss), false);
  assert.equal(liveCss.includes(".cv-table-caption"), false);
});

test("IntakeProgress hides candidate names, filenames, contacts and PersonFix while blind scoring is ON", () => {
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  const file1 = new File(["%PDF-1.4"], "Nguyen_Minh_Anh_CV.pdf", {
    type: "application/pdf",
  });
  const file2 = new File(["%PDF-1.4"], "Tran_Quoc_Bao_CV.pdf", {
    type: "application/pdf",
  });
  const failedRow = {
    ...intakeRow(
      "int-blind-1",
      file1,
      {
        display_name: "Nguyễn Minh Anh",
        email: "minhanh@example.com",
        phone: "0901234567",
      },
      null,
      () => "key-b1",
    ),
    failure: {
      code: "CANDIDATE_INPUT_INVALID",
      message: "Email không hợp lệ.",
      refused: true,
    },
  };
  const createdRow = {
    ...intakeRow(
      "int-blind-2",
      file2,
      {
        display_name: "Trần Quốc Bảo",
        email: "quocbao@example.com",
        phone: "0909888777",
      },
      null,
      () => "key-b2",
    ),
    step: "extract",
    applicationId: "app-blind-intake-2",
  };
  try {
    setBlindScoring(true);
    const html = render(
      h(IntakeProgress, {
        session,
        runId: "run-blind-1",
        snapshot: { active: false, rows: [failedRow, createdRow] },
        note: null,
      }),
    );
    assert.ok(html.includes("Tệp CV #1 (đã ẩn tên tệp)"));
    assert.ok(html.includes("Hồ sơ đang nạp #1"));
    assert.ok(html.includes(blindAlias("app-blind-intake-2")));
    assert.ok(html.includes("Đang chấm ẩn danh nên ẩn thông tin sửa hồ sơ"));
    assert.equal(html.includes("Nguyễn Minh Anh"), false);
    assert.equal(html.includes("Trần Quốc Bảo"), false);
    assert.equal(html.includes("Nguyen_Minh_Anh_CV.pdf"), false);
    assert.equal(html.includes("Tran_Quoc_Bao_CV.pdf"), false);
    assert.equal(html.includes("minhanh@example.com"), false);
    assert.equal(html.includes("0901234567"), false);
    assert.equal(html.includes("Sửa và thử lại"), false);
  } finally {
    setBlindScoring(false);
  }
});

test("RubricForm gives each criterion action a distinct accessible name and restores focus after deleting criteria or intervals", async () => {
  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  function HarnessWrapper() {
    const [def, setDef] = HarnessReact.useState(SAMPLE_DEFINITION);
    return HarnessReact.createElement(HarnessRubricForm, {
      value: def,
      change: setDef,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      bounds: SAMPLE_BOUNDS,
      disabled: false,
    });
  }
  const view = mount(HarnessWrapper, {});
  try {
    const upButtons = view.findAll(
      (n) => n.type === "button" && n.text().includes("Đưa lên"),
    );
    const delButtons = view.findAll(
      (n) => n.type === "button" && n.text().includes("Bỏ tiêu chí"),
    );
    assert.deepEqual(
      upButtons.map((b) => b.props["aria-label"]),
      ["Đưa lên — Kinh nghiệm Python", "Đưa lên — Kỹ năng PostgreSQL"],
    );
    assert.deepEqual(
      delButtons.map((b) => b.props["aria-label"]),
      ["Bỏ tiêu chí — Kinh nghiệm Python", "Bỏ tiêu chí — Kỹ năng PostgreSQL"],
    );

    // Delete first criterion -> focus moves to the next remaining criterion's remove button.
    delButtons[0].props.onClick();
    await view.flush();
    assert.equal(
      globalThis.document.activeElement?.props["aria-label"],
      "Bỏ tiêu chí — Kỹ năng PostgreSQL",
    );

    // Delete last criterion -> focus moves to "Thêm tiêu chí".
    const lastDel = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Bỏ tiêu chí — Kỹ năng PostgreSQL",
    );
    assert.ok(lastDel);
    lastDel.props.onClick();
    await view.flush();
    assert.ok(
      globalThis.document.activeElement?.text().includes("Thêm tiêu chí"),
    );

    // Delete first policy interval -> focus stays on the remaining interval's remove button.
    const removeInterval1 = view.find(
      (n) => n.type === "button" && n.text().includes("Bỏ khoảng 1"),
    );
    assert.ok(removeInterval1);
    removeInterval1.props.onClick();
    await view.flush();
    assert.ok(
      globalThis.document.activeElement?.text().includes("Bỏ khoảng 1"),
    );

    // Delete last policy interval -> focus moves to the enabled lower-bound input.
    const removeLastInterval = view.find(
      (n) => n.type === "button" && n.text().includes("Bỏ khoảng 1"),
    );
    assert.ok(removeLastInterval);
    removeLastInterval.props.onClick();
    await view.flush();
    assert.equal(globalThis.document.activeElement?.type, "input");
  } finally {
    view.unmount();
  }
});

test("L8: RubricForm weight summary enforces ExactDecimal syntax, decimal_characters ceiling, and exact BigInt sums", () => {
  const makeCriteria = (weights) =>
    weights.map((weight, index) => ({
      ...SAMPLE_DEFINITION.criteria[0],
      key: `crit_${String(index)}`,
      weight,
    }));

  const extractWeightBadge = (html) => {
    const match =
      /<span\b[^>]*data-slot="cv-badge"[^>]*data-variant="([^"]+)"[^>]*>Tổng trọng số:\s*<span\b[^>]*>([^<]+)<\/span><\/span>/u.exec(
        html,
      );
    assert.ok(match, `missing weight badge in RubricForm HTML: ${html}`);
    return { variant: match[1], text: match[2] };
  };

  // Invalid ExactDecimal strings must NEVER render green 100/100; they render warning "—/100".
  const invalidCases = [
    { label: "leading zero", weights: ["050", "50"], bounds: SAMPLE_BOUNDS },
    { label: "trailing space", weights: ["50 ", "50"], bounds: SAMPLE_BOUNDS },
    { label: "leading space", weights: [" 50", "50"], bounds: SAMPLE_BOUNDS },
    { label: "trailing dot", weights: ["50.", "50"], bounds: SAMPLE_BOUNDS },
    { label: "leading dot", weights: [".5", "99.5"], bounds: SAMPLE_BOUNDS },
    { label: "scientific notation", weights: ["1e2"], bounds: SAMPLE_BOUNDS },
    { label: "leading plus", weights: ["+50", "50"], bounds: SAMPLE_BOUNDS },
    { label: "negative zero", weights: ["-0", "100"], bounds: SAMPLE_BOUNDS },
    { label: "double zero", weights: ["00", "100"], bounds: SAMPLE_BOUNDS },
    {
      label: "exceeds bounds.decimal_characters (13 > 12)",
      weights: ["100.000000000"],
      bounds: SAMPLE_BOUNDS,
    },
  ];

  for (const item of invalidCases) {
    const criteria = makeCriteria(item.weights);
    assert.deepEqual(
      weightTotal(criteria, item.bounds.decimal_characters),
      null,
      `${item.label}: weightTotal must have no total`,
    );

    const html = render(
      h(RubricForm, {
        value: { ...SAMPLE_DEFINITION, criteria },
        change: noop,
        jds: [SAMPLE_JD],
        sources: [SAMPLE_SOURCE],
        bounds: item.bounds,
        disabled: false,
      }),
    );
    const badge = extractWeightBadge(html);
    assert.equal(
      badge.variant,
      "warning",
      `${item.label}: must render warning badge, not success`,
    );
    assert.equal(
      badge.text,
      "—/100",
      `${item.label}: must render —/100, not 100/100`,
    );
    assert.equal(
      html.includes("100/100"),
      false,
      `${item.label}: must never render 100/100`,
    );
    assert.ok(
      html.includes("Trọng số phải là số thập phân chính xác không âm"),
      `${item.label}: must render exact-decimal guidance`,
    );
  }

  // Valid ExactDecimal strings summing to exactly 100 render success "100/100".
  const exactHundredCases = [
    { label: "integers 60 + 40", weights: ["60", "40"] },
    { label: "decimals 0.5 + 99.5", weights: ["0.5", "99.5"] },
    { label: "zero + 100", weights: ["0", "100"] },
    { label: "float-prone 0.1 + 0.2 + 99.7", weights: ["0.1", "0.2", "99.7"] },
    { label: "trailing zeros 0.00 + 100.00", weights: ["0.00", "100.00"] },
  ];

  for (const item of exactHundredCases) {
    const criteria = makeCriteria(item.weights);
    assert.deepEqual(
      weightTotal(criteria, SAMPLE_BOUNDS.decimal_characters),
      "100",
      `${item.label}: weightTotal must be exact 100`,
    );
    const html = render(
      h(RubricForm, {
        value: { ...SAMPLE_DEFINITION, criteria },
        change: noop,
        jds: [SAMPLE_JD],
        sources: [SAMPLE_SOURCE],
        bounds: SAMPLE_BOUNDS,
        disabled: false,
      }),
    );
    const badge = extractWeightBadge(html);
    assert.equal(badge.variant, "success", item.label);
    assert.equal(badge.text, "100/100", item.label);
    assert.equal(
      html.includes("Trọng số phải là số thập phân chính xác không âm"),
      false,
      `${item.label}: valid weights must not show invalid format note`,
    );
  }

  // Valid ExactDecimal strings NOT equal to 100 render warning with exact total (no float rounding!).
  const nonHundredCases = [
    {
      label: "33.333 x 3",
      weights: ["33.333", "33.333", "33.333"],
      bounds: SAMPLE_BOUNDS,
      expectedTotal: "99.999",
    },
    {
      label: "0.1 + 0.2 without float noise",
      weights: ["0.1", "0.2"],
      bounds: SAMPLE_BOUNDS,
      expectedTotal: "0.3",
    },
    {
      label: "99.99999999999999 is strictly not 100",
      weights: ["99.99999999999999", "0"],
      bounds: { ...SAMPLE_BOUNDS, decimal_characters: 20 },
      expectedTotal: "99.99999999999999",
    },
    {
      label: "empty criteria",
      weights: [],
      bounds: SAMPLE_BOUNDS,
      expectedTotal: "0",
    },
  ];

  for (const item of nonHundredCases) {
    const criteria = makeCriteria(item.weights);
    assert.deepEqual(
      weightTotal(criteria, item.bounds.decimal_characters),
      item.expectedTotal,
      item.label,
    );
    const html = render(
      h(RubricForm, {
        value: { ...SAMPLE_DEFINITION, criteria },
        change: noop,
        jds: [SAMPLE_JD],
        sources: [SAMPLE_SOURCE],
        bounds: item.bounds,
        disabled: false,
      }),
    );
    const badge = extractWeightBadge(html);
    assert.equal(badge.variant, "warning", item.label);
    assert.equal(badge.text, `${item.expectedTotal}/100`, item.label);
    assert.equal(
      html.includes("Trọng số phải là số thập phân chính xác không âm"),
      false,
      item.label,
    );
  }
});

test("positionReadinessReason and readyForApplications distinguish missing JD vs missing rubric and share one rule", () => {
  const ready = { authored_requirements: "approved", rubric_id: "rub-1" };
  const absentJd = { authored_requirements: "absent", rubric_id: null };
  const draftJd = { authored_requirements: "draft", rubric_id: null };
  const approvedJdNoRubric = {
    authored_requirements: "approved",
    rubric_id: null,
  };

  assert.equal(positionReadinessReason(ready), null);
  assert.equal(readyForApplications({ readiness: ready }), true);

  for (const state of [absentJd, draftJd]) {
    const reason = positionReadinessReason(state);
    assert.ok(reason);
    assert.ok(reason.includes("Mô tả"));
    assert.equal(readyForApplications({ readiness: state }), false);
  }

  const rubricReason = positionReadinessReason(approvedJdNoRubric);
  assert.ok(rubricReason);
  assert.ok(rubricReason.includes("Tiêu chí"));
  assert.equal(readyForApplications({ readiness: approvedJdNoRubric }), false);
});

test("ScreeningEntry locks Sàng lọc lô with tab guidance while keeping earlier runs", async () => {
  const { ScreeningEntry: HarnessScreeningEntry } = loadTsxModule(
    "apps/desktop/src/screening/entry.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  const calls = [];
  session.client = () => ({
    GET: async (apiPath) => {
      calls.push(apiPath);
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [
            {
              id: "run-old-1",
              title: "Lô tháng 11",
              rubric_version: 1,
              created_at: "2026-11-15T09:00:00Z",
            },
          ],
        },
      };
    },
  });

  // Active position with draft JD: button disabled with Mô tả hint, earlier runs still fetched.
  const draftView = mount(HarnessScreeningEntry, {
    session,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend (mẫu)",
    canIntake: true,
    readiness: { authored_requirements: "draft", rubric_id: null },
  });
  try {
    await draftView.waitFor(() => draftView.text().includes("Lô tháng 11"));
    assert.deepEqual(calls, ["/staff/v1/screening-runs"]);
    const btn = draftView.find(
      (n) => n.type === "button" && n.text().includes("Sàng lọc lô"),
    );
    assert.ok(btn);
    assert.equal(btn.props.disabled, true);
    assert.ok(draftView.text().includes("Mô tả"));
  } finally {
    draftView.unmount();
  }

  // Active position with approved JD but no current rubric: button disabled with Tiêu chí hint.
  calls.length = 0;
  const noRubricView = mount(HarnessScreeningEntry, {
    session,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend (mẫu)",
    canIntake: true,
    readiness: { authored_requirements: "approved", rubric_id: null },
  });
  try {
    await noRubricView.waitFor(() =>
      noRubricView.text().includes("Lô tháng 11"),
    );
    assert.deepEqual(calls, ["/staff/v1/screening-runs"]);
    const btn = noRubricView.find(
      (n) => n.type === "button" && n.text().includes("Sàng lọc lô"),
    );
    assert.ok(btn);
    assert.equal(btn.props.disabled, true);
    assert.ok(noRubricView.text().includes("Tiêu chí"));
  } finally {
    noRubricView.unmount();
  }
});

test("PositionWorkspace Hồ sơ tab shows one info notice and makes no screening or report requests for an archived position", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const archivedPosition = {
    ...SAMPLE_POSITION,
    archived_at: "2026-12-05T10:00:00Z",
  };

  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });
  for (const companyArchived of [false, true]) {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
      "candidate.read",
      "candidate.write",
    ]);
    const requested = [];
    session.client = () => ({
      GET: async (apiPath) => {
        requested.push(apiPath);
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [archivedPosition] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: archivedPosition,
          };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [SAMPLE_JD], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [SAMPLE_SOURCE], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [SAMPLE_RUBRIC],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return {
          response: { ok: false, status: 404 },
          error: { code: "NOT_FOUND", message: "unexpected call" },
        };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: companyArchived,
      appearance: "reference",
      openRequest: { companyId: "comp-1", positionId: archivedPosition.id },
    });
    try {
      await view.waitFor(
        () =>
          view.find((n) => n.props?.role === "tab" && n.text() === "Hồ sơ") !==
            null && !view.text().includes("Đang tải danh sách vị trí"),
      );
      const applicantsTab = view.find(
        (n) => n.props?.role === "tab" && n.text() === "Hồ sơ",
      );
      assert.ok(applicantsTab, "Hồ sơ tab trigger must render");
      const expectedNotice =
        "Vị trí đã lưu trữ nên không sàng lọc và không xem danh sách hồ sơ được.";
      applicantsTab.props.onClick();
      await view.waitFor(() => view.text().includes(expectedNotice));

      const panel = view.find(
        (n) =>
          n.props?.role === "tabpanel" && n.props?.["data-state"] === "active",
      );
      assert.ok(panel, "active Hồ sơ tabpanel must render");
      const text = panel.text();
      assert.ok(text.includes(expectedNotice));
      assert.ok(text.includes("Khôi phục vị trí"));
      if (companyArchived) {
        assert.ok(text.includes("Khôi phục công ty trước"));
      }
      assert.equal(text.includes("Hồ sơ gắn với vị trí"), false);
      assert.equal(
        view.find(
          (n) => n.type === "button" && n.text().includes("Sàng lọc lô"),
        ),
        null,
      );
      assert.equal(
        requested.some(
          (apiPath) =>
            apiPath.includes("screening-runs") || apiPath.includes("reports"),
        ),
        false,
        `must not call screening or reports for archived position: ${JSON.stringify(requested)}`,
      );
    } finally {
      view.unmount();
    }
  }
});

test("RubricEditorBlock blocks only approval when selected JD or cited source is draft, and RubricForm marks current JD", () => {
  const draftJd = { ...SAMPLE_JD, id: "jd-3", version: 3, status: "draft" };
  const oldApprovedJd = {
    ...SAMPLE_JD,
    id: "jd-0",
    version: 1,
    status: "approved",
  };
  const draftSource = {
    ...SAMPLE_SOURCE,
    id: "src-2",
    version: 2,
    status: "draft",
    title: "Tài liệu phỏng vấn",
  };

  assert.equal(
    rubricApprovalBlocker(SAMPLE_DEFINITION, [SAMPLE_JD], [SAMPLE_SOURCE]),
    null,
  );
  // Unloaded historical JD or source IDs are left to the server.
  assert.equal(
    rubricApprovalBlocker(
      {
        ...SAMPLE_DEFINITION,
        jd_id: "jd-unloaded",
        criteria: [
          {
            ...SAMPLE_DEFINITION.criteria[0],
            source_ids: ["src-unloaded"],
          },
        ],
      },
      [draftJd],
      [draftSource],
    ),
    null,
  );
  // Uncited draft source does not block approval.
  assert.equal(
    rubricApprovalBlocker(
      SAMPLE_DEFINITION,
      [SAMPLE_JD],
      [SAMPLE_SOURCE, draftSource],
    ),
    null,
  );

  const jdBlocked = rubricApprovalBlocker(
    { ...SAMPLE_DEFINITION, jd_id: draftJd.id },
    [oldApprovedJd, draftJd],
    [SAMPLE_SOURCE],
  );
  assert.ok(jdBlocked?.includes("JD bản 3"));

  const srcBlocked = rubricApprovalBlocker(
    {
      ...SAMPLE_DEFINITION,
      criteria: [
        { ...SAMPLE_DEFINITION.criteria[0], source_ids: [draftSource.id] },
      ],
    },
    [SAMPLE_JD],
    [SAMPLE_SOURCE, draftSource],
  );
  assert.ok(srcBlocked?.includes("Tài liệu phỏng vấn"));
  assert.ok(srcBlocked?.includes("bản 2"));

  const bothBlocked = rubricApprovalBlocker(
    {
      ...SAMPLE_DEFINITION,
      jd_id: draftJd.id,
      criteria: [
        { ...SAMPLE_DEFINITION.criteria[0], source_ids: [draftSource.id] },
      ],
    },
    [draftJd],
    [draftSource],
  );
  assert.ok(bothBlocked?.includes("JD bản 3"));
  assert.ok(bothBlocked?.includes("Tài liệu phỏng vấn"));

  const blockedHtml = render(
    h(RubricEditorBlock, {
      aiDraft: null,
      definition: { ...SAMPLE_DEFINITION, jd_id: draftJd.id },
      jds: [oldApprovedJd, draftJd],
      sources: [SAMPLE_SOURCE],
      currentJdId: draftJd.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      conflict: false,
      report: null,
      reviewed: [],
      onDefinitionChange: noop,
      onToggleReviewed: noop,
      onSave: noop,
    }),
  );
  assert.match(
    blockedHtml,
    /<button\b(?![^>]*\sdisabled="")[^>]*>Lưu nháp bộ tiêu chí<\/button>/u,
  );
  assert.match(
    blockedHtml,
    /<button\b[^>]*\sdisabled=""[^>]*>Duyệt bộ tiêu chí mới<\/button>/u,
  );
  // Approving the draft makes a new version, and the position only takes applications with a
  // rubric on its current JD: an older approved one is not the way out.
  assert.ok(
    blockedHtml.includes(
      "JD bản 3 còn là bản nháp: ở ô “JD được tham chiếu”, chọn bản ghi “đã duyệt, hiện hành”",
    ),
  );

  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  const formView = mount(HarnessRubricForm, {
    value: SAMPLE_DEFINITION,
    change: noop,
    jds: [oldApprovedJd, SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    currentJdId: SAMPLE_JD.id,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
  });
  try {
    const options = formView
      .findAll((n) => n.props?.role === "option")
      .map((n) => n.text());
    assert.ok(options.includes("JD 2 (đã duyệt, hiện hành)"));
    assert.ok(options.includes("JD 1 (đã duyệt)"));
  } finally {
    formView.unmount();
  }
});

test("rubric problems are told once each, with the criteria they concern by name", () => {
  const { qualityErrors, qualityText } = loadTsxModule(
    "apps/desktop/src/positions/quality.ts",
  );
  const [criterion] = SAMPLE_DEFINITION.criteria;
  const definition = {
    ...SAMPLE_DEFINITION,
    criteria: [
      { ...criterion, key: "python", title: "Lập trình Python" },
      { ...criterion, key: "sql", title: " " },
    ],
  };
  const issue = (code, key, severity = "error") => ({
    id: key ? `${code}:${key}` : code,
    code,
    criterion_key: key,
    field: "criteria",
    severity,
    message: `Nội dung ${code}.`,
  });
  const issues = [
    issue("SOURCE", "python"),
    issue("REVIEW", "python", "warning"),
    issue("SOURCE", "sql"),
    issue("POLICY", null),
  ];
  assert.deepEqual(qualityErrors(issues, definition), [
    { code: "SOURCE", text: "Nội dung SOURCE. (Lập trình Python; sql)" },
    { code: "POLICY", text: "Nội dung POLICY." },
  ]);
  assert.equal(
    qualityText([issues[1]], definition),
    "Nội dung REVIEW. (Lập trình Python)",
  );
});

test("the rubric assistant takes in a source approved after it opened", async () => {
  const { RubricAssistant } = loadTsxModule(
    "apps/desktop/src/positions/rubric-assistant.tsx",
  );
  const { session } = makeSessionAndAccess(["position.write"]);
  const draft = { ...SAMPLE_SOURCE, id: "src-new", status: "draft" };
  const props = (sources) => ({
    session,
    companyId: "comp-1",
    positionId: "pos-1",
    jds: [SAMPLE_JD],
    sources,
    defaultJdId: SAMPLE_JD.id,
    disabled: false,
    onApply: noop,
  });
  const view = mount(RubricAssistant, props([SAMPLE_SOURCE, draft]));
  const ticked = () =>
    view
      .findAll((n) => n.props?.role === "checkbox")
      .map((n) => n.props["aria-checked"]);
  try {
    await view.flush();
    assert.deepEqual(ticked(), [true, false]);
    assert.match(view.text(), /, nháp\)/u);
    view.rerender(props([SAMPLE_SOURCE, { ...draft, status: "approved" }]));
    await view.flush();
    assert.deepEqual(ticked(), [true, true]);
  } finally {
    view.unmount();
  }
});

test("RubricCloneDialog clones newest approved rubric with stripped source_ids, rebound jd_id, and 403 company fallback", async () => {
  const { RubricCloneDialog } = loadTsxModule(
    "apps/desktop/src/positions/rubric-clone-dialog.tsx",
  );
  const approvedV2 = {
    ...SAMPLE_RUBRIC,
    id: "rub-approved-2",
    version: 2,
    status: "approved",
    definition: {
      ...SAMPLE_DEFINITION,
      title: "Mẫu Kỹ sư Backend",
      jd_id: "foreign-jd-1",
      criteria: SAMPLE_DEFINITION.criteria.map((criterion) => ({
        ...criterion,
        source_ids: ["foreign-src-1"],
      })),
    },
  };
  const draftV3 = {
    ...SAMPLE_RUBRIC,
    id: "rub-draft-3",
    version: 3,
    status: "draft",
  };
  const foreignPosition = {
    ...SAMPLE_POSITION,
    id: "pos-other",
    title: "Kỹ sư Backend Senior",
  };

  let companyListForbidden = false;
  const mockSession = {
    ticket: () => ({ generation: 1 }),
    isCurrent: () => true,
    identity: () => ({
      instance_id: "inst-1",
      tenant_id: "ten-1",
      user_id: "user-1",
      session_id: "sess-1",
      role: "admin",
      login_name: "admin",
      expires_at: "2026-12-31T00:00:00Z",
    }),
    context: {
      realmKey: "local",
      mode: "standalone",
      origin: "http://127.0.0.1",
      instanceId: "inst-1",
    },
    client: () => ({
      GET: async (url) => {
        if (url === "/staff/v1/companies") {
          if (companyListForbidden) {
            return {
              response: { ok: false, status: 403 },
              error: {
                code: "COMPANY_FORBIDDEN",
                message: "Không có quyền xem danh sách công ty.",
                field: null,
                action: "none",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: "comp-1",
                  name: "Công ty A",
                  archived_at: null,
                },
              ],
              next_after: null,
              constraints: { name_characters: 120 },
            },
          };
        }
        if (url === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [SAMPLE_POSITION, foreignPosition],
              next_after: null,
              constraints: { title_characters: 120 },
            },
          };
        }
        if (
          url ===
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [draftV3, approvedV2],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        throw new Error(`Unexpected GET ${url}`);
      },
    }),
  };

  let applied = null;
  const view = mount(RubricCloneDialog, {
    session: mockSession,
    defaultCompanyId: "comp-1",
    currentPositionId: SAMPLE_POSITION.id,
    targetJdId: "target-jd-77",
    maxTitleChars: 120,
    onClose: noop,
    onApply: (def) => {
      applied = def;
    },
  });
  try {
    await view.waitFor(() => view.text().includes("Mẫu Kỹ sư Backend"));
    // Current position is excluded; draft v3 is ignored; approved v2 is auto-selected.
    assert.ok(view.text().includes("bản 2"));
    assert.ok(view.text().includes("Nguồn căn cứ của vị trí cũ sẽ được xóa"));

    const applyBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Điền vào biểu mẫu"),
    );
    assert.ok(applyBtn && !applyBtn.props.disabled);
    applyBtn.props.onClick();

    assert.ok(applied);
    assert.equal(applied.jd_id, "target-jd-77");
    assert.equal(applied.title, "Mẫu Kỹ sư Backend (bản sao)");
    assert.ok(
      applied.criteria.every((criterion) => criterion.source_ids.length === 0),
    );
    // Source rubric remains unmutated
    assert.deepEqual(approvedV2.definition.criteria[0].source_ids, [
      "foreign-src-1",
    ]);
  } finally {
    view.unmount();
  }

  // Verify 403 company-list fallback still lets user clone within current company
  companyListForbidden = true;
  const fallbackView = mount(RubricCloneDialog, {
    session: mockSession,
    defaultCompanyId: "comp-1",
    currentPositionId: SAMPLE_POSITION.id,
    targetJdId: "target-jd-88",
    maxTitleChars: 120,
    onClose: noop,
    onApply: noop,
  });
  try {
    await fallbackView.waitFor(() =>
      fallbackView.text().includes("Mẫu Kỹ sư Backend"),
    );
    assert.ok(fallbackView.text().includes("Công ty hiện tại"));
  } finally {
    fallbackView.unmount();
  }
});

test("RubricStartActions & RubricCloneDialog handle archived gating, non-403 errors, pagination failure preservation, truncation + active rubric fetch, and unsaved draft notice", async () => {
  const { RubricStartActions, RubricCloneDialog } = loadTsxModule(
    "apps/desktop/src/positions/rubric-clone-dialog.tsx",
  );
  const baseSession = {
    ticket: () => ({ generation: 1 }),
    isCurrent: () => true,
    identity: () => ({
      instance_id: "inst-1",
      tenant_id: "ten-1",
      user_id: "user-1",
      session_id: "sess-1",
      role: "admin",
      login_name: "admin",
      expires_at: "2026-12-31T00:00:00Z",
    }),
    context: {
      realmKey: "local",
      mode: "standalone",
      origin: "http://127.0.0.1",
      instanceId: "inst-1",
    },
  };

  // 1. canClone=false (e.g. archived company/position) hides clone button completely
  const gatedView = mount(RubricStartActions, {
    session: { ...baseSession, client: () => ({ GET: async () => ({}) }) },
    companyId: "comp-1",
    positionId: "pos-1",
    targetJdId: "",
    canClone: false,
    disabled: true,
    onStartBlankRubric: noop,
    onApplyClone: noop,
  });
  try {
    assert.equal(gatedView.text().includes("Dùng mẫu bộ tiêu chí"), false);
  } finally {
    gatedView.unmount();
  }

  // 2. Non-403 company error (500) must NOT fall back to "Công ty hiện tại"
  const err500Session = {
    ...baseSession,
    client: () => ({
      GET: async (url) => {
        if (url === "/staff/v1/companies") {
          return {
            response: { ok: false, status: 500 },
            error: {
              code: "SERVER_ERROR",
              message: "Lỗi máy chủ công ty.",
              field: null,
              action: "retry_same_key",
            },
          };
        }
        throw new Error(`Unexpected GET ${url}`);
      },
    }),
  };
  const errView = mount(RubricCloneDialog, {
    session: err500Session,
    defaultCompanyId: "comp-1",
    currentPositionId: "pos-1",
    targetJdId: "",
    onClose: noop,
    onApply: noop,
  });
  try {
    await errView.waitFor(() => errView.text().includes("Lỗi máy chủ công ty"));
    assert.equal(errView.text().includes("Công ty hiện tại"), false);
  } finally {
    errView.unmount();
  }

  // 3. loadMoreCompanies/loadMorePositions failures preserve loaded options;
  //    truncated rubric pagination fetches active readiness.rubric_id & shows accurate truncation notice + unsaved warning.
  const activeApprovedV12 = {
    ...SAMPLE_RUBRIC,
    id: "rub-active-12",
    version: 12,
    status: "approved",
    definition: {
      ...SAMPLE_DEFINITION,
      title: "Mẫu hoạt động bản 12",
      jd_id: "foreign-jd-12",
    },
  };
  const posWithActiveRubric = {
    ...SAMPLE_POSITION,
    id: "pos-long-history",
    title: "Vị trí có lịch sử dài",
    readiness: {
      ...SAMPLE_POSITION.readiness,
      rubric_id: activeApprovedV12.id,
    },
  };
  const paginatedSession = {
    ...baseSession,
    client: () => ({
      GET: async (url, opts) => {
        if (url === "/staff/v1/companies") {
          if (opts?.params?.query?.after) {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "UNAVAILABLE",
                message: "Không tải thêm công ty lúc này.",
                field: null,
                action: "retry_same_key",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [{ id: "comp-1", name: "Công ty Một", archived_at: null }],
              next_after: "cursor-comp-2",
              constraints: { name_characters: 120 },
            },
          };
        }
        if (url === "/staff/v1/companies/{company_id}/positions") {
          if (opts?.params?.query?.after) {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "UNAVAILABLE",
                message: "Không tải thêm vị trí lúc này.",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [posWithActiveRubric],
              next_after: "cursor-pos-2",
              constraints: { title_characters: 120 },
            },
          };
        }
        if (
          url ===
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
        ) {
          const afterV = opts?.params?.query?.after_version ?? 0;
          const v = afterV + 1;
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  ...SAMPLE_RUBRIC,
                  id: `rub-draft-${String(v)}`,
                  version: v,
                  status: "draft",
                },
              ],
              next_after_version: v,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        if (
          url ===
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions/{rubric_id}"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: activeApprovedV12,
          };
        }
        throw new Error(`Unexpected GET ${url}`);
      },
    }),
  };

  const truncView = mount(RubricCloneDialog, {
    session: paginatedSession,
    defaultCompanyId: "comp-1",
    currentPositionId: SAMPLE_POSITION.id,
    targetJdId: "jd-target",
    hasUnsavedRubric: true,
    onClose: noop,
    onApply: noop,
  });
  try {
    await truncView.waitFor(() =>
      truncView.text().includes("Mẫu hoạt động bản 12"),
    );
    // Truncation notice says older/longer history accurately and unsaved draft warning is visible
    assert.ok(truncView.text().includes("Lịch sử phiên bản dài hơn giới hạn"));
    assert.ok(truncView.text().includes("thay nội dung đang soạn chưa lưu"));

    // Click "Tải thêm công ty" and verify error shows inline WITHOUT erasing "Công ty Một"
    const moreCompBtn = truncView.find(
      (n) => n.type === "button" && n.text().includes("Tải thêm công ty"),
    );
    assert.ok(moreCompBtn);
    moreCompBtn.props.onClick();
    await truncView.waitFor(() =>
      truncView.text().includes("Không tải thêm công ty lúc này"),
    );
    assert.ok(truncView.text().includes("Công ty Một"));

    // Click "Tải thêm vị trí" and verify error shows inline WITHOUT erasing "Vị trí có lịch sử dài"
    const morePosBtn = truncView.find(
      (n) => n.type === "button" && n.text().includes("Tải thêm vị trí"),
    );
    assert.ok(morePosBtn);
    morePosBtn.props.onClick();
    await truncView.waitFor(() =>
      truncView.text().includes("Không tải thêm vị trí lúc này"),
    );
    assert.ok(truncView.text().includes("Vị trí có lịch sử dài"));
  } finally {
    truncView.unmount();
  }

  // 4. Truncated rubric pagination with NO active rubric_id renders accurate truncation text
  //    instead of falsely claiming the position has no approved rubrics.
  const noActiveRubricSession = {
    ...baseSession,
    client: () => ({
      GET: async (url, opts) => {
        if (url === "/staff/v1/companies") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [{ id: "comp-1", name: "Công ty Một", archived_at: null }],
              next_after: null,
              constraints: { name_characters: 120 },
            },
          };
        }
        if (url === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  ...SAMPLE_POSITION,
                  id: "pos-trunc-empty",
                  title: "Vị trí nhiều bản nháp",
                  readiness: {
                    ...SAMPLE_POSITION.readiness,
                    rubric_id: null,
                  },
                },
              ],
              next_after: null,
              constraints: { title_characters: 120 },
            },
          };
        }
        if (
          url ===
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
        ) {
          const afterV = opts?.params?.query?.after_version ?? 0;
          const v = afterV + 1;
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  ...SAMPLE_RUBRIC,
                  id: `rub-d-${String(v)}`,
                  version: v,
                  status: "draft",
                },
              ],
              next_after_version: v,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        throw new Error(`Unexpected GET ${url}`);
      },
    }),
  };
  const emptyTruncView = mount(RubricCloneDialog, {
    session: noActiveRubricSession,
    defaultCompanyId: "comp-1",
    currentPositionId: SAMPLE_POSITION.id,
    targetJdId: "jd-target",
    onClose: noop,
    onApply: noop,
  });
  try {
    await emptyTruncView.waitFor(() =>
      emptyTruncView
        .text()
        .includes("Chưa thấy bộ tiêu chí đã duyệt trong các trang đã tải"),
    );
    assert.equal(
      emptyTruncView
        .text()
        .includes("Vị trí này chưa có bộ tiêu chí nào đã duyệt"),
      false,
    );
  } finally {
    emptyTruncView.unmount();
  }
});

test("RubricCloneDialog adversarial async races: company A->B->A, position X->Y, zero cross-company rubric fetches, and unmount abort", async () => {
  const { RubricCloneDialog } = loadTsxModule(
    "apps/desktop/src/positions/rubric-clone-dialog.tsx",
  );
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  const posA1 = {
    ...SAMPLE_POSITION,
    id: "pos-a1",
    company_id: "comp-a",
    title: "Vị trí A1",
  };
  const posA2 = {
    ...SAMPLE_POSITION,
    id: "pos-a2",
    company_id: "comp-a",
    title: "Vị trí A2",
  };
  const posB1 = {
    ...SAMPLE_POSITION,
    id: "pos-b1",
    company_id: "comp-b",
    title: "Vị trí B1",
  };
  const rubA1 = {
    ...SAMPLE_RUBRIC,
    id: "rub-a1",
    position_id: "pos-a1",
    version: 1,
    definition: { ...SAMPLE_DEFINITION, title: "Mẫu A1" },
  };
  const rubA2 = {
    ...SAMPLE_RUBRIC,
    id: "rub-a2",
    position_id: "pos-a2",
    version: 2,
    definition: { ...SAMPLE_DEFINITION, title: "Mẫu A2" },
  };
  const rubB1 = {
    ...SAMPLE_RUBRIC,
    id: "rub-b1",
    position_id: "pos-b1",
    version: 1,
    definition: { ...SAMPLE_DEFINITION, title: "Mẫu B1" },
  };

  const posCalls = [];
  const rubCalls = [];
  const crossCompanyRubricCalls = [];
  const session = {
    ticket: () => ({ generation: 1 }),
    isCurrent: () => true,
    identity: () => ({
      instance_id: "inst-1",
      tenant_id: "ten-1",
      user_id: "user-1",
      session_id: "sess-1",
      role: "admin",
      login_name: "admin",
      expires_at: "2026-12-31T00:00:00Z",
    }),
    context: {
      realmKey: "local",
      mode: "standalone",
      origin: "http://127.0.0.1",
      instanceId: "inst-1",
    },
    client: () => ({
      GET: async (url, opts) => {
        if (url === "/staff/v1/companies") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                { id: "comp-a", name: "Công ty A", archived_at: null },
                { id: "comp-b", name: "Công ty B", archived_at: null },
              ],
              next_after: null,
              constraints: { name_characters: 120 },
            },
          };
        }
        if (url === "/staff/v1/companies/{company_id}/positions") {
          const cid = opts.params.path.company_id;
          const d = deferred();
          posCalls.push({ cid, signal: opts.signal, d });
          return d.promise;
        }
        if (
          url ===
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
        ) {
          const { company_id: cid, position_id: pid } = opts.params.path;
          if (
            (cid === "comp-b" && pid.startsWith("pos-a")) ||
            (cid === "comp-a" && pid.startsWith("pos-b"))
          ) {
            crossCompanyRubricCalls.push(`${cid}/${pid}`);
          }
          const d = deferred();
          rubCalls.push({ cid, pid, signal: opts.signal, d });
          return d.promise;
        }
        throw new Error(`Unexpected GET ${url}`);
      },
    }),
  };

  const view = mount(RubricCloneDialog, {
    session,
    defaultCompanyId: "comp-a",
    currentPositionId: "pos-current",
    targetJdId: "jd-target",
    onClose: noop,
    onApply: noop,
  });
  try {
    // Wait until comp-a positions request is in flight (call 0)
    await view.waitFor(() => posCalls.length === 1);
    assert.equal(posCalls[0].cid, "comp-a");

    // Resolve comp-a positions & rubrics once so comp-a has active pos-a1 + rub-a1
    posCalls[0].d.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [posA1, posA2],
        next_after: null,
        constraints: { title_characters: 120 },
      },
    });
    await view.waitFor(() => rubCalls.length === 1);
    rubCalls[0].d.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [rubA1],
        next_after_version: null,
        bounds: SAMPLE_BOUNDS,
      },
    });
    await view.waitFor(() => view.text().includes("Mẫu A1"));

    // Race 1: Switch Company A -> B -> A before B settles
    const optB = view.find(
      (n) => n.props?.role === "option" && n.props["data-value"] === "comp-b",
    );
    const optA = view.find(
      (n) => n.props?.role === "option" && n.props["data-value"] === "comp-a",
    );
    assert.ok(optB && optA);
    optB.props.onClick({});
    await view.waitFor(() => posCalls.length === 2);
    assert.equal(posCalls[1].cid, "comp-b");
    // ZERO cross-company rubric request (comp-b/pos-a1) must ever be fired!
    assert.deepEqual(crossCompanyRubricCalls, []);
    // Old rubric preview must vanish immediately when switching company
    assert.equal(view.text().includes("Mẫu A1"), false);

    // Switch back to Company A before B resolves
    optA.props.onClick({});
    await view.waitFor(() => posCalls.length === 3);
    assert.equal(posCalls[1].signal.aborted, true, "comp-b fetch must abort");
    assert.equal(posCalls[2].cid, "comp-a");

    // Settle B LATE (out-of-order) -> must be ignored
    posCalls[1].d.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [posB1],
        next_after: null,
        constraints: { title_characters: 120 },
      },
    });
    await view.flush();
    assert.equal(view.text().includes("Vị trí B1"), false);

    // Settle final A positions
    posCalls[2].d.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [posA1, posA2],
        next_after: null,
        constraints: { title_characters: 120 },
      },
    });
    await view.waitFor(() => rubCalls.length === 2);
    assert.equal(rubCalls[1].pid, "pos-a1");

    // Race 2: Switch Position A1 -> A2 before A1's rubrics settle
    const optPosA2 = view.find(
      (n) => n.props?.role === "option" && n.props["data-value"] === "pos-a2",
    );
    assert.ok(optPosA2);
    optPosA2.props.onClick({});
    await view.waitFor(() => rubCalls.length === 3);
    assert.equal(rubCalls[1].signal.aborted, true, "pos-a1 rubrics must abort");
    assert.equal(rubCalls[2].pid, "pos-a2");

    // Late A1 rubric response arrives -> must NOT overwrite A2
    rubCalls[1].d.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [rubA1],
        next_after_version: null,
        bounds: SAMPLE_BOUNDS,
      },
    });
    await view.flush();
    assert.equal(view.text().includes("Mẫu A1"), false);

    // Now resolve A2 rubrics -> renders Mẫu A2 cleanly
    rubCalls[2].d.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [rubA2],
        next_after_version: null,
        bounds: SAMPLE_BOUNDS,
      },
    });
    await view.waitFor(() => view.text().includes("Mẫu A2"));
    assert.deepEqual(crossCompanyRubricCalls, []);

    // Switch to B and unmount mid-fetch -> verify signal aborted cleanly
    optB.props.onClick({});
    await view.waitFor(() => posCalls.length === 4);
    const inFlightSignal = posCalls[3].signal;
    assert.equal(inFlightSignal.aborted, false);
    view.unmount();
    assert.equal(inFlightSignal.aborted, true, "unmount must abort fetch");
    // Settling after unmount must not throw or crash
    posCalls[3].d.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [posB1],
        next_after: null,
        constraints: { title_characters: 120 },
      },
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rubB1.id, "rub-b1");
  } finally {
    view.unmount();
  }
});

test("RubricCloneDialog session.isCurrent(ticket) expiry mid-fetch produces zero state updates across all async paths", async () => {
  const { RubricCloneDialog } = loadTsxModule(
    "apps/desktop/src/positions/rubric-clone-dialog.tsx",
  );
  const deferred = () => {
    let resolve;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };

  // Path 1: Expiry during company list
  {
    let current = true;
    const d = deferred();
    const view = mount(RubricCloneDialog, {
      session: {
        ticket: () => ({ generation: 1 }),
        isCurrent: () => current,
        client: () => ({
          GET: async (url) => {
            if (url === "/staff/v1/companies") return d.promise;
            throw new Error(`Unexpected GET ${url}`);
          },
        }),
      },
      defaultCompanyId: "comp-1",
      currentPositionId: "pos-cur",
      targetJdId: "jd-1",
      onClose: noop,
      onApply: noop,
    });
    try {
      await view.flush();
      current = false;
      d.resolve({
        response: { ok: true, status: 200 },
        data: {
          items: [{ id: "comp-1", name: "Công ty Hết Hạn", archived_at: null }],
          next_after: null,
          constraints: { name_characters: 120 },
        },
      });
      await view.flush();
      assert.equal(view.text().includes("Công ty Hết Hạn"), false);
      assert.ok(view.text().includes("Đang tải danh sách công ty"));
    } finally {
      view.unmount();
    }
  }

  // Path 2: Expiry during multi-page rubric load & fetchRubricById & loadMoreCompanies & loadMorePositions
  {
    let current = true;
    const rubPage2 = deferred();
    const moreComp = deferred();
    const morePos = deferred();
    const signals = [];
    const session = {
      ticket: () => ({ generation: 1 }),
      isCurrent: () => current,
      client: () => ({
        GET: async (url, opts) => {
          if (opts?.signal) signals.push(opts.signal);
          if (url === "/staff/v1/companies") {
            if (opts?.params?.query?.after) return moreComp.promise;
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [{ id: "comp-1", name: "Công ty 1", archived_at: null }],
                next_after: "c2",
                constraints: { name_characters: 120 },
              },
            };
          }
          if (url === "/staff/v1/companies/{company_id}/positions") {
            if (opts?.params?.query?.after) return morePos.promise;
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [
                  {
                    ...SAMPLE_POSITION,
                    id: "pos-1",
                    company_id: "comp-1",
                    title: "Vị trí 1",
                  },
                ],
                next_after: "p2",
                constraints: { title_characters: 120 },
              },
            };
          }
          if (
            url ===
            "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
          ) {
            if (opts?.params?.query?.after_version === 1) {
              return rubPage2.promise;
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [{ ...SAMPLE_RUBRIC, id: "r1", version: 1 }],
                next_after_version: 1,
                bounds: SAMPLE_BOUNDS,
              },
            };
          }
          throw new Error(`Unexpected GET ${url}`);
        },
      }),
    };
    const view = mount(RubricCloneDialog, {
      session,
      defaultCompanyId: "comp-1",
      currentPositionId: "pos-cur",
      targetJdId: "jd-1",
      onClose: noop,
      onApply: noop,
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes("Tải thêm công ty") &&
          view.text().includes("Tải thêm vị trí"),
      );
      // Kick off loadMoreCompanies + loadMorePositions while rubPage2 is pending
      view
        .find(
          (n) => n.type === "button" && n.text().includes("Tải thêm công ty"),
        )
        .props.onClick();
      view
        .find(
          (n) => n.type === "button" && n.text().includes("Tải thêm vị trí"),
        )
        .props.onClick();
      await view.flush();

      // Expire session mid-flight
      current = false;
      rubPage2.resolve({
        response: { ok: true, status: 200 },
        data: {
          items: [
            {
              ...SAMPLE_RUBRIC,
              id: "r2",
              version: 2,
              definition: { ...SAMPLE_DEFINITION, title: "Mẫu Hết Hạn" },
            },
          ],
          next_after_version: null,
          bounds: SAMPLE_BOUNDS,
        },
      });
      moreComp.resolve({
        response: { ok: true, status: 200 },
        data: {
          items: [
            { id: "comp-2", name: "Công ty 2 Hết Hạn", archived_at: null },
          ],
          next_after: null,
          constraints: { name_characters: 120 },
        },
      });
      morePos.resolve({
        response: { ok: true, status: 200 },
        data: {
          items: [
            {
              ...SAMPLE_POSITION,
              id: "pos-2",
              company_id: "comp-1",
              title: "Vị trí 2 Hết Hạn",
            },
          ],
          next_after: null,
          constraints: { title_characters: 120 },
        },
      });
      await view.flush();
      assert.equal(view.text().includes("Mẫu Hết Hạn"), false);
      assert.equal(view.text().includes("Công ty 2 Hết Hạn"), false);
      assert.equal(view.text().includes("Vị trí 2 Hết Hạn"), false);
    } finally {
      view.unmount();
    }
    assert.ok(
      signals.some((s) => s.aborted),
      "unmount aborts pending pagination controllers",
    );
  }
});

test("RubricCloneDialog pagination & truncation stress: >5 empty position pages, retry-after-error dedup, activeSourceRubricId present vs failed vs draft", async () => {
  const { RubricCloneDialog } = loadTsxModule(
    "apps/desktop/src/positions/rubric-clone-dialog.tsx",
  );
  const baseSession = {
    ticket: () => ({ generation: 1 }),
    isCurrent: () => true,
  };

  // 1. >5 pages of ONLY currentPositionId -> shows Tải thêm vị trí; click loads page 6 with dedup + retry after error
  let compMoreCalls = 0;
  let posPage6Calls = 0;
  const posReal6 = {
    ...SAMPLE_POSITION,
    id: "pos-page6",
    company_id: "comp-1",
    title: "Vị trí Trang 6",
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: "rub-present-1" },
  };
  let fetchByIdCalls = 0;
  const emptyPagesSession = {
    ...baseSession,
    client: () => ({
      GET: async (url, opts) => {
        if (url === "/staff/v1/companies") {
          const after = opts?.params?.query?.after ?? null;
          if (!after) {
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [{ id: "comp-1", name: "Công ty 1", archived_at: null }],
                next_after: "c2",
                constraints: { name_characters: 120 },
              },
            };
          }
          compMoreCalls += 1;
          if (compMoreCalls === 1) {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "TEMP",
                message: "Lỗi tạm tải thêm công ty.",
                field: null,
                action: "retry_same_key",
              },
            };
          }
          // Retry succeeds with cross-page duplicate comp-1 and intra-page duplicate comp-2
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                { id: "comp-1", name: "Công ty 1", archived_at: null },
                { id: "comp-2", name: "Công ty 2", archived_at: null },
                { id: "comp-2", name: "Công ty 2", archived_at: null },
              ],
              next_after: null,
              constraints: { name_characters: 120 },
            },
          };
        }
        if (url === "/staff/v1/companies/{company_id}/positions") {
          const after = opts?.params?.query?.after ?? null;
          const pageNum = after ? Number(after.replace("p", "")) : 1;
          if (pageNum <= 5) {
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [SAMPLE_POSITION], // ONLY currentPositionId!
                next_after: `p${String(pageNum + 1)}`,
                constraints: { title_characters: 120 },
              },
            };
          }
          posPage6Calls += 1;
          if (posPage6Calls === 1) {
            return {
              response: { ok: false, status: 503 },
              error: { code: "TEMP", message: "Lỗi tạm tải thêm vị trí." },
            };
          }
          // Retry succeeds with intra-page duplicate posReal6 + currentPositionId
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [SAMPLE_POSITION, posReal6, posReal6],
              next_after: null,
              constraints: { title_characters: 120 },
            },
          };
        }
        if (
          url ===
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
        ) {
          const afterV = opts?.params?.query?.after_version ?? 0;
          const v = afterV + 1;
          // Page 1 already includes rub-present-1 (activeSourceRubricId) -> fetchRubricById must NOT be called!
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  ...SAMPLE_RUBRIC,
                  id: v === 1 ? "rub-present-1" : `rub-d-${String(v)}`,
                  version: v,
                  status: v === 1 ? "approved" : "draft",
                  definition: {
                    ...SAMPLE_DEFINITION,
                    title:
                      v === 1 ? "Mẫu đã có sẵn trang 1" : `Nháp ${String(v)}`,
                  },
                },
              ],
              next_after_version: v,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        if (
          url ===
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions/{rubric_id}"
        ) {
          fetchByIdCalls += 1;
          return { response: { ok: true, status: 200 }, data: SAMPLE_RUBRIC };
        }
        throw new Error(`Unexpected GET ${url}`);
      },
    }),
  };

  const view = mount(RubricCloneDialog, {
    session: emptyPagesSession,
    defaultCompanyId: "comp-1",
    currentPositionId: SAMPLE_POSITION.id,
    targetJdId: "jd-1",
    onClose: noop,
    onApply: noop,
  });
  try {
    await view.waitFor(() =>
      view.text().includes("Chưa thấy vị trí khác ở các trang đầu."),
    );
    assert.ok(view.text().includes("Tải thêm vị trí"));

    // Company loadMore: fail first, then retry clears error and deduplicates
    const moreCompBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text().includes("Tải thêm công ty"),
      );
    moreCompBtn().props.onClick();
    await view.waitFor(() => view.text().includes("Lỗi tạm tải thêm công ty."));
    moreCompBtn().props.onClick();
    await view.waitFor(() => view.text().includes("Công ty 2"));
    assert.equal(view.text().includes("Lỗi tạm tải thêm công ty."), false);
    const compOptions = view
      .findAll(
        (n) =>
          n.props?.role === "option" &&
          String(n.props["data-value"]).startsWith("comp-"),
      )
      .map((n) => n.props["data-value"]);
    assert.deepEqual(compOptions, ["comp-1", "comp-2"]);

    // Position loadMore: fail first, then retry clears error, deduplicates, auto-selects pos-page6, loads truncated rubrics without extra fetchRubricById
    const morePosBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text().includes("Tải thêm vị trí"),
      );
    morePosBtn().props.onClick();
    await view.waitFor(() => view.text().includes("Lỗi tạm tải thêm vị trí."));
    morePosBtn().props.onClick();
    await view.waitFor(() => view.text().includes("Mẫu đã có sẵn trang 1"));
    assert.equal(view.text().includes("Lỗi tạm tải thêm vị trí."), false);
    assert.equal(
      fetchByIdCalls,
      0,
      "must not call fetchRubricById when activeSourceRubricId is already in collected pages",
    );
    const posOptions = view
      .findAll(
        (n) =>
          n.props?.role === "option" &&
          String(n.props["data-value"]).startsWith("pos-"),
      )
      .map((n) => n.props["data-value"]);
    assert.deepEqual(posOptions, ["pos-page6"]);
  } finally {
    view.unmount();
  }

  // 2. Truncated rubric history where fetchRubricById fails OR returns a draft
  for (const mode of ["fail", "draft"]) {
    const sess = {
      ...baseSession,
      client: () => ({
        GET: async (url, opts) => {
          if (url === "/staff/v1/companies") {
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [{ id: "comp-1", name: "Công ty 1", archived_at: null }],
                next_after: null,
                constraints: { name_characters: 120 },
              },
            };
          }
          if (url === "/staff/v1/companies/{company_id}/positions") {
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [
                  {
                    ...SAMPLE_POSITION,
                    id: "pos-t",
                    company_id: "comp-1",
                    title: "Vị trí T",
                    readiness: {
                      ...SAMPLE_POSITION.readiness,
                      rubric_id: "rub-99",
                    },
                  },
                ],
                next_after: null,
                constraints: { title_characters: 120 },
              },
            };
          }
          if (
            url ===
            "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
          ) {
            const v = (opts?.params?.query?.after_version ?? 0) + 1;
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [
                  {
                    ...SAMPLE_RUBRIC,
                    id: `rub-v${String(v)}`,
                    version: v,
                    status: v === 1 ? "approved" : "draft",
                    definition: {
                      ...SAMPLE_DEFINITION,
                      title: `Mẫu trang 1 (${mode})`,
                    },
                  },
                ],
                next_after_version: v,
                bounds: SAMPLE_BOUNDS,
              },
            };
          }
          if (
            url ===
            "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions/{rubric_id}"
          ) {
            if (mode === "fail") {
              return {
                response: { ok: false, status: 404 },
                error: { code: "RUBRIC_NOT_FOUND", message: "Không tìm thấy." },
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                ...SAMPLE_RUBRIC,
                id: "rub-99",
                version: 99,
                status: "draft",
                definition: { ...SAMPLE_DEFINITION, title: "Bản nháp 99" },
              },
            };
          }
          throw new Error(`Unexpected GET ${url}`);
        },
      }),
    };
    const v = mount(RubricCloneDialog, {
      session: sess,
      defaultCompanyId: "comp-1",
      currentPositionId: SAMPLE_POSITION.id,
      targetJdId: "jd-1",
      onClose: noop,
      onApply: noop,
    });
    try {
      await v.waitFor(() => v.text().includes(`Mẫu trang 1 (${mode})`));
      assert.equal(v.text().includes("Bản nháp 99"), false);
      assert.ok(v.text().includes("Lịch sử phiên bản dài hơn giới hạn"));
    } finally {
      v.unmount();
    }
  }
});

test("usePositionDraft applyClonedRubric, RubricEditorBlock integration (approved/draft/empty JD), and bounds/disabled/focus lifecycle gating", async () => {
  const { usePositionDraft } = loadTsxModule(
    "apps/desktop/src/positions/use-position-draft.ts",
  );
  const { cloneApprovedRubric } = loadTsxModule(
    "apps/desktop/src/positions/rubric-clone.ts",
  );
  const { RubricStartActions } = loadTsxModule(
    "apps/desktop/src/positions/rubric-clone-dialog.tsx",
  );
  const { PositionAuthoringView } = loadTsxModule(
    "apps/desktop/src/positions/authoring-view.tsx",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);

  // 1. usePositionDraft: applyClonedRubric sets rubricEditor=true, rubricDirty=true, dirty=true (both 0 rubrics & existing saved rubrics)
  let captured = null;
  function DraftProbe({ rubrics }) {
    captured = usePositionDraft({
      session,
      authority: "auth-1",
      scopeKey: "scope-1",
      store: new Map(),
      initial: undefined,
      selected: SAMPLE_POSITION.id,
      position: SAMPLE_POSITION,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      rubrics,
    });
    return null;
  }

  for (const existingRubrics of [[], [SAMPLE_RUBRIC]]) {
    const view = mount(DraftProbe, { rubrics: existingRubrics });
    try {
      assert.equal(captured.rubricEditor, false);
      assert.equal(captured.rubricDirty, false);
      assert.equal(captured.dirty, false);

      const cloned = cloneApprovedRubric(SAMPLE_DEFINITION, {
        targetJdId: SAMPLE_JD.id,
        maxTitleChars: SAMPLE_BOUNDS.text_characters,
      });
      captured.applyClonedRubric(cloned);
      await view.flush();

      assert.equal(captured.rubricEditor, true);
      assert.equal(captured.aiDraft, null);
      assert.equal(captured.report, null);
      assert.deepEqual(captured.reviewed, []);
      assert.equal(captured.definitionBase, existingRubrics.at(-1)?.id ?? null);
      assert.equal(captured.rubricDirty, true);
      assert.equal(captured.dirty, true);
      assert.equal(captured.definition.jd_id, SAMPLE_JD.id);
      assert.ok(
        captured.definition.criteria.every((c) => c.source_ids.length === 0),
      );
    } finally {
      view.unmount();
    }
  }

  // 2. Render RubricEditorBlock with cloned definition for approved JD, draft JD, and "" targetJdId
  const draftJd = { ...SAMPLE_JD, id: "jd-draft", version: 3, status: "draft" };
  for (const scenario of [
    {
      targetJdId: SAMPLE_JD.id,
      jds: [SAMPLE_JD],
      expectApproveDisabled: false,
    },
    {
      targetJdId: draftJd.id,
      jds: [SAMPLE_JD, draftJd],
      expectApproveDisabled: true,
    },
    {
      targetJdId: "",
      jds: [],
      expectApproveDisabled: false,
    },
  ]) {
    const cloned = cloneApprovedRubric(SAMPLE_DEFINITION, {
      targetJdId: scenario.targetJdId,
      maxTitleChars: SAMPLE_BOUNDS.text_characters,
    });
    const html = render(
      h(RubricEditorBlock, {
        aiDraft: null,
        definition: cloned,
        jds: scenario.jds,
        sources: [SAMPLE_SOURCE],
        currentJdId: scenario.targetJdId || null,
        bounds: SAMPLE_BOUNDS,
        disabled: false,
        conflict: false,
        report: null,
        reviewed: [],
        onDefinitionChange: noop,
        onToggleReviewed: noop,
        onSave: noop,
      }),
    );
    assert.equal(
      html.includes("Bản nháp do AI đề xuất — cần duyệt"),
      false,
      "cloned rubric must not wear the AI draft banner",
    );
    assert.ok(html.includes("Bộ tiêu chí Backend v1 (bản sao)"));
    assert.match(
      html,
      /<button\b(?![^>]*\sdisabled="")[^>]*>Lưu nháp bộ tiêu chí<\/button>/u,
    );
    if (scenario.expectApproveDisabled) {
      assert.match(
        html,
        /<button\b[^>]*\sdisabled=""[^>]*>Duyệt bộ tiêu chí mới<\/button>/u,
      );
    } else {
      assert.match(
        html,
        /<button\b(?![^>]*\sdisabled="")[^>]*>Duyệt bộ tiêu chí mới<\/button>/u,
      );
    }
  }

  // 3. PositionAuthoringView disables RubricStartActions when bounds===null, rubricAfter!==null, or conflict===true
  const authoringBase = {
    session,
    companyId: "comp-1",
    archived: false,
    canRead: true,
    canQuickCreate: true,
    canWrite: true,
    selected: SAMPLE_POSITION.id,
    page: SAMPLE_PAGE,
    position: SAMPLE_POSITION,
    jds: [SAMPLE_JD],
    jdAfter: null,
    sources: [SAMPLE_SOURCE],
    sourceAfter: null,
    rubrics: [SAMPLE_RUBRIC],
    rubricAfter: null,
    bounds: SAMPLE_BOUNDS,
    after: null,
    search: "",
    includeArchived: false,
    loading: false,
    busy: false,
    uncertain: false,
    disabled: false,
    dirty: false,
    rubricDirty: false,
    defaultJdId: SAMPLE_JD.id,
    conflict: false,
    restoreConflict: false,
    message: "",
    successMessage: "",
    title: "",
    jdContent: "",
    jdSource: "",
    referenceDate: "",
    sourceDraft: { title: "", content: "", provenance: "", license: "" },
    sourceBase: null,
    definition: SAMPLE_DEFINITION,
    report: null,
    reviewed: [],
    rubricEditor: false,
    aiDraft: null,
    archiveAsked: false,
    quickRunPending: false,
    deferredQuickNoticeView: null,
    quickProgressNotice: null,
    quickTriggerRef: { current: null },
    creationFormRef: { current: null },
    authoringPositionHeadingRef: { current: null },
    onOpenQuickCreate: noop,
    onRetryUncertain: noop,
    onRefresh: noop,
    onReapplyConflict: noop,
    onTitleChange: noop,
    onSubmitCreate: noop,
    onSearchChange: noop,
    onSearchSubmit: noop,
    onIncludeArchivedChange: noop,
    onChoose: noop,
    onFirstPage: noop,
    onNextPage: noop,
    onSubmitRename: noop,
    onAskRestore: noop,
    onSetArchiveAsked: noop,
    onSubmitArchive: noop,
    onUseJd: noop,
    onMore: noop,
    onJdContentChange: noop,
    onJdSourceChange: noop,
    onReferenceDateChange: noop,
    onRequestSaveJd: noop,
    onUseSource: noop,
    onSourceDraftChange: noop,
    onSubmitSource: noop,
    onUseRubric: noop,
    onStartBlankRubric: noop,
    onApplyAiDraft: noop,
    onApplyClonedRubric: noop,
    onDefinitionChange: noop,
    onToggleReviewed: noop,
    onSubmitRubric: noop,
  };

  for (const patch of [
    { bounds: null },
    { rubricAfter: 1 },
    { disabled: true, conflict: true },
  ]) {
    const view = mount(PositionAuthoringView, { ...authoringBase, ...patch });
    try {
      const cloneBtn = view.find(
        (n) => n.type === "button" && n.text().includes("Dùng mẫu bộ tiêu chí"),
      );
      assert.ok(
        cloneBtn,
        `clone button should exist for ${JSON.stringify(patch)}`,
      );
      assert.equal(
        cloneBtn.props.disabled,
        true,
        `clone button must be disabled for ${JSON.stringify(patch)}`,
      );
    } finally {
      view.unmount();
    }
  }

  for (const hidePatch of [
    { archived: true },
    { position: { ...SAMPLE_POSITION, archived_at: "2026-12-01T00:00:00Z" } },
    { canWrite: false },
  ]) {
    const view = mount(PositionAuthoringView, {
      ...authoringBase,
      ...hidePatch,
    });
    try {
      assert.equal(
        view.text().includes("Dùng mẫu bộ tiêu chí"),
        false,
        `clone button must be hidden for ${JSON.stringify(hidePatch)}`,
      );
    } finally {
      view.unmount();
    }
  }

  // 4. RubricStartActions: disabled flipping false->true closes open dialog & aborts in-flight fetch; closing restores focus to opener
  let inflightSignal = null;
  const hangingSession = {
    ticket: () => ({ generation: 1 }),
    isCurrent: () => true,
    client: () => ({
      GET: async (_url, opts) => {
        inflightSignal = opts?.signal ?? null;
        return new Promise(() => {});
      },
    }),
  };
  const startProps = (disabled) => ({
    session: hangingSession,
    companyId: "comp-1",
    positionId: "pos-1",
    targetJdId: "jd-1",
    maxTitleChars: 120,
    canClone: true,
    disabled,
    onStartBlankRubric: noop,
    onApplyClone: noop,
  });
  const startView = mount(RubricStartActions, startProps(false));
  try {
    const triggerBtn = startView.find(
      (n) => n.type === "button" && n.text().includes("Dùng mẫu bộ tiêu chí"),
    );
    triggerBtn.focus();
    triggerBtn.props.onClick();
    await startView.waitFor(() =>
      startView.text().includes("Dùng mẫu bộ tiêu chí đã duyệt"),
    );
    assert.ok(inflightSignal && !inflightSignal.aborted);

    // Close via Đóng button -> focus returns to trigger button
    const closeBtn = startView.find(
      (n) => n.type === "button" && n.text() === "Đóng",
    );
    assert.ok(closeBtn);
    triggerBtn.focused = false;
    closeBtn.props.onClick();
    await startView.flush();
    assert.equal(inflightSignal.aborted, true);
    assert.equal(
      triggerBtn.focused,
      true,
      "onCloseAutoFocus must return focus",
    );

    // Re-open and flip disabled false -> true -> dialog unmounts & aborts
    inflightSignal = null;
    triggerBtn.props.onClick();
    await startView.waitFor(() =>
      startView.text().includes("Dùng mẫu bộ tiêu chí đã duyệt"),
    );
    assert.ok(inflightSignal && !inflightSignal.aborted);
    startView.rerender(startProps(true));
    await startView.flush();
    assert.equal(
      startView.text().includes("Dùng mẫu bộ tiêu chí đã duyệt"),
      false,
    );
    assert.equal(inflightSignal.aborted, true);
  } finally {
    startView.unmount();
  }
});
