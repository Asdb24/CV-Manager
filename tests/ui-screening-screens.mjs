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
const { ScreeningBoardPage } =
  await import("../apps/desktop/src/screening/board.tsx");
const { aiRemainingMs } =
  await import("../apps/desktop/src/screening/ai-status.tsx");
const { ConfirmedTable, ESTIMATE_LABEL, PendingTable } =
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
const { GROUP_PAGE_SIZE, draftRow, openBands, pendingGroups } =
  await import("../apps/desktop/src/screening/matching.ts");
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
    source_document_id: "doc-2",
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
    source_document_id: "doc-3",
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
  ai_ms_per_cv: 45_000,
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
      onOpenIntake: noop,
    }),
  );
  assert.ok(entryCanIntake.includes('data-cv-screen=""'));
  assert.ok(entryCanIntake.includes("Nạp CV"));
  assert.match(entryCanIntake, /<button\b[^>]*>[\s\S]*Nạp CV<\/button>/u);

  const entryReadOnly = render(
    h(ScreeningEntry, {
      session,
      positionId: "pos-1",
      positionTitle: "Kỹ sư Backend (mẫu)",
      canIntake: false,
      readiness: SAMPLE_POSITION.readiness,
      onOpenIntake: noop,
    }),
  );
  assert.equal(
    /<button\b[^>]*>[\s\S]*Nạp CV<\/button>/u.test(entryReadOnly),
    false,
  );

  const boardHtml = render(
    h(ScreeningBoardPage, {
      session,
      runId: "run-1",
      blocked: false,
      pollMs: 5000,
      aiQueueOrder: "arrival",
      onOpenPosition: noop,
    }),
  );
  assert.ok(boardHtml.includes('data-cv-screen=""'));
  assert.ok(boardHtml.includes("Lượt sàng lọc"));
  assert.ok(boardHtml.includes("Đang tải bảng sàng lọc…"));
  assert.ok(boardHtml.includes("Về vị trí tuyển dụng"));

  const confirmedHtml = render(
    h(ConfirmedTable, {
      rows: [SAMPLE_CONFIRMED_ROW, SAMPLE_CONFIRMED_UNKNOWN_ROW],
      limit: GROUP_PAGE_SIZE,
      onMore: noop,
    }),
  );
  assert.ok(confirmedHtml.includes("Nguyễn Văn Mẫu"));
  assert.ok(confirmedHtml.includes("4,25"));
  assert.ok(confirmedHtml.includes("Chưa xác định"));
  assert.ok(confirmedHtml.includes("Chấm điểm"));
  assert.equal(confirmedHtml.includes("Mở chấm điểm"), false);
  // Vietnamese fallback must not carry font-mono.
  assert.doesNotMatch(confirmedHtml, /font-mono[^>]*>Chưa xác định/u);

  const changes = new Map([
    [SAMPLE_PENDING_FULL_ROW.application_id, { before: 3, after: 1 }],
  ]);
  const sampleGroups = pendingGroups(
    [SAMPLE_PENDING_FULL_ROW, SAMPLE_PENDING_PARTIAL_ROW],
    {
      canWrite: true,
      autoQueue: false,
      intakeActive: false,
      failures: new Map(),
    },
  );
  const pendingHtml = render(
    h(PendingTable, {
      groups: sampleGroups,
      working: null,
      onRerun: noop,
      onRead: noop,
      changes,
      now: Date.parse("2026-12-10T08:05:00Z"),
      openGroups: openBands(new Map(), sampleGroups),
      onToggleGroup: noop,
      bandLimits: {},
      onMoreBand: noop,
    }),
  );
  assert.ok(pendingHtml.includes('scope="rowgroup"'));
  assert.ok(pendingHtml.includes("Thứ tự do AI gợi ý, chưa phải điểm."));
  assert.equal(pendingHtml.includes("Mở từng hồ sơ để chấm."), false);
  assert.equal(
    pendingHtml.includes("Xếp theo ước tính của AI, chưa phải điểm."),
    false,
  );
  assert.equal(pendingHtml.includes("Cách xếp thứ tự"), false);
  assert.ok(pendingHtml.includes(ESTIMATE_LABEL));
  assert.ok(pendingHtml.includes(PARTIAL_LABEL));
  assert.ok(pendingHtml.includes("4,10"));
  assert.ok(pendingHtml.includes("3,75"));
  assert.ok(
    pendingHtml.includes("Đã rõ 60% trọng số (1/2 tiêu chí) — chưa đủ"),
  );
  assert.ok(pendingHtml.includes("Kỹ năng PostgreSQL"));
  assert.ok(pendingHtml.includes("Tiêu chí bắt buộc chưa rõ"));
  assert.ok(pendingHtml.includes("Lên 2 bậc"));
  assert.ok(pendingHtml.includes("Trước thứ 3, nay thứ 1"));
  assert.ok(pendingHtml.includes("Nên đọc kỹ: Kỹ năng liệt kê hoặc lặp nhiều"));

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
  assert.ok(intakeHtml.includes("Nạp CV · Kỹ sư Backend (mẫu)"));
  assert.equal(intakeHtml.includes("Sàng lọc lô"), false);
  assert.ok(intakeHtml.includes('aria-label="Nạp CV"'));
  assert.ok(intakeHtml.includes("sr-only w-px! min-w-0! p-0!"));
  assert.ok(intakeHtml.includes("data-choose-files"));
  assert.ok(
    intakeHtml.indexOf("data-choose-files") <
      intakeHtml.indexOf("Tên lượt sàng lọc"),
    "file drop zone must stand above the run title input",
  );
  assert.ok(intakeHtml.includes("mỗi ứng viên được ghi nhận đồng ý riêng."));
  assert.ok(
    intakeHtml.includes(
      "Lô nhiều CV có thể mất nhiều giờ, đừng tắt ứng dụng khi đang chờ.",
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
  assert.ok(progressHtml.includes("Thử lại 1 CV chưa xong"));
  assert.equal(progressHtml.includes(">Bước<"), false);
  assert.ok(progressHtml.includes("Dừng ở bước: Tạo ứng viên"));

  const rescoreWriterHtml = render(
    h(RescoreAction, {
      session,
      board: SAMPLE_BOARD,
      canWrite: true,
      blocked: false,
    }),
  );
  assert.ok(rescoreWriterHtml.includes("Xem thứ tự theo tiêu chí mới"));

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
  assert.ok(rescoreExistingHtml.includes("Mở lượt xếp lại theo phiên bản 2"));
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
    running: true,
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
    assert.ok(html.includes("Đang ẩn tên nên không sửa được ở đây"));
    assert.equal(html.includes("chấm ẩn danh"), false);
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

test("the remaining AI time counts a batch's shared time once and waits for a first pace", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const running = {
    ai_job: { state: "running", started_at: "2026-12-25T11:58:30Z" },
  };
  const queued = { ai_job: { state: "queued", started_at: null } };
  const items = [
    running,
    running,
    queued,
    { ai_job: { state: "completed", started_at: "2026-12-25T11:50:00Z" } },
    { ai_job: null },
  ];
  assert.deepEqual(aiRemainingMs({ items, ai_ms_per_cv: 60_000 }, now), {
    jobs: 3,
    ms: 90_000,
  });
  // A slow batch never counts against the CVs behind it.
  assert.equal(aiRemainingMs({ items, ai_ms_per_cv: 30_000 }, now).ms, 30_000);
  assert.deepEqual(aiRemainingMs({ items, ai_ms_per_cv: null }, now), {
    jobs: 3,
    ms: null,
  });
});

test("ScreeningEntry locks Nạp CV with tab guidance while keeping earlier runs", async () => {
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
    onOpenIntake: noop,
  });
  try {
    await draftView.waitFor(() => draftView.text().includes("Lô tháng 11"));
    assert.deepEqual(calls, ["/staff/v1/screening-runs"]);
    const btn = draftView.find(
      (n) => n.type === "button" && n.text().includes("Nạp CV"),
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
    onOpenIntake: noop,
  });
  try {
    await noRubricView.waitFor(() =>
      noRubricView.text().includes("Lô tháng 11"),
    );
    assert.deepEqual(calls, ["/staff/v1/screening-runs"]);
    const btn = noRubricView.find(
      (n) => n.type === "button" && n.text().includes("Nạp CV"),
    );
    assert.ok(btn);
    assert.equal(btn.props.disabled, true);
    assert.ok(noRubricView.text().includes("Tiêu chí"));
  } finally {
    noRubricView.unmount();
  }

  // Ready position hands the target to onOpenIntake instead of mounting a local dialog.
  const openedTargets = [];
  const readyView = mount(HarnessScreeningEntry, {
    session,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend (mẫu)",
    canIntake: true,
    readiness: SAMPLE_POSITION.readiness,
    onOpenIntake: (target) => {
      openedTargets.push(target);
    },
  });
  try {
    await readyView.waitFor(() => readyView.text().includes("Lô tháng 11"));
    const btn = readyView.find(
      (n) => n.type === "button" && n.text().includes("Nạp CV"),
    );
    assert.ok(btn);
    assert.equal(btn.props.disabled, false);
    btn.props.onClick();
    await readyView.flush();
    assert.deepEqual(openedTargets, [
      { positionId: "pos-1", positionTitle: "Kỹ sư Backend (mẫu)" },
    ]);
    assert.equal(
      readyView.find((n) => n.props.role === "dialog"),
      null,
    );
  } finally {
    readyView.unmount();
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

function wireRowClosest(rootNode) {
  const walk = (nodes, currentRow) => {
    for (const node of nodes) {
      if (!node || typeof node !== "object" || !Array.isArray(node.children))
        continue;
      const row =
        node.props?.["data-draft-row"] !== undefined ? node : currentRow;
      if (row) {
        node.closest = (sel) => (sel === "[data-draft-row]" ? row : null);
      }
      walk(node.children, row);
    }
  };
  walk(rootNode.children, null);
}

function wireFormSelector(formNode) {
  formNode.querySelector = (selector) => {
    wireRowClosest(formNode);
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
    const consentField =
      /^\[data-batch-consent\] \[data-field="([^"]+)"\]$/u.exec(selector);
    if (consentField) {
      const block = findHostIn(
        formNode,
        (n) => n.props?.["data-batch-consent"] !== undefined,
      );
      return block
        ? findHostIn(block, (n) => n.props?.["data-field"] === consentField[1])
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

test("dropping 250 files accepts all 250, paginates groups at 50, and Start focuses missing-contact row 101", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  let holdRechecks = false;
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
            display_name: `Ứng viên ${String(num)}`,
            contacts: [],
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
        view.text().includes("Cần xử lý (250)") &&
        view.text().includes("Bắt đầu nạp 250 CV") &&
        !view.text().includes("Đang kiểm tra trùng"),
      10_000,
    );

    const draftRows = () =>
      view.findAll(
        (n) => n.type === "tr" && n.props["data-draft-row"] !== undefined,
      );
    const fillEmails = (from, to) => {
      for (let num = from; num <= to; num += 1) {
        const label = `Email của cv-${String(num).padStart(3, "0")}.pdf`;
        const input = view.find((n) => n.props["aria-label"] === label);
        assert.ok(input);
        input.props.onChange({
          target: { value: `u${String(num)}@example.test` },
        });
      }
    };
    assert.equal(draftRows().length, 50);
    fillEmails(1, 50);
    await view.flush();

    const moreBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Hiện thêm 50 CV",
    );
    assert.ok(moreBtn);
    moreBtn.props.onClick();
    await view.flush();
    assert.equal(draftRows().length, 100);
    assert.equal(
      view.find((n) => n.props["aria-label"] === "Email của cv-101.pdf"),
      null,
    );
    fillEmails(51, 100);
    await view.flush();

    const form = view.find((n) => n.type === "form");
    assert.ok(form);
    wireFormSelector(form);

    holdRechecks = true;
    form.props.onSubmit({ preventDefault() {} });
    await view.flush();

    assert.equal(draftRows().length, 150);
    assert.equal(
      globalThis.document.activeElement?.props["aria-label"],
      "Email của cv-101.pdf",
    );
    assert.ok(
      view.text().includes("cv-101.pdf: Nhập email hoặc số điện thoại."),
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

test("collapsing or blurring an edited ready row releases its hold and moves invalid rows to Cần xử lý", async () => {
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
            display_name: `Ứng viên ${String(num)}`,
            contacts: [
              { kind: "email", value: `ok${String(num)}@example.test` },
            ],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const files = [1, 2].map(
    (num) =>
      new File(["%PDF-1.4"], `hop-le-${String(num)}.pdf`, {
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
        view.text().includes("Đã đủ thông tin (2)") &&
        !view.text().includes("Đang kiểm tra trùng"),
    );

    const form = view.find((n) => n.type === "form");
    assert.ok(form);
    wireFormSelector(form);
    const readyToggle = view.find(
      (n) => n.props["data-ready-toggle"] !== undefined,
    );
    assert.ok(readyToggle);
    readyToggle.props.onClick();
    await view.flush();

    // Part 1: edit row 1, clear name, then click "Thu gọn" -> moves to "Cần xử lý (1)".
    const edit1 = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Sửa thông tin của hop-le-1.pdf",
    );
    assert.ok(edit1);
    edit1.props.onClick();
    await view.flush();

    const row1 = view.find(
      (n) =>
        n.type === "tr" &&
        n.props["data-draft-row"] !== undefined &&
        n.text().includes("hop-le-1.pdf"),
    );
    const row1Name = findHostIn(
      row1,
      (n) => n.props?.["aria-label"] === "Họ và tên của hop-le-1.pdf",
    );
    const collapse1 = findHostIn(
      row1,
      (n) => n.type === "button" && n.text().trim() === "Thu gọn",
    );
    assert.ok(row1);
    assert.ok(row1Name);
    assert.ok(collapse1);
    row1Name.closest = (sel) => (sel === "[data-draft-row]" ? row1 : null);
    collapse1.closest = (sel) => (sel === "[data-draft-row]" ? row1 : null);

    form.props.onFocus({ target: row1Name });
    row1Name.props.onChange({ target: { value: "" } });
    await view.flush();
    assert.ok(view.text().includes("Đã đủ thông tin (2)"));
    assert.equal(view.text().includes("Cần xử lý"), false);

    form.props.onPointerDownCapture();
    form.props.onFocus({ target: collapse1 });
    globalThis.window.dispatchEvent(new Event("pointerup"));
    collapse1.props.onClick();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await view.flush();

    assert.ok(view.text().includes("Cần xử lý (1)"));
    assert.ok(view.text().includes("Nhập họ và tên."));
    assert.ok(view.text().includes("Đã đủ thông tin (1)"));

    // Part 2: edit row 2, clear name, blur into same row (SelectContent) stays held; blur outside moves to "Cần xử lý (2)".
    const edit2 = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Sửa thông tin của hop-le-2.pdf",
    );
    assert.ok(edit2);
    edit2.props.onClick();
    await view.flush();

    const row2 = view.find(
      (n) =>
        n.type === "tr" &&
        n.props["data-draft-row"] !== undefined &&
        n.text().includes("hop-le-2.pdf"),
    );
    const row2Name = findHostIn(
      row2,
      (n) => n.props?.["aria-label"] === "Họ và tên của hop-le-2.pdf",
    );
    assert.ok(row2);
    assert.ok(row2Name);
    row2.closest = (sel) => (sel === "[data-draft-row]" ? row2 : null);
    row2Name.closest = (sel) => (sel === "[data-draft-row]" ? row2 : null);

    form.props.onFocus({ target: row2Name });
    row2Name.props.onChange({ target: { value: "" } });
    await view.flush();
    assert.ok(view.text().includes("Đã đủ thông tin (1)"));
    assert.ok(view.text().includes("Cần xử lý (1)"));

    form.props.onBlur({ relatedTarget: row2 });
    await view.flush();
    assert.ok(view.text().includes("Đã đủ thông tin (1)"));
    assert.ok(view.text().includes("Cần xử lý (1)"));

    form.props.onBlur({ relatedTarget: null });
    await view.flush();
    assert.ok(view.text().includes("Cần xử lý (2)"));
    assert.equal(view.text().includes("Đã đủ thông tin"), false);
  } finally {
    view.unmount();
  }
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("pressing Enter keeps focus and holds the row while typing name or waiting for duplicate check", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  let checkGate = null;
  let previewData = {
    display_name: "",
    contacts: [{ kind: "email", value: "a@example.test" }],
  };
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/candidates/metadata")
        return {
          response: { ok: true, status: 200 },
          data: sampleBatchMetadata(),
        };
      if (apiPath === "/staff/v1/intake/limits")
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10 * 1024 * 1024 },
        };
      if (apiPath === "/staff/v1/candidates") {
        if (checkGate) await checkGate.promise;
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/intake/preview")
        return { response: { ok: true, status: 200 }, data: previewData };
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  // Case A: Enter in empty name box, type two letters, input stays mounted with both letters.
  {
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
      picker.props.onChange({
        target: {
          files: [
            new File(["%PDF-1.4"], "ten-trong.pdf", {
              type: "application/pdf",
            }),
          ],
          value: "",
        },
      });
      await view.waitFor(
        () =>
          view.text().includes("Cần xử lý (1)") &&
          !view.text().includes("Đang kiểm tra trùng"),
      );

      const form = view.find((n) => n.type === "form");
      wireFormSelector(form);
      wireRowClosest(form);
      const nameInput = () =>
        view.find(
          (n) => n.props["aria-label"] === "Họ và tên của ten-trong.pdf",
        );
      nameInput().focus();
      form.props.onFocus({ target: nameInput() });

      // Pressing Enter submits the form; focus stays on nameInput and the row stays held.
      form.props.onSubmit({ preventDefault() {} });
      await view.flush();
      assert.equal(globalThis.document.activeElement, nameInput());

      nameInput().props.onChange({ target: { value: "N" } });
      await view.flush();
      assert.ok(
        nameInput(),
        "name input must remain mounted after first letter",
      );
      assert.equal(nameInput().props.value, "N");

      nameInput().props.onChange({ target: { value: "Ng" } });
      await view.flush();
      assert.ok(
        nameInput(),
        "name input must remain mounted after second letter",
      );
      assert.equal(nameInput().props.value, "Ng");
      assert.ok(view.text().includes("Cần xử lý (1)"));
    } finally {
      view.unmount();
    }
  }

  // Case B: Enter while missing email triggers duplicate check; when check finishes, row stays held.
  {
    previewData = { display_name: "Nguyễn An", contacts: [] };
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
      picker.props.onChange({
        target: {
          files: [
            new File(["%PDF-1.4"], "thieu-email.pdf", {
              type: "application/pdf",
            }),
          ],
          value: "",
        },
      });
      await view.waitFor(() => view.text().includes("Cần xử lý (1)"));

      const form = view.find((n) => n.type === "form");
      wireFormSelector(form);
      wireRowClosest(form);
      const emailInput = () =>
        view.find((n) => n.props["aria-label"] === "Email của thieu-email.pdf");
      const phoneInput = () =>
        view.find(
          (n) => n.props["aria-label"] === "Số điện thoại của thieu-email.pdf",
        );
      emailInput().focus();
      form.props.onFocus({ target: emailInput() });
      emailInput().props.onChange({ target: { value: "an@example.test" } });
      await view.flush();

      checkGate = deferred();
      form.props.onSubmit({ preventDefault() {} });
      await view.flush();
      assert.ok(
        view
          .text()
          .includes(
            "Đang kiểm tra trùng 1 CV. Bấm Bắt đầu lại khi kiểm tra xong.",
          ),
      );

      checkGate.resolve();
      await view.waitFor(() => !view.text().includes("Đang kiểm tra trùng"));
      // Row is still held in Cần xử lý while caret is inside it, so typing phone works.
      assert.ok(view.text().includes("Cần xử lý (1)"));
      assert.ok(phoneInput());
      phoneInput().props.onChange({ target: { value: "0901234567" } });
      await view.flush();
      assert.equal(phoneInput().props.value, "0901234567");
    } finally {
      checkGate?.resolve();
      view.unmount();
    }
  }
});

test("a duplicate check finishing between pointerdown and pointerup does not regroup rows", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  const check1 = deferred();
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/candidates/metadata")
        return {
          response: { ok: true, status: 200 },
          data: sampleBatchMetadata(),
        };
      if (apiPath === "/staff/v1/intake/limits")
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10 * 1024 * 1024 },
        };
      if (apiPath === "/staff/v1/candidates") {
        await check1.promise;
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "cand-hit",
                display_name: "Trần Trùng",
                email: "trung@example.test",
                phone: null,
                revision: 1,
                scope_id: "scope-1",
              },
            ],
            next_after: null,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/intake/preview") {
        const file = options.bodySerializer();
        return {
          response: { ok: true, status: 200 },
          data:
            file.name === "cv-1.pdf"
              ? {
                  display_name: "Trần Trùng",
                  contacts: [{ kind: "email", value: "trung@example.test" }],
                }
              : { display_name: "", contacts: [] },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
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
    picker.props.onChange({
      target: {
        files: [
          new File(["%PDF-1.4"], "cv-1.pdf", { type: "application/pdf" }),
          new File(["%PDF-1.4"], "cv-2.pdf", { type: "application/pdf" }),
        ],
        value: "",
      },
    });
    await view.waitFor(
      () =>
        view.text().includes("Cần xử lý (1)") &&
        view.text().includes("Đã đủ thông tin (1)"),
    );

    const form = view.find((n) => n.type === "form");
    form.props.onPointerDownCapture();

    // Check of cv-1 finishes with a match while mouse button is held down.
    check1.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await view.flush();
    assert.ok(view.text().includes("Cần xử lý (1)"));
    assert.ok(view.text().includes("Đã đủ thông tin (1)"));

    // After pointerup and macrotask, groups update to include cv-1 in Cần xử lý.
    globalThis.window.dispatchEvent(new Event("pointerup"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await view.flush();
    assert.ok(view.text().includes("Cần xử lý (2)"));
  } finally {
    check1.resolve();
    view.unmount();
  }
});

test("dropping a second batch of files while reading shows a clear message instead of ignoring it", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  const previewGate = deferred();
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/candidates/metadata")
        return {
          response: { ok: true, status: 200 },
          data: sampleBatchMetadata(),
        };
      if (apiPath === "/staff/v1/intake/limits")
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10 * 1024 * 1024 },
        };
      if (apiPath === "/staff/v1/candidates")
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/intake/preview") {
        await previewGate.promise;
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: "Nguyễn An",
            contacts: [{ kind: "email", value: "an@example.test" }],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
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
    picker.props.onChange({
      target: {
        files: [
          new File(["%PDF-1.4"], "first.pdf", { type: "application/pdf" }),
        ],
        value: "",
      },
    });
    await view.waitFor(() => view.text().includes("Đang đọc 1/1"));

    // Second drop via drag-and-drop while FileDrop is disabled during reading.
    const dropZone = view.find((n) => n.props["data-over"] !== undefined);
    assert.ok(dropZone);
    dropZone.props.onDrop({
      preventDefault() {},
      dataTransfer: {
        files: [
          new File(["%PDF-1.4"], "second.pdf", { type: "application/pdf" }),
        ],
      },
    });
    await view.flush();
    assert.ok(
      view
        .text()
        .includes(
          "Đang đọc các tệp vừa thả. Thả lại các tệp này sau khi đọc xong.",
        ),
    );

    previewGate.resolve();
    await view.waitFor(() => view.text().includes("Bắt đầu nạp 1 CV"));
    assert.ok(
      view
        .text()
        .includes(
          "Đang đọc các tệp vừa thả. Thả lại các tệp này sau khi đọc xong.",
        ),
    );
  } finally {
    previewGate.resolve();
    view.unmount();
  }
});

test("waiting notice updates live as non-error, consent revalidates on change, and row error clears when fixed", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  const gates = new Map([
    ["u1@example.test", deferred()],
    ["u2@example.test", deferred()],
  ]);
  session.client = () => ({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/candidates/metadata")
        return {
          response: { ok: true, status: 200 },
          data: sampleBatchMetadata(),
        };
      if (apiPath === "/staff/v1/intake/limits")
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10 * 1024 * 1024 },
        };
      if (apiPath === "/staff/v1/candidates") {
        const q = options?.params?.query?.q;
        if (gates.has(q)) await gates.get(q).promise;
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
        if (file.name === "thieu-ten.pdf")
          return {
            response: { ok: true, status: 200 },
            data: {
              display_name: "",
              contacts: [{ kind: "email", value: "thieuten@example.test" }],
            },
          };
        const n = file.name.includes("1") ? "1" : "2";
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: `Ứng viên ${n}`,
            contacts: [{ kind: "email", value: `u${n}@example.test` }],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessIntakeDialog, {
    session,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend",
    progressIntervalMs: 5000,
    syntheticAttestation: true,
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
    picker.props.onChange({
      target: {
        files: [
          new File(["%PDF-1.4"], "ok-1.pdf", { type: "application/pdf" }),
          new File(["%PDF-1.4"], "ok-2.pdf", { type: "application/pdf" }),
        ],
        value: "",
      },
    });
    await view.waitFor(() => view.text().includes("Đang kiểm tra trùng 2 CV"));

    const form = view.find((n) => n.type === "form");
    wireFormSelector(form);
    form.props.onSubmit({ preventDefault() {} });
    await view.flush();

    // Waiting notice is non-error (not role="alert") and shows live count 2 -> 1 -> gone.
    const waitNotice = view.find(
      (n) =>
        n.type === "section" &&
        n.text().includes("Bấm Bắt đầu lại khi kiểm tra xong."),
    );
    assert.ok(waitNotice);
    assert.notEqual(waitNotice.props.role, "alert");
    assert.ok(
      waitNotice
        .text()
        .includes(
          "Đang kiểm tra trùng 2 CV. Bấm Bắt đầu lại khi kiểm tra xong.",
        ),
    );

    gates.get("u1@example.test").resolve();
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "Đang kiểm tra trùng 1 CV. Bấm Bắt đầu lại khi kiểm tra xong.",
        ),
    );

    gates.get("u2@example.test").resolve();
    await view.waitFor(
      () => !view.text().includes("Bấm Bắt đầu lại khi kiểm tra xong."),
    );

    // Submitting now validates consent: marks source_kind + both checkboxes and focuses source_kind.
    form.props.onSubmit({ preventDefault() {} });
    await view.flush();
    assert.equal(
      globalThis.document.activeElement?.props["data-field"],
      "source_kind",
    );
    assert.ok(view.text().includes("Chọn CV này từ đâu có."));
    assert.equal(
      view.find((n) => n.props["data-field"] === "consent_confirmed")?.props[
        "aria-invalid"
      ],
      true,
    );
    assert.equal(
      view.find((n) => n.props["data-field"] === "synthetic")?.props[
        "aria-invalid"
      ],
      true,
    );

    // Picking source kind clears source errors and updates footer message while keeping tick errors.
    view
      .find(
        (n) =>
          n.props.role === "option" &&
          n.props["data-value"] === "candidate_provided",
      )
      .props.onClick({});
    await view.flush();
    assert.equal(view.text().includes("Chọn CV này từ đâu có."), false);
    assert.ok(view.text().includes("Đánh dấu ô này nếu ứng viên đã đồng ý."));
    assert.equal(
      view.find((n) => n.props["data-field"] === "consent_confirmed")?.props[
        "aria-invalid"
      ],
      true,
    );

    // Ticking consent updates message to synthetic; ticking synthetic clears all consent errors.
    view
      .find((n) => n.props["data-field"] === "consent_confirmed")
      .props.onClick();
    await view.flush();
    assert.equal(
      view.text().includes("Đánh dấu ô này nếu ứng viên đã đồng ý."),
      false,
    );
    assert.ok(
      view.text().includes("Đánh dấu ô này để xác nhận là dữ liệu giả."),
    );

    view.find((n) => n.props["data-field"] === "synthetic").props.onClick();
    await view.flush();
    assert.equal(
      view.text().includes("Đánh dấu ô này để xác nhận là dữ liệu giả."),
      false,
    );
    assert.equal(
      view.find((n) => n.type === "section" && n.props.role === "alert"),
      null,
    );

    // Adding a row with a missing name, pressing Start, then fixing the name clears the footer error.
    picker.props.onChange({
      target: {
        files: [
          new File(["%PDF-1.4"], "thieu-ten.pdf", { type: "application/pdf" }),
        ],
        value: "",
      },
    });
    await view.waitFor(
      () =>
        view.text().includes("Cần xử lý (1)") &&
        !view.text().includes("Đang kiểm tra trùng"),
    );
    form.props.onSubmit({ preventDefault() {} });
    await view.flush();
    assert.ok(view.text().includes("thieu-ten.pdf: Nhập họ và tên."));

    const nameInput = view.find(
      (n) => n.props["aria-label"] === "Họ và tên của thieu-ten.pdf",
    );
    nameInput.props.onChange({ target: { value: "Lê Minh" } });
    await view.flush();
    assert.equal(view.text().includes("thieu-ten.pdf: Nhập họ và tên."), false);
  } finally {
    for (const gate of gates.values()) gate.resolve();
    view.unmount();
  }
});

test("IntakeDialog blocks submit before creating a run when consent_expires_at exceeds 7 days and focuses the field", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { localDateTimeOf } = loadTsxModule("apps/desktop/src/format.ts");
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  let createRunCalls = 0;
  const startedRuns = [];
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
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/intake/preview") {
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: "Nguyễn Hợp Lệ",
            contacts: [{ kind: "email", value: "hople@example.test" }],
          },
        };
      }
      if (apiPath === "/staff/v1/screening-runs") {
        createRunCalls += 1;
        return {
          response: { ok: true, status: 200 },
          data: { run: { id: "run-should-not-create" } },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessIntakeDialog, {
    session,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend",
    progressIntervalMs: 5000,
    syntheticAttestation: false,
    onClose: noop,
    onStarted: (runId) => {
      startedRuns.push(runId);
    },
  });
  try {
    await view.waitFor(
      () => !view.text().includes("Đang tải chính sách ứng viên"),
    );
    const picker = view.find(
      (n) => n.type === "input" && n.props.type === "file",
    );
    picker.props.onChange({
      target: {
        files: [
          new File(["%PDF-1.4"], "valid.pdf", { type: "application/pdf" }),
        ],
        value: "",
      },
    });
    await view.waitFor(
      () =>
        view.text().includes("Đã đủ thông tin (1)") &&
        !view.text().includes("Đang kiểm tra trùng"),
    );

    view
      .find(
        (n) =>
          n.props.role === "option" &&
          n.props["data-value"] === "candidate_provided",
      )
      .props.onClick({});
    await view.flush();
    view
      .find((n) => n.props["data-field"] === "consent_confirmed")
      .props.onClick();
    await view.flush();

    const expiryInput = view.find(
      (n) => n.props["data-field"] === "consent_expires_at",
    );
    assert.ok(expiryInput);
    const tenDaysLater = new Date(
      Date.now() + 10 * 24 * 60 * 60 * 1000,
    ).toISOString();
    expiryInput.props.onChange({
      target: { value: localDateTimeOf(tenDaysLater) },
    });
    await view.flush();

    const form = view.find((n) => n.type === "form");
    wireFormSelector(form);
    form.props.onSubmit({ preventDefault() {} });
    await view.flush();

    assert.equal(createRunCalls, 0);
    assert.deepEqual(startedRuns, []);
    assert.equal(
      globalThis.document.activeElement?.props["data-field"],
      "consent_expires_at",
    );
    assert.equal(
      view.find((n) => n.props["data-field"] === "consent_expires_at")?.props[
        "aria-invalid"
      ],
      true,
    );

    const threeDaysLater = new Date(
      Date.now() + 3 * 24 * 60 * 60 * 1000,
    ).toISOString();
    view
      .find((n) => n.props["data-field"] === "consent_expires_at")
      .props.onChange({
        target: { value: localDateTimeOf(threeDaysLater) },
      });
    await view.flush();
    assert.equal(
      view.find((n) => n.props["data-field"] === "consent_expires_at")?.props[
        "aria-invalid"
      ],
      undefined,
    );
  } finally {
    view.unmount();
  }
});

test("bulk reuse focuses ready toggle and Hiện thêm focuses first newly drawn row control", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { ConfirmTable: HarnessConfirmTable } = loadTsxModule(
    "apps/desktop/src/screening/confirm-table.tsx",
  );
  const { draftRow: harnessDraftRow } = loadTsxModule(
    "apps/desktop/src/screening/matching.ts",
  );

  // Part A: Bulk reuse button moves focus to [data-ready-toggle].
  {
    const { session } = makeSessionAndAccess([
      "position.read",
      "candidate.read",
      "candidate.write",
    ]);
    session.client = () => ({
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/candidates/metadata")
          return {
            response: { ok: true, status: 200 },
            data: sampleBatchMetadata(),
          };
        if (apiPath === "/staff/v1/intake/limits")
          return {
            response: { ok: true, status: 200 },
            data: { max_bytes: 10 * 1024 * 1024 },
          };
        if (apiPath === "/staff/v1/candidates") {
          const q = options?.params?.query?.q;
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: q === "m1@example.test" ? "cand-1" : "cand-2",
                  display_name: q === "m1@example.test" ? "Một" : "Hai",
                  email: q,
                  phone: null,
                  revision: 1,
                  scope_id: "scope-1",
                },
              ],
              next_after: null,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/intake/preview") {
          const n = options.bodySerializer().name.includes("1") ? "1" : "2";
          return {
            response: { ok: true, status: 200 },
            data: {
              display_name: `Ứng viên ${n}`,
              contacts: [{ kind: "email", value: `m${n}@example.test` }],
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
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
      view
        .find((n) => n.type === "input" && n.props.type === "file")
        .props.onChange({
          target: {
            files: [
              new File(["%PDF-1.4"], "m-1.pdf", { type: "application/pdf" }),
              new File(["%PDF-1.4"], "m-2.pdf", { type: "application/pdf" }),
            ],
            value: "",
          },
        });
      await view.waitFor(() =>
        view.text().includes("Dùng ứng viên có sẵn cho 2 CV"),
      );
      const form = view.find((n) => n.type === "form");
      wireFormSelector(form);
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Dùng ứng viên có sẵn cho 2 CV",
        )
        .props.onClick();
      await view.flush();
      assert.equal(
        globalThis.document.activeElement?.props["data-ready-toggle"],
        "",
      );
    } finally {
      view.unmount();
    }
  }

  // Part B: Hiện thêm focuses name input (normal fix row), Bỏ (blocked fix row), or Sửa (ready row).
  const makeFixRows = (blocked51) =>
    Array.from({ length: 55 }, (_, i) => {
      const n = String(i + 1);
      return {
        ...harnessDraftRow(
          `fix-${n}`,
          new File(["%PDF-1.4"], `fix-${n}.pdf`, { type: "application/pdf" }),
          { display_name: "", email: `f${n}@example.test`, phone: "" },
          null,
          blocked51 && i === 50 ? "Tệp bị khóa mật khẩu." : null,
        ),
        check: "done",
        group: "fix",
        matches: [],
      };
    });

  for (const [blocked51, expectedLabel] of [
    [false, "Họ và tên của fix-51.pdf"],
    [true, "Bỏ fix-51.pdf khỏi lô"],
  ]) {
    const view = mount(HarnessConfirmTable, {
      rows: makeFixRows(blocked51),
      disabled: false,
      onPerson: noop,
      onChoice: noop,
      onRecheck: noop,
      onReuseAll: noop,
      onRemove: noop,
    });
    try {
      const rootDiv = view.tree()[0];
      wireFormSelector(rootDiv);
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Hiện thêm 5 CV",
        )
        .props.onClick();
      await view.flush();
      assert.equal(
        globalThis.document.activeElement?.props["aria-label"],
        expectedLabel,
      );
    } finally {
      view.unmount();
    }
  }

  const readyRows = Array.from({ length: 55 }, (_, i) => {
    const n = String(i + 1);
    return {
      ...harnessDraftRow(
        `ready-${n}`,
        new File(["%PDF-1.4"], `ready-${n}.pdf`, { type: "application/pdf" }),
        { display_name: `An ${n}`, email: `r${n}@example.test`, phone: "" },
        null,
        null,
      ),
      check: "done",
      group: "ready",
      matches: [],
    };
  });
  const readyView = mount(HarnessConfirmTable, {
    rows: readyRows,
    disabled: false,
    onPerson: noop,
    onChoice: noop,
    onRecheck: noop,
    onReuseAll: noop,
    onRemove: noop,
  });
  try {
    const rootDiv = readyView.tree()[0];
    wireFormSelector(rootDiv);
    readyView
      .find((n) => n.props["data-ready-toggle"] !== undefined)
      .props.onClick();
    await readyView.flush();
    readyView
      .find((n) => n.type === "button" && n.text().trim() === "Hiện thêm 5 CV")
      .props.onClick();
    await readyView.flush();
    assert.equal(
      globalThis.document.activeElement?.props["aria-label"],
      "Sửa thông tin của ready-51.pdf",
    );
  } finally {
    readyView.unmount();
  }
});

test("footer status announces duplicate checks only at start and end, never per check", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  const gates = new Map([
    ["c1@example.test", deferred()],
    ["c2@example.test", deferred()],
    ["c3@example.test", deferred()],
  ]);
  session.client = () => ({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/candidates/metadata")
        return {
          response: { ok: true, status: 200 },
          data: sampleBatchMetadata(),
        };
      if (apiPath === "/staff/v1/intake/limits")
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10 * 1024 * 1024 },
        };
      if (apiPath === "/staff/v1/candidates") {
        const q = options?.params?.query?.q;
        if (gates.has(q)) await gates.get(q).promise;
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/intake/preview") {
        const n = options.bodySerializer().name.replace(/\D/gu, "");
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: `Ứng viên ${n}`,
            contacts: [{ kind: "email", value: `c${n}@example.test` }],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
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
    view
      .find((n) => n.type === "input" && n.props.type === "file")
      .props.onChange({
        target: {
          files: [1, 2, 3].map(
            (n) =>
              new File(["%PDF-1.4"], `c-${String(n)}.pdf`, {
                type: "application/pdf",
              }),
          ),
          value: "",
        },
      });
    await view.waitFor(() => view.text().includes("Đang kiểm tra trùng 3 CV"));

    // Visible footerNote has no role="status".
    const visibleNote = view.find(
      (n) => n.type === "p" && n.text() === "Đang kiểm tra trùng 3 CV",
    );
    assert.ok(visibleNote);
    assert.equal(visibleNote.props.role, undefined);

    const statusTexts = () =>
      view
        .findAll((n) => n.props.role === "status")
        .map((n) => n.text())
        .filter(Boolean);
    assert.deepEqual(statusTexts(), ["Đang kiểm tra trùng CV."]);

    gates.get("c1@example.test").resolve();
    await view.waitFor(() => view.text().includes("Đang kiểm tra trùng 2 CV"));
    assert.deepEqual(statusTexts(), ["Đang kiểm tra trùng CV."]);

    gates.get("c2@example.test").resolve();
    await view.waitFor(() => view.text().includes("Đang kiểm tra trùng 1 CV"));
    assert.deepEqual(statusTexts(), ["Đang kiểm tra trùng CV."]);

    gates.get("c3@example.test").resolve();
    await view.waitFor(() => statusTexts().includes("Đã kiểm tra trùng xong."));
    assert.deepEqual(statusTexts(), ["Đã kiểm tra trùng xong."]);
  } finally {
    for (const gate of gates.values()) gate.resolve();
    view.unmount();
  }
});

test("DiscardBatch warns when the run may already exist after an uncertain Start", async () => {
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
      if (apiPath === "/staff/v1/candidates/metadata")
        return {
          response: { ok: true, status: 200 },
          data: sampleBatchMetadata(),
        };
      if (apiPath === "/staff/v1/intake/limits")
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10 * 1024 * 1024 },
        };
      if (apiPath === "/staff/v1/candidates")
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/intake/preview")
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: "Nguyễn An",
            contacts: [{ kind: "email", value: "an@example.test" }],
          },
        };
      if (apiPath === "/staff/v1/screening-runs")
        return {
          response: { ok: false, status: 503 },
          error: { code: "UPSTREAM_TIMEOUT", message: "Mất kết nối." },
        };
      return { response: { ok: false, status: 404 }, error: {} };
    },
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
    view
      .find((n) => n.type === "input" && n.props.type === "file")
      .props.onChange({
        target: {
          files: [
            new File(["%PDF-1.4"], "mot.pdf", { type: "application/pdf" }),
          ],
          value: "",
        },
      });
    await view.waitFor(
      () =>
        view.text().includes("Bắt đầu nạp 1 CV") &&
        !view.text().includes("Đang kiểm tra trùng"),
    );
    view
      .find(
        (n) =>
          n.props.role === "option" &&
          n.props["data-value"] === "candidate_provided",
      )
      .props.onClick({});
    await view.flush();
    view
      .find((n) => n.props["data-field"] === "consent_confirmed")
      .props.onClick();
    await view.flush();

    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.waitFor(() =>
      view
        .text()
        .includes("Giữ nguyên tên để bấm Bắt đầu lại không mở thêm một lượt."),
    );

    view
      .find((n) => n.type === "button" && n.text().trim() === "Đóng")
      .props.onClick();
    await view.flush();
    const alert = view.find((n) => n.props.role === "alertdialog");
    assert.ok(alert);
    assert.ok(
      alert
        .text()
        .includes(
          "Lượt sàng lọc có thể đã được tạo. Ở lại và bấm Bắt đầu để dùng lại lượt đó.",
        ),
    );
    assert.equal(alert.text().includes("Chưa có gì được lưu."), false);
  } finally {
    view.unmount();
  }
});

test("failed policy load shows retry after file drop and preserves dropped CVs on retry", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  let failMetadata = true;
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/candidates/metadata") {
        if (failMetadata)
          return {
            response: { ok: false, status: 503 },
            error: { code: "UNAVAILABLE" },
          };
        return {
          response: { ok: true, status: 200 },
          data: sampleBatchMetadata(),
        };
      }
      if (apiPath === "/staff/v1/intake/limits")
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10 * 1024 * 1024 },
        };
      if (apiPath === "/staff/v1/candidates")
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/intake/preview")
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: "Nguyễn An",
            contacts: [{ kind: "email", value: "an@example.test" }],
          },
        };
      return { response: { ok: false, status: 404 }, error: {} };
    },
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
      () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Thử lại",
        ) !== null,
    );
    assert.ok(view.text().includes("Chưa đọc được chính sách ứng viên."));
    assert.equal(view.text().includes("Đóng rồi mở lại"), false);

    // Dropping files clears top-level error message, but policy retry stays visible (never stuck loading).
    view
      .find((n) => n.type === "input" && n.props.type === "file")
      .props.onChange({
        target: {
          files: [
            new File(["%PDF-1.4"], "giu-lai.pdf", { type: "application/pdf" }),
          ],
          value: "",
        },
      });
    await view.waitFor(
      () =>
        view.text().includes("Bắt đầu nạp 1 CV") &&
        !view.text().includes("Đang kiểm tra trùng"),
    );
    assert.equal(view.text().includes("Đang tải chính sách ứng viên"), false);
    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Thử lại",
    );
    assert.ok(retryBtn);
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Bắt đầu nạp 1 CV",
      )?.props.disabled,
      true,
    );

    failMetadata = false;
    retryBtn.props.onClick();
    await view.waitFor(() => view.text().includes("CV này từ đâu có?"));
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Bắt đầu nạp 1 CV",
      )?.props.disabled,
      false,
    );
  } finally {
    view.unmount();
  }
});

test("open and closed confirm rows share the same status wording for stale checks", () => {
  const { ConfirmRow: HarnessConfirmRow } = loadTsxModule(
    "apps/desktop/src/screening/confirm-row.tsx",
  );
  const { draftRow: harnessDraftRow, withPerson: harnessWithPerson } =
    loadTsxModule("apps/desktop/src/screening/matching.ts");
  const base = harnessDraftRow(
    "stale-1",
    new File(["%PDF-1.4"], "stale.pdf", { type: "application/pdf" }),
    { display_name: "An", email: "a@example.test", phone: "" },
    null,
    null,
  );
  const stale = harnessWithPerson(base, {
    display_name: "An",
    email: "b@example.test",
    phone: "",
  });

  for (const open of [false, true]) {
    const view = mount(HarnessConfirmRow, {
      row: stale,
      conflict: null,
      open,
      onToggle: noop,
      disabled: false,
      onPerson: noop,
      onChoice: noop,
      onRecheck: noop,
      onRemove: noop,
    });
    try {
      assert.ok(view.text().includes("Kiểm tra trùng khi bạn rời ô này"));
      assert.equal(view.text().includes("Đang kiểm tra trùng"), false);
    } finally {
      view.unmount();
    }
  }
});

test("IntakeProgress shows only running/failed rows by default, unfolds all in one table, keeps blind index, and paginates at 50", async () => {
  const { IntakeProgress: HarnessIntakeProgress } = loadTsxModule(
    "apps/desktop/src/screening/progress.tsx",
  );
  const { intakeRow: harnessIntakeRow } = loadTsxModule(
    "apps/desktop/src/screening/orchestrator.ts",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const pdfFile = (name) =>
    new File(["%PDF-1.4"], name, { type: "application/pdf" });

  // Part A: Waiting row hidden until "Xem tất cả 2 CV", no "Bước" header, PersonFix keeps typed text across toggle.
  const waitingRow = harnessIntakeRow(
    "w-1",
    pdfFile("cho.pdf"),
    { display_name: "Ứng Viên Chờ", email: "cho@example.test", phone: "" },
    null,
    () => "kw",
  );
  const failedRow = {
    ...harnessIntakeRow(
      "f-1",
      pdfFile("loi.pdf"),
      { display_name: "Ứng Viên Lỗi", email: "loi@example.test", phone: "" },
      null,
      () => "kf",
    ),
    failure: {
      code: "CANDIDATE_INVALID",
      message: "Email chưa đúng.",
      refused: true,
    },
  };
  const viewA = mount(HarnessIntakeProgress, {
    session,
    runId: "run-prog-a",
    snapshot: {
      runId: "run-prog-a",
      active: false,
      rows: [waitingRow, failedRow],
    },
    note: null,
  });
  try {
    assert.equal(viewA.text().includes("Ứng Viên Chờ"), false);
    assert.ok(viewA.text().includes("Ứng Viên Lỗi"));
    assert.ok(viewA.text().includes("Dừng ở bước: Tạo ứng viên"));
    assert.equal(
      viewA
        .findAll((n) => n.type === "th")
        .some((n) => n.text().trim() === "Bước"),
      false,
    );
    const nameInput = viewA.find(
      (n) =>
        n.type === "input" &&
        n.props["aria-label"] === "Họ và tên trong loi.pdf",
    );
    assert.ok(nameInput);
    nameInput.props.onChange({ target: { value: "Tên Đang Sửa" } });
    await viewA.flush();

    const unfoldBtn = viewA.find(
      (n) => n.type === "button" && n.text().trim() === "Xem tất cả 2 CV",
    );
    assert.ok(unfoldBtn);
    unfoldBtn.props.onClick();
    await viewA.flush();
    assert.ok(viewA.text().includes("Ứng Viên Chờ"));
    assert.ok(
      viewA.find((n) => n.type === "button" && n.text().trim() === "Thu gọn"),
    );
    assert.equal(
      viewA.find(
        (n) =>
          n.type === "input" &&
          n.props["aria-label"] === "Họ và tên trong loi.pdf",
      )?.props.value,
      "Tên Đang Sửa",
    );
  } finally {
    viewA.unmount();
  }

  // Part B: Empty short list renders no table while keeping totals line and fold button.
  const viewB = mount(HarnessIntakeProgress, {
    session,
    runId: "run-prog-b",
    snapshot: {
      runId: "run-prog-b",
      active: false,
      rows: [waitingRow, { ...waitingRow, id: "w-2" }],
    },
    note: null,
  });
  try {
    assert.ok(viewB.text().includes("Đang nạp CV (0/2)"));
    assert.equal(
      viewB.find((n) => n.type === "table"),
      null,
    );
    viewB
      .find((n) => n.type === "button" && n.text().trim() === "Xem tất cả 2 CV")
      .props.onClick();
    await viewB.flush();
    assert.ok(viewB.find((n) => n.type === "table"));
  } finally {
    viewB.unmount();
  }

  // Part C: Blind mode shows #2 for the second row when the first is hidden.
  setHarnessBlind(true);
  const viewC = mount(HarnessIntakeProgress, {
    session,
    runId: "run-prog-c",
    snapshot: {
      runId: "run-prog-c",
      active: false,
      rows: [waitingRow, failedRow],
    },
    note: null,
  });
  try {
    assert.ok(viewC.text().includes("Tệp CV #2 (đã ẩn tên tệp)"));
    assert.ok(viewC.text().includes("Hồ sơ đang nạp #2"));
    assert.equal(viewC.text().includes("#1"), false);
  } finally {
    viewC.unmount();
    setHarnessBlind(false);
  }

  // Part D: "Xem tất cả {n} CV" paginates at 50 and keeps the shown count across updates.
  const manyRows = Array.from({ length: 120 }, (_, i) =>
    harnessIntakeRow(
      `m-${String(i + 1)}`,
      pdfFile(`m-${String(i + 1)}.pdf`),
      {
        display_name: `Ứng viên ${String(i + 1)}`,
        email: `m${String(i + 1)}@example.test`,
        phone: "",
      },
      null,
      () => `km-${String(i + 1)}`,
    ),
  );
  const viewD = mount(HarnessIntakeProgress, {
    session,
    runId: "run-prog-d",
    snapshot: { runId: "run-prog-d", active: true, rows: manyRows },
    note: null,
  });
  try {
    viewD
      .find(
        (n) => n.type === "button" && n.text().trim() === "Xem tất cả 120 CV",
      )
      .props.onClick();
    await viewD.flush();
    const bodyRows = () =>
      viewD
        .find((n) => n.type === "tbody")
        ?.children.filter((c) => c.type === "tr") ?? [];
    assert.equal(bodyRows().length, 50);

    const more50 = viewD.find(
      (n) => n.type === "button" && n.text().trim() === "Hiện thêm 50 hồ sơ",
    );
    assert.ok(more50);
    more50.props.onClick();
    await viewD.flush();
    assert.equal(bodyRows().length, 100);
    assert.ok(
      viewD.find(
        (n) => n.type === "button" && n.text().trim() === "Hiện thêm 20 hồ sơ",
      ),
    );

    // Rerender with an updated snapshot (row 1 finished): shown count stays at 100.
    const updated = manyRows.map((row, idx) =>
      idx === 0 ? { ...row, step: "done" } : row,
    );
    viewD.rerender({
      session,
      runId: "run-prog-d",
      snapshot: { runId: "run-prog-d", active: true, rows: updated },
      note: null,
    });
    await viewD.flush();
    assert.equal(bodyRows().length, 100);
  } finally {
    viewD.unmount();
  }
});

test("PdfRequestError and screening pdfError distinguish refused 4xx from unknown 5xx", async () => {
  const { listPdfs, PdfRequestError } = loadTsxModule(
    "apps/desktop/src/documents/client.ts",
  );
  const { intakePorts } = loadTsxModule("apps/desktop/src/screening/client.ts");
  const { IntakeError } = loadTsxModule(
    "apps/desktop/src/screening/orchestrator.ts",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);

  let nextStatus = 400;
  let nextError = { code: "PDF_CORRUPT", message: "Tệp PDF hỏng." };
  session.client = () => ({
    GET: async () => ({
      response: { ok: false, status: nextStatus },
      error: nextError,
    }),
  });

  await assert.rejects(
    () =>
      listPdfs(
        session,
        { candidate_id: "c1", revision: 1 },
        new AbortController().signal,
      ),
    (err) =>
      err instanceof PdfRequestError &&
      err.code === "PDF_CORRUPT" &&
      err.refused === true,
  );

  const ports = intakePorts(session, {
    runId: "run-pdf-err",
    positionId: "pos-1",
    candidate: {
      source_kind: "staff_entry",
      source_note: "test",
      policy_ids: [],
      consent_confirmed: true,
      consent_expires_at: "2099-01-01T00:00:00Z",
      synthetic_data_attested: true,
    },
    progressIntervalMs: 1000,
  });
  const pdfFile = new File(["%PDF-1.4"], "bad.pdf", {
    type: "application/pdf",
  });
  await assert.rejects(
    () => ports.upload({ id: "c1", revision: 1, scope: "s1" }, pdfFile, "k1"),
    (err) =>
      err instanceof IntakeError &&
      err.code === "PDF_CORRUPT" &&
      err.refused === true,
  );

  nextStatus = 503;
  nextError = { code: "STORAGE_UNAVAILABLE", message: "Kho tệp bận." };
  await assert.rejects(
    () => ports.upload({ id: "c1", revision: 1, scope: "s1" }, pdfFile, "k2"),
    (err) =>
      err instanceof IntakeError &&
      err.code === "STORAGE_UNAVAILABLE" &&
      err.refused === false,
  );
});

test("ScreeningBoardPage hides empty confirmed section, auto-opens bands on failure, keeps manual closes and pagination across refreshes, and backs off slow polls", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);

  const makeRow = (id, name, extra = {}) => ({
    application_id: id,
    candidate_id: `cand-${id}`,
    candidate_name: name,
    added_at: "2026-12-10T08:00:00Z",
    stage: "received",
    integrity: null,
    rubric_version: 1,
    rubric_matches_run: true,
    document: {
      upload: "ready",
      document_id: `doc-${id}`,
      extraction: "complete",
    },
    confirmed: null,
    confirmed_elsewhere: null,
    ai_job: {
      id: `job-${id}`,
      state: "completed",
      created_at: "2026-12-10T08:00:00Z",
      started_at: "2026-12-10T08:00:00Z",
      finished_at: "2026-12-10T08:01:00Z",
      step: null,
      step_started_at: null,
      error_code: null,
      source_document_id: `doc-${id}`,
    },
    pinned_job: null,
    ai_proposal: { source_state: "current" },
    ai_estimate: null,
    ai_partial_estimate: null,
    ai_coverage: null,
    ...extra,
  });

  const visibilityListeners = new Set();
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  };

  try {
    // Part A: Empty confirmed section is omitted; rescore keeps its one-line note and "Xếp lại từ lượt".
    let currentBoard = {
      run: {
        id: "run-empty-conf",
        company_id: "comp-1",
        position_id: "pos-1",
        position_title: "Kỹ sư Backend",
        title: "Lượt mới",
        rubric_version: 2,
        created_at: "2026-12-10T08:00:00Z",
        source: { id: "run-old", title: "Lượt gốc", rubric_version: 1 },
      },
      items: [
        makeRow("p-1", "Nguyễn Một", {
          ai_estimate: { total: "4.00", exact_total: "4" },
        }),
      ],
      partial_rule: SAMPLE_PARTIAL_RULE,
      ai_ms_per_cv: null,
      newer_rubric: null,
    };
    session.client = () => ({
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
        if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
          if (options?.params?.path?.run_id === "run-old") {
            return {
              response: { ok: true, status: 200 },
              data: {
                ...currentBoard,
                run: { ...currentBoard.run, id: "run-old", source: null },
                items: [],
              },
            };
          }
          return { response: { ok: true, status: 200 }, data: currentBoard };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const viewA = mount(HarnessBoardPage, {
      session,
      runId: "run-empty-conf",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
    });
    try {
      await viewA.waitFor(() => viewA.text().includes("Chờ chấm (1)"));
      assert.equal(viewA.text().includes("Đã chấm (0)"), false);
      assert.ok(viewA.text().includes("Xếp lại từ lượt"));
      assert.ok(
        viewA
          .text()
          .includes(
            "Chưa có hồ sơ nào được chấm theo bộ tiêu chí của lượt này.",
          ),
      );
      // Pending heading drops the repeated estimate badge; row keeps it.
      const pendingH2 = viewA.find(
        (n) => n.type === "h2" && n.props.id === "pending",
      );
      assert.equal(pendingH2?.text().trim(), "Chờ chấm (1)");
      assert.ok(viewA.text().includes(ESTIMATE_LABEL));
    } finally {
      viewA.unmount();
    }

    // Part B: Folding groups, late failure auto-open, manual close persistence, multi-kind integrity reasons, and 120-row pagination.
    const confirmedOne = makeRow("c-1", "Phạm Đã Chấm", {
      confirmed: {
        total: "4.50",
        exact_total: "4.5",
        recommendation: "tot",
        assessed_at: "2026-12-10T09:00:00Z",
        ai_assisted: false,
      },
      integrity: {
        count: 2,
        codes: ["HIDDEN_TEXT_PAGE", "INSTRUCTION_LINE"],
      },
    });
    const band0Rows = Array.from({ length: 120 }, (_, i) =>
      makeRow(`b0-${String(i + 1)}`, `Ước tính ${String(i + 1)}`, {
        ai_estimate: { total: "4.00", exact_total: "4" },
      }),
    );
    let band2Rows = [
      makeRow("b2-1", "Chờ Một", {
        ai_job: {
          id: "j-q1",
          state: "queued",
          created_at: "2026-12-10T08:00:00Z",
          started_at: null,
          finished_at: null,
          error_code: null,
        },
        ai_proposal: null,
      }),
      makeRow("b2-2", "Chờ Hai", {
        ai_job: {
          id: "j-q2",
          state: "queued",
          created_at: "2026-12-10T08:00:00Z",
          started_at: null,
          finished_at: null,
          error_code: null,
        },
        ai_proposal: null,
      }),
    ];
    currentBoard = {
      run: {
        id: "run-fold-1",
        company_id: "comp-1",
        position_id: "pos-1",
        position_title: "Kỹ sư Backend",
        title: "Lượt lớn",
        rubric_version: 1,
        created_at: "2026-12-10T08:00:00Z",
        source: null,
      },
      items: [confirmedOne, ...band0Rows, ...band2Rows],
      partial_rule: SAMPLE_PARTIAL_RULE,
      ai_ms_per_cv: null,
      newer_rubric: null,
    };

    const viewB = mount(HarnessBoardPage, {
      session,
      runId: "run-fold-1",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
    });
    try {
      await viewB.waitFor(() => viewB.text().includes("Đã chấm (1)"));
      // Multi-kind integrity badge shows "(2 chỗ)" AND visible reasons line under candidate name.
      assert.ok(viewB.text().includes("Nên đọc kỹ CV (2 chỗ)"));
      assert.ok(
        viewB
          .text()
          .includes(
            "Trang chưa đọc được do cách trình bày; Dòng giống câu ra lệnh cho phần mềm",
          ),
      );
      // Ranking rule fold is replaced by one short AI-estimate note in caption.
      assert.ok(viewB.text().includes("Thứ tự do AI gợi ý, chưa phải điểm."));
      assert.equal(viewB.text().includes("Mở từng hồ sơ để chấm."), false);
      assert.equal(
        viewB.text().includes("Xếp theo ước tính của AI, chưa phải điểm."),
        false,
      );
      assert.equal(
        viewB.find(
          (n) => n.type === "button" && n.text().trim() === "Cách xếp thứ tự",
        ),
        null,
      );

      // Band 0 renders 50 of 120 rows; Band 2 (waiting 0) starts closed.
      const pendingCandidates = () =>
        viewB
          .findAll((n) => n.props["data-screening-candidate"] !== undefined)
          .map((n) => n.text());
      assert.equal(pendingCandidates().includes("Chờ Một"), false);
      assert.equal(
        pendingCandidates().filter((name) => name.startsWith("Ước tính "))
          .length,
        50,
      );
      viewB
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Hiện thêm 50 hồ sơ",
        )
        .props.onClick();
      await viewB.flush();
      assert.equal(
        pendingCandidates().filter((name) => name.startsWith("Ước tính "))
          .length,
        100,
      );

      // Refresh with a failed AI job in Band 2 -> Band 2 auto-opens AND Band 0 keeps 100 shown rows!
      band2Rows = [
        makeRow("b2-1", "Chờ Một", {
          ai_job: {
            id: "j-q1",
            state: "failed",
            created_at: "2026-12-10T08:00:00Z",
            started_at: "2026-12-10T08:00:00Z",
            finished_at: "2026-12-10T08:01:00Z",
            error_code: "AI_INTERRUPTED",
          },
          ai_proposal: null,
        }),
        band2Rows[1],
      ];
      currentBoard = {
        ...currentBoard,
        items: [confirmedOne, ...band0Rows, ...band2Rows],
      };
      for (const listener of visibilityListeners) listener();
      await viewB.waitFor(() =>
        viewB
          .text()
          .includes("Chưa có gợi ý của AI (2) · 1 hồ sơ cần thao tác"),
      );
      assert.ok(pendingCandidates().includes("Chờ Một"));
      assert.equal(
        pendingCandidates().filter((name) => name.startsWith("Ước tính "))
          .length,
        100,
      );

      // User manually closes Band 2 and Confirmed section -> both stay closed across another refresh.
      viewB
        .find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Chưa có gợi ý của AI (2)"),
        )
        .props.onClick();
      viewB
        .find((n) => n.type === "button" && n.text().trim() === "Đã chấm (1)")
        .props.onClick();
      await viewB.flush();
      assert.equal(pendingCandidates().includes("Chờ Một"), false);
      assert.equal(pendingCandidates().includes("Phạm Đã Chấm"), false);
      assert.ok(viewB.text().includes("Điểm do nhân viên chấm"));

      band2Rows = [
        band2Rows[0],
        makeRow("b2-2", "Chờ Hai", {
          ai_job: {
            id: "j-q2",
            state: "failed",
            created_at: "2026-12-10T08:00:00Z",
            started_at: "2026-12-10T08:00:00Z",
            finished_at: "2026-12-10T08:01:00Z",
            error_code: "AI_TIMEOUT",
          },
          ai_proposal: null,
        }),
      ];
      currentBoard = {
        ...currentBoard,
        items: [confirmedOne, ...band0Rows, ...band2Rows],
      };
      for (const listener of visibilityListeners) listener();
      await viewB.waitFor(() =>
        viewB
          .text()
          .includes("Chưa có gợi ý của AI (2) · 2 hồ sơ cần thao tác"),
      );
      assert.equal(pendingCandidates().includes("Chờ Một"), false);
      assert.equal(pendingCandidates().includes("Phạm Đã Chấm"), false);
    } finally {
      viewB.unmount();
    }

    // Part C: Slow board fetch (3 s) schedules next poll at >= 12 s; fast fetch keeps pollMs.
    const realNow = performance.now.bind(performance);
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    let fakeNow = 10_000;
    let fetchDuration = 3000;
    const delays = [];
    performance.now = () => fakeNow;
    globalThis.setTimeout = (fn, delay) => {
      delays.push(delay);
      return { fn, delay, cleared: false };
    };
    globalThis.clearTimeout = () => {};
    try {
      const busyBoard = {
        ...currentBoard,
        run: { ...currentBoard.run, id: "run-poll-1" },
        items: [
          makeRow("busy-1", "Đang Chạy", {
            ai_job: {
              id: "j-run",
              state: "running",
              created_at: "2026-12-10T08:00:00Z",
              started_at: "2026-12-10T08:00:00Z",
              finished_at: null,
              error_code: null,
            },
            ai_proposal: null,
          }),
        ],
      };
      session.client = () => ({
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
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            fakeNow += fetchDuration;
            return { response: { ok: true, status: 200 }, data: busyBoard };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const viewSlow = mount(HarnessBoardPage, {
        session,
        runId: "run-poll-1",
        blocked: false,
        pollMs: 5000,
        aiQueueOrder: "arrival",
      });
      try {
        await new Promise((resolve) => realSetTimeout(resolve, 15));
        assert.ok(delays.some((d) => d >= 12_000));
      } finally {
        viewSlow.unmount();
      }

      delays.length = 0;
      fetchDuration = 100;
      const viewFast = mount(HarnessBoardPage, {
        session,
        runId: "run-poll-1",
        blocked: false,
        pollMs: 5000,
        aiQueueOrder: "arrival",
      });
      try {
        await new Promise((resolve) => realSetTimeout(resolve, 15));
        assert.ok(delays.includes(5000));
      } finally {
        viewFast.unmount();
      }
    } finally {
      performance.now = realNow;
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    }
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("RescoreAction uses new wording, reveals Tên lượt mới on Đổi tên, and locks name after uncertain failure", async () => {
  const { RescoreAction: HarnessRescoreAction } = loadTsxModule(
    "apps/desktop/src/screening/rescore.tsx",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  session.client = () => ({
    POST: async () => ({
      response: { ok: false, status: 503 },
      error: { code: "UPSTREAM_TIMEOUT", message: "Mất kết nối." },
    }),
  });

  const view = mount(HarnessRescoreAction, {
    session,
    board: SAMPLE_BOARD,
    canWrite: true,
    blocked: false,
  });
  try {
    const openBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.text().trim() === "Xem thứ tự theo tiêu chí mới",
    );
    assert.ok(openBtn);
    openBtn.props.onClick();
    await view.flush();

    assert.ok(view.text().includes("Cho AI xếp lại theo bộ tiêu chí mới"));
    assert.ok(
      view
        .text()
        .includes(
          "AI sẽ đọc lại 2 hồ sơ theo bộ tiêu chí mới trong lượt riêng.",
        ),
    );
    assert.ok(
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Tạo lượt mới",
      ),
    );
    // Prefilled name starts as text beside "Đổi tên" (no input yet).
    assert.equal(
      view.find((n) => n.type === "input"),
      null,
    );
    const renameBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Đổi tên",
    );
    assert.ok(renameBtn);
    renameBtn.props.onClick();
    await view.flush();

    const input = view.find(
      (n) => n.type === "input" && n.props["aria-label"] === "Tên lượt mới",
    );
    assert.ok(input);
    assert.equal(globalThis.document.activeElement, input);

    // Uncertain failure locks the name input and keeps the lock hint.
    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.waitFor(() =>
      view.text().includes("Giữ nguyên tên để bấm lại không mở thêm một lượt."),
    );
    assert.equal(
      view.find(
        (n) => n.type === "input" && n.props["aria-label"] === "Tên lượt mới",
      )?.props.disabled,
      true,
    );
  } finally {
    view.unmount();
  }
});

test("IntakeProgress keeps PersonFix drafts across Xem tất cả 120 CV, shows retry while active, applies retryable drafts, and restores focus", async () => {
  const { IntakeProgress: HarnessIntakeProgress } = loadTsxModule(
    "apps/desktop/src/screening/progress.tsx",
  );
  const { intakeRow: harnessIntakeRow } = loadTsxModule(
    "apps/desktop/src/screening/orchestrator.ts",
  );
  const { intakeFor: harnessIntakeFor, startIntake: harnessStartIntake } =
    loadTsxModule("apps/desktop/src/screening/store.ts");
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  const pdfFile = (name) =>
    new File(["%PDF-1.4"], name, { type: "application/pdf" });

  // Part A: 120 CVs, row #80 refused at candidate step keeps typed draft across toggle.
  const rows120 = Array.from({ length: 120 }, (_, i) => {
    const n = String(i + 1);
    const base = harnessIntakeRow(
      `d-${n}`,
      pdfFile(`cv-${n}.pdf`),
      { display_name: `Cũ ${n}`, email: `cu${n}@example.test`, phone: "" },
      null,
      () => `kd-${n}`,
    );
    return i === 79
      ? {
          ...base,
          failure: {
            code: "CANDIDATE_INVALID",
            message: "Email chưa đúng.",
            refused: true,
          },
        }
      : base;
  });
  const viewA = mount(HarnessIntakeProgress, {
    session,
    runId: "run-draft-120",
    snapshot: { runId: "run-draft-120", active: false, rows: rows120 },
    note: null,
  });
  try {
    const nameInput80 = () =>
      viewA.find(
        (n) =>
          n.type === "input" &&
          n.props["aria-label"] === "Họ và tên trong cv-80.pdf",
      );
    const emailInput80 = () =>
      viewA.find(
        (n) =>
          n.type === "input" &&
          n.props["aria-label"] === "Email trong cv-80.pdf",
      );
    assert.ok(nameInput80());
    nameInput80().props.onChange({ target: { value: "Nguyễn Đã Sửa 80" } });
    await viewA.flush();
    emailInput80().props.onChange({ target: { value: "moi80@example.test" } });
    await viewA.flush();

    viewA
      .find(
        (n) => n.type === "button" && n.text().trim() === "Xem tất cả 120 CV",
      )
      .props.onClick();
    await viewA.flush();
    assert.equal(nameInput80(), null, "row 80 unmounts beyond first 50");

    viewA
      .find((n) => n.type === "button" && n.text().trim() === "Thu gọn")
      .props.onClick();
    await viewA.flush();
    assert.equal(nameInput80()?.props.value, "Nguyễn Đã Sửa 80");
    assert.equal(emailInput80()?.props.value, "moi80@example.test");
  } finally {
    viewA.unmount();
  }

  // Part B: Active queue with a failed connection row still shows bulk retry button.
  const activeRunning = {
    ...harnessIntakeRow(
      "act-1",
      pdfFile("act-1.pdf"),
      { display_name: "Đang chạy", email: "run@example.test", phone: "" },
      null,
      () => "ka-1",
    ),
    running: true,
  };
  const activeFailed = {
    ...harnessIntakeRow(
      "act-2",
      pdfFile("act-2.pdf"),
      { display_name: "Mất kết nối", email: "lost@example.test", phone: "" },
      null,
      () => "ka-2",
    ),
    failure: {
      code: "INTAKE_CONNECTION_LOST",
      message: "Chưa nhận được kết quả. Kiểm tra kết nối rồi bấm Thử lại.",
      refused: false,
    },
  };
  const viewB = mount(HarnessIntakeProgress, {
    session,
    runId: "run-active-retry",
    snapshot: {
      runId: "run-active-retry",
      active: true,
      rows: [activeRunning, activeFailed],
    },
    note: null,
  });
  try {
    assert.ok(
      viewB.find(
        (n) =>
          n.type === "button" && n.text().trim() === "Thử lại 1 CV chưa xong",
      ),
    );
  } finally {
    viewB.unmount();
  }

  // Part C: Bulk retry submits PersonFix draft for AUTH_DENIED at candidate step, keeps non-retryable draft, and focuses heading.
  let signedInAgain = false;
  const createdCandidates = [];
  session.client = () => ({
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/candidates") {
        const body = options.body;
        createdCandidates.push(body.display_name);
        if (body.email === "auth@example.test" && !signedInAgain) {
          return {
            response: { ok: false, status: 401 },
            error: { code: "AUTH_DENIED", message: "Phiên hết hạn." },
          };
        }
        if (body.email === "invalid@example.test") {
          return {
            response: { ok: false, status: 422 },
            error: { code: "CANDIDATE_INVALID", message: "Tên chưa đúng." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            candidate: { id: "cand-new", revision: 1, scope_id: "scope-1" },
          },
        };
      }
      if (apiPath === "/staff/v1/applications") {
        return {
          response: { ok: false, status: 409 },
          error: { code: "SCREENING_CV_REPLACED", message: "Dừng kiểm thử." },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });
  const authRow = harnessIntakeRow(
    "auth-1",
    pdfFile("auth.pdf"),
    { display_name: "Tên Cũ", email: "auth@example.test", phone: "" },
    null,
    () => "k-auth",
  );
  const invalidRow = harnessIntakeRow(
    "inv-1",
    pdfFile("inv.pdf"),
    { display_name: "Lỗi Tên", email: "invalid@example.test", phone: "" },
    null,
    () => "k-inv",
  );
  const queue = harnessStartIntake(
    session,
    {
      runId: "run-auth-bulk",
      positionId: "pos-1",
      candidate: {
        source_kind: "staff_entry",
        source_note: "test",
        policy_ids: [],
        consent_confirmed: true,
        consent_expires_at: "2099-01-01T00:00:00Z",
        synthetic_data_attested: true,
      },
      progressIntervalMs: 1000,
    },
    [authRow, invalidRow],
  );
  function LiveIntakeProgress({ runId }) {
    const snap = HarnessReact.useSyncExternalStore(
      queue.subscribe,
      queue.snapshot,
      queue.snapshot,
    );
    return HarnessReact.createElement(HarnessIntakeProgress, {
      session,
      runId,
      snapshot: snap,
      note: null,
    });
  }
  const viewC = mount(LiveIntakeProgress, { runId: "run-auth-bulk" });
  try {
    await viewC.waitFor(() => !queue.snapshot().active);
    const authInput = viewC.find(
      (n) =>
        n.type === "input" &&
        n.props["aria-label"] === "Họ và tên trong auth.pdf",
    );
    const invInput = () =>
      viewC.find(
        (n) =>
          n.type === "input" &&
          n.props["aria-label"] === "Họ và tên trong inv.pdf",
      );
    assert.ok(authInput);
    assert.ok(invInput());
    authInput.props.onChange({ target: { value: "Tên Mới Sau Sửa" } });
    await viewC.flush();
    invInput().props.onChange({ target: { value: "Bản Nháp Giữ Nguyên" } });
    await viewC.flush();

    signedInAgain = true;
    const bulkBtn = viewC.find(
      (n) =>
        n.type === "button" && n.text().trim() === "Thử lại 1 CV chưa xong",
    );
    assert.ok(bulkBtn);
    bulkBtn.props.onClick();
    await viewC.waitFor(
      () =>
        createdCandidates.includes("Tên Mới Sau Sửa") &&
        !queue.snapshot().active,
    );
    assert.equal(
      globalThis.document.activeElement?.type,
      "h2",
      "bulk retry moves focus to the intake heading",
    );
    assert.equal(globalThis.document.activeElement?.props.id, "intake");
    assert.equal(invInput()?.props.value, "Bản Nháp Giữ Nguyên");
  } finally {
    harnessIntakeFor(session, "run-auth-bulk")?.stop();
    viewC.unmount();
  }

  // Part D: 80 CVs, pressing "Hiện thêm 30 hồ sơ" moves focus to row 51.
  const rows80 = Array.from({ length: 80 }, (_, i) => {
    const n = String(i + 1);
    return harnessIntakeRow(
      `p-${n}`,
      pdfFile(`p-${n}.pdf`),
      { display_name: `Ứng viên ${n}`, email: `p${n}@example.test`, phone: "" },
      null,
      () => `kp-${n}`,
    );
  });
  const viewD = mount(HarnessIntakeProgress, {
    session,
    runId: "run-more-80",
    snapshot: { runId: "run-more-80", active: false, rows: rows80 },
    note: null,
  });
  try {
    viewD
      .find(
        (n) => n.type === "button" && n.text().trim() === "Xem tất cả 80 CV",
      )
      .props.onClick();
    await viewD.flush();
    const rootSection = viewD.tree()[0];
    rootSection.querySelector = (selector) => {
      const match = /^\[data-intake-row="([^"]+)"\]$/u.exec(selector);
      return match
        ? findHostIn(
            rootSection,
            (n) => n.props?.["data-intake-row"] === match[1],
          )
        : null;
    };
    viewD
      .find(
        (n) => n.type === "button" && n.text().trim() === "Hiện thêm 30 hồ sơ",
      )
      .props.onClick();
    await viewD.flush();
    assert.equal(
      globalThis.document.activeElement?.props["data-intake-row"],
      "p-51",
    );
    assert.equal(globalThis.document.activeElement?.text(), "p-51.pdf");
  } finally {
    viewD.unmount();
  }
});

test("ScreeningBoardPage surfaces actionable rows beyond row 50 immediately, caps 300 actionable rows at 100, and focuses first hidden row on Hiện thêm", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const makeBand2Row = (index, failedRead) => {
    const n = String(index + 1);
    return {
      application_id: `b2-${n}`,
      candidate_id: `cand-b2-${n}`,
      candidate_name: `Ứng viên ${n}`,
      added_at: new Date(
        Date.parse("2026-12-10T08:00:00Z") + index * 1000,
      ).toISOString(),
      stage: "received",
      integrity: null,
      rubric_version: 1,
      rubric_matches_run: true,
      document: {
        upload: "ready",
        document_id: `doc-b2-${n}`,
        extraction: failedRead ? "failed" : "complete",
      },
      confirmed: null,
      confirmed_elsewhere: null,
      ai_job: failedRead
        ? null
        : {
            id: `job-b2-${n}`,
            state: "queued",
            created_at: "2026-12-10T08:00:00Z",
            started_at: null,
            finished_at: null,
            step: null,
            step_started_at: null,
            error_code: null,
            source_document_id: `doc-b2-${n}`,
          },
      pinned_job: null,
      ai_proposal: null,
      ai_estimate: null,
      ai_partial_estimate: null,
      ai_coverage: null,
    };
  };

  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  };

  let currentBoard = null;
  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return { response: { ok: true, status: 200 }, data: currentBoard };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  try {
    // Part A: 300 rows in Band 2, row #220 failed read -> row #220 and its Đọc lại CV button appear immediately.
    currentBoard = {
      run: {
        id: "run-extra-220",
        company_id: "comp-1",
        position_id: "pos-1",
        position_title: "Kỹ sư Backend",
        title: "Lô 300",
        rubric_version: 1,
        created_at: "2026-12-10T08:00:00Z",
        source: null,
      },
      items: Array.from({ length: 300 }, (_, i) => makeBand2Row(i, i === 219)),
      partial_rule: SAMPLE_PARTIAL_RULE,
      ai_ms_per_cv: null,
      newer_rubric: null,
    };
    const viewA = mount(HarnessBoardPage, {
      session,
      runId: "run-extra-220",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
      onOpenPosition: noop,
    });
    try {
      await viewA.waitFor(() =>
        viewA
          .text()
          .includes("Chưa có gợi ý của AI (300) · 1 hồ sơ cần thao tác"),
      );
      const names = viewA
        .findAll((n) => n.props["data-screening-candidate"] !== undefined)
        .map((n) => n.text());
      assert.equal(names.length, 51);
      assert.equal(names.at(-1), "Ứng viên 220");
      assert.ok(
        viewA.find(
          (n) =>
            n.type === "button" &&
            n.props["aria-label"] === "Đọc lại CV của Ứng viên 220",
        ),
      );
    } finally {
      viewA.unmount();
    }

    // Part B: 250 rows, failures at 51, 120, 160, 210 appear in order; Hiện thêm focuses first hidden row (#52, not #51).
    currentBoard = {
      ...currentBoard,
      run: { ...currentBoard.run, id: "run-extra-focus" },
      items: Array.from({ length: 250 }, (_, i) =>
        makeBand2Row(i, i === 50 || i === 119 || i === 159 || i === 209),
      ),
    };
    const viewB = mount(HarnessBoardPage, {
      session,
      runId: "run-extra-focus",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
      onOpenPosition: noop,
    });
    try {
      await viewB.waitFor(() =>
        viewB
          .text()
          .includes("Chưa có gợi ý của AI (250) · 4 hồ sơ cần thao tác"),
      );
      const names = viewB
        .findAll((n) => n.props["data-screening-candidate"] !== undefined)
        .map((n) => n.text());
      assert.deepEqual(names.slice(50), [
        "Ứng viên 51",
        "Ứng viên 120",
        "Ứng viên 160",
        "Ứng viên 210",
      ]);
      for (const div of viewB.findAll((n) => n.type === "div")) {
        div.querySelector = (selector) => {
          const match = /^\[data-board-open="([^"]+)"\]$/u.exec(selector);
          return match
            ? findHostIn(div, (n) => n.props?.["data-board-open"] === match[1])
            : null;
        };
      }
      viewB
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Hiện thêm 50 hồ sơ",
        )
        .props.onClick();
      await viewB.flush();
      assert.equal(
        globalThis.document.activeElement?.props["data-board-open"],
        "b2-52",
      );
    } finally {
      viewB.unmount();
    }

    // Part C: All 300 rows need staff -> only 100 rows drawn.
    currentBoard = {
      ...currentBoard,
      run: { ...currentBoard.run, id: "run-all-300" },
      items: Array.from({ length: 300 }, (_, i) => makeBand2Row(i, true)),
    };
    const viewC = mount(HarnessBoardPage, {
      session,
      runId: "run-all-300",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
      onOpenPosition: noop,
    });
    try {
      await viewC.waitFor(() =>
        viewC
          .text()
          .includes("Chưa có gợi ý của AI (300) · 300 hồ sơ cần thao tác"),
      );
      const names = viewC.findAll(
        (n) => n.props["data-screening-candidate"] !== undefined,
      );
      assert.equal(names.length, 100);
    } finally {
      viewC.unmount();
    }
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("BlindToggle in ScreeningBoardPage keeps focus on the same button and updates the always-mounted status notice", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { BLIND_NOTE, setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  };
  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return { response: { ok: true, status: 200 }, data: SAMPLE_BOARD };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  setHarnessBlind(false);
  const view = mount(HarnessBoardPage, {
    session,
    runId: "run-1",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
    onOpenPosition: noop,
  });
  try {
    await view.waitFor(() => view.text().includes("Lô 10/12/2026"));
    const header = view.find((n) => n.type === "header");
    assert.ok(header);
    const toggleBtn = findHostIn(
      header,
      (n) => n.type === "button" && n.text().includes("Ẩn tên khi chấm"),
    );
    const statusNode = findHostIn(header, (n) => n.props?.role === "status");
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
      findHostIn(header, (n) => n.props?.role === "status"),
      statusNode,
    );
    assert.equal(statusNode.text(), BLIND_NOTE);

    toggleBtn.props.onClick();
    await view.flush();

    assert.equal(globalThis.document.activeElement, toggleBtn);
    assert.equal(toggleBtn.isConnected, true);
    assert.ok(toggleBtn.text().includes("Ẩn tên khi chấm"));
    assert.equal(statusNode.text(), "");
  } finally {
    view.unmount();
    setHarnessBlind(false);
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("ScreeningBoardPage status notice hides candidate real name immediately when BlindToggle is enabled mid-request or after completion", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { blindAlias: harnessBlindAlias, setBlindScoring: setHarnessBlind } =
    loadTsxModule("apps/desktop/src/applications/blind.ts");
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  };

  const REAL_NAME = "Nguyễn Minh Anh";
  const makeRow = (applicationId, extra = {}) => ({
    application_id: applicationId,
    candidate_id: `cand-${applicationId}`,
    candidate_name: REAL_NAME,
    added_at: "2026-12-10T08:00:00Z",
    stage: "received",
    integrity: { count: 0, codes: [] },
    rubric_version: 1,
    rubric_matches_run: true,
    document: {
      upload: "ready",
      document_id: `doc-${applicationId}`,
      extraction: "complete",
    },
    confirmed: null,
    confirmed_elsewhere: null,
    ai_job: null,
    pinned_job: null,
    ai_proposal: null,
    ai_estimate: null,
    ai_partial_estimate: null,
    ai_coverage: null,
    ...extra,
  });

  // Part 1: Rerun AI in flight -> enable BlindToggle -> real name disappears before and after resolution.
  const aiGate = deferred();
  const aiAppId = "app-blind-ai";
  const aiAlias = harnessBlindAlias(aiAppId);
  const aiBoard = {
    run: {
      id: "run-blind-ai",
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: "Lô ẩn tên AI",
      rubric_version: 1,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items: [
      makeRow(aiAppId, {
        ai_job: {
          id: "job-failed-1",
          state: "failed",
          created_at: "2026-12-10T08:00:00Z",
          started_at: "2026-12-10T08:00:00Z",
          finished_at: "2026-12-10T08:01:00Z",
          step: null,
          step_started_at: null,
          error_code: "AI_TIMEOUT",
          source_document_id: `doc-${aiAppId}`,
        },
      }),
    ],
    partial_rule: SAMPLE_PARTIAL_RULE,
    ai_ms_per_cv: null,
    newer_rubric: null,
  };

  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return { response: { ok: true, status: 200 }, data: aiBoard };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (
        apiPath ===
        "/staff/v1/screening-runs/{run_id}/items/{application_id}/ai-assessments"
      ) {
        await aiGate.promise;
        return { response: { ok: true, status: 200 }, data: {} };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  setHarnessBlind(false);
  let viewAi;
  let viewRead;
  try {
    viewAi = mount(HarnessBoardPage, {
      session,
      runId: "run-blind-ai",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
      onOpenPosition: noop,
    });
    const hasAiStatus = (snippet) =>
      viewAi
        .findAll((n) => n.props?.role === "status")
        .some((n) => n.text().includes(snippet));

    await viewAi.waitFor(
      () =>
        viewAi.find(
          (n) => n.type === "button" && n.text().trim() === "Chạy lại AI",
        ) !== null,
    );
    viewAi
      .find((n) => n.type === "button" && n.text().trim() === "Chạy lại AI")
      .props.onClick();
    await viewAi.flush();

    assert.ok(
      hasAiStatus(`Đang gửi yêu cầu AI cho hồ sơ của ${REAL_NAME}…`),
      "status line shows real name before blind scoring is enabled",
    );

    const toggleAi = findHostIn(
      viewAi.find((n) => n.type === "header"),
      (n) => n.type === "button" && n.text().includes("Ẩn tên khi chấm"),
    );
    assert.ok(toggleAi);
    toggleAi.props.onClick();
    await viewAi.flush();

    assert.equal(viewAi.text().includes(REAL_NAME), false);
    assert.ok(hasAiStatus(`Đang gửi yêu cầu AI cho hồ sơ của ${aiAlias}…`));

    aiGate.resolve();
    await viewAi.waitFor(() =>
      hasAiStatus(`Đã xếp hàng AI cho hồ sơ của ${aiAlias}.`),
    );
    assert.equal(viewAi.text().includes(REAL_NAME), false);
    viewAi.unmount();
    viewAi = undefined;

    // Part 2: Read CV completes with real name -> enable BlindToggle -> status switches to alias immediately.
    setHarnessBlind(false);
    const readAppId = "app-blind-read";
    const readAlias = harnessBlindAlias(readAppId);
    let extraction = "failed";
    session.client = () => ({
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
        if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
          return {
            response: { ok: true, status: 200 },
            data: {
              ...aiBoard,
              run: {
                ...aiBoard.run,
                id: "run-blind-read",
                title: "Lô ẩn tên CV",
              },
              items: [
                makeRow(readAppId, {
                  document: {
                    upload: "ready",
                    document_id: `doc-${readAppId}`,
                    extraction,
                  },
                }),
              ],
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: { id: `cand-${readAppId}`, revision: 2 },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
        ) {
          extraction = "complete";
          return {
            response: { ok: true, status: 200 },
            data: { state: "complete" },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    viewRead = mount(HarnessBoardPage, {
      session,
      runId: "run-blind-read",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
      onOpenPosition: noop,
    });
    const hasReadStatus = (snippet) =>
      viewRead
        .findAll((n) => n.props?.role === "status")
        .some((n) => n.text().includes(snippet));

    await viewRead.waitFor(
      () =>
        viewRead.find(
          (n) => n.type === "button" && n.text().trim() === "Đọc lại CV",
        ) !== null,
    );
    viewRead
      .find((n) => n.type === "button" && n.text().trim() === "Đọc lại CV")
      .props.onClick();
    await viewRead.flush();
    await viewRead.waitFor(() =>
      hasReadStatus(
        `Đã đọc CV của ${REAL_NAME}. Có thể chạy AI cho hồ sơ này.`,
      ),
    );

    const toggleRead = findHostIn(
      viewRead.find((n) => n.type === "header"),
      (n) => n.type === "button" && n.text().includes("Ẩn tên khi chấm"),
    );
    assert.ok(toggleRead);
    toggleRead.props.onClick();
    await viewRead.flush();

    assert.equal(viewRead.text().includes(REAL_NAME), false);
    assert.ok(
      hasReadStatus(
        `Đã đọc CV của ${readAlias}. Có thể chạy AI cho hồ sơ này.`,
      ),
    );
  } finally {
    aiGate.resolve();
    viewAi?.unmount();
    viewRead?.unmount();
    setHarnessBlind(false);
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("IntakeDialog Dừng đọc cancels a large selection mid-way, keeps edited rows and already read files, focuses choose button, and lets Start run", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { intakeFor: harnessIntakeFor } = loadTsxModule(
    "apps/desktop/src/screening/store.ts",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  const previewed = [];
  const thirdArrived = deferred();
  const started = deferred();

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
        previewed.push(file.name);
        if (file.name === "them-3.pdf") {
          thirdArrived.resolve();
          return new Promise((_resolve, reject) => {
            options?.signal?.addEventListener("abort", () => {
              reject(new DOMException("aborted", "AbortError"));
            });
          });
        }
        const n = file.name.replace(/\D/gu, "");
        return {
          response: { ok: true, status: 200 },
          data: file.name.startsWith("cu-")
            ? {
                display_name: "",
                contacts: [{ kind: "email", value: `cu${n}@example.test` }],
              }
            : {
                display_name: `Thêm ${n}`,
                contacts: [{ kind: "email", value: `them${n}@example.test` }],
              },
        };
      }
      if (apiPath === "/staff/v1/screening-runs") {
        return {
          response: { ok: true, status: 200 },
          data: { run: { id: "run-after-stop" } },
        };
      }
      if (apiPath === "/staff/v1/candidates") {
        return {
          response: { ok: false, status: 401 },
          error: { code: "AUTH_DENIED", message: "Dừng nền." },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessIntakeDialog, {
    session,
    positionId: "pos-1",
    positionTitle: "Kỹ sư Backend",
    progressIntervalMs: 5000,
    syntheticAttestation: false,
    onClose: noop,
    onStarted: started.resolve,
  });
  try {
    await view.waitFor(
      () => !view.text().includes("Đang tải chính sách ứng viên"),
    );
    const picker = () =>
      view.find((n) => n.type === "input" && n.props.type === "file");

    // First drop 3 CVs and edit their names.
    picker().props.onChange({
      target: {
        files: [1, 2, 3].map(
          (n) =>
            new File(["%PDF-1.4"], `cu-${String(n)}.pdf`, {
              type: "application/pdf",
            }),
        ),
        value: "",
      },
    });
    await view.waitFor(
      () =>
        view.text().includes("Cần xử lý (3)") &&
        !view.text().includes("Đang kiểm tra trùng"),
    );
    for (const n of [1, 2, 3]) {
      const input = view.find(
        (node) =>
          node.type === "input" &&
          node.props["aria-label"] === `Họ và tên của cu-${String(n)}.pdf`,
      );
      assert.ok(input);
      input.props.onChange({ target: { value: `Đã Sửa ${String(n)}` } });
      await view.flush();
    }
    assert.ok(view.text().includes("Đã đủ thông tin (3)"));

    // Select 10 more files and stop reading while the 3rd file is in flight.
    picker().props.onChange({
      target: {
        files: Array.from(
          { length: 10 },
          (_, i) =>
            new File(["%PDF-1.4"], `them-${String(i + 1)}.pdf`, {
              type: "application/pdf",
            }),
        ),
        value: "",
      },
    });
    await thirdArrived.promise;
    await view.waitFor(() => view.text().includes("Đang đọc 3/10"));

    const form = view.find((n) => n.type === "form");
    wireFormSelector(form);
    const stopBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Dừng đọc",
    );
    assert.ok(stopBtn);
    stopBtn.props.onClick();

    await view.waitFor(
      () =>
        !view.text().includes("Đang đọc") &&
        view.text().includes("Bắt đầu nạp 5 CV") &&
        !view.text().includes("Đang kiểm tra trùng"),
    );
    assert.deepEqual(previewed, [
      "cu-1.pdf",
      "cu-2.pdf",
      "cu-3.pdf",
      "them-1.pdf",
      "them-2.pdf",
      "them-3.pdf",
    ]);
    assert.equal(
      globalThis.document.activeElement?.props["data-choose-files"],
      "",
      "stopping reading returns focus to the file picker button",
    );

    // Unfold ready group: the 3 edited rows keep their edits and only the 2 read files were added.
    view
      .find((n) => n.props["data-ready-toggle"] !== undefined)
      .props.onClick();
    await view.flush();
    for (const expected of [
      "Đã Sửa 1",
      "Đã Sửa 2",
      "Đã Sửa 3",
      "them-1.pdf",
      "them-2.pdf",
    ]) {
      assert.ok(view.text().includes(expected), `expected ${expected}`);
    }
    assert.equal(view.text().includes("them-3.pdf"), false);

    // Fill batch consent and confirm Start is enabled and opens the run.
    view
      .find(
        (n) =>
          n.props.role === "option" &&
          n.props["data-value"] === "candidate_provided",
      )
      .props.onClick({});
    await view.flush();
    view
      .find((n) => n.props["data-field"] === "consent_confirmed")
      .props.onClick();
    await view.flush();

    const startBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Bắt đầu nạp 5 CV",
    );
    assert.ok(startBtn);
    assert.equal(startBtn.props.disabled, false);
    form.props.onSubmit({ preventDefault() {} });
    assert.equal(await started.promise, "run-after-stop");
  } finally {
    harnessIntakeFor(session, "run-after-stop")?.stop();
    view.unmount();
  }
});

test("the board and a new order of a whole run wait longer than the server's own long limit", async () => {
  const { getBoard, rescoreRun } = loadTsxModule(
    "apps/desktop/src/screening/client.ts",
  );
  const [, limit] = /LARGE_OPERATION_TIMEOUT_MS = ([\d_]+)/u.exec(
    readFileSync("apps/api/src/cv_api/time_limits.py", "utf8"),
  );
  const serverLimit = Number(limit.replaceAll("_", ""));
  const waits = [];
  const answer = async () => ({
    response: { ok: true, status: 200 },
    data: {},
  });
  const session = {
    client: (options) => {
      waits.push(options?.timeoutMs ?? 0);
      return { GET: answer, POST: answer };
    },
  };
  await getBoard(session, "run-1", new AbortController().signal);
  await rescoreRun(session, "run-1", "Lượt mẫu", "key-1");
  assert.equal(waits.length, 2);
  assert.ok(waits.every((wait) => wait > serverLimit));
});

test("signing out stops an active IntakeQueue immediately, releases beforeunload, skips disk reads, and purges account data", async () => {
  const { intakeFor: harnessIntakeFor, startIntake: harnessStartIntake } =
    loadTsxModule("apps/desktop/src/screening/store.ts");
  const { intakeRow: harnessIntakeRow, rowState: harnessRowState } =
    loadTsxModule("apps/desktop/src/screening/orchestrator.ts");
  const { session, access } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  const identityA = structuredClone(access.identity);
  const identityB = {
    ...identityA,
    user_id: "00000000-0000-4000-8000-000000000099",
    session_id: "00000000-0000-4000-8000-000000000098",
    login_name: "synthetic-recruiter-b",
  };

  let loggedOut = false;
  let readsAfterLogout = 0;
  const uploadBusyHit = deferred();
  const unhandled = [];
  const onUnhandled = (reason) => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);

  const trackedFile = (name) => {
    const f = new File(["%PDF-1.4"], name, { type: "application/pdf" });
    const orig = f.arrayBuffer.bind(f);
    f.arrayBuffer = async () => {
      if (loggedOut) readsAfterLogout += 1;
      return orig();
    };
    return f;
  };

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/candidates") {
        return {
          response: { ok: true, status: 200 },
          data: {
            candidate: { id: "cand-a1", revision: 1, scope_id: "scope-a" },
          },
        };
      }
      if (apiPath === "/staff/v1/applications") {
        return {
          response: { ok: true, status: 200 },
          data: { application: { id: "app-a1", scope_id: "scope-a" } },
        };
      }
      if (apiPath === "/staff/v1/screening-runs/{run_id}/items") {
        return { response: { ok: true, status: 200 }, data: {} };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/uploads") {
        uploadBusyHit.resolve();
        return {
          response: { ok: false, status: 503 },
          error: { code: "PDF_UPLOAD_BUSY", message: "Đang xử lý tệp khác." },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const runId = "run-logout-cleanup";
  const rows = [1, 2, 3].map((n) =>
    harnessIntakeRow(
      `logout-${String(n)}`,
      trackedFile(`cv-${String(n)}.pdf`),
      {
        display_name: `Ứng viên A${String(n)}`,
        email: `a${String(n)}@example.test`,
        phone: "",
      },
      null,
      () => `k-logout-${String(n)}`,
    ),
  );

  try {
    const queue = harnessStartIntake(
      session,
      {
        runId,
        positionId: "pos-1",
        candidate: {
          source_kind: "staff_entry",
          source_description: "Nạp thử.",
          source_policy_id: "pol-source",
          consent_policy_id: "pol-consent",
          retention_policy_id: "pol-retention",
          erasure_policy_id: "pol-erasure",
          resource_policy_id: "pol-resource",
          consent_confirmed: true,
          consent_expires_at: "2099-01-01T00:00:00Z",
          synthetic: true,
        },
        progressIntervalMs: 1000,
      },
      rows,
    );

    await uploadBusyHit.promise;
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(queue.snapshot().active, true);
    const activeUnload = new Event("beforeunload", { cancelable: true });
    globalThis.window.dispatchEvent(activeUnload);
    assert.equal(activeUnload.defaultPrevented, true);

    // Sign out A while row 1 is sleeping on PDF_UPLOAD_BUSY and rows 2..3 are waiting.
    loggedOut = true;
    session.clear();

    const afterLogoutUnload = new Event("beforeunload", { cancelable: true });
    globalThis.window.dispatchEvent(afterLogoutUnload);
    assert.equal(afterLogoutUnload.defaultPrevented, false);

    // Allow the aborted sleep microtask to unwind (far shorter than the 3000 ms retry wait).
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(queue.snapshot().active, false);
    assert.equal(readsAfterLogout, 0);
    for (const row of queue.snapshot().rows.slice(1)) {
      assert.equal(harnessRowState(row), "waiting");
      assert.equal(row.failure, null);
    }

    // Sign in staff B on the same session: beforeunload is free and A's queue is gone.
    assert.equal(
      session.accept(session.ticket(), {
        token: "token-b",
        identity: identityB,
      }),
      true,
    );
    const bUnload = new Event("beforeunload", { cancelable: true });
    globalThis.window.dispatchEvent(bUnload);
    assert.equal(bUnload.defaultPrevented, false);
    assert.equal(harnessIntakeFor(session, runId), null);

    // Sign A back in: A's old Entry (and File/PII references) were deleted from queues.
    session.clear();
    assert.equal(
      session.accept(session.ticket(), {
        token: "token-a-2",
        identity: identityA,
      }),
      true,
    );
    assert.equal(harnessIntakeFor(session, runId), null);
    assert.equal(readsAfterLogout, 0);
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    session.clear();
  }
});

test("previewDraftRow calls POST /staff/v1/intake/preview with PDF_READING_TIMEOUT_MS above standalone worker_task_timeout_ms", async () => {
  const { previewDraftRow: harnessPreviewDraftRow } = loadTsxModule(
    "apps/desktop/src/screening/client.ts",
  );
  const { PDF_READING_TIMEOUT_MS } = loadTsxModule(
    "apps/desktop/src/documents/timeouts.ts",
  );
  const standalone = JSON.parse(
    readFileSync(path.join(ROOT, "infra/config/standalone.json"), "utf8"),
  );
  const recordedTimeouts = [];
  const session = {
    client(options) {
      return {
        POST: async (apiPath) => {
          if (apiPath === "/staff/v1/intake/preview") {
            recordedTimeouts.push(options?.timeoutMs);
            return {
              response: { ok: true, status: 200 },
              data: {
                display_name: "Nguyễn Văn Chậm",
                contacts: [{ kind: "email", value: "cham@example.test" }],
              },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      };
    },
  };
  const row = await harnessPreviewDraftRow(
    session,
    new File(["%PDF-1.4"], "complex.pdf", { type: "application/pdf" }),
    10_485_760,
    new AbortController().signal,
  );
  assert.ok(row);
  assert.deepEqual(recordedTimeouts, [PDF_READING_TIMEOUT_MS]);
  assert.ok(
    PDF_READING_TIMEOUT_MS > standalone.resources.worker_task_timeout_ms,
  );
});

test("ScreeningBoardPage recovers write access after transient /staff/v1/access failure in both independent and joint-outage paths without retrying read-only users", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const makeBoardDoc = (visibilityListeners) => ({
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  });
  const makeBoardData = (runId) => ({
    run: {
      id: runId,
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: `Lô ${runId}`,
      rubric_version: 1,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items: [
      {
        application_id: "app-1",
        candidate_id: "cand-1",
        candidate_name: "Nguyễn Một",
        added_at: "2026-12-10T08:00:00Z",
        stage: "received",
        integrity: { count: 0, codes: [] },
        rubric_version: 1,
        rubric_matches_run: true,
        document: {
          upload: "ready",
          document_id: "doc-1",
          extraction: "complete",
        },
        confirmed: null,
        confirmed_elsewhere: null,
        ai_job: null,
        pinned_job: null,
        ai_proposal: null,
        ai_estimate: null,
        ai_partial_estimate: null,
        ai_coverage: null,
      },
    ],
    partial_rule: SAMPLE_PARTIAL_RULE,
    ai_ms_per_cv: null,
    newer_rubric: { rubric_version: 2, rescore_run_id: null },
  });

  const prevDoc = globalThis.document;
  try {
    // Path 1: GET /board returns 200 immediately while /staff/v1/access returns 503 once then 200.
    {
      const visibilityListeners = new Set();
      globalThis.document = makeBoardDoc(visibilityListeners);
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let accessCalls = 0;
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/access") {
            accessCalls += 1;
            if (accessCalls === 1) {
              return { response: { ok: false, status: 503 }, error: {} };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                identity: session.identity(),
                permissions: ["candidate.read", "candidate.write"],
              },
            };
          }
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            return {
              response: { ok: true, status: 200 },
              data: makeBoardData("run-acc-1"),
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-acc-1",
        blocked: false,
        pollMs: 25,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(
          () =>
            accessCalls >= 2 &&
            view.find(
              (n) => n.type === "button" && n.text().trim() === "Chạy AI",
            ) !== null &&
            view.find(
              (n) =>
                n.type === "button" &&
                n.text().trim() === "Xem thứ tự theo tiêu chí mới",
            ) !== null,
        );
      } finally {
        view.unmount();
      }
    }

    // Path 1b: Slow pollMs still recovers immediately on visibilitychange to visible.
    {
      const visibilityListeners = new Set();
      globalThis.document = makeBoardDoc(visibilityListeners);
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let accessCalls = 0;
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/access") {
            accessCalls += 1;
            if (accessCalls === 1) {
              return { response: { ok: false, status: 503 }, error: {} };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                identity: session.identity(),
                permissions: ["candidate.read", "candidate.write"],
              },
            };
          }
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            return {
              response: { ok: true, status: 200 },
              data: makeBoardData("run-acc-vis"),
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-acc-vis",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(
          () =>
            accessCalls === 1 &&
            view.text().includes("Chưa xác minh được quyền thao tác"),
        );
        globalThis.document.hidden = false;
        for (const fn of visibilityListeners) fn();
        await view.waitFor(
          () =>
            accessCalls >= 2 &&
            view.find(
              (n) => n.type === "button" && n.text().trim() === "Chạy AI",
            ) !== null &&
            view.find(
              (n) =>
                n.type === "button" &&
                n.text().trim() === "Xem thứ tự theo tiêu chí mới",
            ) !== null,
        );
      } finally {
        view.unmount();
      }
    }

    // Path 2: Both /board and /staff/v1/access return 503 once then 200; recovers without clicking Thử lại.
    {
      const visibilityListeners = new Set();
      globalThis.document = makeBoardDoc(visibilityListeners);
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let accessCalls = 0;
      let boardCalls = 0;
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/access") {
            accessCalls += 1;
            if (accessCalls === 1) {
              return { response: { ok: false, status: 503 }, error: {} };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                identity: session.identity(),
                permissions: ["candidate.read", "candidate.write"],
              },
            };
          }
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            boardCalls += 1;
            if (boardCalls === 1) {
              return { response: { ok: false, status: 503 }, error: {} };
            }
            return {
              response: { ok: true, status: 200 },
              data: makeBoardData("run-acc-2"),
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-acc-2",
        blocked: false,
        pollMs: 25,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(
          () =>
            boardCalls >= 2 &&
            accessCalls >= 2 &&
            view.find(
              (n) => n.type === "button" && n.text().trim() === "Chạy AI",
            ) !== null &&
            view.find(
              (n) =>
                n.type === "button" &&
                n.text().trim() === "Xem thứ tự theo tiêu chí mới",
            ) !== null,
        );
      } finally {
        view.unmount();
      }
    }

    // Read-only account (200 without candidate.write) stays read-only and calls /staff/v1/access only once.
    {
      const visibilityListeners = new Set();
      globalThis.document = makeBoardDoc(visibilityListeners);
      const { session } = makeSessionAndAccess(["candidate.read"]);
      let accessCalls = 0;
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/access") {
            accessCalls += 1;
            return {
              response: { ok: true, status: 200 },
              data: {
                identity: session.identity(),
                permissions: ["candidate.read"],
              },
            };
          }
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            return {
              response: { ok: true, status: 200 },
              data: makeBoardData("run-acc-ro"),
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-acc-ro",
        blocked: false,
        pollMs: 20,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(() => view.text().includes("Lô run-acc-ro"));
        await new Promise((resolve) => setTimeout(resolve, 75));
        await view.flush();
        assert.equal(accessCalls, 1);
        assert.equal(
          view.find(
            (n) => n.type === "button" && n.text().trim() === "Chạy AI",
          ),
          null,
        );
        assert.equal(
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Xem thứ tự theo tiêu chí mới",
          ),
          null,
        );
      } finally {
        view.unmount();
      }
    }

    // Path 3: Automatic access retries keep the error notice & focus mounted, healthy board polls
    // do not retry access, and board recovery (503 -> 200) retries failed access.
    {
      const realSetTimeout = globalThis.setTimeout;
      const realClearTimeout = globalThis.clearTimeout;
      const longTimers = [];
      globalThis.setTimeout = (fn, delay, ...args) => {
        if (delay >= 5000) {
          const entry = { fn: () => fn(...args), delay, cleared: false };
          longTimers.push(entry);
          return entry;
        }
        return realSetTimeout(fn, delay, ...args);
      };
      globalThis.clearTimeout = (handle) => {
        if (handle && typeof handle === "object" && "cleared" in handle) {
          handle.cleared = true;
          return;
        }
        realClearTimeout(handle);
      };

      const visibilityListeners = new Set();
      globalThis.document = makeBoardDoc(visibilityListeners);
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let accessCalls = 0;
      let boardCalls = 0;
      let boardStatus = 200;
      let accessRecover = false;
      const retry2Arrived = deferred();
      const retry2Gate = deferred();
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/access") {
            accessCalls += 1;
            if (accessCalls === 2) {
              retry2Arrived.resolve();
              await retry2Gate.promise;
            }
            if (!accessRecover) {
              return { response: { ok: false, status: 503 }, error: {} };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                identity: session.identity(),
                permissions: ["candidate.read", "candidate.write"],
              },
            };
          }
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            boardCalls += 1;
            if (boardStatus !== 200) {
              return {
                response: { ok: false, status: boardStatus },
                error: {},
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: makeBoardData("run-acc-stable"),
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-acc-stable",
        blocked: false,
        pollMs: 5000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      const retryBtn = () =>
        view.find((n) => n.type === "button" && n.text().trim() === "Thử lại");
      try {
        await view.waitFor(
          () =>
            boardCalls === 1 &&
            accessCalls === 1 &&
            retryBtn() !== null &&
            longTimers.some((t) => !t.cleared && t.delay === 30_000) &&
            longTimers.some((t) => !t.cleared && t.delay === 5000),
        );
        const initialBtn = retryBtn();
        initialBtn.focus();
        assert.equal(globalThis.document.activeElement, initialBtn);

        // Healthy board poll (200 -> 200) must not trigger a redundant /staff/v1/access retry.
        const healthyPoll = longTimers.find(
          (t) => !t.cleared && t.delay === 30_000,
        );
        assert.ok(healthyPoll);
        healthyPoll.fn();
        await view.waitFor(
          () =>
            boardCalls === 2 &&
            longTimers.some(
              (t) => t !== healthyPoll && !t.cleared && t.delay === 30_000,
            ),
        );
        assert.equal(accessCalls, 1);
        assert.equal(retryBtn(), initialBtn);
        assert.equal(globalThis.document.activeElement, initialBtn);

        // Automatic backoff retry keeps notice and "Thử lại" mounted with focus while in flight and after 503.
        const accessTimer1 = longTimers.find(
          (t) => !t.cleared && t.delay === 5000,
        );
        assert.ok(accessTimer1);
        accessTimer1.fn();
        await retry2Arrived.promise;
        await view.flush();
        assert.equal(accessCalls, 2);
        assert.ok(view.text().includes("Chưa xác minh được quyền thao tác"));
        assert.equal(retryBtn(), initialBtn);
        assert.equal(initialBtn.isConnected, true);
        assert.equal(globalThis.document.activeElement, initialBtn);

        retry2Gate.resolve();
        await view.waitFor(() =>
          longTimers.some((t) => !t.cleared && t.delay === 10_000),
        );
        assert.equal(retryBtn(), initialBtn);
        assert.equal(initialBtn.isConnected, true);
        assert.equal(globalThis.document.activeElement, initialBtn);

        // Board failure (503) followed by board recovery (200) retries failed access without waiting for the 10 s timer.
        boardStatus = 503;
        const failPoll = longTimers.find(
          (t) => !t.cleared && t.delay === 30_000,
        );
        assert.ok(failPoll);
        failPoll.fn();
        await view.waitFor(() =>
          view
            .text()
            .includes("Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại"),
        );
        await view.flush();
        assert.equal(accessCalls, 2);

        boardStatus = 200;
        accessRecover = true;
        const recoverPoll = longTimers.find(
          (t) => !t.cleared && t.delay === 30_000,
        );
        assert.ok(recoverPoll);
        recoverPoll.fn();
        await view.waitFor(
          () =>
            boardCalls === 4 &&
            accessCalls === 3 &&
            view.find(
              (n) => n.type === "button" && n.text().trim() === "Chạy AI",
            ) !== null,
        );
        assert.equal(
          view.text().includes("Chưa xác minh được quyền thao tác"),
          false,
        );
      } finally {
        retry2Gate.resolve();
        view.unmount();
        globalThis.setTimeout = realSetTimeout;
        globalThis.clearTimeout = realClearTimeout;
      }
    }
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("ScreeningBoardPage clears aiQueue row failures on manual Chạy AI, manual Đọc lại CV unreadable, and external board poll updates while keeping unresolved read failures", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const visibilityListeners = new Set();
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  };

  const makeRow = (id, name, extraction, aiJob) => ({
    application_id: id,
    candidate_id: `cand-${id}`,
    candidate_name: name,
    added_at: "2026-12-10T08:00:00Z",
    stage: "received",
    integrity: { count: 0, codes: [] },
    rubric_version: 2,
    rubric_matches_run: true,
    document: { upload: "ready", document_id: `doc-${id}`, extraction },
    confirmed: null,
    confirmed_elsewhere: null,
    ai_job: aiJob,
    pinned_job: null,
    ai_proposal: null,
    ai_estimate: null,
    ai_partial_estimate: null,
    ai_coverage: null,
  });

  let row1Job = null;
  let row2Extraction = "pending";
  let row3Job = null;
  let allowRow1Ai = false;
  let nextRow2Extract = "failed";
  let boardLoads = 0;
  const aiCalls = { "app-1": 0, "app-3": 0 };

  const queuedJob = (id, docId) => ({
    id,
    state: "queued",
    created_at: "2026-12-10T09:05:00Z",
    started_at: null,
    finished_at: null,
    step: null,
    step_started_at: null,
    error_code: null,
    source_document_id: docId,
  });

  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        if (options.params.path.run_id === "run-src-nap4") {
          return {
            response: { ok: true, status: 200 },
            data: {
              run: {
                id: "run-src-nap4",
                company_id: "comp-1",
                position_id: "pos-1",
                position_title: "Kỹ sư Backend",
                title: "Lượt gốc",
                rubric_version: 1,
                created_at: "2026-12-10T08:00:00Z",
                source: null,
              },
              items: [],
              partial_rule: SAMPLE_PARTIAL_RULE,
              ai_ms_per_cv: null,
              newer_rubric: null,
            },
          };
        }
        boardLoads += 1;
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-nap4",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lượt xếp lại nap-4",
              rubric_version: 2,
              created_at: "2026-12-10T09:00:00Z",
              source: {
                id: "run-src-nap4",
                title: "Lượt gốc",
                rubric_version: 1,
              },
            },
            items: [
              makeRow("app-1", "Nguyễn Một", "complete", row1Job),
              makeRow("app-2", "Trần Hai", row2Extraction, null),
              makeRow("app-3", "Lê Ba", "complete", row3Job),
            ],
            partial_rule: SAMPLE_PARTIAL_RULE,
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: { id: options.params.path.candidate_id, revision: 2 },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (
        apiPath ===
        "/staff/v1/screening-runs/{run_id}/items/{application_id}/ai-assessments"
      ) {
        const appId = options.params.path.application_id;
        aiCalls[appId] = (aiCalls[appId] ?? 0) + 1;
        if (appId === "app-1" && allowRow1Ai) {
          row1Job = queuedJob("job-1", "doc-app-1");
          return { response: { ok: true, status: 202 }, data: {} };
        }
        return {
          response: { ok: false, status: 403 },
          error: {
            code: "APPLICATION_ACCESS_DENIED",
            message: "Đồng ý đã hết hạn.",
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
      ) {
        row2Extraction = nextRow2Extract;
        return {
          response: { ok: true, status: 200 },
          data: { state: nextRow2Extract },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessBoardPage, {
    session,
    runId: "run-nap4",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
    onOpenPosition: noop,
  });
  try {
    await view.waitFor(() =>
      view.text().includes("3 hồ sơ chưa gửi được cho AI"),
    );

    // Regression guard: polling while row 2 is still extraction="failed" must NOT drop row 2's red error.
    const loadsBeforePoll = boardLoads;
    for (const fn of visibilityListeners) fn();
    await view.waitFor(() => boardLoads > loadsBeforePoll);
    await view.flush();
    assert.ok(view.text().includes("3 hồ sơ chưa gửi được cho AI"));
    assert.ok(
      view
        .text()
        .includes("Chưa gửi được cho AI: Chưa đọc được CV. Thử lại sau."),
    );

    // Row 1: manual Chạy AI clears failure immediately and does not queue a duplicate request.
    allowRow1Ai = true;
    const runRow1Btn = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Chạy AI cho hồ sơ của Nguyễn Một",
    );
    assert.ok(runRow1Btn);
    runRow1Btn.props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("2 hồ sơ chưa gửi được cho AI") &&
        view.text().includes("Chờ AI đọc"),
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    await view.flush();
    assert.equal(aiCalls["app-1"], 2);

    // Row 2: manual Đọc lại CV returning unreadable clears failure and drops the row button.
    nextRow2Extract = "unreadable";
    const readRow2Btn = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Đọc lại CV của Trần Hai",
    );
    assert.ok(readRow2Btn);
    readRow2Btn.props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("1 hồ sơ chưa gửi được cho AI") &&
        view.find(
          (n) =>
            n.type === "button" &&
            n.props["aria-label"] === "Đọc lại CV của Trần Hai",
        ) === null,
    );
    assert.equal(
      view.text().includes("Chưa gửi được cho AI: Chưa đọc được CV"),
      false,
    );

    // Row 3: external AI job arriving on poll clears the remaining failure automatically.
    row3Job = queuedJob("job-3", "doc-app-3");
    const loadsBeforeRow3 = boardLoads;
    for (const fn of visibilityListeners) fn();
    await view.waitFor(
      () =>
        boardLoads > loadsBeforeRow3 &&
        !view.text().includes("Chưa gửi được cho AI"),
    );
    assert.equal(view.text().includes("hồ sơ chưa gửi được cho AI"), false);
  } finally {
    view.unmount();
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("readableNow ignores settled or running extractions when retrying and useRunAiQueue drops rereading once CV finishes elsewhere or reads unreadable", async () => {
  const { readableNow: harnessReadableNow } = loadTsxModule(
    "apps/desktop/src/screening/matching.ts",
  );
  const { READ_CV_BUSY_RETRY_MS } = loadTsxModule(
    "apps/desktop/src/screening/orchestrator.ts",
  );
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );

  // Unit assertions for readableNow(row, retrying).
  const baseRow = (extraction) => ({
    document: { upload: "ready", document_id: "doc-1", extraction },
  });
  for (const extraction of ["complete", "partial", "unreadable", "running"]) {
    assert.equal(harnessReadableNow(baseRow(extraction), true), false);
  }
  assert.equal(harnessReadableNow(baseRow("failed"), false), false);
  assert.equal(harnessReadableNow(baseRow("failed"), true), true);
  assert.equal(harnessReadableNow(baseRow("pending"), false), true);

  // Mounted rescore scenarios with deterministic capture of long (>= 10 s) timers.
  const realNow = performance.now.bind(performance);
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let fakeNow = 5_000_000;
  const longTimers = [];
  performance.now = () => fakeNow;
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay >= 10_000) {
      const entry = { fn: () => fn(...args), delay, cleared: false };
      longTimers.push(entry);
      return entry;
    }
    return realSetTimeout(fn, delay, ...args);
  };
  globalThis.clearTimeout = (handle) => {
    if (handle && typeof handle === "object" && "cleared" in handle) {
      handle.cleared = true;
      return;
    }
    realClearTimeout(handle);
  };

  const visibilityListeners = new Set();
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  };

  try {
    // Part A: PDF_EXTRACTION_BUSY -> CV finishes elsewhere -> AiStatus stops claiming rereading -> AI runs without duplicate extraction.
    {
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let extraction = "pending";
      let aiJob = null;
      let boardLoads = 0;
      let extractCalls = 0;
      let aiCalls = 0;
      session.client = () => ({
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
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            if (options.params.path.run_id === "run-src-nap5a") {
              return {
                response: { ok: true, status: 200 },
                data: {
                  run: {
                    id: "run-src-nap5a",
                    company_id: "comp-1",
                    position_id: "pos-1",
                    position_title: "Kỹ sư Backend",
                    title: "Lượt gốc",
                    rubric_version: 1,
                    created_at: "2026-12-10T08:00:00Z",
                    source: null,
                  },
                  items: [],
                  partial_rule: SAMPLE_PARTIAL_RULE,
                  ai_ms_per_cv: null,
                  newer_rubric: null,
                },
              };
            }
            boardLoads += 1;
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-nap5a",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt xếp lại nap-5a",
                  rubric_version: 2,
                  created_at: "2026-12-10T09:00:00Z",
                  source: {
                    id: "run-src-nap5a",
                    title: "Lượt gốc",
                    rubric_version: 1,
                  },
                },
                items: [
                  {
                    application_id: "app-1",
                    candidate_id: "cand-1",
                    candidate_name: "Nguyễn Một",
                    added_at: "2026-12-10T08:00:00Z",
                    stage: "received",
                    integrity: { count: 0, codes: [] },
                    rubric_version: 2,
                    rubric_matches_run: true,
                    document: {
                      upload: "ready",
                      document_id: "doc-1",
                      extraction,
                    },
                    confirmed: null,
                    confirmed_elsewhere: null,
                    ai_job: aiJob,
                    pinned_job: null,
                    ai_proposal: null,
                    ai_estimate: null,
                    ai_partial_estimate: null,
                    ai_coverage: null,
                  },
                ],
                partial_rule: SAMPLE_PARTIAL_RULE,
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { id: "cand-1", revision: 2 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath) => {
          if (apiPath.endsWith("/extraction")) {
            extractCalls += 1;
            return {
              response: { ok: false, status: 503 },
              error: { code: "PDF_EXTRACTION_BUSY", message: "Đang bận." },
            };
          }
          if (apiPath.endsWith("/ai-assessments")) {
            aiCalls += 1;
            aiJob = {
              id: "job-1",
              state: "queued",
              created_at: "2026-12-10T09:05:00Z",
              started_at: null,
              finished_at: null,
              step: null,
              step_started_at: null,
              error_code: null,
              source_document_id: "doc-1",
            };
            return { response: { ok: true, status: 202 }, data: {} };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-nap5a",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(
          () =>
            extractCalls === 1 &&
            longTimers.some(
              (entry) =>
                !entry.cleared && entry.delay === READ_CV_BUSY_RETRY_MS,
            ),
        );

        // Before the 15 s park ends, another worker finishes reading the CV.
        extraction = "complete";
        const loadsBeforeComplete = boardLoads;
        for (const fn of visibilityListeners) fn();
        await view.waitFor(
          () =>
            boardLoads > loadsBeforeComplete &&
            view.text().includes("Chưa yêu cầu AI"),
        );
        await view.flush();
        assert.equal(
          /Đang đọc lại \d+ CV trước khi gửi AI/u.test(view.text()),
          false,
        );

        // Advance past the 15 s park: queue sends AI and never calls extraction a second time.
        const parkTimer = longTimers.find(
          (entry) => !entry.cleared && entry.delay === READ_CV_BUSY_RETRY_MS,
        );
        assert.ok(parkTimer);
        fakeNow += READ_CV_BUSY_RETRY_MS;
        parkTimer.fn();
        await view.waitFor(
          () => aiCalls === 1 && view.text().includes("Chờ AI đọc"),
        );
        await new Promise((resolve) => realSetTimeout(resolve, 25));
        await view.flush();
        assert.equal(extractCalls, 1);
      } finally {
        view.unmount();
      }
    }

    // Part B: Manual Đọc lại CV returning unreadable on a rereading row clears rereading and never retries extraction.
    {
      longTimers.length = 0;
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let extraction = "pending";
      let boardLoads = 0;
      let extractCalls = 0;
      session.client = () => ({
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
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            if (options.params.path.run_id === "run-src-nap5b") {
              return {
                response: { ok: true, status: 200 },
                data: {
                  run: {
                    id: "run-src-nap5b",
                    company_id: "comp-1",
                    position_id: "pos-1",
                    position_title: "Kỹ sư Backend",
                    title: "Lượt gốc",
                    rubric_version: 1,
                    created_at: "2026-12-10T08:00:00Z",
                    source: null,
                  },
                  items: [],
                  partial_rule: SAMPLE_PARTIAL_RULE,
                  ai_ms_per_cv: null,
                  newer_rubric: null,
                },
              };
            }
            boardLoads += 1;
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-nap5b",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt xếp lại nap-5b",
                  rubric_version: 2,
                  created_at: "2026-12-10T09:00:00Z",
                  source: {
                    id: "run-src-nap5b",
                    title: "Lượt gốc",
                    rubric_version: 1,
                  },
                },
                items: [
                  {
                    application_id: "app-1",
                    candidate_id: "cand-1",
                    candidate_name: "Trần Hai",
                    added_at: "2026-12-10T08:00:00Z",
                    stage: "received",
                    integrity: { count: 0, codes: [] },
                    rubric_version: 2,
                    rubric_matches_run: true,
                    document: {
                      upload: "ready",
                      document_id: "doc-1",
                      extraction,
                    },
                    confirmed: null,
                    confirmed_elsewhere: null,
                    ai_job: null,
                    pinned_job: null,
                    ai_proposal: null,
                    ai_estimate: null,
                    ai_partial_estimate: null,
                    ai_coverage: null,
                  },
                ],
                partial_rule: SAMPLE_PARTIAL_RULE,
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { id: "cand-1", revision: 2 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath) => {
          if (apiPath.endsWith("/extraction")) {
            extractCalls += 1;
            if (extractCalls === 1) {
              return {
                response: { ok: false, status: 503 },
                error: { code: "PDF_EXTRACTION_BUSY", message: "Đang bận." },
              };
            }
            extraction = "unreadable";
            return {
              response: { ok: true, status: 200 },
              data: { state: "unreadable" },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-nap5b",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(() => extractCalls === 1);
        extraction = "failed";
        const loadsBeforeFail = boardLoads;
        for (const fn of visibilityListeners) fn();
        await view.waitFor(
          () =>
            boardLoads > loadsBeforeFail &&
            view.find(
              (n) =>
                n.type === "button" &&
                n.props["aria-label"] === "Đọc lại CV của Trần Hai",
            ) !== null,
        );

        view
          .find(
            (n) =>
              n.type === "button" &&
              n.props["aria-label"] === "Đọc lại CV của Trần Hai",
          )
          .props.onClick();
        await view.flush();
        await view.waitFor(
          () =>
            extractCalls === 2 &&
            view.find(
              (n) =>
                n.type === "button" &&
                n.props["aria-label"] === "Đọc lại CV của Trần Hai",
            ) === null,
        );
        fakeNow += READ_CV_BUSY_RETRY_MS;
        for (const entry of longTimers) {
          if (!entry.cleared && entry.delay === READ_CV_BUSY_RETRY_MS) {
            entry.fn();
          }
        }
        await new Promise((resolve) => realSetTimeout(resolve, 25));
        await view.flush();
        assert.equal(
          /Đang đọc lại \d+ CV trước khi gửi AI/u.test(view.text()),
          false,
        );
        assert.equal(extractCalls, 2);
      } finally {
        view.unmount();
      }
    }

    // Part C: Replacing a parked CV with a newer failed CV clears rereading immediately and does not auto-retry doc-2.
    {
      longTimers.length = 0;
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let docId = "doc-1";
      let extraction = "pending";
      let boardLoads = 0;
      let extractCalls = 0;
      session.client = () => ({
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
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            if (options.params.path.run_id === "run-src-nap5c") {
              return {
                response: { ok: true, status: 200 },
                data: {
                  run: {
                    id: "run-src-nap5c",
                    company_id: "comp-1",
                    position_id: "pos-1",
                    position_title: "Kỹ sư Backend",
                    title: "Lượt gốc",
                    rubric_version: 1,
                    created_at: "2026-12-10T08:00:00Z",
                    source: null,
                  },
                  items: [],
                  partial_rule: SAMPLE_PARTIAL_RULE,
                  ai_ms_per_cv: null,
                  newer_rubric: null,
                },
              };
            }
            boardLoads += 1;
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-nap5c",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt xếp lại nap-5c",
                  rubric_version: 2,
                  created_at: "2026-12-10T09:00:00Z",
                  source: {
                    id: "run-src-nap5c",
                    title: "Lượt gốc",
                    rubric_version: 1,
                  },
                },
                items: [
                  {
                    application_id: "app-1",
                    candidate_id: "cand-1",
                    candidate_name: "Lê Ba",
                    added_at: "2026-12-10T08:00:00Z",
                    stage: "received",
                    integrity: { count: 0, codes: [] },
                    rubric_version: 2,
                    rubric_matches_run: true,
                    document: {
                      upload: "ready",
                      document_id: docId,
                      extraction,
                    },
                    confirmed: null,
                    confirmed_elsewhere: null,
                    ai_job: null,
                    pinned_job: null,
                    ai_proposal: null,
                    ai_estimate: null,
                    ai_partial_estimate: null,
                    ai_coverage: null,
                  },
                ],
                partial_rule: SAMPLE_PARTIAL_RULE,
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { id: "cand-1", revision: 2 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath) => {
          if (apiPath.endsWith("/extraction")) {
            extractCalls += 1;
            return {
              response: { ok: false, status: 503 },
              error: { code: "PDF_EXTRACTION_BUSY", message: "Đang bận." },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-nap5c",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(
          () =>
            extractCalls === 1 &&
            longTimers.some(
              (entry) =>
                !entry.cleared && entry.delay === READ_CV_BUSY_RETRY_MS,
            ),
        );

        docId = "doc-2";
        extraction = "failed";
        const loadsBeforeReplace = boardLoads;
        for (const fn of visibilityListeners) fn();
        await view.waitFor(
          () =>
            boardLoads > loadsBeforeReplace &&
            view.text().includes("Không đọc được CV, cần chấm tay"),
        );
        await view.flush();
        assert.equal(
          /Đang đọc lại \d+ CV trước khi gửi AI/u.test(view.text()),
          false,
        );

        fakeNow += READ_CV_BUSY_RETRY_MS;
        for (const entry of longTimers) {
          if (!entry.cleared && entry.delay === READ_CV_BUSY_RETRY_MS) {
            entry.fn();
          }
        }
        await new Promise((resolve) => realSetTimeout(resolve, 25));
        await view.flush();
        assert.equal(extractCalls, 1);
      } finally {
        view.unmount();
      }
    }
  } finally {
    performance.now = realNow;
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("intakePorts.aiReads rejects a prior failed job on AI_BUSY so runRow parks instead of marking done, while allowing a failed job after HTTP 202", async () => {
  const { intakePorts: harnessIntakePorts } = loadTsxModule(
    "apps/desktop/src/screening/client.ts",
  );
  const {
    IntakeError: HarnessIntakeError,
    advance: harnessAdvance,
    intakeRow: harnessIntakeRow,
    runRow: harnessRunRow,
  } = loadTsxModule("apps/desktop/src/screening/orchestrator.ts");
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);

  let returnBusy = true;
  session.client = () => ({
    GET: async (apiPath) => {
      if (
        apiPath === "/staff/v1/screening-runs/{run_id}/items/{application_id}"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            run_id: "run-nap6",
            as_of: "2026-12-10T09:00:00Z",
            item: {
              application_id: "app-1",
              rubric_matches_run: false,
              pinned_job: {
                id: "j1",
                state: "failed",
                source_document_id: "doc-1",
                error_code: "AI_TIMEOUT",
                created_at: "2026-12-10T08:00:00Z",
                started_at: "2026-12-10T08:00:00Z",
                finished_at: "2026-12-10T08:01:00Z",
              },
              ai_job: {
                id: "j2",
                state: "running",
                source_document_id: "doc-1",
                error_code: null,
                created_at: "2026-12-10T08:05:00Z",
                started_at: "2026-12-10T08:05:00Z",
                finished_at: null,
              },
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (
        apiPath === "/staff/v1/applications/{application_id}/ai-assessments"
      ) {
        if (returnBusy) {
          return {
            response: { ok: false, status: 409 },
            error: { code: "AI_BUSY", message: "Đang chạy lượt AI khác." },
          };
        }
        return { response: { ok: true, status: 202 }, data: {} };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const ports = harnessIntakePorts(session, {
    runId: "run-nap6",
    positionId: "pos-1",
    candidate: {
      source_kind: "staff_entry",
      source_description: "test",
      source_policy_id: "pol-source",
      consent_policy_id: "pol-consent",
      retention_policy_id: "pol-retention",
      erasure_policy_id: "pol-erasure",
      resource_policy_id: "pol-resource",
      consent_confirmed: true,
      consent_expires_at: "2099-01-01T00:00:00Z",
      synthetic: true,
    },
    progressIntervalMs: 1000,
  });

  const aiStepRow = {
    ...harnessIntakeRow(
      "r-nap6",
      new File(["%PDF-1.4"], "nap6.pdf", { type: "application/pdf" }),
      { display_name: "Nguyễn Sáu", email: "sau@example.test", phone: "" },
      { id: "cand-1", revision: 1, scope: "scope-1" },
      () => "key-nap6",
    ),
    step: "ai",
    applicationId: "app-1",
    applicationScope: "scope-1",
    documentId: "doc-1",
  };

  // On 409 AI_BUSY, a prior failed job on doc-1 must NOT count as done; row parks at step="ai".
  assert.equal(await ports.aiReads("app-1", "doc-1", true), false);
  const parkedRow = await harnessRunRow(aiStepRow, ports, noop);
  assert.equal(parkedRow.step, "ai");
  assert.notEqual(parkedRow.parkedUntil, null);
  assert.equal(parkedRow.failure, null);

  // Regression guard: on HTTP 202, a failed job on doc-1 still counts as read and does not throw SCREENING_CV_REPLACED.
  returnBusy = false;
  assert.equal(await ports.aiReads("app-1", "doc-1", false), true);
  const doneRow = await harnessRunRow(aiStepRow, ports, noop);
  assert.equal(doneRow.step, "done");
  assert.equal(doneRow.failure, null);

  // Unit verification of afterBusy passed by advance() to ports.aiReads.
  const seenAfterBusy = [];
  await assert.rejects(
    () =>
      harnessAdvance(aiStepRow, {
        requestAi: async () => {
          throw new HarnessIntakeError("AI_BUSY", "Đang chạy.", true);
        },
        aiReads: async (_appId, _docId, afterBusy) => {
          seenAfterBusy.push(afterBusy);
          return false;
        },
      }),
    (err) => err instanceof HarnessIntakeError && err.code === "AI_BUSY",
  );
  const advanced = await harnessAdvance(aiStepRow, {
    requestAi: async () => {},
    aiReads: async (_appId, _docId, afterBusy) => {
      seenAfterBusy.push(afterBusy);
      return true;
    },
  });
  assert.equal(advanced.step, "done");
  assert.deepEqual(seenAfterBusy, [true, false]);
});

test("IntakeDialog shows each row's duplicate-check error on the row, clears it on retry, edit, or removal, and keeps it visible alongside skipped-file notices", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  let failingQueries = new Map();
  let tooBroadQueries = new Set();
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
        const q = options?.params?.query?.q;
        if (tooBroadQueries.has(q)) {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: "page-next" },
          };
        }
        if (failingQueries.has(q)) {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "DATABASE_UNAVAILABLE",
              message: failingQueries.get(q),
            },
          };
        }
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
        const tag = file.name.replace(/\.pdf$/u, "");
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: `Ứng viên ${tag}`,
            contacts: [{ kind: "email", value: `${tag}@example.test` }],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const mountDialog = async () => {
    const view = mount(HarnessIntakeDialog, {
      session,
      positionId: "pos-1",
      positionTitle: "Kỹ sư Backend",
      progressIntervalMs: 5000,
      syntheticAttestation: false,
      onClose: noop,
      onStarted: noop,
    });
    await view.waitFor(
      () => !view.text().includes("Đang tải chính sách ứng viên"),
    );
    return view;
  };
  const drop = (view, files) => {
    view
      .find((n) => n.type === "input" && n.props.type === "file")
      .props.onChange({ target: { files, value: "" } });
  };
  const alertBanner = (view) =>
    view.find((n) => n.type === "section" && n.props.role === "alert");
  const rowNode = (view, fileName) =>
    view.find(
      (n) =>
        n.type === "tr" &&
        n.props["data-draft-row"] !== undefined &&
        n.text().includes(fileName),
    );
  const rowAlert = (view, fileName) => {
    const tr = rowNode(view, fileName);
    return tr ? findHostIn(tr, (n) => n.props?.role === "alert") : null;
  };

  // Branch 1: Recheck succeeds -> row alert disappears.
  {
    failingQueries = new Map([["a@example.test", "Lỗi kiểm tra A."]]);
    tooBroadQueries = new Set();
    const view = await mountDialog();
    try {
      drop(view, [
        new File(["%PDF-1.4"], "a.pdf", { type: "application/pdf" }),
        new File(["%PDF-1.4"], "b.pdf", { type: "application/pdf" }),
      ]);
      await view.waitFor(
        () =>
          rowAlert(view, "a.pdf")?.text() === "Lỗi kiểm tra A." &&
          view.find(
            (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
          ) !== null,
      );
      assert.equal(alertBanner(view), null);
      failingQueries = new Map();
      view
        .find((n) => n.type === "button" && n.text().trim() === "Kiểm tra lại")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          rowAlert(view, "a.pdf") === null &&
          view.text().includes("Đã đủ thông tin (2)"),
      );
    } finally {
      view.unmount();
    }
  }

  // Branch 2a: Removing the failing row clears its alert.
  {
    failingQueries = new Map([["a@example.test", "Lỗi kiểm tra A."]]);
    tooBroadQueries = new Set();
    const view = await mountDialog();
    try {
      drop(view, [
        new File(["%PDF-1.4"], "a.pdf", { type: "application/pdf" }),
        new File(["%PDF-1.4"], "b.pdf", { type: "application/pdf" }),
      ]);
      await view.waitFor(
        () => rowAlert(view, "a.pdf")?.text() === "Lỗi kiểm tra A.",
      );
      view
        .find(
          (n) =>
            n.type === "button" && n.props["aria-label"] === "Bỏ a.pdf khỏi lô",
        )
        .props.onClick();
      await view.flush();
      assert.equal(rowAlert(view, "a.pdf"), null);
      assert.equal(alertBanner(view), null);
    } finally {
      view.unmount();
    }
  }

  // Branch 2b: Editing contact & blurring with 200 clears the row alert.
  {
    failingQueries = new Map([["a@example.test", "Lỗi kiểm tra A."]]);
    tooBroadQueries = new Set();
    const view = await mountDialog();
    try {
      drop(view, [
        new File(["%PDF-1.4"], "a.pdf", { type: "application/pdf" }),
      ]);
      await view.waitFor(
        () => rowAlert(view, "a.pdf")?.text() === "Lỗi kiểm tra A.",
      );
      const emailInput = view.find(
        (n) => n.props["aria-label"] === "Email của a.pdf",
      );
      assert.ok(emailInput);
      emailInput.props.onChange({ target: { value: "fixed@example.test" } });
      await view.flush();
      assert.equal(rowAlert(view, "a.pdf"), null);
      view
        .find((n) => n.props["aria-label"] === "Email của a.pdf")
        .props.onBlur();
      await view.flush();
      await view.waitFor(() => !view.text().includes("Đang kiểm tra trùng"));
      assert.equal(rowAlert(view, "a.pdf"), null);
    } finally {
      view.unmount();
    }
  }

  // Branch 3: Two failing rows each show their own error until resolved.
  {
    failingQueries = new Map([
      ["a@example.test", "Lỗi trùng E1."],
      ["b@example.test", "Lỗi trùng E2."],
    ]);
    tooBroadQueries = new Set();
    const view = await mountDialog();
    try {
      drop(view, [
        new File(["%PDF-1.4"], "a.pdf", { type: "application/pdf" }),
        new File(["%PDF-1.4"], "b.pdf", { type: "application/pdf" }),
      ]);
      await view.waitFor(
        () =>
          rowAlert(view, "a.pdf")?.text() === "Lỗi trùng E1." &&
          rowAlert(view, "b.pdf")?.text() === "Lỗi trùng E2." &&
          view.text().includes("Cần xử lý (2)") &&
          !view.text().includes("Đang kiểm tra trùng"),
      );

      view
        .find(
          (n) =>
            n.type === "button" && n.props["aria-label"] === "Bỏ a.pdf khỏi lô",
        )
        .props.onClick();
      await view.flush();
      assert.equal(rowAlert(view, "b.pdf")?.text(), "Lỗi trùng E2.");

      failingQueries = new Map();
      view
        .find((n) => n.type === "button" && n.text().trim() === "Kiểm tra lại")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          rowAlert(view, "b.pdf") === null &&
          view.text().includes("Đã đủ thông tin (1)"),
      );
    } finally {
      view.unmount();
    }
  }

  // Branch 4: Dropping a PDF alongside a non-PDF keeps the skipped-file footer message while
  // showing SCREENING_DUPLICATE_CHECK_TOO_BROAD's advice directly on the failing row.
  {
    failingQueries = new Map();
    tooBroadQueries = new Set(["broad@example.test"]);
    const view = await mountDialog();
    try {
      drop(view, [
        new File(["%PDF-1.4"], "broad.pdf", { type: "application/pdf" }),
        new File(["text"], "note.txt", { type: "text/plain" }),
      ]);
      const expectedAdvice =
        "Quá nhiều ứng viên trùng gần đúng. Nhập đầy đủ email hoặc số điện thoại.";
      await view.waitFor(
        () =>
          view.text().includes("Cần xử lý (1)") &&
          !view.text().includes("Đang kiểm tra trùng"),
      );
      assert.ok(
        alertBanner(view)
          ?.text()
          .includes("Bỏ qua 1 tệp rỗng hoặc không phải PDF."),
      );
      const broadAlert = rowAlert(view, "broad.pdf");
      assert.ok(broadAlert);
      assert.equal(broadAlert.text(), expectedAdvice);
      const recheckBtn = findHostIn(
        rowNode(view, "broad.pdf"),
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
      );
      assert.ok(recheckBtn);
      assert.equal(recheckBtn.props["aria-describedby"], broadAlert.props.id);
    } finally {
      view.unmount();
    }
  }
});

test("replaced CV after completed AI job reopens Chạy AI, bulk Chạy AI cho N hồ sơ, and rescore autoQueue", async () => {
  const {
    needsRunAi: harnessNeedsRunAi,
    queueAsks: harnessQueueAsks,
    rowActions: harnessRowActions,
  } = loadTsxModule("apps/desktop/src/screening/matching.ts");
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );

  const replacedRow = {
    application_id: "app-rep",
    candidate_id: "cand-rep",
    candidate_name: "Nguyễn CV Mới",
    added_at: "2026-12-10T08:00:00Z",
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
      created_at: "2026-12-10T08:00:00Z",
      started_at: "2026-12-10T08:00:00Z",
      finished_at: "2026-12-10T08:01:00Z",
      step: null,
      step_started_at: null,
      error_code: null,
      source_document_id: "doc-1",
    },
    pinned_job: null,
    ai_proposal: { source_state: "replaced" },
    ai_estimate: null,
    ai_partial_estimate: null,
    ai_coverage: null,
  };

  assert.equal(harnessNeedsRunAi(replacedRow), true);
  assert.deepEqual(
    harnessRowActions(replacedRow, {
      canWrite: true,
      autoQueue: false,
      intakeActive: false,
      failure: null,
    }),
    { rerun: false, ask: true, read: false },
  );
  assert.equal(
    harnessQueueAsks(replacedRow, { all: true, asked: new Map() }),
    true,
  );
  // Confirmed rows on the run's rubric never re-run AI even when their CV is replaced.
  const confirmedReplacedRow = {
    ...replacedRow,
    application_id: "app-confirmed-rep",
    candidate_id: "cand-confirmed-rep",
    candidate_name: "Lê Đã Chấm",
    rubric_version: 2,
    rubric_matches_run: true,
    confirmed: {
      total: "4.20",
      recommendation: "tot",
      assessed_at: "2026-12-10T09:00:00Z",
      ai_assisted: false,
    },
  };
  assert.equal(harnessNeedsRunAi(confirmedReplacedRow), false);
  assert.equal(
    harnessQueueAsks(confirmedReplacedRow, { all: true, asked: new Map() }),
    false,
  );
  assert.deepEqual(
    harnessRowActions(confirmedReplacedRow, {
      canWrite: true,
      autoQueue: false,
      intakeActive: false,
      failure: null,
    }),
    { rerun: false, ask: false, read: false },
  );
  // Without a non-null source_document_id, completed jobs are not marked stale by ai_proposal.
  assert.equal(
    harnessNeedsRunAi({
      ...replacedRow,
      ai_job: { ...replacedRow.ai_job, source_document_id: null },
    }),
    false,
  );
  // Once a new job runs or finishes on doc-2, the row no longer asks for AI.
  assert.equal(
    harnessNeedsRunAi({
      ...replacedRow,
      ai_job: {
        ...replacedRow.ai_job,
        id: "job-2",
        state: "queued",
        source_document_id: "doc-2",
      },
    }),
    false,
  );
  assert.equal(
    harnessNeedsRunAi({
      ...replacedRow,
      ai_job: {
        ...replacedRow.ai_job,
        id: "job-2",
        state: "completed",
        source_document_id: "doc-2",
      },
      ai_proposal: { source_state: "current" },
    }),
    false,
  );

  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  };

  try {
    // Normal run: replaced row exposes Chạy AI and counts toward Chạy AI cho 2 hồ sơ.
    {
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      const secondPending = {
        ...replacedRow,
        application_id: "app-fresh",
        candidate_id: "cand-fresh",
        candidate_name: "Trần Chưa Chạy",
        document: {
          upload: "ready",
          document_id: "doc-fresh",
          extraction: "complete",
        },
        ai_job: null,
        ai_proposal: null,
      };
      session.client = () => ({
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
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-rep-normal",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt thường CV thay thế",
                  rubric_version: 1,
                  created_at: "2026-12-10T08:00:00Z",
                  source: null,
                },
                items: [replacedRow, secondPending],
                partial_rule: SAMPLE_PARTIAL_RULE,
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-rep-normal",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(
          () =>
            view.find(
              (n) =>
                n.type === "button" &&
                n.props["aria-label"] === "Chạy AI cho hồ sơ của Nguyễn CV Mới",
            ) !== null &&
            view.find(
              (n) =>
                n.type === "button" &&
                n.text().trim() === "Chạy AI cho 2 hồ sơ",
            ) !== null,
        );
      } finally {
        view.unmount();
      }
    }

    // Rescore run: autoQueue reads new CV doc-2 and automatically queues AI on rubric v2.
    {
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let docExtraction = "pending";
      let currentAiJob = replacedRow.ai_job;
      let extractCalls = 0;
      const aiCalls = [];
      session.client = () => ({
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
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            if (options.params.path.run_id === "run-rep-src") {
              return {
                response: { ok: true, status: 200 },
                data: {
                  run: {
                    id: "run-rep-src",
                    company_id: "comp-1",
                    position_id: "pos-1",
                    position_title: "Kỹ sư Backend",
                    title: "Lượt gốc",
                    rubric_version: 1,
                    created_at: "2026-12-10T08:00:00Z",
                    source: null,
                  },
                  items: [],
                  partial_rule: SAMPLE_PARTIAL_RULE,
                  ai_ms_per_cv: null,
                  newer_rubric: null,
                },
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-rep-rescore",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt xếp lại CV mới",
                  rubric_version: 2,
                  created_at: "2026-12-10T09:00:00Z",
                  source: {
                    id: "run-rep-src",
                    title: "Lượt gốc",
                    rubric_version: 1,
                  },
                },
                items: [
                  confirmedReplacedRow,
                  {
                    ...replacedRow,
                    rubric_version: 1,
                    rubric_matches_run: false,
                    document: {
                      upload: "ready",
                      document_id: "doc-2",
                      extraction: docExtraction,
                    },
                    ai_job: currentAiJob,
                  },
                ],
                partial_rule: SAMPLE_PARTIAL_RULE,
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { id: "cand-rep", revision: 2 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath, options) => {
          if (apiPath.endsWith("/extraction")) {
            extractCalls += 1;
            docExtraction = "complete";
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          if (apiPath.endsWith("/ai-assessments")) {
            aiCalls.push(options.params.path.application_id);
            currentAiJob = {
              ...replacedRow.ai_job,
              id: "job-2",
              state: "queued",
              source_document_id: "doc-2",
            };
            return { response: { ok: true, status: 202 }, data: {} };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-rep-rescore",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(
          () =>
            aiCalls.includes("app-rep") && view.text().includes("Chờ AI đọc"),
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
        await view.flush();
        assert.equal(extractCalls, 1);
        assert.deepEqual(aiCalls, ["app-rep"]);
        assert.equal(/Đang gửi \d+ hồ sơ cho AI/u.test(view.text()), false);
      } finally {
        view.unmount();
      }
    }
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("upgraded 1.1.4 rows with a completed AI proposal are excluded from askAll and rescore auto-read while keeping proposal status", async () => {
  const {
    needsAi: harnessNeedsAi,
    needsRereadOnly: harnessNeedsRereadOnly,
    progressText: harnessProgressText,
    queueAsks: harnessQueueAsks,
    queueReads: harnessQueueReads,
    rowActions: harnessRowActions,
  } = loadTsxModule("apps/desktop/src/screening/matching.ts");
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );

  const upgradedRow = (id, name, extra = {}) =>
    makeBulkRow(id, name, {
      rubric_version: 2,
      document: {
        upload: "ready",
        document_id: `doc-${id}`,
        version_number: 1,
        extraction: "pending",
        extraction_error: null,
      },
      ...extra,
    });

  const sample114 = upgradedRow("app-u1", "Lê Đã Có AI");
  const sampleFailed114 = upgradedRow("app-u2", "Phạm Lỗi AI", {
    ai_job: {
      ...sample114.ai_job,
      id: "job-failed",
      state: "failed",
      error_code: "AI_TIMEOUT",
    },
    ai_proposal: null,
    ai_estimate: null,
  });

  // Shared needsAi rule across askable/stillAsked/queueAsks/queueReads.
  assert.equal(harnessNeedsAi(sample114), false);
  assert.equal(harnessNeedsAi(sample114, true), false);
  assert.equal(harnessNeedsRereadOnly(sample114), true);
  assert.equal(
    harnessQueueReads(sample114, { all: true, asked: new Map() }, false),
    false,
  );
  assert.equal(
    harnessQueueReads(
      sample114,
      { all: false, asked: new Map([["app-u1", "job-app-u1"]]) },
      false,
    ),
    false,
  );
  assert.equal(
    harnessQueueAsks(sample114, {
      all: false,
      asked: new Map([["app-u1", "job-app-u1"]]),
    }),
    false,
  );
  assert.equal(
    harnessQueueReads(
      sample114,
      { all: false, asked: new Map(), readOnly: new Set(["app-u1"]) },
      false,
    ),
    true,
  );
  assert.equal(harnessNeedsAi(sampleFailed114), false);
  assert.equal(harnessNeedsAi(sampleFailed114, true), true);
  assert.equal(harnessNeedsRereadOnly(sampleFailed114), false);
  assert.equal(
    harnessQueueReads(sampleFailed114, { all: true, asked: new Map() }, false),
    false,
  );
  assert.equal(
    harnessRowActions(sample114, {
      canWrite: true,
      autoQueue: true,
      intakeActive: false,
      failure: null,
    }).read,
    true,
  );
  assert.equal(
    harnessProgressText(sample114),
    "Có đề xuất AI · cần đọc lại CV",
  );
  assert.equal(
    harnessProgressText({
      ...sample114,
      document: { ...sample114.document, extraction: "running" },
    }),
    "Có đề xuất AI · đang đọc lại CV",
  );

  const prevDoc = globalThis.document;
  globalThis.document = makeBulkDoc();
  try {
    // Part 1 (X3-1): Normal screening board askAll skips upgraded 1.1.4 rows.
    {
      const rows = {
        "app-new-1": makeBulkRow("app-new-1", "Nguyễn Chưa Chạy 1", {
          rubric_version: 2,
          ai_job: null,
          ai_proposal: null,
          ai_estimate: null,
        }),
        "app-new-2": makeBulkRow("app-new-2", "Trần Chưa Chạy 2", {
          rubric_version: 2,
          ai_job: null,
          ai_proposal: null,
          ai_estimate: null,
        }),
        "app-114": upgradedRow("app-114", "Lê Đã Có Đề Xuất 1.1.4"),
      };
      const requests = [];
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      session.client = () => ({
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
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-x3-1",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lô nâng cấp 1.1.4",
                  rubric_version: 2,
                  created_at: "2026-12-10T08:00:00Z",
                  source: null,
                },
                items: Object.values(rows),
                partial_rule: SAMPLE_PARTIAL_RULE,
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { revision: 3 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath, options) => {
          const p = options.params.path;
          if (apiPath.endsWith("/extraction")) {
            requests.push(`read ${p.document_id}`);
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          requests.push(`ai ${p.application_id}`);
          const row = rows[p.application_id];
          rows[p.application_id] = {
            ...row,
            ai_job: {
              id: `job-after-${String(requests.length)}`,
              state: "queued",
              created_at: "2026-12-10T09:00:00Z",
              started_at: null,
              finished_at: null,
              step: null,
              step_started_at: null,
              error_code: null,
              source_document_id: row.document.document_id,
            },
          };
          return { response: { ok: true, status: 200 }, data: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-x3-1",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      const findBulkAiBtn = () =>
        view.find(
          (n) =>
            n.type === "button" &&
            /^Chạy AI cho \d+ hồ sơ$/u.test(n.text().trim()),
        );
      try {
        await view.waitFor(() => findBulkAiBtn() !== null);
        assert.equal(findBulkAiBtn().text().trim(), "Chạy AI cho 2 hồ sơ");
        assert.ok(view.text().includes("Có đề xuất AI · cần đọc lại CV"));
        assert.ok(
          view
            .text()
            .includes(
              "1 CV cần đọc lại sau khi cập nhật phần mềm. Đề xuất của AI vẫn giữ nguyên.",
            ),
        );
        findBulkAiBtn().props.onClick();
        await view.waitFor(
          () => requests.length >= 2 && view.text().includes("Chờ AI đọc"),
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
        await view.flush();
        assert.equal(findBulkAiBtn(), null);
        assert.deepEqual(requests, ["ai app-new-1", "ai app-new-2"]);
      } finally {
        view.unmount();
      }
    }

    // Part 2 (X3-2): Rescore board does not auto-read upgraded 1.1.4 rows on page open.
    {
      const row114 = upgradedRow("app-rescore-114", "Trần Chấm Lại 1.1.4");
      const extractionRequests = [];
      let boardLoads = 0;
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      session.client = () => ({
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
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            if (options.params.path.run_id === "run-x3-2") {
              boardLoads += 1;
              return {
                response: { ok: true, status: 200 },
                data: {
                  run: {
                    id: "run-x3-2",
                    company_id: "comp-1",
                    position_id: "pos-1",
                    position_title: "Kỹ sư Backend",
                    title: "Lô 1.1.4 · xếp lại theo phiên bản 2",
                    rubric_version: 2,
                    created_at: "2026-12-10T09:00:00Z",
                    source: {
                      id: "run-x3-2-src",
                      title: "Lô 1.1.4",
                      rubric_version: 1,
                    },
                  },
                  items: [row114],
                  partial_rule: SAMPLE_PARTIAL_RULE,
                  ai_ms_per_cv: null,
                  newer_rubric: null,
                },
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-x3-2-src",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lô 1.1.4",
                  rubric_version: 1,
                  created_at: "2026-12-10T08:00:00Z",
                  source: null,
                },
                items: [],
                partial_rule: SAMPLE_PARTIAL_RULE,
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { revision: 3 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath, options) => {
          if (apiPath.endsWith("/extraction")) {
            extractionRequests.push(options.params.path.document_id);
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          return { response: { ok: true, status: 200 }, data: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-x3-2",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      try {
        await view.waitFor(
          () =>
            boardLoads > 0 &&
            view.find(
              (n) => n.type === "button" && n.text().trim() === "Đọc lại 1 CV",
            ) !== null,
        );
        await new Promise((resolve) => setTimeout(resolve, 40));
        await view.flush();
        assert.deepEqual(extractionRequests, []);
        assert.ok(
          view.find(
            (n) =>
              n.type === "button" &&
              n.props["aria-label"] === "Đọc lại CV của Trần Chấm Lại 1.1.4",
          ),
        );
      } finally {
        view.unmount();
      }
    }

    // Part 3: On a rescore board with an unrelated AI row failure, clicking Đọc lại 1 CV
    // does not clear that failure or re-send AI, and never says "trước khi gửi AI".
    {
      const rowFailAi = makeBulkRow("app-fail-ai", "Võ Lỗi AI", {
        rubric_version: 2,
        ai_job: null,
        ai_proposal: null,
        ai_estimate: null,
      });
      let row114 = upgradedRow("app-114-keep", "Hoàng Đọc Lại");
      const aiCalls = [];
      const extractCalls = [];
      const readStarted = deferred();
      const readGate = deferred();
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      session.client = () => ({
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
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            if (options.params.path.run_id === "run-x3-2-src2") {
              return {
                response: { ok: true, status: 200 },
                data: {
                  run: {
                    id: "run-x3-2-src2",
                    company_id: "comp-1",
                    position_id: "pos-1",
                    position_title: "Kỹ sư Backend",
                    title: "Lượt gốc",
                    rubric_version: 1,
                    created_at: "2026-12-10T08:00:00Z",
                    source: null,
                  },
                  items: [],
                  partial_rule: SAMPLE_PARTIAL_RULE,
                  ai_ms_per_cv: null,
                  newer_rubric: null,
                },
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-x3-2-scoped",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt xếp lại tách lỗi",
                  rubric_version: 2,
                  created_at: "2026-12-10T09:00:00Z",
                  source: {
                    id: "run-x3-2-src2",
                    title: "Lượt gốc",
                    rubric_version: 1,
                  },
                },
                items: [rowFailAi, row114],
                partial_rule: SAMPLE_PARTIAL_RULE,
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { revision: 3 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath, options) => {
          if (apiPath.endsWith("/ai-assessments")) {
            aiCalls.push(options.params.path.application_id);
            return {
              response: { ok: false, status: 403 },
              error: {
                code: "APPLICATION_ACCESS_DENIED",
                message: "Đồng ý đã hết hạn.",
              },
            };
          }
          if (apiPath.endsWith("/extraction")) {
            extractCalls.push(options.params.path.document_id);
            readStarted.resolve();
            await readGate.promise;
            row114 = {
              ...row114,
              document: { ...row114.document, extraction: "complete" },
            };
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-x3-2-scoped",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      const rereadBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Đọc lại 1 CV",
        );
      try {
        await view.waitFor(
          () =>
            aiCalls.length === 1 &&
            view.text().includes("Chưa gửi được cho AI: Đồng ý đã hết hạn.") &&
            rereadBtn() !== null,
        );
        rereadBtn().props.onClick();
        await readStarted.promise;
        await view.flush();
        assert.ok(
          view.text().includes("Đang đọc lại 1 CV, giữ màn hình này mở."),
        );
        assert.equal(
          /Đang đọc lại \d+ CV trước khi gửi AI/u.test(view.text()),
          false,
        );
        readGate.resolve();
        await view.waitFor(
          () => view.text().includes("Chọn tất cả (1)") && rereadBtn() === null,
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
        await view.flush();
        assert.deepEqual(extractCalls, ["doc-app-114-keep"]);
        assert.deepEqual(aiCalls, ["app-fail-ai"]);
        assert.ok(
          view.text().includes("Chưa gửi được cho AI: Đồng ý đã hết hạn."),
        );
      } finally {
        readGate.resolve();
        view.unmount();
      }
    }
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("IntakeDialog Start reports failed duplicate checks in the footer and focuses Kiểm tra lại instead of silently rechecking", async () => {
  const { IntakeDialog: HarnessIntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const { intakeFor: harnessIntakeFor } = loadTsxModule(
    "apps/desktop/src/screening/store.ts",
  );
  const { session } = makeSessionAndAccess([
    "position.read",
    "candidate.read",
    "candidate.write",
  ]);
  let checkMode = "too_broad";
  let candidateChecks = 0;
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
        candidateChecks += 1;
        if (checkMode === "too_broad") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: "next-page" },
          };
        }
        if (checkMode === "unavailable") {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "DATABASE_UNAVAILABLE",
              message: "Tạm lỗi kết nối.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/intake/preview") {
        return {
          response: { ok: true, status: 200 },
          data: {
            display_name: "Nguyễn Văn Trùng",
            contacts: [{ kind: "email", value: "trung@example.test" }],
          },
        };
      }
      if (apiPath === "/staff/v1/screening-runs") {
        return {
          response: { ok: true, status: 200 },
          data: { run: { id: "run-after-failed-check" } },
        };
      }
      if (apiPath === "/staff/v1/candidates") {
        return {
          response: { ok: false, status: 401 },
          error: { code: "AUTH_DENIED", message: "Dừng nền." },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const cases = [
    {
      mode: "too_broad",
      fileName: "broad.pdf",
      expectedError:
        "broad.pdf: Quá nhiều ứng viên trùng gần đúng. Nhập đầy đủ email hoặc số điện thoại.",
    },
    {
      mode: "unavailable",
      fileName: "loi.pdf",
      expectedError: "loi.pdf: Tạm lỗi kết nối.",
    },
  ];

  for (const item of cases) {
    checkMode = item.mode;
    candidateChecks = 0;
    const started = Promise.withResolvers();
    const view = mount(HarnessIntakeDialog, {
      session,
      positionId: "pos-1",
      positionTitle: "Kỹ sư Backend",
      progressIntervalMs: 5000,
      syntheticAttestation: false,
      onClose: noop,
      onStarted: started.resolve,
    });
    try {
      await view.waitFor(
        () => !view.text().includes("Đang tải chính sách ứng viên"),
      );
      view
        .find((n) => n.type === "input" && n.props.type === "file")
        .props.onChange({
          target: {
            files: [
              new File(["%PDF-1.4"], item.fileName, {
                type: "application/pdf",
              }),
            ],
            value: "",
          },
        });
      await view.waitFor(
        () =>
          view.text().includes("Cần xử lý (1)") &&
          !view.text().includes("Đang kiểm tra trùng"),
      );
      view
        .find(
          (n) =>
            n.props.role === "option" &&
            n.props["data-value"] === "candidate_provided",
        )
        .props.onClick({});
      await view.flush();
      view
        .find((n) => n.props["data-field"] === "consent_confirmed")
        .props.onClick();
      await view.flush();

      const form = view.find((n) => n.type === "form");
      assert.ok(form);
      wireFormSelector(form);
      const checksBeforeSubmit = candidateChecks;

      form.props.onSubmit({ preventDefault() {} });
      await view.flush();

      assert.equal(candidateChecks, checksBeforeSubmit);
      assert.equal(
        view.text().includes("Bấm Bắt đầu lại khi kiểm tra xong."),
        false,
      );
      const alertBanner = () =>
        view.find((n) => n.type === "section" && n.props.role === "alert");
      const footerAlert = alertBanner();
      assert.ok(footerAlert?.text().includes(item.expectedError));
      assert.equal(
        globalThis.document.activeElement?.props["data-row-control"],
        "check",
      );
      assert.equal(
        globalThis.document.activeElement?.text().trim(),
        "Kiểm tra lại",
      );

      // Manual Kiểm tra lại recovers, clears the footer error, and lets Start open the run.
      checkMode = "ok";
      globalThis.document.activeElement.props.onClick();
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
          ) === null &&
          !view.text().includes("Đang kiểm tra trùng") &&
          alertBanner() === null,
      );

      form.props.onSubmit({ preventDefault() {} });
      assert.equal(await started.promise, "run-after-failed-check");
    } finally {
      harnessIntakeFor(session, "run-after-failed-check")?.stop();
      view.unmount();
    }
  }
});

test("ScreeningBoardPage manual access Thử lại shows loading state, disables button, and never aborts an in-flight access check", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const makeBoardDoc = (visibilityListeners) => ({
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  });
  const makeBoardData = (runId) => ({
    run: {
      id: runId,
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: `Lô ${runId}`,
      rubric_version: 1,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items: [
      {
        application_id: "app-1",
        candidate_id: "cand-1",
        candidate_name: "Nguyễn Một",
        added_at: "2026-12-10T08:00:00Z",
        stage: "received",
        integrity: { count: 0, codes: [] },
        rubric_version: 1,
        rubric_matches_run: true,
        document: {
          upload: "ready",
          document_id: "doc-1",
          extraction: "complete",
        },
        confirmed: null,
        confirmed_elsewhere: null,
        ai_job: null,
        pinned_job: null,
        ai_proposal: null,
        ai_estimate: null,
        ai_partial_estimate: null,
        ai_coverage: null,
      },
    ],
    partial_rule: SAMPLE_PARTIAL_RULE,
    ai_ms_per_cv: null,
    newer_rubric: null,
  });

  const prevDoc = globalThis.document;
  try {
    // Part 1: Manual Thử lại disables button with Đang kiểm tra…, ignores second press without abort, re-enables on 503, and unlocks write on 200.
    {
      const visibilityListeners = new Set();
      globalThis.document = makeBoardDoc(visibilityListeners);
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let accessCalls = 0;
      const inFlight = [];
      session.client = () => ({
        GET: async (apiPath, options) => {
          if (apiPath === "/staff/v1/access") {
            accessCalls += 1;
            if (accessCalls === 1) {
              return { response: { ok: false, status: 503 }, error: {} };
            }
            const gate = deferred();
            inFlight.push({ signal: options?.signal, gate });
            const outcome = await gate.promise;
            if (outcome === "ok") {
              return {
                response: { ok: true, status: 200 },
                data: {
                  identity: session.identity(),
                  permissions: ["candidate.read", "candidate.write"],
                },
              };
            }
            return { response: { ok: false, status: 503 }, error: {} };
          }
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            return {
              response: { ok: true, status: 200 },
              data: makeBoardData("run-manual-retry"),
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-manual-retry",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      const findBtn = (label) =>
        view.find((n) => n.type === "button" && n.text().trim() === label);
      try {
        await view.waitFor(
          () => accessCalls === 1 && findBtn("Thử lại") !== null,
        );
        findBtn("Thử lại").props.onClick();
        await view.waitFor(() => inFlight.length === 1);

        const loadingBtn = findBtn("Đang kiểm tra…");
        assert.ok(loadingBtn);
        assert.equal(loadingBtn.props.disabled, true);
        assert.equal(findBtn("Thử lại"), null);

        // A second invocation while in-flight must neither abort the running request nor start a third one.
        loadingBtn.props.onClick();
        await view.flush();
        assert.equal(inFlight[0].signal.aborted, false);
        assert.equal(accessCalls, 2);

        inFlight[0].gate.resolve("fail");
        await view.waitFor(
          () =>
            findBtn("Thử lại") !== null &&
            findBtn("Thử lại").props.disabled === false,
        );

        findBtn("Thử lại").props.onClick();
        await view.waitFor(() => inFlight.length === 2);
        assert.equal(findBtn("Đang kiểm tra…")?.props.disabled, true);

        inFlight[1].gate.resolve("ok");
        await view.waitFor(
          () =>
            !view.text().includes("Chưa xác minh được quyền thao tác") &&
            findBtn("Chạy AI") !== null,
        );
      } finally {
        for (const req of inFlight) req.gate.resolve("fail");
        view.unmount();
      }
    }

    // Part 2: Clicking Thử lại while a background visibilitychange retry is already in-flight attaches without aborting it.
    {
      const visibilityListeners = new Set();
      globalThis.document = makeBoardDoc(visibilityListeners);
      const { session } = makeSessionAndAccess([
        "candidate.read",
        "candidate.write",
      ]);
      let accessCalls = 0;
      const bgRequests = [];
      session.client = () => ({
        GET: async (apiPath, options) => {
          if (apiPath === "/staff/v1/access") {
            accessCalls += 1;
            if (accessCalls === 1) {
              return { response: { ok: false, status: 503 }, error: {} };
            }
            const gate = deferred();
            bgRequests.push({ signal: options?.signal, gate });
            await gate.promise;
            return {
              response: { ok: true, status: 200 },
              data: {
                identity: session.identity(),
                permissions: ["candidate.read", "candidate.write"],
              },
            };
          }
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            return {
              response: { ok: true, status: 200 },
              data: makeBoardData("run-bg-attach"),
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(HarnessBoardPage, {
        session,
        runId: "run-bg-attach",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
        onOpenPosition: noop,
      });
      const findBtn = (label) =>
        view.find((n) => n.type === "button" && n.text().trim() === label);
      try {
        await view.waitFor(
          () => accessCalls === 1 && findBtn("Thử lại") !== null,
        );
        globalThis.document.hidden = false;
        for (const fn of visibilityListeners) fn();
        await view.waitFor(() => bgRequests.length === 1);
        assert.equal(findBtn("Thử lại")?.props.disabled, false);

        findBtn("Thử lại").props.onClick();
        await view.flush();
        assert.equal(bgRequests[0].signal.aborted, false);
        assert.equal(accessCalls, 2);
        assert.equal(findBtn("Đang kiểm tra…")?.props.disabled, true);

        bgRequests[0].gate.resolve();
        await view.waitFor(
          () =>
            !view.text().includes("Chưa xác minh được quyền thao tác") &&
            findBtn("Chạy AI") !== null,
        );
      } finally {
        for (const req of bgRequests) req.gate.resolve();
        view.unmount();
      }
    }
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("ConfirmedTable and PendingTable label OpenReview Xem đề xuất only for unconfirmed rows with a usable AI proposal on the application rubric", async () => {
  const {
    ConfirmedTable: HarnessConfirmedTable,
    PendingTable: HarnessPendingTable,
  } = loadTsxModule("apps/desktop/src/screening/board-tables.tsx");
  const {
    GROUP_PAGE_SIZE: HARNESS_GROUP_PAGE_SIZE,
    pendingGroups: harnessPendingGroups,
    pendingRows: harnessPendingRows,
  } = loadTsxModule("apps/desktop/src/screening/matching.ts");
  const { blindAlias: harnessBlindAlias, setBlindScoring: setHarnessBlind } =
    loadTsxModule("apps/desktop/src/applications/blind.ts");
  const { reviewHash: harnessReviewHash } = loadTsxModule(
    "apps/desktop/src/applications/review-route.ts",
  );

  const completedJob = (id, sourceDocId) => ({
    id,
    state: "completed",
    created_at: "2026-12-10T07:59:00Z",
    started_at: "2026-12-10T08:00:00Z",
    finished_at: "2026-12-10T08:01:00Z",
    step: null,
    step_started_at: null,
    error_code: null,
    error_message: null,
    source_document_id: sourceDocId,
  });

  const runId = "run-open-label";
  const confirmedRows = [
    {
      ...SAMPLE_CONFIRMED_ROW,
      application_id: "app-conf-ai",
      candidate_name: "Nguyễn Đã Chấm",
      added_at: "2026-12-10T08:00:00Z",
      ai_job: completedJob("job-conf-1", "doc-1"),
      ai_proposal: { source_state: "current" },
    },
    {
      ...SAMPLE_CONFIRMED_UNKNOWN_ROW,
      application_id: "app-conf-unknown-ai",
      candidate_name: "Trần Đã Chấm Chưa Rõ",
      added_at: "2026-12-10T08:01:00Z",
      ai_job: completedJob("job-conf-2", "doc-1"),
      ai_proposal: { source_state: "current" },
    },
  ];

  const basePending = {
    ...SAMPLE_PENDING_FULL_ROW,
    added_at: "2026-12-10T08:00:00Z",
  };
  const pendingInput = [
    {
      ...basePending,
      application_id: "app-ready-full",
      candidate_name: "Lê Đủ Đề Xuất",
    },
    {
      ...SAMPLE_PENDING_PARTIAL_ROW,
      application_id: "app-ready-partial",
      candidate_name: "Phạm Một Phần",
      added_at: "2026-12-10T08:01:00Z",
    },
    {
      ...basePending,
      application_id: "app-no-ai",
      candidate_name: "Hoàng Chưa AI",
      ai_job: null,
      ai_proposal: null,
      ai_estimate: null,
      ai_coverage: null,
    },
    {
      ...basePending,
      application_id: "app-queued",
      candidate_name: "Đỗ Đang Chờ",
      ai_job: {
        ...completedJob("job-q", "doc-2"),
        state: "queued",
        started_at: null,
        finished_at: null,
      },
      ai_proposal: null,
      ai_estimate: null,
      ai_coverage: null,
    },
    {
      ...basePending,
      application_id: "app-running",
      candidate_name: "Bùi Đang Chạy",
      ai_job: {
        ...completedJob("job-r", "doc-2"),
        state: "running",
        finished_at: null,
      },
      ai_proposal: null,
      ai_estimate: null,
      ai_coverage: null,
    },
    {
      ...basePending,
      application_id: "app-failed",
      candidate_name: "Hồ AI Lỗi",
      ai_job: {
        ...completedJob("job-f", "doc-2"),
        state: "failed",
        error_code: "AI_INTERRUPTED",
      },
      ai_proposal: null,
      ai_estimate: null,
      ai_coverage: null,
    },
    {
      ...basePending,
      application_id: "app-stale-doc",
      candidate_name: "Vũ CV Cũ",
      document: {
        upload: "ready",
        document_id: "doc-new",
        extraction: "complete",
      },
      ai_job: completedJob("job-stale", "doc-old"),
      ai_proposal: { source_state: "replaced" },
      ai_estimate: null,
      ai_coverage: null,
    },
    {
      ...basePending,
      application_id: "app-replaced-null-src",
      candidate_name: "Ngô Thay CV",
      ai_job: completedJob("job-rep-null", null),
      ai_proposal: { source_state: "replaced" },
      ai_estimate: null,
      ai_coverage: null,
    },
    {
      ...basePending,
      application_id: "app-unavailable",
      candidate_name: "Đinh CV Gỡ",
      ai_job: completedJob("job-unavail", "doc-2"),
      ai_proposal: { source_state: "unavailable" },
      ai_estimate: null,
      ai_coverage: null,
    },
    {
      ...basePending,
      application_id: "app-pinned-ready",
      candidate_name: "Dương Bộ Cũ Có AI",
      rubric_version: 1,
      rubric_matches_run: false,
      document: {
        upload: "ready",
        document_id: "doc-pin-1",
        extraction: "complete",
      },
      ai_job: completedJob("job-run-old", "doc-older"),
      pinned_job: completedJob("job-pin-1", "doc-pin-1"),
      ai_proposal: { source_state: "replaced" },
      ai_estimate: null,
      ai_coverage: null,
    },
    {
      ...basePending,
      application_id: "app-pinned-stale",
      candidate_name: "Tạ Bộ Cũ CV Cũ",
      rubric_version: 1,
      rubric_matches_run: false,
      document: {
        upload: "ready",
        document_id: "doc-pin-new",
        extraction: "complete",
      },
      ai_job: completedJob("job-run-new", "doc-pin-new"),
      pinned_job: completedJob("job-pin-old", "doc-pin-old"),
      ai_proposal: { source_state: "current" },
    },
    {
      ...basePending,
      application_id: "app-pinned-removed",
      candidate_name: "Mai Bộ Cũ Mất CV",
      rubric_version: 1,
      rubric_matches_run: false,
      document: { upload: "none", document_id: null, extraction: null },
      ai_job: null,
      pinned_job: completedJob("job-pin-gone", "doc-pin-gone"),
      ai_proposal: null,
      ai_estimate: null,
      ai_coverage: null,
    },
    {
      ...basePending,
      application_id: "app-pinned-no-job",
      candidate_name: "Cao Bộ Cũ Chưa AI",
      rubric_version: 1,
      rubric_matches_run: false,
      document: {
        upload: "ready",
        document_id: "doc-pin-3",
        extraction: "complete",
      },
      ai_job: completedJob("job-run-3", "doc-pin-3"),
      pinned_job: null,
      ai_proposal: { source_state: "current" },
    },
    {
      ...basePending,
      application_id: "app-pinned-scored",
      candidate_name: "Lý Bộ Cũ Đã Chấm",
      rubric_version: 1,
      rubric_matches_run: false,
      document: {
        upload: "ready",
        document_id: "doc-pin-4",
        extraction: "complete",
      },
      confirmed: null,
      confirmed_elsewhere: {
        total: "4.00",
        recommendation: "tot",
        rubric_version: 1,
        assessed_at: "2026-12-10T09:00:00Z",
        ai_assisted: true,
      },
      ai_job: null,
      pinned_job: completedJob("job-pin-4", "doc-pin-4"),
      ai_proposal: null,
      ai_estimate: null,
      ai_coverage: null,
    },
  ];

  const groups = harnessPendingGroups(harnessPendingRows(pendingInput), {
    canWrite: true,
    autoQueue: false,
    intakeActive: false,
    failures: new Map(),
  });
  const openGroups = new Map([
    [0, true],
    [1, true],
    [2, true],
  ]);

  setHarnessBlind(false);
  const confirmedView = mount(HarnessConfirmedTable, {
    rows: confirmedRows,
    limit: HARNESS_GROUP_PAGE_SIZE,
    onMore: noop,
    runId,
    now: Date.parse("2026-12-10T08:05:00Z"),
  });
  const pendingView = mount(HarnessPendingTable, {
    groups,
    runVersion: 2,
    partialRule: SAMPLE_PARTIAL_RULE,
    working: null,
    onRerun: noop,
    onRead: noop,
    changes: null,
    now: Date.parse("2026-12-10T08:05:00Z"),
    sourceTitle: null,
    openGroups,
    onToggleGroup: noop,
    bandLimits: {},
    onMoreBand: noop,
    runId,
  });
  const linkIn = (view, id) =>
    view.find((n) => n.type === "a" && n.props["data-board-open"] === id);
  try {
    for (const [id, name] of [
      ["app-conf-ai", "Nguyễn Đã Chấm"],
      ["app-conf-unknown-ai", "Trần Đã Chấm Chưa Rõ"],
    ]) {
      const link = linkIn(confirmedView, id);
      assert.ok(link, id);
      assert.equal(link.text().trim(), "Chấm điểm");
      assert.equal(
        link.props["aria-label"],
        `Chấm điểm — Mở màn hình chấm điểm của ${name}`,
      );
      assert.equal(link.props.href, `#${harnessReviewHash(id, runId)}`);
    }

    const expectedPending = [
      ["app-ready-full", "Xem đề xuất", "Lê Đủ Đề Xuất"],
      ["app-ready-partial", "Xem đề xuất", "Phạm Một Phần"],
      ["app-pinned-ready", "Xem đề xuất", "Dương Bộ Cũ Có AI"],
      ["app-no-ai", "Chấm điểm", "Hoàng Chưa AI"],
      ["app-queued", "Chấm điểm", "Đỗ Đang Chờ"],
      ["app-running", "Chấm điểm", "Bùi Đang Chạy"],
      ["app-failed", "Chấm điểm", "Hồ AI Lỗi"],
      ["app-stale-doc", "Chấm điểm", "Vũ CV Cũ"],
      ["app-replaced-null-src", "Chấm điểm", "Ngô Thay CV"],
      ["app-unavailable", "Chấm điểm", "Đinh CV Gỡ"],
      ["app-pinned-stale", "Chấm điểm", "Tạ Bộ Cũ CV Cũ"],
      ["app-pinned-removed", "Chấm điểm", "Mai Bộ Cũ Mất CV"],
      ["app-pinned-no-job", "Chấm điểm", "Cao Bộ Cũ Chưa AI"],
      ["app-pinned-scored", "Chấm điểm", "Lý Bộ Cũ Đã Chấm"],
    ];
    for (const [id, label, name] of expectedPending) {
      const link = linkIn(pendingView, id);
      assert.ok(link, id);
      assert.equal(link.text().trim(), label, id);
      assert.equal(
        link.props["aria-label"],
        `${label} — Mở màn hình chấm điểm của ${name}`,
        id,
      );
      assert.equal(link.props.href, `#${harnessReviewHash(id, runId)}`, id);
    }

    setHarnessBlind(true);
    await pendingView.flush();
    assert.equal(
      linkIn(pendingView, "app-ready-full")?.text().trim(),
      "Xem đề xuất",
    );
    assert.equal(
      linkIn(pendingView, "app-ready-full")?.props["aria-label"],
      `Xem đề xuất — Mở màn hình chấm điểm của ${harnessBlindAlias("app-ready-full")}`,
    );
    assert.equal(
      linkIn(pendingView, "app-stale-doc")?.props["aria-label"],
      `Chấm điểm — Mở màn hình chấm điểm của ${harnessBlindAlias("app-stale-doc")}`,
    );
  } finally {
    confirmedView.unmount();
    pendingView.unmount();
    setHarnessBlind(false);
  }
});

// --- Bulk apply AI proposals on the screening board ------------------------------------

function makeBulkDoc(visibilityListeners = new Set()) {
  return {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  };
}

function makeBulkRow(id, name, extra = {}) {
  return {
    application_id: id,
    application_revision: 9,
    candidate_id: `cand-${id}`,
    candidate_name: name,
    added_at: "2026-12-10T08:00:00Z",
    stage: "received",
    integrity: null,
    rubric_version: 1,
    rubric_matches_run: true,
    document: {
      upload: "ready",
      document_id: `doc-${id}`,
      version_number: 1,
      extraction: "complete",
      extraction_error: null,
    },
    confirmed: null,
    confirmed_elsewhere: null,
    ai_job: {
      id: `job-${id}`,
      state: "completed",
      created_at: "2026-12-10T08:00:00Z",
      started_at: "2026-12-10T08:00:00Z",
      finished_at: "2026-12-10T08:01:00Z",
      step: null,
      step_started_at: null,
      error_code: null,
      source_document_id: `doc-${id}`,
    },
    pinned_job: null,
    ai_proposal: {
      id: `prop-${id}`,
      job_id: `job-${id}`,
      created_at: "2026-12-10T08:01:00Z",
      source_state: "current",
      from_latest_job: true,
    },
    ai_estimate: {
      kind: "ai_estimate",
      proposal_id: `prop-${id}`,
      total: "4.00",
      exact_total: "4",
    },
    ai_partial_estimate: null,
    ai_coverage: null,
    ...extra,
  };
}

/** The integrity report of one application: nothing to look at unless `extra` says so. */
function integrityReply(applicationId, extra = {}) {
  return {
    response: { ok: true, status: 200 },
    data: {
      application_id: applicationId,
      state: "ready",
      document_id: `doc-${applicationId}`,
      version_number: 1,
      version: "ig-v1",
      items: [],
      ...extra,
    },
  };
}

function makeBulkContext(applicationId, extra = {}) {
  const docId = `doc-${applicationId}`;
  const jobId = `job-${applicationId}`;
  const proposalId = `prop-${applicationId}`;
  return {
    application_id: applicationId,
    archived: false,
    unavailable_reason: null,
    rubric_id: "rub-1",
    rubric_version: 1,
    current_revision: 0,
    history: [],
    facts: [],
    reviewable_facts: 0,
    reason_characters: 500,
    evidence_policy: {
      levels_by_citations: [3, 4, 5],
      experience_kinds: ["work_period", "job_text"],
      skill_only_max_level: 2,
    },
    criteria: [
      {
        key: "python",
        title: "Kinh nghiệm Python",
        description: "Phát triển backend Python",
        weight: "60",
        mandatory: null,
        levels: [1, 2, 3, 4, 5].map((level) => ({
          level,
          description: `Mức ${String(level)}`,
        })),
      },
      {
        key: "sql",
        title: "SQL",
        description: "PostgreSQL",
        weight: "40",
        mandatory: null,
        levels: [1, 2, 3, 4, 5].map((level) => ({
          level,
          description: `Mức ${String(level)}`,
        })),
      },
    ],
    ai: "idle",
    ai_reason: null,
    job: {
      id: jobId,
      application_id: applicationId,
      state: "completed",
      error_code: null,
      created_at: "2026-12-10T08:00:00Z",
      finished_at: "2026-12-10T08:01:00Z",
    },
    proposal: {
      id: proposalId,
      application_id: applicationId,
      job_id: jobId,
      rubric_definition_id: "rub-1",
      created_at: "2026-12-10T08:01:00Z",
      manifest_digest: "digest-1",
      runtime_tag: "local",
      rejected_quotes: 0,
      summary_vi: "Tóm tắt",
      verify_items_vi: [],
      interview_questions_vi: [],
      source: {
        document_id: docId,
        version_number: 1,
        state: "current",
      },
      criteria: [
        {
          criterion_key: "python",
          level: 4,
          status: "MATCH",
          reason: "scored",
          explanation_vi: "Có kinh nghiệm",
          missing_vi: "",
          jd_keywords: [],
          probabilities: null,
          quotes: [],
          suggested_review_ids: [],
        },
        {
          criterion_key: "sql",
          level: 3,
          status: "MATCH",
          reason: "scored",
          explanation_vi: "Biết SQL",
          missing_vi: "",
          jd_keywords: [],
          probabilities: null,
          quotes: [],
          suggested_review_ids: [],
        },
      ],
    },
    ...extra,
  };
}

test("ScreeningBoardPage bulk AI bar counts hidden and collapsed rows, skips ineligible rows, supports tri-state select-all, and hides for read-only users", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { BoardBulkApply } =
    await import("../apps/desktop/src/screening/board-selection.tsx");

  // Real Radix SSR tri-state check: unchecked, indeterminate ("mixed"), checked.
  const { session: ssrSession } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  for (const [allState, selectedCount, ariaChecked, dataState] of [
    [false, 0, 'aria-checked="false"', 'data-state="unchecked"'],
    ["indeterminate", 1, 'aria-checked="mixed"', 'data-state="indeterminate"'],
    [true, 3, 'aria-checked="true"', 'data-state="checked"'],
  ]) {
    const barHtml = render(
      h(BoardBulkApply, {
        session: ssrSession,
        runId: "run-ssr-bar",
        canWrite: true,
        blocked: false,
        eligibleCount: 3,
        selection: {
          selectedIds: new Set(),
          selectedRows: Array.from({ length: selectedCount }),
          allState,
          toggleRow: noop,
          toggleAll: noop,
          remove: noop,
        },
        pendingHeadingRef: { current: null },
        onReload: noop,
      }),
    );
    assert.ok(barHtml.includes("Chọn tất cả (3)"));
    assert.ok(
      barHtml.includes(`Áp dụng đề xuất AI (${String(selectedCount)})`),
    );
    assert.ok(
      barHtml.includes(ariaChecked),
      `${String(allState)} ${ariaChecked}`,
    );
    assert.ok(barHtml.includes(dataState), `${String(allState)} ${dataState}`);
  }

  const prevDoc = globalThis.document;
  globalThis.document = makeBulkDoc();
  try {
    // 55 eligible in Band 0 (5 hidden behind Hiện thêm) + 1 eligible in collapsed Band 1 = 56.
    const band0 = Array.from({ length: 55 }, (_, i) =>
      makeBulkRow(`b0-${String(i + 1)}`, `Ứng viên B0-${String(i + 1)}`),
    );
    const band1Eligible = makeBulkRow("b1-1", "Ứng viên Nhóm Gập", {
      ai_estimate: null,
      ai_partial_estimate: null,
      ai_coverage: {
        known: 1,
        weighted: 4,
        known_weight_percent: 25,
        exact_share: "0.25",
        unknown: [{ key: "sql", title: "SQL" }],
        mandatory_unknown: [],
        mandatory_below: [],
      },
    });
    const band2Queued = makeBulkRow("b2-q", "Ứng viên Chờ AI", {
      ai_job: {
        id: "j-q",
        state: "queued",
        created_at: "2026-12-10T08:00:00Z",
        started_at: null,
        finished_at: null,
        error_code: null,
        source_document_id: "doc-b2-q",
      },
      ai_proposal: null,
      ai_estimate: null,
    });
    const band2Failed = makeBulkRow("b2-f", "Ứng viên Lỗi AI", {
      ai_job: {
        id: "j-f",
        state: "failed",
        created_at: "2026-12-10T08:00:00Z",
        started_at: "2026-12-10T08:00:00Z",
        finished_at: "2026-12-10T08:01:00Z",
        error_code: "AI_TIMEOUT",
        source_document_id: "doc-b2-f",
      },
      ai_proposal: null,
      ai_estimate: null,
    });
    const band2Replaced = makeBulkRow("b2-r", "Ứng viên CV Mới", {
      document: {
        upload: "ready",
        document_id: "doc-new",
        version_number: 2,
        extraction: "complete",
        extraction_error: null,
      },
      ai_proposal: {
        id: "prop-r",
        job_id: "job-b2-r",
        created_at: "2026-12-10T08:01:00Z",
        source_state: "replaced",
        from_latest_job: true,
      },
      ai_estimate: null,
    });
    const band2CloseReading = makeBulkRow("b2-i", "Ứng viên Đọc Kỹ", {
      integrity: { count: 1, codes: ["INSTRUCTION_LINE"] },
      ai_estimate: null,
    });
    const boardData = {
      run: {
        id: "run-bulk-1",
        company_id: "comp-1",
        position_id: "pos-1",
        position_title: "Kỹ sư Backend",
        title: "Lô chọn hàng loạt",
        rubric_version: 1,
        created_at: "2026-12-10T08:00:00Z",
        source: null,
      },
      items: [
        ...band0,
        band1Eligible,
        band2Queued,
        band2Failed,
        band2Replaced,
        band2CloseReading,
      ],
      partial_rule: SAMPLE_PARTIAL_RULE,
      ai_ms_per_cv: null,
      newer_rubric: null,
    };

    const mountWithPerms = (permissions) => {
      const { session } = makeSessionAndAccess(permissions);
      let accessReads = 0;
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/access") {
            accessReads += 1;
            return {
              response: { ok: true, status: 200 },
              data: { identity: session.identity(), permissions },
            };
          }
          if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
            return { response: { ok: true, status: 200 }, data: boardData };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      return {
        accessReads: () => accessReads,
        view: mount(HarnessBoardPage, {
          session,
          runId: "run-bulk-1",
          blocked: false,
          pollMs: 60_000,
          aiQueueOrder: "arrival",
          onOpenPosition: noop,
        }),
      };
    };

    // Writer sees bar with n = 56, k = 0 initially, no checkboxes on ineligible rows.
    const { view: writerView } = mountWithPerms([
      "candidate.read",
      "candidate.write",
    ]);
    try {
      await writerView.waitFor(() =>
        writerView.text().includes("Chọn tất cả (56)"),
      );
      const applyBtn = () =>
        writerView.find(
          (n) =>
            n.type === "button" && n.text().includes("Áp dụng đề xuất AI ("),
        );
      assert.equal(applyBtn()?.text().trim(), "Áp dụng đề xuất AI (0)");
      assert.equal(applyBtn()?.props.disabled, true);

      // Visible eligible rows have checkboxes; ineligible Band 2 rows do not.
      assert.ok(
        writerView.find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn hồ sơ của Ứng viên B0-1",
        ),
      );
      for (const ineligible of [
        "Ứng viên Chờ AI",
        "Ứng viên Lỗi AI",
        "Ứng viên CV Mới",
        "Ứng viên Đọc Kỹ",
      ]) {
        assert.ok(writerView.text().includes(ineligible), ineligible);
        assert.equal(
          writerView.find(
            (n) =>
              n.props.role === "checkbox" &&
              n.props["aria-label"] === `Chọn hồ sơ của ${ineligible}`,
          ),
          null,
          ineligible,
        );
      }

      // A CV to read closely is counted apart and opened on its own.
      assert.ok(
        writerView
          .text()
          .includes("1 hồ sơ có nhãn “Nên đọc kỹ” cần mở từng hồ sơ để chấm."),
      );

      // Select 1 row -> partial (k = 1), button enabled; then select all -> k = 56 (including hidden + collapsed).
      writerView
        .find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn hồ sơ của Ứng viên B0-1",
        )
        .props.onClick();
      await writerView.flush();
      assert.equal(applyBtn()?.text().trim(), "Áp dụng đề xuất AI (1)");
      assert.equal(applyBtn()?.props.disabled, false);

      const selectAll = () =>
        writerView.find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn tất cả (56)",
        );
      selectAll().props.onClick();
      await writerView.flush();
      assert.equal(applyBtn()?.text().trim(), "Áp dụng đề xuất AI (56)");

      // Clicking select-all again clears all 56.
      selectAll().props.onClick();
      await writerView.flush();
      assert.equal(applyBtn()?.text().trim(), "Áp dụng đề xuất AI (0)");
      assert.equal(applyBtn()?.props.disabled, true);
    } finally {
      writerView.unmount();
    }

    // Read-only user sees neither the bar nor any row checkboxes.
    const { view: roView, accessReads } = mountWithPerms(["candidate.read"]);
    try {
      await roView.waitFor(
        () => accessReads() > 0 && roView.text().includes("Lô chọn hàng loạt"),
      );
      await roView.flush();
      assert.equal(roView.text().includes("Chọn tất cả"), false);
      assert.equal(roView.text().includes("Áp dụng đề xuất AI"), false);
      assert.equal(
        roView.find((n) => n.props.role === "checkbox"),
        null,
      );
    } finally {
      roView.unmount();
    }
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("ScreeningBoardPage excludes unread upgraded 1.1.4 rows from bulk apply without miscounting close-reading rows, and bulk Đọc lại N CV reads without running AI then unlocks bulk apply", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { canApplyInBatch: harnessCanApplyInBatch } = loadTsxModule(
    "apps/desktop/src/screening/apply-proposals.ts",
  );

  const makeUnread114 = (id, name) =>
    makeBulkRow(id, name, {
      document: {
        upload: "ready",
        document_id: `doc-${id}`,
        version_number: 1,
        extraction: "pending",
        extraction_error: null,
      },
    });

  const rowReady = makeBulkRow("app-115", "Nguyễn Đã Đọc Lại");
  const rowUnread1 = makeUnread114("app-114-1", "Trần Chưa Đọc 1");
  const rowUnread2 = makeUnread114("app-114-2", "Lê Chưa Đọc 2");

  assert.equal(harnessCanApplyInBatch(rowReady), true);
  assert.equal(harnessCanApplyInBatch(rowUnread1), false);
  assert.equal(
    harnessCanApplyInBatch({
      ...rowUnread1,
      document: { ...rowUnread1.document, extraction: "partial" },
    }),
    true,
  );

  const prevDoc = globalThis.document;
  globalThis.document = makeBulkDoc();
  try {
    const rows = {
      "app-115": rowReady,
      "app-114-1": rowUnread1,
      "app-114-2": rowUnread2,
    };
    const extractCalls = [];
    const aiCalls = [];
    const firstGate = deferred();
    const firstStarted = deferred();

    const { session } = makeSessionAndAccess([
      "candidate.read",
      "candidate.write",
    ]);
    session.client = () => ({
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
        if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
          return {
            response: { ok: true, status: 200 },
            data: {
              run: {
                id: "run-x3-3",
                company_id: "comp-1",
                position_id: "pos-1",
                position_title: "Kỹ sư Backend",
                title: "Lô áp dụng sau cập nhật",
                rubric_version: 1,
                created_at: "2026-12-10T08:00:00Z",
                source: null,
              },
              items: Object.values(rows),
              partial_rule: SAMPLE_PARTIAL_RULE,
              ai_ms_per_cv: null,
              newer_rubric: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: { id: "cand", revision: 3 },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath.endsWith("/extraction")) {
          const docId = options.params.path.document_id;
          extractCalls.push(docId);
          if (docId === "doc-app-114-1") {
            firstStarted.resolve();
            await firstGate.promise;
          }
          const match = Object.values(rows).find(
            (row) => row.document.document_id === docId,
          );
          if (match) {
            rows[match.application_id] = {
              ...match,
              document: { ...match.document, extraction: "complete" },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { state: "complete" },
          };
        }
        if (apiPath.endsWith("/ai-assessments")) {
          aiCalls.push(options.params.path.application_id);
          return { response: { ok: true, status: 200 }, data: {} };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(HarnessBoardPage, {
      session,
      runId: "run-x3-3",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
      onOpenPosition: noop,
    });
    const rereadBtn = () =>
      view.find(
        (n) => n.type === "button" && /^Đọc lại \d+ CV$/u.test(n.text().trim()),
      );
    try {
      await view.waitFor(
        () => view.text().includes("Chọn tất cả (1)") && rereadBtn() !== null,
      );

      // X3-3: only the read row is selectable; unread 1.1.4 rows are not miscounted as Nên đọc kỹ.
      assert.equal(
        view.find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn hồ sơ của Trần Chưa Đọc 1",
        ),
        null,
      );
      assert.equal(view.text().includes("có nhãn “Nên đọc kỹ”"), false);
      assert.ok(view.text().includes("Có đề xuất AI · cần đọc lại CV"));
      assert.equal(view.text().includes("Chưa yêu cầu AI"), false);
      assert.equal(view.text().includes("chưa có gợi ý của AI"), false);
      assert.ok(
        view
          .text()
          .includes(
            "2 CV cần đọc lại sau khi cập nhật phần mềm. Đề xuất của AI vẫn giữ nguyên.",
          ),
      );
      assert.equal(rereadBtn().text().trim(), "Đọc lại 2 CV");

      // Click Đọc lại 2 CV -> reads via existing queue without running AI.
      rereadBtn().props.onClick();
      await firstStarted.promise;
      await view.flush();
      assert.ok(
        view.text().includes("Đang đọc lại 2 CV, giữ màn hình này mở."),
      );
      assert.equal(
        /Đang đọc lại \d+ CV trước khi gửi AI/u.test(view.text()),
        false,
      );

      firstGate.resolve();
      await view.waitFor(
        () => view.text().includes("Chọn tất cả (3)") && rereadBtn() === null,
      );
      await new Promise((resolve) => setTimeout(resolve, 25));
      await view.flush();

      assert.deepEqual(extractCalls, ["doc-app-114-1", "doc-app-114-2"]);
      assert.deepEqual(aiCalls, []);
      assert.ok(
        view.find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn hồ sơ của Trần Chưa Đọc 1",
        ),
      );
      assert.ok(
        view.find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn hồ sơ của Lê Chưa Đọc 2",
        ),
      );
    } finally {
      firstGate.resolve();
      view.unmount();
    }

    // Read-only users do not see the Đọc lại N CV write button.
    const { session: roSession } = makeSessionAndAccess(["candidate.read"]);
    let roAccess = 0;
    roSession.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          roAccess += 1;
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: roSession.identity(),
              permissions: ["candidate.read"],
            },
          };
        }
        if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
          return {
            response: { ok: true, status: 200 },
            data: {
              run: {
                id: "run-x3-3-ro",
                company_id: "comp-1",
                position_id: "pos-1",
                position_title: "Kỹ sư Backend",
                title: "Lô chỉ xem",
                rubric_version: 1,
                created_at: "2026-12-10T08:00:00Z",
                source: null,
              },
              items: [makeUnread114("app-ro-1", "Phạm Chỉ Xem")],
              partial_rule: SAMPLE_PARTIAL_RULE,
              ai_ms_per_cv: null,
              newer_rubric: null,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const roView = mount(HarnessBoardPage, {
      session: roSession,
      runId: "run-x3-3-ro",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
      onOpenPosition: noop,
    });
    try {
      await roView.waitFor(
        () => roAccess > 0 && roView.text().includes("Phạm Chỉ Xem"),
      );
      await roView.flush();
      assert.equal(roView.text().includes("Đọc lại 1 CV"), false);
      assert.ok(roView.text().includes("Có đề xuất AI · cần đọc lại CV"));
    } finally {
      roView.unmount();
    }
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("Y4-01: ScreeningBoardPage Đọc lại N CV includes failed rows and Tiếp tục đọc lại CV retries prior failures", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const makeRow = (id, name, extraction) =>
    makeBulkRow(id, name, {
      document: {
        upload: "ready",
        document_id: `doc-${id}`,
        version_number: 1,
        extraction,
        extraction_error: null,
      },
    });
  const rows = {
    "app-fail": makeRow("app-fail", "Nguyễn Đọc Lỗi", "failed"),
    "app-pend": makeRow("app-pend", "Trần Chờ Đọc", "pending"),
  };
  const extractCalls = [];
  const aiCalls = [];
  let mode = "fail-both";

  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-y4-01",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lô đọc lại CV lỗi",
              rubric_version: 1,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: Object.values(rows),
            partial_rule: SAMPLE_PARTIAL_RULE,
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: { id: "cand", revision: 3 },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/extraction")) {
        const docId = options.params.path.document_id;
        extractCalls.push(docId);
        if (mode === "fail-both") {
          return {
            response: { ok: true, status: 200 },
            data: { state: "failed" },
          };
        }
        if (mode === "fail-then-pause") {
          if (docId === "doc-app-fail") {
            return {
              response: { ok: true, status: 200 },
              data: { state: "failed" },
            };
          }
          return {
            response: { ok: false, status: 401 },
            error: {
              code: "AUTH_DENIED",
              message: "Phiên đăng nhập đã hết hạn.",
            },
          };
        }
        const match = Object.values(rows).find(
          (row) => row.document.document_id === docId,
        );
        if (match) {
          rows[match.application_id] = {
            ...match,
            document: { ...match.document, extraction: "complete" },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { state: "complete" },
        };
      }
      if (apiPath.endsWith("/ai-assessments")) {
        aiCalls.push(options.params.path.application_id);
        return { response: { ok: true, status: 200 }, data: {} };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const prevDoc = globalThis.document;
  let view;
  try {
    globalThis.document = makeBulkDoc();
    view = mount(HarnessBoardPage, {
      session,
      runId: "run-y4-01",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
      onOpenPosition: noop,
    });
    const button = (label) =>
      view.find((n) => n.type === "button" && n.text().trim() === label);

    // Failed and pending rows both count; repeated failure stops without looping.
    await view.waitFor(() => button("Đọc lại 2 CV") !== null);
    button("Đọc lại 2 CV").props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("2 CV chưa đọc lại được") &&
        button("Đọc lại 2 CV") !== null,
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    await view.flush();
    assert.deepEqual(extractCalls, ["doc-app-fail", "doc-app-pend"]);

    // First row fails read, second pauses the queue -> Tiếp tục đọc lại CV.
    mode = "fail-then-pause";
    button("Đọc lại 2 CV").props.onClick();
    await view.waitFor(() => button("Tiếp tục đọc lại CV") !== null);
    assert.deepEqual(extractCalls, [
      "doc-app-fail",
      "doc-app-pend",
      "doc-app-fail",
      "doc-app-pend",
    ]);

    // Resuming retries both rows without running AI.
    mode = "succeed";
    button("Tiếp tục đọc lại CV").props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("Chọn tất cả (2)") &&
        view.find(
          (n) =>
            n.type === "button" && /^Đọc lại \d+ CV$/u.test(n.text().trim()),
        ) === null,
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    await view.flush();

    assert.deepEqual(extractCalls, [
      "doc-app-fail",
      "doc-app-pend",
      "doc-app-fail",
      "doc-app-pend",
      "doc-app-fail",
      "doc-app-pend",
    ]);
    assert.deepEqual(aiCalls, []);
  } finally {
    view?.unmount();
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("ScreeningBoardPage bulk AI dialog sends no request without confirmation and returns focus on Hủy", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const writes = [];
  const boardData = {
    run: {
      id: "run-bulk-confirm",
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: "Lô xác nhận",
      rubric_version: 1,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items: [
      makeBulkRow("app-c1", "Nguyễn Một"),
      makeBulkRow("app-c2", "Trần Hai"),
    ],
    partial_rule: SAMPLE_PARTIAL_RULE,
    ai_ms_per_cv: null,
    newer_rubric: null,
  };
  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return { response: { ok: true, status: 200 }, data: boardData };
      }
      writes.push(`GET:${apiPath}`);
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      writes.push(`POST:${apiPath}`);
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const prevDoc = globalThis.document;
  globalThis.document = makeBulkDoc();
  const view = mount(HarnessBoardPage, {
    session,
    runId: "run-bulk-confirm",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
    onOpenPosition: noop,
  });
  try {
    await view.waitFor(() => view.text().includes("Chọn tất cả (2)"));
    view
      .find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn tất cả (2)",
      )
      .props.onClick();
    await view.flush();

    const openBtn = view.find(
      (n) =>
        n.type === "button" && n.text().trim() === "Áp dụng đề xuất AI (2)",
    );
    assert.ok(openBtn);
    openBtn.focus();
    openBtn.props.onClick();
    await view.flush();

    const dialog = view.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.ok(dialog.text().includes("Áp dụng đề xuất AI cho 2 hồ sơ?"));
    assert.ok(
      dialog
        .text()
        .includes(
          "Thông tin máy đọc từ CV được xác nhận và điểm được lưu theo mức AI đề xuất. Bạn vẫn sửa được từng hồ sơ sau đó.",
        ),
    );
    const confirmBox = findHostIn(
      dialog,
      (n) =>
        n.props.role === "checkbox" &&
        n.props["aria-label"] ===
          "Tôi đã xem các CV này và đồng ý chấm theo đề xuất của AI",
    );
    assert.ok(confirmBox);
    assert.equal(confirmBox.props["aria-checked"], false);

    const submitBtn = findHostIn(
      dialog,
      (n) => n.type === "button" && n.text().trim() === "Áp dụng",
    );
    assert.ok(submitBtn);
    assert.equal(submitBtn.props.disabled, true);
    submitBtn.props.onClick();
    await view.flush();
    assert.deepEqual(writes, []);

    const cancelBtn = findHostIn(
      dialog,
      (n) => n.type === "button" && n.text().trim() === "Hủy",
    );
    assert.ok(cancelBtn);
    cancelBtn.props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.deepEqual(writes, []);
    assert.equal(globalThis.document.activeElement, openBtn);
  } finally {
    view.unmount();
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("ScreeningBoardPage bulk AI apply confirms unreviewed facts in order with candidate revision, attests non-citable CVs, preserves Unknown, caps over-evidenced levels, reloads, and focuses Chờ chấm", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { EVIDENCE_CAP_OVERRIDE_REASON } = loadTsxModule(
    "apps/desktop/src/screening/apply-proposals.ts",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);

  const events = [];
  const writtenBodies = new Map();
  let app1Confirmed = false;
  let boardLoads = 0;
  let allSaved = false;

  const rows = [
    makeBulkRow("app-1", "Nguyễn Xác Nhận"),
    makeBulkRow("app-2", "Trần Không Trích Dẫn"),
    makeBulkRow("app-3", "Lê Chưa Rõ"),
    makeBulkRow("app-4", "Phạm Hạ Mức"),
  ];

  const makeFactView = (item, kind, quote, history = []) => ({
    item,
    assertion: {
      kind,
      alias: kind === "skill" ? "Python" : null,
      quote,
      section: "Kinh nghiệm",
      polarity: "asserted",
      provenance: "unconfirmed_source",
      semantic_support: "unassessed",
      locator: {
        namespace: "candidate_pdf",
        page: 1,
        start: 0,
        end: quote.length,
        content_digest: "d",
        quote_digest: "q",
      },
    },
    history,
  });

  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        boardLoads += 1;
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-bulk-core",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lô chấm AI",
              rubric_version: 1,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: allSaved
              ? rows.map((row) => ({
                  ...row,
                  confirmed: {
                    kind: "staff_confirmed",
                    revision: 1,
                    total: row.application_id === "app-3" ? null : "4.00",
                    exact_total: row.application_id === "app-3" ? null : "4",
                    recommendation:
                      row.application_id === "app-3" ? "pending" : "tot",
                    rubric_version: 1,
                    assessed_at: "2026-12-10T09:00:00Z",
                    ai_assisted: true,
                  },
                }))
              : rows,
            partial_rule: SAMPLE_PARTIAL_RULE,
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity")
        return integrityReply(options.params.path.application_id);
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options.params.path.application_id;
        events.push(`context:${appId}`);
        if (appId === "app-1") {
          const base = makeBulkContext("app-1", {
            reviewable_facts: app1Confirmed ? 0 : 2,
            facts: app1Confirmed
              ? [
                  {
                    review_id: "rev-1",
                    document_id: "doc-app-1",
                    kind: "work_period",
                    alias: null,
                    quote: "4 năm Python backend",
                    value: null,
                    page: 1,
                  },
                  {
                    review_id: "rev-3",
                    document_id: "doc-app-1",
                    kind: "job_text",
                    alias: null,
                    quote: "Tối ưu PostgreSQL hàng triệu dòng",
                    value: null,
                    page: 1,
                  },
                ]
              : [],
          });
          base.proposal.criteria[0].quotes = [
            {
              page: 1,
              start: 0,
              end: 20,
              text: "4 năm Python backend",
              kind: "SUPPORTED",
            },
            {
              page: 1,
              start: 21,
              end: 55,
              text: "Tối ưu PostgreSQL hàng triệu dòng",
              kind: "SUPPORTED",
            },
          ];
          base.proposal.criteria[1].quotes = [
            {
              page: 1,
              start: 21,
              end: 55,
              text: "Tối ưu PostgreSQL hàng triệu dòng",
              kind: "SUPPORTED",
            },
          ];
          return { response: { ok: true, status: 200 }, data: base };
        }
        if (appId === "app-2") {
          return {
            response: { ok: true, status: 200 },
            data: makeBulkContext("app-2", { reviewable_facts: 0, facts: [] }),
          };
        }
        if (appId === "app-3") {
          const ctx = makeBulkContext("app-3", {
            reviewable_facts: 0,
            facts: [],
          });
          ctx.proposal.criteria[1].level = null;
          ctx.proposal.criteria[1].status = "UNKNOWN";
          ctx.proposal.criteria[1].reason = "no_quotes";
          return { response: { ok: true, status: 200 }, data: ctx };
        }
        if (appId === "app-4") {
          const ctx = makeBulkContext("app-4", {
            reviewable_facts: 0,
            facts: [
              {
                review_id: "rev-skill-only",
                document_id: "doc-app-4",
                kind: "skill",
                alias: "Python",
                quote: "Python",
                value: null,
                page: 1,
              },
            ],
          });
          ctx.proposal.criteria[0].level = 5;
          ctx.proposal.criteria[0].suggested_review_ids = ["rev-skill-only"];
          ctx.proposal.criteria[1].level = null;
          return { response: { ok: true, status: 200 }, data: ctx };
        }
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        const cid = options.params.path.candidate_id;
        events.push(`candidate:${cid}`);
        return {
          response: { ok: true, status: 200 },
          data: { id: cid, revision: 4 },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        events.push(
          `facts:${options.params.path.document_id}:rev=${String(options.params.query.revision)}`,
        );
        return {
          response: { ok: true, status: 200 },
          data: {
            facts: [
              makeFactView(1, "work_period", "4 năm Python backend"),
              makeFactView(2, "skill", "Mục đã bỏ bởi nhân viên", [
                {
                  revision: 1,
                  decision: "rejected",
                  value: null,
                  note: null,
                  actor_login_name: "nv",
                  created_at: "2026-12-10T08:02:00Z",
                },
              ]),
              makeFactView(3, "job_text", "Tối ưu PostgreSQL hàng triệu dòng"),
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
        const item = options.params.path.item;
        events.push(
          `confirm:${String(item)}:rev=${String(options.params.query.revision)}`,
        );
        assert.deepEqual(options.body, {
          expected_revision: 0,
          decision: "confirmed",
          value: null,
          note: null,
        });
        assert.ok(options.params.header["Idempotency-Key"]);
        if (item === 3) app1Confirmed = true;
        return { response: { ok: true, status: 200 }, data: {} };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options.params.path.application_id;
        events.push(`write:${appId}`);
        assert.ok(options.params.header["Idempotency-Key"]);
        writtenBodies.set(appId, options.body);
        if (appId === "app-4") allSaved = true;
        return {
          response: { ok: true, status: 200 },
          data: {
            assessment: {
              id: `ass-${appId}`,
              application_id: appId,
              revision: 1,
              total: appId === "app-3" ? null : "4.00",
              exact_total: appId === "app-3" ? null : "4",
              recommendation: appId === "app-3" ? "pending" : "tot",
            },
            replayed: false,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const prevDoc = globalThis.document;
  globalThis.document = makeBulkDoc();
  const view = mount(HarnessBoardPage, {
    session,
    runId: "run-bulk-core",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
    onOpenPosition: noop,
  });
  try {
    await view.waitFor(() => view.text().includes("Chọn tất cả (4)"));
    const loadsBefore = boardLoads;

    view
      .find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn tất cả (4)",
      )
      .props.onClick();
    await view.flush();
    view
      .find(
        (n) =>
          n.type === "button" && n.text().trim() === "Áp dụng đề xuất AI (4)",
      )
      .props.onClick();
    await view.flush();

    const dialog = () => view.find((n) => n.props.role === "dialog");
    findHostIn(dialog(), (n) => n.props.role === "checkbox").props.onClick();
    await view.flush();
    findHostIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Áp dụng",
    ).props.onClick();

    await view.waitFor(
      () =>
        dialog()?.text().includes("Đã lưu điểm 4 hồ sơ.") &&
        boardLoads > loadsBefore &&
        view.text().includes("Chờ chấm (0)"),
    );

    // Exact call order for app-1: context -> candidate -> facts (rev=4, not app rev 9) -> confirm 1 -> confirm 3 (skipping rejected item 2) -> re-context -> write.
    assert.deepEqual(events.slice(0, 7), [
      "context:app-1",
      "candidate:cand-app-1",
      "facts:doc-app-1:rev=4",
      "confirm:1:rev=4",
      "confirm:3:rev=4",
      "context:app-1",
      "write:app-1",
    ]);

    // Case 3: app-1 write body carries ai_proposal_id, expected_revision: 0, cited evidence, and levels.
    assert.deepEqual(writtenBodies.get("app-1"), {
      expected_revision: 0,
      ai_proposal_id: "prop-app-1",
      reason: null,
      ratings: [
        {
          criterion_key: "python",
          level: 4,
          evidence_confirmed: true,
          evidence: ["rev-1", "rev-3"],
          override_reason: null,
        },
        {
          criterion_key: "sql",
          level: 3,
          evidence_confirmed: true,
          evidence: ["rev-3"],
          override_reason: null,
        },
      ],
    });

    // Case 4: app-2 (no citable facts) saves with evidence_confirmed: true and never fetches candidate/facts.
    assert.equal(events.includes("candidate:cand-app-2"), false);
    assert.deepEqual(writtenBodies.get("app-2"), {
      expected_revision: 0,
      ai_proposal_id: "prop-app-2",
      reason: null,
      ratings: [
        {
          criterion_key: "python",
          level: 4,
          evidence_confirmed: true,
          evidence: [],
          override_reason: null,
        },
        {
          criterion_key: "sql",
          level: 3,
          evidence_confirmed: true,
          evidence: [],
          override_reason: null,
        },
      ],
    });

    // Case 5: app-3 sends level: null for Unknown and appears in the incomplete list with reviewHash link.
    assert.equal(writtenBodies.get("app-3").ratings[1].level, null);
    assert.ok(
      dialog()
        .text()
        .includes("1 hồ sơ còn tiêu chí Chưa rõ nên chưa có tổng điểm:"),
    );
    const incompleteLink = findHostIn(
      dialog(),
      (n) => n.type === "a" && n.text().trim() === "Lê Chưa Rõ",
    );
    assert.ok(incompleteLink);
    assert.equal(incompleteLink.props.href, "#review/app-3/run-bulk-core");

    // Case 6: app-4 caps level 5 -> 2 (skill-only evidence) with the truthful override reason.
    assert.deepEqual(writtenBodies.get("app-4").ratings[0], {
      criterion_key: "python",
      level: 2,
      evidence_confirmed: true,
      evidence: ["rev-skill-only"],
      override_reason: EVIDENCE_CAP_OVERRIDE_REASON,
    });
    assert.equal(
      writtenBodies.get("app-4").ratings[0].override_reason,
      "Mức theo số bằng chứng trong CV, thấp hơn đề xuất AI.",
    );

    // Closing dialog after board reloaded to 0 pending focuses the "Chờ chấm" heading.
    findHostIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    ).props.onClick();
    await view.flush();
    assert.equal(dialog(), null);
    assert.equal(globalThis.document.activeElement?.props.id, "pending");
  } finally {
    view.unmount();
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("ScreeningBoardPage bulk AI apply skips already-scored, stale-proposal, replaced-CV, close-reading, and unread rows without writing", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const writeCalls = [];
  const rows = [
    makeBulkRow("app-s1", "Nguyễn Đã Chấm"),
    makeBulkRow("app-s2", "Trần Đề Xuất Cũ"),
    makeBulkRow("app-s3", "Lê CV Mới"),
    // The board had not worked its label out yet when it was chosen.
    makeBulkRow("app-s4", "Phạm Nhãn Muộn"),
    makeBulkRow("app-s5", "Võ Chưa Đọc Lại"),
  ];
  const reports = {
    "app-s4": { items: [{ code: "INSTRUCTION_LINE" }] },
    "app-s5": { state: "unavailable" },
  };
  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-bulk-skip",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lô bỏ qua",
              rubric_version: 1,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: rows,
            partial_rule: SAMPLE_PARTIAL_RULE,
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity")
        return integrityReply(
          options.params.path.application_id,
          reports[options.params.path.application_id],
        );
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options.params.path.application_id;
        if (appId === "app-s1") {
          return {
            response: { ok: true, status: 200 },
            data: makeBulkContext("app-s1", { current_revision: 1 }),
          };
        }
        if (appId === "app-s2") {
          const ctx = makeBulkContext("app-s2");
          ctx.job.id = "job-newer-running";
          ctx.job.state = "running";
          return { response: { ok: true, status: 200 }, data: ctx };
        }
        if (appId === "app-s3") {
          const ctx = makeBulkContext("app-s3");
          ctx.proposal.source.state = "replaced";
          return { response: { ok: true, status: 200 }, data: ctx };
        }
        return {
          response: { ok: true, status: 200 },
          data: makeBulkContext(appId),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      writeCalls.push(apiPath);
      return { response: { ok: true, status: 200 }, data: {} };
    },
  });

  const prevDoc = globalThis.document;
  globalThis.document = makeBulkDoc();
  const view = mount(HarnessBoardPage, {
    session,
    runId: "run-bulk-skip",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
    onOpenPosition: noop,
  });
  try {
    await view.waitFor(() => view.text().includes("Chọn tất cả (5)"));
    view
      .find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn tất cả (5)",
      )
      .props.onClick();
    await view.flush();
    view
      .find(
        (n) =>
          n.type === "button" && n.text().trim() === "Áp dụng đề xuất AI (5)",
      )
      .props.onClick();
    await view.flush();

    const dialog = () => view.find((n) => n.props.role === "dialog");
    findHostIn(dialog(), (n) => n.props.role === "checkbox").props.onClick();
    await view.flush();
    findHostIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Áp dụng",
    ).props.onClick();

    await view.waitFor(() =>
      dialog()?.text().includes("5 hồ sơ chưa áp dụng được:"),
    );
    assert.deepEqual(writeCalls, []);
    const text = dialog().text();
    assert.ok(text.includes("Đã lưu điểm 0 hồ sơ."));
    assert.ok(text.includes("Nguyễn Đã Chấm: Hồ sơ đã được chấm."));
    assert.ok(text.includes("Trần Đề Xuất Cũ: Đề xuất AI đã cũ"));
    assert.ok(
      text.includes("Lê CV Mới: Ứng viên đã có CV mới, hãy chạy lại AI"),
    );
    assert.ok(
      text.includes(
        "Phạm Nhãn Muộn: Nên đọc kỹ CV: Dòng giống câu ra lệnh cho phần mềm. Hãy mở hồ sơ để chấm.",
      ),
    );
    assert.ok(
      text.includes("Võ Chưa Đọc Lại: Chưa có kết quả đọc CV hiện tại."),
    );
  } finally {
    view.unmount();
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("ScreeningBoardPage bulk AI apply continues past 409, stops on connection loss keeping remaining selected, and stops on 401/403", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { applyProposalForApplication, runApplyProposals } = loadTsxModule(
    "apps/desktop/src/screening/apply-proposals.ts",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const touched = [];
  let row2Saved = false;
  const rows = [
    makeBulkRow("app-e1", "Nguyễn Xung Đột"),
    makeBulkRow("app-e2", "Trần Lưu Được"),
    makeBulkRow("app-e3", "Lê Mất Mạng"),
    makeBulkRow("app-e4", "Phạm Chưa Làm"),
  ];
  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-bulk-err",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lô lỗi mạng",
              rubric_version: 1,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: rows.map((row) =>
              row.application_id === "app-e2" && row2Saved
                ? {
                    ...row,
                    confirmed: {
                      kind: "staff_confirmed",
                      revision: 1,
                      total: "4.00",
                      exact_total: "4",
                      recommendation: "tot",
                      rubric_version: 1,
                      assessed_at: "2026-12-10T09:00:00Z",
                      ai_assisted: true,
                    },
                  }
                : row,
            ),
            partial_rule: SAMPLE_PARTIAL_RULE,
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity")
        return integrityReply(options.params.path.application_id);
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options.params.path.application_id;
        touched.push(appId);
        return {
          response: { ok: true, status: 200 },
          data: makeBulkContext(appId),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options.params.path.application_id;
        if (appId === "app-e1") {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "ASSESSMENT_REVISION_CONFLICT",
              message: "Hồ sơ vừa có người khác chấm.",
            },
          };
        }
        if (appId === "app-e2") {
          row2Saved = true;
          return {
            response: { ok: true, status: 200 },
            data: {
              assessment: { id: "a-e2", revision: 1, total: "4.00" },
              replayed: false,
            },
          };
        }
        if (appId === "app-e3") {
          throw new TypeError("Failed to fetch");
        }
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const prevDoc = globalThis.document;
  globalThis.document = makeBulkDoc();
  const view = mount(HarnessBoardPage, {
    session,
    runId: "run-bulk-err",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
    onOpenPosition: noop,
  });
  try {
    await view.waitFor(() => view.text().includes("Chọn tất cả (4)"));
    view
      .find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn tất cả (4)",
      )
      .props.onClick();
    await view.flush();
    view
      .find(
        (n) =>
          n.type === "button" && n.text().trim() === "Áp dụng đề xuất AI (4)",
      )
      .props.onClick();
    await view.flush();

    const dialog = () => view.find((n) => n.props.role === "dialog");
    findHostIn(dialog(), (n) => n.props.role === "checkbox").props.onClick();
    await view.flush();
    findHostIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Áp dụng",
    ).props.onClick();

    await view.waitFor(() =>
      dialog()?.text().includes("Đã dừng, còn 2 hồ sơ."),
    );
    assert.deepEqual(touched, ["app-e1", "app-e2", "app-e3"]);
    const text = dialog().text();
    assert.ok(text.includes("Đã lưu điểm 1 hồ sơ."));
    assert.ok(text.includes("1 hồ sơ chưa áp dụng được:"));
    assert.ok(text.includes("Nguyễn Xung Đột: Hồ sơ vừa có người khác chấm."));
    assert.ok(findHostIn(dialog(), (n) => n.props.role === "alert"));

    findHostIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    ).props.onClick();
    await view.flush();
    // Remaining 2 rows (app-e3, app-e4) stay selected and open button regains focus.
    const openBtn = view.find(
      (n) =>
        n.type === "button" && n.text().trim() === "Áp dụng đề xuất AI (2)",
    );
    assert.ok(openBtn);
    assert.equal(openBtn.props.disabled, false);
    assert.equal(globalThis.document.activeElement, openBtn);
    assert.equal(
      view.find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn hồ sơ của Lê Mất Mạng",
      )?.props["aria-checked"],
      true,
    );
    assert.equal(
      view.find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn hồ sơ của Phạm Chưa Làm",
      )?.props["aria-checked"],
      true,
    );
  } finally {
    view.unmount();
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }

  // Pure unit checks: 401 and 403 interrupt the whole batch.
  for (const status of [401, 403]) {
    const { session: authSession } = makeSessionAndAccess(["candidate.write"]);
    authSession.client = () => ({
      GET: async () => ({
        response: { ok: false, status },
        error: { code: "AUTH_DENIED", message: `Lỗi ${String(status)}` },
      }),
    });
    const result = await runApplyProposals(
      [
        { application_id: "a1", candidate_id: "c1", candidate_name: "Một" },
        { application_id: "a2", candidate_id: "c2", candidate_name: "Hai" },
      ],
      (target) => applyProposalForApplication(authSession, target),
    );
    assert.equal(result.interrupted, `Lỗi ${String(status)}`);
    assert.deepEqual(
      result.remaining.map((item) => item.application_id),
      ["a1", "a2"],
    );
  }
});

test("ScreeningBoardPage bulk AI Dừng stops after current application, blocks close and beforeunload while running, and keeps remaining selected", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const writeGate = deferred();
  const writeEntered = deferred();
  const attempted = [];
  const rows = [
    makeBulkRow("app-t1", "Nguyễn Đang Làm"),
    makeBulkRow("app-t2", "Trần Sau Một"),
    makeBulkRow("app-t3", "Lê Sau Hai"),
  ];
  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-bulk-stop",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lô dừng",
              rubric_version: 1,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: rows,
            partial_rule: SAMPLE_PARTIAL_RULE,
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity")
        return integrityReply(options.params.path.application_id);
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options.params.path.application_id;
        attempted.push(appId);
        return {
          response: { ok: true, status: 200 },
          data: makeBulkContext(appId),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        writeEntered.resolve();
        await writeGate.promise;
        return {
          response: { ok: true, status: 200 },
          data: {
            assessment: {
              id: `ass-${options.params.path.application_id}`,
              revision: 1,
              total: "4.00",
            },
            replayed: false,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const prevDoc = globalThis.document;
  const prevWindow = globalThis.window;
  globalThis.document = makeBulkDoc();
  // Its own window: only this dialog may hold the page open here.
  globalThis.window = new EventTarget();
  const view = mount(HarnessBoardPage, {
    session,
    runId: "run-bulk-stop",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
    onOpenPosition: noop,
  });
  try {
    await view.waitFor(() => view.text().includes("Chọn tất cả (3)"));
    view
      .find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn tất cả (3)",
      )
      .props.onClick();
    await view.flush();
    view
      .find(
        (n) =>
          n.type === "button" && n.text().trim() === "Áp dụng đề xuất AI (3)",
      )
      .props.onClick();
    await view.flush();

    const dialog = () => view.find((n) => n.props.role === "dialog");
    findHostIn(dialog(), (n) => n.props.role === "checkbox").props.onClick();
    await view.flush();
    findHostIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Áp dụng",
    ).props.onClick();

    await writeEntered.promise;
    await view.flush();

    // Progress status, progressbar, beforeunload guard, and non-closable dialog while running.
    const statusLine = findHostIn(dialog(), (n) => n.props.role === "status");
    assert.ok(statusLine?.text().includes("Đang áp dụng 1/3"));
    assert.ok(findHostIn(dialog(), (n) => n.props.role === "progressbar"));

    const duringUnload = new Event("beforeunload", { cancelable: true });
    globalThis.window.dispatchEvent(duringUnload);
    assert.equal(duringUnload.defaultPrevented, true);

    const esc = new Event("keydown", { cancelable: true });
    esc.key = "Escape";
    globalThis.window.dispatchEvent(esc);
    await view.flush();
    assert.ok(dialog(), "Escape must not close dialog while running");

    // Click Dừng: finishes app-t1, never starts app-t2 or app-t3.
    const stopBtn = findHostIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Dừng",
    );
    assert.ok(stopBtn);
    stopBtn.props.onClick();
    await view.flush();
    writeGate.resolve();

    await view.waitFor(() =>
      dialog()?.text().includes("Đã dừng, còn 2 hồ sơ."),
    );
    assert.deepEqual(attempted, ["app-t1"]);
    assert.ok(dialog().text().includes("Đã lưu điểm 1 hồ sơ."));

    const afterUnload = new Event("beforeunload", { cancelable: true });
    globalThis.window.dispatchEvent(afterUnload);
    assert.equal(afterUnload.defaultPrevented, false);

    findHostIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    ).props.onClick();
    await view.flush();
    assert.ok(
      view.find(
        (n) =>
          n.type === "button" && n.text().trim() === "Áp dụng đề xuất AI (2)",
      ),
    );
  } finally {
    writeGate.resolve();
    view.unmount();
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    globalThis.window = prevWindow;
  }
});

test("ScreeningBoardPage preserves selection across board refreshes and drops rows that become confirmed", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const visibilityListeners = new Set();
  const prevDoc = globalThis.document;
  globalThis.document = makeBulkDoc(visibilityListeners);

  let items = [
    makeBulkRow("app-r1", "Nguyễn Sẽ Chấm"),
    makeBulkRow("app-r2", "Trần Giữ Chọn"),
    makeBulkRow("app-r3", "Lê Chưa Chọn"),
  ];
  let boardLoads = 0;
  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        boardLoads += 1;
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-bulk-refresh",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lô làm mới",
              rubric_version: 1,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items,
            partial_rule: SAMPLE_PARTIAL_RULE,
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessBoardPage, {
    session,
    runId: "run-bulk-refresh",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
    onOpenPosition: noop,
  });
  try {
    await view.waitFor(() => view.text().includes("Chọn tất cả (3)"));
    view
      .find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn hồ sơ của Nguyễn Sẽ Chấm",
      )
      .props.onClick();
    view
      .find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn hồ sơ của Trần Giữ Chọn",
      )
      .props.onClick();
    await view.flush();
    assert.ok(view.text().includes("Áp dụng đề xuất AI (2)"));

    // Board refreshes: app-r1 is now confirmed, app-r4 newly gets a proposal.
    items = [
      {
        ...items[0],
        confirmed: {
          kind: "staff_confirmed",
          revision: 1,
          total: "4.10",
          exact_total: "4.1",
          recommendation: "tot",
          rubric_version: 1,
          assessed_at: "2026-12-10T09:00:00Z",
          ai_assisted: false,
        },
      },
      items[1],
      items[2],
      makeBulkRow("app-r4", "Phạm Mới Xong AI"),
    ];
    const loadsBefore = boardLoads;
    for (const fn of visibilityListeners) fn();
    await view.waitFor(
      () =>
        boardLoads > loadsBefore && view.text().includes("Phạm Mới Xong AI"),
    );

    assert.ok(view.text().includes("Chọn tất cả (3)"));
    assert.ok(view.text().includes("Áp dụng đề xuất AI (1)"));
    assert.equal(
      view.find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn hồ sơ của Trần Giữ Chọn",
      )?.props["aria-checked"],
      true,
    );
    assert.equal(
      view.find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn hồ sơ của Nguyễn Sẽ Chấm",
      ),
      null,
    );
  } finally {
    view.unmount();
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("ScreeningBoardPage bulk AI checkboxes and dialog show only blind aliases while blind scoring is ON", async () => {
  const { ScreeningBoardPage: HarnessBoardPage } = loadTsxModule(
    "apps/desktop/src/screening/board.tsx",
  );
  const { blindAlias: harnessBlindAlias, setBlindScoring: setHarnessBlind } =
    loadTsxModule("apps/desktop/src/applications/blind.ts");
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const real1 = "Nguyễn Thị Bí Mật";
  const real2 = "Trần Văn Riêng Tư";
  const alias1 = harnessBlindAlias("app-bl-1");
  const alias2 = harnessBlindAlias("app-bl-2");
  const rows = [makeBulkRow("app-bl-1", real1), makeBulkRow("app-bl-2", real2)];

  session.client = () => ({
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
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return {
          response: { ok: true, status: 200 },
          data: {
            run: {
              id: "run-bulk-blind",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lô ẩn tên",
              rubric_version: 1,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: rows,
            partial_rule: SAMPLE_PARTIAL_RULE,
            ai_ms_per_cv: null,
            newer_rubric: null,
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity")
        return integrityReply(options.params.path.application_id);
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options.params.path.application_id;
        if (appId === "app-bl-1") {
          const ctx = makeBulkContext("app-bl-1");
          ctx.proposal.criteria[1].level = null;
          return { response: { ok: true, status: 200 }, data: ctx };
        }
        return {
          response: { ok: true, status: 200 },
          data: makeBulkContext("app-bl-2", { current_revision: 1 }),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        return {
          response: { ok: true, status: 200 },
          data: {
            assessment: { id: "ass-bl-1", revision: 1, total: null },
            replayed: false,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const prevDoc = globalThis.document;
  globalThis.document = makeBulkDoc();
  setHarnessBlind(true);
  const view = mount(HarnessBoardPage, {
    session,
    runId: "run-bulk-blind",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
    onOpenPosition: noop,
  });
  try {
    await view.waitFor(() => view.text().includes("Chọn tất cả (2)"));
    assert.ok(
      view.find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === `Chọn hồ sơ của ${alias1}`,
      ),
    );
    assert.ok(
      view.find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === `Chọn hồ sơ của ${alias2}`,
      ),
    );
    assert.equal(view.text().includes(real1), false);
    assert.equal(view.text().includes(real2), false);

    view
      .find(
        (n) =>
          n.props.role === "checkbox" &&
          n.props["aria-label"] === "Chọn tất cả (2)",
      )
      .props.onClick();
    await view.flush();
    view
      .find(
        (n) =>
          n.type === "button" && n.text().trim() === "Áp dụng đề xuất AI (2)",
      )
      .props.onClick();
    await view.flush();

    const dialog = () => view.find((n) => n.props.role === "dialog");
    findHostIn(dialog(), (n) => n.props.role === "checkbox").props.onClick();
    await view.flush();
    findHostIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Áp dụng",
    ).props.onClick();

    await view.waitFor(() => dialog()?.text().includes("Đã lưu điểm 1 hồ sơ."));
    const dialogText = dialog().text();
    assert.ok(dialogText.includes(alias1));
    assert.ok(dialogText.includes(`${alias2}: Hồ sơ đã được chấm.`));
    assert.equal(dialogText.includes(real1), false);
    assert.equal(dialogText.includes(real2), false);
    assert.equal(view.text().includes(real1), false);
    assert.equal(view.text().includes(real2), false);
  } finally {
    view.unmount();
    setHarnessBlind(false);
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("usePdfFacts confirmAll preserves sequential confirmation, skips edited/reviewed items, and reports partial failure", async () => {
  const { usePdfFacts } = loadTsxModule("apps/desktop/src/documents/facts.tsx");
  const { session } = makeSessionAndAccess([
    "candidate.read",
    "candidate.write",
  ]);
  const posted = [];
  const factsData = [1, 2, 3, 4].map((item) => ({
    item,
    assertion: {
      kind: "skill",
      alias: `K${String(item)}`,
      quote: `Quote ${String(item)}`,
      section: "Kỹ năng",
      polarity: "asserted",
      provenance: "unconfirmed_source",
      semantic_support: "unassessed",
      locator: {
        namespace: "candidate_pdf",
        page: 1,
        start: 0,
        end: 7,
        content_digest: "d",
        quote_digest: "q",
      },
    },
    history:
      item === 4
        ? [
            {
              revision: 1,
              decision: "rejected",
              value: null,
              note: null,
              actor_login_name: "nv",
              created_at: "2026-12-10T08:00:00Z",
            },
          ]
        : [],
  }));
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath.endsWith("/extraction/facts")) {
        return {
          response: { ok: true, status: 200 },
          data: { facts: factsData },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/extraction/facts/{item}")) {
        const item = options.params.path.item;
        posted.push({ item, body: options.body });
        if (item === 3) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "STORAGE_BUSY", message: "Kho bận." },
          };
        }
        return { response: { ok: true, status: 200 }, data: {} };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  let api = null;
  let changed = 0;
  function Probe() {
    api = usePdfFacts({
      session,
      target: { candidate_id: "cand-f", revision: 2 },
      documentId: "doc-f",
      onChanged: () => {
        changed += 1;
      },
    });
    return HarnessReact.createElement("div", null, api.message);
  }
  const view = mount(Probe, {});
  try {
    await view.waitFor(() => api?.list !== null);
    // Start editing item 2: confirmAll must skip item 2 and already-rejected item 4.
    api.startCorrection(api.list.facts[1]);
    await view.flush();
    assert.deepEqual(
      api.confirmable.map((f) => f.item),
      [1, 3],
    );
    await api.confirmAll();
    await view.flush();
    assert.deepEqual(posted, [
      {
        item: 1,
        body: {
          expected_revision: 0,
          decision: "confirmed",
          value: null,
          note: null,
        },
      },
      {
        item: 3,
        body: {
          expected_revision: 0,
          decision: "confirmed",
          value: null,
          note: null,
        },
      },
    ]);
    assert.equal(api.stoppedHalfway, true);
    assert.ok(api.message.includes("Đã xác nhận 1/2 mục rồi dừng lại."));
    assert.ok(api.message.includes("Kho bận."));
    assert.equal(changed, 1);
  } finally {
    view.unmount();
  }
});

test("PendingTable renders group header rows at text-sm", () => {
  const sampleGroups = pendingGroups(
    [SAMPLE_PENDING_FULL_ROW, SAMPLE_PENDING_PARTIAL_ROW],
    {
      canWrite: true,
      autoQueue: false,
      intakeActive: false,
      failures: new Map(),
    },
  );
  const html = render(
    h(PendingTable, {
      groups: sampleGroups,
      working: null,
      onRerun: noop,
      onRead: noop,
      changes: null,
      now: Date.parse("2026-12-10T08:05:00Z"),
      openGroups: openBands(new Map(), sampleGroups),
      onToggleGroup: noop,
      bandLimits: {},
      onMoreBand: noop,
    }),
  );

  const rowGroups = [
    ...html.matchAll(/<th\b([^>]*scope="rowgroup"[^>]*)>([\s\S]*?)<\/th>/gu),
  ];
  assert.ok(rowGroups.length > 0);
  for (const match of rowGroups) {
    const thCls = /\bclass="([^"]*)"/u.exec(match[1])?.[1] ?? "";
    const thClasses = thCls.split(/\s+/u);
    assert.ok(thClasses.includes("text-sm"));
    assert.ok(thClasses.includes("font-semibold"));
    assert.equal(thClasses.includes("text-xs"), false);

    const btnAttrs = /<button\b([^>]*)>/u.exec(match[2])?.[1] ?? "";
    const btnCls = /\bclass="([^"]*)"/u.exec(btnAttrs)?.[1] ?? "";
    const btnClasses = btnCls.split(/\s+/u);
    assert.ok(btnClasses.includes("text-sm"));
    assert.ok(btnClasses.includes("font-semibold"));
    assert.equal(btnClasses.includes("text-xs"), false);
  }
});
