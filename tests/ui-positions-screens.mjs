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
};

globalThis.__CLIENT_CONFIGURATION__ = TEST_CONFIG;
globalThis.window ??= Object.assign(new EventTarget(), {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
});

const { UIProvider } = await import("@cv/ui");
const { MemorySessionState } = await import("@cv/api-client/session");
const { FoldButton } = await import("../apps/desktop/src/fold-button.tsx");
const { PositionWorkspace } =
  await import("../apps/desktop/src/positions/workspace.tsx");
const { positionNextStep, positionReadinessReason, readyForApplications } =
  await import("../apps/desktop/src/positions/readiness.ts");
const { LivePositionDetails } =
  await import("../apps/desktop/src/positions/reference-details.tsx");
const { DEFAULT_EVIDENCE_REQUIREMENT } =
  await import("../apps/desktop/src/positions/rubric-criterion.tsx");
const { criterionGaps } =
  await import("../apps/desktop/src/positions/rubric-criterion-row.tsx");
const { formatDurationRange } =
  await import("../apps/desktop/src/positions/rubric-duration.tsx");
const { RubricForm } =
  await import("../apps/desktop/src/positions/rubric-form.tsx");
const {
  DEFAULT_ENGINE,
  DEFAULT_POLICY,
  bandedPolicy,
  initialCutoffs,
  policySentence,
} = await import("../apps/desktop/src/positions/rubric-policy.ts");
const { RubricBar } =
  await import("../apps/desktop/src/positions/rubric-bar.tsx");
const { rubricProblems } =
  await import("../apps/desktop/src/positions/rubric-problems.ts");
const { weightTotal } =
  await import("../apps/desktop/src/positions/rubric-weights.ts");
const { RubricHistoryDetails } =
  await import("../apps/desktop/src/positions/rubric-history.tsx");
const { RubricEditorBlock, rubricApprovalBlocker, rubricSourceBlocksApproval } =
  await import("../apps/desktop/src/positions/rubric-panel.tsx");
const { RubricAssistant } =
  await import("../apps/desktop/src/positions/rubric-assistant.tsx");
const { QuickPositionDialog } =
  await import("../apps/desktop/src/positions/quick-create.tsx");
const { useRubricRows } =
  await import("../apps/desktop/src/positions/use-rubric-rows.ts");
const { blankDefinition } =
  await import("../apps/desktop/src/positions/workspace-store.ts");

function render(element) {
  return renderToStaticMarkup(h(UIProvider, { persist: false }, element));
}

function FormWithRows(props) {
  const rows = useRubricRows(props.value.criteria.length);
  return h(RubricForm, {
    cutoffs: initialCutoffs(props.value.policy),
    onCutoffsChange: noop,
    ...props,
    rows,
  });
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
  source_limit: 32,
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

test("PositionWorkspace combines company name, Tất cả vị trí, and Tạo vị trí into one header row and enforces permissions", () => {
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
      companyHeader,
      onOpenIntake: noop,
    }),
  );
  assert.ok(referenceHtml.includes('data-cv-screen=""'));
  assert.ok(referenceHtml.includes('role="region"'));
  assert.ok(referenceHtml.includes('aria-label="Vị trí và tiêu chí đánh giá"'));
  const headerSection =
    referenceHtml.match(/<section\b[^>]*>[\s\S]*?<\/section>/u)?.[0] ?? "";
  assert.ok(headerSection.includes("Công ty Mẫu Alpha"));
  assert.ok(headerSection.includes("Tất cả vị trí"));
  const createButtons = [
    ...headerSection.matchAll(
      /<button\b[^>]*>((?:(?!<\/button>)[\s\S])*)<\/button>/gu,
    ),
  ].filter((match) => match[1].trim() === "Tạo vị trí");
  assert.equal(createButtons.length, 1);
  assert.equal(referenceHtml.includes("Tạo vị trí nhanh"), false);
  assert.equal(referenceHtml.includes("Tạo vị trí mới"), false);
  assert.equal(referenceHtml.includes("Tên vị trí mới"), false);

  // Read-only user without position.write sees no Tạo vị trí button.
  const readOnly = makeSessionAndAccess(["position.read"]);
  const readOnlyHtml = render(
    h(PositionWorkspace, {
      session: readOnly.session,
      access: readOnly.access,
      companyId: "comp-1",
      archived: false,
      companyHeader: { ...companyHeader, readOnly: true },
      onOpenIntake: noop,
    }),
  );
  const readOnlyHeader =
    readOnlyHtml.match(/<section\b[^>]*>[\s\S]*?<\/section>/u)?.[0] ?? "";
  const readOnlyCreateButtons = [
    ...readOnlyHeader.matchAll(
      /<button\b[^>]*>((?:(?!<\/button>)[\s\S])*)<\/button>/gu,
    ),
  ].filter((match) => match[1].trim() === "Tạo vị trí");
  assert.equal(readOnlyCreateButtons.length, 0);
  assert.equal(readOnlyHtml.includes("Tạo vị trí nhanh"), false);
  assert.equal(readOnlyHtml.includes("Tạo vị trí mới"), false);

  // Denied user with companyHeader still gets company name + Tất cả vị trí, never Tạo vị trí.
  const denied = makeSessionAndAccess(["company.read"]);
  const deniedHtml = render(
    h(PositionWorkspace, {
      session: denied.session,
      access: denied.access,
      companyId: "comp-1",
      archived: false,
      companyHeader: { ...companyHeader, readOnly: true },
      onOpenIntake: noop,
    }),
  );
  assert.ok(deniedHtml.includes('data-cv-screen=""'));
  assert.ok(deniedHtml.includes("Công ty Mẫu Alpha"));
  assert.ok(deniedHtml.includes("Tất cả vị trí"));
  assert.ok(deniedHtml.includes("Chưa có quyền xem vị trí tuyển dụng"));
  assert.equal(deniedHtml.includes("Tạo vị trí"), false);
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
    dirty: false,
    applicants: h("div", null, "Ứng viên mẫu"),
    onSearch: noop,
    onSelect: noop,
    onNextPage: noop,
    onFirstPage: noop,
    hasPreviousPage: false,
    includeArchived: false,
    onArchived: noop,
    onRefresh: noop,
    onRename: noop,
    onArchive: noop,
    onRestore: noop,
  };

  const detailHtml = render(h(LivePositionDetails, baseProps));
  assert.equal(detailHtml.includes("Tạo vị trí mới"), false);
  assert.ok(detailHtml.includes('data-position-detail-heading=""'));
  assert.ok(detailHtml.includes("Kỹ sư Backend (mẫu)"));
  assert.ok(detailHtml.includes("Nhận được CV"));
  // One page of positions needs no pager.
  assert.equal(detailHtml.includes("Trang tiếp"), false);
  const longListHtml = render(
    h(LivePositionDetails, {
      ...baseProps,
      page: { ...SAMPLE_PAGE, next_after: SAMPLE_PAGE.items[0].id },
    }),
  );
  assert.ok(longListHtml.includes("Trang tiếp"));
  assert.equal(detailHtml.includes("Đang hoạt động"), false);
  assert.equal(detailHtml.includes("Đã có bộ tiêu chí hiện hành"), false);
  assert.equal(detailHtml.includes("Phiên bản 3"), false);
  assert.ok(detailHtml.includes("Sửa tên"));
  assert.ok(detailHtml.includes("Lưu trữ vị trí"));
  assert.ok(detailHtml.includes("Mô tả"));
  assert.equal(
    /<button\b[^>]*role="tab"[^>]*>Nguồn<\/button>/u.test(detailHtml),
    false,
    "N1: 'Nguồn' tab must be removed",
  );
  assert.ok(detailHtml.includes("Tiêu chí"));
  assert.ok(detailHtml.includes("Hồ sơ"));
  assert.ok(detailHtml.includes("Bộ tiêu chí chưa phải kết quả đánh giá."));

  // N1: empty JD source and reference_date omit both metadata rows in Mô tả.
  const emptyMetaHtml = render(
    h(LivePositionDetails, {
      ...baseProps,
      jds: [{ ...SAMPLE_JD, source: null, reference_date: null }],
    }),
  );
  assert.equal(emptyMetaHtml.includes("<dl"), false);
  assert.equal(
    emptyMetaHtml.includes("Tính số năm kinh nghiệm đến ngày"),
    false,
  );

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
  assert.ok(archivedHtml.includes("Đã lưu trữ"));
  assert.equal(archivedHtml.includes("Còn:"), false);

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
    h(FormWithRows, {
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
  assert.ok(rubricHtml.includes('aria-label="Cách tính điểm"'));
  assert.ok(rubricHtml.includes("Kinh nghiệm Python"));
  assert.ok(rubricHtml.includes("Thêm tiêu chí"));

  const assistantHtml = render(
    h(RubricAssistant, {
      session,
      companyId: "comp-1",
      positionId: "pos-1",
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      defaultJdId: "jd-1",
      disabled: false,
      onApply: () => true,
    }),
  );
  assert.ok(assistantHtml.includes("Trợ lý AI soạn bộ tiêu chí"));
  assert.ok(assistantHtml.includes('role="status" aria-live="polite"'));
  assert.ok(assistantHtml.includes("Để AI soạn"));
  assert.ok(assistantHtml.includes("Soạn bộ tiêu chí theo mô tả công việc."));
  assert.ok(assistantHtml.includes("Bắt đầu cuộc trao đổi mới"));
  assert.equal(
    assistantHtml.includes('data-fold="assistant-sources"'),
    false,
    "N1: source choice fold stays hidden when fewer than 2 approved sources exist",
  );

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

const UNTOUCHED_LOGIC_TS = new Set([
  "positions/quick-create-flow.ts",
  "positions/assistant-status.ts",
]);

function part4aFiles() {
  const files = [];
  for (const dir of ["positions"]) {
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

test("RubricForm gives each criterion action a distinct accessible name and restores focus after deleting criteria or intervals", async () => {
  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  const { useRubricRows: harnessUseRubricRows } = loadTsxModule(
    "apps/desktop/src/positions/use-rubric-rows.ts",
  );
  function HarnessWrapper() {
    const [def, setDef] = HarnessReact.useState(SAMPLE_DEFINITION);
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(SAMPLE_DEFINITION.policy),
    );
    const rows = harnessUseRubricRows(def.criteria.length);
    return HarnessReact.createElement(HarnessRubricForm, {
      value: def,
      change: setDef,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      rows,
      cutoffs,
      onCutoffsChange: setCutoffs,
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

  const barWeight = (criteria, bounds) => {
    const html = render(
      h(RubricBar, {
        total: weightTotal(criteria, bounds.decimal_characters),
        disabled: false,
        conflict: false,
        sendBlocker: null,
        approvalBlocker: null,
        onSave: noop,
      }),
    );
    const match =
      /<span\b[^>]*data-slot="cv-badge"[^>]*data-variant="([^"]+)"[^>]*>Tổng trọng số:\s*<span\b[^>]*>([^<]+)<\/span><\/span>/u.exec(
        html,
      );
    assert.ok(match, `missing weight badge in RubricBar HTML: ${html}`);
    return { variant: match[1], text: match[2] };
  };

  // Invalid ExactDecimal strings must NEVER render green 100/100; they render warning "—/100".
  const invalidCases = [
    { label: "leading zero", weights: ["050", "50"], bounds: SAMPLE_BOUNDS },
    { label: "trailing comma", weights: ["30,", "70"], bounds: SAMPLE_BOUNDS },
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
      h(FormWithRows, {
        value: { ...SAMPLE_DEFINITION, criteria },
        change: noop,
        jds: [SAMPLE_JD],
        sources: [SAMPLE_SOURCE],
        bounds: item.bounds,
        disabled: false,
      }),
    );
    const badge = barWeight(criteria, item.bounds);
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
    assert.ok(
      html.includes(
        "Có tiêu chí chưa nhập đúng trọng số. Nhập số như 30 hoặc 30,5.",
      ),
      `${item.label}: must render exact-decimal guidance`,
    );
  }

  // Valid ExactDecimal strings summing to exactly 100 render success "100/100".
  const exactHundredCases = [
    { label: "integers 60 + 40", weights: ["60", "40"] },
    { label: "decimals 0.5 + 99.5", weights: ["0.5", "99.5"] },
    { label: "decimal comma 30,5 + 69.5", weights: ["30,5", "69.5"] },
    { label: "trimmed spaces 50 + 50", weights: [" 50", "50 "] },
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
      h(FormWithRows, {
        value: { ...SAMPLE_DEFINITION, criteria },
        change: noop,
        jds: [SAMPLE_JD],
        sources: [SAMPLE_SOURCE],
        bounds: SAMPLE_BOUNDS,
        disabled: false,
      }),
    );
    const badge = barWeight(criteria, SAMPLE_BOUNDS);
    assert.equal(badge.variant, "success", item.label);
    assert.equal(badge.text, "100/100", item.label);
    assert.equal(
      html.includes(
        "Có tiêu chí chưa nhập đúng trọng số. Nhập số như 30 hoặc 30,5.",
      ),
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
      h(FormWithRows, {
        value: { ...SAMPLE_DEFINITION, criteria },
        change: noop,
        jds: [SAMPLE_JD],
        sources: [SAMPLE_SOURCE],
        bounds: item.bounds,
        disabled: false,
      }),
    );
    const badge = barWeight(criteria, item.bounds);
    assert.equal(badge.variant, "warning", item.label);
    assert.equal(badge.text, `${item.expectedTotal}/100`, item.label);
    assert.equal(
      html.includes(
        "Có tiêu chí chưa nhập đúng trọng số. Nhập số như 30 hoặc 30,5.",
      ),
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
      openRequest: { companyId: "comp-1", positionId: archivedPosition.id },
      onOpenIntake: noop,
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
        view.find((n) => n.type === "button" && n.text().includes("Nạp CV")),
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

test("RubricEditorBlock blocks only approval when selected JD or cited source is draft, and RubricForm marks current JD", async () => {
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
  assert.equal(
    jdBlocked,
    "JD bản 3 còn là bản nháp: duyệt JD ở thẻ Mô tả, hoặc mở “Nâng cao” và chọn JD “đã duyệt, hiện hành”.",
  );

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
  assert.equal(
    srcBlocked,
    "Nguồn “Tài liệu phỏng vấn” (bản 2) còn là bản nháp: mở từng tiêu chí, mở mục “Nâng cao”, bỏ chọn bản này và chọn bản đã duyệt (chưa có thì duyệt nguồn ở mục “Nâng cao: nguồn tham khảo” ở tab Tiêu chí trước).",
  );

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
      cutoffs: initialCutoffs(SAMPLE_DEFINITION.policy),
      jds: [oldApprovedJd, draftJd],
      sources: [SAMPLE_SOURCE],
      currentJdId: draftJd.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      conflict: false,
      report: null,
      reviewed: [],
      onDefinitionChange: noop,
      onCutoffsChange: noop,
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
      "JD bản 3 còn là bản nháp: duyệt JD ở thẻ Mô tả, hoặc mở “Nâng cao” và chọn JD “đã duyệt, hiện hành”.",
    ),
  );

  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  const { useRubricRows: harnessUseRubricRows } = loadTsxModule(
    "apps/desktop/src/positions/use-rubric-rows.ts",
  );
  function JdFormWrapper() {
    const rows = harnessUseRubricRows(SAMPLE_DEFINITION.criteria.length);
    return HarnessReact.createElement(HarnessRubricForm, {
      value: SAMPLE_DEFINITION,
      change: noop,
      jds: [oldApprovedJd, SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      currentJdId: SAMPLE_JD.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      rows,
      cutoffs: initialCutoffs(SAMPLE_DEFINITION.policy),
      onCutoffsChange: noop,
    });
  }
  const formView = mount(JdFormWrapper, {});
  try {
    assert.ok(formView.text().includes("Theo JD bản 2 (đang dùng)"));
    const advancedBtn = formView.find(
      (n) =>
        n.type === "button" && n.props?.["data-fold"] === "rubric-advanced",
    );
    assert.ok(advancedBtn);
    advancedBtn.props.onClick();
    await formView.flush();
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
  const { qualityErrors, qualityWarnings } = loadTsxModule(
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
    {
      code: "SOURCE",
      text: "Nội dung SOURCE.",
      criteria: [
        { index: 0, name: "Lập trình Python" },
        { index: 1, name: "Tiêu chí 2" },
      ],
    },
    { code: "POLICY", text: "Nội dung POLICY.", criteria: [] },
  ]);
  assert.deepEqual(qualityWarnings(issues, definition), [
    {
      code: "REVIEW",
      ids: ["REVIEW:python"],
      text: "Nội dung REVIEW. (Lập trình Python)",
      criteria: [{ index: 0, name: "Lập trình Python" }],
    },
  ]);
});

test("N1: rubric assistant hides source checkboxes for 0-1 approved sources and folds them under Nâng cao when 2+ approved sources exist", async () => {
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
    onApply: () => true,
  });
  const view = mount(RubricAssistant, props([SAMPLE_SOURCE, draft]));
  const ticked = () =>
    view
      .findAll((n) => n.props?.role === "checkbox")
      .map((n) => n.props["aria-checked"]);
  try {
    await view.flush();
    assert.equal(
      view.find((n) => n.props?.["data-fold"] === "assistant-sources"),
      null,
      "only one approved source: source choice fold is hidden",
    );
    assert.deepEqual(ticked(), []);

    // Once a second source is approved, the Nâng cao fold appears closed with both checked.
    view.rerender(props([SAMPLE_SOURCE, { ...draft, status: "approved" }]));
    await view.flush();
    const fold = view.find(
      (n) => n.props?.["data-fold"] === "assistant-sources",
    );
    assert.ok(fold);
    assert.equal(fold.props["aria-expanded"], false);
    fold.props.onClick();
    await view.flush();
    assert.deepEqual(ticked(), [true, true]);
  } finally {
    view.unmount();
  }
});

test("FoldButton toggles aria-expanded, links aria-controls, rotates its chevron, and forwards data-* props", async () => {
  const closedHtml = render(
    h(
      FoldButton,
      {
        open: false,
        onToggle: noop,
        controls: "fold-section",
        "data-fold": "criteria",
      },
      "Chi tiết tiêu chí",
    ),
  );
  assert.ok(closedHtml.includes('type="button"'));
  assert.ok(closedHtml.includes('aria-expanded="false"'));
  assert.ok(closedHtml.includes('aria-controls="fold-section"'));
  assert.ok(closedHtml.includes('data-fold="criteria"'));
  assert.ok(closedHtml.includes('aria-hidden="true"'));
  assert.ok(closedHtml.includes("min-h-11"));
  assert.equal(closedHtml.includes("rotate-180"), false);

  const openHtml = render(
    h(
      FoldButton,
      { open: true, onToggle: noop, controls: "fold-section" },
      "Chi tiết tiêu chí",
    ),
  );
  assert.ok(openHtml.includes('aria-expanded="true"'));
  assert.ok(openHtml.includes("rotate-180"));

  const { FoldButton: HarnessFoldButton } = loadTsxModule(
    "apps/desktop/src/fold-button.tsx",
  );
  function Wrapper() {
    const [open, setOpen] = HarnessReact.useState(false);
    return HarnessReact.createElement(
      "div",
      null,
      HarnessReact.createElement(
        HarnessFoldButton,
        {
          open,
          onToggle: () => setOpen((was) => !was),
          controls: "fold-body",
          "data-fold": "demo",
        },
        "Mở mục",
      ),
      HarnessReact.createElement(
        "div",
        { id: "fold-body", hidden: !open },
        "Nội dung",
      ),
    );
  }
  const view = mount(Wrapper, {});
  try {
    const button = () => view.find((n) => n.type === "button");
    const panel = () => view.find((n) => n.props?.id === "fold-body");
    assert.equal(button().props["aria-expanded"], false);
    assert.equal(button().props["aria-controls"], "fold-body");
    assert.equal(button().props["data-fold"], "demo");
    assert.equal(panel().props.hidden, true);

    button().props.onClick();
    await view.flush();
    assert.equal(button().props["aria-expanded"], true);
    assert.equal(panel().props.hidden, false);
  } finally {
    view.unmount();
  }
});

test("B2: blankDefinition sets jd_id, title, DEFAULT_POLICY, and DEFAULT_ENGINE", () => {
  const def = blankDefinition("jd-2", "Bộ tiêu chí Kế toán");
  assert.equal(def.jd_id, "jd-2");
  assert.equal(def.title, "Bộ tiêu chí Kế toán");
  assert.deepEqual(def.policy, DEFAULT_POLICY);
  assert.deepEqual(def.declared_engine, DEFAULT_ENGINE);
  assert.deepEqual(def.criteria, []);
  // Each call returns an isolated policy copy.
  def.policy.intervals.pop();
  assert.equal(DEFAULT_POLICY.intervals.length, 3);
});

test("B2: usePositionDraft dirty rules, legacy JD null source, copy/AI preparation, and overwrite guard across all three paths", async () => {
  const { usePositionDraft } = loadTsxModule(
    "apps/desktop/src/positions/use-position-draft.ts",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  const authority = `${session.identity()?.instance_id}:${session.identity()?.tenant_id}:${session.identity()?.user_id}`;
  const jd1 = { ...SAMPLE_JD, id: "jd-1", version: 1, source: "Khách hàng" };
  const jd2 = { ...SAMPLE_JD, id: "jd-2", version: 2, source: null };
  const position = {
    ...SAMPLE_POSITION,
    title: "Kế toán",
    current_jd_id: "jd-2",
  };
  const customPolicy = structuredClone(SAMPLE_DEFINITION.policy);
  const storedRubric = {
    ...SAMPLE_RUBRIC,
    id: "rub-old",
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      jd_id: "jd-1",
      policy: customPolicy,
      declared_engine: null,
    },
  };
  const aiDef = {
    ...structuredClone(SAMPLE_DEFINITION),
    title: "Bản AI đề xuất",
    jd_id: "jd-1",
    policy: null,
    declared_engine: null,
  };
  const aiResult = {
    prompt_version: "rd-v1",
    turn: 1,
    definition: aiDef,
    notes_vi: "",
    quality: {
      weight_total: "100",
      approval_ready: false,
      execution_ready: false,
      issues: [],
    },
  };

  let latest = null;
  const store = new Map();
  function Probe() {
    latest = usePositionDraft({
      session,
      authority,
      scopeKey: "scope-b2",
      store,
      initial: undefined,
      selected: position.id,
      position,
      jds: [jd1, jd2],
      sources: [SAMPLE_SOURCE],
      rubrics: [storedRubric],
    });
    return null;
  }

  const view = mount(Probe, {});
  const originalConfirm = globalThis.window.confirm;
  try {
    // Legacy current JD with source: null opens without a false unsaved draft.
    latest.useJd(jd2);
    await view.flush();
    assert.equal(latest.jdSource, "");
    assert.equal(latest.dirty, false);

    // Untouched blank rubric is not dirty; typing one character makes it dirty.
    latest.startBlankRubric();
    await view.flush();
    assert.equal(latest.definition.jd_id, "jd-2");
    assert.equal(latest.definition.title, "Bộ tiêu chí Kế toán");
    assert.deepEqual(latest.definition.policy, DEFAULT_POLICY);
    assert.deepEqual(latest.definition.declared_engine, DEFAULT_ENGINE);
    assert.equal(latest.copiedFromJd, null);
    assert.equal(latest.dirty, false);

    const blankTitle = latest.definition.title;
    latest.setDefinition({ ...latest.definition, title: `${blankTitle}1` });
    await view.flush();
    assert.equal(latest.dirty, true);
    latest.setDefinition({ ...latest.definition, title: blankTitle });
    await view.flush();
    assert.equal(latest.dirty, false);

    // Copying while untouched does not ask confirmation.
    let confirms = 0;
    globalThis.window.confirm = () => {
      confirms += 1;
      return false;
    };
    assert.equal(latest.useRubric(storedRubric), true);
    await view.flush();
    assert.equal(confirms, 0);
    assert.equal(latest.definition.jd_id, "jd-2");
    assert.equal(latest.copiedFromJd, "jd-1");
    assert.deepEqual(
      latest.definition.criteria.map((c) => c.weight),
      ["60", "40"],
    );
    assert.deepEqual(latest.definition.policy, customPolicy);
    assert.deepEqual(latest.definition.declared_engine, DEFAULT_ENGINE);
    assert.equal(latest.dirty, false);

    // Typing one character marks it dirty; refusing replacement keeps every character across all 3 paths.
    const typedTitle = `${latest.definition.title}!`;
    latest.setDefinition({ ...latest.definition, title: typedTitle });
    await view.flush();
    assert.equal(latest.dirty, true);
    const serialBefore = latest.rubricFormSerial;

    assert.equal(latest.startBlankRubric(), false);
    assert.equal(latest.useRubric(storedRubric), false);
    assert.equal(latest.applyAiDraft(aiDef, aiResult), false);
    await view.flush();
    assert.equal(confirms, 3);
    assert.equal(latest.definition.title, typedTitle);
    assert.equal(latest.rubricFormSerial, serialBefore);

    // Accepting confirmation applies AI draft, fills null policy/engine, and marks it dirty immediately.
    globalThis.window.confirm = () => {
      confirms += 1;
      return true;
    };
    assert.equal(latest.applyAiDraft(aiDef, aiResult), true);
    await view.flush();
    assert.equal(confirms, 4);
    assert.equal(latest.definition.jd_id, "jd-2");
    assert.equal(latest.copiedFromJd, "jd-1");
    assert.deepEqual(latest.definition.policy, DEFAULT_POLICY);
    assert.deepEqual(latest.definition.declared_engine, DEFAULT_ENGINE);
    assert.equal(latest.rubricFormSerial, serialBefore + 1);
    assert.equal(latest.dirty, true);

    // Refusing replacement of an untouched applied AI draft still guards and keeps it.
    globalThis.window.confirm = () => {
      confirms += 1;
      return false;
    };
    assert.equal(latest.startBlankRubric(), false);
    await view.flush();
    assert.equal(confirms, 5);
    assert.equal(latest.definition.title, "Bản AI đề xuất");
  } finally {
    if (originalConfirm === undefined) delete globalThis.window.confirm;
    else globalThis.window.confirm = originalConfirm;
    view.unmount();
  }
});

test("B2: PositionWorkspace fills keys on submit, keeps reviewed ticks for non-criteria edits, preserves report on 409 without quality, and closes/focuses after approval", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const jd1 = { ...SAMPLE_JD, id: "jd-1", version: 1, status: "approved" };
  const jd2 = { ...SAMPLE_JD, id: "jd-2", version: 2, status: "approved" };
  let currentPosition = {
    ...SAMPLE_POSITION,
    title: "Kế toán tổng hợp",
    revision: 2,
    current_jd_id: "jd-2",
    readiness: {
      ...SAMPLE_POSITION.readiness,
      rubric_id: null,
    },
  };
  let savedRubrics = [];
  const postedRubrics = [];
  let failNextRubricWith409 = false;

  const warningQuality = (key) => ({
    weight_total: "100",
    approval_ready: false,
    execution_ready: false,
    issues: [
      {
        id: `SEMANTIC_REVIEW:${key}`,
        code: "SEMANTIC_REVIEW",
        criterion_key: key,
        field: "criteria",
        severity: "warning",
        message: "Tác giả cần kiểm tra.",
      },
    ],
  });

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [currentPosition] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: currentPosition,
        };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [jd1, jd2], next_after_version: null },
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
            items: savedRubrics,
            next_after_version: null,
            bounds: SAMPLE_BOUNDS,
          },
        };
      }
      if (apiPath === "/staff/v1/screening-runs") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [] },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [],
            limit: 20,
            sort: "total_desc",
            as_of: "2026-12-01T00:00:00Z",
            next_after: null,
            constraints: { page_size: 20, max_page_size: 200 },
          },
        };
      }
      return {
        response: { ok: false, status: 404 },
        error: { code: "NOT_FOUND", message: "unexpected GET" },
      };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/job-source-versions")) {
        currentPosition = {
          ...currentPosition,
          revision: currentPosition.revision + 1,
        };
        const source = {
          ...SAMPLE_SOURCE,
          id: "src-new",
          version: 2,
          status: options.body.status,
          title: options.body.title,
          content: options.body.content,
          provenance: options.body.provenance,
          license: options.body.license,
        };
        return {
          response: { ok: true, status: 201 },
          data: { position_revision: currentPosition.revision, source },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        if (failNextRubricWith409) {
          failNextRubricWith409 = false;
          return {
            response: { ok: false, status: 409 },
            error: { code: "RUBRIC_LINEAGE_CONFLICT", message: "Conflict" },
          };
        }
        postedRubrics.push(structuredClone(options.body));
        const version = savedRubrics.length + 1;
        const firstKey = options.body.definition.criteria[0]?.key ?? "tieu_chi";
        const rubric = {
          ...SAMPLE_RUBRIC,
          id: `rub-${String(version)}`,
          version,
          previous_id: options.body.previous_id,
          status: options.body.status,
          definition: structuredClone(options.body.definition),
          quality: warningQuality(firstKey),
        };
        savedRubrics = [...savedRubrics, rubric];
        currentPosition = {
          ...currentPosition,
          revision: currentPosition.revision + 1,
          readiness: {
            ...currentPosition.readiness,
            rubric_id:
              rubric.status === "approved"
                ? rubric.id
                : currentPosition.readiness.rubric_id,
          },
        };
        return {
          response: { ok: true, status: 201 },
          data: { position_revision: currentPosition.revision, rubric },
        };
      }
      return {
        response: { ok: false, status: 404 },
        error: { code: "NOT_FOUND", message: "unexpected POST" },
      };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: currentPosition.id },
    onOpenIntake: noop,
  });
  try {
    await view.waitFor(
      () =>
        view.find((n) => n.props?.role === "tab" && n.text() === "Tiêu chí") !==
          null && !view.text().includes("Đang tải danh sách vị trí"),
    );

    // Approving a source from the folded 'Nâng cao: nguồn tham khảo' panel announces "Đã duyệt nguồn."
    const sourcesFold = view.find(
      (n) =>
        n.type === "button" && n.props?.["data-fold"] === "position-sources",
    );
    assert.ok(sourcesFold);
    sourcesFold.props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text() === "Duyệt nguồn mới")
      .props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("Đã duyệt nguồn.") &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );

    // Start a blank rubric, add one criterion without a key, save draft.
    view
      .find((n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI")
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
      .props.onClick();
    await view.flush();
    const criterionTitleInput = view.find(
      (n) =>
        n.type === "input" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-title") &&
        n.props.value === "",
    );
    assert.ok(criterionTitleInput);
    criterionTitleInput.props.onChange({ target: { value: "Lập sổ cái" } });
    await view.flush();

    view
      .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
      .props.onClick();
    await view.waitFor(
      () =>
        view
          .text()
          .includes(
            "Đã lưu nháp bộ tiêu chí bản 1. Bản nháp chưa dùng để chấm.",
          ) && !view.text().includes("Đang tải danh sách vị trí"),
    );
    assert.equal(postedRubrics.length, 1);
    assert.equal(postedRubrics[0].definition.criteria[0].key, "lap_so_cai");
    // Editor stays open after draft save and renders quality warning checkbox.
    assert.ok(view.text().includes("Kết quả kiểm tra"));
    const warningCheckbox = () =>
      view.find(
        (n) =>
          n.props?.role === "checkbox" &&
          typeof n.props?.id === "string" &&
          n.props.id.includes("-warn-"),
      );
    assert.ok(warningCheckbox());
    warningCheckbox().props.onClick();
    await view.flush();
    assert.equal(warningCheckbox().props["aria-checked"], true);

    // Changing rubric title, policy, or JD does NOT clear reviewed tick.
    const rubricTitleInput = view.find(
      (n) =>
        n.type === "input" && n.props?.value === "Bộ tiêu chí Kế toán tổng hợp",
    );
    assert.ok(rubricTitleInput);
    rubricTitleInput.props.onChange({
      target: { value: "Bộ tiêu chí Kế toán v2" },
    });
    await view.flush();
    assert.equal(warningCheckbox().props["aria-checked"], true);

    view
      .find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "policy-cutoffs",
      )
      .props.onClick();
    await view.flush();
    view
      .find(
        (n) =>
          n.props?.role === "option" &&
          n.props?.["data-value"] === "loai" &&
          n.text() === "Khuyến nghị loại",
      )
      .props.onClick();
    await view.flush();
    assert.equal(warningCheckbox().props["aria-checked"], true);

    view
      .find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "rubric-advanced",
      )
      .props.onClick();
    await view.flush();
    const jd1Options = view.findAll(
      (n) => n.props?.role === "option" && n.props?.["data-value"] === "jd-1",
    );
    assert.equal(jd1Options.length, 1);
    jd1Options.at(-1).props.onClick();
    await view.flush();
    assert.equal(warningCheckbox().props["aria-checked"], true);
    // Switch back to current approved jd-2 so approval stays enabled.
    view
      .find(
        (n) => n.type === "button" && n.text() === "Dùng JD bản 2 đang dùng",
      )
      .props.onClick();
    await view.flush();
    assert.equal(warningCheckbox().props["aria-checked"], true);

    // Changing criterion content DOES clear reviewed tick.
    const critDesc = view.find(
      (n) =>
        n.type === "textarea" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-desc"),
    );
    assert.ok(critDesc);
    critDesc.props.onChange({
      target: { value: "Lập sổ cái và đối chiếu chứng từ tổng hợp." },
    });
    await view.flush();
    assert.equal(warningCheckbox().props["aria-checked"], false);

    // 409 without error.quality keeps the earlier quality report.
    failNextRubricWith409 = true;
    view
      .find((n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới")
      .props.onClick();
    await view.waitFor(() => view.text().includes("Áp dụng lại"));
    assert.ok(view.text().includes("Kết quả kiểm tra"));

    // Reapply, tick warning, and approve -> editor closes, focus goes to current rubric heading.
    view
      .find((n) => n.type === "button" && n.text() === "Áp dụng lại")
      .props.onClick();
    await view.flush();
    warningCheckbox().props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới")
      .props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("Đã duyệt bộ tiêu chí bản 2.") &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );
    assert.equal(postedRubrics[1].definition.criteria[0].key, "lap_so_cai");
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
      ),
      null,
      "editor must close after approval",
    );
    assert.equal(globalThis.document.activeElement?.type, "h3");
  } finally {
    view.unmount();
  }

  // Remounting with the same session does not bring the approved rubric draft back.
  const remounted = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    onOpenIntake: noop,
  });
  try {
    await remounted.waitFor(
      () =>
        remounted.find(
          (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
        ) !== null && !remounted.text().includes("Đang tải danh sách vị trí"),
    );
    assert.equal(
      remounted.find(
        (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
      ),
      null,
    );
  } finally {
    remounted.unmount();
  }
});

test("B3: RubricForm importance mode computes 50/33/17, 38/25/12/25 on 4th criterion, 50/50/0 with info, and keeps 3x very without jumping", async () => {
  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  const { useRubricRows: harnessUseRubricRows } = loadTsxModule(
    "apps/desktop/src/positions/use-rubric-rows.ts",
  );

  const threeEqual = {
    ...SAMPLE_DEFINITION,
    criteria: [
      {
        ...SAMPLE_DEFINITION.criteria[0],
        key: "a",
        title: "Tiêu chí A",
        weight: "34",
      },
      {
        ...SAMPLE_DEFINITION.criteria[0],
        key: "b",
        title: "Tiêu chí B",
        weight: "33",
      },
      {
        ...SAMPLE_DEFINITION.criteria[0],
        key: "c",
        title: "Tiêu chí C",
        weight: "33",
      },
    ],
  };

  let latestDef = threeEqual;
  function ImportanceHarness({ initial }) {
    const [def, setDef] = HarnessReact.useState(initial);
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(initial.policy),
    );
    latestDef = def;
    const rows = harnessUseRubricRows(def.criteria.length);
    return HarnessReact.createElement(HarnessRubricForm, {
      value: def,
      change: setDef,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      currentJdId: SAMPLE_JD.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      rows,
      cutoffs,
      onCutoffsChange: setCutoffs,
    });
  }

  const view = mount(ImportanceHarness, { initial: threeEqual });
  const rowButtons = () =>
    view.findAll(
      (n) => n.type === "button" && n.props?.["data-fold"] === "criterion-row",
    );
  const pickOption = async (val) => {
    const option = view.find(
      (n) => n.props?.role === "option" && n.props?.["data-value"] === val,
    );
    assert.ok(option, `missing select option ${val}`);
    option.props.onClick();
    await view.flush();
  };

  try {
    // 34/33/33 opens with Quan trọng 3 times and the equal-split hint.
    assert.equal(
      rowButtons().filter((b) => b.text().includes("Quan trọng")).length,
      3,
    );
    assert.ok(
      view
        .text()
        .includes(
          "Khách hàng chưa nêu mức quan trọng; đang chia đều, hãy hỏi lại khách hàng.",
        ),
    );

    // Setting 3rd of three equal criteria to 'Chỉ để tham khảo' gives 50/50/0.
    rowButtons()[2].props.onClick();
    await view.flush();
    await pickOption("info");
    assert.deepEqual(
      latestDef.criteria.map((c) => c.weight),
      ["50", "50", "0"],
    );

    // Choose very, important, nice -> 50/33/17 and total 100/100.
    await pickOption("nice");
    rowButtons()[0].props.onClick();
    await view.flush();
    await pickOption("very");
    assert.deepEqual(
      latestDef.criteria.map((c) => c.weight),
      ["50", "33", "17"],
    );
    assert.equal(
      view
        .text()
        .includes(
          "Khách hàng chưa nêu mức quan trọng; đang chia đều, hãy hỏi lại khách hàng.",
        ),
      false,
    );

    // Adding a fourth criterion to 50/33/17 gives 38/25/12/25 and total 100, with default evidence and single approved source.
    view
      .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
      .props.onClick();
    await view.flush();
    assert.deepEqual(
      latestDef.criteria.map((c) => c.weight),
      ["38", "25", "12", "25"],
    );
    // The new row is open with the cursor in its empty title.
    assert.equal(globalThis.document.activeElement?.type, "input");
    assert.equal(globalThis.document.activeElement?.props.value, "");
    assert.equal(
      latestDef.criteria[3].evidence_requirement,
      DEFAULT_EVIDENCE_REQUIREMENT,
    );
    assert.deepEqual(latestDef.criteria[3].source_ids, [SAMPLE_SOURCE.id]);
  } finally {
    view.unmount();
  }

  // Three criteria all set to 'Rất quan trọng' stay 'Rất quan trọng' on screen without jumping.
  const allVeryView = mount(ImportanceHarness, { initial: threeEqual });
  const allVeryRows = () =>
    allVeryView.findAll(
      (n) => n.type === "button" && n.props?.["data-fold"] === "criterion-row",
    );
  try {
    for (let i = 0; i < 3; i += 1) {
      if (i > 0) {
        allVeryRows()[i].props.onClick();
        await allVeryView.flush();
      }
      allVeryView
        .find(
          (n) =>
            n.props?.role === "option" && n.props?.["data-value"] === "very",
        )
        .props.onClick();
      await allVeryView.flush();
    }
    assert.deepEqual(
      latestDef.criteria.map((c) => c.weight),
      ["34", "33", "33"],
    );
    assert.equal(
      allVeryRows().filter((b) => b.text().includes("Rất quan trọng")).length,
      3,
    );
  } finally {
    allVeryView.unmount();
  }
});

test("B3: RubricForm exact mode keeps 70.25/29.75 untouched on mount, converts comma on blur, and switches to 75/25", async () => {
  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  const { useRubricRows: harnessUseRubricRows } = loadTsxModule(
    "apps/desktop/src/positions/use-rubric-rows.ts",
  );

  const exactDef = {
    ...SAMPLE_DEFINITION,
    criteria: [
      {
        ...SAMPLE_DEFINITION.criteria[0],
        key: "a",
        title: "Tiêu chí A",
        weight: "70.25",
      },
      {
        ...SAMPLE_DEFINITION.criteria[0],
        key: "b",
        title: "Tiêu chí B",
        weight: "29.75",
      },
    ],
  };

  let changeCalls = 0;
  let latestDef = exactDef;
  function ExactHarness() {
    const [def, setDef] = HarnessReact.useState(exactDef);
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(exactDef.policy),
    );
    latestDef = def;
    const rows = harnessUseRubricRows(def.criteria.length);
    return HarnessReact.createElement(HarnessRubricForm, {
      value: def,
      change: (next) => {
        changeCalls += 1;
        setDef(next);
      },
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      currentJdId: SAMPLE_JD.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      rows,
      cutoffs,
      onCutoffsChange: setCutoffs,
    });
  }

  const view = mount(ExactHarness, {});
  try {
    assert.equal(changeCalls, 0, "change must not be called on mount");
    const weightInput = () =>
      view.find(
        (n) =>
          n.type === "input" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-weight"),
      );
    assert.equal(weightInput().props.value, "70.25");

    // Decimal comma shows no false invalid-weight error before blur, then converts on blur via decimalInput.
    weightInput().props.onChange({ target: { value: "70,25" } });
    await view.flush();
    assert.equal(
      view
        .text()
        .includes(
          "Có tiêu chí chưa nhập đúng trọng số. Nhập số như 30 hoặc 30,5.",
        ),
      false,
    );
    weightInput().props.onBlur({ target: { value: "70,25" } });
    await view.flush();
    assert.equal(latestDef.criteria[0].weight, "70.25");

    // Switching back to importance mode gives 75/25.
    view
      .find((n) => n.type === "button" && n.text() === "Dùng mức quan trọng")
      .props.onClick();
    await view.flush();
    assert.deepEqual(
      latestDef.criteria.map((c) => c.weight),
      ["75", "25"],
    );
  } finally {
    view.unmount();
  }
});

test("B3: single open criterion row keeps typed text across switches, shows Chưa xem/gaps, hides technical jargon, and handles month ranges and banners", async () => {
  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  const { useRubricRows: harnessUseRubricRows } = loadTsxModule(
    "apps/desktop/src/positions/use-rubric-rows.ts",
  );

  // Check criterionGaps directly.
  assert.deepEqual(
    criterionGaps(
      SAMPLE_DEFINITION.criteria[0],
      SAMPLE_BOUNDS.decimal_characters,
    ),
    [],
  );
  assert.deepEqual(
    criterionGaps(
      {
        ...SAMPLE_DEFINITION.criteria[0],
        title: " ",
        description: "",
        evidence_requirement: "",
        source_ids: [],
        levels: [1, 2, 3, 4, 5].map((level) => ({
          level,
          description: level === 1 ? "Có" : "",
          duration: null,
        })),
      },
      SAMPLE_BOUNDS.decimal_characters,
    ),
    [
      "tên tiêu chí",
      "yêu cầu công việc",
      "bằng chứng",
      "nguồn",
      "mô tả mức 2",
      "mô tả mức 3",
      "mô tả mức 4",
      "mô tả mức 5",
    ],
  );

  // Check HTML contains neither Mã tiêu chí nor Mã cấu hình chấm điểm, and history uses Cách chấm.
  const jd1 = { ...SAMPLE_JD, id: "jd-1", version: 1 };
  const jd2 = { ...SAMPLE_JD, id: "jd-2", version: 2 };
  const formHtml = render(
    h(FormWithRows, {
      value: { ...SAMPLE_DEFINITION, jd_id: "jd-2" },
      change: noop,
      jds: [jd1, jd2],
      sources: [SAMPLE_SOURCE],
      currentJdId: "jd-2",
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      copiedFromJd: "jd-1",
      aiWeights: ["60", "40"],
    }),
  );
  assert.equal(formHtml.includes("Mã tiêu chí"), false);
  assert.equal(formHtml.includes("Mã cấu hình chấm điểm"), false);
  assert.equal(formHtml.includes("Trọng số chính xác"), false);
  assert.ok(
    formHtml.includes(
      "Bộ này soạn theo JD bản 1. JD đang dùng là bản 2: kiểm tra lại từng tiêu chí theo JD mới.",
    ),
  );
  assert.ok(
    formHtml.includes(
      "Trọng số AI gợi ý, khách hàng chưa xác nhận: sửa trong biểu mẫu nếu khách hàng nêu khác.",
    ),
  );

  const historyHtml = render(
    h(RubricHistoryDetails, {
      rubrics: [
        {
          ...SAMPLE_RUBRIC,
          definition: {
            ...SAMPLE_DEFINITION,
            declared_engine: DEFAULT_ENGINE,
          },
        },
      ],
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      disabled: false,
      onUseRubric: noop,
    }),
  );
  assert.ok(
    historyHtml.includes(`Cách chấm: ${DEFAULT_ENGINE.profile_reference}`),
  );
  assert.equal(historyHtml.includes("Mã cấu hình chấm điểm dự kiến"), false);

  // Check month range formatting and auto-opening Nâng cao when a criterion has saved durations.
  assert.equal(
    formatDurationRange({
      unit: "months",
      lower: "12",
      upper: "24",
      lower_closed: true,
      upper_closed: false,
    }),
    "từ 12 tháng đến dưới 24 tháng",
  );
  assert.equal(
    formatDurationRange({
      unit: "months",
      lower: "12",
      upper: "24",
      lower_closed: false,
      upper_closed: true,
    }),
    "trên 12 tháng đến hết 24 tháng",
  );
  assert.equal(
    formatDurationRange({
      unit: "months",
      lower: "60",
      upper: null,
      lower_closed: true,
      upper_closed: false,
    }),
    "từ 60 tháng trở lên",
  );

  const durationCriterion = {
    ...SAMPLE_DEFINITION.criteria[0],
    levels: SAMPLE_DEFINITION.criteria[0].levels.map((anchor) => ({
      ...anchor,
      duration:
        anchor.level === 1
          ? {
              unit: "months",
              lower: "0",
              upper: "12",
              lower_closed: true,
              upper_closed: false,
            }
          : {
              unit: "months",
              lower: "12",
              upper: "24",
              lower_closed: false,
              upper_closed: true,
            },
    })),
  };
  const durationHtml = render(
    h(FormWithRows, {
      value: { ...SAMPLE_DEFINITION, criteria: [durationCriterion] },
      change: noop,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      currentJdId: SAMPLE_JD.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
    }),
  );
  assert.ok(durationHtml.includes("từ 0 tháng đến dưới 12 tháng"));
  assert.ok(durationHtml.includes("trên 12 tháng đến hết 24 tháng"));
  assert.equal(durationHtml.includes("gồm cận dưới"), false);
  assert.equal(durationHtml.includes("gồm cận trên"), false);

  // Only the opened row has aria-expanded=true; opening another closes it and keeps typed text.
  function RowSwitchHarness() {
    const [def, setDef] = HarnessReact.useState(SAMPLE_DEFINITION);
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(SAMPLE_DEFINITION.policy),
    );
    const rows = harnessUseRubricRows(def.criteria.length);
    return HarnessReact.createElement(HarnessRubricForm, {
      value: def,
      change: setDef,
      jds: [jd1, jd2],
      sources: [SAMPLE_SOURCE],
      currentJdId: "jd-2",
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      rows,
      cutoffs,
      onCutoffsChange: setCutoffs,
    });
  }
  const view = mount(RowSwitchHarness, {});
  const rowButtons = () =>
    view.findAll(
      (n) => n.type === "button" && n.props?.["data-fold"] === "criterion-row",
    );
  try {
    assert.deepEqual(
      rowButtons().map((b) => b.props["aria-expanded"]),
      [true, false],
    );
    assert.equal(rowButtons()[0].text().includes("Chưa xem"), false);
    assert.equal(rowButtons()[1].text().includes("Chưa xem"), true);

    // Type in row 0, open row 1, then return to row 0: text is preserved.
    const titleInput = () =>
      view.find(
        (n) =>
          n.type === "input" &&
          n.props?.value !== SAMPLE_DEFINITION.title &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-title"),
      );
    titleInput().props.onChange({
      target: { value: "Kinh nghiệm Python nâng cao" },
    });
    await view.flush();

    rowButtons()[1].props.onClick();
    await view.flush();
    assert.deepEqual(
      rowButtons().map((b) => b.props["aria-expanded"]),
      [false, true],
    );
    assert.equal(rowButtons()[1].text().includes("Chưa xem"), false);

    rowButtons()[0].props.onClick();
    await view.flush();
    assert.deepEqual(
      rowButtons().map((b) => b.props["aria-expanded"]),
      [true, false],
    );
    assert.equal(titleInput().props.value, "Kinh nghiệm Python nâng cao");

    // Switching JD to current via "Dùng JD bản 2 đang dùng".
    const useCurrentJdBtn = view.find(
      (n) => n.type === "button" && n.text() === "Dùng JD bản 2 đang dùng",
    );
    assert.ok(useCurrentJdBtn);
    useCurrentJdBtn.props.onClick();
    await view.flush();
    assert.ok(view.text().includes("Theo JD bản 2 (đang dùng)"));
  } finally {
    view.unmount();
  }
});

test("RubricForm round-trips 50/25/25 between importance and exact weights without changing weights or levels", async () => {
  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  const { useRubricRows: harnessUseRubricRows } = loadTsxModule(
    "apps/desktop/src/positions/use-rubric-rows.ts",
  );

  const initialDef = {
    ...SAMPLE_DEFINITION,
    criteria: [
      {
        ...SAMPLE_DEFINITION.criteria[0],
        key: "a",
        title: "Tiêu chí A",
        weight: "50",
      },
      {
        ...SAMPLE_DEFINITION.criteria[0],
        key: "b",
        title: "Tiêu chí B",
        weight: "25",
      },
      {
        ...SAMPLE_DEFINITION.criteria[0],
        key: "c",
        title: "Tiêu chí C",
        weight: "25",
      },
    ],
  };

  let latestDef = initialDef;
  let latestRows = null;
  function RoundTripHarness() {
    const [def, setDef] = HarnessReact.useState(initialDef);
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(initialDef.policy),
    );
    latestDef = def;
    const rows = harnessUseRubricRows(def.criteria.length);
    latestRows = rows;
    return HarnessReact.createElement(HarnessRubricForm, {
      value: def,
      change: setDef,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      currentJdId: SAMPLE_JD.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      rows,
      cutoffs,
      onCutoffsChange: setCutoffs,
    });
  }

  const view = mount(RoundTripHarness, {});
  const rowTexts = () =>
    view
      .findAll(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "criterion-row",
      )
      .map((b) => b.text());
  try {
    assert.equal("openAt" in latestRows, false);
    assert.ok(rowTexts()[0].includes("Quan trọng"));
    assert.ok(rowTexts()[1].includes("Có thì tốt"));
    assert.ok(rowTexts()[2].includes("Có thì tốt"));

    view
      .find((n) => n.type === "button" && n.text() === "Nhập trọng số cụ thể")
      .props.onClick();
    await view.flush();

    view
      .find((n) => n.type === "button" && n.text() === "Dùng mức quan trọng")
      .props.onClick();
    await view.flush();

    assert.deepEqual(
      latestDef.criteria.map((c) => c.weight),
      ["50", "25", "25"],
    );
    assert.ok(rowTexts()[0].includes("Quan trọng"));
    assert.ok(rowTexts()[1].includes("Có thì tốt"));
    assert.ok(rowTexts()[2].includes("Có thì tốt"));
  } finally {
    view.unmount();
  }
});

test("RubricForm moves focus to the moved criterion's fold button when promoting the second criterion to the top", async () => {
  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  const { useRubricRows: harnessUseRubricRows } = loadTsxModule(
    "apps/desktop/src/positions/use-rubric-rows.ts",
  );

  function MoveFocusHarness() {
    const [def, setDef] = HarnessReact.useState(SAMPLE_DEFINITION);
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(SAMPLE_DEFINITION.policy),
    );
    const rows = harnessUseRubricRows(def.criteria.length);
    return HarnessReact.createElement(HarnessRubricForm, {
      value: def,
      change: setDef,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      currentJdId: SAMPLE_JD.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      rows,
      cutoffs,
      onCutoffsChange: setCutoffs,
    });
  }

  const view = mount(MoveFocusHarness, {});
  try {
    const moveSecondUp = view.find(
      (n) =>
        n.type === "button" &&
        n.props?.["aria-label"] === "Đưa lên — Kỹ năng PostgreSQL",
    );
    assert.ok(moveSecondUp);
    moveSecondUp.props.onClick();
    await view.flush();

    const active = globalThis.document.activeElement;
    assert.ok(active, "focus must not be dropped");
    assert.equal(active.props?.["data-fold"], "criterion-row");
    assert.ok(active.text().includes("Kỹ năng PostgreSQL"));
    assert.notEqual(
      active.props?.["aria-label"],
      "Bỏ tiêu chí — Kỹ năng PostgreSQL",
    );
  } finally {
    view.unmount();
  }
});

test("RubricForm shows unloaded current or historical JD status instead of Chưa chọn JD", () => {
  const jd1 = { ...SAMPLE_JD, id: "jd-1", version: 1 };

  const unloadedCurrentHtml = render(
    h(FormWithRows, {
      value: { ...SAMPLE_DEFINITION, jd_id: "jd-21" },
      change: noop,
      jds: [jd1],
      sources: [SAMPLE_SOURCE],
      currentJdId: "jd-21",
      copiedFromJd: "jd-1",
      bounds: SAMPLE_BOUNDS,
      disabled: false,
    }),
  );
  assert.ok(unloadedCurrentHtml.includes("Theo JD đang dùng của vị trí."));
  assert.equal(unloadedCurrentHtml.includes("Chưa chọn JD."), false);
  assert.ok(
    unloadedCurrentHtml.includes(
      "Bộ này soạn theo JD bản 1. Vị trí đã có JD mới hơn: kiểm tra lại từng tiêu chí theo JD mới.",
    ),
  );

  const unloadedOtherHtml = render(
    h(FormWithRows, {
      value: { ...SAMPLE_DEFINITION, jd_id: "jd-15" },
      change: noop,
      jds: [jd1],
      sources: [SAMPLE_SOURCE],
      currentJdId: "jd-21",
      bounds: SAMPLE_BOUNDS,
      disabled: false,
    }),
  );
  assert.ok(unloadedOtherHtml.includes("Theo một bản JD cũ chưa tải."));
  assert.equal(unloadedOtherHtml.includes("Chưa chọn JD."), false);
  assert.ok(unloadedOtherHtml.includes("Dùng JD đang dùng của vị trí"));

  const emptyJdHtml = render(
    h(FormWithRows, {
      value: { ...SAMPLE_DEFINITION, jd_id: "" },
      change: noop,
      jds: [jd1],
      sources: [SAMPLE_SOURCE],
      currentJdId: "jd-21",
      bounds: SAMPLE_BOUNDS,
      disabled: false,
    }),
  );
  assert.ok(emptyJdHtml.includes("Chưa chọn JD."));
});

test("RubricForm flags empty or invalid exact weights per row without confusing blank with 0%", () => {
  assert.deepEqual(
    criterionGaps(
      { ...SAMPLE_DEFINITION.criteria[0], weight: "" },
      SAMPLE_BOUNDS.decimal_characters,
    ),
    ["trọng số"],
  );
  assert.deepEqual(
    criterionGaps(
      { ...SAMPLE_DEFINITION.criteria[0], weight: "30%" },
      SAMPLE_BOUNDS.decimal_characters,
    ),
    ["trọng số"],
  );
  assert.deepEqual(
    criterionGaps(
      { ...SAMPLE_DEFINITION.criteria[0], weight: "70,25" },
      SAMPLE_BOUNDS.decimal_characters,
    ),
    [],
  );
  assert.deepEqual(
    criterionGaps(
      { ...SAMPLE_DEFINITION.criteria[0], weight: "100.000000000" },
      SAMPLE_BOUNDS.decimal_characters,
    ),
    ["trọng số"],
  );

  const blankWeightHtml = render(
    h(FormWithRows, {
      value: {
        ...SAMPLE_DEFINITION,
        criteria: [
          { ...SAMPLE_DEFINITION.criteria[0], weight: "" },
          { ...SAMPLE_DEFINITION.criteria[1], weight: "0" },
        ],
      },
      change: noop,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      currentJdId: SAMPLE_JD.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
    }),
  );
  assert.ok(blankWeightHtml.includes("Chưa nhập trọng số"));
  assert.ok(blankWeightHtml.includes("0%"));
  assert.ok(blankWeightHtml.includes("Còn thiếu: trọng số"));
  assert.ok(
    blankWeightHtml.includes(
      "Có tiêu chí chưa nhập đúng trọng số. Nhập số như 30 hoặc 30,5.",
    ),
  );
});

test("CriterionDuration disables upper boundary kind when upper is null and clears upper_closed on empty or spaces", async () => {
  const { CriterionDuration: HarnessCriterionDuration } = loadTsxModule(
    "apps/desktop/src/positions/rubric-duration.tsx",
  );
  const initialLevels = SAMPLE_DEFINITION.criteria[0].levels.map((anchor) => ({
    ...anchor,
    duration:
      anchor.level === 1
        ? {
            unit: "months",
            lower: "60",
            upper: null,
            lower_closed: true,
            upper_closed: false,
          }
        : null,
  }));

  let latestLevels = initialLevels;
  function DurationHarness() {
    const [levels, setLevels] = HarnessReact.useState(initialLevels);
    latestLevels = levels;
    return HarnessReact.createElement(HarnessCriterionDuration, {
      levels,
      decimalCharacters: SAMPLE_BOUNDS.decimal_characters,
      disabled: false,
      onChange: setLevels,
    });
  }

  const view = mount(DurationHarness, {});
  const upperInput = () =>
    view.find(
      (n) =>
        n.type === "input" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-dur-hi-1"),
    );
  const upperKindTrigger = () =>
    view.find(
      (n) =>
        n.props?.role === "combobox" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-dur-hi-kind-1"),
    );
  const throughOption = () =>
    view.find(
      (n) =>
        n.props?.role === "option" && n.props?.["data-value"] === "through",
    );

  try {
    // Upper is null: upper kind select is disabled.
    assert.equal(upperKindTrigger().props.disabled, true);
    throughOption().props.onClick();
    await view.flush();
    assert.equal(latestLevels[0].duration.upper_closed, false);

    // Typing a value enables upper kind select and allows "Đến hết".
    upperInput().props.onChange({ target: { value: "72,5" } });
    await view.flush();
    assert.equal(upperKindTrigger().props.disabled, false);
    throughOption().props.onClick();
    await view.flush();
    assert.equal(latestLevels[0].duration.upper_closed, true);

    // Blur normalizes comma decimal.
    upperInput().props.onBlur({ target: { value: "72,5" } });
    await view.flush();
    assert.equal(latestLevels[0].duration.upper, "72.5");
    assert.equal(latestLevels[0].duration.upper_closed, true);

    // Spaces-only clears upper to null and resets upper_closed to false.
    upperInput().props.onChange({ target: { value: "   " } });
    await view.flush();
    assert.equal(latestLevels[0].duration.upper, null);
    assert.equal(latestLevels[0].duration.upper_closed, false);
    assert.equal(upperKindTrigger().props.disabled, true);

    // Clearing to empty string also resets upper_closed to false.
    upperInput().props.onChange({ target: { value: "84" } });
    await view.flush();
    throughOption().props.onClick();
    await view.flush();
    assert.equal(latestLevels[0].duration.upper_closed, true);
    upperInput().props.onChange({ target: { value: "" } });
    await view.flush();
    assert.equal(latestLevels[0].duration.upper, null);
    assert.equal(latestLevels[0].duration.upper_closed, false);
    assert.equal(upperKindTrigger().props.disabled, true);
  } finally {
    view.unmount();
  }
});

test("usePositionDraft drops stale report when copying fills null policy or engine, keeps it for complete rubrics, and retains AI labels across remount", async () => {
  const { usePositionDraft } = loadTsxModule(
    "apps/desktop/src/positions/use-position-draft.ts",
  );
  const { RubricEditorBlock: HarnessRubricEditorBlock } = loadTsxModule(
    "apps/desktop/src/positions/rubric-panel.tsx",
  );
  const { draftStore } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  const authority = `${session.identity()?.instance_id}:${session.identity()?.tenant_id}:${session.identity()?.user_id}`;
  const scopeKey = JSON.stringify([authority, "comp-1"]);
  const store = draftStore(session);

  const policyMissingQuality = {
    weight_total: "100",
    approval_ready: false,
    execution_ready: false,
    issues: [
      {
        id: "POLICY_MISSING",
        code: "POLICY_MISSING",
        criterion_key: null,
        field: "policy",
        severity: "error",
        message: "Thêm các khoảng điểm ở phần Chính sách khuyến nghị.",
      },
    ],
  };
  const completeQuality = {
    weight_total: "100",
    approval_ready: true,
    execution_ready: false,
    issues: [],
  };
  const rubricWithoutPolicy = {
    ...SAMPLE_RUBRIC,
    id: "rub-no-policy",
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      policy: null,
      declared_engine: DEFAULT_ENGINE,
    },
    quality: policyMissingQuality,
  };
  const rubricWithoutEngine = {
    ...SAMPLE_RUBRIC,
    id: "rub-no-engine",
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      declared_engine: null,
    },
    quality: policyMissingQuality,
  };
  const completeRubric = {
    ...SAMPLE_RUBRIC,
    id: "rub-complete",
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      declared_engine: DEFAULT_ENGINE,
    },
    quality: completeQuality,
  };
  const aiDef = {
    ...structuredClone(SAMPLE_DEFINITION),
    title: "Bản AI nháp",
    policy: null,
    declared_engine: null,
  };
  const aiResult = {
    prompt_version: "rd-v1",
    turn: 1,
    definition: aiDef,
    notes_vi: "",
    quality: policyMissingQuality,
  };

  let latest = null;
  function DraftAndEditor() {
    const initial = HarnessReact.useRef(store.get(scopeKey)).current;
    latest = usePositionDraft({
      session,
      authority,
      scopeKey,
      store,
      initial,
      selected: SAMPLE_POSITION.id,
      position: SAMPLE_POSITION,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      rubrics: [rubricWithoutPolicy, rubricWithoutEngine, completeRubric],
    });
    return latest.rubricEditor
      ? HarnessReact.createElement(HarnessRubricEditorBlock, {
          aiDraft: latest.aiDraft,
          definition: latest.definition,
          cutoffs: latest.cutoffs,
          copiedFromJd: latest.copiedFromJd,
          jds: [SAMPLE_JD],
          sources: [SAMPLE_SOURCE],
          currentJdId: SAMPLE_POSITION.current_jd_id,
          bounds: SAMPLE_BOUNDS,
          disabled: false,
          conflict: false,
          report: latest.report,
          reviewed: latest.reviewed,
          onDefinitionChange: latest.setDefinition,
          onCutoffsChange: latest.setCutoffs,
          onToggleReviewed: noop,
          onSave: noop,
        })
      : null;
  }

  const firstView = mount(DraftAndEditor, {});
  try {
    assert.equal("definitionStart" in latest, false);

    // Copying a rubric with null policy drops the stale report.
    latest.useRubric(rubricWithoutPolicy);
    await firstView.flush();
    assert.equal(latest.report, null);

    // Copying a rubric with null declared_engine also drops the stale report.
    latest.useRubric(rubricWithoutEngine);
    await firstView.flush();
    assert.equal(latest.report, null);

    // Copying a complete rubric keeps its stored report.
    latest.useRubric(completeRubric);
    await firstView.flush();
    assert.deepEqual(latest.report, completeQuality);

    // Applying an AI draft shows both labels and survives unmount/remount.
    latest.applyAiDraft(aiDef, aiResult);
    await firstView.flush();
    assert.ok(firstView.text().includes("Bản nháp do AI đề xuất — cần duyệt"));
    assert.ok(
      firstView
        .text()
        .includes(
          "Trọng số AI gợi ý, khách hàng chưa xác nhận: sửa trong biểu mẫu nếu khách hàng nêu khác.",
        ),
    );
  } finally {
    firstView.unmount();
  }

  const remountedView = mount(DraftAndEditor, {});
  try {
    assert.ok(
      remountedView.text().includes("Bản nháp do AI đề xuất — cần duyệt"),
    );
    assert.ok(
      remountedView
        .text()
        .includes(
          "Trọng số AI gợi ý, khách hàng chưa xác nhận: sửa trong biểu mẫu nếu khách hàng nêu khác.",
        ),
    );
  } finally {
    remountedView.unmount();
  }
});

test("PositionWorkspace clears dirty after trimmed draft save and avoids colliding with historical criterion keys", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const sqlRubricV1 = {
    ...SAMPLE_RUBRIC,
    id: "rub-sql-1",
    version: 1,
    status: "approved",
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      declared_engine: DEFAULT_ENGINE,
      criteria: [
        {
          ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
          key: "sql",
          title: "SQL",
          weight: "100",
        },
      ],
    },
  };
  let currentPosition = {
    ...SAMPLE_POSITION,
    revision: 3,
    readiness: {
      ...SAMPLE_POSITION.readiness,
      rubric_id: sqlRubricV1.id,
    },
  };
  let savedRubrics = [sqlRubricV1];
  const postedRubrics = [];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [currentPosition] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: currentPosition,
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
            items: savedRubrics,
            next_after_version: null,
            bounds: SAMPLE_BOUNDS,
          },
        };
      }
      if (apiPath === "/staff/v1/screening-runs") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [] },
        };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [],
            limit: 20,
            sort: "total_desc",
            as_of: "2026-12-01T00:00:00Z",
            next_after: null,
            constraints: { page_size: 20, max_page_size: 200 },
          },
        };
      }
      return {
        response: { ok: false, status: 404 },
        error: { code: "NOT_FOUND", message: "unexpected GET" },
      };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/rubric-definitions")) {
        postedRubrics.push(structuredClone(options.body));
        const version = savedRubrics.length + 1;
        // Mirror server definition_text normalization (trim + LF).
        const normalized = structuredClone(options.body.definition);
        normalized.title = normalized.title.replaceAll("\r\n", "\n").trim();
        normalized.criteria = normalized.criteria.map((c) => ({
          ...c,
          title: c.title.replaceAll("\r\n", "\n").trim(),
          description: c.description.replaceAll("\r\n", "\n").trim(),
          evidence_requirement: c.evidence_requirement
            .replaceAll("\r\n", "\n")
            .trim(),
          levels: c.levels.map((l) => ({
            ...l,
            description: l.description.replaceAll("\r\n", "\n").trim(),
          })),
        }));
        const rubric = {
          ...SAMPLE_RUBRIC,
          id: `rub-sql-${String(version)}`,
          version,
          previous_id: options.body.previous_id,
          status: options.body.status,
          definition: normalized,
          quality: { weight_total: "100", issues: [] },
        };
        savedRubrics = [...savedRubrics, rubric];
        currentPosition = {
          ...currentPosition,
          revision: currentPosition.revision + 1,
        };
        return {
          response: { ok: true, status: 201 },
          data: { position_revision: currentPosition.revision, rubric },
        };
      }
      return {
        response: { ok: false, status: 404 },
        error: { code: "NOT_FOUND", message: "unexpected POST" },
      };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: currentPosition.id },
    onOpenIntake: noop,
  });
  try {
    await view.waitFor(
      () =>
        view.find((n) => n.props?.role === "tab" && n.text() === "Tiêu chí") !==
          null && !view.text().includes("Đang tải danh sách vị trí"),
    );
    view
      .find((n) => n.props?.role === "tab" && n.text() === "Tiêu chí")
      .props.onClick();
    await view.flush();

    // Copy v1 ("SQL" with key "sql"), remove it, add a new "SQL" with trailing newline, and save draft.
    view
      .find(
        (n) =>
          n.type === "button" && n.text() === "Soạn bản mới từ bộ tiêu chí 1",
      )
      .props.onClick();
    await view.flush();

    view
      .find(
        (n) =>
          n.type === "button" &&
          n.props?.["aria-label"] === "Bỏ tiêu chí — SQL",
      )
      .props.onClick();
    await view.flush();

    view
      .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
      .props.onClick();
    await view.flush();

    const critTitle = view.find(
      (n) =>
        n.type === "input" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-title") &&
        n.props.value === "",
    );
    assert.ok(critTitle);
    critTitle.props.onChange({ target: { value: "SQL" } });
    await view.flush();

    const critDesc = view.find(
      (n) =>
        n.type === "textarea" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-desc"),
    );
    assert.ok(critDesc);
    critDesc.props.onChange({ target: { value: "Lập báo cáo thuế\n" } });
    await view.flush();
    assert.ok(view.text().includes("Có nội dung chưa lưu."));

    view
      .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
      .props.onClick();
    await view.waitFor(
      () =>
        view
          .text()
          .includes(
            "Đã lưu nháp bộ tiêu chí bản 2. Bản nháp chưa dùng để chấm.",
          ) && !view.text().includes("Đang tải danh sách vị trí"),
    );

    // Historical key "sql" from v1 is not reused for the new criterion.
    assert.equal(postedRubrics.length, 1);
    assert.equal(postedRubrics[0].definition.criteria[0].key, "sql_2");

    // Server trimmed the trailing newline; form synced to saved definition so dirty is false.
    assert.equal(view.text().includes("Có nội dung chưa lưu."), false);
    const syncedDesc = view.find(
      (n) =>
        n.type === "textarea" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-desc"),
    );
    assert.equal(syncedDesc?.props.value, "Lập báo cáo thuế");
  } finally {
    view.unmount();
  }
});

test("B4: RubricPolicyEditor handles default sentence, cut-off edits, stored decimals, invalid cut-offs, four intervals with focus, and null policy", async () => {
  const { RubricPolicyEditor: HarnessPolicyEditor } = loadTsxModule(
    "apps/desktop/src/positions/rubric-policy-editor.tsx",
  );

  // 1. Default policy shows sentence + '(mặc định, có thể đổi)' and no '[2.5; 3.75)'; changing Tuyển to '4' updates intervals and drops the note.
  let latestPolicy = structuredClone(DEFAULT_POLICY);
  function DefaultPolicyHarness() {
    const [policy, setPolicy] = HarnessReact.useState(() =>
      structuredClone(DEFAULT_POLICY),
    );
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(DEFAULT_POLICY),
    );
    latestPolicy = policy;
    return HarnessReact.createElement(HarnessPolicyEditor, {
      policy,
      onChange: setPolicy,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      cutoffs,
      onCutoffsChange: setCutoffs,
    });
  }
  const defaultView = mount(DefaultPolicyHarness, {});
  try {
    assert.ok(defaultView.text().includes(policySentence(DEFAULT_POLICY)));
    assert.ok(defaultView.text().includes("(mặc định, có thể đổi)"));
    assert.equal(defaultView.text().includes("[2.5; 3.75)"), false);
    assert.equal(defaultView.text().includes("[1; 2.5)"), false);

    defaultView
      .find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "policy-cutoffs",
      )
      .props.onClick();
    await defaultView.flush();

    const hireInput = defaultView.find(
      (n) =>
        n.type === "input" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-hire"),
    );
    assert.ok(hireInput);
    hireInput.props.onChange({ target: { value: "4" } });
    await defaultView.flush();

    assert.deepEqual(latestPolicy.intervals, [
      {
        lower: "1",
        upper: "2.5",
        lower_closed: true,
        upper_closed: false,
        recommendation: "loai",
      },
      {
        lower: "2.5",
        upper: "4",
        lower_closed: true,
        upper_closed: false,
        recommendation: "xem_xet",
      },
      {
        lower: "4",
        upper: "5",
        lower_closed: true,
        upper_closed: true,
        recommendation: "tot",
      },
    ]);
    assert.equal(defaultView.text().includes("(mặc định, có thể đổi)"), false);
  } finally {
    defaultView.unmount();
  }

  // 2. Stored decimals ('2.50'/'3.75' and '2.8'/'4.1') do not normalize on mount and open with comma display.
  for (const [review, hire, viReview, viHire] of [
    ["2.50", "3.75", "2,50", "3,75"],
    ["2.8", "4.1", "2,8", "4,1"],
  ]) {
    let mountChanges = 0;
    const storedPolicy = bandedPolicy({ review, hire }, "xem_xet");
    const storedView = mount(HarnessPolicyEditor, {
      policy: storedPolicy,
      onChange: () => {
        mountChanges += 1;
      },
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      cutoffs: initialCutoffs(storedPolicy),
      onCutoffsChange: noop,
    });
    try {
      assert.equal(mountChanges, 0);
      storedView
        .find(
          (n) =>
            n.type === "button" && n.props?.["data-fold"] === "policy-cutoffs",
        )
        .props.onClick();
      await storedView.flush();
      const reviewInput = storedView.find(
        (n) =>
          n.type === "input" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-review"),
      );
      const hireInput = storedView.find(
        (n) =>
          n.type === "input" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-hire"),
      );
      assert.equal(reviewInput?.props.value, viReview);
      assert.equal(hireInput?.props.value, viHire);
    } finally {
      storedView.unmount();
    }
  }

  // 3. Cut-offs 3 and 3 show cutoffProblem text and do not call onChange.
  let invalidChangeCalls = 0;
  const invalidBasePolicy = bandedPolicy({ review: "3", hire: "4" }, "xem_xet");
  function InvalidCutoffsHarness() {
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(invalidBasePolicy),
    );
    return HarnessReact.createElement(HarnessPolicyEditor, {
      policy: invalidBasePolicy,
      onChange: () => {
        invalidChangeCalls += 1;
      },
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      cutoffs,
      onCutoffsChange: setCutoffs,
    });
  }
  const invalidView = mount(InvalidCutoffsHarness, {});
  try {
    invalidView
      .find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "policy-cutoffs",
      )
      .props.onClick();
    await invalidView.flush();
    const hireInput = invalidView.find(
      (n) =>
        n.type === "input" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-hire"),
    );
    assert.ok(hireInput);
    hireInput.props.onChange({ target: { value: "3" } });
    await invalidView.flush();
    assert.equal(invalidChangeCalls, 0);
    assert.ok(
      invalidView
        .text()
        .includes(
          "Ngưỡng phải là số lớn hơn 1, nhỏ hơn 5, và ngưỡng Tuyển phải cao hơn ngưỡng Xem xét.",
        ),
    );
  } finally {
    invalidView.unmount();
  }

  // 4. Four-interval policy opens detailed editor, calls no onChange on mount, and restores focus on interval removal.
  const fourIntervals = {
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
  let fourMountChanges = 0;
  function FourIntervalHarness() {
    const [policy, setPolicy] = HarnessReact.useState(() =>
      structuredClone(fourIntervals),
    );
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(fourIntervals),
    );
    return HarnessReact.createElement(HarnessPolicyEditor, {
      policy,
      onChange: (next) => {
        fourMountChanges += 1;
        setPolicy(next);
      },
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      cutoffs,
      onCutoffsChange: setCutoffs,
    });
  }
  const fourView = mount(FourIntervalHarness, {});
  try {
    assert.equal(fourMountChanges, 0);
    assert.ok(
      fourView
        .text()
        .includes(
          "Chính sách này dùng các khoảng riêng, nên hiện đầy đủ từng khoảng.",
        ),
    );
    assert.ok(fourView.text().includes("Dùng ba ngưỡng mặc định"));

    for (let i = 0; i < 3; i += 1) {
      const removeFirst = fourView.find(
        (n) => n.type === "button" && n.text().includes("Bỏ khoảng 1"),
      );
      assert.ok(removeFirst);
      removeFirst.props.onClick();
      await fourView.flush();
      assert.ok(
        globalThis.document.activeElement?.text().includes("Bỏ khoảng 1"),
      );
    }
    const removeLast = fourView.find(
      (n) => n.type === "button" && n.text().includes("Bỏ khoảng 1"),
    );
    assert.ok(removeLast);
    removeLast.props.onClick();
    await fourView.flush();
    assert.equal(globalThis.document.activeElement?.type, "input");
  } finally {
    fourView.unmount();
  }

  // 5. Null policy shows 'Dùng ba ngưỡng mặc định' and calls no onChange on mount.
  let nullChanges = 0;
  const nullView = mount(HarnessPolicyEditor, {
    policy: null,
    onChange: () => {
      nullChanges += 1;
    },
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    cutoffs: null,
    onCutoffsChange: noop,
  });
  try {
    assert.equal(nullChanges, 0);
    assert.ok(nullView.text().includes("Dùng ba ngưỡng mặc định"));
  } finally {
    nullView.unmount();
  }
});

test("B4/B5: RubricEditorBlock blocks both sends on invalid cut-offs, groups warnings, jumps to criterion first input, and guards pre-send problems", async () => {
  const { RubricEditorBlock: HarnessEditorBlock } = loadTsxModule(
    "apps/desktop/src/positions/rubric-panel.tsx",
  );
  const { qualityWarnings } = loadTsxModule(
    "apps/desktop/src/positions/quality.ts",
  );

  const threeCriteriaDef = {
    ...structuredClone(SAMPLE_DEFINITION),
    policy: structuredClone(DEFAULT_POLICY),
    criteria: [
      {
        ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
        key: "python",
        title: "Lập trình Python",
        weight: "50",
      },
      {
        ...structuredClone(SAMPLE_DEFINITION.criteria[1]),
        key: "sql",
        title: "PostgreSQL",
        weight: "33",
      },
      {
        ...structuredClone(SAMPLE_DEFINITION.criteria[1]),
        key: "docker",
        title: "Docker",
        weight: "17",
      },
    ],
  };

  const mixedIssues = [
    {
      id: "SOURCE_REFERENCE_REQUIRED:docker",
      code: "SOURCE_REFERENCE_REQUIRED",
      criterion_key: "docker",
      field: "source_ids",
      severity: "error",
      message: "Chọn ít nhất một nguồn đã duyệt cho tiêu chí.",
    },
    {
      id: "SEMANTIC_REVIEW:python",
      code: "SEMANTIC_REVIEW",
      criterion_key: "python",
      field: "criteria",
      severity: "warning",
      message: "Tác giả cần kiểm tra.",
    },
    {
      id: "SEMANTIC_REVIEW:sql",
      code: "SEMANTIC_REVIEW",
      criterion_key: "sql",
      field: "criteria",
      severity: "warning",
      message: "Tác giả cần kiểm tra.",
    },
    {
      id: "SEMANTIC_REVIEW:docker",
      code: "SEMANTIC_REVIEW",
      criterion_key: "docker",
      field: "criteria",
      severity: "warning",
      message: "Tác giả cần kiểm tra.",
    },
    {
      id: "DURATION_GAP:sql",
      code: "DURATION_GAP",
      criterion_key: "sql",
      field: "criteria",
      severity: "warning",
      message: "Có khoảng thời lượng chưa mô tả; cần tác giả xem xét.",
    },
  ];
  assert.deepEqual(qualityWarnings(mixedIssues, threeCriteriaDef), [
    {
      code: "SEMANTIC_REVIEW",
      ids: [
        "SEMANTIC_REVIEW:python",
        "SEMANTIC_REVIEW:sql",
        "SEMANTIC_REVIEW:docker",
      ],
      text: "Tôi đã đọc và kiểm tra nội dung của 3 tiêu chí.",
      criteria: [
        { index: 0, name: "Lập trình Python" },
        { index: 1, name: "PostgreSQL" },
        { index: 2, name: "Docker" },
      ],
    },
    {
      code: "DURATION_GAP",
      ids: ["DURATION_GAP:sql"],
      text: "Có khoảng thời lượng chưa mô tả; cần tác giả xem xét. (PostgreSQL)",
      criteria: [{ index: 1, name: "PostgreSQL" }],
    },
  ]);

  const toggledCalls = [];
  const saveCalls = [];
  function EditorHarness({ initialDef, report }) {
    const [def, setDef] = HarnessReact.useState(initialDef);
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(initialDef.policy),
    );
    return HarnessReact.createElement(HarnessEditorBlock, {
      aiDraft: null,
      definition: def,
      cutoffs,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      currentJdId: SAMPLE_JD.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      conflict: false,
      report,
      reviewed: [],
      onDefinitionChange: setDef,
      onCutoffsChange: setCutoffs,
      onToggleReviewed: (ids, checked) => {
        toggledCalls.push({ ids, checked });
      },
      onSave: (status) => {
        saveCalls.push(status);
      },
    });
  }

  const report = {
    weight_total: "100",
    approval_ready: false,
    execution_ready: false,
    issues: mixedIssues,
  };
  const view = mount(EditorHarness, {
    initialDef: threeCriteriaDef,
    report,
  });
  try {
    // 3 SEMANTIC_REVIEW + 1 DURATION_GAP -> 2 warning checkboxes; ticking first sends all 3 ids.
    const warnBoxes = view.findAll(
      (n) =>
        n.props?.role === "checkbox" &&
        typeof n.props?.id === "string" &&
        n.props.id.includes("-warn-"),
    );
    assert.equal(warnBoxes.length, 2);
    assert.ok(
      view.text().includes("Tôi đã đọc và kiểm tra nội dung của 3 tiêu chí."),
    );
    assert.ok(view.text().includes("Chưa xem: PostgreSQL; Docker."));
    warnBoxes[0].props.onClick();
    await view.flush();
    assert.deepEqual(toggledCalls, [
      {
        ids: [
          "SEMANTIC_REVIEW:python",
          "SEMANTIC_REVIEW:sql",
          "SEMANTIC_REVIEW:docker",
        ],
        checked: true,
      },
    ]);

    // Clicking 'Mở “Docker”' opens the closed row and focuses its first input.
    const jumpBtn = view.find(
      (n) => n.type === "button" && n.text() === "Mở “Docker”",
    );
    assert.ok(jumpBtn);
    jumpBtn.props.onClick();
    await view.flush();
    assert.equal(globalThis.document.activeElement?.type, "input");
    assert.equal(globalThis.document.activeElement?.props.value, "Docker");

    // Invalid cut-offs 3 and 3 in RubricEditorBlock disable both Lưu and Duyệt.
    view
      .find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "policy-cutoffs",
      )
      .props.onClick();
    await view.flush();
    view
      .find(
        (n) =>
          n.type === "input" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-review"),
      )
      .props.onChange({ target: { value: "3" } });
    await view.flush();
    view
      .find(
        (n) =>
          n.type === "input" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-hire"),
      )
      .props.onChange({ target: { value: "3" } });
    await view.flush();

    const draftBtn = view.find(
      (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
    );
    const approveBtn = view.find(
      (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
    );
    assert.equal(draftBtn.props.disabled, true);
    assert.equal(approveBtn.props.disabled, true);
    draftBtn.props.onClick();
    approveBtn.props.onClick();
    assert.deepEqual(saveCalls, []);
  } finally {
    view.unmount();
  }

  // Weight '1e2' lists one problem naming the criterion; neither button sends.
  const badWeightDef = {
    ...structuredClone(threeCriteriaDef),
    criteria: [
      { ...structuredClone(threeCriteriaDef.criteria[0]), weight: "1e2" },
    ],
  };
  assert.deepEqual(rubricProblems(badWeightDef, SAMPLE_BOUNDS), [
    {
      text: "Trọng số của “Lập trình Python” phải là số không âm, ví dụ 30 hoặc 30,5.",
      criterion: 0,
    },
  ]);
  const badWeightSaves = [];
  const badWeightView = mount(HarnessEditorBlock, {
    aiDraft: null,
    definition: badWeightDef,
    cutoffs: initialCutoffs(badWeightDef.policy),
    jds: [SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    currentJdId: SAMPLE_JD.id,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    report: null,
    reviewed: [],
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSave: (status) => {
      badWeightSaves.push(status);
    },
  });
  try {
    assert.ok(
      badWeightView
        .text()
        .includes(
          "Trọng số của “Lập trình Python” phải là số không âm, ví dụ 30 hoặc 30,5.",
        ),
    );
    const draftBtn = badWeightView.find(
      (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
    );
    const approveBtn = badWeightView.find(
      (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
    );
    assert.equal(draftBtn.props.disabled, true);
    assert.equal(approveBtn.props.disabled, true);
    draftBtn.props.onClick();
    approveBtn.props.onClick();
    assert.deepEqual(badWeightSaves, []);
  } finally {
    badWeightView.unmount();
  }

  // Total != 100 is allowed in draft and blocks approval only.
  const partialTotalDef = {
    ...structuredClone(threeCriteriaDef),
    criteria: [
      { ...structuredClone(threeCriteriaDef.criteria[0]), weight: "60" },
      { ...structuredClone(threeCriteriaDef.criteria[1]), weight: "30" },
    ],
  };
  const partialSaves = [];
  const partialView = mount(HarnessEditorBlock, {
    aiDraft: null,
    definition: partialTotalDef,
    cutoffs: initialCutoffs(partialTotalDef.policy),
    jds: [SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    currentJdId: SAMPLE_JD.id,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    report: null,
    reviewed: [],
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSave: (status) => {
      partialSaves.push(status);
    },
  });
  try {
    const draftBtn = partialView.find(
      (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
    );
    const approveBtn = partialView.find(
      (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
    );
    assert.equal(draftBtn.props.disabled, false);
    assert.equal(approveBtn.props.disabled, true);
    draftBtn.props.onClick();
    approveBtn.props.onClick();
    assert.deepEqual(partialSaves, ["draft"]);
  } finally {
    partialView.unmount();
  }

  // Sticky RubricBar shows plain-text lastResult with no live region and no bracket intervals.
  const barHtml = render(
    h(RubricBar, {
      total: "100",
      disabled: false,
      conflict: false,
      sendBlocker: null,
      approvalBlocker: null,
      lastResult: "Đã lưu nháp bộ tiêu chí bản 1.",
      onSave: noop,
    }),
  );
  assert.ok(barHtml.includes("sticky"));
  assert.ok(barHtml.includes("Đã lưu nháp bộ tiêu chí bản 1."));
  assert.equal(barHtml.includes('role="status"'), false);
  assert.equal(barHtml.includes("aria-live"), false);
  assert.equal(barHtml.includes("[2.5; 3.75)"), false);

  // RubricHistoryDetails consolidates version metadata, source ids, and exact intervals into ONE 'Chi tiết kỹ thuật'.
  const historyHtml = render(
    h(RubricHistoryDetails, {
      rubrics: [
        {
          ...SAMPLE_RUBRIC,
          definition: {
            ...SAMPLE_DEFINITION,
            policy: DEFAULT_POLICY,
            declared_engine: DEFAULT_ENGINE,
          },
        },
      ],
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      disabled: false,
      onUseRubric: noop,
    }),
  );
  assert.ok(historyHtml.includes(policySentence(DEFAULT_POLICY)));
  assert.equal(
    (historyHtml.match(/<summary\b[^>]*>Chi tiết kỹ thuật<\/summary>/gu) ?? [])
      .length,
    1,
    "each saved rubric card must have strictly one 'Chi tiết kỹ thuật' fold",
  );
  assert.equal(historyHtml.includes("Thông tin phiên bản bộ tiêu chí"), false);
  assert.equal(historyHtml.includes("Mã nguồn để tra cứu"), false);
});

test("B5: usePositionDraft drops removed reviewed warnings on report replacement; warnings-only 422 says tick message and focuses checks heading", async (t) => {
  const { usePositionDraft } = loadTsxModule(
    "apps/desktop/src/positions/use-position-draft.ts",
  );
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const authority = `${session.identity()?.instance_id}:${session.identity()?.tenant_id}:${session.identity()?.user_id}`;
  let latest = null;
  function DraftProbe() {
    latest = usePositionDraft({
      session,
      authority,
      scopeKey: "scope-b5-warnings",
      store: new Map(),
      initial: undefined,
      selected: SAMPLE_POSITION.id,
      position: SAMPLE_POSITION,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      rubrics: [],
    });
    return null;
  }
  const draftView = mount(DraftProbe, {});
  try {
    const warn = (id, code = "SEMANTIC_REVIEW") => ({
      id,
      code,
      criterion_key: "a",
      field: "criteria",
      severity: "warning",
      message: "Cảnh báo",
    });
    latest.setReport({
      weight_total: "100",
      approval_ready: false,
      execution_ready: false,
      issues: [
        warn("SEMANTIC_REVIEW:a"),
        warn("DURATION_GAP:a", "DURATION_GAP"),
      ],
    });
    latest.setReviewed(["SEMANTIC_REVIEW:a", "DURATION_GAP:a"]);
    await draftView.flush();
    assert.deepEqual(latest.reviewed, ["SEMANTIC_REVIEW:a", "DURATION_GAP:a"]);

    // Replacing report drops removed warning id and never adds a new unticked warning id.
    latest.setReport({
      weight_total: "100",
      approval_ready: false,
      execution_ready: false,
      issues: [warn("SEMANTIC_REVIEW:a"), warn("SEMANTIC_REVIEW:b")],
    });
    await draftView.flush();
    assert.deepEqual(latest.reviewed, ["SEMANTIC_REVIEW:a"]);
  } finally {
    draftView.unmount();
  }

  // Warnings-only RUBRIC_APPROVAL_INCOMPLETE refusal shows exact tick message and focuses checks heading.
  const noRubricPos = {
    ...SAMPLE_POSITION,
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [noRubricPos] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: noRubricPos };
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
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath.endsWith("/rubric-definitions")) {
        return {
          response: { ok: false, status: 422 },
          error: {
            code: "RUBRIC_APPROVAL_INCOMPLETE",
            message: "Chưa đủ điều kiện duyệt.",
            quality: {
              weight_total: "100",
              approval_ready: false,
              execution_ready: false,
              issues: [
                {
                  id: "SEMANTIC_REVIEW:python",
                  code: "SEMANTIC_REVIEW",
                  criterion_key: "python",
                  field: "criteria",
                  severity: "warning",
                  message: "Tác giả cần kiểm tra.",
                },
              ],
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const wsView = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: noRubricPos.id },
    onOpenIntake: noop,
  });
  try {
    await wsView.waitFor(
      () =>
        wsView.find(
          (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
        ) !== null && !wsView.text().includes("Đang tải danh sách vị trí"),
    );
    wsView
      .find((n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI")
      .props.onClick();
    await wsView.flush();
    wsView
      .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
      .props.onClick();
    await wsView.flush();
    wsView
      .find((n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới")
      .props.onClick();
    await wsView.waitFor(() =>
      wsView
        .text()
        .includes(
          "Còn phải xác nhận đã kiểm tra nội dung tiêu chí, rồi bấm Duyệt lại.",
        ),
    );
    assert.equal(globalThis.document.activeElement?.type, "h4");
    assert.equal(globalThis.document.activeElement?.text(), "Kết quả kiểm tra");
  } finally {
    wsView.unmount();
  }
});

test("B6: RubricAssistant has no JD dropdown, sends defaultJdId, warns when current JD changes mid-chat, and reports availability", async () => {
  const { RubricAssistant: HarnessAssistant } = loadTsxModule(
    "apps/desktop/src/positions/rubric-assistant.tsx",
  );
  const { session } = makeSessionAndAccess(["position.write"]);
  const jd2 = { ...SAMPLE_JD, id: "jd-2", version: 2 };
  const jd3 = { ...SAMPLE_JD, id: "jd-3", version: 3 };
  const posted = [];
  let returnUnavailable = false;
  session.client = () => ({
    POST: async (_path, options) => {
      posted.push(options.body);
      if (returnUnavailable) {
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "RUBRIC_ASSIST_UNAVAILABLE",
            message: "Trợ lý chưa sẵn sàng.",
            reason: "RUBRIC_ASSIST_DISABLED",
          },
        };
      }
      return {
        response: { ok: true, status: 202 },
        data: { draft_id: `draft-${String(posted.length)}` },
      };
    },
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: {
        state: "completed",
        queue_ahead: 0,
        error_code: null,
        message: null,
        result: {
          prompt_version: "rd-v1",
          turn: 1,
          definition: SAMPLE_DEFINITION,
          notes_vi: "",
          quality: { weight_total: "100", issues: [] },
        },
      },
    }),
  });

  const origSetTimeout = window.setTimeout;
  window.setTimeout = (fn, ms, ...args) =>
    origSetTimeout(fn, ms === 3000 ? 10 : ms, ...args);
  let appliedDrafts = 0;
  const availabilityEvents = [];
  const baseProps = {
    session,
    companyId: "comp-1",
    positionId: "pos-1",
    jds: [jd2, jd3],
    sources: [SAMPLE_SOURCE],
    defaultJdId: "jd-2",
    disabled: false,
    onApply: () => {
      appliedDrafts += 1;
      return true;
    },
    onAvailabilityChange: (available) => {
      availabilityEvents.push(available);
    },
  };
  const view = mount(HarnessAssistant, baseProps);
  try {
    assert.equal(
      view.findAll((n) => n.props?.role === "combobox").length,
      0,
      "must not render JD combobox",
    );
    assert.ok(view.text().includes("Trợ lý đọc JD bản 2 (đang dùng)."));
    assert.equal(
      view.find((n) => n.type === "textarea")?.props.value,
      "Soạn bộ tiêu chí theo mô tả công việc.",
    );

    view
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Cần Python" } });
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
      .props.onClick();
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Đưa lại vào biểu mẫu",
        ) !== null,
    );
    assert.equal(posted[0].jd_id, "jd-2");
    assert.equal(appliedDrafts, 1, "completed draft auto-applies once");

    // Current JD changes mid-conversation: keeps first JD and asks to start a new conversation.
    view.rerender({ ...baseProps, defaultJdId: "jd-3" });
    await view.flush();
    assert.ok(
      view
        .text()
        .includes(
          "JD đang dùng đã đổi sang bản 3. Bấm “Bắt đầu cuộc trao đổi mới” để trợ lý đọc bản này.",
        ),
    );
    view
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Thêm SQL" } });
    await view.flush();
    view
      .find(
        (n) => n.type === "button" && n.text().includes("Gửi yêu cầu chỉnh"),
      )
      .props.onClick();
    await view.waitFor(() => posted.length === 2);
    assert.equal(posted[1].jd_id, "jd-2");

    // Starting a new conversation picks up the new current JD, restores default prompt, and handles RUBRIC_ASSIST_UNAVAILABLE.
    await view.waitFor(
      () =>
        !view.find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Bắt đầu cuộc trao đổi mới"),
        )?.props.disabled,
    );
    view
      .find(
        (n) =>
          n.type === "button" && n.text().includes("Bắt đầu cuộc trao đổi mới"),
      )
      .props.onClick();
    await view.flush();
    assert.ok(view.text().includes("Trợ lý đọc JD bản 3 (đang dùng)."));
    assert.equal(
      view.find((n) => n.type === "textarea")?.props.value,
      "Soạn bộ tiêu chí theo mô tả công việc.",
    );

    returnUnavailable = true;
    view
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Thử lại" } });
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
      .props.onClick();
    await view.waitFor(() => availabilityEvents.at(-1) === false);
    assert.deepEqual(availabilityEvents, [true, true, false]);
  } finally {
    window.setTimeout = origSetTimeout;
    view.unmount();
  }
});

test("C4 + N1: positionNextStep, usePositionTab, reader/writer/archived headers, RubricTab fallback/fold/focus, JdComposerFieldset fold, and empty Hồ sơ copy", async () => {
  const { LivePositionDetails: HarnessDetails } = loadTsxModule(
    "apps/desktop/src/positions/reference-details.tsx",
  );
  const { RubricTab: HarnessRubricTab } = loadTsxModule(
    "apps/desktop/src/positions/rubric-tab.tsx",
  );
  const { JdComposerFieldset: HarnessJdComposer } = loadTsxModule(
    "apps/desktop/src/positions/jd-editor.tsx",
  );
  const { PositionApplications: HarnessPositionApps } = loadTsxModule(
    "apps/desktop/src/reports/position-applications.tsx",
  );

  // 1. positionNextStep rules.
  assert.deepEqual(
    positionNextStep({ authored_requirements: "absent", rubric_id: null }),
    {
      tab: "description",
      missing: ["mô tả công việc đã duyệt", "bộ tiêu chí đã duyệt"],
      action: "Duyệt mô tả công việc",
    },
  );
  assert.deepEqual(
    positionNextStep({ authored_requirements: "approved", rubric_id: null }),
    {
      tab: "criteria",
      missing: ["bộ tiêu chí đã duyệt"],
      action: "Soạn bộ tiêu chí",
    },
  );
  assert.equal(
    positionNextStep({ authored_requirements: "approved", rubric_id: "rub-1" }),
    null,
  );

  // 2. Position without rubric opens on Tiêu chí; Nguồn tab is gone, sourcesPanel sits in closed fold that auto-opens when source blocks approval; choosing Mô tả then refreshing stays on Mô tả.
  const noRubricPos = {
    ...SAMPLE_POSITION,
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  const detailBase = {
    page: { ...SAMPLE_PAGE, items: [noRubricPos] },
    position: noRubricPos,
    jds: [SAMPLE_JD],
    rubrics: [],
    selected: noRubricPos.id,
    search: "",
    loading: false,
    unavailable: false,
    disabled: false,
    canWrite: true,
    companyArchived: false,
    dirty: false,
    sourcesPanel: HarnessReact.createElement("p", null, "Khối nguồn tham khảo"),
    applicants: HarnessReact.createElement("div", null, "Ứng viên mẫu"),
    onSearch: noop,
    onSelect: noop,
    onNextPage: noop,
    onFirstPage: noop,
    hasPreviousPage: false,
    includeArchived: false,
    onArchived: noop,
    onRefresh: noop,
  };
  const tabView = mount(HarnessDetails, detailBase);
  const activeTabName = (v) =>
    v
      .find((n) => n.props?.role === "tab" && n.props?.["aria-selected"])
      ?.text();
  try {
    assert.equal(activeTabName(tabView), "Tiêu chí");
    assert.equal(
      tabView.find((n) => n.props?.role === "tab" && n.text() === "Nguồn"),
      null,
      "N1: 'Nguồn' tab must not exist",
    );
    const sourcesFold = () =>
      tabView.find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "position-sources",
      );
    assert.ok(sourcesFold());
    assert.equal(sourcesFold().text(), "Nâng cao: nguồn tham khảo");
    assert.equal(sourcesFold().props["aria-expanded"], false);
    // Kept mounted even while closed so typed text survives.
    assert.ok(tabView.text().includes("Khối nguồn tham khảo"));

    // Auto-opens when sourceBlocksApproval becomes true.
    tabView.rerender({ ...detailBase, sourceBlocksApproval: true });
    await tabView.flush();
    assert.equal(sourcesFold().props["aria-expanded"], true);

    assert.ok(tabView.text().includes("Chưa nhận được CV"));
    assert.ok(tabView.text().includes("Còn: bộ tiêu chí đã duyệt."));
    assert.ok(
      tabView.find(
        (n) => n.type === "button" && n.text() === "Soạn bộ tiêu chí",
      ),
    );

    tabView
      .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
      .props.onClick();
    await tabView.flush();
    assert.equal(activeTabName(tabView), "Mô tả");

    // Refreshing the same position keeps Mô tả selected even if readiness changes.
    tabView.rerender({
      ...detailBase,
      position: { ...SAMPLE_POSITION },
    });
    await tabView.flush();
    assert.equal(activeTabName(tabView), "Mô tả");
  } finally {
    tabView.unmount();
  }

  // Reader sees the missing line and no 'Soạn bộ tiêu chí' button.
  const readerView = mount(HarnessDetails, { ...detailBase, canWrite: false });
  try {
    assert.ok(readerView.text().includes("Chưa nhận được CV"));
    assert.ok(readerView.text().includes("Còn: bộ tiêu chí đã duyệt."));
    assert.equal(
      readerView.find(
        (n) => n.type === "button" && n.text() === "Soạn bộ tiêu chí",
      ),
      null,
    );
  } finally {
    readerView.unmount();
  }

  // Ready position opens on Hồ sơ (per Quyết định riêng); requestedTab overrides it.
  let intakeOpened = 0;
  const readyView = mount(HarnessDetails, {
    ...detailBase,
    position: SAMPLE_POSITION,
    rubrics: [SAMPLE_RUBRIC],
    onIntake: () => {
      intakeOpened += 1;
    },
  });
  try {
    assert.equal(activeTabName(readyView), "Hồ sơ");
    assert.ok(readyView.text().includes("Nhận được CV"));
    const intakeNavBtn = readyView.find(
      (n) => n.type === "button" && n.text() === "Nạp CV",
    );
    assert.ok(intakeNavBtn);
    readyView
      .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
      .props.onClick();
    await readyView.flush();
    assert.equal(activeTabName(readyView), "Mô tả");
    intakeNavBtn.props.onClick();
    await readyView.flush();
    assert.equal(activeTabName(readyView), "Hồ sơ");
    // One press opens the load dialog, not only its tab.
    assert.equal(intakeOpened, 1);
  } finally {
    readyView.unmount();
  }

  const requestedView = mount(HarnessDetails, {
    ...detailBase,
    position: SAMPLE_POSITION,
    rubrics: [SAMPLE_RUBRIC],
    requestedTab: "description",
  });
  try {
    assert.equal(activeTabName(requestedView), "Mô tả");
  } finally {
    requestedView.unmount();
  }

  // 3. RubricTab: an unavailable assistant promotes 'Tự soạn, không dùng AI' to default variant before assistant; opening editor folds assistant (stays mounted) and focuses form heading.
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  session.client = () => ({
    POST: async () => ({
      response: { ok: false, status: 409 },
      error: {
        code: "RUBRIC_ASSIST_UNAVAILABLE",
        message: "Trợ lý chưa sẵn sàng.",
        reason: "RUBRIC_ASSIST_DISABLED",
      },
    }),
  });
  function RubricTabHarness() {
    const [editor, setEditor] = HarnessReact.useState(false);
    const [serial, setSerial] = HarnessReact.useState(0);
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(DEFAULT_POLICY),
    );
    return HarnessReact.createElement(HarnessRubricTab, {
      session,
      companyId: "comp-1",
      position: SAMPLE_POSITION,
      canWrite: true,
      archived: false,
      currentJdId: SAMPLE_JD.id,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      rubrics: [],
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      conflict: false,
      rubricEditor: editor,
      rubricFormSerial: serial,
      aiDraft: null,
      definition: blankDefinition(SAMPLE_JD.id, "Bộ tiêu chí mẫu"),
      cutoffs,
      copiedFromJd: null,
      report: null,
      reviewed: [],
      onStartBlank: () => {
        setSerial((n) => n + 1);
        setEditor(true);
      },
      onApplyAiDraft: () => true,
      onReuseRubric: noop,
      onDefinitionChange: noop,
      onCutoffsChange: setCutoffs,
      onToggleReviewed: noop,
      onSaveRubric: noop,
      onUseRubric: noop,
      jdSourceDraft: null,
      onJdSourceDraftChange: noop,
    });
  }
  const rtView = mount(RubricTabHarness, {});
  const orderNodes = () =>
    rtView.findAll(
      (n) =>
        (n.type === "button" && n.text() === "Tự soạn, không dùng AI") ||
        (n.type === "section" &&
          n.props?.["aria-label"] === "Trợ lý soạn bộ tiêu chí"),
    );
  try {
    const before = orderNodes();
    assert.equal(before[0].type, "section");
    assert.equal(before[1].type, "button");
    assert.equal(before[1].props["data-variant"], "outline");

    // Type into assistant and trigger RUBRIC_ASSIST_UNAVAILABLE.
    rtView
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Ghi chú giữ lại" } });
    await rtView.flush();
    rtView
      .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
      .props.onClick();
    await rtView.waitFor(() =>
      rtView
        .text()
        .includes("Trợ lý AI chưa sẵn sàng. Bạn vẫn soạn bộ tiêu chí được."),
    );

    const after = orderNodes();
    assert.equal(after[0].type, "button");
    assert.equal(after[0].props["data-variant"], "default");
    assert.equal(after[1].type, "section");

    // Opening editor folds assistant (keeping typed text mounted) and focuses editor heading.
    after[0].props.onClick();
    await rtView.flush();
    assert.equal(globalThis.document.activeElement?.type, "h4");
    assert.equal(globalThis.document.activeElement?.text(), "Soạn bộ tiêu chí");
    const reopenFold = rtView.find(
      (n) =>
        n.type === "button" && n.props?.["data-fold"] === "rubric-assistant",
    );
    assert.ok(reopenFold);
    assert.equal(reopenFold.text(), "Mở lại trợ lý");
    assert.equal(reopenFold.props["aria-expanded"], false);
    // Assistant stayed mounted so typed requirement text is still there.
    const assistantTextarea = rtView.find(
      (n) => n.type === "textarea" && n.props?.value === "Ghi chú giữ lại",
    );
    assert.ok(assistantTextarea);
  } finally {
    rtView.unmount();
  }

  // 4. JdComposerFieldset folded state: open when no JD or unsaved, folded when current JD exists, folds after save.
  const jdProps = {
    disabled: false,
    jdContent: "",
    jdSource: "",
    referenceDate: "",
    constraints: SAMPLE_PAGE.constraints,
    hasCurrentJd: true,
    hasUnsaved: false,
    saveSerial: 0,
    openSerial: 0,
    onJdContentChange: noop,
    onJdSourceChange: noop,
    onReferenceDateChange: noop,
    onRequestSave: noop,
  };
  const foldedJdView = mount(HarnessJdComposer, jdProps);
  try {
    const foldBtn = () =>
      foldedJdView.find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      );
    assert.equal(foldBtn().text(), "Sửa JD");
    assert.equal(foldBtn().props["aria-expanded"], false);
    assert.equal(
      foldedJdView.find((n) => n.type === "textarea"),
      null,
    );

    foldBtn().props.onClick();
    await foldedJdView.flush();
    assert.equal(foldBtn().props["aria-expanded"], true);
    assert.ok(foldedJdView.find((n) => n.type === "textarea"));
    const jdAdvBtn = foldedJdView.find(
      (n) => n.type === "button" && n.props?.["data-fold"] === "jd-advanced",
    );
    assert.ok(jdAdvBtn);
    assert.equal(jdAdvBtn.text(), "Nâng cao");
    assert.equal(jdAdvBtn.props["aria-expanded"], false);
    const dateInput = foldedJdView.find(
      (n) => n.type === "input" && n.props?.type === "date",
    );
    assert.ok(dateInput);
    assert.ok(foldedJdView.text().includes("Tính số năm kinh nghiệm đến ngày"));
    assert.ok(foldedJdView.text().includes("Để trống nếu không cần."));

    foldedJdView.rerender({ ...jdProps, saveSerial: 1 });
    await foldedJdView.flush();
    assert.equal(foldBtn().props["aria-expanded"], false);
  } finally {
    foldedJdView.unmount();
  }

  const unsavedJdView = mount(HarnessJdComposer, {
    ...jdProps,
    jdContent: "Chưa lưu",
    hasUnsaved: true,
  });
  try {
    const foldBtn = unsavedJdView.find(
      (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
    );
    assert.equal(foldBtn.props["aria-expanded"], true);
    assert.ok(unsavedJdView.find((n) => n.type === "textarea"));
  } finally {
    unsavedJdView.unmount();
  }

  // 5. PositionApplications empty state shows Nạp CV guidance only when canIntake is true.
  const appsSession = makeSessionAndAccess(["position.read"]).session;
  appsSession.client = () => ({
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: {
        items: [],
        limit: 20,
        sort: "total_desc",
        as_of: "2026-12-01T00:00:00Z",
        next_after: null,
        constraints: { page_size: 20, max_page_size: 200 },
      },
    }),
  });
  const appsView = mount(HarnessPositionApps, {
    session: appsSession,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend",
    canIntake: true,
  });
  try {
    await appsView.waitFor(() =>
      appsView
        .text()
        .includes(
          "Chưa có hồ sơ nào. Bấm Nạp CV ở trên để đưa nhiều tệp PDF vào cùng lúc.",
        ),
    );
    assert.equal(appsView.text().includes("trang của ứng viên"), false);
  } finally {
    appsView.unmount();
  }

  const appsReadOnlyView = mount(HarnessPositionApps, {
    session: appsSession,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend",
    canIntake: false,
  });
  try {
    await appsReadOnlyView.waitFor(() =>
      appsReadOnlyView.text().includes("Chưa có hồ sơ nào."),
    );
    assert.equal(appsReadOnlyView.text().includes("Bấm Nạp CV ở trên"), false);
  } finally {
    appsReadOnlyView.unmount();
  }

  // 6. SourcesDetails uses 'Chi tiết kỹ thuật' for source version metadata.
  const { SourcesDetails: HarnessSourcesDetails } = loadTsxModule(
    "apps/desktop/src/positions/sources-panel.tsx",
  );
  const srcView = mount(HarnessSourcesDetails, {
    sources: [SAMPLE_SOURCE],
    sourceDraft: { title: "", content: "", provenance: "", license: "" },
    sourceBase: null,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    onUseSource: noop,
    onDraftChange: noop,
    onSave: noop,
  });
  try {
    assert.ok(srcView.text().includes("Chi tiết kỹ thuật"));
    assert.equal(srcView.text().includes("Thông tin phiên bản nguồn"), false);
  } finally {
    srcView.unmount();
  }
});

test("C5: RubricSourceFromJd gating, validation, submission payload, and attachSource preserving Nguồn draft", async (t) => {
  const { RubricTab: HarnessRubricTab } = loadTsxModule(
    "apps/desktop/src/positions/rubric-tab.tsx",
  );
  const { jdSourceEdits } = loadTsxModule(
    "apps/desktop/src/positions/jd-source.ts",
  );
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const approvedJd = {
    ...SAMPLE_JD,
    id: "jd-c5",
    version: 3,
    status: "approved",
  };
  const draftJd = {
    ...SAMPLE_JD,
    id: "jd-c5-draft",
    version: 3,
    status: "draft",
  };
  const tabBase = {
    session,
    companyId: "comp-1",
    position: SAMPLE_POSITION,
    canWrite: true,
    archived: false,
    currentJdId: approvedJd.id,
    jds: [approvedJd],
    sources: [],
    rubrics: [],
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    rubricEditor: false,
    rubricFormSerial: 0,
    aiDraft: null,
    definition: blankDefinition(approvedJd.id, "Bộ tiêu chí"),
    copiedFromJd: null,
    report: null,
    reviewed: [],
    onStartBlank: noop,
    onApplyAiDraft: () => true,
    onReuseRubric: noop,
    onDefinitionChange: noop,
    onToggleReviewed: noop,
    onSaveRubric: noop,
    onUseRubric: noop,
    jdSourceDraft: null,
    onJdSourceDraftChange: noop,
    onSubmitJdSource: async () => {},
  };

  // 1. Draft JD or existing approved source: C5 block is not rendered.
  const draftJdView = mount(HarnessRubricTab, {
    ...tabBase,
    currentJdId: draftJd.id,
    jds: [draftJd],
  });
  try {
    assert.equal(
      draftJdView.text().includes("Dùng JD đã duyệt làm nguồn"),
      false,
    );
  } finally {
    draftJdView.unmount();
  }

  const withApprovedSourceView = mount(HarnessRubricTab, {
    ...tabBase,
    sources: [SAMPLE_SOURCE],
  });
  try {
    assert.equal(
      withApprovedSourceView.text().includes("Dùng JD đã duyệt làm nguồn"),
      false,
    );
  } finally {
    withApprovedSourceView.unmount();
  }

  // 2. Approved JD with no approved source: 4 prefilled fields; clearing usage right disables button; click sends the 4 texts.
  const submitted = [];
  function C5TabHarness() {
    const [jdSourceDraft, setJdSourceDraft] = HarnessReact.useState(null);
    return HarnessReact.createElement(HarnessRubricTab, {
      ...tabBase,
      jdSourceDraft,
      onJdSourceDraftChange: (jd, next) => {
        setJdSourceDraft(jdSourceEdits(jd, next));
      },
      onSubmitJdSource: async (draft) => {
        submitted.push(draft);
      },
    });
  }
  const c5View = mount(C5TabHarness, {});
  try {
    assert.ok(c5View.text().includes("Dùng JD đã duyệt làm nguồn"));
    assert.ok(
      c5View
        .text()
        .includes(
          "Kiểm tra bốn ô dưới đây rồi bấm. Sửa quyền sử dụng nếu khách hàng nêu khác.",
        ),
    );
    const fieldset = c5View.find(
      (n) =>
        n.type === "fieldset" &&
        n.text().includes("Dùng JD đã duyệt làm nguồn"),
    );
    assert.ok(fieldset);
    const c5Textareas = c5View.findAll((n) => n.type === "textarea").slice(-4);
    assert.equal(c5Textareas[0].props.value, "JD bản 3");
    assert.equal(
      c5Textareas[1].props.value,
      "Yêu cầu tuyển dụng trong mô tả công việc (JD) bản 3 đã duyệt của vị trí này. Toàn văn xem ở thẻ Mô tả.",
    );
    assert.equal(c5Textareas[2].props.value, "Phòng kỹ thuật");
    assert.equal(
      c5Textareas[3].props.value,
      "Khách hàng cung cấp mô tả công việc này để tuyển dụng; dùng nội bộ để soạn tiêu chí và chấm hồ sơ.",
    );

    const submitBtn = () =>
      c5View.find(
        (n) => n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
      );
    assert.equal(submitBtn().props.disabled, false);

    // Clearing usage right disables the button.
    c5Textareas[3].props.onChange({ target: { value: "   " } });
    await c5View.flush();
    assert.equal(submitBtn().props.disabled, true);

    // Restoring custom usage right enables the button and sends all 4 texts.
    c5Textareas[3].props.onChange({
      target: { value: "Dùng nội bộ theo email khách hàng." },
    });
    await c5View.flush();
    assert.equal(submitBtn().props.disabled, false);
    submitBtn().props.onClick();
    await c5View.flush();
    assert.deepEqual(submitted, [
      {
        title: "JD bản 3",
        content:
          "Yêu cầu tuyển dụng trong mô tả công việc (JD) bản 3 đã duyệt của vị trí này. Toàn văn xem ở thẻ Mô tả.",
        provenance: "Phòng kỹ thuật",
        license: "Dùng nội bộ theo email khách hàng.",
      },
    ]);
  } finally {
    c5View.unmount();
  }

  // 3. Full PositionWorkspace flow: 2 criteria without source get new id, 1 criterion with existing draft source stays unchanged, and Nguồn draft text survives.
  const draftSource = {
    ...SAMPLE_SOURCE,
    id: "src-draft-existing",
    version: 1,
    status: "draft",
    title: "Nguồn nháp sẵn",
  };
  let posState = {
    ...SAMPLE_POSITION,
    revision: 4,
    current_jd_id: approvedJd.id,
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  let liveSources = [draftSource];
  const postedSources = [];
  const postedRubrics = [];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [posState] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: posState };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [approvedJd], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: liveSources, next_after_version: null },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/job-source-versions")) {
        postedSources.push(structuredClone(options.body));
        posState = { ...posState, revision: posState.revision + 1 };
        const createdSource = {
          ...SAMPLE_SOURCE,
          id: "src-from-jd",
          version: 2,
          previous_id: options.body.previous_id,
          status: options.body.status,
          title: options.body.title,
          content: options.body.content,
          provenance: options.body.provenance,
          license: options.body.license,
        };
        liveSources = [...liveSources, createdSource];
        return {
          response: { ok: true, status: 201 },
          data: { position_revision: posState.revision, source: createdSource },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        postedRubrics.push(structuredClone(options.body));
        posState = { ...posState, revision: posState.revision + 1 };
        return {
          response: { ok: true, status: 201 },
          data: {
            position_revision: posState.revision,
            rubric: {
              ...SAMPLE_RUBRIC,
              id: "rub-c5-1",
              version: 1,
              status: options.body.status,
              definition: options.body.definition,
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const wsView = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: posState.id },
    onOpenIntake: noop,
  });
  try {
    await wsView.waitFor(
      () =>
        wsView.find(
          (n) =>
            n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
        ) !== null && !wsView.text().includes("Đang tải danh sách vị trí"),
    );

    // Type text into the folded Nguồn draft first, then fold it back.
    const sourcesFold = wsView.find(
      (n) =>
        n.type === "button" && n.props?.["data-fold"] === "position-sources",
    );
    sourcesFold.props.onClick();
    await wsView.flush();
    const sourcesSection = wsView.find(
      (n) => n.props?.["aria-label"] === "Nguồn tham khảo của vị trí",
    );
    assert.ok(sourcesSection);
    const nguonTitle = wsView
      .findAll(
        (n) =>
          n.type === "textarea" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-title"),
      )
      .find((n) => n.props.value === "");
    assert.ok(nguonTitle);
    nguonTitle.props.onChange({
      target: { value: "Bản nháp đang gõ ở mục Nguồn" },
    });
    await wsView.flush();
    sourcesFold.props.onClick();
    await wsView.flush();

    // Open blank rubric editor with 3 criteria: criteria 1 & 2 have NO source, criterion 3 has existing draftSource.
    wsView
      .find((n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI")
      .props.onClick();
    await wsView.flush();
    for (const name of ["Tiêu chí 1", "Tiêu chí 2", "Tiêu chí 3"]) {
      wsView
        .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
        .props.onClick();
      await wsView.flush();
      const input = wsView.find(
        (n) =>
          n.type === "input" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-title") &&
          n.props.value === "",
      );
      input.props.onChange({ target: { value: name } });
      await wsView.flush();
    }
    // Attach existing draftSource ONLY to criterion 3 (currently open).
    const existingSrcBox = wsView.find(
      (n) =>
        n.props?.role === "checkbox" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith(`-src-${draftSource.id}`),
    );
    assert.ok(existingSrcBox);
    existingSrcBox.props.onClick();
    await wsView.flush();

    // Trigger C5 "Dùng JD đã duyệt làm nguồn".
    wsView
      .find(
        (n) => n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
      )
      .props.onClick();
    await wsView.waitFor(
      () =>
        postedSources.length === 1 &&
        wsView.text().includes("Đã duyệt nguồn.") &&
        !wsView.text().includes("Đang tải danh sách vị trí"),
    );

    assert.equal(postedSources[0].status, "approved");
    assert.equal(postedSources[0].previous_id, null);
    assert.equal(postedSources[0].expected_revision, 4);
    assert.equal(postedSources[0].title, "JD bản 3");

    // Nguồn draft text must stay intact after C5 save!
    const keptNguonTitle = wsView.find(
      (n) =>
        n.type === "textarea" &&
        n.props?.value === "Bản nháp đang gõ ở mục Nguồn",
    );
    assert.ok(keptNguonTitle, "typed text in Nguồn draft must remain intact");

    // Save rubric draft to inspect exact source_ids and expected_revision sent.
    wsView
      .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
      .props.onClick();
    await wsView.waitFor(() => postedRubrics.length === 1);
    assert.equal(postedRubrics[0].expected_revision, 5);
    assert.deepEqual(
      postedRubrics[0].definition.criteria.map((c) => c.source_ids),
      [["src-from-jd"], ["src-from-jd"], [draftSource.id]],
    );
  } finally {
    wsView.unmount();
  }
});

test("Fix 1 + Fix 7: RubricPolicyEditor accepts decimal-comma intervals without throwing, rejects abc, and focuses Đổi ngưỡng on transition to 3-band", async () => {
  const { RubricPolicyEditor: HarnessPolicyEditor } = loadTsxModule(
    "apps/desktop/src/positions/rubric-policy-editor.tsx",
  );

  // Mounting directly on 3-band policy must not steal focus onto Đổi ngưỡng.
  const mountedThreeBand = mount(HarnessPolicyEditor, {
    policy: structuredClone(DEFAULT_POLICY),
    onChange: noop,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    cutoffs: initialCutoffs(DEFAULT_POLICY),
    onCutoffsChange: noop,
  });
  try {
    assert.equal(globalThis.document.activeElement, null);
  } finally {
    mountedThreeBand.unmount();
  }

  let latestPolicy = { ...structuredClone(DEFAULT_POLICY), intervals: [] };
  function CustomIntervalHarness({ initialPolicy }) {
    const [policy, setPolicy] = HarnessReact.useState(() =>
      structuredClone(initialPolicy),
    );
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(initialPolicy),
    );
    latestPolicy = policy;
    return HarnessReact.createElement(HarnessPolicyEditor, {
      policy,
      onChange: setPolicy,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      cutoffs,
      onCutoffsChange: setCutoffs,
    });
  }

  const fillInterval = async (
    view,
    { lower, upper, lowerEdge, upperEdge, label },
  ) => {
    view
      .find(
        (n) =>
          n.type === "input" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-lower"),
      )
      .props.onChange({ target: { value: lower } });
    view
      .find(
        (n) =>
          n.type === "input" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-upper"),
      )
      .props.onChange({ target: { value: upper } });
    const edgeOpts = (val) =>
      view.findAll(
        (n) => n.props?.role === "option" && n.props?.["data-value"] === val,
      );
    edgeOpts(lowerEdge)[0].props.onClick();
    edgeOpts(upperEdge)[1].props.onClick();
    const labelOpt = view
      .findAll(
        (n) => n.props?.role === "option" && n.props?.["data-value"] === label,
      )
      .at(-1);
    assert.ok(labelOpt);
    labelOpt.props.onClick();
    await view.flush();
  };

  const view = mount(CustomIntervalHarness, { initialPolicy: latestPolicy });
  try {
    // Non-numeric 'abc' keeps Thêm khoảng disabled and cannot be added.
    await fillInterval(view, {
      lower: "abc",
      upper: "2,5",
      lowerEdge: "yes",
      upperEdge: "no",
      label: "loai",
    });
    const addBtn = () =>
      view.find((n) => n.type === "button" && n.text().includes("Thêm khoảng"));
    assert.equal(addBtn().props.disabled, true);
    addBtn().props.onClick();
    await view.flush();
    assert.equal(latestPolicy.intervals.length, 0);

    // Three decimal-comma intervals 1–2,5–3,75–5 switch cleanly to 3-band view and focus Đổi ngưỡng.
    for (const band of [
      {
        lower: "1",
        upper: "2,5",
        lowerEdge: "yes",
        upperEdge: "no",
        label: "loai",
      },
      {
        lower: "2,5",
        upper: "3,75",
        lowerEdge: "yes",
        upperEdge: "no",
        label: "xem_xet",
      },
      {
        lower: "3,75",
        upper: "5",
        lowerEdge: "yes",
        upperEdge: "yes",
        label: "tot",
      },
    ]) {
      await fillInterval(view, band);
      assert.equal(addBtn().props.disabled, false);
      addBtn().props.onClick();
      await view.flush();
    }

    assert.deepEqual(
      latestPolicy.intervals.map((i) => [i.lower, i.upper]),
      [
        ["1", "2.5"],
        ["2.5", "3.75"],
        ["3.75", "5"],
      ],
    );
    assert.equal(
      globalThis.document.activeElement?.props?.["data-fold"],
      "policy-cutoffs",
    );
    assert.ok(globalThis.document.activeElement?.text().includes("Đổi ngưỡng"));
  } finally {
    view.unmount();
  }

  // Clicking 'Dùng ba ngưỡng mặc định' from a 4-interval policy focuses 'Đổi ngưỡng'.
  const fourIntervals = {
    ...structuredClone(DEFAULT_POLICY),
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
  const defaultSwitchView = mount(CustomIntervalHarness, {
    initialPolicy: fourIntervals,
  });
  try {
    defaultSwitchView
      .find(
        (n) => n.type === "button" && n.text() === "Dùng ba ngưỡng mặc định",
      )
      .props.onClick();
    await defaultSwitchView.flush();
    assert.equal(
      globalThis.document.activeElement?.props?.["data-fold"],
      "policy-cutoffs",
    );
    assert.ok(globalThis.document.activeElement?.text().includes("Đổi ngưỡng"));
  } finally {
    defaultSwitchView.unmount();
  }
});

test("Fix 2: invalid cut-off text '4,' survives remount in draftStore and asks confirmation before switching position", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const pos1 = {
    ...SAMPLE_POSITION,
    id: "pos-cut-1",
    title: "Vị trí ngưỡng 1",
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  const pos2 = {
    ...SAMPLE_POSITION,
    id: "pos-cut-2",
    title: "Vị trí ngưỡng 2",
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  session.client = () => ({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [pos1, pos2] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        const pid = options?.params?.path?.position_id;
        return {
          response: { ok: true, status: 200 },
          data: pid === pos2.id ? pos2 : pos1,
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
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const originalConfirm = globalThis.window.confirm;
  const confirmCalls = [];
  globalThis.window.confirm = (msg) => {
    confirmCalls.push(msg);
    return false;
  };
  const firstView = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: pos1.id },
    onOpenIntake: noop,
  });
  try {
    await firstView.waitFor(
      () =>
        firstView.find(
          (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
        ) !== null && !firstView.text().includes("Đang tải danh sách vị trí"),
    );
    firstView
      .find((n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI")
      .props.onClick();
    await firstView.flush();
    firstView
      .find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "policy-cutoffs",
      )
      .props.onClick();
    await firstView.flush();
    firstView
      .find(
        (n) =>
          n.type === "input" &&
          typeof n.props?.id === "string" &&
          n.props.id.endsWith("-hire"),
      )
      .props.onChange({ target: { value: "4," } });
    await firstView.flush();

    assert.ok(firstView.text().includes("Có nội dung chưa lưu."));
    assert.ok(
      firstView
        .text()
        .includes(
          "Ngưỡng phải là số lớn hơn 1, nhỏ hơn 5, và ngưỡng Tuyển phải cao hơn ngưỡng Xem xét.",
        ),
    );
    assert.equal(
      firstView.find(
        (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
      ).props.disabled,
      true,
    );

    // Selecting another position prompts about unsaved content.
    firstView
      .find(
        (n) =>
          n.type === "button" &&
          n.props?.["aria-pressed"] === false &&
          n.text().includes("Vị trí ngưỡng 2"),
      )
      .props.onClick();
    await firstView.flush();
    assert.equal(confirmCalls.length, 1);
    assert.ok(confirmCalls[0].includes("Nội dung chưa lưu"));
  } finally {
    if (originalConfirm === undefined) delete globalThis.window.confirm;
    else globalThis.window.confirm = originalConfirm;
    firstView.unmount();
  }

  // Remounting preserves the invalid '4,' text, the error, and blocked buttons.
  const remounted = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    onOpenIntake: noop,
  });
  try {
    await remounted.waitFor(
      () =>
        remounted.find(
          (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
        ) !== null && !remounted.text().includes("Đang tải danh sách vị trí"),
    );
    const hireInput = remounted.find(
      (n) =>
        n.type === "input" &&
        typeof n.props?.id === "string" &&
        n.props.id.endsWith("-hire"),
    );
    assert.equal(hireInput?.props.value, "4,");
    assert.ok(
      remounted
        .text()
        .includes(
          "Ngưỡng phải là số lớn hơn 1, nhỏ hơn 5, và ngưỡng Tuyển phải cao hơn ngưỡng Xem xét.",
        ),
    );
    assert.equal(
      remounted.find(
        (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
      ).props.disabled,
      true,
    );
    assert.equal(
      remounted.find(
        (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
      ).props.disabled,
      true,
    );
  } finally {
    remounted.unmount();
  }
});

test("Fix 5: removing a criterion filters stale warning and error issues so ticking sends only remaining ids", async () => {
  const { RubricEditorBlock: HarnessEditorBlock } = loadTsxModule(
    "apps/desktop/src/positions/rubric-panel.tsx",
  );
  const threeCriteriaDef = {
    ...structuredClone(SAMPLE_DEFINITION),
    policy: structuredClone(DEFAULT_POLICY),
    criteria: [
      {
        ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
        key: "python",
        title: "Python",
        weight: "50",
      },
      {
        ...structuredClone(SAMPLE_DEFINITION.criteria[1]),
        key: "sql",
        title: "SQL",
        weight: "33",
      },
      {
        ...structuredClone(SAMPLE_DEFINITION.criteria[1]),
        key: "docker",
        title: "Docker",
        weight: "17",
      },
    ],
  };
  const staleReport = {
    weight_total: "100",
    approval_ready: false,
    execution_ready: false,
    issues: [
      {
        id: "POLICY_MISSING",
        code: "POLICY_MISSING",
        criterion_key: null,
        field: "policy",
        severity: "error",
        message: "Thêm các khoảng điểm ở phần Chính sách khuyến nghị.",
      },
      {
        id: "SOURCE_REFERENCE_REQUIRED:docker",
        code: "SOURCE_REFERENCE_REQUIRED",
        criterion_key: "docker",
        field: "source_ids",
        severity: "error",
        message: "Chọn ít nhất một nguồn đã duyệt cho tiêu chí.",
      },
      ...["python", "sql", "docker"].map((key) => ({
        id: `SEMANTIC_REVIEW:${key}`,
        code: "SEMANTIC_REVIEW",
        criterion_key: key,
        field: "criteria",
        severity: "warning",
        message: "Tác giả cần kiểm tra.",
      })),
    ],
  };
  const toggled = [];
  function StaleWarningHarness() {
    const [def, setDef] = HarnessReact.useState(threeCriteriaDef);
    const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
      initialCutoffs(threeCriteriaDef.policy),
    );
    return HarnessReact.createElement(HarnessEditorBlock, {
      aiDraft: null,
      definition: def,
      cutoffs,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      currentJdId: SAMPLE_JD.id,
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      conflict: false,
      report: staleReport,
      reviewed: [],
      onDefinitionChange: setDef,
      onCutoffsChange: setCutoffs,
      onToggleReviewed: (ids, checked) => {
        toggled.push({ ids, checked });
      },
      onSave: noop,
    });
  }
  const view = mount(StaleWarningHarness, {});
  try {
    assert.ok(
      view.text().includes("Tôi đã đọc và kiểm tra nội dung của 3 tiêu chí."),
    );
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.props?.["aria-label"] === "Bỏ tiêu chí — Docker",
      )
      .props.onClick();
    await view.flush();

    assert.ok(
      view.text().includes("Tôi đã đọc và kiểm tra nội dung của 2 tiêu chí."),
    );
    assert.equal(
      view.text().includes("Chọn ít nhất một nguồn đã duyệt cho tiêu chí."),
      false,
    );
    assert.ok(
      view
        .text()
        .includes("Thêm các khoảng điểm ở phần Chính sách khuyến nghị."),
    );
    view
      .find(
        (n) =>
          n.props?.role === "checkbox" &&
          typeof n.props?.id === "string" &&
          n.props.id.includes("-warn-SEMANTIC_REVIEW"),
      )
      .props.onClick();
    await view.flush();
    assert.deepEqual(toggled, [
      {
        ids: ["SEMANTIC_REVIEW:python", "SEMANTIC_REVIEW:sql"],
        checked: true,
      },
    ]);
  } finally {
    view.unmount();
  }
});

test("a source error of a criterion that was removed does not open the sources fold", () => {
  const [kept, removed] = SAMPLE_DEFINITION.criteria;
  const definition = {
    ...SAMPLE_DEFINITION,
    criteria: [{ ...kept, source_ids: [] }],
  };
  const report = (key) => ({
    weight_total: "100",
    approval_ready: false,
    execution_ready: false,
    issues: [
      {
        id: `SOURCE_REFERENCE_REQUIRED:${key}`,
        code: "SOURCE_REFERENCE_REQUIRED",
        criterion_key: key,
        field: "source_ids",
        severity: "error",
        message: "Chọn ít nhất một nguồn đã duyệt cho tiêu chí.",
      },
    ],
  });
  assert.equal(
    rubricSourceBlocksApproval(definition, [], report(kept.key)),
    true,
  );
  assert.equal(
    rubricSourceBlocksApproval(definition, [], report(removed.key)),
    false,
  );
});

test("approving a rubric moves the authoring panel below it without remounting what is typed there", async () => {
  const { LivePositionDetails: HarnessDetails } = loadTsxModule(
    "apps/desktop/src/positions/reference-details.tsx",
  );
  function TypedPanel() {
    const [text, setText] = HarnessReact.useState("");
    return HarnessReact.createElement("textarea", {
      id: "typed-panel",
      value: text,
      onChange: (event) => {
        setText(event.target.value);
      },
    });
  }
  const props = {
    page: SAMPLE_PAGE,
    position: {
      ...SAMPLE_POSITION,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    },
    jds: [SAMPLE_JD],
    rubrics: [],
    selected: SAMPLE_POSITION.id,
    search: "",
    loading: false,
    unavailable: false,
    disabled: false,
    canWrite: true,
    rubricPanel: HarnessReact.createElement(TypedPanel),
    applicants: null,
    onSearch: noop,
    onSelect: noop,
    onNextPage: noop,
    onFirstPage: noop,
    hasPreviousPage: false,
    includeArchived: false,
    onArchived: noop,
    onRefresh: noop,
  };
  const view = mount(HarnessDetails, props);
  const typed = () => view.find((n) => n.props?.id === "typed-panel");
  try {
    typed().props.onChange({ target: { value: "Cần thêm SQL" } });
    await view.flush();
    view.rerender({
      ...props,
      position: SAMPLE_POSITION,
      rubrics: [SAMPLE_RUBRIC],
    });
    await view.flush();
    assert.ok(view.text().includes(SAMPLE_RUBRIC.definition.title));
    assert.equal(typed().props.value, "Cần thêm SQL");
  } finally {
    view.unmount();
  }
});

test("Fix 6: RubricTab clears assistantUnavailable only when a later draft completes, returning Tự soạn to outline", async () => {
  const { RubricTab: HarnessRubricTab } = loadTsxModule(
    "apps/desktop/src/positions/rubric-tab.tsx",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  let postCalls = 0;
  let pollCalls = 0;
  session.client = () => ({
    POST: async () => {
      postCalls += 1;
      if (postCalls === 1) {
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "RUBRIC_ASSIST_UNAVAILABLE",
            message: "Trợ lý chưa sẵn sàng.",
            reason: "LOCAL_AI_CHECKING",
          },
        };
      }
      return {
        response: { ok: true, status: 202 },
        data: { draft_id: "d-ok" },
      };
    },
    GET: async () => {
      pollCalls += 1;
      if (pollCalls === 1) {
        return {
          response: { ok: true, status: 200 },
          data: {
            state: "queued",
            queue_ahead: 1,
            error_code: null,
            message: null,
            result: null,
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          state: "completed",
          queue_ahead: 0,
          error_code: null,
          message: null,
          result: {
            prompt_version: "rd-v1",
            turn: 1,
            definition: SAMPLE_DEFINITION,
            notes_vi: "",
            quality: { weight_total: "100", issues: [] },
          },
        },
      };
    },
  });

  const origSetTimeout = window.setTimeout;
  window.setTimeout = (fn, ms, ...args) =>
    origSetTimeout(fn, ms === 3000 ? 10 : ms, ...args);
  const view = mount(HarnessRubricTab, {
    session,
    companyId: "comp-1",
    position: SAMPLE_POSITION,
    canWrite: true,
    archived: false,
    currentJdId: SAMPLE_JD.id,
    jds: [SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    rubrics: [],
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    rubricEditor: false,
    rubricFormSerial: 0,
    aiDraft: null,
    definition: blankDefinition(SAMPLE_JD.id, "Mẫu"),
    cutoffs: initialCutoffs(DEFAULT_POLICY),
    copiedFromJd: null,
    report: null,
    reviewed: [],
    onStartBlank: noop,
    onApplyAiDraft: () => true,
    onReuseRubric: noop,
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSaveRubric: noop,
    onUseRubric: noop,
    jdSourceDraft: null,
    onJdSourceDraftChange: noop,
  });
  const manualBtn = () =>
    view.find(
      (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
    );
  try {
    view
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Lần 1" } });
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
      .props.onClick();
    await view.waitFor(() =>
      view
        .text()
        .includes("Trợ lý AI chưa sẵn sàng. Bạn vẫn soạn bộ tiêu chí được."),
    );
    assert.equal(manualBtn().props["data-variant"], "default");

    // Retry: 202 queued keeps notice; completed clears notice and restores outline variant.
    view
      .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
      .props.onClick();
    await view.waitFor(() => view.text().includes("còn 1 việc trước"));
    assert.ok(
      view
        .text()
        .includes("Trợ lý AI chưa sẵn sàng. Bạn vẫn soạn bộ tiêu chí được."),
    );
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Đưa lại vào biểu mẫu",
        ) !== null,
    );
    assert.equal(
      view
        .text()
        .includes("Trợ lý AI chưa sẵn sàng. Bạn vẫn soạn bộ tiêu chí được."),
      false,
    );
    assert.equal(manualBtn().props["data-variant"], "outline");
  } finally {
    window.setTimeout = origSetTimeout;
    view.unmount();
  }
});

test("Fix 8: four-interval custom policy renders plain Vietnamese with no '[' outside Chi tiết kỹ thuật", () => {
  const { RubricPolicyEditor } = loadTsxModule(
    "apps/desktop/src/positions/rubric-policy-editor.tsx",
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

  const historyHtml = render(
    h(RubricHistoryDetails, {
      rubrics: [
        {
          ...SAMPLE_RUBRIC,
          definition: {
            ...SAMPLE_DEFINITION,
            policy: fourBandPolicy,
            declared_engine: DEFAULT_ENGINE,
          },
        },
      ],
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      disabled: false,
      onUseRubric: noop,
    }),
  );
  const visibleText = (html) => html.replace(/<[^>]+>/gu, " ");
  const techDetailsMatch =
    /<details\b[^>]*>(?:(?!<details\b)[\s\S])*?Chi tiết kỹ thuật[\s\S]*?<\/details>/u.exec(
      historyHtml,
    );
  assert.ok(techDetailsMatch);
  assert.ok(visibleText(techDetailsMatch[0]).includes("[1; 2)"));
  const outsideTechnical = visibleText(
    historyHtml.replace(techDetailsMatch[0], ""),
  );
  assert.equal(outsideTechnical.includes("["), false);
  assert.ok(outsideTechnical.includes("từ 1 đến dưới 2 Loại"));

  const policyView = mount(RubricPolicyEditor, {
    policy: fourBandPolicy,
    onChange: noop,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    cutoffs: null,
    onCutoffsChange: noop,
  });
  try {
    assert.equal(policyView.text().includes("["), false);
    assert.ok(policyView.text().includes("từ 1 đến dưới 2: Loại"));
  } finally {
    policyView.unmount();
  }
});

test("Fix 9: RubricBar shows sendBlocker or conflict with aria-describedby on both buttons and no role=alert", () => {
  const { RubricEditorBlock: HarnessEditorBlock } = loadTsxModule(
    "apps/desktop/src/positions/rubric-panel.tsx",
  );
  const badDef = {
    ...structuredClone(SAMPLE_DEFINITION),
    jd_id: "",
    policy: structuredClone(DEFAULT_POLICY),
    criteria: [
      { ...structuredClone(SAMPLE_DEFINITION.criteria[0]), weight: "1e2" },
    ],
  };

  // Multiple form problems: bar describes first problem + remaining count on both buttons, no role=alert.
  const multiView = mount(HarnessEditorBlock, {
    aiDraft: null,
    definition: badDef,
    cutoffs: initialCutoffs(DEFAULT_POLICY),
    jds: [SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    currentJdId: SAMPLE_JD.id,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    report: null,
    reviewed: [],
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSave: noop,
  });
  try {
    const draftBtn = multiView.find(
      (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
    );
    const approveBtn = multiView.find(
      (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
    );
    assert.equal(draftBtn.props.disabled, true);
    assert.equal(approveBtn.props.disabled, true);
    assert.ok(draftBtn.props["aria-describedby"]);
    assert.equal(
      draftBtn.props["aria-describedby"],
      approveBtn.props["aria-describedby"],
    );
    const blockerP = multiView.find(
      (n) =>
        n.type === "p" && n.props?.id === draftBtn.props["aria-describedby"],
    );
    assert.ok(blockerP);
    assert.equal(blockerP.props.role, undefined);
    assert.ok(blockerP.text().includes("Chưa chọn JD cho bộ tiêu chí."));
    assert.ok(blockerP.text().includes("Còn 1 mục khác cần sửa."));
  } finally {
    multiView.unmount();
  }

  // Conflict explains how to reload and reapply on both buttons.
  const conflictView = mount(HarnessEditorBlock, {
    aiDraft: null,
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      policy: structuredClone(DEFAULT_POLICY),
    },
    cutoffs: initialCutoffs(DEFAULT_POLICY),
    jds: [SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    currentJdId: SAMPLE_JD.id,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: true,
    report: null,
    reviewed: [],
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSave: noop,
  });
  try {
    const draftBtn = conflictView.find(
      (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
    );
    const approveBtn = conflictView.find(
      (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
    );
    assert.ok(draftBtn.props["aria-describedby"]);
    assert.equal(
      draftBtn.props["aria-describedby"],
      approveBtn.props["aria-describedby"],
    );
    const blockerP = conflictView.find(
      (n) =>
        n.type === "p" && n.props?.id === draftBtn.props["aria-describedby"],
    );
    assert.ok(blockerP.text().includes("Tải lại"));
    assert.equal(blockerP.text().includes("Đọc bản mới"), false);
  } finally {
    conflictView.unmount();
  }

  // Approval-only blocker attaches aria-describedby only to Duyệt.
  const partialView = mount(HarnessEditorBlock, {
    aiDraft: null,
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      policy: structuredClone(DEFAULT_POLICY),
      criteria: [
        { ...structuredClone(SAMPLE_DEFINITION.criteria[0]), weight: "90" },
      ],
    },
    cutoffs: initialCutoffs(DEFAULT_POLICY),
    jds: [SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    currentJdId: SAMPLE_JD.id,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    report: null,
    reviewed: [],
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSave: noop,
  });
  try {
    const draftBtn = partialView.find(
      (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
    );
    const approveBtn = partialView.find(
      (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
    );
    assert.equal(draftBtn.props["aria-describedby"], undefined);
    assert.ok(approveBtn.props["aria-describedby"]);
  } finally {
    partialView.unmount();
  }
});

test("Fix 10: RubricBar ignores JD save messages, hides stale draft success while editing, and keeps rubric error", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  let currentPosition = {
    ...SAMPLE_POSITION,
    revision: 2,
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  let savedJds = [SAMPLE_JD];
  let savedRubrics = [];
  let failRubricApproval = false;

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [currentPosition] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: currentPosition };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: savedJds, next_after_version: null },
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
            items: savedRubrics,
            next_after_version: null,
            bounds: SAMPLE_BOUNDS,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/jd-versions")) {
        const nextJd = {
          ...SAMPLE_JD,
          id: "jd-2",
          version: 3,
          content: options.body.content,
          source: options.body.source,
          status: options.body.status,
        };
        savedJds = [...savedJds, nextJd];
        currentPosition = {
          ...currentPosition,
          revision: currentPosition.revision + 1,
          current_jd_id: nextJd.id,
        };
        return {
          response: { ok: true, status: 201 },
          data: { jd: nextJd, position: currentPosition },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        if (failRubricApproval) {
          return {
            response: { ok: false, status: 422 },
            error: {
              code: "RUBRIC_INPUT_INVALID",
              message: "Kiểm tra các trường trong bộ tiêu chí.",
            },
          };
        }
        const rubric = {
          ...SAMPLE_RUBRIC,
          id: "rub-draft-1",
          version: 1,
          status: options.body.status,
          definition: structuredClone(options.body.definition),
          quality: { weight_total: "100", issues: [] },
        };
        savedRubrics = [...savedRubrics, rubric];
        currentPosition = {
          ...currentPosition,
          revision: currentPosition.revision + 1,
        };
        return {
          response: { ok: true, status: 201 },
          data: { position_revision: currentPosition.revision, rubric },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: currentPosition.id },
    onOpenIntake: noop,
  });
  const stickyBar = () =>
    view.find(
      (n) =>
        n.type === "div" &&
        typeof n.props?.className === "string" &&
        n.props.className.includes("sticky") &&
        n.text().includes("Lưu nháp bộ tiêu chí"),
    );
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
        ) !== null && !view.text().includes("Đang tải danh sách vị trí"),
    );
    view
      .find((n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI")
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
      .props.onClick();
    await view.flush();

    // Approve a JD while the rubric form is open -> RubricBar must NOT show 'Đã lưu thay đổi.'
    view
      .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
      .props.onClick();
    await view.flush();
    view
      .find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      )
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
      .props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("Đã lưu thay đổi.") &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );
    assert.equal(stickyBar().text().includes("Đã lưu thay đổi."), false);

    // Save rubric draft -> bar shows draft success while clean, hides it once edited.
    view
      .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
      .props.onClick();
    await view.waitFor(
      () =>
        stickyBar()
          .text()
          .includes(
            "Đã lưu nháp bộ tiêu chí bản 1. Bản nháp chưa dùng để chấm.",
          ) && !view.text().includes("Đang tải danh sách vị trí"),
    );
    const titleInput = view.find(
      (n) =>
        n.type === "input" &&
        n.props?.value === `Bộ tiêu chí ${SAMPLE_POSITION.title}`,
    );
    titleInput.props.onChange({ target: { value: "Bộ tiêu chí đã sửa tiếp" } });
    await view.flush();
    assert.equal(
      stickyBar().text().includes("Đã lưu nháp bộ tiêu chí bản 1"),
      false,
    );

    // Switch to the newly approved JD v3 so approval is unlocked, then test server refusal in RubricBar.
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
      ).props.disabled,
      true,
    );
    view
      .find(
        (n) => n.type === "button" && n.text() === "Dùng JD bản 3 đang dùng",
      )
      .props.onClick();
    await view.flush();

    // Rubric refusal stays visible in RubricBar even while editing.
    failRubricApproval = true;
    view
      .find((n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới")
      .props.onClick();
    await view.waitFor(() =>
      stickyBar().text().includes("Kiểm tra các trường trong bộ tiêu chí."),
    );
  } finally {
    view.unmount();
  }
});

test("Fix 11: RubricTab surfaces latest saved draft with primary Tiếp tục bản nháp while keeping Tự soạn outline", async () => {
  const { RubricTab: HarnessRubricTab } = loadTsxModule(
    "apps/desktop/src/positions/rubric-tab.tsx",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  const draftRubric = {
    ...SAMPLE_RUBRIC,
    id: "rub-draft-3",
    version: 3,
    status: "draft",
    definition: { ...structuredClone(SAMPLE_DEFINITION), title: "Bản nháp 3" },
  };
  let openedRubric = null;
  const view = mount(HarnessRubricTab, {
    session,
    companyId: "comp-1",
    position: SAMPLE_POSITION,
    canWrite: true,
    archived: false,
    currentJdId: SAMPLE_JD.id,
    jds: [SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    rubrics: [draftRubric],
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    rubricEditor: false,
    rubricFormSerial: 0,
    aiDraft: null,
    definition: blankDefinition(SAMPLE_JD.id, "Mẫu"),
    cutoffs: initialCutoffs(DEFAULT_POLICY),
    copiedFromJd: null,
    report: null,
    reviewed: [],
    onStartBlank: noop,
    onApplyAiDraft: () => true,
    onReuseRubric: noop,
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSaveRubric: noop,
    onUseRubric: (rubric) => {
      openedRubric = rubric;
    },
    jdSourceDraft: null,
    onJdSourceDraftChange: noop,
  });
  try {
    assert.ok(view.text().includes("Có bộ tiêu chí bản 3 đang là bản nháp."));
    const resumeBtn = view.find(
      (n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 3",
    );
    const manualBtn = view.find(
      (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
    );
    assert.ok(resumeBtn);
    assert.equal(resumeBtn.props["data-variant"], "default");
    assert.equal(manualBtn.props["data-variant"], "outline");
    resumeBtn.props.onClick();
    await view.flush();
    assert.equal(openedRubric?.id, "rub-draft-3");
  } finally {
    view.unmount();
  }
});

test("Fix 4 + Fix 13: JdComposerFieldset prefills current JD, opens draft JD automatically, and focuses Sửa JD after save", async () => {
  const { JdComposerFieldset: HarnessJdComposer } = loadTsxModule(
    "apps/desktop/src/positions/jd-editor.tsx",
  );
  const { LivePositionDetails: HarnessDetails } = loadTsxModule(
    "apps/desktop/src/positions/reference-details.tsx",
  );

  // Opening 'Sửa JD' when all 3 fields are empty loads currentJd via onUseCurrentJd.
  const loaded = [];
  const approvedView = mount(HarnessJdComposer, {
    disabled: false,
    jdContent: "",
    jdSource: "",
    referenceDate: "",
    constraints: SAMPLE_PAGE.constraints,
    currentJd: SAMPLE_JD,
    currentJdUnapproved: false,
    hasCurrentJd: true,
    hasUnsaved: false,
    saveSerial: 0,
    openSerial: 0,
    onUseCurrentJd: (jd) => {
      loaded.push(jd);
    },
    onJdContentChange: noop,
    onJdSourceChange: noop,
    onReferenceDateChange: noop,
    onRequestSave: noop,
  });
  try {
    approvedView
      .find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      )
      .props.onClick();
    await approvedView.flush();
    assert.deepEqual(loaded, [SAMPLE_JD]);
  } finally {
    approvedView.unmount();
  }

  // Opening 'Sửa JD' when text already exists keeps it without overwriting.
  loaded.length = 0;
  const typedView = mount(HarnessJdComposer, {
    disabled: false,
    jdContent: "Đã gõ sẵn",
    jdSource: "",
    referenceDate: "",
    constraints: SAMPLE_PAGE.constraints,
    currentJd: SAMPLE_JD,
    currentJdUnapproved: false,
    hasCurrentJd: true,
    hasUnsaved: false,
    saveSerial: 0,
    openSerial: 0,
    onUseCurrentJd: (jd) => {
      loaded.push(jd);
    },
    onJdContentChange: noop,
    onJdSourceChange: noop,
    onReferenceDateChange: noop,
    onRequestSave: noop,
  });
  try {
    typedView
      .find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      )
      .props.onClick();
    await typedView.flush();
    assert.deepEqual(loaded, []);
  } finally {
    typedView.unmount();
  }

  // Unapproved current JD starts open, loads draft JD, shows approve button, and header shows Bản nháp badge.
  const draftJd = { ...SAMPLE_JD, id: "jd-draft", status: "draft" };
  loaded.length = 0;
  const draftComposer = mount(HarnessJdComposer, {
    disabled: false,
    jdContent: "",
    jdSource: "",
    referenceDate: "",
    constraints: SAMPLE_PAGE.constraints,
    currentJd: draftJd,
    currentJdUnapproved: true,
    hasCurrentJd: true,
    hasUnsaved: false,
    saveSerial: 0,
    openSerial: 0,
    onUseCurrentJd: (jd) => {
      loaded.push(jd);
    },
    onJdContentChange: noop,
    onJdSourceChange: noop,
    onReferenceDateChange: noop,
    onRequestSave: noop,
  });
  try {
    await draftComposer.flush();
    assert.deepEqual(loaded, [draftJd]);
    assert.ok(
      draftComposer.find(
        (n) => n.type === "button" && n.text() === "Duyệt JD mới",
      ),
    );
  } finally {
    draftComposer.unmount();
  }

  const draftPos = {
    ...SAMPLE_POSITION,
    current_jd_id: draftJd.id,
    readiness: {
      ...SAMPLE_POSITION.readiness,
      authored_requirements: "draft",
      rubric_id: null,
    },
  };
  const draftDetailView = mount(HarnessDetails, {
    page: { ...SAMPLE_PAGE, items: [draftPos] },
    position: draftPos,
    jds: [draftJd],
    rubrics: [],
    selected: draftPos.id,
    search: "",
    loading: false,
    unavailable: false,
    disabled: false,
    canWrite: true,
    companyArchived: false,
    dirty: false,
    applicants: null,
    onSearch: noop,
    onSelect: noop,
    onNextPage: noop,
    onFirstPage: noop,
    hasPreviousPage: false,
    includeArchived: false,
    onArchived: noop,
    onRefresh: noop,
  });
  try {
    assert.ok(draftDetailView.text().includes("Mô tả công việc hiện tại"));
    assert.ok(draftDetailView.text().includes("Bản nháp"));
  } finally {
    draftDetailView.unmount();
  }

  // First JD save switches hasCurrentJd false -> true and moves focus to 'Sửa JD'.
  const firstJdProps = {
    disabled: false,
    jdContent: "JD đầu tiên",
    jdSource: "Khách hàng",
    referenceDate: "",
    constraints: SAMPLE_PAGE.constraints,
    hasCurrentJd: false,
    hasUnsaved: true,
    saveSerial: 0,
    openSerial: 0,
    onJdContentChange: noop,
    onJdSourceChange: noop,
    onReferenceDateChange: noop,
    onRequestSave: noop,
  };
  const firstJdView = mount(HarnessJdComposer, firstJdProps);
  try {
    firstJdView.rerender({
      ...firstJdProps,
      hasCurrentJd: true,
      hasUnsaved: false,
      saveSerial: 1,
    });
    await firstJdView.flush();
    assert.equal(
      globalThis.document.activeElement?.props?.["data-fold"],
      "jd-editor",
    );
    assert.equal(globalThis.document.activeElement?.text(), "Sửa JD");
    assert.equal(
      globalThis.document.activeElement?.props?.["aria-expanded"],
      false,
    );
  } finally {
    firstJdView.unmount();
  }
});

test("position conflict notices and lineage conflict copy name the reload button Tải lại instead of Đọc bản mới", async () => {
  const { PositionConflictNotice } = loadTsxModule(
    "apps/desktop/src/positions/workspace-notices.tsx",
  );
  const { read } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );

  let refreshed = 0;
  for (const restoreConflict of [false, true]) {
    const view = mount(PositionConflictNotice, {
      restoreConflict,
      busy: false,
      loading: false,
      onRefresh: () => {
        refreshed += 1;
      },
      onReapply: noop,
    });
    try {
      const text = view.text();
      assert.equal(text.includes("Đọc bản mới"), false);
      const reloadBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Tải lại",
      );
      assert.ok(reloadBtn, "conflict notice must expose a Tải lại button");
      reloadBtn.props.onClick();
    } finally {
      view.unmount();
    }
  }
  assert.equal(refreshed, 2);

  await assert.rejects(
    read(
      Promise.resolve({
        response: { ok: false, status: 409 },
        error: { code: "RUBRIC_LINEAGE_CONFLICT" },
      }),
    ),
    (error) => {
      assert.ok(error.message.includes("“Tải lại”"));
      assert.equal(error.message.includes("Đọc bản mới"), false);
      return true;
    },
  );
});

test("Lỗi 2: approving a JD without opening Nâng cao defaults source to DEFAULT_JD_SOURCE, clears dirty, and shows default placeholder", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { DEFAULT_JD_SOURCE } = loadTsxModule(
    "apps/desktop/src/positions/jd-source.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  let posState = {
    ...SAMPLE_POSITION,
    id: "pos-no-jd",
    revision: 1,
    current_jd_id: null,
    readiness: {
      ...SAMPLE_POSITION.readiness,
      authored_requirements: "absent",
      rubric_id: null,
    },
  };
  let liveJds = [];
  const postedJdBodies = [];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [posState] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: posState };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: liveJds, next_after_version: null },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: { items: [], next_after: null },
      };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/jd-versions")) {
        postedJdBodies.push(options.body);
        const savedJd = {
          ...SAMPLE_JD,
          id: "jd-defaulted-1",
          position_id: posState.id,
          version: 1,
          content: options.body.content,
          source: options.body.source,
          reference_date: options.body.reference_date,
          status: options.body.status,
        };
        liveJds = [savedJd];
        posState = {
          ...posState,
          revision: posState.revision + 1,
          current_jd_id: savedJd.id,
          readiness: {
            ...posState.readiness,
            authored_requirements: "approved",
          },
        };
        return {
          response: { ok: true, status: 201 },
          data: { jd: savedJd, position: posState },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    onOpenIntake: noop,
  });
  try {
    await view.waitFor(() => view.text().includes(posState.title));
    view
      .find((n) => n.type === "button" && n.text().includes(posState.title))
      .props.onClick();
    await view.waitFor(() => view.text().includes("Duyệt JD mới"));

    // Nguồn JD input in closed Nâng cao advertises the default placeholder.
    const jdSourceInput = view.find(
      (n) =>
        n.type === "input" &&
        String(n.props.placeholder ?? "") === `Mặc định: ${DEFAULT_JD_SOURCE}`,
    );
    assert.ok(jdSourceInput, "Nguồn JD must display default placeholder");

    // Fill only Nội dung JD without opening Nâng cao, then approve.
    const jdContentBox = view.find(
      (n) => n.type === "textarea" && n.props.rows === 5,
    );
    assert.ok(jdContentBox);
    jdContentBox.props.onChange({
      target: { value: "Cần kỹ sư Python 3 năm kinh nghiệm." },
    });
    await view.flush();
    assert.ok(view.text().includes("Có nội dung chưa lưu."));

    view
      .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
      .props.onClick();
    await view.waitFor(() => postedJdBodies.length === 1);
    assert.equal(postedJdBodies[0].source, DEFAULT_JD_SOURCE);
    await view.waitFor(() => !view.text().includes("Có nội dung chưa lưu."));
  } finally {
    view.unmount();
    session.clear();
  }
});

test("Lỗi 3: recording source attaches to existing AI draft criteria, and applyAiDraft attaches approved sources recorded while AI was drafting", async () => {
  const { usePositionDraft: HarnessUsePositionDraft } = loadTsxModule(
    "apps/desktop/src/positions/use-position-draft.ts",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  const unsourcedDefinition = {
    ...structuredClone(SAMPLE_DEFINITION),
    criteria: SAMPLE_DEFINITION.criteria.map((criterion) => ({
      ...criterion,
      source_ids: [],
    })),
  };
  const draftResult = {
    prompt_version: "rd-v1",
    turn: 1,
    definition: unsourcedDefinition,
    notes_vi: "",
    quality: { weight_total: "100", issues: [] },
  };

  // Order 1: AI drafts first (no approved sources), then source is recorded & attached.
  let state1 = null;
  const store1 = new Map();
  function ProbeOrder1({ sources }) {
    state1 = HarnessUsePositionDraft({
      session,
      authority: "auth-1",
      scopeKey: "scope-l3-1",
      store: store1,
      initial: undefined,
      selected: SAMPLE_POSITION.id,
      position: SAMPLE_POSITION,
      jds: [SAMPLE_JD],
      sources,
      rubrics: [],
    });
    return null;
  }
  const view1 = mount(ProbeOrder1, { sources: [] });
  try {
    assert.equal(state1.applyAiDraft(unsourcedDefinition, draftResult), true);
    await view1.flush();
    assert.deepEqual(
      state1.definition.criteria.map((c) => c.source_ids),
      [[], []],
    );

    state1.attachSource("src-retried");
    await view1.flush();
    assert.deepEqual(
      state1.definition.criteria.map((c) => c.source_ids),
      [["src-retried"], ["src-retried"]],
    );
  } finally {
    view1.unmount();
  }

  // Order 2: source approved while AI was drafting; draft arrives later with source_ids: [].
  let state2 = null;
  const store2 = new Map();
  function ProbeOrder2({ sources }) {
    state2 = HarnessUsePositionDraft({
      session,
      authority: "auth-1",
      scopeKey: "scope-l3-2",
      store: store2,
      initial: undefined,
      selected: SAMPLE_POSITION.id,
      position: SAMPLE_POSITION,
      jds: [SAMPLE_JD],
      sources,
      rubrics: [],
    });
    return null;
  }
  const view2 = mount(ProbeOrder2, {
    sources: [
      { ...SAMPLE_SOURCE, id: "src-draft-ignored", status: "draft" },
      { ...SAMPLE_SOURCE, id: "src-approved-late", status: "approved" },
    ],
  });
  try {
    assert.equal(state2.applyAiDraft(unsourcedDefinition, draftResult), true);
    await view2.flush();
    assert.deepEqual(
      state2.definition.criteria.map((c) => c.source_ids),
      [["src-approved-late"], ["src-approved-late"]],
    );
  } finally {
    view2.unmount();
    session.clear();
  }
});

test("Lỗi 11: RubricTab hides RubricSourceFromJd while step-4 sourceRetry owns recording the source", () => {
  const { RubricTab: HarnessRubricTab } = loadTsxModule(
    "apps/desktop/src/positions/rubric-tab.tsx",
  );
  const { createQuickCreateCheckpoint } = loadTsxModule(
    "apps/desktop/src/positions/quick-create-validation.ts",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  const baseProps = {
    session,
    companyId: "comp-1",
    position: SAMPLE_POSITION,
    canWrite: true,
    archived: false,
    currentJdId: SAMPLE_JD.id,
    jds: [SAMPLE_JD],
    sources: [],
    rubrics: [],
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    rubricEditor: false,
    rubricFormSerial: 0,
    aiDraft: null,
    definition: blankDefinition(SAMPLE_JD.id, "Bộ tiêu chí"),
    cutoffs: null,
    copiedFromJd: null,
    report: null,
    reviewed: [],
    onStartBlank: noop,
    onApplyAiDraft: () => true,
    onReuseRubric: noop,
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSaveRubric: noop,
    onUseRubric: noop,
    jdSourceDraft: null,
    onJdSourceDraftChange: noop,
    onSubmitJdSource: async () => {},
  };

  const retryObj = {
    message: "Máy chủ tạm bận.",
    checkpoint: {
      ...createQuickCreateCheckpoint(),
      companyId: "comp-1",
      positionId: SAMPLE_POSITION.id,
      positionRevision: 2,
      jdId: SAMPLE_JD.id,
      jdVersion: SAMPLE_JD.version,
      jdSource: SAMPLE_JD.source,
      jdSaved: true,
    },
    input: {
      companyMode: "existing",
      existingCompanyId: "comp-1",
      existingCompanyName: "Công ty A",
      newCompanyName: "",
      newCompanyLocation: "",
      title: SAMPLE_POSITION.title,
      jdContent: SAMPLE_JD.content,
      jdSource: SAMPLE_JD.source,
      jdUsageRight: "Chỉ dùng đến 31/12, không chia sẻ",
      referenceDate: "",
    },
  };

  const view = mount(HarnessRubricTab, { ...baseProps, sourceRetry: retryObj });
  try {
    assert.equal(
      view.text().includes("Dùng JD đã duyệt làm nguồn"),
      false,
      "C5 block must be hidden while sourceRetry is present",
    );
    view.rerender({ ...baseProps, sourceRetry: null });
    assert.ok(
      view.text().includes("Dùng JD đã duyệt làm nguồn"),
      "C5 block appears once sourceRetry is cleared",
    );
  } finally {
    view.unmount();
    session.clear();
  }
});

test("Lỗi 13: approved JD with no source keeps Nâng cao sources fold closed, points approval bar to Dùng JD đã duyệt làm nguồn, and unblocks after click", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const approvedJd = {
    ...SAMPLE_JD,
    id: "jd-l13",
    position_id: "pos-l13",
    version: 1,
    status: "approved",
  };
  let posState = {
    ...SAMPLE_POSITION,
    id: "pos-l13",
    revision: 2,
    current_jd_id: approvedJd.id,
    readiness: {
      ...SAMPLE_POSITION.readiness,
      authored_requirements: "approved",
      rubric_id: null,
    },
  };
  let liveSources = [];
  const unsourcedDraft = {
    ...structuredClone(SAMPLE_DEFINITION),
    jd_id: approvedJd.id,
    criteria: SAMPLE_DEFINITION.criteria.map((c) => ({
      ...c,
      source_ids: [],
    })),
  };

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [posState] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: posState };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [approvedJd], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: liveSources, next_after_version: null },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      if (apiPath.endsWith("/rubric-drafts/{draft_id}")) {
        return {
          response: { ok: true, status: 200 },
          data: {
            state: "completed",
            queue_ahead: 0,
            error_code: null,
            message: null,
            result: {
              prompt_version: "rd-v1",
              turn: 1,
              definition: unsourcedDraft,
              notes_vi: "",
              quality: {
                weight_total: "100",
                approval_ready: false,
                execution_ready: false,
                issues: [
                  {
                    id: "SOURCE_REFERENCE_REQUIRED:python_backend",
                    code: "SOURCE_REFERENCE_REQUIRED",
                    criterion_key: "python_backend",
                    field: "criteria",
                    severity: "error",
                    message: "Chọn ít nhất một nguồn đã duyệt.",
                  },
                ],
              },
            },
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: { items: [], next_after: null },
      };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/rubric-drafts")) {
        return {
          response: { ok: true, status: 202 },
          data: { draft_id: "d-l13" },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        const savedSource = {
          ...SAMPLE_SOURCE,
          id: "src-c5-new",
          position_id: posState.id,
          version: 1,
          status: "approved",
          title: options.body.title,
          content: options.body.content,
          provenance: options.body.provenance,
          license: options.body.license,
        };
        liveSources = [savedSource];
        posState = { ...posState, revision: posState.revision + 1 };
        return {
          response: { ok: true, status: 201 },
          data: { source: savedSource, position_revision: posState.revision },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const origSetTimeout = globalThis.window.setTimeout;
  globalThis.window.setTimeout = (fn, ms, ...args) =>
    origSetTimeout(fn, ms === 3000 ? 5 : ms, ...args);
  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    onOpenIntake: noop,
  });
  try {
    await view.waitFor(() => view.text().includes(posState.title));
    view
      .find((n) => n.type === "button" && n.text().includes(posState.title))
      .props.onClick();
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text().includes("Để AI soạn"),
        ) !== null,
    );

    // Run AI assistant -> auto-applies unsourced draft with SOURCE_REFERENCE_REQUIRED report.
    view
      .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
      .props.onClick();
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "Bấm “Dùng JD đã duyệt làm nguồn” ở cuối thẻ này trước khi duyệt.",
        ),
    );

    const sourcesFold = view.find(
      (n) => n.props?.["data-fold"] === "position-sources",
    );
    assert.ok(sourcesFold);
    assert.equal(
      sourcesFold.props["aria-expanded"],
      false,
      "Nâng cao: nguồn tham khảo must stay closed when C5 is available",
    );
    const approveBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
      );
    assert.equal(approveBtn().props.disabled, true);

    // Click C5 -> source is recorded and attached -> approval blocker disappears.
    view
      .find(
        (n) => n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
      )
      .props.onClick();
    await view.waitFor(
      () =>
        !view
          .text()
          .includes(
            "Bấm “Dùng JD đã duyệt làm nguồn” ở cuối thẻ này trước khi duyệt.",
          ),
    );
    await view.waitFor(() => approveBtn().props.disabled === false);
  } finally {
    globalThis.window.setTimeout = origSetTimeout;
    view.unmount();
    session.clear();
  }
});

test("Lỗi 15: RubricAssistant keeps manual wording when onApply returns false and updates wording/button once applied", async () => {
  const { RubricAssistant: HarnessAssistant } = loadTsxModule(
    "apps/desktop/src/positions/rubric-assistant.tsx",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  session.client = () => ({
    POST: async () => ({
      response: { ok: true, status: 202 },
      data: { draft_id: "d-l15" },
    }),
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: {
        state: "completed",
        queue_ahead: 0,
        error_code: null,
        message: null,
        result: {
          prompt_version: "rd-v1",
          turn: 1,
          definition: SAMPLE_DEFINITION,
          notes_vi: "",
          quality: {
            weight_total: "100",
            issues: [
              {
                id: "POLICY_MISSING",
                code: "POLICY_MISSING",
                criterion_key: null,
                field: "policy",
                severity: "error",
                message: "Thiếu chính sách khuyến nghị.",
              },
            ],
          },
        },
      },
    }),
  });

  const origSetTimeout = globalThis.window.setTimeout;
  globalThis.window.setTimeout = (fn, ms, ...args) =>
    origSetTimeout(fn, ms === 3000 ? 5 : ms, ...args);
  let acceptApply = false;
  const view = mount(HarnessAssistant, {
    session,
    companyId: "comp-1",
    positionId: "pos-l15",
    jds: [SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    defaultJdId: SAMPLE_JD.id,
    disabled: false,
    onApply: () => acceptApply,
  });
  try {
    view
      .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
      .props.onClick();
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Đưa vào biểu mẫu",
        ) !== null,
    );
    const status = view.find((n) => n.props?.role === "status");
    assert.ok(
      status
        .text()
        .includes(
          "Nhân viên xem lại rồi tự quyết định có đưa vào biểu mẫu hay không.",
        ),
    );
    assert.ok(
      view
        .text()
        .includes(
          "Bấm “Đưa vào biểu mẫu”, rồi bổ sung trong biểu mẫu trước khi duyệt:",
        ),
    );

    // Now staff accept manual apply.
    acceptApply = true;
    view
      .find((n) => n.type === "button" && n.text() === "Đưa vào biểu mẫu")
      .props.onClick();
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Đưa lại vào biểu mẫu",
        ) !== null,
    );
    assert.ok(
      status.text().includes("Đã đưa vào biểu mẫu; kiểm tra rồi bấm duyệt."),
    );
    assert.ok(view.text().includes("Bổ sung trong biểu mẫu trước khi duyệt:"));
    assert.equal(view.text().includes("Bấm “Đưa vào biểu mẫu”, rồi"), false);
  } finally {
    globalThis.window.setTimeout = origSetTimeout;
    view.unmount();
    session.clear();
  }
});

test("Extra A: RubricAssistant keeps turns and conversationJdId across unmount/remount, resumes polling, and clears on account switch", async () => {
  const { RubricAssistant: HarnessAssistant } = loadTsxModule(
    "apps/desktop/src/positions/rubric-assistant.tsx",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  let ready = false;
  let polls = 0;
  let appliedCount = 0;
  session.client = () => ({
    POST: async () => ({
      response: { ok: true, status: 202 },
      data: { draft_id: "d-resume-1" },
    }),
    GET: async () => {
      polls += 1;
      if (!ready) {
        return {
          response: { ok: true, status: 200 },
          data: {
            state: "running",
            queue_ahead: 0,
            error_code: null,
            message: null,
            result: null,
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          state: "completed",
          queue_ahead: 0,
          error_code: null,
          message: null,
          result: {
            prompt_version: "rd-v1",
            turn: 1,
            definition: SAMPLE_DEFINITION,
            notes_vi: "",
            quality: { weight_total: "100", issues: [] },
          },
        },
      };
    },
  });

  const jd1 = { ...SAMPLE_JD, id: "jd-a1", version: 1 };
  const jd2 = { ...SAMPLE_JD, id: "jd-a2", version: 2 };
  const origSetTimeout = globalThis.window.setTimeout;
  globalThis.window.setTimeout = (fn, ms, ...args) =>
    origSetTimeout(fn, ms === 3000 ? 5 : ms, ...args);
  try {
    const view1 = mount(HarnessAssistant, {
      session,
      companyId: "comp-1",
      positionId: "pos-extra-a",
      jds: [jd1, jd2],
      sources: [SAMPLE_SOURCE],
      defaultJdId: jd1.id,
      disabled: false,
      onApply: () => {
        appliedCount += 1;
        return true;
      },
    });
    view1
      .find((n) => n.type === "textarea")
      .props.onChange({ target: { value: "Cần kiến trúc sư dữ liệu" } });
    await view1.flush();
    view1
      .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
      .props.onClick();
    await view1.waitFor(() => polls >= 1);
    assert.equal(appliedCount, 0);
    // Leave position while AI is still running.
    view1.unmount();

    // Return to the same position (even if defaultJdId moved to jd2): resumes polling and applies.
    ready = true;
    const view2 = mount(HarnessAssistant, {
      session,
      companyId: "comp-1",
      positionId: "pos-extra-a",
      jds: [jd1, jd2],
      sources: [SAMPLE_SOURCE],
      defaultJdId: jd2.id,
      disabled: false,
      onApply: () => {
        appliedCount += 1;
        return true;
      },
    });
    try {
      assert.ok(view2.text().includes("Cần kiến trúc sư dữ liệu"));
      assert.ok(view2.text().includes("Trợ lý đọc JD bản 1."));
      await view2.waitFor(() => appliedCount === 1);
      assert.ok(
        view2
          .find((n) => n.props?.role === "status")
          .text()
          .includes("Đã đưa vào biểu mẫu; kiểm tra rồi bấm duyệt."),
      );
    } finally {
      view2.unmount();
    }

    // Account switch clears stored conversation.
    session.accept(session.ticket(), {
      token: "synthetic-token-other",
      identity: {
        instance_id: "00000000-0000-4000-8000-000000000001",
        tenant_id: "00000000-0000-4000-8000-000000000002",
        user_id: "00000000-0000-4000-8000-000000000099",
        session_id: "00000000-0000-4000-8000-000000000099",
        login_name: "other-recruiter",
        role: "recruiter",
        expires_at: "2099-01-01T00:00:00Z",
      },
    });
    const view3 = mount(HarnessAssistant, {
      session,
      companyId: "comp-1",
      positionId: "pos-extra-a",
      jds: [jd1, jd2],
      sources: [SAMPLE_SOURCE],
      defaultJdId: jd2.id,
      disabled: false,
      onApply: () => true,
    });
    try {
      assert.equal(view3.text().includes("Cần kiến trúc sư dữ liệu"), false);
    } finally {
      view3.unmount();
    }
  } finally {
    globalThis.window.setTimeout = origSetTimeout;
    session.clear();
  }
});

test("Extra B: AI auto-apply preserves focus when staff are typing in another input and moves focus to heading otherwise", async () => {
  const { RubricTab: HarnessRubricTab } = loadTsxModule(
    "apps/desktop/src/positions/rubric-tab.tsx",
  );
  const origSetTimeout = globalThis.window.setTimeout;
  globalThis.window.setTimeout = (fn, ms, ...args) =>
    origSetTimeout(fn, ms === 3000 ? 5 : ms, ...args);

  async function runScenario(focusOtherInput) {
    const { session } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    let resolvePoll;
    const pollGate = new Promise((resolve) => {
      resolvePoll = resolve;
    });
    session.client = () => ({
      POST: async () => ({
        response: { ok: true, status: 202 },
        data: { draft_id: focusOtherInput ? "d-focus-keep" : "d-focus-move" },
      }),
      GET: async () => pollGate,
    });

    function FocusHarness() {
      const [editor, setEditor] = HarnessReact.useState(false);
      const [serial, setSerial] = HarnessReact.useState(0);
      const [def, setDef] = HarnessReact.useState(() =>
        blankDefinition(SAMPLE_JD.id, "Mẫu"),
      );
      return HarnessReact.createElement(
        HarnessReact.Fragment,
        null,
        HarnessReact.createElement("input", {
          "aria-label": "Ô nhập bên ngoài",
          value: "",
          onChange: noop,
        }),
        HarnessReact.createElement(HarnessRubricTab, {
          session,
          companyId: "comp-1",
          position: {
            ...SAMPLE_POSITION,
            id: focusOtherInput ? "pos-b-keep" : "pos-b-move",
          },
          canWrite: true,
          archived: false,
          currentJdId: SAMPLE_JD.id,
          jds: [SAMPLE_JD],
          sources: [SAMPLE_SOURCE],
          rubrics: [],
          bounds: SAMPLE_BOUNDS,
          disabled: false,
          conflict: false,
          rubricEditor: editor,
          rubricFormSerial: serial,
          aiDraft: editor ? def : null,
          definition: def,
          cutoffs: initialCutoffs(DEFAULT_POLICY),
          copiedFromJd: null,
          report: null,
          reviewed: [],
          onStartBlank: noop,
          onApplyAiDraft: (nextDef) => {
            setDef(nextDef);
            setEditor(true);
            setSerial((n) => n + 1);
            return true;
          },
          onReuseRubric: noop,
          onDefinitionChange: setDef,
          onCutoffsChange: noop,
          onToggleReviewed: noop,
          onSaveRubric: noop,
          onUseRubric: noop,
          jdSourceDraft: null,
          onJdSourceDraftChange: noop,
        }),
      );
    }

    const view = mount(FocusHarness, {});
    try {
      view
        .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
        .props.onClick();
      await view.waitFor(() => view.text().includes("Đã gửi yêu cầu cho AI."));

      const externalInput = view.find(
        (n) =>
          n.type === "input" && n.props?.["aria-label"] === "Ô nhập bên ngoài",
      );
      assert.ok(externalInput);
      if (focusOtherInput) {
        externalInput.focus();
      } else {
        globalThis.document.activeElement = null;
      }

      resolvePoll({
        response: { ok: true, status: 200 },
        data: {
          state: "completed",
          queue_ahead: 0,
          error_code: null,
          message: null,
          result: {
            prompt_version: "rd-v1",
            turn: 1,
            definition: SAMPLE_DEFINITION,
            notes_vi: "",
            quality: { weight_total: "100", issues: [] },
          },
        },
      });
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "h4" && n.text() === "Soạn bộ tiêu chí",
          ) !== null,
      );

      const formHeading = view.find(
        (n) => n.type === "h4" && n.text() === "Soạn bộ tiêu chí",
      );
      const status = view.find(
        (n) =>
          n.props?.role === "status" &&
          n.text().includes("Đã đưa vào biểu mẫu; kiểm tra rồi bấm duyệt."),
      );
      assert.ok(status);

      if (focusOtherInput) {
        assert.equal(globalThis.document.activeElement, externalInput);
        const assistantFold = view.find(
          (n) => n.props?.["data-fold"] === "rubric-assistant",
        );
        assert.equal(
          assistantFold?.props["aria-expanded"],
          true,
          "assistant remains unhidden so role=status announces completion",
        );
      } else {
        assert.equal(globalThis.document.activeElement, formHeading);
      }
    } finally {
      view.unmount();
      session.clear();
    }
  }

  try {
    await runScenario(true);
    await runScenario(false);
  } finally {
    globalThis.window.setTimeout = origSetTimeout;
  }
});

test("vitri-1: saving approved JD, draft JD, or rename clears stale drafts so reload and Sửa JD / Sửa tên load the latest server version", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // 1. Approving JD v2 clears jdContent in state & draftStore; server moving to JD v3 + reload loads v3 cleanly.
  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const jd1 = {
    ...SAMPLE_JD,
    id: "jd-v1",
    position_id: "pos-v1",
    version: 1,
    content: "JD bản 1 ban đầu.",
    source: "Nội bộ",
    reference_date: null,
  };
  let currentPosition = {
    ...SAMPLE_POSITION,
    id: "pos-v1",
    title: "Kỹ sư hệ thống",
    revision: 2,
    current_jd_id: jd1.id,
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  let savedJds = [jd1];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [currentPosition] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: currentPosition };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: savedJds, next_after_version: null },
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
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/jd-versions")) {
        const version = savedJds.length + 1;
        const nextJd = {
          ...jd1,
          id: `jd-v${String(version)}`,
          version,
          status: options.body.status,
          content: options.body.content,
          source: options.body.source,
          reference_date: options.body.reference_date,
          previous_jd_id: options.body.previous_jd_id,
        };
        savedJds = [...savedJds, nextJd];
        currentPosition = {
          ...currentPosition,
          revision: currentPosition.revision + 1,
          current_jd_id: nextJd.id,
          readiness: {
            ...currentPosition.readiness,
            authored_requirements: nextJd.status,
          },
        };
        return {
          response: { ok: true, status: 201 },
          data: { jd: nextJd, position: currentPosition },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        currentPosition = {
          ...currentPosition,
          revision: currentPosition.revision + 1,
          title: options.body.title,
        };
        return {
          response: { ok: true, status: 200 },
          data: { position: currentPosition },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: currentPosition.id },
    onOpenIntake: noop,
  });
  try {
    await view.waitFor(
      () =>
        view.find((n) => n.props?.role === "tab" && n.text() === "Mô tả") !==
          null && view.text().includes("JD bản 1 ban đầu."),
    );
    view
      .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
      .props.onClick();
    await view.flush();

    const jdFold = () =>
      view.find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      );
    const jdTextarea = () =>
      view.find((n) => n.type === "textarea" && n.props?.rows === 5);

    jdFold().props.onClick();
    await view.flush();
    jdTextarea().props.onChange({ target: { value: "JD bản 2 của A" } });
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("JD bản 2 của A") &&
        jdFold().props["aria-expanded"] === false,
    );

    // Another user approves JD v3 on the server; A reloads.
    const jd3 = {
      ...jd1,
      id: "jd-v3",
      version: 3,
      status: "approved",
      content: "JD bản 3 của B",
    };
    savedJds = [...savedJds, jd3];
    currentPosition = {
      ...currentPosition,
      revision: currentPosition.revision + 1,
      current_jd_id: jd3.id,
    };
    view
      .find(
        (n) =>
          n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
      )
      .props.onClick();
    await view.flush();
    await view.waitFor(() => view.text().includes("JD bản 3 của B"));
    assert.equal(view.text().includes("Có nội dung chưa lưu."), false);

    jdFold().props.onClick();
    await view.flush();
    assert.equal(jdTextarea()?.props.value, "JD bản 3 của B");

    // Closing Sửa JD without editing clears the prefilled copy so remount stays clean.
    jdFold().props.onClick();
    await view.flush();
    assert.equal(jdFold().props["aria-expanded"], false);
  } finally {
    view.unmount();
  }

  // Remounting the same session does not bring back JD v2 from draftStore.
  const remounted = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: currentPosition.id },
    onOpenIntake: noop,
  });
  try {
    await remounted.waitFor(() => remounted.text().includes("JD bản 3 của B"));
    assert.equal(remounted.text().includes("Có nội dung chưa lưu."), false);
    remounted
      .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
      .props.onClick();
    await remounted.flush();
    const jdFold = () =>
      remounted.find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      );
    const jdTextarea = () =>
      remounted.find((n) => n.type === "textarea" && n.props?.rows === 5);

    jdFold().props.onClick();
    await remounted.flush();
    assert.equal(jdTextarea()?.props.value, "JD bản 3 của B");

    // 2. Saving a draft JD keeps Sửa JD folded with no dirty badge; opening loads the draft, or v5 after reload.
    jdTextarea().props.onChange({ target: { value: "JD nháp bản 4" } });
    await remounted.flush();
    remounted
      .find((n) => n.type === "button" && n.text() === "Lưu nháp JD")
      .props.onClick();
    await remounted.flush();
    await remounted.waitFor(
      () =>
        remounted.text().includes("JD nháp bản 4") &&
        jdFold().props["aria-expanded"] === false,
    );
    assert.equal(remounted.text().includes("Có nội dung chưa lưu."), false);

    jdFold().props.onClick();
    await remounted.flush();
    assert.equal(jdTextarea()?.props.value, "JD nháp bản 4");
    jdFold().props.onClick();
    await remounted.flush();

    const jd5 = {
      ...jd1,
      id: "jd-v5",
      version: 5,
      status: "approved",
      content: "JD bản 5 trên máy chủ",
    };
    savedJds = [...savedJds, jd5];
    currentPosition = {
      ...currentPosition,
      revision: currentPosition.revision + 1,
      current_jd_id: jd5.id,
      readiness: {
        ...currentPosition.readiness,
        authored_requirements: "approved",
      },
    };
    remounted
      .find(
        (n) =>
          n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
      )
      .props.onClick();
    await remounted.flush();
    await remounted.waitFor(() =>
      remounted.text().includes("JD bản 5 trên máy chủ"),
    );
    jdFold().props.onClick();
    await remounted.flush();
    assert.equal(jdTextarea()?.props.value, "JD bản 5 trên máy chủ");
    jdFold().props.onClick();
    await remounted.flush();

    // 3. Renaming to 'Tên A', then server moving to 'Tên B' + reload leaves no dirty badge and opens 'Tên B'.
    remounted
      .find((n) => n.type === "button" && n.text() === "Sửa tên")
      .props.onClick();
    await remounted.flush();
    const dialog = remounted.find((n) => n.props?.role === "dialog");
    assert.ok(dialog);
    const titleField = dialog.find((n) => n.type === "input");
    assert.ok(titleField);
    titleField.props.onChange({ target: { value: "Tên A" } });
    await remounted.flush();
    dialog
      .find((n) => n.type === "form")
      .props.onSubmit({ preventDefault() {} });
    await remounted.flush();
    await remounted.waitFor(
      () =>
        remounted
          .find(
            (n) => n.type === "h2" && "data-position-detail-heading" in n.props,
          )
          ?.text() === "Tên A",
    );

    currentPosition = {
      ...currentPosition,
      revision: currentPosition.revision + 1,
      title: "Tên B",
    };
    remounted
      .find(
        (n) =>
          n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
      )
      .props.onClick();
    await remounted.flush();
    await remounted.waitFor(
      () =>
        remounted
          .find(
            (n) => n.type === "h2" && "data-position-detail-heading" in n.props,
          )
          ?.text() === "Tên B",
    );
    assert.equal(remounted.text().includes("Có nội dung chưa lưu."), false);

    remounted
      .find((n) => n.type === "button" && n.text() === "Sửa tên")
      .props.onClick();
    await remounted.flush();
    const reopenedDialog = remounted.find((n) => n.props?.role === "dialog");
    assert.equal(
      reopenedDialog?.find((n) => n.type === "input")?.props.value,
      "Tên B",
    );
  } finally {
    remounted.unmount();
    session.clear();
  }
});

test("vitri-2: in-place reload with unsaved edits raises conflict on revision change and preserves draft; clean reload does not conflict", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const jd1 = {
    ...SAMPLE_JD,
    id: "jd-1",
    position_id: "pos-v2",
    version: 1,
    content: "JD bản 1 ban đầu",
  };
  const jd2 = {
    ...SAMPLE_JD,
    id: "jd-2",
    position_id: "pos-v2",
    version: 2,
    content: "JD bản 2 của người khác",
  };
  let currentPosition = {
    ...SAMPLE_POSITION,
    id: "pos-v2",
    revision: 1,
    current_jd_id: "jd-1",
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  let savedJds = [jd1];
  const postedJds = [];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [currentPosition] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: currentPosition };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: savedJds, next_after_version: null },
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
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/jd-versions")) {
        postedJds.push(structuredClone(options.body));
        const nextJd = {
          ...jd1,
          id: "jd-3",
          version: 3,
          content: options.body.content,
          source: options.body.source,
          status: options.body.status,
          previous_jd_id: options.body.previous_jd_id,
        };
        savedJds = [...savedJds, nextJd];
        currentPosition = {
          ...currentPosition,
          revision: currentPosition.revision + 1,
          current_jd_id: nextJd.id,
        };
        return {
          response: { ok: true, status: 201 },
          data: { jd: nextJd, position: currentPosition },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: currentPosition.id },
    onOpenIntake: noop,
  });
  try {
    await view.waitFor(() => view.text().includes("JD bản 1 ban đầu"));
    view
      .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
      .props.onClick();
    await view.flush();

    // 1. Dirty reload while revision advances 1 -> 2 must raise conflict and lock saves.
    view
      .find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      )
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "textarea" && n.props?.rows === 5)
      .props.onChange({ target: { value: "Nháp JD chưa lưu của A" } });
    await view.flush();
    assert.ok(view.text().includes("Có nội dung chưa lưu."));

    savedJds = [jd1, jd2];
    currentPosition = {
      ...currentPosition,
      revision: 2,
      current_jd_id: "jd-2",
    };
    view
      .find(
        (n) =>
          n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
      )
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("Dữ liệu đã thay đổi") &&
        view.find((n) => n.type === "button" && n.text() === "Áp dụng lại") !==
          null,
    );

    assert.equal(
      view.find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
        ?.props.disabled,
      true,
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.text() === "Lưu nháp JD")?.props
        .disabled,
      true,
    );
    assert.equal(
      view.find((n) => n.type === "textarea" && n.props?.rows === 5)?.props
        .value,
      "Nháp JD chưa lưu của A",
    );

    // After clicking Áp dụng lại, saving submits against revision 2 / jd-2.
    view
      .find((n) => n.type === "button" && n.text() === "Áp dụng lại")
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        postedJds.length === 1 &&
        !view.text().includes("Có nội dung chưa lưu."),
    );
    assert.equal(postedJds[0].expected_revision, 2);
    assert.equal(postedJds[0].previous_jd_id, "jd-2");
    assert.equal(postedJds[0].content, "Nháp JD chưa lưu của A");

    // 2. Clean reload (dirty=false) when revision advances 3 -> 4 does NOT trigger conflict.
    const jd4 = {
      ...jd1,
      id: "jd-4",
      version: 4,
      content: "JD bản 4 cập nhật sạch",
    };
    savedJds = [...savedJds, jd4];
    currentPosition = {
      ...currentPosition,
      revision: 4,
      current_jd_id: "jd-4",
    };
    view
      .find(
        (n) =>
          n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
      )
      .props.onClick();
    await view.flush();
    await view.waitFor(() => view.text().includes("JD bản 4 cập nhật sạch"));
    assert.equal(view.text().includes("Dữ liệu đã thay đổi"), false);
    assert.equal(
      view.find((n) => n.type === "button" && n.text() === "Áp dụng lại"),
      null,
    );
  } finally {
    view.unmount();
    session.clear();
  }
});

test("vitri-4 + vitri-5 + vitri-11: workspace loads all pages of JDs, sources, and rubrics using max_page_size, resolves 409 across 21 rubrics, and guards cursor loops & abort", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { fetchPositionDetailBundle } = loadTsxModule(
    "apps/desktop/src/positions/workspace-commands.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const makeJd = (v) => ({
    ...SAMPLE_JD,
    id: `jd-${String(v)}`,
    position_id: "pos-21",
    version: v,
    status: "approved",
    content: `Nội dung JD bản ${String(v)}`,
  });
  const makeSrc = (v, status) => ({
    ...SAMPLE_SOURCE,
    id: `src-${String(v)}`,
    position_id: "pos-21",
    version: v,
    status,
    title: `Nguồn bản ${String(v)}`,
  });
  const makeRub = (v) => ({
    ...SAMPLE_RUBRIC,
    id: `rub-${String(v)}`,
    position_id: "pos-21",
    version: v,
    status: "approved",
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      title: `Bộ tiêu chí bản ${String(v)}`,
      jd_id: "jd-21",
      criteria: [
        {
          ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
          weight: "100",
          source_ids: ["src-21"],
        },
      ],
    },
  });

  // Part A: 21 JDs, 21 sources (1..20 draft, 21 approved), 21 rubrics across 2 pages.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    let allJds = Array.from({ length: 21 }, (_, i) => makeJd(i + 1));
    let allSources = Array.from({ length: 21 }, (_, i) =>
      makeSrc(i + 1, i === 20 ? "approved" : "draft"),
    );
    const allRubrics = Array.from({ length: 21 }, (_, i) => makeRub(i + 1));
    let currentPosition = {
      ...SAMPLE_POSITION,
      id: "pos-21",
      revision: 30,
      current_jd_id: "jd-21",
      readiness: {
        ...SAMPLE_POSITION.readiness,
        rubric_id: "rub-21",
      },
    };
    const seenLimits = [];
    const slicePage = (items, afterVersion) => {
      if (afterVersion === undefined) {
        return {
          items: items.slice(0, 20),
          next_after_version: items.length > 20 ? 20 : null,
        };
      }
      return { items: items.slice(20), next_after_version: null };
    };

    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: {
              ...SAMPLE_PAGE,
              constraints: {
                ...SAMPLE_PAGE.constraints,
                max_page_size: 200,
                rubric_text_characters: 4000,
              },
              items: [currentPosition],
            },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: currentPosition };
        }
        if (apiPath.endsWith("/jd-versions")) {
          seenLimits.push(options.params?.query?.limit);
          return {
            response: { ok: true, status: 200 },
            data: slicePage(allJds, options.params?.query?.after_version),
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          seenLimits.push(options.params?.query?.limit);
          return {
            response: { ok: true, status: 200 },
            data: {
              ...slicePage(allSources, options.params?.query?.after_version),
              bounds: { ...SAMPLE_BOUNDS, max_page_size: 200 },
            },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          seenLimits.push(options.params?.query?.limit);
          return {
            response: { ok: true, status: 200 },
            data: {
              ...slicePage(allRubrics, options.params?.query?.after_version),
              bounds: { ...SAMPLE_BOUNDS, max_page_size: 200 },
            },
          };
        }
        if (apiPath === "/staff/v1/screening-runs") {
          return { response: { ok: true, status: 200 }, data: { items: [] } };
        }
        if (apiPath === "/staff/v1/reports/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              limit: 20,
              sort: "total_desc",
              as_of: "2026-12-01T00:00:00Z",
              next_after: null,
              constraints: { page_size: 20, max_page_size: 200 },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/jd-versions")) {
          const nextJd = {
            ...makeJd(allJds.length + 1),
            content: options.body.content,
            source: options.body.source,
            status: options.body.status,
          };
          allJds = [...allJds, nextJd];
          currentPosition = {
            ...currentPosition,
            revision: currentPosition.revision + 1,
            current_jd_id: nextJd.id,
            readiness: { ...currentPosition.readiness, rubric_id: null },
          };
          return {
            response: { ok: true, status: 201 },
            data: { jd: nextJd, position: currentPosition },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          const nextSrc = {
            ...makeSrc(allSources.length + 1, options.body.status),
            title: options.body.title,
            content: options.body.content,
            provenance: options.body.provenance,
            license: options.body.license,
          };
          allSources = [...allSources, nextSrc];
          currentPosition = {
            ...currentPosition,
            revision: currentPosition.revision + 1,
          };
          return {
            response: { ok: true, status: 201 },
            data: {
              source: nextSrc,
              position_revision: currentPosition.revision,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: "pos-21" },
      onOpenIntake: noop,
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes("Nội dung JD bản 21") &&
          view.text().includes("Bộ tiêu chí bản 21"),
      );
      assert.ok(seenLimits.length >= 6);
      assert.ok(seenLimits.every((limit) => limit === 200));
      assert.equal(
        view.text().includes("Chưa tải được mô tả công việc hiện tại"),
        false,
      );
      assert.equal(
        view.text().includes("Chưa tải được bộ tiêu chí hiện hành"),
        false,
      );
      assert.equal(view.text().includes("Cần tải hết lịch sử"), false);
      assert.equal(view.text().includes("Dùng JD đã duyệt làm nguồn"), false);
      assert.equal(
        view.find(
          (n) => n.type === "button" && n.text().includes("Thêm lịch sử"),
        ),
        null,
      );
      assert.equal(
        view.find(
          (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
        )?.props.disabled,
        false,
      );

      // Sửa JD loads JD 21 and saving JD 22 leaves no stuck dirty badge.
      view
        .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
        )
        .props.onClick();
      await view.flush();
      const jdBox = view.find(
        (n) => n.type === "textarea" && n.props?.rows === 5,
      );
      assert.equal(jdBox?.props.value, "Nội dung JD bản 21");
      jdBox.props.onChange({ target: { value: "Nội dung JD bản 22" } });
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
        .props.onClick();
      await view.flush();
      // Position had an approved rubric, so confirm the JD replacement dialog.
      view
        .find((n) => n.type === "button" && n.text() === "Vẫn duyệt JD mới")
        .props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Nội dung JD bản 22"));
      assert.equal(view.text().includes("Có nội dung chưa lưu."), false);

      // Saving source 22 across page 2 also clears dirty cleanly.
      view
        .find((n) => n.props?.role === "tab" && n.text() === "Tiêu chí")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.props?.["data-fold"] === "position-sources",
        )
        .props.onClick();
      await view.flush();
      const sourcesSection = view.find(
        (n) => n.props?.["aria-label"] === "Nguồn tham khảo của vị trí",
      );
      assert.ok(sourcesSection);
      for (const [suffix, value] of [
        ["-title", "Nguồn bản 22"],
        ["-content", "Nội dung nguồn bản 22"],
        ["-provenance", "Nội bộ"],
        ["-license", "Nội bộ"],
      ]) {
        const area = sourcesSection.find(
          (n) =>
            n.type === "textarea" &&
            typeof n.props?.id === "string" &&
            n.props.id.endsWith(suffix),
        );
        assert.ok(area);
        area.props.onChange({ target: { value } });
      }
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Duyệt nguồn mới")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.text().includes("Đã duyệt nguồn.") &&
          view.text().includes("Nguồn bản 22"),
      );
      assert.equal(view.text().includes("Có nội dung chưa lưu."), false);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Part B (vitri-5): 409 conflict on 20-rubric position when server now has 21 rubrics -> Tải lại loads all 21 and unlocks Áp dụng lại.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    let allRubrics = Array.from({ length: 20 }, (_, i) => makeRub(i + 1));
    let currentPosition = {
      ...SAMPLE_POSITION,
      id: "pos-21",
      revision: 25,
      current_jd_id: "jd-21",
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: "rub-20" },
    };
    let failFirstRubric = true;
    const postedRubrics = [];

    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: {
              ...SAMPLE_PAGE,
              constraints: { ...SAMPLE_PAGE.constraints, max_page_size: 200 },
              items: [currentPosition],
            },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: currentPosition };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [makeJd(21)], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [makeSrc(21, "approved")],
              next_after_version: null,
            },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          const after = options.params?.query?.after_version;
          const items =
            after === undefined
              ? allRubrics.slice(0, 20)
              : allRubrics.slice(20);
          return {
            response: { ok: true, status: 200 },
            data: {
              items,
              next_after_version:
                after === undefined && allRubrics.length > 20 ? 20 : null,
              bounds: { ...SAMPLE_BOUNDS, max_page_size: 200 },
            },
          };
        }
        if (apiPath === "/staff/v1/screening-runs") {
          return { response: { ok: true, status: 200 }, data: { items: [] } };
        }
        if (apiPath === "/staff/v1/reports/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              limit: 20,
              sort: "total_desc",
              as_of: "2026-12-01T00:00:00Z",
              next_after: null,
              constraints: { page_size: 20, max_page_size: 200 },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/rubric-definitions")) {
          if (failFirstRubric) {
            failFirstRubric = false;
            allRubrics = [...allRubrics, makeRub(21)];
            currentPosition = {
              ...currentPosition,
              revision: 26,
              readiness: { ...currentPosition.readiness, rubric_id: "rub-21" },
            };
            return {
              response: { ok: false, status: 409 },
              error: {
                code: "RUBRIC_LINEAGE_CONFLICT",
                message: "Bộ tiêu chí vừa thay đổi.",
              },
            };
          }
          postedRubrics.push(structuredClone(options.body));
          const rub22 = {
            ...makeRub(22),
            status: options.body.status,
            previous_id: options.body.previous_id,
            definition: structuredClone(options.body.definition),
          };
          allRubrics = [...allRubrics, rub22];
          currentPosition = { ...currentPosition, revision: 27 };
          return {
            response: { ok: true, status: 201 },
            data: { position_revision: 27, rubric: rub22 },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: "pos-21" },
      onOpenIntake: noop,
    });
    try {
      await view.waitFor(() => view.text().includes("Bộ tiêu chí bản 20"));
      view
        .find((n) => n.props?.role === "tab" && n.text() === "Tiêu chí")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.text() === "Soạn bản mới từ bộ tiêu chí 20",
        )
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Áp dụng lại",
          ) !== null,
      );

      view
        .find((n) => n.type === "button" && n.text() === "Tải lại")
        .props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Soạn bản mới từ bộ tiêu chí 21"),
      );
      const reapplyBtn = view.find(
        (n) => n.type === "button" && n.text() === "Áp dụng lại",
      );
      assert.ok(reapplyBtn);
      assert.equal(reapplyBtn.props.disabled, false);

      reapplyBtn.props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
        .props.onClick();
      await view.flush();
      await view.waitFor(() => postedRubrics.length === 1);
      assert.equal(postedRubrics[0].previous_id, "rub-21");
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Part C: fetchPositionDetailBundle stops on non-advancing cursor, deduplicates by id, and stops on AbortSignal.
  {
    const { session } = makeSessionAndAccess(["position.read"]);
    let jdCalls = 0;
    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: SAMPLE_POSITION };
        }
        if (apiPath.endsWith("/jd-versions")) {
          jdCalls += 1;
          // Page 1 returns cursor 20; page 2 returns duplicate item and repeated cursor 20.
          if (options.params?.query?.after_version === undefined) {
            return {
              response: { ok: true, status: 200 },
              data: { items: [makeJd(1)], next_after_version: 20 },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { items: [makeJd(1), makeJd(2)], next_after_version: 20 },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [makeSrc(1, "approved")], next_after_version: null },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [makeRub(1)],
            next_after_version: null,
            bounds: SAMPLE_BOUNDS,
          },
        };
      },
    });
    const bundle = await fetchPositionDetailBundle(
      session,
      "comp-1",
      "pos-1",
      200,
      new AbortController().signal,
    );
    assert.equal(jdCalls, 2, "must stop on repeated cursor without looping");
    assert.deepEqual(
      bundle.jds.map((jd) => jd.id),
      ["jd-1", "jd-2"],
      "must deduplicate items by id",
    );

    // Abort between page 1 and page 2 prevents fetching page 2.
    const controller = new AbortController();
    let abortedJdCalls = 0;
    session.client = () => ({
      GET: async (apiPath) => {
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: SAMPLE_POSITION };
        }
        if (apiPath.endsWith("/jd-versions")) {
          abortedJdCalls += 1;
          controller.abort();
          return {
            response: { ok: true, status: 200 },
            data: { items: [makeJd(1)], next_after_version: 20 },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      },
    });
    await assert.rejects(
      fetchPositionDetailBundle(
        session,
        "comp-1",
        "pos-1",
        200,
        controller.signal,
      ),
    );
    assert.equal(abortedJdCalls, 1, "must not fetch page 2 after abort");
    session.clear();
  }
});

test("vitri-6: rubricApprovalBlocker and RubricEditorBlock lock approval when definition.jd_id differs from currentJdId while allowing draft save", () => {
  const oldApprovedJd = {
    ...SAMPLE_JD,
    id: "jd-old",
    version: 1,
    status: "approved",
  };
  const currentApprovedJd = {
    ...SAMPLE_JD,
    id: "jd-current",
    version: 2,
    status: "approved",
  };
  const currentDraftJd = {
    ...SAMPLE_JD,
    id: "jd-current-draft",
    version: 3,
    status: "draft",
  };

  const blocker = rubricApprovalBlocker(
    { ...SAMPLE_DEFINITION, jd_id: oldApprovedJd.id },
    [oldApprovedJd, currentApprovedJd],
    [SAMPLE_SOURCE],
    false,
    currentApprovedJd.id,
  );
  assert.ok(blocker);
  assert.ok(blocker.includes("JD bản 1"));
  assert.ok(blocker.includes("bản 2"));
  assert.ok(blocker.includes("Dùng JD bản 2 đang dùng"));

  const draftCurrentBlocker = rubricApprovalBlocker(
    { ...SAMPLE_DEFINITION, jd_id: oldApprovedJd.id },
    [oldApprovedJd, currentDraftJd],
    [SAMPLE_SOURCE],
    false,
    currentDraftJd.id,
  );
  assert.ok(draftCurrentBlocker?.includes("Dùng JD bản 3 đang dùng"));
  assert.ok(draftCurrentBlocker?.includes("duyệt JD ở thẻ Mô tả"));

  const { RubricEditorBlock: HarnessEditorBlock } = loadTsxModule(
    "apps/desktop/src/positions/rubric-panel.tsx",
  );
  const view = mount(HarnessEditorBlock, {
    aiDraft: null,
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      jd_id: oldApprovedJd.id,
      policy: structuredClone(DEFAULT_POLICY),
    },
    cutoffs: initialCutoffs(DEFAULT_POLICY),
    jds: [oldApprovedJd, currentApprovedJd],
    sources: [SAMPLE_SOURCE],
    currentJdId: currentApprovedJd.id,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    report: null,
    reviewed: [],
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSave: noop,
  });
  try {
    const draftBtn = view.find(
      (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
    );
    const approveBtn = view.find(
      (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
    );
    assert.equal(draftBtn?.props.disabled, false);
    assert.equal(approveBtn?.props.disabled, true);
    assert.ok(approveBtn?.props["aria-describedby"]);
    const desc = view.find(
      (n) => n.props?.id === approveBtn.props["aria-describedby"],
    );
    assert.ok(desc?.text().includes("Dùng JD bản 2 đang dùng"));
  } finally {
    view.unmount();
  }
});

test("vitri-7: resuming a legacy draft rubric with policy.precedence = null preserves all 4 custom intervals and submits DEFAULT_POLICY.precedence", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const fourIntervals = [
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
  ];
  const legacyDraft = {
    ...SAMPLE_RUBRIC,
    id: "rub-legacy-1",
    version: 1,
    status: "draft",
    definition: {
      ...structuredClone(SAMPLE_DEFINITION),
      declared_engine: DEFAULT_ENGINE,
      policy: {
        ...structuredClone(DEFAULT_POLICY),
        precedence: null,
        intervals: fourIntervals,
      },
    },
    quality: {
      weight_total: "100",
      approval_ready: false,
      execution_ready: false,
      issues: [
        {
          id: "POLICY_PRECEDENCE_MISSING",
          code: "POLICY_PRECEDENCE_MISSING",
          criterion_key: null,
          field: "policy",
          severity: "error",
          message: "Thiếu thứ tự áp dụng chính sách.",
        },
      ],
    },
  };
  let currentPosition = {
    ...SAMPLE_POSITION,
    id: "pos-v7",
    revision: 2,
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  let savedRubrics = [legacyDraft];
  const postedRubrics = [];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [currentPosition] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: currentPosition };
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
            items: savedRubrics,
            next_after_version: null,
            bounds: SAMPLE_BOUNDS,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/rubric-definitions")) {
        postedRubrics.push(structuredClone(options.body));
        const approved = {
          ...legacyDraft,
          id: "rub-legacy-2",
          version: 2,
          status: options.body.status,
          definition: structuredClone(options.body.definition),
          quality: { weight_total: "100", issues: [] },
        };
        savedRubrics = [...savedRubrics, approved];
        currentPosition = {
          ...currentPosition,
          revision: 3,
          readiness: { ...currentPosition.readiness, rubric_id: approved.id },
        };
        return {
          response: { ok: true, status: 201 },
          data: { position_revision: 3, rubric: approved },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: currentPosition.id },
    onOpenIntake: noop,
  });
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1",
        ) !== null,
    );
    view
      .find((n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1")
      .props.onClick();
    await view.flush();

    assert.ok(view.text().includes("từ 1 đến dưới 2: Loại"));
    assert.ok(view.text().includes("từ 2 đến dưới 2,5: Loại"));
    assert.ok(view.text().includes("từ 2,5 đến dưới 3,75: Xem xét"));
    assert.ok(view.text().includes("từ 3,75 đến hết 5: Tuyển"));
    assert.equal(
      view.text().includes("Thiếu thứ tự áp dụng chính sách."),
      false,
    );

    view
      .find((n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới")
      .props.onClick();
    await view.flush();
    await view.waitFor(() => postedRubrics.length === 1);
    assert.equal(
      postedRubrics[0].definition.policy.precedence,
      DEFAULT_POLICY.precedence,
    );
    assert.deepEqual(
      postedRubrics[0].definition.policy.intervals,
      fourIntervals,
    );
  } finally {
    view.unmount();
    session.clear();
  }
});

test("vitri-8: retryQuickSource receiving 422 clears PositionSourceRetryNotice and restores RubricSourceFromJd", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { keepPendingSourceRetry } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );
  const { createQuickCreateCheckpoint } = loadTsxModule(
    "apps/desktop/src/positions/quick-create-validation.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const pos = {
    ...SAMPLE_POSITION,
    id: "pos-v8",
    revision: 2,
    current_jd_id: "jd-v8",
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
  };
  const jd = { ...SAMPLE_JD, id: "jd-v8", position_id: "pos-v8", version: 1 };
  keepPendingSourceRetry(
    session,
    staffAuthorityKey(session),
    "comp-1",
    pos.id,
    {
      message: "Chưa ghi được nguồn.",
      checkpoint: {
        ...createQuickCreateCheckpoint(),
        companyId: "comp-1",
        positionId: pos.id,
        positionRevision: 2,
        jdId: jd.id,
        jdVersion: 1,
        jdSource: jd.source,
        jdSaved: true,
      },
      input: {
        companyMode: "existing",
        existingCompanyId: "comp-1",
        existingCompanyName: "Công ty Mẫu",
        newCompanyName: "",
        newCompanyLocation: "",
        title: pos.title,
        jdContent: jd.content,
        jdSource: jd.source,
        jdUsageRight: "Chỉ dùng nội bộ\u200b",
        referenceDate: "",
      },
    },
  );

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [pos] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: pos };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [jd], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: false, status: 422 },
          error: {
            code: "RUBRIC_INPUT_INVALID",
            message: "Quyền sử dụng JD chứa ký tự không hợp lệ.",
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: pos.id },
    onOpenIntake: noop,
  });
  try {
    // Shown while the position is still loading, and locked until it has loaded.
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Thử lại ghi nguồn",
        )?.props.disabled === false,
    );
    assert.equal(view.text().includes("Dùng JD đã duyệt làm nguồn"), false);

    view
      .find((n) => n.type === "button" && n.text() === "Thử lại ghi nguồn")
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Thử lại ghi nguồn",
        ) === null && view.text().includes("Dùng JD đã duyệt làm nguồn"),
    );
  } finally {
    view.unmount();
    session.clear();
  }
});

test("vitri-9: POSITION_ARCHIVED does not raise conflict, reload to archived clears stale edit conflict, and restoreConflict stays locked until confirmed", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const emptyRestore = {
    archived_related_ids: [],
    archived_related_kind: "application",
    archived_related_has_more: false,
  };

  // 1. Branch A: 409 POSITION_ARCHIVED on rubric save does not turn on conflict; reload + restore works.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    let currentPosition = {
      ...SAMPLE_POSITION,
      id: "pos-v9-a",
      revision: 2,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    let restorePosts = 0;

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [currentPosition] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: currentPosition };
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
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "POSITION_ARCHIVED",
              message: "Vị trí đã lưu trữ.",
            },
          };
        }
        if (apiPath.endsWith("/restore")) {
          restorePosts += 1;
          currentPosition = {
            ...currentPosition,
            archived_at: null,
            revision: currentPosition.revision + 1,
          };
          return {
            response: { ok: true, status: 200 },
            data: { position: currentPosition, restore: emptyRestore },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: currentPosition.id },
      onOpenIntake: noop,
    });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
          ) !== null,
      );
      view
        .find(
          (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
        )
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
        .props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Vị trí đã lưu trữ."));
      assert.equal(
        view.find((n) => n.type === "button" && n.text() === "Áp dụng lại"),
        null,
      );

      // Server now returns archived position; reload and restore.
      currentPosition = {
        ...currentPosition,
        archived_at: "2026-12-20T00:00:00Z",
        revision: 3,
      };
      view
        .find(
          (n) =>
            n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Khôi phục vị trí",
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text() === "Khôi phục vị trí")
        .props.onClick();
      await view.flush();
      const confirmRestore = view.find(
        (n) => n.type === "button" && n.text() === "Xác nhận khôi phục vị trí",
      );
      assert.ok(confirmRestore);
      assert.equal(confirmRestore.props.disabled, false);
      confirmRestore.props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          restorePosts === 1 &&
          view.text().includes("Đã đưa lại vào danh sách."),
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 2. Branch B: 409 POSITION_REVISION_CONFLICT -> reload gets archived position -> conflict clears & restore is enabled.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    let currentPosition = {
      ...SAMPLE_POSITION,
      id: "pos-v9-b",
      revision: 2,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [currentPosition] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: currentPosition };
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
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "POSITION_REVISION_CONFLICT",
              message: "Vị trí vừa thay đổi.",
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: currentPosition.id },
      onOpenIntake: noop,
    });
    try {
      await view.waitFor(
        () =>
          view.find((n) => n.props?.role === "tab" && n.text() === "Mô tả") !==
          null,
      );
      view
        .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
        )
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "textarea" && n.props?.rows === 5)
        .props.onChange({ target: { value: "JD bị xung đột với lưu trữ" } });
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Áp dụng lại",
          ) !== null,
      );

      currentPosition = {
        ...currentPosition,
        archived_at: "2026-12-20T00:00:00Z",
        revision: 3,
      };
      view
        .find((n) => n.type === "button" && n.text() === "Tải lại")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Khôi phục vị trí",
          ) !== null &&
          view.find(
            (n) => n.type === "button" && n.text() === "Áp dụng lại",
          ) === null,
      );
      view
        .find((n) => n.type === "button" && n.text() === "Khôi phục vị trí")
        .props.onClick();
      await view.flush();
      assert.equal(
        view.find(
          (n) =>
            n.type === "button" && n.text() === "Xác nhận khôi phục vị trí",
        )?.props.disabled,
        false,
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 3. Anti-regression: restoreConflict keeps 'Dùng phiên bản đang hiển thị' visible and confirm locked until acknowledged.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    let currentPosition = {
      ...SAMPLE_POSITION,
      id: "pos-v9-c",
      archived_at: "2026-12-20T00:00:00Z",
      revision: 3,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    let getDetailCalls = 0;

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [currentPosition] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          getDetailCalls += 1;
          return { response: { ok: true, status: 200 }, data: currentPosition };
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
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath.endsWith("/restore")) {
          currentPosition = { ...currentPosition, revision: 4 };
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "POSITION_REVISION_CONFLICT",
              message: "Vị trí vừa thay đổi.",
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: currentPosition.id },
      onOpenIntake: noop,
    });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Khôi phục vị trí",
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text() === "Khôi phục vị trí")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "button" && n.text() === "Xác nhận khôi phục vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          getDetailCalls >= 2 &&
          view.find(
            (n) =>
              n.type === "button" &&
              n.text() === "Dùng phiên bản đang hiển thị",
          ) !== null,
      );

      view
        .find((n) => n.type === "button" && n.text() === "Khôi phục vị trí")
        .props.onClick();
      await view.flush();
      assert.equal(
        view.find(
          (n) =>
            n.type === "button" && n.text() === "Xác nhận khôi phục vị trí",
        )?.props.disabled,
        true,
      );

      view
        .find((n) => n.type === "button" && n.text() === "Đóng")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "button" && n.text() === "Dùng phiên bản đang hiển thị",
        )
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Khôi phục vị trí")
        .props.onClick();
      await view.flush();
      assert.equal(
        view.find(
          (n) =>
            n.type === "button" && n.text() === "Xác nhận khôi phục vị trí",
        )?.props.disabled,
        false,
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("vitri-10: rubricProblems rejects point duration ranges [0; 0], [6; 6.0], and closed-infinity upper, and RubricEditorBlock disables save/approve", () => {
  const { RubricEditorBlock: HarnessEditorBlock } = loadTsxModule(
    "apps/desktop/src/positions/rubric-panel.tsx",
  );
  const withLevel1Duration = (duration) => ({
    ...structuredClone(SAMPLE_DEFINITION),
    policy: structuredClone(DEFAULT_POLICY),
    criteria: [
      {
        ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
        weight: "100",
        levels: SAMPLE_DEFINITION.criteria[0].levels.map((anchor) => ({
          ...anchor,
          duration: anchor.level === 1 ? duration : null,
        })),
      },
    ],
  });

  const expectedError = [
    {
      text: "Khoảng tháng của “Kinh nghiệm Python” chưa hợp lệ: nhập số không âm và mốc kết thúc lớn hơn mốc bắt đầu.",
      criterion: 0,
    },
  ];

  for (const invalidDuration of [
    {
      unit: "months",
      lower: "0",
      upper: "0",
      lower_closed: true,
      upper_closed: true,
    },
    {
      unit: "months",
      lower: "6",
      upper: "6.0",
      lower_closed: true,
      upper_closed: true,
    },
    {
      unit: "months",
      lower: "0",
      upper: null,
      lower_closed: true,
      upper_closed: true,
    },
  ]) {
    assert.deepEqual(
      rubricProblems(withLevel1Duration(invalidDuration), SAMPLE_BOUNDS),
      expectedError,
    );
  }

  const view = mount(HarnessEditorBlock, {
    aiDraft: null,
    definition: withLevel1Duration({
      unit: "months",
      lower: "0",
      upper: "0",
      lower_closed: true,
      upper_closed: true,
    }),
    cutoffs: initialCutoffs(DEFAULT_POLICY),
    jds: [SAMPLE_JD],
    sources: [SAMPLE_SOURCE],
    currentJdId: SAMPLE_JD.id,
    bounds: SAMPLE_BOUNDS,
    disabled: false,
    conflict: false,
    report: null,
    reviewed: [],
    onDefinitionChange: noop,
    onCutoffsChange: noop,
    onToggleReviewed: noop,
    onSave: noop,
  });
  try {
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
      )?.props.disabled,
      true,
    );
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
      )?.props.disabled,
      true,
    );
  } finally {
    view.unmount();
  }
});

test("hanhtrinh-4: RubricEditorBlock conflict sendBlocker names the exact reload button shown by PositionConflictNotice", () => {
  const { PositionConflictNotice } = loadTsxModule(
    "apps/desktop/src/positions/workspace-notices.tsx",
  );
  const { RubricEditorBlock: HarnessEditorBlock } = loadTsxModule(
    "apps/desktop/src/positions/rubric-panel.tsx",
  );

  function ConflictScreen() {
    return HarnessReact.createElement(
      HarnessReact.Fragment,
      null,
      HarnessReact.createElement(PositionConflictNotice, {
        restoreConflict: false,
        busy: false,
        loading: false,
        onRefresh: noop,
        onReapply: noop,
      }),
      HarnessReact.createElement(HarnessEditorBlock, {
        aiDraft: null,
        definition: {
          ...structuredClone(SAMPLE_DEFINITION),
          policy: structuredClone(DEFAULT_POLICY),
        },
        cutoffs: initialCutoffs(DEFAULT_POLICY),
        jds: [SAMPLE_JD],
        sources: [SAMPLE_SOURCE],
        currentJdId: SAMPLE_JD.id,
        bounds: SAMPLE_BOUNDS,
        disabled: false,
        conflict: true,
        report: null,
        reviewed: [],
        onDefinitionChange: noop,
        onCutoffsChange: noop,
        onToggleReviewed: noop,
        onSave: noop,
      }),
    );
  }

  const view = mount(ConflictScreen, {});
  try {
    const reloadBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Tải lại",
    );
    assert.ok(reloadBtn);
    const approveBtn = view.find(
      (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
    );
    assert.ok(approveBtn?.props["aria-describedby"]);
    const blockerText = view
      .find((n) => n.props?.id === approveBtn.props["aria-describedby"])
      ?.text();
    assert.ok(blockerText?.includes(`“${reloadBtn.text().trim()}”`));
    assert.equal(blockerText?.includes("Đọc bản mới"), false);
  } finally {
    view.unmount();
  }
});

test("2/vitri-1: untouched prefilled JD syncs to newer server JD on reload, while historical JD copy marks dirty and raises conflict", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // 1. Draft JD 1 auto-prefilled -> server moves to approved JD 2 -> reload updates textarea without false dirty/conflict.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const jd1 = {
      ...SAMPLE_JD,
      id: "jd-1",
      position_id: "pos-2v1-a",
      version: 1,
      status: "draft",
      content: "JD nháp bản 1",
    };
    const jd2 = {
      ...SAMPLE_JD,
      id: "jd-2",
      position_id: "pos-2v1-a",
      version: 2,
      status: "approved",
      content: "JD đã duyệt bản 2",
    };
    let currentPos = {
      ...SAMPLE_POSITION,
      id: "pos-2v1-a",
      revision: 2,
      current_jd_id: "jd-1",
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "draft",
        rubric_id: null,
      },
    };
    let savedJds = [jd1];

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [currentPos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: currentPos };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: savedJds, next_after_version: null },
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
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: currentPos.id },
    });
    try {
      await view.waitFor(
        () =>
          view.find((n) => n.props?.role === "tab" && n.text() === "Mô tả") !==
            null &&
          view.find((n) => n.type === "textarea" && n.props?.rows === 5)?.props
            .value === "JD nháp bản 1",
      );
      assert.equal(view.text().includes("Có nội dung chưa lưu."), false);

      savedJds = [jd1, jd2];
      currentPos = {
        ...currentPos,
        revision: 3,
        current_jd_id: "jd-2",
        readiness: {
          ...currentPos.readiness,
          authored_requirements: "approved",
        },
      };
      view
        .find(
          (n) =>
            n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find((n) => n.type === "textarea" && n.props?.rows === 5)?.props
            .value === "JD đã duyệt bản 2",
      );
      assert.equal(view.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(view.text().includes("Dữ liệu đã thay đổi"), false);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 2 & 3. Approved JD 1 opened via Sửa JD syncs to JD 2 on reload; 'Soạn bản mới từ JD 1' at JD 2 sets dirty & triggers conflict at JD 3.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const jd1 = {
      ...SAMPLE_JD,
      id: "jd-1",
      position_id: "pos-2v1-b",
      version: 1,
      status: "approved",
      content: "JD đã duyệt bản 1",
    };
    const jd2 = {
      ...SAMPLE_JD,
      id: "jd-2",
      position_id: "pos-2v1-b",
      version: 2,
      status: "approved",
      content: "JD đã duyệt bản 2",
    };
    const jd3 = {
      ...SAMPLE_JD,
      id: "jd-3",
      position_id: "pos-2v1-b",
      version: 3,
      status: "approved",
      content: "JD đã duyệt bản 3",
    };
    let currentPos = {
      ...SAMPLE_POSITION,
      id: "pos-2v1-b",
      revision: 2,
      current_jd_id: "jd-1",
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    let savedJds = [jd1];
    const postedJds = [];

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [currentPos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: currentPos };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: savedJds, next_after_version: null },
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
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/jd-versions")) {
          postedJds.push(structuredClone(options.body));
          const nextJd = {
            ...jd1,
            id: "jd-4",
            version: 4,
            status: options.body.status,
            content: options.body.content,
            source: options.body.source,
            previous_jd_id: options.body.previous_jd_id,
          };
          savedJds = [...savedJds, nextJd];
          currentPos = {
            ...currentPos,
            revision: currentPos.revision + 1,
            current_jd_id: nextJd.id,
          };
          return {
            response: { ok: true, status: 201 },
            data: { jd: nextJd, position: currentPos },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: currentPos.id },
    });
    try {
      await view.waitFor(
        () =>
          view.find((n) => n.props?.role === "tab" && n.text() === "Mô tả") !==
            null && view.text().includes("JD đã duyệt bản 1"),
      );
      view
        .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
        .props.onClick();
      await view.flush();

      const jdFold = () =>
        view.find(
          (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
        );
      const jdTextarea = () =>
        view.find((n) => n.type === "textarea" && n.props?.rows === 5);

      jdFold().props.onClick();
      await view.flush();
      assert.equal(jdTextarea()?.props.value, "JD đã duyệt bản 1");

      savedJds = [jd1, jd2];
      currentPos = { ...currentPos, revision: 3, current_jd_id: "jd-2" };
      view
        .find(
          (n) =>
            n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () => jdTextarea()?.props.value === "JD đã duyệt bản 2",
      );
      assert.equal(view.text().includes("Có nội dung chưa lưu."), false);

      // Closing and reopening Sửa JD stays clean and shows JD 2.
      jdFold().props.onClick();
      await view.flush();
      assert.equal(jdFold().props["aria-expanded"], false);
      assert.equal(view.text().includes("Có nội dung chưa lưu."), false);
      jdFold().props.onClick();
      await view.flush();
      assert.equal(jdTextarea()?.props.value, "JD đã duyệt bản 2");

      // Copying historical JD 1 while at JD 2 sets dirty, raises conflict on JD 3 reload, and reapplies onto jd-3.
      view
        .find((n) => n.type === "button" && n.text() === "Soạn bản mới từ JD 1")
        .props.onClick();
      await view.flush();
      assert.equal(jdTextarea()?.props.value, "JD đã duyệt bản 1");
      assert.ok(view.text().includes("Có nội dung chưa lưu."));

      savedJds = [jd1, jd2, jd3];
      currentPos = { ...currentPos, revision: 4, current_jd_id: "jd-3" };
      view
        .find(
          (n) =>
            n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.text().includes("Dữ liệu đã thay đổi") &&
          view.find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
            ?.props.disabled === true,
      );
      assert.equal(jdTextarea()?.props.value, "JD đã duyệt bản 1");

      view
        .find((n) => n.type === "button" && n.text() === "Áp dụng lại")
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          postedJds.length === 1 &&
          !view.text().includes("Có nội dung chưa lưu."),
      );
      assert.equal(postedJds[0].previous_jd_id, "jd-3");
      assert.equal(postedJds[0].expected_revision, 4);
      assert.equal(postedJds[0].content, "JD đã duyệt bản 1");
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("2/vitri-3: RubricSourceFromJd guards switching & persists across remount; RubricAssistant preserves draft text and picked sources", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { RubricAssistant: HarnessAssistant } = loadTsxModule(
    "apps/desktop/src/positions/rubric-assistant.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // 1. RubricSourceFromJd dirty guard, remount persistence, and clearing on submit.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const jd1 = {
      ...SAMPLE_JD,
      id: "jd-v3-1",
      position_id: "pos-v3-1",
      version: 1,
      status: "approved",
    };
    let pos1 = {
      ...SAMPLE_POSITION,
      id: "pos-v3-1",
      title: "Vị trí P1",
      revision: 2,
      current_jd_id: jd1.id,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    const pos2 = {
      ...SAMPLE_POSITION,
      id: "pos-v3-2",
      title: "Vị trí P2",
      revision: 1,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "missing",
        rubric_id: null,
      },
    };
    let pos1Sources = [];
    const postedSources = [];

    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos1, pos2] },
          };
        }
        const pid = options.params?.path?.position_id;
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: pid === pos1.id ? pos1 : pos2,
          };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: pid === pos1.id ? [jd1] : [],
              next_after_version: null,
            },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: pid === pos1.id ? pos1Sources : [],
              next_after_version: null,
            },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/job-source-versions")) {
          postedSources.push(structuredClone(options.body));
          const created = {
            ...SAMPLE_SOURCE,
            id: "src-v3-new",
            position_id: pos1.id,
            status: "approved",
            ...options.body,
          };
          pos1Sources = [created];
          pos1 = { ...pos1, revision: pos1.revision + 1 };
          return {
            response: { ok: true, status: 201 },
            data: { source: created, position_revision: pos1.revision },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const editedLicense = "Chỉ dùng cho vòng sơ loại quý 1.";
    const prevConfirm = globalThis.window.confirm;
    let confirmCalls = 0;
    globalThis.window.confirm = () => {
      confirmCalls += 1;
      return false;
    };

    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos1.id },
    });
    try {
      const licenseBox = () =>
        view1
          .find(
            (n) =>
              n.type === "fieldset" &&
              n.text().includes("Dùng JD đã duyệt làm nguồn"),
          )
          ?.find(
            (n) =>
              n.type === "textarea" && String(n.props?.id).endsWith("-license"),
          ) ?? null;
      await view1.waitFor(
        () => licenseBox() !== null && view1.text().includes("Vị trí P2"),
      );
      licenseBox().props.onChange({ target: { value: editedLicense } });
      await view1.flush();
      assert.ok(view1.text().includes("Có nội dung chưa lưu."));

      view1
        .find((n) => n.type === "button" && n.text().includes("Vị trí P2"))
        .props.onClick();
      await view1.flush();
      assert.equal(confirmCalls, 1);
      assert.equal(licenseBox()?.props.value, editedLicense);
    } finally {
      if (prevConfirm === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm;
      view1.unmount();
    }

    // Remount same session: edited license survives and clears dirty after submit.
    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      const licenseBox = () =>
        view2
          .find(
            (n) =>
              n.type === "fieldset" &&
              n.text().includes("Dùng JD đã duyệt làm nguồn"),
          )
          ?.find(
            (n) =>
              n.type === "textarea" && String(n.props?.id).endsWith("-license"),
          ) ?? null;
      await view2.waitFor(() => licenseBox() !== null);
      assert.equal(licenseBox()?.props.value, editedLicense);
      assert.ok(view2.text().includes("Có nội dung chưa lưu."));

      view2
        .find(
          (n) =>
            n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
        )
        .props.onClick();
      await view2.flush();
      await view2.waitFor(
        () =>
          postedSources.length === 1 &&
          !view2.text().includes("Có nội dung chưa lưu."),
      );
      assert.equal(postedSources[0].license, editedLicense);
    } finally {
      view2.unmount();
      session.clear();
    }
  }

  // 2. RubricAssistant keeps custom draft text & deselected source across remount and clears on account switch.
  {
    const { session } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const srcA = {
      ...SAMPLE_SOURCE,
      id: "src-a",
      version: 1,
      title: "Nguồn A",
    };
    const srcB = {
      ...SAMPLE_SOURCE,
      id: "src-b",
      version: 2,
      title: "Nguồn B",
    };
    const baseProps = {
      session,
      companyId: "comp-1",
      positionId: "pos-v3-assist",
      jds: [SAMPLE_JD],
      sources: [srcA, srcB],
      bounds: SAMPLE_BOUNDS,
      defaultJdId: SAMPLE_JD.id,
      disabled: false,
      onApply: () => true,
    };

    const view1 = mount(HarnessAssistant, baseProps);
    try {
      view1
        .find((n) => n.type === "textarea")
        .props.onChange({ target: { value: "Ưu tiên ứng viên Go và Rust" } });
      await view1.flush();
      const boxB = view1.find(
        (n) =>
          n.props?.role === "checkbox" &&
          String(n.props.id).endsWith("-src-src-b"),
      );
      assert.ok(boxB);
      boxB.props.onClick();
      await view1.flush();
    } finally {
      view1.unmount();
    }

    const view2 = mount(HarnessAssistant, baseProps);
    try {
      assert.equal(
        view2.find((n) => n.type === "textarea")?.props.value,
        "Ưu tiên ứng viên Go và Rust",
      );
      assert.equal(
        view2.find(
          (n) =>
            n.props?.role === "checkbox" &&
            String(n.props.id).endsWith("-src-src-a"),
        )?.props["aria-checked"],
        true,
      );
      assert.equal(
        view2.find(
          (n) =>
            n.props?.role === "checkbox" &&
            String(n.props.id).endsWith("-src-src-b"),
        )?.props["aria-checked"],
        false,
      );
    } finally {
      view2.unmount();
    }

    session.accept(session.ticket(), {
      token: "synthetic-other-account",
      identity: {
        instance_id: "00000000-0000-4000-8000-000000000001",
        tenant_id: "00000000-0000-4000-8000-000000000002",
        user_id: "00000000-0000-4000-8000-000000000088",
        session_id: "00000000-0000-4000-8000-000000000088",
        login_name: "other-recruiter",
        role: "recruiter",
        expires_at: "2099-01-01T00:00:00Z",
      },
    });
    const view3 = mount(HarnessAssistant, baseProps);
    try {
      assert.equal(
        view3.find((n) => n.type === "textarea")?.props.value,
        "Soạn bộ tiêu chí theo mô tả công việc.",
      );
      assert.equal(
        view3.find(
          (n) =>
            n.props?.role === "checkbox" &&
            String(n.props.id).endsWith("-src-src-b"),
        )?.props["aria-checked"],
        true,
      );
    } finally {
      view3.unmount();
      session.clear();
    }
  }
});

test("2/vitri-6: fixing or disabling duration ranges removes stale DURATION_GAP checkbox and omits it from reviewed_warnings", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const makeGapLevels = () => [
    {
      level: 1,
      description: "Mức 1",
      duration: {
        unit: "months",
        lower: "0",
        upper: "6",
        lower_closed: true,
        upper_closed: false,
      },
    },
    {
      level: 2,
      description: "Mức 2",
      duration: {
        unit: "months",
        lower: "12",
        upper: "24",
        lower_closed: true,
        upper_closed: false,
      },
    },
    {
      level: 3,
      description: "Mức 3",
      duration: {
        unit: "months",
        lower: "24",
        upper: "36",
        lower_closed: true,
        upper_closed: false,
      },
    },
    {
      level: 4,
      description: "Mức 4",
      duration: {
        unit: "months",
        lower: "36",
        upper: "48",
        lower_closed: true,
        upper_closed: false,
      },
    },
    {
      level: 5,
      description: "Mức 5",
      duration: {
        unit: "months",
        lower: "48",
        upper: null,
        lower_closed: true,
        upper_closed: false,
      },
    },
  ];

  async function runBranch(mode) {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const gapQuality = {
      weight_total: "100",
      approval_ready: false,
      execution_ready: false,
      issues: [
        {
          id: "SEMANTIC_REVIEW:python_backend",
          code: "SEMANTIC_REVIEW",
          criterion_key: "python_backend",
          field: "criteria",
          severity: "warning",
          message: "Tác giả cần kiểm tra.",
        },
        {
          id: "DURATION_GAP:python_backend",
          code: "DURATION_GAP",
          criterion_key: "python_backend",
          field: "criteria",
          severity: "warning",
          message: "Khoảng thời lượng còn khoảng trống.",
        },
      ],
    };
    const draftRubric = {
      ...SAMPLE_RUBRIC,
      id: "rub-gap-1",
      version: 1,
      status: "draft",
      definition: {
        ...structuredClone(SAMPLE_DEFINITION),
        policy: structuredClone(DEFAULT_POLICY),
        declared_engine: { ...DEFAULT_ENGINE },
        criteria: [
          {
            ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
            weight: "100",
            levels: makeGapLevels(),
          },
        ],
      },
      quality: gapQuality,
    };
    let pos = {
      ...SAMPLE_POSITION,
      id: `pos-v6-${mode}`,
      revision: 2,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    let savedRubrics = [draftRubric];
    const postedRubrics = [];

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: pos };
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
              items: savedRubrics,
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/rubric-definitions")) {
          postedRubrics.push(structuredClone(options.body));
          const version = savedRubrics.length + 1;
          const saved = {
            ...draftRubric,
            id: `rub-gap-${String(version)}`,
            version,
            status: options.body.status,
            definition: structuredClone(options.body.definition),
            quality:
              options.body.status === "draft"
                ? {
                    weight_total: "100",
                    approval_ready: false,
                    execution_ready: false,
                    issues: [gapQuality.issues[0]],
                  }
                : {
                    weight_total: "100",
                    approval_ready: true,
                    execution_ready: false,
                    issues: [],
                  },
          };
          savedRubrics = [...savedRubrics, saved];
          pos = {
            ...pos,
            revision: pos.revision + 1,
            readiness: {
              ...pos.readiness,
              rubric_id:
                saved.status === "approved"
                  ? saved.id
                  : pos.readiness.rubric_id,
            },
          };
          return {
            response: { ok: true, status: 201 },
            data: { position_revision: pos.revision, rubric: saved },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos.id },
    });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1",
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1")
        .props.onClick();
      await view.flush();

      const gapBox = () =>
        view.find(
          (n) =>
            n.props?.role === "checkbox" &&
            String(n.props.id).endsWith("-warn-DURATION_GAP"),
        );
      const semanticBox = () =>
        view.find(
          (n) =>
            n.props?.role === "checkbox" &&
            String(n.props.id).endsWith("-warn-SEMANTIC_REVIEW"),
        );
      assert.ok(gapBox());
      assert.ok(semanticBox());

      // Open criterion row.
      const rowFold = view.find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "criterion-row",
      );
      if (rowFold.props["aria-expanded"] === false) {
        rowFold.props.onClick();
        await view.flush();
      }

      if (mode === "close-gap") {
        const level2Lower = view.find(
          (n) =>
            n.type === "input" && String(n.props?.id).endsWith("-dur-lo-2"),
        );
        assert.ok(level2Lower);
        level2Lower.props.onChange({ target: { value: "6" } });
      } else {
        const durationToggle = view.find(
          (n) =>
            n.props?.role === "checkbox" &&
            String(n.props.id).endsWith("-duration-toggle"),
        );
        assert.ok(durationToggle);
        durationToggle.props.onClick();
      }
      await view.flush();

      assert.equal(
        gapBox(),
        null,
        `${mode}: DURATION_GAP checkbox must disappear immediately`,
      );
      assert.ok(semanticBox(), `${mode}: SEMANTIC_REVIEW checkbox must remain`);

      // Tick SEMANTIC_REVIEW and save draft, then wait for reload and approve.
      semanticBox().props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          postedRubrics.length === 1 &&
          view.find(
            (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
          )?.props.disabled === false,
      );
      assert.deepEqual(postedRubrics[0].reviewed_warnings, [
        "SEMANTIC_REVIEW:python_backend",
      ]);

      semanticBox().props.onClick();
      await view.flush();
      view
        .find(
          (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(() => postedRubrics.length === 2);
      assert.deepEqual(postedRubrics[1].reviewed_warnings, [
        "SEMANTIC_REVIEW:python_backend",
      ]);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  await runBranch("close-gap");
  await runBranch("disable-duration");
});

test("2/vitri-7: step-4 422 in QuickPositionDialog keeps accurate step-4 labels, holds progress banner until source approved or archived", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { keepQuickPositionProgress } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );
  const { createQuickCreateCheckpoint } = loadTsxModule(
    "apps/desktop/src/positions/quick-create-validation.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // Branch A: step 1-3 succeed, step 4 returns 422 -> edit usage right -> close keeping progress -> record source via C5 clears banner.
  {
    const { session, access } = makeSessionAndAccess([
      "company.read",
      "position.read",
      "position.write",
    ]);
    const comp = {
      id: "comp-1",
      name: "Công ty Mẫu",
      office_location: "Hà Nội",
      archived_at: null,
      revision: 1,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
      owner_user_id: "user-1",
    };
    let positions = [];
    let createdJd = null;
    let savedSources = [];
    let sourceAttempt = 0;

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [comp],
              next_after: null,
              constraints: {
                name_characters: 120,
                location_characters: 120,
                search_characters: 120,
              },
            },
          };
        }
        if (apiPath === "/staff/v1/companies/{company_id}") {
          return { response: { ok: true, status: 200 }, data: comp };
        }
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: positions },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: positions[0] };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: createdJd ? [createdJd] : [],
              next_after_version: null,
            },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: savedSources, next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          const created = {
            ...SAMPLE_POSITION,
            id: "pos-q7",
            title: options.body.title,
            revision: 1,
            current_jd_id: null,
            readiness: {
              ...SAMPLE_POSITION.readiness,
              authored_requirements: "missing",
              rubric_id: null,
            },
          };
          positions = [created];
          return {
            response: { ok: true, status: 201 },
            data: { position: created },
          };
        }
        if (apiPath.endsWith("/jd-versions")) {
          createdJd = {
            ...SAMPLE_JD,
            id: "jd-q7",
            position_id: "pos-q7",
            version: 1,
            status: "approved",
            content: options.body.content,
            source: options.body.source,
          };
          positions = [
            {
              ...positions[0],
              revision: 2,
              current_jd_id: createdJd.id,
              readiness: {
                ...positions[0].readiness,
                authored_requirements: "approved",
              },
            },
          ];
          return {
            response: { ok: true, status: 201 },
            data: { jd: createdJd, position: positions[0] },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          sourceAttempt += 1;
          if (sourceAttempt === 1) {
            return {
              response: { ok: false, status: 422 },
              error: {
                code: "RUBRIC_LIMIT_EXCEEDED",
                message: "Quyền sử dụng JD vượt giới hạn cấu hình.",
              },
            };
          }
          const createdSource = {
            ...SAMPLE_SOURCE,
            id: "src-q7",
            position_id: "pos-q7",
            version: 1,
            status: "approved",
            ...options.body,
          };
          savedSources = [createdSource];
          positions = [{ ...positions[0], revision: 3 }];
          return {
            response: { ok: true, status: 201 },
            data: { source: createdSource, position_revision: 3 },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view.waitFor(
        () =>
          view.find((n) => n.type === "button" && n.text() === "Tạo vị trí") !==
            null && !view.text().includes("Đang tải danh sách vị trí"),
      );
      view
        .find((n) => n.type === "button" && n.text() === "Tạo vị trí")
        .props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props?.role === "dialog");
      const submitBtn = () =>
        dialog()?.find(
          (n) => n.type === "button" && n.props?.type === "submit",
        ) ?? null;
      await view.waitFor(
        () =>
          dialog()?.find(
            (n) =>
              n.type === "input" &&
              n.props?.["aria-label"] === "Tên vị trí tuyển dụng",
          ) !== null &&
          submitBtn() !== null &&
          submitBtn().props["aria-disabled"] !== true,
      );
      dialog()
        .find(
          (n) =>
            n.type === "input" &&
            n.props?.["aria-label"] === "Tên vị trí tuyển dụng",
        )
        .props.onChange({ target: { value: "Kỹ sư Dữ liệu" } });
      dialog()
        .find(
          (n) =>
            n.type === "textarea" &&
            n.props?.["aria-label"] === "Nội dung mô tả công việc (JD)",
        )
        .props.onChange({ target: { value: "Xây dựng đường ống dữ liệu." } });
      await view.flush();

      dialog()
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view.flush();
      await view.waitFor(() => submitBtn()?.text() === "Thử lại ghi nguồn");

      // Editing jdUsageRight switches submit label to 'Tiếp tục ghi nguồn' (not 'Tạo vị trí') and shows kept notice.
      dialog()
        .find(
          (n) =>
            n.type === "input" &&
            n.props?.["aria-label"] === "Quyền sử dụng JD",
        )
        .props.onChange({ target: { value: "Chỉ dùng nội bộ." } });
      await view.flush();
      assert.equal(submitBtn()?.text(), "Tiếp tục ghi nguồn");
      assert.ok(
        dialog()
          .text()
          .includes("Đang giữ tiến trình ghi nguồn cho vị trí đã tạo"),
      );

      // Closing shows accurate step-4 confirmation; keeping progress shows accurate banner & does NOT auto-clear despite current_jd_id !== null.
      dialog()
        .find((n) => n.type === "button" && n.text() === "Đóng")
        .props.onClick();
      await view.flush();
      assert.ok(
        dialog()
          .text()
          .includes(
            "Vị trí và mô tả công việc đã được lưu nhưng chưa ghi được nguồn.",
          ),
      );
      assert.equal(dialog().text().includes("mô tả công việc chưa lưu"), false);

      dialog()
        .find(
          (n) =>
            n.type === "button" && n.text() === "Vẫn đóng và giữ tiến trình",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () => dialog() === null && view.text().includes("Kỹ sư Dữ liệu"),
      );
      assert.ok(view.text().includes("Đang giữ tiến trình tạo vị trí"));
      assert.ok(
        view
          .text()
          .includes(
            "Vị trí và mô tả công việc đã được lưu nhưng chưa ghi được nguồn.",
          ),
      );
      assert.ok(
        view.find(
          (n) => n.type === "button" && n.text() === "Tiếp tục ghi nguồn",
        ),
      );

      // Opening the position and recording an approved source via C5 automatically clears the kept progress banner.
      view
        .find((n) => n.type === "button" && n.text().includes("Kỹ sư Dữ liệu"))
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
          ) !== null,
      );
      view
        .find(
          (n) =>
            n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          !view.text().includes("Đang giữ tiến trình tạo vị trí") &&
          view.text().includes("Vị trí vừa tạo đã có nguồn đã duyệt."),
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Branch B: archiving the created position also automatically clears kept step-4 progress.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    let pos = {
      ...SAMPLE_POSITION,
      id: "pos-q7-arch",
      revision: 2,
      current_jd_id: "jd-q7-arch",
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    const jd = { ...SAMPLE_JD, id: "jd-q7-arch", position_id: pos.id };
    keepQuickPositionProgress(session, staffAuthorityKey(session), "comp-1", {
      checkpoint: {
        ...createQuickCreateCheckpoint(),
        companyId: "comp-1",
        companyName: "Công ty Mẫu",
        positionId: pos.id,
        positionRevision: 2,
        jdId: jd.id,
        jdVersion: 1,
        jdSource: jd.source,
        jdSaved: true,
        sourceSaved: false,
      },
      draft: null,
    });

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: pos };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [jd], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath.endsWith("/archive")) {
          pos = {
            ...pos,
            archived_at: "2026-12-20T00:00:00Z",
            revision: pos.revision + 1,
          };
          return {
            response: { ok: true, status: 200 },
            data: { position: pos },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos.id },
    });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Lưu trữ vị trí",
          ) !== null && view.text().includes("Đang giữ tiến trình tạo vị trí"),
      );
      view
        .find((n) => n.type === "button" && n.text() === "Lưu trữ vị trí")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) => n.type === "button" && n.text() === "Xác nhận lưu trữ vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          !view.text().includes("Đang giữ tiến trình tạo vị trí") &&
          view.text().includes("Vị trí vừa tạo đã được lưu trữ."),
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("2/vitri-8: detached command settlement clears completed/422 commands on unmount, keeps mid-flight remount & 503 retry intact", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  async function setupWorkspaceScenario() {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    let posA = {
      ...SAMPLE_POSITION,
      id: "pos-A",
      title: "Vị trí A",
      revision: 2,
      current_jd_id: "jd-a1",
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    const posB = {
      ...SAMPLE_POSITION,
      id: "pos-B",
      title: "Vị trí B",
      revision: 1,
      current_jd_id: "jd-b1",
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    const jdA1 = {
      ...SAMPLE_JD,
      id: "jd-a1",
      position_id: "pos-A",
      version: 1,
    };
    const jdB1 = {
      ...SAMPLE_JD,
      id: "jd-b1",
      position_id: "pos-B",
      version: 1,
      content: "JD của vị trí B",
    };
    let jdsA = [jdA1];
    const deferredPosts = [];
    const postedKeys = [];

    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [posA, posB] },
          };
        }
        const pid = options.params?.path?.position_id;
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: pid === "pos-A" ? posA : posB,
          };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: pid === "pos-A" ? jdsA : [jdB1],
              next_after_version: null,
            },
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
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: (apiPath, options) => {
        if (apiPath.endsWith("/jd-versions")) {
          postedKeys.push(options.params?.header?.["Idempotency-Key"]);
          return new Promise((resolve) => {
            deferredPosts.push({
              body: structuredClone(options.body),
              resolveOk: () => {
                const nextJd = {
                  ...jdA1,
                  id: `jd-a${String(jdsA.length + 1)}`,
                  version: jdsA.length + 1,
                  content: options.body.content,
                };
                jdsA = [...jdsA, nextJd];
                posA = {
                  ...posA,
                  revision: posA.revision + 1,
                  current_jd_id: nextJd.id,
                };
                resolve({
                  response: { ok: true, status: 201 },
                  data: { jd: nextJd, position: posA },
                });
              },
              resolveStatus: (status, message) => {
                resolve({
                  response: { ok: false, status },
                  error: { code: "ERR", message },
                });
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

    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: "pos-A" },
    });
    await view1.waitFor(
      () =>
        view1.find((n) => n.props?.role === "tab" && n.text() === "Mô tả") !==
          null && view1.text().includes(jdA1.content),
    );
    view1
      .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
      .props.onClick();
    await view1.flush();
    view1
      .find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      )
      .props.onClick();
    await view1.flush();
    view1
      .find((n) => n.type === "textarea" && n.props?.rows === 5)
      .props.onChange({ target: { value: "JD mới đang gửi" } });
    await view1.flush();
    view1
      .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
      .props.onClick();
    await view1.flush();
    await view1.waitFor(() => deferredPosts.length === 1);
    return { session, access, view1, deferredPosts, postedKeys };
  }

  // 1a. Resolve 201 OK while unmounted -> remount opening pos-B opens immediately without confirm or refusal banner.
  {
    const { session, access, view1, deferredPosts } =
      await setupWorkspaceScenario();
    view1.unmount();
    deferredPosts[0].resolveOk();
    await new Promise((r) => setTimeout(r, 0));

    const prevConfirm = globalThis.window.confirm;
    let confirmCalls = 0;
    globalThis.window.confirm = () => {
      confirmCalls += 1;
      return true;
    };
    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: "pos-B" },
    });
    try {
      await view2.waitFor(() => view2.text().includes("JD của vị trí B"));
      assert.equal(confirmCalls, 0);
      assert.equal(
        view2
          .text()
          .includes("Chưa mở được vị trí vừa chọn vì thao tác trước chưa xong"),
        false,
      );
    } finally {
      if (prevConfirm === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm;
      view2.unmount();
      session.clear();
    }
  }

  // 1b. Resolve 422 while unmounted -> remount opening pos-B is NOT refused as in-flight.
  {
    const { session, access, view1, deferredPosts } =
      await setupWorkspaceScenario();
    view1.unmount();
    deferredPosts[0].resolveStatus(422, "Dữ liệu JD không hợp lệ.");
    await new Promise((r) => setTimeout(r, 0));

    const prevConfirm = globalThis.window.confirm;
    globalThis.window.confirm = () => true;
    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: "pos-B" },
    });
    try {
      await view2.waitFor(() => view2.text().includes("JD của vị trí B"));
      assert.equal(
        view2
          .text()
          .includes("Chưa mở được vị trí vừa chọn vì thao tác trước chưa xong"),
        false,
      );
    } finally {
      if (prevConfirm === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm;
      view2.unmount();
      session.clear();
    }
  }

  // 2. Anti-regression: remount BEFORE POST resolves 201 -> settles cleanly on the new instance with uncertain=false.
  {
    const { session, access, view1, deferredPosts } =
      await setupWorkspaceScenario();
    view1.unmount();
    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      assert.ok(view2.text().includes("Thao tác đang chờ xác nhận"));
      deferredPosts[0].resolveOk();
      await view2.waitFor(
        () =>
          !view2.text().includes("Thao tác đang chờ xác nhận") &&
          view2.text().includes("Đã lưu thay đổi."),
      );
    } finally {
      view2.unmount();
      session.clear();
    }
  }

  // 3. Anti-regression: 503 while unmounted keeps Pending in map, refuses opening pos-B, and retries with the exact same Idempotency-Key.
  {
    const { session, access, view1, deferredPosts, postedKeys } =
      await setupWorkspaceScenario();
    view1.unmount();
    deferredPosts[0].resolveStatus(503, "Máy chủ tạm bận.");
    await new Promise((r) => setTimeout(r, 0));

    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: "pos-B" },
    });
    try {
      await view2.waitFor(
        () =>
          view2
            .text()
            .includes(
              "Chưa mở được vị trí vừa chọn vì thao tác trước chưa xong",
            ) &&
          view2.find(
            (n) => n.type === "button" && n.text() === "Kiểm tra lại thao tác",
          )?.props.disabled === false,
      );
      view2
        .find(
          (n) => n.type === "button" && n.text() === "Kiểm tra lại thao tác",
        )
        .props.onClick();
      await view2.flush();
      await view2.waitFor(() => deferredPosts.length === 2);
      assert.equal(postedKeys[1], postedKeys[0]);
      deferredPosts[1].resolveOk();
      await view2.waitFor(
        () => !view2.text().includes("Thao tác đang chờ xác nhận"),
      );
    } finally {
      view2.unmount();
      session.clear();
    }
  }
});

test("2/vitri-9: remounting with untouched prefilled JD or source keeps dirty false while loading or on 503, and sets dirty true once edited", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { draftStore } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // 1. Draft JD prefilled untouched: remount during slow/503 load never flips dirty=true; editing after 503 flips dirty=true; opening Q or reloading newer P does not warn/conflict.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const scopeKey = JSON.stringify([staffAuthorityKey(session), "comp-1"]);
    const jd1 = {
      ...SAMPLE_JD,
      id: "jd-v9-1",
      position_id: "pos-v9-p",
      version: 1,
      status: "draft",
      content: "JD nháp bản 1 chưa sửa",
    };
    const jd2 = {
      ...SAMPLE_JD,
      id: "jd-v9-2",
      position_id: "pos-v9-p",
      version: 2,
      status: "approved",
      content: "JD mới bản 2 từ người khác",
    };
    let posP = {
      ...SAMPLE_POSITION,
      id: "pos-v9-p",
      title: "Vị trí P",
      revision: 2,
      current_jd_id: jd1.id,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "draft",
        rubric_id: null,
      },
    };
    const posQ = {
      ...SAMPLE_POSITION,
      id: "pos-v9-q",
      title: "Vị trí Q",
      revision: 1,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "missing",
        rubric_id: null,
      },
    };
    let savedJds = [jd1];
    let jdMode = "ok";
    let releaseJd = null;

    session.client = () => ({
      GET: (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [posP, posQ] },
          });
        }
        const pid = options.params?.path?.position_id;
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: pid === posP.id ? posP : posQ,
          });
        }
        if (apiPath.endsWith("/jd-versions")) {
          if (pid === posP.id && jdMode === "pending-then-503") {
            return new Promise((resolve) => {
              releaseJd = () =>
                resolve({
                  response: { ok: false, status: 503 },
                  error: {
                    code: "UNAVAILABLE",
                    message: "Tạm mất kết nối JD.",
                  },
                });
            });
          }
          if (pid === posP.id && jdMode === "503") {
            return Promise.resolve({
              response: { ok: false, status: 503 },
              error: { code: "UNAVAILABLE", message: "Tạm mất kết nối JD." },
            });
          }
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: {
              items: pid === posP.id ? savedJds : [],
              next_after_version: null,
            },
          });
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: { items: [SAMPLE_SOURCE], next_after_version: null },
          });
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          });
        }
        return Promise.resolve({
          response: { ok: false, status: 404 },
          error: {},
        });
      },
      POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
    });

    // Open P so draft JD 1 prefills untouched.
    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posP.id },
    });
    try {
      await view1.waitFor(
        () =>
          view1.find((n) => n.type === "textarea" && n.props?.rows === 5)?.props
            .value === "JD nháp bản 1 chưa sửa",
      );
      assert.equal(view1.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(draftStore(session).get(scopeKey)?.dirty, false);
    } finally {
      view1.unmount();
    }

    // Remount while GET /jd-versions hangs and then fails 503 -> dirty stays false throughout.
    jdMode = "pending-then-503";
    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      assert.equal(view2.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(draftStore(session).get(scopeKey)?.dirty, false);
      await view2.waitFor(() => releaseJd !== null);
      releaseJd();
      await view2.flush();
      await view2.waitFor(() => view2.text().includes("Tạm mất kết nối JD."));
      assert.equal(view2.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(draftStore(session).get(scopeKey)?.dirty, false);
    } finally {
      view2.unmount();
    }

    // Remounting P when server revision advanced to 3 (JD 2) must NOT raise conflict and syncs JD 2.
    jdMode = "ok";
    savedJds = [jd1, jd2];
    posP = {
      ...posP,
      revision: 3,
      current_jd_id: jd2.id,
      readiness: { ...posP.readiness, authored_requirements: "approved" },
    };
    const view3 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view3.waitFor(() =>
        view3.text().includes("JD mới bản 2 từ người khác"),
      );
      assert.equal(view3.text().includes("Dữ liệu đã thay đổi"), false);
      assert.equal(view3.text().includes("Có nội dung chưa lưu."), false);
    } finally {
      view3.unmount();
    }

    // Now test opening Q after 503 with untouched prefilled JD -> window.confirm must NOT fire; and typing after 503 DOES mark dirty.
    jdMode = "503";
    const prevConfirm = globalThis.window.confirm;
    let confirmCalls = 0;
    globalThis.window.confirm = () => {
      confirmCalls += 1;
      return true;
    };
    const view4 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posQ.id },
    });
    try {
      await view4.waitFor(
        () =>
          view4
            .find(
              (n) =>
                n.type === "h2" && "data-position-detail-heading" in n.props,
            )
            ?.text() === "Vị trí Q",
      );
      assert.equal(confirmCalls, 0);
    } finally {
      if (prevConfirm === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm;
      view4.unmount();
    }

    // Reopen P (OK -> prefill approved JD 2 via Sửa JD), remount into 503, then type 1 char -> dirty MUST become true.
    jdMode = "ok";
    const view5 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posP.id },
    });
    try {
      await view5.waitFor(() =>
        view5.text().includes("JD mới bản 2 từ người khác"),
      );
      view5
        .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
        .props.onClick();
      await view5.flush();
      view5
        .find(
          (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
        )
        .props.onClick();
      await view5.flush();
      assert.equal(draftStore(session).get(scopeKey)?.dirty, false);
    } finally {
      view5.unmount();
    }

    jdMode = "503";
    const view6 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view6.waitFor(() => view6.text().includes("Tạm mất kết nối JD."));
      assert.equal(view6.text().includes("Có nội dung chưa lưu."), false);
      view6
        .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
        .props.onClick();
      await view6.flush();
      view6
        .find(
          (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
        )
        .props.onClick();
      await view6.flush();
      view6
        .find((n) => n.type === "textarea" && n.props?.rows === 5)
        .props.onChange({ target: { value: "JD mới bản 2 đã sửa sau 503" } });
      await view6.flush();
      assert.ok(view6.text().includes("Có nội dung chưa lưu."));
      assert.equal(draftStore(session).get(scopeKey)?.dirty, true);
    } finally {
      view6.unmount();
      session.clear();
    }
  }

  // 2. Source prefilled via 'Soạn bản nguồn mới' stays dirty=false across 503 remount and flips dirty=true when edited.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const scopeKey = JSON.stringify([staffAuthorityKey(session), "comp-1"]);
    const pos = {
      ...SAMPLE_POSITION,
      id: "pos-v9-src",
      revision: 2,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    let failSources = false;

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: pos };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [SAMPLE_JD], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          if (failSources) {
            return {
              response: { ok: false, status: 503 },
              error: { code: "UNAVAILABLE", message: "Tạm lỗi nguồn." },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { items: [SAMPLE_SOURCE], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
    });

    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos.id },
    });
    try {
      await view1.waitFor(
        () =>
          view1.find(
            (n) => n.type === "button" && n.text() === "Soạn bản nguồn mới",
          ) !== null,
      );
      view1
        .find((n) => n.type === "button" && n.text() === "Soạn bản nguồn mới")
        .props.onClick();
      await view1.flush();
      assert.equal(view1.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(draftStore(session).get(scopeKey)?.dirty, false);
    } finally {
      view1.unmount();
    }

    failSources = true;
    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view2.waitFor(() => view2.text().includes("Tạm lỗi nguồn."));
      assert.equal(view2.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(draftStore(session).get(scopeKey)?.dirty, false);

      const sourcesSection = view2.find(
        (n) => n.props?.["aria-label"] === "Nguồn tham khảo của vị trí",
      );
      const titleBox = sourcesSection?.find(
        (n) => n.type === "textarea" && String(n.props?.id).endsWith("-title"),
      );
      assert.ok(titleBox);
      titleBox.props.onChange({ target: { value: "Tên nguồn mới đã sửa" } });
      await view2.flush();
      assert.ok(view2.text().includes("Có nội dung chưa lưu."));
      assert.equal(draftStore(session).get(scopeKey)?.dirty, true);
    } finally {
      view2.unmount();
      session.clear();
    }
  }
});

test("2/ai-3: applyAiDraft drops stale quality when policy.precedence or sources are filled, and respects user deselecting all sources in RubricAssistant", async (t) => {
  const { usePositionDraft: HarnessUsePositionDraft } = loadTsxModule(
    "apps/desktop/src/positions/use-position-draft.ts",
  );
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // 1 & 2b: applyAiDraft drops stale POLICY_PRECEDENCE_MISSING and SOURCE_REFERENCE_REQUIRED after fixing the definition.
  {
    const { session } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const src1 = { ...SAMPLE_SOURCE, id: "src-ai-1", version: 1 };
    const src2 = { ...SAMPLE_SOURCE, id: "src-ai-2", version: 2 };
    let state = null;
    function Probe() {
      state = HarnessUsePositionDraft({
        session,
        authority: "auth-ai-3",
        scopeKey: "scope-ai-3",
        store: new Map(),
        initial: undefined,
        selected: SAMPLE_POSITION.id,
        position: SAMPLE_POSITION,
        jds: [SAMPLE_JD],
        sources: [src1, src2],
        rubrics: [],
        bounds: SAMPLE_BOUNDS,
      });
      return null;
    }
    const view = mount(Probe, {});
    const prevConfirm = globalThis.window.confirm;
    globalThis.window.confirm = () => true;
    try {
      const legacyPolicyDef = {
        ...structuredClone(SAMPLE_DEFINITION),
        declared_engine: { ...DEFAULT_ENGINE },
        policy: { ...structuredClone(DEFAULT_POLICY), precedence: null },
      };
      assert.equal(
        state.applyAiDraft(legacyPolicyDef, {
          prompt_version: "rd-v1",
          turn: 1,
          definition: legacyPolicyDef,
          notes_vi: "",
          quality: {
            weight_total: "100",
            approval_ready: false,
            execution_ready: false,
            issues: [
              {
                id: "POLICY_PRECEDENCE_MISSING",
                code: "POLICY_PRECEDENCE_MISSING",
                criterion_key: null,
                field: "policy",
                severity: "error",
                message: "Thiếu thứ tự áp dụng chính sách.",
              },
            ],
          },
        }),
        true,
      );
      await view.flush();
      assert.equal(
        state.definition.policy?.precedence,
        DEFAULT_POLICY.precedence,
      );
      assert.equal(state.report, null);

      const unsourcedDef = {
        ...structuredClone(SAMPLE_DEFINITION),
        declared_engine: { ...DEFAULT_ENGINE },
        policy: structuredClone(DEFAULT_POLICY),
        criteria: SAMPLE_DEFINITION.criteria.map((c) => ({
          ...c,
          source_ids: [],
        })),
      };
      assert.equal(
        state.applyAiDraft(unsourcedDef, {
          prompt_version: "rd-v1",
          turn: 1,
          definition: unsourcedDef,
          notes_vi: "",
          quality: {
            weight_total: "100",
            approval_ready: false,
            execution_ready: false,
            issues: [
              {
                id: "SOURCE_REFERENCE_REQUIRED:python_backend",
                code: "SOURCE_REFERENCE_REQUIRED",
                criterion_key: "python_backend",
                field: "criteria",
                severity: "error",
                message: "Chọn ít nhất một nguồn đã duyệt.",
              },
            ],
          },
        }),
        true,
      );
      await view.flush();
      assert.deepEqual(state.definition.criteria[0].source_ids, [
        src1.id,
        src2.id,
      ]);
      assert.equal(state.report, null);
    } finally {
      if (prevConfirm === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm;
      view.unmount();
      session.clear();
    }
  }

  // 2a: User explicitly unchecks both approved sources in RubricAssistant -> applyAiDraft keeps source_ids: [] (does not re-attach).
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const src1 = {
      ...SAMPLE_SOURCE,
      id: "src-ex-1",
      version: 1,
      title: "Nguồn 1",
    };
    const src2 = {
      ...SAMPLE_SOURCE,
      id: "src-ex-2",
      version: 2,
      title: "Nguồn 2",
    };
    const pos = {
      ...SAMPLE_POSITION,
      id: "pos-ai-3",
      revision: 2,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    const unsourcedDraft = {
      ...structuredClone(SAMPLE_DEFINITION),
      declared_engine: { ...DEFAULT_ENGINE },
      policy: structuredClone(DEFAULT_POLICY),
      criteria: SAMPLE_DEFINITION.criteria.map((c) => ({
        ...c,
        source_ids: [],
      })),
    };
    const postedDraftBodies = [];
    const postedRubrics = [];

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: pos };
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
            data: { items: [src1, src2], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        if (apiPath.endsWith("/rubric-drafts/{draft_id}")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              state: "completed",
              queue_ahead: 0,
              error_code: null,
              message: null,
              result: {
                prompt_version: "rd-v1",
                turn: 1,
                definition: unsourcedDraft,
                notes_vi: "",
                quality: {
                  weight_total: "100",
                  approval_ready: false,
                  execution_ready: false,
                  issues: [
                    {
                      id: "SOURCE_REFERENCE_REQUIRED:python_backend",
                      code: "SOURCE_REFERENCE_REQUIRED",
                      criterion_key: "python_backend",
                      field: "criteria",
                      severity: "error",
                      message: "Chọn ít nhất một nguồn đã duyệt.",
                    },
                  ],
                },
              },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/rubric-drafts")) {
          postedDraftBodies.push(structuredClone(options.body));
          return {
            response: { ok: true, status: 202 },
            data: { draft_id: "d-ai3" },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          postedRubrics.push(structuredClone(options.body));
          return {
            response: { ok: true, status: 201 },
            data: {
              position_revision: 3,
              rubric: {
                ...SAMPLE_RUBRIC,
                id: "rub-ai3",
                status: "draft",
                definition: options.body.definition,
              },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const origSetTimeout = globalThis.window.setTimeout;
    globalThis.window.setTimeout = (fn, ms, ...args) =>
      origSetTimeout(fn, ms === 3000 ? 5 : ms, ...args);
    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos.id },
    });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.props?.role === "checkbox" &&
              String(n.props.id).endsWith("-src-src-ex-1"),
          ) !== null &&
          view.find(
            (n) => n.type === "button" && n.text().includes("Để AI soạn"),
          )?.props.disabled === false,
      );
      view
        .find(
          (n) =>
            n.props?.role === "checkbox" &&
            String(n.props.id).endsWith("-src-src-ex-1"),
        )
        .props.onClick();
      view
        .find(
          (n) =>
            n.props?.role === "checkbox" &&
            String(n.props.id).endsWith("-src-src-ex-2"),
        )
        .props.onClick();
      await view.flush();

      view
        .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          postedDraftBodies.length === 1 &&
          view.find(
            (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
          ) !== null,
      );
      assert.deepEqual(postedDraftBodies[0].source_ids, []);

      view
        .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
        .props.onClick();
      await view.flush();
      await view.waitFor(() => postedRubrics.length === 1);
      assert.deepEqual(postedRubrics[0].definition.criteria[0].source_ids, []);
    } finally {
      globalThis.window.setTimeout = origSetTimeout;
      view.unmount();
      session.clear();
    }
  }
});

test("2/hanhtrinh-8: saving a draft JD v2 clears pendingSourceRetry so it never records an approved source claiming draft JD v2 is approved", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { keepPendingSourceRetry, pendingSourceRetry } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );
  const { createQuickCreateCheckpoint } = loadTsxModule(
    "apps/desktop/src/positions/quick-create-validation.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const jd1 = {
    ...SAMPLE_JD,
    id: "jd-h8-1",
    position_id: "pos-h8",
    version: 1,
    status: "approved",
    content: "JD bản 1 đã duyệt",
  };
  let pos = {
    ...SAMPLE_POSITION,
    id: "pos-h8",
    revision: 2,
    current_jd_id: jd1.id,
    readiness: {
      ...SAMPLE_POSITION.readiness,
      authored_requirements: "approved",
      rubric_id: null,
    },
  };
  let savedJds = [jd1];
  const postedSources = [];

  keepPendingSourceRetry(
    session,
    staffAuthorityKey(session),
    "comp-1",
    pos.id,
    {
      message: "Máy chủ tạm bận.",
      checkpoint: {
        ...createQuickCreateCheckpoint(),
        companyId: "comp-1",
        positionId: pos.id,
        positionRevision: 2,
        jdId: jd1.id,
        jdVersion: 1,
        jdSource: jd1.source,
        jdSaved: true,
      },
      input: {
        companyMode: "existing",
        existingCompanyId: "comp-1",
        existingCompanyName: "Công ty Mẫu",
        newCompanyName: "",
        newCompanyLocation: "",
        title: pos.title,
        jdContent: jd1.content,
        jdSource: jd1.source,
        jdUsageRight: "Chỉ dùng nội bộ.",
        referenceDate: "",
      },
    },
  );

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [pos] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: pos };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: savedJds, next_after_version: null },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/jd-versions")) {
        const jd2 = {
          ...jd1,
          id: "jd-h8-2",
          version: 2,
          status: options.body.status,
          content: options.body.content,
          previous_jd_id: options.body.previous_jd_id,
        };
        savedJds = [...savedJds, jd2];
        pos = {
          ...pos,
          revision: 3,
          current_jd_id: jd2.id,
          readiness: {
            ...pos.readiness,
            authored_requirements: jd2.status,
          },
        };
        return {
          response: { ok: true, status: 201 },
          data: { jd: jd2, position: pos },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        postedSources.push(structuredClone(options.body));
        return {
          response: { ok: true, status: 201 },
          data: { source: SAMPLE_SOURCE, position_revision: 4 },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: pos.id },
  });
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Thử lại ghi nguồn",
        )?.props.disabled === false,
    );

    view
      .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
      .props.onClick();
    await view.flush();
    view
      .find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      )
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "textarea" && n.props?.rows === 5)
      .props.onChange({ target: { value: "JD bản 2 chưa duyệt" } });
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text() === "Lưu nháp JD")
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("JD bản 2 chưa duyệt") &&
        view.find(
          (n) => n.type === "button" && n.text() === "Thử lại ghi nguồn",
        ) === null,
    );
    assert.equal(pendingSourceRetry(session, "comp-1", pos.id), null);
    assert.equal(postedSources.length, 0);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("2/hanhtrinh-10: remounting with a completed AI draft waits for rubrics and sources to load before auto-applying so previous_id and sources are preserved", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const {
    blankDefinition: harnessBlankDefinition,
    draftStore,
    keepAssistantConversation,
  } = loadTsxModule("apps/desktop/src/positions/workspace-store.ts");
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const authority = staffAuthorityKey(session);
  const scopeKey = JSON.stringify([authority, "comp-1"]);
  const pos = {
    ...SAMPLE_POSITION,
    id: "pos-h10",
    revision: 3,
    current_jd_id: SAMPLE_JD.id,
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: "rub-h10-1" },
  };
  const rub1 = {
    ...SAMPLE_RUBRIC,
    id: "rub-h10-1",
    position_id: pos.id,
    version: 1,
  };
  const src1 = {
    ...SAMPLE_SOURCE,
    id: "src-h10-1",
    position_id: pos.id,
    status: "approved",
  };
  const unsourcedAiDef = {
    ...structuredClone(SAMPLE_DEFINITION),
    declared_engine: { ...DEFAULT_ENGINE },
    policy: structuredClone(DEFAULT_POLICY),
    criteria: SAMPLE_DEFINITION.criteria.map((c) => ({ ...c, source_ids: [] })),
  };

  // Seed draftStore & waiting assistant conversation as if returning to this position.
  draftStore(session).set(scopeKey, {
    authority,
    ticket: session.ticket(),
    selected: pos.id,
    position: pos,
    dirty: false,
    dirtyAreas: {
      title: false,
      jd: false,
      source: false,
      jdSource: false,
      rubric: false,
    },
    title: "",
    jdContent: "",
    jdSource: "",
    referenceDate: "",
    jdStart: null,
    sourceDraft: { title: "", content: "", provenance: "", license: "" },
    sourceBase: null,
    sourceStart: null,
    jdSourceDraft: null,
    definition: harnessBlankDefinition(),
    definitionBase: null,
    definitionStart: null,
    cutoffs: null,
    copiedFromJd: null,
    rubricFormSerial: 0,
    report: null,
    reviewed: [],
    rubricEditor: false,
    aiDraft: null,
    reused: null,
    conflict: false,
  });
  keepAssistantConversation(session, authority, "comp-1", pos.id, {
    conversationJdId: SAMPLE_JD.id,
    turns: [
      {
        requirement: "Soạn bộ tiêu chí mới",
        draftId: "d-h10-fast",
        state: null,
        error: null,
        applied: false,
      },
    ],
  });

  let draftPolls = 0;
  let releaseRubrics = null;
  let releaseSources = null;
  const postedRubrics = [];

  session.client = () => ({
    GET: (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [pos] },
        });
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: pos,
        });
      }
      if (apiPath.endsWith("/jd-versions")) {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: { items: [SAMPLE_JD], next_after_version: null },
        });
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return new Promise((resolve) => {
          releaseSources = () =>
            resolve({
              response: { ok: true, status: 200 },
              data: { items: [src1], next_after_version: null },
            });
        });
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        return new Promise((resolve) => {
          releaseRubrics = () =>
            resolve({
              response: { ok: true, status: 200 },
              data: {
                items: [rub1],
                next_after_version: null,
                bounds: SAMPLE_BOUNDS,
              },
            });
        });
      }
      if (apiPath.endsWith("/rubric-drafts/{draft_id}")) {
        draftPolls += 1;
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            state: "completed",
            queue_ahead: 0,
            error_code: null,
            message: null,
            result: {
              prompt_version: "rd-v1",
              turn: 1,
              definition: unsourcedAiDef,
              notes_vi: "",
              quality: { weight_total: "100", issues: [] },
            },
          },
        });
      }
      return Promise.resolve({
        response: { ok: false, status: 404 },
        error: {},
      });
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/rubric-definitions")) {
        postedRubrics.push(structuredClone(options.body));
        return {
          response: { ok: true, status: 201 },
          data: {
            position_revision: 4,
            rubric: {
              ...rub1,
              id: "rub-h10-2",
              version: 2,
              status: "draft",
              previous_id: options.body.previous_id,
              definition: options.body.definition,
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
  });
  try {
    await view.waitFor(
      () => releaseRubrics !== null && releaseSources !== null,
    );
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(
      draftPolls,
      0,
      "must not poll or auto-apply while position detail bundle is still loading (disabled=true)",
    );

    releaseRubrics();
    releaseSources();
    await view.flush();
    await view.waitFor(
      () =>
        draftPolls >= 1 &&
        view.find(
          (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
        )?.props.disabled === false,
    );

    view
      .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
      .props.onClick();
    await view.flush();
    await view.waitFor(() => postedRubrics.length === 1);
    assert.equal(postedRubrics[0].previous_id, rub1.id);
    assert.deepEqual(postedRubrics[0].definition.criteria[0].source_ids, [
      src1.id,
    ]);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("2r2/1: untouched prefilled JD 1 syncs to server JD 2 on reload while rubric is dirty, and jdAtStart is bound to jdId", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { usePositionDraft: HarnessUsePositionDraft } = loadTsxModule(
    "apps/desktop/src/positions/use-position-draft.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // 1. Workspace flow: dirty rubric + untouched draft JD 1 -> server moves to JD 2 -> reload + reapply shows JD 2.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const jd1 = {
      ...SAMPLE_JD,
      id: "jd-r2-1",
      position_id: "pos-r2-1",
      version: 1,
      status: "draft",
      content: "JD nháp bản 1 ban đầu",
    };
    const jd2 = {
      ...SAMPLE_JD,
      id: "jd-r2-2",
      position_id: "pos-r2-1",
      version: 2,
      status: "approved",
      content: "JD đã duyệt bản 2 từ người khác",
    };
    let currentPos = {
      ...SAMPLE_POSITION,
      id: "pos-r2-1",
      revision: 2,
      current_jd_id: jd1.id,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "draft",
        rubric_id: null,
      },
    };
    let savedJds = [jd1];
    const postedJds = [];

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [currentPos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: currentPos };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: savedJds, next_after_version: null },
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
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/jd-versions")) {
          postedJds.push(structuredClone(options.body));
          const nextJd = {
            ...jd2,
            id: "jd-r2-3",
            version: 3,
            content: options.body.content,
            status: options.body.status,
            previous_jd_id: options.body.previous_jd_id,
          };
          savedJds = [...savedJds, nextJd];
          currentPos = {
            ...currentPos,
            revision: currentPos.revision + 1,
            current_jd_id: nextJd.id,
          };
          return {
            response: { ok: true, status: 201 },
            data: { jd: nextJd, position: currentPos },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: currentPos.id },
    });
    const jdTextarea = () =>
      view.find((n) => n.type === "textarea" && n.props?.rows === 5);
    try {
      await view.waitFor(
        () =>
          jdTextarea()?.props.value === "JD nháp bản 1 ban đầu" &&
          view.find(
            (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
          )?.props.disabled === false,
      );

      // Make ONLY the rubric dirty; leave JD 1 untouched.
      view
        .find((n) => n.props?.role === "tab" && n.text() === "Tiêu chí")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
        )
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
        .props.onClick();
      await view.flush();
      assert.ok(view.text().includes("Có nội dung chưa lưu."));

      // Server moves to approved JD 2 (revision 3); reload raises conflict for rubric AND refreshes JD box to JD 2.
      savedJds = [jd1, jd2];
      currentPos = {
        ...currentPos,
        revision: 3,
        current_jd_id: jd2.id,
        readiness: {
          ...currentPos.readiness,
          authored_requirements: "approved",
        },
      };
      view
        .find(
          (n) =>
            n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.text().includes("Dữ liệu đã thay đổi") &&
          view.find(
            (n) => n.type === "button" && n.text() === "Áp dụng lại",
          ) !== null,
      );

      view
        .find((n) => n.type === "button" && n.text() === "Áp dụng lại")
        .props.onClick();
      await view.flush();

      assert.equal(
        jdTextarea()?.props.value,
        "JD đã duyệt bản 2 từ người khác",
      );
      view
        .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
        .props.onClick();
      await view.flush();
      await view.waitFor(() => postedJds.length === 1);
      assert.equal(postedJds[0].content, "JD đã duyệt bản 2 từ người khác");
      assert.equal(postedJds[0].previous_jd_id, jd2.id);
      assert.equal(postedJds[0].expected_revision, 3);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 2. Unit check: jdAtStart is bound to jdStart.jdId === position.current_jd_id.
  {
    const { session } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const jd1 = { ...SAMPLE_JD, id: "jd-u1", content: "Nội dung JD 1" };
    const jd2 = { ...SAMPLE_JD, id: "jd-u2", content: "Nội dung JD 2" };
    let latest = null;
    function Probe({ pos, jds }) {
      latest = HarnessUsePositionDraft({
        session,
        authority: "auth-u1",
        scopeKey: "scope-r2-1",
        store: new Map(),
        initial: undefined,
        selected: pos.id,
        position: pos,
        jds,
        sources: [],
        rubrics: [],
      });
      return null;
    }
    const pos1 = { ...SAMPLE_POSITION, current_jd_id: jd1.id };
    const view = mount(Probe, { pos: pos1, jds: [jd1] });
    try {
      latest.useJd(jd1);
      await view.flush();
      assert.equal(latest.jdDirty, false);

      view.rerender({
        pos: { ...pos1, current_jd_id: jd2.id },
        jds: [jd1, jd2],
      });
      await view.flush();
      assert.equal(
        latest.jdDirty,
        true,
        "jdStart for jd-u1 must not mark old text clean when current_jd_id moved to jd-u2",
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("2r2/2: text typed after a 503 first load triggers conflict on reload and leave confirmation on opening Q", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const jd1 = {
    ...SAMPLE_JD,
    id: "jd-r22-1",
    position_id: "pos-r22-p",
    version: 1,
    status: "draft",
    content: "JD bản 1 chưa sửa",
  };
  const jd2 = {
    ...SAMPLE_JD,
    id: "jd-r22-2",
    position_id: "pos-r22-p",
    version: 2,
    status: "approved",
    content: "JD bản 2 trên máy chủ",
  };
  let posP = {
    ...SAMPLE_POSITION,
    id: "pos-r22-p",
    title: "Vị trí P",
    revision: 2,
    current_jd_id: jd1.id,
    readiness: {
      ...SAMPLE_POSITION.readiness,
      authored_requirements: "draft",
      rubric_id: null,
    },
  };
  const posQ = {
    ...SAMPLE_POSITION,
    id: "pos-r22-q",
    title: "Vị trí Q",
    revision: 1,
    current_jd_id: null,
    readiness: {
      ...SAMPLE_POSITION.readiness,
      authored_requirements: "absent",
      rubric_id: null,
    },
  };
  let savedJds = [jd1];
  let jdMode = "ok";

  session.client = () => ({
    GET: async (apiPath, options = {}) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [posP, posQ] },
        };
      }
      const pid = options.params?.path?.position_id;
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: pid === posP.id ? posP : posQ,
        };
      }
      if (apiPath.endsWith("/jd-versions")) {
        if (pid === posP.id && jdMode === "503") {
          return {
            response: { ok: false, status: 503 },
            error: { code: "UNAVAILABLE", message: "Tạm mất kết nối JD." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: pid === posP.id ? savedJds : [],
            next_after_version: null,
          },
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
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
  });

  // Seed clean snapshot with untouched prefilled JD 1 (dirty: false).
  const seed = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    openRequest: { companyId: "comp-1", positionId: posP.id },
  });
  try {
    await seed.waitFor(
      () =>
        seed.find((n) => n.type === "textarea" && n.props?.rows === 5)?.props
          .value === "JD bản 1 chưa sửa",
    );
  } finally {
    seed.unmount();
  }

  // Case 1: remount -> 503 -> type -> server moves to JD 2 -> reload must raise conflict and keep typed text.
  jdMode = "503";
  const view1 = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
  });
  try {
    await view1.waitFor(() => view1.text().includes("Tạm mất kết nối JD."));
    const box = () =>
      view1.find((n) => n.type === "textarea" && n.props?.rows === 5);
    box().props.onChange({ target: { value: "JD đã gõ sau 503" } });
    await view1.flush();
    assert.ok(view1.text().includes("Có nội dung chưa lưu."));

    // Case 2 (while still mounted after 503 + typing): opening Q via openRequest must ask confirmation.
    const prevConfirm = globalThis.window.confirm;
    let confirmCalls = 0;
    globalThis.window.confirm = () => {
      confirmCalls += 1;
      return false;
    };
    try {
      view1.rerender({
        session,
        access,
        companyId: "comp-1",
        archived: false,
        openRequest: { companyId: "comp-1", positionId: posQ.id },
      });
      await view1.flush();
      assert.equal(confirmCalls, 1);
      assert.equal(box()?.props.value, "JD đã gõ sau 503");
    } finally {
      if (prevConfirm === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm;
    }

    // Reload with server at JD 2 (revision 3): conflict must be raised and typed text kept.
    savedJds = [jd1, jd2];
    posP = {
      ...posP,
      revision: 3,
      current_jd_id: jd2.id,
      readiness: { ...posP.readiness, authored_requirements: "approved" },
    };
    jdMode = "ok";
    view1
      .find(
        (n) =>
          n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
      )
      .props.onClick();
    await view1.flush();
    await view1.waitFor(
      () =>
        view1.text().includes("Dữ liệu đã thay đổi") &&
        view1.find((n) => n.type === "button" && n.text() === "Áp dụng lại") !==
          null,
    );
    assert.equal(box()?.props.value, "JD đã gõ sau 503");
  } finally {
    view1.unmount();
    session.clear();
  }
});

test("2r2/3: waiting AI draft does not poll or auto-apply after a 503 detail load, and applies cleanly once reloaded", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const {
    blankDefinition: harnessBlankDefinition,
    draftStore,
    keepAssistantConversation,
  } = loadTsxModule("apps/desktop/src/positions/workspace-store.ts");
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const authority = staffAuthorityKey(session);
  const scopeKey = JSON.stringify([authority, "comp-1"]);
  const pos = {
    ...SAMPLE_POSITION,
    id: "pos-r23",
    revision: 3,
    current_jd_id: SAMPLE_JD.id,
    readiness: { ...SAMPLE_POSITION.readiness, rubric_id: "rub-r23-1" },
  };
  const rub1 = {
    ...SAMPLE_RUBRIC,
    id: "rub-r23-1",
    position_id: pos.id,
    version: 1,
  };
  const src1 = {
    ...SAMPLE_SOURCE,
    id: "src-r23-1",
    position_id: pos.id,
    status: "approved",
  };
  const unsourcedAiDef = {
    ...structuredClone(SAMPLE_DEFINITION),
    declared_engine: { ...DEFAULT_ENGINE },
    policy: structuredClone(DEFAULT_POLICY),
    criteria: SAMPLE_DEFINITION.criteria.map((c) => ({ ...c, source_ids: [] })),
  };

  draftStore(session).set(scopeKey, {
    authority,
    ticket: session.ticket(),
    selected: pos.id,
    position: pos,
    dirty: false,
    dirtyAreas: {
      title: false,
      jd: false,
      source: false,
      jdSource: false,
      rubric: false,
    },
    title: "",
    jdContent: "",
    jdSource: "",
    referenceDate: "",
    jdStart: null,
    sourceDraft: { title: "", content: "", provenance: "", license: "" },
    sourceBase: null,
    sourceStart: null,
    jdSourceDraft: null,
    definition: harnessBlankDefinition(),
    definitionBase: null,
    definitionStart: null,
    cutoffs: null,
    copiedFromJd: null,
    rubricFormSerial: 0,
    report: null,
    reviewed: [],
    rubricEditor: false,
    aiDraft: null,
    reused: null,
    conflict: false,
  });
  keepAssistantConversation(session, authority, "comp-1", pos.id, {
    conversationJdId: SAMPLE_JD.id,
    turns: [
      {
        requirement: "Soạn bộ tiêu chí mới",
        draftId: "d-r23-503",
        state: null,
        error: null,
        applied: false,
      },
    ],
  });

  let failRubrics = true;
  let draftPolls = 0;
  const postedRubrics = [];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [pos] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: pos };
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
          data: { items: [src1], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        if (failRubrics) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "UNAVAILABLE", message: "Tạm lỗi bộ tiêu chí." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [rub1],
            next_after_version: null,
            bounds: SAMPLE_BOUNDS,
          },
        };
      }
      if (apiPath.endsWith("/rubric-drafts/{draft_id}")) {
        draftPolls += 1;
        return {
          response: { ok: true, status: 200 },
          data: {
            state: "completed",
            queue_ahead: 0,
            error_code: null,
            message: null,
            result: {
              prompt_version: "rd-v1",
              turn: 1,
              definition: unsourcedAiDef,
              notes_vi: "",
              quality: { weight_total: "100", issues: [] },
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/rubric-definitions")) {
        postedRubrics.push(structuredClone(options.body));
        return {
          response: { ok: true, status: 201 },
          data: {
            position_revision: 4,
            rubric: {
              ...rub1,
              id: "rub-r23-2",
              version: 2,
              status: "draft",
              previous_id: options.body.previous_id,
              definition: options.body.definition,
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
  });
  try {
    await view.waitFor(() => view.text().includes("Tạm lỗi bộ tiêu chí."));
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      draftPolls,
      0,
      "must not poll or auto-apply after a failed 503 detail load",
    );
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
      ),
      null,
    );

    failRubrics = false;
    view
      .find(
        (n) =>
          n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
      )
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        draftPolls >= 1 &&
        view.find(
          (n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí",
        )?.props.disabled === false,
    );

    view
      .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
      .props.onClick();
    await view.flush();
    await view.waitFor(() => postedRubrics.length === 1);
    assert.equal(postedRubrics[0].previous_id, rub1.id);
    assert.deepEqual(postedRubrics[0].definition.criteria[0].source_ids, [
      src1.id,
    ]);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("2r2/4+14: jdSourceDraft clears on any approved source save and keeps staff-edited license when JD changes", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { draftStore } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // Part A: editing license in RubricSourceFromJd then approving a source via Nguồn tham khảo clears jdSourceDraft.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const scopeKey = JSON.stringify([staffAuthorityKey(session), "comp-1"]);
    const jd1 = {
      ...SAMPLE_JD,
      id: "jd-r24a-1",
      position_id: "pos-r24a",
      version: 1,
      status: "approved",
    };
    let posA = {
      ...SAMPLE_POSITION,
      id: "pos-r24a",
      title: "Vị trí 4A",
      revision: 2,
      current_jd_id: jd1.id,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    const posB = {
      ...SAMPLE_POSITION,
      id: "pos-r24b",
      title: "Vị trí 4B",
      revision: 1,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "absent",
        rubric_id: null,
      },
    };
    let savedSources = [];
    let failSources = false;

    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [posA, posB] },
          };
        }
        const pid = options.params?.path?.position_id;
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: pid === posA.id ? posA : posB,
          };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: pid === posA.id ? [jd1] : [],
              next_after_version: null,
            },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          if (pid === posA.id && failSources) {
            return {
              response: { ok: false, status: 503 },
              error: { code: "UNAVAILABLE", message: "Tạm lỗi nguồn." },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              items: pid === posA.id ? savedSources : [],
              next_after_version: null,
            },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/job-source-versions")) {
          const created = {
            ...SAMPLE_SOURCE,
            id: "src-manual-approved",
            position_id: posA.id,
            status: options.body.status,
            ...options.body,
          };
          savedSources = [created];
          posA = { ...posA, revision: posA.revision + 1 };
          return {
            response: { ok: true, status: 201 },
            data: { source: created, position_revision: posA.revision },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posA.id },
    });
    try {
      const c5License = () =>
        view1
          .find(
            (n) =>
              n.type === "fieldset" &&
              n.text().includes("Dùng JD đã duyệt làm nguồn"),
          )
          ?.find(
            (n) =>
              n.type === "textarea" && String(n.props?.id).endsWith("-license"),
          ) ?? null;
      await view1.waitFor(() => c5License() !== null);
      c5License().props.onChange({ target: { value: "Quyền gõ nháp." } });
      await view1.flush();
      assert.ok(view1.text().includes("Có nội dung chưa lưu."));

      // Approve a source through Nguồn tham khảo instead of RubricSourceFromJd.
      const sourcesSection = view1.find(
        (n) => n.props?.["aria-label"] === "Nguồn tham khảo của vị trí",
      );
      for (const [suffix, val] of [
        ["-title", "Nguồn tay"],
        ["-content", "Nội dung nguồn tay"],
        ["-provenance", "Nội bộ"],
        ["-license", "Giấy phép nội bộ"],
      ]) {
        sourcesSection
          .find(
            (n) =>
              n.type === "textarea" && String(n.props?.id).endsWith(suffix),
          )
          .props.onChange({ target: { value: val } });
      }
      await view1.flush();
      sourcesSection
        .find((n) => n.type === "button" && n.text() === "Duyệt nguồn mới")
        .props.onClick();
      await view1.flush();
      await view1.waitFor(
        () => view1.text().includes("Đã duyệt nguồn.") && c5License() === null,
      );
      assert.equal(view1.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(draftStore(session).get(scopeKey)?.jdSourceDraft, null);
    } finally {
      view1.unmount();
    }

    // Remount into 503: no false dirty badge and opening posB asks no confirmation.
    failSources = true;
    const prevConfirm = globalThis.window.confirm;
    let confirmCalls = 0;
    globalThis.window.confirm = () => {
      confirmCalls += 1;
      return true;
    };
    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view2.waitFor(() => view2.text().includes("Tạm lỗi nguồn."));
      assert.equal(view2.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(draftStore(session).get(scopeKey)?.dirty, false);

      view2.rerender({
        session,
        access,
        companyId: "comp-1",
        archived: false,
        openRequest: { companyId: "comp-1", positionId: posB.id },
      });
      await view2.flush();
      await view2.waitFor(
        () =>
          view2
            .find(
              (n) =>
                n.type === "h2" && "data-position-detail-heading" in n.props,
            )
            ?.text() === "Vị trí 4B",
      );
      assert.equal(confirmCalls, 0);
    } finally {
      if (prevConfirm === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm;
      view2.unmount();
      session.clear();
    }
  }

  // Part B: editing license in RubricSourceFromJd then approving JD 2 keeps license and refreshes JD 2 fields.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const jd1 = {
      ...SAMPLE_JD,
      id: "jd-r24b-1",
      position_id: "pos-r24-jd",
      version: 1,
      status: "approved",
      content: "JD bản 1",
      source: "Phòng Kỹ thuật",
    };
    let pos = {
      ...SAMPLE_POSITION,
      id: "pos-r24-jd",
      revision: 2,
      current_jd_id: jd1.id,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    let savedJds = [jd1];
    let savedSources = [];
    const postedSources = [];

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: pos };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: savedJds, next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: savedSources, next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/jd-versions")) {
          const jd2 = {
            ...jd1,
            id: "jd-r24b-2",
            version: 2,
            status: options.body.status,
            content: options.body.content,
            source: options.body.source,
            previous_jd_id: options.body.previous_jd_id,
          };
          savedJds = [...savedJds, jd2];
          pos = {
            ...pos,
            revision: pos.revision + 1,
            current_jd_id: jd2.id,
          };
          return {
            response: { ok: true, status: 201 },
            data: { jd: jd2, position: pos },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          postedSources.push(structuredClone(options.body));
          const created = {
            ...SAMPLE_SOURCE,
            id: "src-r24b",
            position_id: pos.id,
            status: "approved",
            ...options.body,
          };
          savedSources = [created];
          pos = { ...pos, revision: pos.revision + 1 };
          return {
            response: { ok: true, status: 201 },
            data: { source: created, position_revision: pos.revision },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const customLicense = "Chỉ dùng nội bộ cho vòng tuyển quý 2.";
    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos.id },
    });
    const c5Field = (suffix) =>
      view
        .find(
          (n) =>
            n.type === "fieldset" &&
            n.text().includes("Dùng JD đã duyệt làm nguồn"),
        )
        ?.find(
          (n) => n.type === "textarea" && String(n.props?.id).endsWith(suffix),
        ) ?? null;
    try {
      await view.waitFor(() => c5Field("-license") !== null);
      c5Field("-license").props.onChange({ target: { value: customLicense } });
      await view.flush();

      // Approve JD 2 with a new source provenance.
      view
        .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
        )
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "textarea" && n.props?.rows === 5)
        .props.onChange({ target: { value: "JD bản 2 mới cập nhật" } });
      view
        .find(
          (n) => n.type === "input" && String(n.props?.id).endsWith("-source"),
        )
        .props.onChange({ target: { value: "Ban Giám đốc" } });
      await view.flush();
      view
        .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          c5Field("-title")?.props.value === "JD bản 2" &&
          view.find(
            (n) =>
              n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
          )?.props.disabled === false,
      );

      assert.ok(c5Field("-content")?.props.value.includes("bản 2"));
      assert.equal(c5Field("-provenance")?.props.value, "Ban Giám đốc");
      assert.equal(c5Field("-license")?.props.value, customLicense);
      assert.ok(view.text().includes("Có nội dung chưa lưu."));

      view
        .find(
          (n) =>
            n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(() => postedSources.length === 1);
      assert.equal(postedSources[0].title, "JD bản 2");
      assert.equal(postedSources[0].provenance, "Ban Giám đốc");
      assert.equal(postedSources[0].license, customLicense);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("2r2/5+13: definitive failures while unmounted show once on returning to that position (with quality), clear on logout, and keep command slot free", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  function setupScenario({ jdStatus = "draft" } = {}) {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const jdA = {
      ...SAMPLE_JD,
      id: "jd-r25-a",
      position_id: "pos-r25-a",
      version: 1,
      status: jdStatus,
      content: "JD nháp vị trí 5A",
    };
    const posA = {
      ...SAMPLE_POSITION,
      id: "pos-r25-a",
      title: "Vị trí 5A",
      revision: 2,
      current_jd_id: jdA.id,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: jdStatus,
        rubric_id: null,
      },
    };
    const posB = {
      ...SAMPLE_POSITION,
      id: "pos-r25-b",
      title: "Vị trí 5B",
      revision: 1,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "absent",
        rubric_id: null,
      },
    };
    const deferredPosts = [];

    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [posA, posB] },
          };
        }
        const pid = options.params?.path?.position_id;
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: pid === posA.id ? posA : posB,
          };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: pid === posA.id ? [jdA] : [],
              next_after_version: null,
            },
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
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: (apiPath) => {
        if (
          apiPath.endsWith("/jd-versions") ||
          apiPath.endsWith("/rubric-definitions")
        ) {
          return new Promise((resolve) => {
            deferredPosts.push({ resolve });
          });
        }
        return Promise.resolve({
          response: { ok: false, status: 404 },
          error: {},
        });
      },
    });

    return { session, access, posA, posB, deferredPosts };
  }

  // Part A: untouched draft JD (dirty=false) -> Duyệt JD mới -> unmount -> 403 -> open posB free, return to posA shows 403 once.
  {
    const { session, access, posA, posB, deferredPosts } = setupScenario();
    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posA.id },
    });
    try {
      await view1.waitFor(
        () =>
          view1.find((n) => n.type === "textarea" && n.props?.rows === 5)?.props
            .value === "JD nháp vị trí 5A",
      );
      assert.equal(view1.text().includes("Có nội dung chưa lưu."), false);
      view1
        .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
        .props.onClick();
      await view1.flush();
      await view1.waitFor(() => deferredPosts.length === 1);
    } finally {
      view1.unmount();
    }

    deferredPosts[0].resolve({
      response: { ok: false, status: 403 },
      error: { code: "FORBIDDEN", message: "Không có quyền duyệt JD." },
    });
    await new Promise((r) => setTimeout(r, 0));

    // Opening posB is not refused and does not show posA's error; clicking posA shows it once.
    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posB.id },
    });
    try {
      await view2.waitFor(
        () =>
          view2
            .find(
              (n) =>
                n.type === "h2" && "data-position-detail-heading" in n.props,
            )
            ?.text() === "Vị trí 5B",
      );
      assert.equal(
        view2
          .text()
          .includes("Chưa mở được vị trí vừa chọn vì thao tác trước chưa xong"),
        false,
      );
      assert.equal(view2.text().includes("Không có quyền duyệt JD."), false);

      view2
        .find((n) => n.type === "button" && n.text().includes("Vị trí 5A"))
        .props.onClick();
      await view2.flush();
      await view2.waitFor(() =>
        view2.text().includes("Không có quyền duyệt JD."),
      );
    } finally {
      view2.unmount();
    }

    // Returning to posA a second time must not repeat the already-shown error.
    const view3 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view3.waitFor(() => view3.text().includes("JD nháp vị trí 5A"));
      assert.equal(view3.text().includes("Không có quyền duyệt JD."), false);
    } finally {
      view3.unmount();
      session.clear();
    }
  }

  // Part B: detached 422 rubric refusal preserves both error message and quality report on return.
  {
    const { session, access, posA, deferredPosts } = setupScenario({
      jdStatus: "approved",
    });
    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posA.id },
    });
    try {
      await view1.waitFor(
        () =>
          view1.find(
            (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
          )?.props.disabled === false,
      );
      view1
        .find(
          (n) => n.type === "button" && n.text() === "Tự soạn, không dùng AI",
        )
        .props.onClick();
      await view1.flush();
      view1
        .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
        .props.onClick();
      await view1.flush();
      const approveBtn = view1.find(
        (n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới",
      );
      assert.equal(approveBtn?.props.disabled, false);
      approveBtn.props.onClick();
      await view1.flush();
      await view1.waitFor(() => deferredPosts.length === 1);
    } finally {
      view1.unmount();
    }

    deferredPosts[0].resolve({
      response: { ok: false, status: 422 },
      error: {
        code: "RUBRIC_APPROVAL_INCOMPLETE",
        message: "Chưa đủ điều kiện duyệt.",
        quality: {
          weight_total: "100",
          approval_ready: false,
          execution_ready: false,
          issues: [
            {
              id: "CRITERION_INCOMPLETE:tieu_chi",
              code: "CRITERION_INCOMPLETE",
              criterion_key: "tieu_chi",
              field: "criteria",
              severity: "error",
              message: "Nhập tên và nội dung tiêu chí.",
            },
          ],
        },
      },
    });
    await new Promise((r) => setTimeout(r, 0));

    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view2.waitFor(
        () =>
          view2.text().includes("Chưa duyệt được.") &&
          view2.text().includes("Kết quả kiểm tra") &&
          view2.text().includes("Nhập tên và nội dung tiêu chí."),
      );
    } finally {
      view2.unmount();
    }

    const view3 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view3.waitFor(() => view3.text().includes("Kết quả kiểm tra"));
      assert.equal(view3.text().includes("Chưa duyệt được."), false);
    } finally {
      view3.unmount();
      session.clear();
    }
  }

  // Part C: logging out / switching account clears stored detached failure.
  {
    const { session, access, posA, deferredPosts } = setupScenario();
    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posA.id },
    });
    try {
      await view1.waitFor(
        () =>
          view1.find((n) => n.type === "textarea" && n.props?.rows === 5)?.props
            .value === "JD nháp vị trí 5A",
      );
      view1
        .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
        .props.onClick();
      await view1.flush();
      await view1.waitFor(() => deferredPosts.length === 1);
    } finally {
      view1.unmount();
    }

    deferredPosts[0].resolve({
      response: { ok: false, status: 403 },
      error: { code: "FORBIDDEN", message: "Không có quyền duyệt JD." },
    });
    await new Promise((r) => setTimeout(r, 0));

    const otherIdentity = {
      ...access.identity,
      user_id: "00000000-0000-4000-8000-000000000077",
      session_id: "00000000-0000-4000-8000-000000000077",
      login_name: "other-recruiter",
    };
    session.accept(session.ticket(), {
      token: "synthetic-other-token",
      identity: otherIdentity,
    });
    const otherAccess = { ...access, identity: otherIdentity };

    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access: otherAccess,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posA.id },
    });
    try {
      await view2.waitFor(() => view2.text().includes("JD nháp vị trí 5A"));
      assert.equal(view2.text().includes("Không có quyền duyệt JD."), false);
    } finally {
      view2.unmount();
      session.clear();
    }
  }
});

test("2r2/7: reportAfterEdit is the single rule; ticking a source by hand and correcting weight immediately drop stale errors", async (t) => {
  const { reportAfterEdit } = loadTsxModule(
    "apps/desktop/src/positions/quality.ts",
  );
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // 1. Pure unit tests of reportAfterEdit.
  {
    const base = {
      ...structuredClone(SAMPLE_DEFINITION),
      policy: structuredClone(DEFAULT_POLICY),
      declared_engine: { ...DEFAULT_ENGINE },
      criteria: [
        {
          ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
          key: "python_backend",
          weight: "80",
          source_ids: [],
        },
        {
          ...structuredClone(SAMPLE_DEFINITION.criteria[1]),
          key: "postgres",
          weight: "10",
          source_ids: [],
        },
      ],
    };
    const report = {
      weight_total: "90",
      approval_ready: false,
      execution_ready: false,
      issues: [
        {
          id: "SOURCE_REFERENCE_REQUIRED:python_backend",
          code: "SOURCE_REFERENCE_REQUIRED",
          criterion_key: "python_backend",
          field: "source_ids",
          severity: "error",
          message: "Chọn ít nhất một nguồn đã duyệt cho tiêu chí.",
        },
        {
          id: "SOURCE_REFERENCE_REQUIRED:postgres",
          code: "SOURCE_REFERENCE_REQUIRED",
          criterion_key: "postgres",
          field: "source_ids",
          severity: "error",
          message: "Chọn ít nhất một nguồn đã duyệt cho tiêu chí.",
        },
        {
          id: "WEIGHT_TOTAL_INVALID",
          code: "WEIGHT_TOTAL_INVALID",
          criterion_key: null,
          field: "criteria",
          severity: "error",
          message: "Tổng trọng số phải đúng 100; hệ thống không tự điều chỉnh.",
        },
        {
          id: "SEMANTIC_REVIEW:python_backend",
          code: "SEMANTIC_REVIEW",
          criterion_key: "python_backend",
          field: "criteria",
          severity: "warning",
          message: "Tác giả cần kiểm tra.",
        },
        {
          id: "SEMANTIC_REVIEW:postgres",
          code: "SEMANTIC_REVIEW",
          criterion_key: "postgres",
          field: "criteria",
          severity: "warning",
          message: "Tác giả cần kiểm tra.",
        },
      ],
    };

    assert.equal(reportAfterEdit(report, base, structuredClone(base)), report);

    const withOneSource = structuredClone(base);
    withOneSource.criteria[0].source_ids = ["src-1"];
    const afterSource = reportAfterEdit(report, base, withOneSource);
    assert.deepEqual(
      afterSource?.issues.map((issue) => issue.id),
      [
        "SOURCE_REFERENCE_REQUIRED:postgres",
        "WEIGHT_TOTAL_INVALID",
        "SEMANTIC_REVIEW:python_backend",
        "SEMANTIC_REVIEW:postgres",
      ],
    );

    const withFixedWeight = structuredClone(withOneSource);
    withFixedWeight.criteria[0].weight = "90";
    const afterWeight = reportAfterEdit(
      afterSource,
      withOneSource,
      withFixedWeight,
    );
    assert.deepEqual(
      afterWeight?.issues.map((issue) => issue.id),
      [
        "SOURCE_REFERENCE_REQUIRED:postgres",
        "SEMANTIC_REVIEW:python_backend",
        "SEMANTIC_REVIEW:postgres",
      ],
    );

    const withAllSources = structuredClone(withFixedWeight);
    withAllSources.criteria[1].source_ids = ["src-2"];
    const afterAllSources = reportAfterEdit(
      afterWeight,
      withFixedWeight,
      withAllSources,
    );
    assert.equal(
      rubricSourceBlocksApproval(withFixedWeight, [SAMPLE_SOURCE], afterWeight),
      true,
    );
    assert.equal(
      rubricSourceBlocksApproval(
        withAllSources,
        [SAMPLE_SOURCE],
        afterAllSources,
      ),
      false,
    );
  }

  // 2. Full PositionWorkspace flow: 2 approved sources -> tick source by hand & fix weight -> stale red errors clear immediately.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const src1 = {
      ...SAMPLE_SOURCE,
      id: "src-r27-1",
      version: 1,
      title: "Nguồn 1",
    };
    const src2 = {
      ...SAMPLE_SOURCE,
      id: "src-r27-2",
      version: 2,
      title: "Nguồn 2",
    };
    const draftRubric = {
      ...SAMPLE_RUBRIC,
      id: "rub-r27-1",
      version: 1,
      status: "draft",
      definition: {
        ...structuredClone(SAMPLE_DEFINITION),
        policy: structuredClone(DEFAULT_POLICY),
        declared_engine: { ...DEFAULT_ENGINE },
        criteria: [
          {
            ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
            key: "python_backend",
            weight: "80",
            source_ids: [],
          },
        ],
      },
      quality: {
        weight_total: "80",
        approval_ready: false,
        execution_ready: false,
        issues: [
          {
            id: "SOURCE_REFERENCE_REQUIRED:python_backend",
            code: "SOURCE_REFERENCE_REQUIRED",
            criterion_key: "python_backend",
            field: "source_ids",
            severity: "error",
            message: "Chọn ít nhất một nguồn đã duyệt cho tiêu chí.",
          },
          {
            id: "WEIGHT_TOTAL_INVALID",
            code: "WEIGHT_TOTAL_INVALID",
            criterion_key: null,
            field: "criteria",
            severity: "error",
            message:
              "Tổng trọng số phải đúng 100; hệ thống không tự điều chỉnh.",
          },
          {
            id: "SEMANTIC_REVIEW:python_backend",
            code: "SEMANTIC_REVIEW",
            criterion_key: "python_backend",
            field: "criteria",
            severity: "warning",
            message: "Tác giả cần kiểm tra.",
          },
        ],
      },
    };
    const pos = {
      ...SAMPLE_POSITION,
      id: "pos-r27",
      revision: 2,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: pos };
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
            data: { items: [src1, src2], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [draftRubric],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos.id },
    });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1",
          )?.props.disabled === false,
      );
      view
        .find((n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1")
        .props.onClick();
      await view.flush();

      assert.ok(
        view.text().includes("Chọn ít nhất một nguồn đã duyệt cho tiêu chí."),
      );
      assert.ok(view.text().includes("Tổng trọng số phải đúng 100"));
      assert.ok(
        view.text().includes("Tôi đã đọc và kiểm tra nội dung của 1 tiêu chí."),
      );
      const sourcesFold = view.find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "position-sources",
      );
      assert.equal(sourcesFold?.props["aria-expanded"], true);

      const rowFold = view.find(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "criterion-row",
      );
      if (rowFold.props["aria-expanded"] === false) {
        rowFold.props.onClick();
        await view.flush();
      }

      // Tick src1 by hand inside the criterion's Nâng cao section.
      const src1Box = view.find(
        (n) =>
          n.props?.role === "checkbox" &&
          String(n.props.id).endsWith(`-src-${src1.id}`) &&
          n.props["aria-checked"] === false,
      );
      assert.ok(src1Box);
      src1Box.props.onClick();
      await view.flush();

      assert.equal(
        view.text().includes("Chọn ít nhất một nguồn đã duyệt cho tiêu chí."),
        false,
        "ticking an approved source by hand must immediately drop SOURCE_REFERENCE_REQUIRED",
      );
      assert.ok(view.text().includes("Tổng trọng số phải đúng 100"));
      assert.ok(
        view.text().includes("Tôi đã đọc và kiểm tra nội dung của 1 tiêu chí."),
      );

      // Correct weight from 80 to 100 -> WEIGHT_TOTAL_INVALID disappears immediately while SEMANTIC_REVIEW stays.
      const weightInput = view.find(
        (n) => n.type === "input" && String(n.props?.id).endsWith("-weight"),
      );
      assert.ok(weightInput);
      weightInput.props.onChange({ target: { value: "100" } });
      await view.flush();

      assert.equal(
        view.text().includes("Tổng trọng số phải đúng 100"),
        false,
        "correcting weight total must immediately drop WEIGHT_TOTAL_INVALID",
      );
      assert.ok(
        view.text().includes("Tôi đã đọc và kiểm tra nội dung của 1 tiêu chí."),
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("2r2/8: remounting with an older draftStore snapshot does not clear pendingSourceRetry before detailLoaded", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const {
    blankDefinition: harnessBlankDefinition,
    draftStore,
    keepPendingSourceRetry,
    pendingSourceRetry,
  } = loadTsxModule("apps/desktop/src/positions/workspace-store.ts");
  const { saveQuickPositionHandoff, clearQuickPositionHandoff } = loadTsxModule(
    "apps/desktop/src/positions/quick-create-handoff.ts",
  );
  const { QUICK_CREATE_SOURCE_INCOMPLETE_TITLE, createQuickCreateCheckpoint } =
    loadTsxModule("apps/desktop/src/positions/quick-create-validation.ts");
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    clearQuickPositionHandoff();
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const authority = staffAuthorityKey(session);
  const scopeKey = JSON.stringify([authority, "comp-1"]);
  const olderSnapshotPos = {
    ...SAMPLE_POSITION,
    id: "pos-r28",
    revision: 1,
    current_jd_id: null,
    readiness: {
      ...SAMPLE_POSITION.readiness,
      authored_requirements: "absent",
      rubric_id: null,
    },
  };
  const jd1 = {
    ...SAMPLE_JD,
    id: "jd-r28",
    position_id: "pos-r28",
    version: 1,
    status: "approved",
  };
  const serverPos = {
    ...olderSnapshotPos,
    revision: 2,
    current_jd_id: jd1.id,
    readiness: {
      ...olderSnapshotPos.readiness,
      authored_requirements: "approved",
    },
  };
  const postedSources = [];

  // Older snapshot in draftStore has current_jd_id: null (before Overview continued the position).
  draftStore(session).set(scopeKey, {
    authority,
    ticket: session.ticket(),
    selected: olderSnapshotPos.id,
    position: olderSnapshotPos,
    dirty: false,
    dirtyAreas: {
      title: false,
      jd: false,
      source: false,
      jdSource: false,
      rubric: false,
    },
    title: "",
    jdContent: "",
    jdSource: "",
    referenceDate: "",
    jdStart: null,
    sourceDraft: { title: "", content: "", provenance: "", license: "" },
    sourceBase: null,
    sourceStart: null,
    jdSourceDraft: null,
    definition: harnessBlankDefinition(),
    definitionBase: null,
    definitionStart: null,
    cutoffs: null,
    copiedFromJd: null,
    rubricFormSerial: 0,
    report: null,
    reviewed: [],
    rubricEditor: false,
    aiDraft: null,
    reused: null,
    conflict: false,
  });

  const customRight = "Quyền sử dụng riêng nhập ở Tổng quan.";
  keepPendingSourceRetry(session, authority, "comp-1", serverPos.id, {
    message: "Máy chủ tạm bận.",
    checkpoint: {
      ...createQuickCreateCheckpoint(),
      companyId: "comp-1",
      positionId: serverPos.id,
      positionRevision: 2,
      jdId: jd1.id,
      jdVersion: 1,
      jdSource: jd1.source,
      jdSaved: true,
    },
    input: {
      companyMode: "existing",
      existingCompanyId: "comp-1",
      existingCompanyName: "Công ty Mẫu",
      newCompanyName: "",
      newCompanyLocation: "",
      title: serverPos.title,
      jdContent: jd1.content,
      jdSource: jd1.source,
      jdUsageRight: customRight,
      referenceDate: "",
    },
  });
  saveQuickPositionHandoff({
    authority,
    companyId: "comp-1",
    positionId: serverPos.id,
    message: QUICK_CREATE_SOURCE_INCOMPLETE_TITLE,
  });

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [serverPos] },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: serverPos };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [jd1], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/job-source-versions")) {
        postedSources.push(structuredClone(options.body));
        const created = {
          ...SAMPLE_SOURCE,
          id: "src-r28-ok",
          position_id: serverPos.id,
          status: "approved",
          ...options.body,
        };
        return {
          response: { ok: true, status: 201 },
          data: { source: created, position_revision: 3 },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
  });
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Thử lại ghi nguồn",
        )?.props.disabled === false,
    );
    assert.notEqual(pendingSourceRetry(session, "comp-1", serverPos.id), null);
    assert.equal(
      view.text().split(QUICK_CREATE_SOURCE_INCOMPLETE_TITLE).length - 1,
      1,
      "title must appear only in the retry error notice, never as a duplicate success banner",
    );

    view
      .find((n) => n.type === "button" && n.text() === "Thử lại ghi nguồn")
      .props.onClick();
    await view.flush();
    await view.waitFor(() => postedSources.length === 1);
    assert.equal(postedSources[0].license, customRight);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("2r2/9: RubricForm Thêm tiêu chí uses defaultApprovedSourceIds for 2+ approved sources and respects source_limit", async () => {
  const { RubricForm: HarnessRubricForm } = loadTsxModule(
    "apps/desktop/src/positions/rubric-form.tsx",
  );
  const { useRubricRows: harnessUseRubricRows } = loadTsxModule(
    "apps/desktop/src/positions/use-rubric-rows.ts",
  );

  const src1 = { ...SAMPLE_SOURCE, id: "src-r29-1", version: 1 };
  const srcDraft = {
    ...SAMPLE_SOURCE,
    id: "src-r29-draft",
    version: 2,
    status: "draft",
  };
  const src2 = { ...SAMPLE_SOURCE, id: "src-r29-2", version: 3 };
  const src3 = { ...SAMPLE_SOURCE, id: "src-r29-3", version: 4 };

  async function addOneWith(sources, sourceLimit) {
    let latestDef = blankDefinition(SAMPLE_JD.id, "Mẫu");
    function Harness() {
      const [def, setDef] = HarnessReact.useState(latestDef);
      const [cutoffs, setCutoffs] = HarnessReact.useState(() =>
        initialCutoffs(def.policy),
      );
      latestDef = def;
      const rows = harnessUseRubricRows(def.criteria.length);
      return HarnessReact.createElement(HarnessRubricForm, {
        value: def,
        change: setDef,
        jds: [SAMPLE_JD],
        sources,
        currentJdId: SAMPLE_JD.id,
        bounds: { ...SAMPLE_BOUNDS, source_limit: sourceLimit },
        disabled: false,
        rows,
        cutoffs,
        onCutoffsChange: setCutoffs,
      });
    }
    const view = mount(Harness, {});
    try {
      view
        .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
        .props.onClick();
      await view.flush();
      return latestDef.criteria[0].source_ids;
    } finally {
      view.unmount();
    }
  }

  assert.deepEqual(await addOneWith([src1, srcDraft, src2], 32), [
    src1.id,
    src2.id,
  ]);
  assert.deepEqual(await addOneWith([src1, src2, src3], 2), [src2.id, src3.id]);
});

test("final/5: settling a detached command between render and mount effects clears uncertain, resyncs snapshot, and avoids false conflict", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { usePositionCommandRunner } = loadTsxModule(
    "apps/desktop/src/positions/use-position-command-runner.ts",
  );
  const { commands, draftStore } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // Part A: PositionWorkspace remount race where settleDetached lands between render and effects.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const authority = staffAuthorityKey(session);
    const scopeKey = JSON.stringify([authority, "comp-1"]);
    const jd1 = {
      ...SAMPLE_JD,
      id: "jd-f5-1",
      position_id: "pos-f5",
      version: 1,
      status: "draft",
      content: "JD ban đầu",
    };
    const jd2 = {
      ...jd1,
      id: "jd-f5-2",
      version: 2,
      status: "approved",
      content: "JD chỉnh sửa trước khi rời màn",
    };
    const posRev2 = {
      ...SAMPLE_POSITION,
      id: "pos-f5",
      title: "Vị trí F5",
      revision: 2,
      current_jd_id: jd1.id,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "draft",
        rubric_id: null,
      },
    };
    const posRev3 = {
      ...posRev2,
      revision: 3,
      current_jd_id: jd2.id,
      readiness: {
        ...posRev2.readiness,
        authored_requirements: "approved",
      },
    };
    let serverPos = posRev2;
    let serverJds = [jd1];
    let resolvePost = null;

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [serverPos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: serverPos };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: serverJds, next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: (apiPath) => {
        if (apiPath.endsWith("/jd-versions")) {
          return new Promise((resolve) => {
            resolvePost = resolve;
          });
        }
        return Promise.resolve({
          response: { ok: false, status: 404 },
          error: {},
        });
      },
    });

    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posRev2.id },
    });
    try {
      await view1.waitFor(
        () =>
          view1.find((n) => n.type === "textarea" && n.props?.rows === 5)?.props
            .value === "JD ban đầu",
      );
      view1
        .find((n) => n.type === "textarea" && n.props?.rows === 5)
        .props.onChange({
          target: { value: "JD chỉnh sửa trước khi rời màn" },
        });
      await view1.flush();
      assert.ok(view1.text().includes("Có nội dung chưa lưu."));
      view1
        .find((n) => n.type === "button" && n.text() === "Duyệt JD mới")
        .props.onClick();
      await view1.flush();
      await view1.waitFor(() => resolvePost !== null);
    } finally {
      view1.unmount();
    }

    const preSnapshot = draftStore(session).get(scopeKey);
    const preCommand = commands.get(session)?.get(scopeKey);
    assert.equal(preSnapshot?.dirty, true);
    assert.equal(preSnapshot?.jdContent, "JD chỉnh sửa trước khi rời màn");
    assert.ok(preCommand);

    serverPos = posRev3;
    serverJds = [jd1, jd2];
    resolvePost({
      response: { ok: true, status: 201 },
      data: { jd: jd2, position: posRev3 },
    });
    await new Promise((r) => setTimeout(r, 0));

    const postSnapshot = draftStore(session).get(scopeKey);
    assert.ok(postSnapshot && postSnapshot !== preSnapshot);
    assert.equal(postSnapshot.dirty, false);
    assert.equal(postSnapshot.jdContent, "");
    assert.equal(postSnapshot.position?.revision, 3);
    assert.equal(commands.get(session)?.has(scopeKey), false);

    // Stage the exact race: mount renders with preSnapshot & pending command,
    // then settleDetached's effects land before PositionWorkspace's mount effects.
    draftStore(session).set(scopeKey, preSnapshot);
    commands.get(session)?.set(scopeKey, preCommand);

    function RaceHost(props) {
      HarnessReact.useEffect(() => {
        commands.get(session)?.delete(scopeKey);
        draftStore(session).set(scopeKey, postSnapshot);
      }, []);
      return HarnessReact.createElement(HarnessPositionWorkspace, props);
    }

    const view2 = mount(RaceHost, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view2.waitFor(
        () =>
          view2.text().includes("Đã lưu thay đổi.") &&
          view2.find((n) => n.props?.["aria-busy"] === false) !== null &&
          view2.find((n) => n.type === "button" && n.text() === "Sửa tên")
            ?.props.disabled === false,
      );
      assert.equal(view2.text().includes("Thao tác đang chờ xác nhận"), false);
      assert.equal(view2.text().includes("Dữ liệu đã thay đổi"), false);
      assert.equal(view2.text().includes("Có nội dung chưa lưu."), false);
      const finalSnap = draftStore(session).get(scopeKey);
      assert.equal(finalSnap?.dirty, false);
      assert.equal(finalSnap?.jdContent, "");
      assert.equal(finalSnap?.position?.revision, 3);
    } finally {
      view2.unmount();
      session.clear();
    }
  }

  // Part B: clicking "Kiểm tra lại thao tác" (send() without execute) clears uncertain if map no longer holds the command.
  {
    const { session } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const authority = staffAuthorityKey(session);
    const scopeKey = JSON.stringify([authority, "comp-1"]);
    const map = new Map();
    map.set(scopeKey, {
      authority,
      key: "k-f5-b",
      position: "pos-1",
      ticket: session.ticket(),
      execute: async () => ({ positionRevision: 2 }),
      completion: null,
      active: true,
      kind: "write",
    });
    commands.set(session, map);
    let latest = null;
    function RunnerProbe() {
      latest = usePositionCommandRunner({
        session,
        authority,
        companyId: "comp-1",
        scopeKey,
        store: draftStore(session),
        selected: "pos-1",
        canWrite: true,
        conflict: false,
        aliveRef: { current: true },
        viewRef: { current: 0 },
        currentSelectedRef: { current: "pos-1" },
        writeAllowedRef: { current: true },
        restoredRef: { current: undefined },
        onPositionSaved: noop,
        onSourceSaved: noop,
        onRubricSaved: noop,
        onClearCommandUi: noop,
        onSetReport: noop,
        onSetConflict: noop,
        onRestoreConflict: noop,
        onSetLoading: noop,
        onSetMessage: noop,
        onSetSuccess: noop,
        onSetRestoredResult: noop,
        onRefresh: noop,
      });
      return null;
    }
    const probe = mount(RunnerProbe, {});
    try {
      assert.equal(latest.uncertain, true);
      map.delete(scopeKey);
      await latest.send();
      await probe.flush();
      assert.equal(latest.uncertain, false);
    } finally {
      probe.unmount();
      session.clear();
    }
  }
});

test("final/6: reportAfterEdit keeps unrelated criterion issues across importance weight recalculation, source attachment, and jd_id change", async (t) => {
  const { reportAfterEdit } = loadTsxModule(
    "apps/desktop/src/positions/quality.ts",
  );
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  // Part A: pure reportAfterEdit checks by issue code.
  {
    const base = {
      ...structuredClone(SAMPLE_DEFINITION),
      policy: structuredClone(DEFAULT_POLICY),
      declared_engine: { ...DEFAULT_ENGINE },
      criteria: [
        {
          ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
          key: "crit_a",
          weight: "50",
          source_ids: [],
        },
        {
          ...structuredClone(SAMPLE_DEFINITION.criteria[1]),
          key: "crit_b",
          title: "Giới tính ứng viên",
          weight: "50",
          source_ids: [],
          levels: [1, 2, 3, 4, 5].map((level) => ({
            level,
            description: level === 1 ? "" : `Mức ${String(level)}`,
            duration: {
              unit: "months",
              lower: String((level - 1) * 12),
              upper: level === 5 ? null : String(level * 12 - 1),
              lower_closed: true,
              upper_closed: false,
            },
          })),
          evidence_requirement: "",
        },
      ],
    };
    const report = {
      weight_total: "100",
      approval_ready: false,
      execution_ready: false,
      issues: [
        {
          id: "DEFINITION_INCOMPLETE",
          code: "DEFINITION_INCOMPLETE",
          criterion_key: null,
          field: "definition",
          severity: "error",
          message: "Nhập tên và ít nhất một tiêu chí.",
        },
        {
          id: "WEIGHT_INVALID:crit_a",
          code: "WEIGHT_INVALID",
          criterion_key: "crit_a",
          field: "criteria",
          severity: "error",
          message: "Trọng số phải trong khoảng 0 đến 100.",
        },
        {
          id: "PROTECTED_FEATURE:crit_b",
          code: "PROTECTED_FEATURE",
          criterion_key: "crit_b",
          field: "criteria",
          severity: "error",
          message: "Không dùng thuộc tính được bảo vệ làm tiêu chí tuyển dụng.",
        },
        {
          id: "LEVEL_DESCRIPTION_MISSING:crit_b",
          code: "LEVEL_DESCRIPTION_MISSING",
          criterion_key: "crit_b",
          field: "criteria",
          severity: "error",
          message: "Mỗi mức cần mô tả cụ thể.",
        },
        {
          id: "EVIDENCE_UNDEFINED:crit_b",
          code: "EVIDENCE_UNDEFINED",
          criterion_key: "crit_b",
          field: "criteria",
          severity: "error",
          message: "Nêu bằng chứng cần có.",
        },
        {
          id: "SOURCE_REFERENCE_REQUIRED:crit_b",
          code: "SOURCE_REFERENCE_REQUIRED",
          criterion_key: "crit_b",
          field: "source_ids",
          severity: "error",
          message: "Chọn ít nhất một nguồn đã duyệt cho tiêu chí.",
        },
        {
          id: "DURATION_GAP:crit_b",
          code: "DURATION_GAP",
          criterion_key: "crit_b",
          field: "criteria",
          severity: "warning",
          message: "Có khoảng thời lượng chưa mô tả.",
        },
        {
          id: "SEMANTIC_REVIEW:crit_a",
          code: "SEMANTIC_REVIEW",
          criterion_key: "crit_a",
          field: "criteria",
          severity: "warning",
          message: "Tác giả cần kiểm tra.",
        },
        {
          id: "SEMANTIC_REVIEW:crit_b",
          code: "SEMANTIC_REVIEW",
          criterion_key: "crit_b",
          field: "criteria",
          severity: "warning",
          message: "Tác giả cần kiểm tra.",
        },
      ],
    };

    const reweighted = structuredClone(base);
    reweighted.criteria[0].weight = "60";
    reweighted.criteria[1].weight = "40";
    const afterWeights = reportAfterEdit(report, base, reweighted);
    assert.deepEqual(
      afterWeights?.issues.map((issue) => issue.id),
      [
        "DEFINITION_INCOMPLETE",
        "PROTECTED_FEATURE:crit_b",
        "LEVEL_DESCRIPTION_MISSING:crit_b",
        "EVIDENCE_UNDEFINED:crit_b",
        "SOURCE_REFERENCE_REQUIRED:crit_b",
        "DURATION_GAP:crit_b",
        "SEMANTIC_REVIEW:crit_a",
        "SEMANTIC_REVIEW:crit_b",
      ],
    );
    assert.equal(
      rubricSourceBlocksApproval(reweighted, [], afterWeights),
      true,
    );

    const sourced = structuredClone(reweighted);
    sourced.criteria[0].source_ids = ["src-jd"];
    sourced.criteria[1].source_ids = ["src-jd"];
    const afterSources = reportAfterEdit(afterWeights, reweighted, sourced);
    assert.deepEqual(
      afterSources?.issues.map((issue) => issue.id),
      [
        "DEFINITION_INCOMPLETE",
        "PROTECTED_FEATURE:crit_b",
        "LEVEL_DESCRIPTION_MISSING:crit_b",
        "EVIDENCE_UNDEFINED:crit_b",
        "DURATION_GAP:crit_b",
        "SEMANTIC_REVIEW:crit_a",
        "SEMANTIC_REVIEW:crit_b",
      ],
    );

    const otherJd = structuredClone(sourced);
    otherJd.jd_id = "jd-other";
    const afterJd = reportAfterEdit(afterSources, sourced, otherJd);
    assert.equal(
      afterJd?.issues.some((issue) => issue.code === "DEFINITION_INCOMPLETE"),
      true,
    );

    const fixedTitle = structuredClone(otherJd);
    fixedTitle.criteria[1].title = "Kinh nghiệm SQL";
    const afterTitle = reportAfterEdit(afterJd, otherJd, fixedTitle);
    assert.equal(
      afterTitle?.issues.some((issue) => issue.code === "PROTECTED_FEATURE"),
      false,
    );
    assert.equal(
      afterTitle?.issues.some(
        (issue) => issue.code === "LEVEL_DESCRIPTION_MISSING",
      ),
      true,
    );
    assert.equal(
      afterTitle?.issues.some((issue) => issue.code === "EVIDENCE_UNDEFINED"),
      true,
    );
    assert.equal(
      afterTitle?.issues.some((issue) => issue.code === "DURATION_GAP"),
      true,
    );
  }

  // Part B: PositionWorkspace UI flow — changing importance on criterion A and attaching JD source both keep criterion B's unresolved error.
  {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    let savedSources = [];
    let pos = {
      ...SAMPLE_POSITION,
      id: "pos-f6",
      revision: 2,
      current_jd_id: SAMPLE_JD.id,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    const draftRubric = {
      ...SAMPLE_RUBRIC,
      id: "rub-f6-1",
      position_id: pos.id,
      version: 1,
      status: "draft",
      definition: {
        ...structuredClone(SAMPLE_DEFINITION),
        policy: structuredClone(DEFAULT_POLICY),
        declared_engine: { ...DEFAULT_ENGINE },
        criteria: [
          {
            ...structuredClone(SAMPLE_DEFINITION.criteria[0]),
            key: "crit_a",
            weight: "50",
            source_ids: [],
          },
          {
            ...structuredClone(SAMPLE_DEFINITION.criteria[1]),
            key: "crit_b",
            title: "Giới tính ứng viên",
            weight: "50",
            source_ids: [],
          },
        ],
      },
      quality: {
        weight_total: "100",
        approval_ready: false,
        execution_ready: false,
        issues: [
          {
            id: "PROTECTED_FEATURE:crit_b",
            code: "PROTECTED_FEATURE",
            criterion_key: "crit_b",
            field: "criteria",
            severity: "error",
            message:
              "Không dùng thuộc tính được bảo vệ làm tiêu chí tuyển dụng.",
          },
          {
            id: "SOURCE_REFERENCE_REQUIRED:crit_b",
            code: "SOURCE_REFERENCE_REQUIRED",
            criterion_key: "crit_b",
            field: "source_ids",
            severity: "error",
            message: "Chọn ít nhất một nguồn đã duyệt cho tiêu chí.",
          },
          {
            id: "SEMANTIC_REVIEW:crit_a",
            code: "SEMANTIC_REVIEW",
            criterion_key: "crit_a",
            field: "criteria",
            severity: "warning",
            message: "Tác giả cần kiểm tra.",
          },
          {
            id: "SEMANTIC_REVIEW:crit_b",
            code: "SEMANTIC_REVIEW",
            criterion_key: "crit_b",
            field: "criteria",
            severity: "warning",
            message: "Tác giả cần kiểm tra.",
          },
        ],
      },
    };

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: pos };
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
            data: { items: savedSources, next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [draftRubric],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/job-source-versions")) {
          const created = {
            ...SAMPLE_SOURCE,
            id: "src-f6-jd",
            position_id: pos.id,
            status: "approved",
            ...options.body,
          };
          savedSources = [created];
          pos = { ...pos, revision: pos.revision + 1 };
          return {
            response: { ok: true, status: 201 },
            data: { source: created, position_revision: pos.revision },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos.id },
    });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1",
          )?.props.disabled === false,
      );
      view
        .find((n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1")
        .props.onClick();
      await view.flush();

      const rowFolds = view.findAll(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "criterion-row",
      );
      if (rowFolds[0].props["aria-expanded"] === false) {
        rowFolds[0].props.onClick();
        await view.flush();
      }

      const veryOption = view.find(
        (n) => n.props?.role === "option" && n.props?.["data-value"] === "very",
      );
      assert.ok(veryOption);
      veryOption.props.onClick();
      await view.flush();

      assert.ok(
        view.text().includes("Không dùng thuộc tính được bảo vệ"),
        "changing criterion A importance must keep criterion B PROTECTED_FEATURE error",
      );
      assert.ok(
        view.text().includes("Chọn ít nhất một nguồn đã duyệt cho tiêu chí."),
        "changing criterion A importance must keep criterion B SOURCE_REFERENCE_REQUIRED error",
      );

      view
        .find(
          (n) =>
            n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Đã duyệt nguồn."));

      assert.equal(
        view.text().includes("Chọn ít nhất một nguồn đã duyệt cho tiêu chí."),
        false,
        "attaching JD source must clear SOURCE_REFERENCE_REQUIRED",
      );
      assert.ok(
        view.text().includes("Không dùng thuộc tính được bảo vệ"),
        "attaching JD source must keep criterion B PROTECTED_FEATURE error",
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("final/7: renaming an unapproved criterion or adding a criterion drops incomplete SEMANTIC_REVIEW checkbox while keeping other errors", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  function mountDraftWorkspace() {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const pos = {
      ...SAMPLE_POSITION,
      id: "pos-f7",
      revision: 2,
      current_jd_id: SAMPLE_JD.id,
      readiness: { ...SAMPLE_POSITION.readiness, rubric_id: null },
    };
    const draftRubric = {
      ...SAMPLE_RUBRIC,
      id: "rub-f7-1",
      position_id: pos.id,
      version: 1,
      status: "draft",
      definition: {
        ...structuredClone(SAMPLE_DEFINITION),
        policy: structuredClone(DEFAULT_POLICY),
        declared_engine: { ...DEFAULT_ENGINE },
      },
      quality: {
        weight_total: "100",
        approval_ready: false,
        execution_ready: false,
        issues: [
          {
            id: "PROTECTED_FEATURE:python_backend",
            code: "PROTECTED_FEATURE",
            criterion_key: "python_backend",
            field: "criteria",
            severity: "error",
            message:
              "Không dùng thuộc tính được bảo vệ làm tiêu chí tuyển dụng.",
          },
          {
            id: "SEMANTIC_REVIEW:python_backend",
            code: "SEMANTIC_REVIEW",
            criterion_key: "python_backend",
            field: "criteria",
            severity: "warning",
            message: "Tác giả cần kiểm tra.",
          },
          {
            id: "SEMANTIC_REVIEW:postgres",
            code: "SEMANTIC_REVIEW",
            criterion_key: "postgres",
            field: "criteria",
            severity: "warning",
            message: "Tác giả cần kiểm tra.",
          },
        ],
      },
    };
    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: pos };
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
              items: [draftRubric],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
    });
    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos.id },
    });
    return { session, view };
  }

  // Case 1: renaming an unapproved criterion removes partial SEMANTIC_REVIEW checkbox.
  {
    const { session, view } = mountDraftWorkspace();
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1",
          )?.props.disabled === false,
      );
      view
        .find((n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1")
        .props.onClick();
      await view.flush();
      assert.ok(
        view.text().includes("Tôi đã đọc và kiểm tra nội dung của 2 tiêu chí."),
      );

      const rowFolds = view.findAll(
        (n) =>
          n.type === "button" && n.props?.["data-fold"] === "criterion-row",
      );
      if (rowFolds[1].props["aria-expanded"] === false) {
        rowFolds[1].props.onClick();
        await view.flush();
      }
      const titleInput = view.find(
        (n) => n.type === "input" && n.props?.value === "Kỹ năng PostgreSQL",
      );
      assert.ok(titleInput);
      titleInput.props.onChange({ target: { value: "Kỹ năng SQL nâng cao" } });
      await view.flush();

      assert.equal(
        view.text().includes("Tôi đã đọc và kiểm tra nội dung của"),
        false,
        "renaming an unapproved criterion must not show an under-counted SEMANTIC_REVIEW checkbox",
      );
      assert.ok(view.text().includes("Không dùng thuộc tính được bảo vệ"));
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Case 2: clicking "Thêm tiêu chí" removes partial SEMANTIC_REVIEW checkbox.
  {
    const { session, view } = mountDraftWorkspace();
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1",
          )?.props.disabled === false,
      );
      view
        .find((n) => n.type === "button" && n.text() === "Tiếp tục bản nháp 1")
        .props.onClick();
      await view.flush();
      assert.ok(
        view.text().includes("Tôi đã đọc và kiểm tra nội dung của 2 tiêu chí."),
      );

      view
        .find((n) => n.type === "button" && n.text().includes("Thêm tiêu chí"))
        .props.onClick();
      await view.flush();

      assert.equal(
        view.text().includes("Tôi đã đọc và kiểm tra nội dung của"),
        false,
        "adding a new criterion must not leave a 2-of-3 SEMANTIC_REVIEW checkbox",
      );
      assert.ok(view.text().includes("Không dùng thuộc tính được bảo vệ"));
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("final/8: switching to position B in the same company clears detached 409 edit and restore conflicts of position A", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  async function runConflictScenario(mode) {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const posA = {
      ...SAMPLE_POSITION,
      id: `pos-f8-a-${mode}`,
      title: `Vị trí 8A ${mode}`,
      revision: 2,
      archived_at: mode === "restore" ? "2026-12-01T00:00:00Z" : null,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "absent",
        rubric_id: null,
      },
    };
    const posB = {
      ...SAMPLE_POSITION,
      id: `pos-f8-b-${mode}`,
      title: `Vị trí 8B ${mode}`,
      revision: 1,
      archived_at: null,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "absent",
        rubric_id: null,
      },
    };
    let resolvePost = null;

    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [posA, posB] },
          };
        }
        const pid = options.params?.path?.position_id;
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: pid === posA.id ? posA : posB,
          };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: (apiPath) => {
        if (apiPath.endsWith("/archive") || apiPath.endsWith("/restore")) {
          return new Promise((resolve) => {
            resolvePost = resolve;
          });
        }
        return Promise.resolve({
          response: { ok: false, status: 404 },
          error: {},
        });
      },
    });

    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posA.id },
    });
    try {
      const triggerLabel =
        mode === "restore" ? "Khôi phục vị trí" : "Lưu trữ vị trí";
      const confirmLabel =
        mode === "restore"
          ? "Xác nhận khôi phục vị trí"
          : "Xác nhận lưu trữ vị trí";
      await view1.waitFor(
        () =>
          view1.find((n) => n.type === "button" && n.text() === triggerLabel)
            ?.props.disabled === false,
      );
      view1
        .find((n) => n.type === "button" && n.text() === triggerLabel)
        .props.onClick();
      await view1.flush();
      view1
        .find((n) => n.type === "button" && n.text() === confirmLabel)
        .props.onClick();
      await view1.flush();
      await view1.waitFor(() => resolvePost !== null);
    } finally {
      view1.unmount();
    }

    resolvePost({
      response: { ok: false, status: 409 },
      error: {
        code: "POSITION_REVISION_CONFLICT",
        message: "Vị trí đã có phiên bản mới.",
      },
    });
    await new Promise((r) => setTimeout(r, 0));

    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posB.id },
    });
    try {
      await view2.waitFor(
        () =>
          view2
            .find(
              (n) =>
                n.type === "h2" && "data-position-detail-heading" in n.props,
            )
            ?.text() === posB.title,
      );
      view2
        .find((n) => n.type === "button" && n.text().includes(posA.title))
        .props.onClick();
      await view2.flush();
      const actionLabel = mode === "restore" ? "Khôi phục vị trí" : "Sửa tên";
      await view2.waitFor(
        () =>
          view2
            .find(
              (n) =>
                n.type === "h2" && "data-position-detail-heading" in n.props,
            )
            ?.text() === posA.title &&
          view2.find((n) => n.props?.["aria-busy"] === false) !== null &&
          view2.find((n) => n.type === "button" && n.text() === actionLabel)
            ?.props.disabled === false,
      );
      assert.equal(view2.text().includes("Dữ liệu đã thay đổi"), false);
      assert.equal(view2.text().includes("Vị trí đã thay đổi"), false);
      assert.equal(
        view2.find((n) => n.type === "button" && n.text() === "Áp dụng lại"),
        null,
      );
    } finally {
      view2.unmount();
      session.clear();
    }
  }

  await runConflictScenario("archive");
  await runConflictScenario("restore");
});

test("final/9: jdSourceDirty and jdSourceDraft clear after saving a draft JD or archiving the position", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { draftStore } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  async function runScenario(action) {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const scopeKey = JSON.stringify([staffAuthorityKey(session), "comp-1"]);
    const jd1 = {
      ...SAMPLE_JD,
      id: `jd-f9-1-${action}`,
      position_id: `pos-f9-a-${action}`,
      version: 1,
      status: "approved",
      content: "JD đã duyệt ban đầu",
    };
    let posA = {
      ...SAMPLE_POSITION,
      id: `pos-f9-a-${action}`,
      title: `Vị trí 9A ${action}`,
      revision: 2,
      archived_at: null,
      current_jd_id: jd1.id,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "approved",
        rubric_id: null,
      },
    };
    const posB = {
      ...SAMPLE_POSITION,
      id: `pos-f9-b-${action}`,
      title: `Vị trí 9B ${action}`,
      revision: 1,
      archived_at: null,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "absent",
        rubric_id: null,
      },
    };
    let savedJds = [jd1];

    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [posA, posB] },
          };
        }
        const pid = options.params?.path?.position_id;
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: pid === posA.id ? posA : posB,
          };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: pid === posA.id ? savedJds : [],
              next_after_version: null,
            },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/jd-versions")) {
          const jd2 = {
            ...jd1,
            id: `jd-f9-2-${action}`,
            version: 2,
            status: options.body.status,
            content: options.body.content,
            source: options.body.source,
            previous_jd_id: options.body.previous_jd_id,
          };
          savedJds = [...savedJds, jd2];
          posA = {
            ...posA,
            revision: posA.revision + 1,
            current_jd_id: jd2.id,
            readiness: {
              ...posA.readiness,
              authored_requirements: jd2.status,
            },
          };
          return {
            response: { ok: true, status: 201 },
            data: { jd: jd2, position: posA },
          };
        }
        if (apiPath.endsWith("/archive")) {
          posA = {
            ...posA,
            revision: posA.revision + 1,
            archived_at: "2026-12-26T10:00:00Z",
          };
          return {
            response: { ok: true, status: 200 },
            data: { position: posA },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const prevConfirm = globalThis.window.confirm;
    let confirmCalls = 0;
    globalThis.window.confirm = () => {
      confirmCalls += 1;
      return true;
    };
    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posA.id },
    });
    const c5License = () =>
      view
        .find(
          (n) =>
            n.type === "fieldset" &&
            n.text().includes("Dùng JD đã duyệt làm nguồn"),
        )
        ?.find(
          (n) =>
            n.type === "textarea" && String(n.props?.id).endsWith("-license"),
        ) ?? null;
    try {
      await view.waitFor(() => c5License() !== null);
      c5License().props.onChange({
        target: { value: "Quyền chỉnh sửa sẽ bị ẩn." },
      });
      await view.flush();
      assert.ok(view.text().includes("Có nội dung chưa lưu."));

      if (action === "draft-jd") {
        view
          .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
          .props.onClick();
        await view.flush();
        view
          .find(
            (n) =>
              n.type === "button" && n.props?.["data-fold"] === "jd-editor",
          )
          .props.onClick();
        await view.flush();
        view
          .find((n) => n.type === "textarea" && n.props?.rows === 5)
          .props.onChange({ target: { value: "Bản nháp JD mới" } });
        await view.flush();
        view
          .find((n) => n.type === "button" && n.text() === "Lưu nháp JD")
          .props.onClick();
        await view.flush();
        await view.waitFor(
          () =>
            view.text().includes("Đã lưu thay đổi.") &&
            view.find((n) => n.props?.["aria-busy"] === false) !== null &&
            c5License() === null,
        );
      } else {
        view
          .find((n) => n.type === "button" && n.text() === "Lưu trữ vị trí")
          .props.onClick();
        await view.flush();
        view
          .find(
            (n) =>
              n.type === "button" && n.text() === "Xác nhận lưu trữ vị trí",
          )
          .props.onClick();
        await view.flush();
        await view.waitFor(
          () =>
            view.text().includes("Vị trí đã lưu trữ") &&
            view.find((n) => n.props?.["aria-busy"] === false) !== null &&
            c5License() === null,
        );
      }

      assert.equal(view.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(view.text().includes("Dữ liệu đã thay đổi"), false);
      assert.equal(draftStore(session).get(scopeKey)?.jdSourceDraft, null);
      assert.equal(draftStore(session).get(scopeKey)?.dirty, false);

      view
        .find((n) => n.type === "button" && n.text().includes(posB.title))
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view
            .find(
              (n) =>
                n.type === "h2" && "data-position-detail-heading" in n.props,
            )
            ?.text() === posB.title,
      );
      assert.equal(confirmCalls, 0);
    } finally {
      if (prevConfirm === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm;
      view.unmount();
      session.clear();
    }
  }

  await runScenario("draft-jd");
  await runScenario("archive");
});

test("final/10: RubricAssistant keeps manual source picks under source_limit and never re-checks a capped source when another is unchecked", async () => {
  const { RubricAssistant: HarnessRubricAssistant } = loadTsxModule(
    "apps/desktop/src/positions/rubric-assistant.tsx",
  );
  const makeSrc = (num) => ({
    ...SAMPLE_SOURCE,
    id: `src-f10-${String(num)}`,
    version: num,
    title: `Nguồn ${String(num)}`,
  });
  const [s1, s2, s3, s4] = [1, 2, 3, 4].map(makeSrc);

  // Case 1: adding S4 shifts defaults while S1 was manually picked -> S1 stays checked, S3 is capped & synced, unchecking S4 frees a slot for S2.
  {
    const { session } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const postedBodies = [];
    session.client = () => ({
      POST: async (_apiPath, options) => {
        postedBodies.push(structuredClone(options.body));
        return {
          response: { ok: true, status: 201 },
          data: { draft_id: "draft-f10" },
        };
      },
      GET: async () => ({ response: { ok: false, status: 404 }, error: {} }),
    });
    const baseProps = {
      session,
      companyId: "comp-1",
      positionId: "pos-f10-1",
      jds: [SAMPLE_JD],
      bounds: { ...SAMPLE_BOUNDS, source_limit: 2 },
      defaultJdId: SAMPLE_JD.id,
      detailLoaded: true,
      disabled: false,
      onApply: () => true,
    };
    const view = mount(HarnessRubricAssistant, {
      ...baseProps,
      sources: [s1, s2, s3],
    });
    const boxOf = (src) =>
      view.find(
        (n) =>
          n.props?.role === "checkbox" &&
          String(n.props.id).endsWith(`-src-${src.id}`),
      );
    try {
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.props?.["data-fold"] === "assistant-sources",
        )
        .props.onClick();
      await view.flush();

      boxOf(s2).props.onClick();
      await view.flush();
      boxOf(s1).props.onClick();
      await view.flush();
      assert.equal(boxOf(s1).props["aria-checked"], true);
      assert.equal(boxOf(s2).props["aria-checked"], false);
      assert.equal(boxOf(s3).props["aria-checked"], true);

      // Approve S4 -> S1 stays checked, S4 takes the remaining default slot, S3 is synced out.
      view.rerender({ ...baseProps, sources: [s1, s2, s3, s4] });
      await view.flush();
      assert.equal(boxOf(s1).props["aria-checked"], true);
      assert.equal(boxOf(s4).props["aria-checked"], true);
      assert.equal(boxOf(s3).props["aria-checked"], false);
      assert.equal(boxOf(s2).props.disabled, true);

      // Uncheck S4 -> nothing spontaneously re-checks, S2 becomes enabled and selectable.
      boxOf(s4).props.onClick();
      await view.flush();
      assert.equal(boxOf(s1).props["aria-checked"], true);
      assert.equal(boxOf(s3).props["aria-checked"], false);
      assert.equal(boxOf(s4).props["aria-checked"], false);
      assert.equal(boxOf(s2).props.disabled, false);

      boxOf(s2).props.onClick();
      await view.flush();
      assert.equal(boxOf(s1).props["aria-checked"], true);
      assert.equal(boxOf(s2).props["aria-checked"], true);

      view
        .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
        .props.onClick();
      await view.waitFor(() => postedBodies.length === 1);
      assert.deepEqual(postedBodies[0].source_ids, [s1.id, s2.id]);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Case 2: shrinking source_limit from 3 to 2 prunes capped manual pick S1 so unchecking S3 does not resurrect S1.
  {
    const [s5, s6] = [5, 6].map(makeSrc);
    const { session } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const baseProps = {
      session,
      companyId: "comp-1",
      positionId: "pos-f10-2",
      jds: [SAMPLE_JD],
      sources: [s1, s2, s3, s4, s5, s6],
      defaultJdId: SAMPLE_JD.id,
      detailLoaded: true,
      disabled: false,
      onApply: () => true,
    };
    const view = mount(HarnessRubricAssistant, {
      ...baseProps,
      bounds: { ...SAMPLE_BOUNDS, source_limit: 3 },
    });
    const boxOf = (src) =>
      view.find(
        (n) =>
          n.props?.role === "checkbox" &&
          String(n.props.id).endsWith(`-src-${src.id}`),
      );
    try {
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.props?.["data-fold"] === "assistant-sources",
        )
        .props.onClick();
      await view.flush();
      for (const src of [s4, s5, s6, s1, s2, s3]) {
        boxOf(src).props.onClick();
        await view.flush();
      }
      assert.equal(boxOf(s1).props["aria-checked"], true);
      assert.equal(boxOf(s2).props["aria-checked"], true);
      assert.equal(boxOf(s3).props["aria-checked"], true);

      view.rerender({
        ...baseProps,
        bounds: { ...SAMPLE_BOUNDS, source_limit: 2 },
      });
      await view.flush();
      assert.equal(boxOf(s1).props["aria-checked"], false);
      assert.equal(boxOf(s2).props["aria-checked"], true);
      assert.equal(boxOf(s3).props["aria-checked"], true);

      boxOf(s3).props.onClick();
      await view.flush();
      assert.equal(boxOf(s1).props["aria-checked"], false);
      assert.equal(boxOf(s4).props.disabled, false);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("final/11: opening a quick-created position after step-4 422 shows an info notice instead of a green success banner", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { QUICK_CREATE_SOURCE_INCOMPLETE_TITLE } = loadTsxModule(
    "apps/desktop/src/positions/quick-create-validation.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const { session, access } = makeSessionAndAccess([
    "position.read",
    "position.write",
  ]);
  const positions = [];
  const jdsByPos = new Map();
  let seq = 0;

  session.client = () => ({
    GET: async (apiPath, options = {}) => {
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "comp-1",
                name: "Công ty F11",
                office_location: "Hà Nội",
                archived_at: null,
                revision: 1,
              },
            ],
            next_after: null,
            constraints: {
              name_characters: 200,
              location_characters: 200,
              page_size: 20,
              max_page_size: 100,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: { ...SAMPLE_PAGE, items: [...positions] },
        };
      }
      const pid = options.params?.path?.position_id;
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        const found = positions.find((item) => item.id === pid);
        return found
          ? { response: { ok: true, status: 200 }, data: found }
          : { response: { ok: false, status: 404 }, error: {} };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: jdsByPos.get(pid) ?? [], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null, bounds: SAMPLE_BOUNDS },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        seq += 1;
        const created = {
          ...SAMPLE_POSITION,
          id: `pos-f11-${String(seq)}`,
          title: options.body.title,
          revision: 1,
          current_jd_id: null,
          readiness: {
            ...SAMPLE_POSITION.readiness,
            authored_requirements: "absent",
            rubric_id: null,
          },
        };
        positions.push(created);
        return {
          response: { ok: true, status: 201 },
          data: { position: created },
        };
      }
      if (apiPath.endsWith("/jd-versions")) {
        const pid = options.params.path.position_id;
        const jd = {
          ...SAMPLE_JD,
          id: `jd-f11-${String(seq)}`,
          position_id: pid,
          version: 1,
          status: "approved",
          content: options.body.content,
          source: options.body.source,
        };
        jdsByPos.set(pid, [jd]);
        const idx = positions.findIndex((item) => item.id === pid);
        if (idx >= 0) {
          positions[idx] = {
            ...positions[idx],
            revision: 2,
            current_jd_id: jd.id,
            readiness: {
              ...positions[idx].readiness,
              authored_requirements: "approved",
            },
          };
        }
        return {
          response: { ok: true, status: 201 },
          data: { jd, position: positions[idx] },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: false, status: 422 },
          error: {
            code: "SOURCE_INCOMPLETE",
            message: "Quyền sử dụng JD không hợp lệ.",
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessPositionWorkspace, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
  });
  const noticeSectionWithTitle = () =>
    view.find(
      (n) =>
        n.type === "section" &&
        n.props?.role === "status" &&
        n.text().includes(QUICK_CREATE_SOURCE_INCOMPLETE_TITLE),
    );
  const dialog = () => view.find((n) => n.props?.role === "dialog");
  const prevConfirm = globalThis.window.confirm;
  try {
    await view.waitFor(
      () =>
        view.find((n) => n.props?.["aria-busy"] === false) !== null &&
        view.find((n) => n.type === "button" && n.text() === "Tạo vị trí") !==
          null,
    );

    const openAndFailStep4 = async (title) => {
      view
        .find((n) => n.type === "button" && n.text() === "Tạo vị trí")
        .props.onClick();
      await view.waitFor(
        () =>
          dialog() !== null &&
          dialog().find(
            (n) => n.type === "button" && n.props?.type === "submit",
          )?.props["aria-disabled"] !== true,
      );
      dialog()
        .find(
          (n) =>
            n.type === "input" &&
            n.props["aria-label"] === "Tên vị trí tuyển dụng",
        )
        .props.onChange({ target: { value: title } });
      dialog()
        .find(
          (n) =>
            n.type === "textarea" &&
            n.props["aria-label"] === "Nội dung mô tả công việc (JD)",
        )
        .props.onChange({ target: { value: "Yêu cầu Go và SQL" } });
      await view.flush();
      dialog()
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view.waitFor(
        () =>
          dialog()?.find(
            (n) => n.type === "button" && n.text() === "Mở vị trí vừa tạo",
          ) != null,
      );
    };

    // 1. Direct open via "Mở vị trí vừa tạo": workspace banner uses kind="info", not green kind="success".
    await openAndFailStep4("Kỹ sư Bước 4 trực tiếp");
    dialog()
      .find((n) => n.type === "button" && n.text() === "Mở vị trí vừa tạo")
      .props.onClick();
    await view.waitFor(
      () => dialog() === null && noticeSectionWithTitle() !== null,
    );
    const directSvg = noticeSectionWithTitle().find((n) => n.type === "svg");
    assert.ok(directSvg);
    assert.equal(
      String(directSvg.props.className).includes("text-success"),
      false,
      "incomplete step-4 banner must not render green kind='success'",
    );

    // 2. Deferred quick notice when current editor is dirty also uses kind="info", not kind="success".
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
        ) !== null,
    );
    view
      .find(
        (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
      )
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "textarea" && n.props?.rows === 5)
      .props.onChange({ target: { value: "Đang soạn dở JD" } });
    await view.flush();

    globalThis.window.confirm = () => false;
    await openAndFailStep4("Kỹ sư Bước 4 trì hoãn");
    dialog()
      .find((n) => n.type === "button" && n.text() === "Mở vị trí vừa tạo")
      .props.onClick();
    await view.waitFor(
      () =>
        dialog() === null &&
        noticeSectionWithTitle()?.find(
          (n) => n.type === "button" && n.text() === "Mở vị trí vừa tạo",
        ) != null,
    );
    const deferredSvg = noticeSectionWithTitle().find((n) => n.type === "svg");
    assert.ok(deferredSvg);
    assert.equal(
      String(deferredSvg.props.className).includes("text-success"),
      false,
      "deferred incomplete step-4 notice must not render green kind='success'",
    );
  } finally {
    if (prevConfirm === undefined) delete globalThis.window.confirm;
    else globalThis.window.confirm = prevConfirm;
    view.unmount();
    session.clear();
  }
});

test("pos-fix/2: returning after an unknown-outcome command keeps the detailed error message across layout-before-passive timing", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  async function runScenario(mode) {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const pos = {
      ...SAMPLE_POSITION,
      id: `pos-fix2-${mode}`,
      title: `Vị trí lỗi 503 (${mode})`,
      revision: 2,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "absent",
        rubric_id: null,
      },
    };
    const errorText = `Máy chủ tạm gián đoạn (${mode}).`;
    let resolvePost = null;

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return { response: { ok: true, status: 200 }, data: pos };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: (apiPath) => {
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return new Promise((resolve) => {
            resolvePost = resolve;
          });
        }
        return Promise.resolve({
          response: { ok: false, status: 404 },
          error: {},
        });
      },
    });

    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: pos.id },
    });
    try {
      await view1.waitFor(
        () =>
          view1.find((n) => n.type === "button" && n.text() === "Sửa tên")
            ?.props.disabled === false,
      );
      view1
        .find((n) => n.type === "button" && n.text() === "Sửa tên")
        .props.onClick();
      await view1.flush();
      const renameInput = view1.find(
        (n) => n.type === "input" && n.props?.value === pos.title,
      );
      assert.ok(renameInput);
      renameInput.props.onChange({ target: { value: `${pos.title} mới` } });
      await view1.flush();
      view1
        .find((n) => n.props?.role === "dialog")
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view1.flush();
      await view1.waitFor(() => resolvePost !== null);

      if (mode === "mounted-503") {
        resolvePost({
          response: { ok: false, status: 503 },
          error: { code: "DATABASE_UNAVAILABLE", message: errorText },
        });
        await view1.waitFor(
          () =>
            view1.text().includes(errorText) &&
            view1.text().includes("Thao tác đang chờ xác nhận"),
        );
      }
    } finally {
      view1.unmount();
    }

    if (mode === "detached-503") {
      resolvePost({
        response: { ok: false, status: 503 },
        error: { code: "DATABASE_UNAVAILABLE", message: errorText },
      });
      await new Promise((r) => setTimeout(r, 0));
    }

    // Mirror React commit phases: layout effects run synchronously before microtasks,
    // while passive useEffect hooks flush together in a subsequent macrotask.
    const origUseEffect = HarnessReact.useEffect;
    const origUseLayoutEffect = HarnessReact.useLayoutEffect;
    const passiveQueue = [];
    let passiveTimer = null;
    const flushPassive = () => {
      passiveTimer = null;
      const batch = passiveQueue.splice(0);
      for (const entry of batch) {
        if (!entry.cancelled) {
          const cleanup = entry.fn();
          entry.cleanup = typeof cleanup === "function" ? cleanup : null;
        }
      }
    };
    HarnessReact.useLayoutEffect = origUseEffect;
    HarnessReact.useEffect = (fn, deps) => {
      origUseEffect(() => {
        const entry = { fn, cleanup: null, cancelled: false };
        passiveQueue.push(entry);
        if (passiveTimer === null) {
          passiveTimer = setTimeout(flushPassive, 0);
        }
        return () => {
          entry.cancelled = true;
          entry.cleanup?.();
          entry.cleanup = null;
        };
      }, deps);
    };

    let view2 = null;
    try {
      view2 = mount(HarnessPositionWorkspace, {
        session,
        access,
        companyId: "comp-1",
        archived: false,
      });
      await view2.waitFor(
        () =>
          view2.find((n) => n.props?.["aria-busy"] === false) !== null &&
          view2.text().includes("Thao tác đang chờ xác nhận"),
      );
      await new Promise((r) => setTimeout(r, 0));
      await view2.flush();

      assert.ok(
        view2.text().includes(errorText),
        `${mode}: detailed error message must survive load() on remount`,
      );
      assert.notEqual(
        view2.find(
          (n) => n.type === "button" && n.text() === "Kiểm tra lại thao tác",
        ),
        null,
      );
    } finally {
      view2?.unmount();
      if (passiveTimer !== null) clearTimeout(passiveTimer);
      HarnessReact.useEffect = origUseEffect;
      HarnessReact.useLayoutEffect = origUseLayoutEffect;
      session.clear();
    }
  }

  await runScenario("mounted-503");
  await runScenario("detached-503");
});

test("pos-fix/3: invalidating RubricSourceFromJd on reload or remount clears jdSourceDraft without false conflict while preserving real conflicts", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { draftStore } = loadTsxModule(
    "apps/desktop/src/positions/workspace-store.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const c5License = (v) =>
    v
      .find(
        (n) =>
          n.type === "fieldset" &&
          n.text().includes("Dùng JD đã duyệt làm nguồn"),
      )
      ?.find(
        (n) =>
          n.type === "textarea" && String(n.props?.id).endsWith("-license"),
      ) ?? null;

  function setupState(tag) {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const scopeKey = JSON.stringify([staffAuthorityKey(session), "comp-1"]);
    const jd1 = {
      ...SAMPLE_JD,
      id: `jd-fix3-1-${tag}`,
      position_id: `pos-fix3-${tag}`,
      version: 1,
      status: "approved",
      content: "JD bản 1 đã duyệt",
    };
    const state = {
      pos: {
        ...SAMPLE_POSITION,
        id: `pos-fix3-${tag}`,
        title: `Vị trí 3 (${tag})`,
        revision: 2,
        archived_at: null,
        current_jd_id: jd1.id,
        readiness: {
          ...SAMPLE_POSITION.readiness,
          authored_requirements: "approved",
          rubric_id: null,
        },
      },
      jds: [jd1],
      sources: [],
      detailGets: 0,
      conflictOnSourcePost: false,
    };

    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [state.pos] },
          };
        }
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          state.detailGets += 1;
          return { response: { ok: true, status: 200 }, data: state.pos };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: state.jds, next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: state.sources, next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (
          apiPath.endsWith("/job-source-versions") &&
          state.conflictOnSourcePost
        ) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "POSITION_REVISION_CONFLICT",
              message: "Vị trí đã có phiên bản mới.",
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    return { session, access, scopeKey, jd1, state };
  }

  // Case 1: remote draft JD v2 + reload -> jdSourceDraft clears, no false conflict, form stays unlocked.
  {
    const { session, access, scopeKey, jd1, state } = setupState("draft-jd");
    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: state.pos.id },
    });
    try {
      await view.waitFor(() => c5License(view) !== null);
      c5License(view).props.onChange({
        target: { value: "Quyền riêng cho JD bản 1." },
      });
      await view.flush();
      assert.ok(view.text().includes("Có nội dung chưa lưu."));

      const jd2 = {
        ...jd1,
        id: "jd-fix3-2-draft-jd",
        version: 2,
        status: "draft",
        content: "JD bản 2 nháp của đồng nghiệp",
        previous_jd_id: jd1.id,
      };
      state.jds = [jd1, jd2];
      state.pos = {
        ...state.pos,
        revision: 3,
        current_jd_id: jd2.id,
        readiness: {
          ...state.pos.readiness,
          authored_requirements: "draft",
        },
      };

      view
        .find(
          (n) =>
            n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          state.detailGets >= 2 &&
          c5License(view) === null &&
          view.find((n) => n.props?.["aria-busy"] === false) !== null,
      );

      assert.equal(view.text().includes("Dữ liệu đã thay đổi"), false);
      assert.equal(
        view.find((n) => n.type === "button" && n.text() === "Áp dụng lại"),
        null,
      );
      assert.equal(view.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(
        view.find((n) => n.type === "button" && n.text() === "Sửa tên")?.props
          .disabled,
        false,
      );
      assert.equal(draftStore(session).get(scopeKey)?.conflict, false);
      assert.equal(draftStore(session).get(scopeKey)?.jdSourceDraft, null);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Case 2: remote approved source + remount -> jdSourceDraft clears, no false conflict.
  {
    const { session, access, scopeKey, state } = setupState("approved-source");
    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: state.pos.id },
    });
    try {
      await view1.waitFor(() => c5License(view1) !== null);
      c5License(view1).props.onChange({
        target: { value: "Quyền riêng trước khi rời trang." },
      });
      await view1.flush();
    } finally {
      view1.unmount();
    }

    state.sources = [
      {
        ...SAMPLE_SOURCE,
        id: "src-fix3-approved",
        position_id: state.pos.id,
        status: "approved",
      },
    ];
    state.pos = { ...state.pos, revision: 3 };

    const view2 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
    });
    try {
      await view2.waitFor(
        () =>
          state.detailGets >= 2 &&
          c5License(view2) === null &&
          view2.find((n) => n.props?.["aria-busy"] === false) !== null,
      );
      assert.equal(view2.text().includes("Dữ liệu đã thay đổi"), false);
      assert.equal(view2.text().includes("Có nội dung chưa lưu."), false);
      assert.equal(
        view2.find((n) => n.type === "button" && n.text() === "Sửa tên")?.props
          .disabled,
        false,
      );
      assert.equal(draftStore(session).get(scopeKey)?.conflict, false);
      assert.equal(draftStore(session).get(scopeKey)?.jdSourceDraft, null);
    } finally {
      view2.unmount();
      session.clear();
    }
  }

  // Case 3: 409 on submitting RubricSourceFromJd after remote source approval -> clicking Tải lại unlocks.
  {
    const { session, access, scopeKey, state } = setupState("409-reload");
    state.conflictOnSourcePost = true;
    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: state.pos.id },
    });
    try {
      await view.waitFor(() => c5License(view) !== null);
      c5License(view).props.onChange({
        target: { value: "Quyền riêng sẽ gặp 409." },
      });
      await view.flush();

      state.sources = [
        {
          ...SAMPLE_SOURCE,
          id: "src-fix3-409",
          position_id: state.pos.id,
          status: "approved",
        },
      ];
      state.pos = { ...state.pos, revision: 3 };

      view
        .find(
          (n) =>
            n.type === "button" && n.text() === "Dùng JD đã duyệt làm nguồn",
        )
        .props.onClick();
      await view.waitFor(() => view.text().includes("Dữ liệu đã thay đổi"));

      view
        .find((n) => n.type === "button" && n.text() === "Tải lại")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          state.detailGets >= 2 &&
          c5License(view) === null &&
          view.find((n) => n.props?.["aria-busy"] === false) !== null,
      );

      assert.equal(view.text().includes("Dữ liệu đã thay đổi"), false);
      assert.equal(
        view.find((n) => n.type === "button" && n.text() === "Sửa tên")?.props
          .disabled,
        false,
      );
      assert.equal(draftStore(session).get(scopeKey)?.conflict, false);
      assert.equal(draftStore(session).get(scopeKey)?.jdSourceDraft, null);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Case 4: remote rename (RubricSourceFromJd still valid) keeps conflict; other dirty area + source approval keeps conflict.
  {
    const { session, access, state } = setupState("still-valid");
    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: state.pos.id },
    });
    try {
      await view.waitFor(() => c5License(view) !== null);
      c5License(view).props.onChange({
        target: { value: "Quyền vẫn còn hợp lệ." },
      });
      await view.flush();

      state.pos = {
        ...state.pos,
        title: "Vị trí 3 đổi tên",
        revision: 3,
      };
      view
        .find(
          (n) =>
            n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view
            .find(
              (n) =>
                n.type === "h2" && "data-position-detail-heading" in n.props,
            )
            ?.text() === "Vị trí 3 đổi tên" &&
          view.find((n) => n.props?.["aria-busy"] === false) !== null,
      );

      assert.ok(view.text().includes("Dữ liệu đã thay đổi"));
      assert.equal(c5License(view)?.props.value, "Quyền vẫn còn hợp lệ.");
    } finally {
      view.unmount();
      session.clear();
    }
  }

  {
    const { session, access, scopeKey, state } = setupState("other-dirty");
    const view = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: state.pos.id },
    });
    try {
      await view.waitFor(() => c5License(view) !== null);
      c5License(view).props.onChange({
        target: { value: "Quyền sẽ bị xóa." },
      });
      view
        .find((n) => n.props?.role === "tab" && n.text() === "Mô tả")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) => n.type === "button" && n.props?.["data-fold"] === "jd-editor",
        )
        .props.onClick();
      await view.flush();
      view
        .find((n) => n.type === "textarea" && n.props?.rows === 5)
        .props.onChange({ target: { value: "JD đang gõ dở cần giữ" } });
      await view.flush();

      state.sources = [
        {
          ...SAMPLE_SOURCE,
          id: "src-fix3-other-dirty",
          position_id: state.pos.id,
          status: "approved",
        },
      ];
      state.pos = { ...state.pos, revision: 3 };

      view
        .find(
          (n) =>
            n.type === "button" && n.props?.["aria-label"] === "Tải lại vị trí",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          state.detailGets >= 2 &&
          c5License(view) === null &&
          view.find((n) => n.props?.["aria-busy"] === false) !== null,
      );

      assert.ok(view.text().includes("Dữ liệu đã thay đổi"));
      assert.equal(draftStore(session).get(scopeKey)?.jdSourceDraft, null);
      assert.equal(draftStore(session).get(scopeKey)?.conflict, true);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("pos-fix/7: under StrictMode double mount effects, switching via openRequest or quick handoff keeps pos-1 detached outcome from leaking", async (t) => {
  const { PositionWorkspace: HarnessPositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  const { saveQuickPositionHandoff, clearQuickPositionHandoff } = loadTsxModule(
    "apps/desktop/src/positions/quick-create-handoff.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    clearQuickPositionHandoff();
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  async function runStrictScenario(mode) {
    const { session, access } = makeSessionAndAccess([
      "position.read",
      "position.write",
    ]);
    const authority = staffAuthorityKey(session);
    let posA = {
      ...SAMPLE_POSITION,
      id: `pos-fix7-a-${mode}`,
      title: `Vị trí 7A (${mode})`,
      revision: 2,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "absent",
        rubric_id: null,
      },
    };
    const posB = {
      ...SAMPLE_POSITION,
      id: `pos-fix7-b-${mode}`,
      title: `Vị trí 7B (${mode})`,
      revision: 1,
      current_jd_id: null,
      readiness: {
        ...SAMPLE_POSITION.readiness,
        authored_requirements: "absent",
        rubric_id: null,
      },
    };
    let resolvePost = null;

    session.client = () => ({
      GET: async (apiPath, options = {}) => {
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: { ...SAMPLE_PAGE, items: [posA, posB] },
          };
        }
        const pid = options.params?.path?.position_id;
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: pid === posA.id ? posA : posB,
          };
        }
        if (apiPath.endsWith("/jd-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/job-source-versions")) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after_version: null },
          };
        }
        if (apiPath.endsWith("/rubric-definitions")) {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after_version: null,
              bounds: SAMPLE_BOUNDS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: (apiPath) => {
        if (
          apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
        ) {
          return new Promise((resolve) => {
            resolvePost = resolve;
          });
        }
        return Promise.resolve({
          response: { ok: false, status: 404 },
          error: {},
        });
      },
    });

    const view1 = mount(HarnessPositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      openRequest: { companyId: "comp-1", positionId: posA.id },
    });
    try {
      await view1.waitFor(
        () =>
          view1.find((n) => n.type === "button" && n.text() === "Sửa tên")
            ?.props.disabled === false,
      );
      view1
        .find((n) => n.type === "button" && n.text() === "Sửa tên")
        .props.onClick();
      await view1.flush();
      const renameInput = view1.find(
        (n) => n.type === "input" && n.props?.value === posA.title,
      );
      assert.ok(renameInput);
      renameInput.props.onChange({
        target: { value: `Vị trí 7A đã đổi (${mode})` },
      });
      await view1.flush();
      view1
        .find((n) => n.props?.role === "dialog")
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view1.flush();
      await view1.waitFor(() => resolvePost !== null);
    } finally {
      view1.unmount();
    }

    posA = {
      ...posA,
      title: `Vị trí 7A đã đổi (${mode})`,
      revision: posA.revision + 1,
    };
    resolvePost({
      response: { ok: true, status: 200 },
      data: { position: posA },
    });
    await new Promise((r) => setTimeout(r, 0));

    const quickCreatedMsg =
      "Đã tạo vị trí, duyệt mô tả công việc và ghi làm nguồn.";
    if (mode === "quick-handoff") {
      saveQuickPositionHandoff({
        authority,
        companyId: "comp-1",
        positionId: posB.id,
        message: quickCreatedMsg,
      });
    }

    // Mirror React <StrictMode> on mount: passive effects run Pass 1 -> Cleanup -> Pass 2
    // on the same Mount 1 closures before the next render commits setSelected(posB.id).
    const origUseEffect = HarnessReact.useEffect;
    const origUseLayoutEffect = HarnessReact.useLayoutEffect;
    const mountEffects = [];
    let strictMountDone = false;
    HarnessReact.useLayoutEffect = origUseEffect;
    HarnessReact.useEffect = (fn, deps) => {
      origUseEffect(() => {
        if (strictMountDone) {
          return fn();
        }
        const entry = { fn, cleanup: null };
        mountEffects.push(entry);
        const cleanup = fn();
        entry.cleanup = typeof cleanup === "function" ? cleanup : null;
        return () => {
          entry.cleanup?.();
          entry.cleanup = null;
        };
      }, deps);
    };
    function StrictMountEnd() {
      origUseEffect(() => {
        if (strictMountDone) return;
        strictMountDone = true;
        for (const entry of mountEffects) {
          entry.cleanup?.();
          entry.cleanup = null;
        }
        for (const entry of mountEffects) {
          const cleanup = entry.fn();
          entry.cleanup = typeof cleanup === "function" ? cleanup : null;
        }
      }, []);
      return null;
    }
    function StrictMountHost(props) {
      return HarnessReact.createElement(
        HarnessReact.Fragment,
        null,
        HarnessReact.createElement(HarnessPositionWorkspace, props),
        HarnessReact.createElement(StrictMountEnd, null),
      );
    }

    let view2 = null;
    try {
      view2 = mount(StrictMountHost, {
        session,
        access,
        companyId: "comp-1",
        archived: false,
        ...(mode === "open-request"
          ? { openRequest: { companyId: "comp-1", positionId: posB.id } }
          : {}),
      });
      await view2.waitFor(
        () =>
          view2
            .find(
              (n) =>
                n.type === "h2" && "data-position-detail-heading" in n.props,
            )
            ?.text() === posB.title &&
          view2.find((n) => n.props?.["aria-busy"] === false) !== null,
      );

      assert.equal(
        view2.text().includes("Đã lưu thay đổi."),
        false,
        `${mode}: pos-1 detached success must not leak onto ${posB.id} under StrictMode`,
      );
      if (mode === "quick-handoff") {
        assert.ok(
          view2.text().includes(quickCreatedMsg),
          "quick-created position must keep its creation notice under StrictMode",
        );
      }

      view2
        .find((n) => n.type === "button" && n.text().includes(posA.title))
        .props.onClick();
      await view2.flush();
      await view2.waitFor(
        () =>
          view2
            .find(
              (n) =>
                n.type === "h2" && "data-position-detail-heading" in n.props,
            )
            ?.text() === posA.title &&
          view2.find((n) => n.props?.["aria-busy"] === false) !== null,
      );

      assert.ok(
        view2.text().includes("Đã lưu thay đổi."),
        `${mode}: pos-1 detached success must still appear when returning to pos-1`,
      );
    } finally {
      view2?.unmount();
      clearQuickPositionHandoff();
      HarnessReact.useEffect = origUseEffect;
      HarnessReact.useLayoutEffect = origUseLayoutEffect;
      session.clear();
    }
  }

  await runStrictScenario("open-request");
  await runStrictScenario("quick-handoff");
});
