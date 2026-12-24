import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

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
  realm_key: "synthetic-screening-screens",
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
    realmKey: "synthetic-screening-screens",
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
  assert.ok(
    intakeHtml.includes(
      "AI đọc lần lượt từng CV. Lô nhiều CV có thể mất nhiều giờ; bạn vẫn dùng ứng dụng bình thường trong lúc chờ, chỉ cần đừng tắt ứng dụng.",
    ),
  );
  assert.ok(intakeHtml.includes("Bắt đầu nạp 0 CV"));
  assert.equal(intakeHtml.includes("tối đa"), false);

  const fakeFile = new File(["%PDF-1.4"], "cv-mau.pdf", {
    type: "application/pdf",
  });
  const readyFile = new File(["%PDF-1.4"], "cv-du.pdf", {
    type: "application/pdf",
  });
  const confirmFixRow = {
    ...draftRow(
      "row-1",
      fakeFile,
      { display_name: "", email: "mau@example.com", phone: "" },
      null,
      null,
    ),
    check: "done",
    group: "fix",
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
  const confirmReadyRow = {
    ...draftRow(
      "row-2",
      readyFile,
      { display_name: "Nguyễn Đủ", email: "du@example.com", phone: "" },
      null,
      null,
    ),
    check: "done",
    group: "ready",
    matches: [],
  };
  const confirmHtml = render(
    h(ConfirmTable, {
      rows: [confirmFixRow, confirmReadyRow],
      disabled: false,
      onPerson: noop,
      onChoice: noop,
      onRecheck: noop,
      onReuseAll: noop,
      onRemove: noop,
    }),
  );
  assert.ok(confirmHtml.includes("Cần xử lý (1)"));
  assert.ok(confirmHtml.includes("Đã đủ thông tin (1)"));
  assert.ok(confirmHtml.includes('data-ready-toggle=""'));
  assert.ok(confirmHtml.includes('aria-expanded="false"'));
  assert.ok(confirmHtml.includes("cv-mau.pdf"));
  assert.equal(confirmHtml.includes("cv-du.pdf"), false);
  assert.ok(confirmHtml.includes('role="alert"'));
  assert.ok(confirmHtml.includes('role="combobox"'));
  assert.ok(confirmHtml.includes('data-row-control="remove"'));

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
  "screening/client.ts",
  "screening/estimate.ts",
  "screening/matching.ts",
  "screening/orchestrator.ts",
  "screening/queue-note.ts",
  "screening/store.ts",
]);

function screeningFiles() {
  const files = [];
  const absDir = path.join(ROOT, "apps/desktop/src/screening");
  for (const entry of readdirSync(absDir)) {
    if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      files.push(path.join(absDir, entry));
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

test("Part 4a screening AST & source invariants: portals, focus return, no legacy primitives/classes/sketch/forbidden SK features, <= 700 lines", () => {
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

  for (const filePath of screeningFiles()) {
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
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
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

test("the error sits on the control that fixes it", () => {
  const { ConfirmTable: HarnessConfirmTable } = loadTsxModule(
    "apps/desktop/src/screening/confirm-table.tsx",
  );
  const { draftRow: harnessDraftRow } = loadTsxModule(
    "apps/desktop/src/screening/matching.ts",
  );
  const missingContactRow = {
    ...harnessDraftRow(
      "row-nocontact",
      new File(["%PDF-1.4"], "thieu-lien-he.pdf", { type: "application/pdf" }),
      { display_name: "Nguyễn Văn A", email: "", phone: "" },
      null,
      null,
    ),
    check: "done",
    group: "fix",
    matches: [],
  };
  const view = mount(HarnessConfirmTable, {
    rows: [missingContactRow],
    disabled: false,
    onPerson: noop,
    onChoice: noop,
    onRecheck: noop,
    onReuseAll: noop,
    onRemove: noop,
  });
  try {
    const emailInput = view.find(
      (n) => n.type === "input" && n.props["data-row-control"] === "email",
    );
    const nameInput = view.find(
      (n) =>
        n.type === "input" && n.props["data-row-control"] === "display_name",
    );
    const alertNode = view.find((n) => n.props.role === "alert");
    assert.ok(emailInput);
    assert.ok(nameInput);
    assert.ok(alertNode);
    assert.equal(emailInput.props["aria-invalid"], true);
    assert.equal(emailInput.props["aria-describedby"], alertNode.props.id);
    assert.equal(nameInput.props["aria-invalid"], undefined);
    assert.equal(nameInput.props["aria-describedby"], undefined);
  } finally {
    view.unmount();
  }
});

test("one button reuses every clear match", async () => {
  const { ConfirmTable: HarnessConfirmTable } = loadTsxModule(
    "apps/desktop/src/screening/confirm-table.tsx",
  );
  const { draftRow: harnessDraftRow } = loadTsxModule(
    "apps/desktop/src/screening/matching.ts",
  );
  const matchRow = (id, name, candId, email) => ({
    ...harnessDraftRow(
      id,
      new File(["%PDF-1.4"], `${id}.pdf`, { type: "application/pdf" }),
      { display_name: name, email, phone: "" },
      null,
      null,
    ),
    check: "done",
    group: "fix",
    matches: [
      {
        id: candId,
        display_name: name,
        email,
        phone: null,
        revision: 1,
        scope_id: "scope-1",
      },
    ],
  });
  const row1 = matchRow("r1", "Nguyễn Một", "cand-1", "mot@example.test");
  const row2 = matchRow("r2", "Trần Hai", "cand-2", "hai@example.test");
  let reuseCalls = 0;
  const baseProps = {
    disabled: false,
    onPerson: noop,
    onChoice: noop,
    onRecheck: noop,
    onReuseAll: () => {
      reuseCalls += 1;
    },
    onRemove: noop,
  };
  const view = mount(HarnessConfirmTable, { ...baseProps, rows: [row1, row2] });
  try {
    const bulkBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.text().trim() === "Dùng ứng viên có sẵn cho 2 CV",
    );
    assert.ok(bulkBtn);
    assert.ok(view.text().includes("Xem 2 ứng viên khớp"));
    bulkBtn.props.onClick();
    assert.equal(reuseCalls, 1);

    view.rerender({ ...baseProps, rows: [row1] });
    await view.flush();
    assert.equal(
      view.find(
        (n) =>
          n.type === "button" && n.text().includes("Dùng ứng viên có sẵn cho"),
      ),
      null,
    );
  } finally {
    view.unmount();
  }
});

function walkHostTree(nodes, visit) {
  for (const node of nodes) {
    if (node && typeof node === "object" && Array.isArray(node.children)) {
      if (visit(node)) return true;
      if (walkHostTree(node.children, visit)) return true;
    }
  }
  return false;
}

function findHostIn(rootNode, pred) {
  let found = null;
  walkHostTree(rootNode.children, (node) => {
    if (pred(node)) {
      found = node;
      return true;
    }
    return false;
  });
  return found;
}

function wireFormSelector(formNode) {
  formNode.querySelector = (selector) => {
    const rowControl =
      /^\[data-draft-row="([^"]+)"\] \[data-row-control="([^"]+)"\]$/u.exec(
        selector,
      );
    if (rowControl) {
      const row = findHostIn(
        formNode,
        (n) => n.props?.["data-draft-row"] === rowControl[1],
      );
      return row
        ? findHostIn(
            row,
            (n) => n.props?.["data-row-control"] === rowControl[2],
          )
        : null;
    }
    if (selector === "[data-ready-toggle]") {
      return findHostIn(
        formNode,
        (n) => n.props?.["data-ready-toggle"] !== undefined,
      );
    }
    if (selector === "[data-choose-files]") {
      return findHostIn(
        formNode,
        (n) => n.props?.["data-choose-files"] !== undefined,
      );
    }
    return null;
  };
}

function sampleBatchMetadata() {
  const kinds = ["source", "consent", "retention", "erasure", "resource"];
  return {
    next_after: null,
    source_kinds: ["staff_entry", "candidate_provided", "referral"],
    constraints: {
      name_characters: 120,
      email_characters: 160,
      phone_characters: 40,
      source_characters: 500,
      reason_characters: 500,
      search_characters: 120,
    },
    policies: kinds.map((kind) => ({
      id: `pol-${kind}`,
      kind,
      version: "v1",
      description: `Chính sách ${kind}`,
      owner_role: "agency-admin",
      expires_at: "2099-01-01T00:00:00Z",
      source_kinds: ["staff_entry", "candidate_provided", "referral"],
    })),
  };
}

test("dropping 250 files accepts all 250, paginates groups at 50, and Start focuses missing-contact row 120", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  let holdRechecks = false;
  let failedCheckCalls = 0;
  session.client = () => ({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/candidates/metadata") {
        return {
          response: { ok: true, status: 200 },
          data: sampleBatchMetadata(),
        };
      }
      if (apiPath === "/staff/v1/intake/limits") {
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10 * 1024 * 1024 },
        };
      }
      if (apiPath === "/staff/v1/candidates") {
        if (holdRechecks) {
          return new Promise((_resolve, reject) => {
            options?.signal?.addEventListener("abort", () => {
              reject(new DOMException("aborted", "AbortError"));
            });
          });
        }
        failedCheckCalls += 1;
        return {
          response: { ok: false, status: 503 },
          error: { code: "DATABASE_UNAVAILABLE", message: "Tạm lỗi kết nối." },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/intake/preview") {
        const file = options.bodySerializer();
        const num = Number(file.name.replace(/\D/gu, ""));
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: `Ứng viên ${String(num)}`,
            contacts:
              num < 120
                ? [{ kind: "email", value: `u${String(num)}@example.test` }]
                : [],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const files = Array.from({ length: 250 }, (_, index) => {
    const num = String(index + 1).padStart(3, "0");
    return new File(["%PDF-1.4"], `cv-${num}.pdf`, { type: "application/pdf" });
  });

  const view = mount(HarnessIntakeDialog, {
    session,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend",
    progressIntervalMs: 5000,
    syntheticAttestation: false,
    onClose: noop,
    onStarted: noop,
  });
  try {
    await view.waitFor(
      () => !view.text().includes("Đang tải chính sách ứng viên"),
    );
    const picker = view.find(
      (n) => n.type === "input" && n.props.type === "file",
    );
    assert.ok(picker);
    picker.props.onChange({ target: { files, value: "" } });

    await view.waitFor(
      () =>
        failedCheckCalls >= 119 &&
        view.text().includes("Cần xử lý (250)") &&
        view.text().includes("Bắt đầu nạp 250 CV") &&
        !view.text().includes("Đang kiểm tra trùng"),
      10_000,
    );

    const draftRows = () =>
      view.findAll(
        (n) => n.type === "tr" && n.props["data-draft-row"] !== undefined,
      );
    assert.equal(draftRows().length, 50);

    const moreBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Hiện thêm 50 CV",
    );
    assert.ok(moreBtn);
    moreBtn.props.onClick();
    await view.flush();
    assert.equal(draftRows().length, 100);
    assert.equal(
      view.find((n) => n.props["aria-label"] === "Email của cv-120.pdf"),
      null,
    );

    const form = view.find((n) => n.type === "form");
    assert.ok(form);
    wireFormSelector(form);

    holdRechecks = true;
    form.props.onSubmit({ preventDefault() {} });
    await view.flush();

    assert.equal(draftRows().length, 150);
    assert.equal(
      globalThis.document.activeElement?.props["aria-label"],
      "Email của cv-120.pdf",
    );
    assert.ok(
      view.text().includes("cv-120.pdf: Nhập email hoặc số điện thoại."),
    );
  } finally {
    view.unmount();
  }
});

test("editing row 1 then clicking Bỏ on row 3 removes only row 3", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/candidates/metadata") {
        return {
          response: { ok: true, status: 200 },
          data: sampleBatchMetadata(),
        };
      }
      if (apiPath === "/staff/v1/intake/limits") {
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10 * 1024 * 1024 },
        };
      }
      if (apiPath === "/staff/v1/candidates") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/intake/preview") {
        const file = options.bodySerializer();
        const num = Number(file.name.replace(/\D/gu, ""));
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: "",
            contacts: [
              { kind: "email", value: `u${String(num)}@example.test` },
            ],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const files = [1, 2, 3].map(
    (num) =>
      new File(["%PDF-1.4"], `dong-${String(num)}.pdf`, {
        type: "application/pdf",
      }),
  );

  const view = mount(HarnessIntakeDialog, {
    session,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend",
    progressIntervalMs: 5000,
    syntheticAttestation: false,
    onClose: noop,
    onStarted: noop,
  });
  try {
    await view.waitFor(
      () => !view.text().includes("Đang tải chính sách ứng viên"),
    );
    const picker = view.find(
      (n) => n.type === "input" && n.props.type === "file",
    );
    assert.ok(picker);
    picker.props.onChange({ target: { files, value: "" } });

    await view.waitFor(
      () =>
        view.text().includes("Cần xử lý (3)") &&
        !view.text().includes("Đang kiểm tra trùng"),
    );

    const form = view.find((n) => n.type === "form");
    assert.ok(form);
    wireFormSelector(form);
    const rows = view.findAll(
      (n) => n.type === "tr" && n.props["data-draft-row"] !== undefined,
    );
    assert.equal(rows.length, 3);
    const [row1, , row3] = rows;
    const row1Name = findHostIn(
      row1,
      (n) => n.props?.["aria-label"] === "Họ và tên của dong-1.pdf",
    );
    const row3Remove = findHostIn(
      row3,
      (n) => n.props?.["aria-label"] === "Bỏ dong-3.pdf khỏi lô",
    );
    assert.ok(row1Name);
    assert.ok(row3Remove);
    row1Name.closest = (sel) => (sel === "[data-draft-row]" ? row1 : null);
    row3Remove.closest = (sel) => (sel === "[data-draft-row]" ? row3 : null);

    // Focus row 1 and fix its missing name: row 1 stays held in "Cần xử lý (3)".
    form.props.onFocus({ target: row1Name });
    row1Name.props.onChange({ target: { value: "Nguyễn Một" } });
    await view.flush();
    assert.ok(view.text().includes("Cần xử lý (3)"));

    // Pointer down + focus on row 3's Bỏ must NOT regroup row 1 before mouseup/click.
    form.props.onPointerDownCapture();
    form.props.onFocus({ target: row3Remove });
    await view.flush();
    assert.ok(view.text().includes("Cần xử lý (3)"));

    // Pointer up + click removes ONLY row 3; macrotask releases hold so row 1 moves to ready.
    globalThis.window.dispatchEvent(new Event("pointerup"));
    row3Remove.props.onClick();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await view.flush();

    assert.ok(view.text().includes("Bắt đầu nạp 2 CV"));
    assert.ok(view.text().includes("Cần xử lý (1)"));
    assert.ok(view.text().includes("Đã đủ thông tin (1)"));
    assert.ok(view.text().includes("dong-2.pdf"));
    assert.equal(view.text().includes("dong-3.pdf"), false);

    // Opening the ready group shows row 1 with its edited name preserved.
    const readyToggle = view.find(
      (n) => n.props["data-ready-toggle"] !== undefined,
    );
    assert.ok(readyToggle);
    readyToggle.props.onClick();
    await view.flush();
    assert.ok(view.text().includes("dong-1.pdf"));
    assert.ok(view.text().includes("Nguyễn Một"));
  } finally {
    view.unmount();
  }
});
