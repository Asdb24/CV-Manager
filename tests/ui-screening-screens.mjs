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
  screening: { board_poll_ms: 5000, ai_queue_order: "arrival" },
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
