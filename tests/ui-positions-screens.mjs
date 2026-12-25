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
globalThis.window ??= new EventTarget();

const { UIProvider } = await import("@cv/ui");
const { MemorySessionState } = await import("@cv/api-client/session");
const { FoldButton } = await import("../apps/desktop/src/fold-button.tsx");
const { PositionWorkspace } =
  await import("../apps/desktop/src/positions/workspace.tsx");
const { positionReadinessReason, readyForApplications } =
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
const { DEFAULT_ENGINE, DEFAULT_POLICY } =
  await import("../apps/desktop/src/positions/rubric-policy.ts");
const { weightTotal } =
  await import("../apps/desktop/src/positions/rubric-weights.ts");
const { RubricEditorBlock, RubricHistoryDetails, rubricApprovalBlocker } =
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
  return h(RubricForm, { ...props, rows });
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

test("PositionWorkspace combines company name, Đổi công ty, and Tạo vị trí into one header row and enforces permissions", () => {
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
    }),
  );
  assert.ok(referenceHtml.includes('data-cv-screen=""'));
  assert.ok(referenceHtml.includes('role="region"'));
  assert.ok(referenceHtml.includes('aria-label="Vị trí và tiêu chí đánh giá"'));
  const headerSection =
    referenceHtml.match(/<section\b[^>]*>[\s\S]*?<\/section>/u)?.[0] ?? "";
  assert.ok(headerSection.includes("Công ty Mẫu Alpha"));
  assert.ok(headerSection.includes("Đổi công ty"));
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

  // Denied user with companyHeader still gets company name + Đổi công ty, never Tạo vị trí.
  const denied = makeSessionAndAccess(["company.read"]);
  const deniedHtml = render(
    h(PositionWorkspace, {
      session: denied.session,
      access: denied.access,
      companyId: "comp-1",
      archived: false,
      companyHeader: { ...companyHeader, readOnly: true },
    }),
  );
  assert.ok(deniedHtml.includes('data-cv-screen=""'));
  assert.ok(deniedHtml.includes("Công ty Mẫu Alpha"));
  assert.ok(deniedHtml.includes("Đổi công ty"));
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
    h(FormWithRows, {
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
    const rows = harnessUseRubricRows(def.criteria.length);
    return HarnessReact.createElement(HarnessRubricForm, {
      value: def,
      change: setDef,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      rows,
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
      h(FormWithRows, {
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
    const badge = extractWeightBadge(html);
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
    const badge = extractWeightBadge(html);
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
    "JD bản 3 còn là bản nháp: duyệt JD ở thẻ Mô tả, rồi bấm “Dùng JD bản … đang dùng” ở đầu biểu mẫu này.",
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
    "Nguồn “Tài liệu phỏng vấn” (bản 2) còn là bản nháp: mở từng tiêu chí, mở mục “Nâng cao”, bỏ chọn bản này và chọn bản đã duyệt (chưa có thì duyệt nguồn ở thẻ Nguồn trước).",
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
      "JD bản 3 còn là bản nháp: duyệt JD ở thẻ Mô tả, rồi bấm “Dùng JD bản … đang dùng” ở đầu biểu mẫu này.",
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
  const jd1 = { ...SAMPLE_JD, id: "jd-1", version: 1, source: null };
  const jd2 = { ...SAMPLE_JD, id: "jd-2", version: 2, source: "Khách hàng" };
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
    // Legacy JD with source: null opens without a false unsaved draft.
    latest.useJd(jd1);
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
  });
  try {
    await view.waitFor(
      () =>
        view.find((n) => n.props?.role === "tab" && n.text() === "Tiêu chí") !==
          null && !view.text().includes("Đang tải danh sách vị trí"),
    );

    // Approving a source announces "Đã duyệt nguồn."
    view
      .find((n) => n.props?.role === "tab" && n.text() === "Nguồn")
      .props.onClick();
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
      .find((n) => n.props?.role === "tab" && n.text() === "Tiêu chí")
      .props.onClick();
    await view.flush();
    view
      .find((n) => n.type === "button" && n.text() === "Soạn bộ tiêu chí mới")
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
    assert.ok(view.text().includes("Kết quả kiểm tra từ máy chủ"));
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
    assert.equal(jd1Options.length, 2);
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
    const critTitle = view.find(
      (n) => n.type === "input" && n.props?.value === "Lập sổ cái",
    );
    assert.ok(critTitle);
    critTitle.props.onChange({ target: { value: "Lập sổ cái tổng hợp" } });
    await view.flush();
    assert.equal(warningCheckbox().props["aria-checked"], false);

    // 409 without error.quality keeps the earlier quality report.
    failNextRubricWith409 = true;
    view
      .find((n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới")
      .props.onClick();
    await view.waitFor(() => view.text().includes("Áp dụng lại"));
    assert.ok(view.text().includes("Kết quả kiểm tra từ máy chủ"));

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
  });
  try {
    await remounted.waitFor(
      () =>
        remounted.find(
          (n) => n.type === "button" && n.text() === "Soạn bộ tiêu chí mới",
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
    assert.ok(view.text().includes("100/100"));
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
    assert.ok(view.text().includes("100/100"));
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

    // Decimal comma converts on blur via decimalInput.
    weightInput().props.onChange({ target: { value: "70,25" } });
    await view.flush();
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
    formHtml.includes("Trọng số do AI gợi ý, khách hàng chưa xác nhận."),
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
      rubricAfter: null,
      jds: [SAMPLE_JD],
      sources: [SAMPLE_SOURCE],
      disabled: false,
      onUseRubric: noop,
      onMore: noop,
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
        .includes("Trọng số do AI gợi ý, khách hàng chưa xác nhận."),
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
        .includes("Trọng số do AI gợi ý, khách hàng chưa xác nhận."),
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
      reapplyBlocked: false,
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
