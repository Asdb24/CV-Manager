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
  realm_key: "synthetic-people-screens",
  execution_mode: "standalone",
  api_origin: "http://127.0.0.1:1",
  request_timeout_ms: 1000,
  company_ui: { session_recheck_ms: 60_000 },
  document_upload: { progress_interval_ms: 1000 },
  batch_screening: { max_files: 20, progress_interval_ms: 1000 },
};

// Required by screening/entry.tsx when positions/workspace.tsx is imported.
globalThis.__CLIENT_CONFIGURATION__ = TEST_CONFIG;
// screening/store.ts registers its unload guard when it is imported.
globalThis.window ??= new EventTarget();

const { CandidateArea } =
  await import("../apps/desktop/src/candidates/index.tsx");
const { CandidateDetail, candidateInitials } =
  await import("../apps/desktop/src/candidates/detail.tsx");
const { CandidateListView } =
  await import("../apps/desktop/src/candidates/list-view.tsx");
const { CandidateWorkspaceBanners } =
  await import("../apps/desktop/src/candidates/status-banners.tsx");
const { CandidateForm, candidateDraft } =
  await import("../apps/desktop/src/candidates/form.tsx");
const { CandidateDuplicateReview } =
  await import("../apps/desktop/src/candidates/duplicate-review.tsx");
const { EraseCandidate, ErasureDueView } =
  await import("../apps/desktop/src/candidates/erasure.tsx");
const {
  DUE_INTRO,
  ERASE_CONFIRMATION,
  ERASE_WARNING,
  confirmationMatches,
  shortCandidateId,
} = await import("../apps/desktop/src/candidates/erasure-model.ts");
const { CompanyArea } = await import("../apps/desktop/src/companies/index.tsx");
const { CompanyWorkspace } =
  await import("../apps/desktop/src/companies/workspace.tsx");
const { CompanyDetailCard } =
  await import("../apps/desktop/src/companies/detail-card.tsx");
const { CompanyListView } =
  await import("../apps/desktop/src/companies/list-view.tsx");
const { CompanyForm, draftOf } =
  await import("../apps/desktop/src/companies/form.tsx");
const { CompanyBlockedNotice, CompanyLoadingNotice, CompanyWorkspaceBanners } =
  await import("../apps/desktop/src/companies/status-banners.tsx");
const { DefaultPoliciesPanel } =
  await import("../apps/desktop/src/companies/default-policies.tsx");
const { CandidatePdfs } =
  await import("../apps/desktop/src/documents/workspace.tsx");
const { PdfUploads } =
  await import("../apps/desktop/src/documents/uploads.tsx");
const { PdfPane } = await import("../apps/desktop/src/documents/viewer.tsx");
const { PdfFacts, PdfFactsView } =
  await import("../apps/desktop/src/documents/facts.tsx");
const { MemorySessionState } = await import("@cv/api-client/session");
const { UIProvider } = await import("@cv/ui");

const render = (element) =>
  renderToStaticMarkup(h(UIProvider, { persist: false }, element));

function makeSession(overrides = {}) {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "recruiter.anh",
    display_name: "Nguyễn Minh Anh",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
    ...overrides,
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: TEST_CONFIG.realm_key,
    mode: "standalone",
    origin: TEST_CONFIG.api_origin,
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), { token: "synthetic-token", identity });
  return { session, identity };
}

function makeAccess({
  identityOverrides = {},
  message = "",
  policiesPending = false,
} = {}) {
  const { session, identity } = makeSession(identityOverrides);
  const snapshot = Object.freeze({
    state: "active",
    message,
    pending: false,
    identity,
  });
  return {
    configuration: TEST_CONFIG,
    session,
    policiesPending,
    snapshot: () => snapshot,
    subscribe: () => noop,
    initialize: async () => {},
    logout: async () => {},
    recheck: async () => true,
    ensureDefaultPolicies: async () => true,
  };
}

const VIETNAMESE_FORBIDDEN_IN_MONO = [
  "Không hiển thị",
  "Chưa có",
  "Chưa xác định",
  "Chưa ghi nhận",
  "Hồ sơ",
  "Trang",
  "Thời điểm:",
  "Mã người ghi nhận:",
  "Thời điểm gốc:",
  "Mã ghi nhận gốc:",
];

function assertNoVietnameseInFontMono(html, label) {
  const re =
    /<([a-z0-9]+)\b[^>]*class="[^"]*\bfont-mono\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/gu;
  for (const match of html.matchAll(re)) {
    const innerText = match[2].replace(/<[^>]+>/gu, "");
    for (const phrase of VIETNAMESE_FORBIDDEN_IN_MONO) {
      assert.equal(
        innerText.includes(phrase),
        false,
        `${label}: "${phrase}" must not render inside font-mono (got "${innerText}")`,
      );
    }
  }
}

const sampleCandidate = (overrides = {}) => ({
  id: "cand-1",
  scope_id: "scope-1",
  privacy_epoch: "epoch-1",
  revision: 3,
  display_name: "Trần Quốc Bảo (giả định)",
  email: "bao@example.com",
  phone: "0901234567",
  source_kind: "candidate_provided",
  source_description: "Ứng viên gửi qua email tuyển dụng",
  consent_status: "active",
  consent_expires_at: "2026-12-28T09:00:00+07:00",
  archived_at: null,
  policy_pins: [
    {
      id: "pol-source",
      kind: "source",
      version: "v1",
      owner_role: "agency-admin",
      expires_at: "2027-06-01T00:00:00+07:00",
    },
  ],
  eligibility: {
    can_edit: true,
    can_archive: true,
    can_restore: false,
    can_withdraw: true,
    can_request_erasure: true,
  },
  ...overrides,
});

const POLICY_KINDS = ["source", "consent", "retention", "erasure", "resource"];

const sampleMetadata = () => ({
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
  policies: POLICY_KINDS.map((kind) => ({
    id: `pol-${kind}`,
    kind,
    version: "v1",
    description: `Chính sách ${kind}`,
    owner_role: "agency-admin",
    expires_at: "2027-12-31T00:00:00+07:00",
    source_kinds: ["staff_entry", "candidate_provided", "referral"],
  })),
});

const sampleCompany = (overrides = {}) => ({
  id: "comp-1",
  name: "Công ty Mẫu Phương Đông",
  office_location: "TP. Hồ Chí Minh",
  contact_email: "hr@phuongdong.example",
  contact_phone: "0281234567",
  recruiter_owner_id: "owner-1",
  revision: 2,
  archived_at: null,
  ...overrides,
});

const COMPANY_CONSTRAINTS = {
  name_characters: 200,
  location_characters: 200,
  email_characters: 160,
  phone_characters: 40,
  search_characters: 120,
  max_page_size: 50,
};
const OWNERS = [{ id: "owner-1", login_name: "recruiter.anh" }];

test("candidateInitials strips parenthetical notes and handles Vietnamese letters", () => {
  assert.equal(candidateInitials("Trần Quốc Bảo (giả định)"), "TB");
  assert.equal(candidateInitials("Nguyễn An"), "NA");
  assert.equal(candidateInitials("Đặng Minh Đức"), "ĐĐ");
  assert.equal(candidateInitials("Bảo"), "B");
  assert.equal(candidateInitials("(giả định)"), "?");
  assert.equal(candidateInitials(""), "?");
  assert.equal(candidateInitials(null), "?");
});

test("Candidate screens render data-cv-screen, staffLabel, focusable headings, and all states", () => {
  const access = makeAccess();
  const areaHtml = render(
    h(CandidateArea, { access, client: {}, selectedId: null, onSelect: noop }),
  );
  assert.ok(areaHtml.includes('data-cv-screen=""'));
  assert.ok(areaHtml.includes("Nguyễn Minh Anh"));
  assert.equal(areaHtml.includes("recruiter.anh"), false);
  assert.ok(areaHtml.includes('aria-label="Không gian ứng viên"'));
  assert.match(areaHtml, /<h1\b[^>]*tabindex="-1"/u);

  const bannersHtml = render(
    h(CandidateWorkspaceBanners, {
      selectedId: "cand-1",
      pending: false,
      command: { active: false },
      blocked: true,
      canWrite: true,
      canRead: false,
      hasMetadata: true,
      busy: true,
      accessLoading: false,
      failure: {
        code: "CANDIDATE_CONFIGURATION_INVALID",
        message: "Lỗi cấu hình",
        field: null,
        action: null,
      },
      success: "Đã tạo ứng viên.",
      stale: true,
      formFailure: {
        code: "CONFLICT",
        message: "Hồ sơ đã đổi",
        field: null,
        action: null,
      },
      hasEditor: false,
      conflict: true,
      onSelectList: noop,
      onCreate: noop,
      onReloadAll: noop,
      onResume: noop,
      onReloadAccess: noop,
    }),
  );
  assert.match(bannersHtml, /<h1\b[^>]*tabindex="-1"/u);
  assert.ok(bannersHtml.includes("Hồ sơ ứng viên"));
  assert.ok(bannersHtml.includes("Chưa xác nhận được quyền hiện tại"));
  assert.ok(bannersHtml.includes("Nhờ quản trị viên kiểm tra cấu hình"));
  assert.ok(bannersHtml.includes("Đã tạo ứng viên."));
  assert.ok(bannersHtml.includes("Còn thao tác chưa xác nhận kết quả"));
  assert.ok(bannersHtml.includes('role="alert"'));
  assert.ok(bannersHtml.includes('role="status"'));

  const metadata = sampleMetadata();
  const emptyListHtml = render(
    h(CandidateListView, {
      search: "",
      onSearchChange: noop,
      query: { text: "", archived: false, after: null },
      onQueryChange: noop,
      metadata,
      loading: true,
      page: { items: [], next_after: null },
      selectedId: null,
      syntheticAttestation: true,
      onSelect: noop,
    }),
  );
  assert.ok(emptyListHtml.includes('aria-label="Đang tải hồ sơ ứng viên"'));
  assert.ok(emptyListHtml.includes("Không có hồ sơ trong kết quả hiện tại"));

  const listHtml = render(
    h(CandidateListView, {
      search: "",
      onSearchChange: noop,
      query: { text: "", archived: false, after: null },
      onQueryChange: noop,
      metadata,
      loading: false,
      page: {
        items: [
          sampleCandidate(),
          sampleCandidate({
            id: "cand-2",
            display_name: null,
            email: null,
            phone: null,
            consent_status: "expired",
          }),
        ],
        next_after: null,
      },
      selectedId: "cand-1",
      syntheticAttestation: false,
      onSelect: noop,
    }),
  );
  assert.ok(listHtml.includes("Trần Quốc Bảo (giả định)"));
  assert.ok(listHtml.includes("Không hiển thị"));
  assertNoVietnameseInFontMono(listHtml, "CandidateListView");

  const detailHtml = render(
    h(CandidateDetail, {
      record: sampleCandidate(),
      history: {
        items: [
          {
            revision: 1,
            action: "create",
            reason: "staff_entry",
            actor_id: "user-01",
            observed_at: "2026-12-20T08:00:00+07:00",
            record: { source_description: "Hồ sơ đầu vào" },
          },
        ],
        next_after_revision: null,
      },
      duplicates: {
        items: [
          {
            id: "cand-dup",
            display_name: "Trần Quốc Bảo",
            matched_fields: ["email"],
          },
        ],
      },
      onEdit: noop,
      onAction: noop,
      onSelect: noop,
      onHistoryMore: noop,
      disabled: false,
      editLocked: true,
    }),
  );
  assert.match(detailHtml, /<h2\b[^>]*tabindex="-1"/u);
  assert.match(detailHtml, /<span\b[^>]*aria-hidden="true"[^>]*>TB<\/span>/u);
  assert.equal(detailHtml.includes("(Đ"), false);
  assert.ok(detailHtml.includes("Hồ sơ đã có CV nên không sửa được"));
  assert.ok(
    detailHtml.includes('aria-label="Xem hồ sơ để rà soát: Trần Quốc Bảo"'),
  );
  assertNoVietnameseInFontMono(detailHtml, "CandidateDetail active");

  const expiredDetailHtml = render(
    h(CandidateDetail, {
      record: sampleCandidate({
        display_name: null,
        email: null,
        phone: null,
        consent_status: "expired",
        consent_expires_at: "not-a-date",
      }),
      history: null,
      duplicates: null,
      onEdit: noop,
      onAction: noop,
      onSelect: noop,
      onHistoryMore: noop,
      disabled: false,
    }),
  );
  assert.ok(expiredDetailHtml.includes("Đồng ý đã hết hạn"));
  assert.ok(expiredDetailHtml.includes("Chưa xác định"));
  assertNoVietnameseInFontMono(expiredDetailHtml, "CandidateDetail expired");

  const dupEmptyHtml = render(
    h(CandidateDuplicateReview, { duplicates: { items: [] }, onSelect: noop }),
  );
  assert.ok(
    dupEmptyHtml.includes("Không có gợi ý trùng trong phạm vi được phép."),
  );

  const formHtml = render(
    h(CandidateForm, {
      draft: candidateDraft(sampleCandidate(), metadata),
      onChange: noop,
      metadata,
      editing: true,
      syntheticAttestation: true,
      busy: false,
      failure: {
        code: "INVALID",
        message: "Kiểm tra lại thông tin.",
        field: null,
        action: null,
        errors: [
          {
            field: "display_name",
            code: "REQUIRED",
            message: "Cần nhập họ và tên.",
          },
        ],
      },
      onSubmit: noop,
      onClose: noop,
      onPoliciesMore: noop,
      policiesPending: false,
    }),
  );
  assert.ok(formHtml.includes("Lưu hiệu chỉnh sẽ ẩn CV và hồ sơ ứng tuyển"));
  assert.ok(formHtml.includes("Cần nhập họ và tên."));
  assert.ok(formHtml.includes('aria-invalid="true"'));
  assert.ok(formHtml.includes('aria-required="true"'));
});

test("EraseCandidate and ErasureDueView preserve erasure wording, confirmation, and privacy", () => {
  assert.equal(ERASE_CONFIRMATION, "XÓA");
  assert.equal(confirmationMatches("XÓA"), true);
  assert.equal(confirmationMatches("xoa"), true);
  assert.equal(confirmationMatches("DELETE"), false);
  assert.match(ERASE_WARNING, /Không thể hoàn tác/u);
  assert.match(ERASE_WARNING, /CSV đã xuất/u);
  assert.match(DUE_INTRO, /không hiện tên/u);

  const { session } = makeSession({ role: "admin" });
  const dueId = "6214ce28-8aba-4813-86ba-5eb175340d48";
  const triggerHtml = render(
    h(EraseCandidate, {
      session,
      candidateId: dueId,
      disabled: false,
      onErased: noop,
    }),
  );
  assert.ok(triggerHtml.includes("Xóa vĩnh viễn dữ liệu"));

  const dueBase = {
    session,
    disabled: false,
    onRetry: noop,
    onOpen: noop,
    onErased: noop,
  };
  const loadingHtml = render(
    h(ErasureDueView, { ...dueBase, state: { kind: "loading" } }),
  );
  assert.ok(loadingHtml.includes("Đang tải danh sách…"));
  const failedHtml = render(
    h(ErasureDueView, {
      ...dueBase,
      state: { kind: "failed", message: "Mất kết nối." },
    }),
  );
  assert.ok(failedHtml.includes('role="alert"'));
  assert.ok(failedHtml.includes("Thử lại"));
  const emptyHtml = render(
    h(ErasureDueView, {
      ...dueBase,
      state: { kind: "ready", due: { files_pending: 0, items: [] } },
    }),
  );
  assert.ok(emptyHtml.includes("Không có hồ sơ nào hết hạn đồng ý."));

  const closedDueId = "7325df39-9bcb-4924-97cb-6fc286451e59";
  const readyHtml = render(
    h(ErasureDueView, {
      ...dueBase,
      state: {
        kind: "ready",
        due: {
          files_pending: 2,
          items: [
            {
              candidate_id: dueId,
              consent_status: "expired",
              consent_ended_at: "2026-12-01T00:00:00+07:00",
              applications: 1,
              positions: ["Kỹ sư Backend"],
              erasure_allowed: true,
              openable: true,
            },
            {
              candidate_id: closedDueId,
              consent_status: "expired",
              consent_ended_at: "2026-12-01T00:00:00+07:00",
              applications: 0,
              positions: [],
              erasure_allowed: true,
              openable: false,
            },
          ],
        },
      },
    }),
  );
  assert.ok(readyHtml.includes(shortCandidateId(dueId)));
  assert.ok(readyHtml.includes(shortCandidateId(closedDueId)));
  assert.ok(readyHtml.includes("Còn 2 lần xóa đang chờ xóa tệp CV"));
  assert.equal((readyHtml.match(/Mở hồ sơ/gu) ?? []).length, 1);
  assert.equal((readyHtml.match(/Xóa vĩnh viễn/gu) ?? []).length, 2);
  assertNoVietnameseInFontMono(readyHtml, "ErasureDueView");
});

test("Company screens render data-cv-screen, staffLabel, and all states", () => {
  const access = makeAccess({
    identityOverrides: {
      login_name: "admin.ha",
      display_name: "Lê Thu Hà",
      role: "admin",
    },
    policiesPending: true,
  });
  const areaHtml = render(
    h(CompanyArea, { access, selectedId: null, onSelect: noop }),
  );
  assert.ok(areaHtml.includes('data-cv-screen=""'));
  assert.ok(areaHtml.includes("Lê Thu Hà"));
  assert.equal(areaHtml.includes("admin.ha"), false);
  assert.match(areaHtml, /<h1\b[^>]*tabindex="-1"/u);

  const blockedHtml = render(
    h(CompanyWorkspace, {
      session: access.session,
      access,
      selectedId: null,
      onSelect: noop,
      blocked: true,
    }),
  );
  assert.ok(blockedHtml.includes('data-cv-screen=""'));
  assert.ok(blockedHtml.includes("Kết nối gián đoạn"));
  assert.ok(blockedHtml.includes('role="alert"'));
  const blockedNotice = render(h(CompanyBlockedNotice, { onRecheck: noop }));
  assert.ok(blockedNotice.includes('data-cv-screen=""'));
  assert.ok(render(h(CompanyLoadingNotice)).includes("Đang tải công ty…"));

  const posBannerHtml = render(
    h(CompanyWorkspaceBanners, {
      presentation: "positions",
      selectedId: null,
      company: null,
      headerRef: { current: null },
      canRead: true,
      canWrite: false,
      accessLoading: false,
      actionProps: () => ({ disabled: true, "aria-describedby": undefined }),
      onOpenCreate: noop,
      showPendingNotice: false,
      pendingNoticeId: "pending-id",
      resumeWaiting: false,
      onResumePending: noop,
      successMessage: "",
      stale: false,
      suggestions: [],
      failure: {
        code: "COMPANY_FAILED",
        message: "Chưa tải được công ty.",
        field: null,
        action: null,
      },
      onReloadAll: noop,
      onReloadAccess: noop,
    }),
  );
  assert.match(posBannerHtml, /<h2\b[^>]*tabindex="-1"/u);
  assert.ok(posBannerHtml.includes("Chỉ đọc"));
  assert.ok(posBannerHtml.includes("Chưa tải được công ty."));

  const listEmptyHtml = render(
    h(CompanyListView, {
      search: "Không thấy",
      onSearchChange: noop,
      query: { q: "Không thấy", archived: false, after: null, serial: 0 },
      onSearchSubmit: noop,
      onToggleArchived: noop,
      onPageChange: noop,
      page: { items: [], next_after: null, constraints: COMPANY_CONSTRAINTS },
      owners: OWNERS,
      canWrite: true,
      onSelect: noop,
    }),
  );
  assert.ok(listEmptyHtml.includes("Không tìm thấy công ty phù hợp"));

  const listDataHtml = render(
    h(CompanyListView, {
      search: "",
      onSearchChange: noop,
      query: { q: "", archived: false, after: null, serial: 0 },
      onSearchSubmit: noop,
      onToggleArchived: noop,
      onPageChange: noop,
      page: {
        items: [
          sampleCompany(),
          sampleCompany({
            id: "comp-2",
            name: "Công ty Chưa Có Liên Hệ",
            contact_email: null,
            contact_phone: null,
          }),
        ],
        next_after: null,
        constraints: COMPANY_CONSTRAINTS,
      },
      owners: OWNERS,
      canWrite: true,
      onSelect: noop,
    }),
  );
  assert.ok(listDataHtml.includes("Công ty Mẫu Phương Đông"));
  assert.ok(listDataHtml.includes("Chưa có email"));
  assert.ok(listDataHtml.includes("Chưa có điện thoại"));
  assertNoVietnameseInFontMono(listDataHtml, "CompanyListView");

  const btnProps = () => ({ disabled: false, "aria-describedby": undefined });
  const detailHtml = render(
    h(CompanyDetailCard, {
      company: sampleCompany({ contact_email: null, contact_phone: null }),
      owners: OWNERS,
      canWrite: true,
      actionProps: btnProps,
      onOpen: noop,
    }),
  );
  assert.ok(detailHtml.includes("Xem vị trí tuyển dụng"));
  assertNoVietnameseInFontMono(detailHtml, "CompanyDetailCard");

  const conflictFormHtml = render(
    h(CompanyForm, {
      draft: draftOf(sampleCompany()),
      setDraft: noop,
      constraints: COMPANY_CONSTRAINTS,
      owners: OWNERS,
      pending: false,
      uncertain: true,
      error: {
        code: "CONFLICT",
        message: "Công ty vừa thay đổi.",
        field: null,
        action: null,
      },
      conflict: sampleCompany({
        revision: 3,
        contact_email: null,
        contact_phone: null,
      }),
      editing: true,
      onSubmit: noop,
      onClose: noop,
      onReload: noop,
      onReapply: noop,
    }),
  );
  assert.ok(conflictFormHtml.includes("Có bản cập nhật mới"));
  assertNoVietnameseInFontMono(conflictFormHtml, "CompanyForm conflict");

  const policiesHtml = render(h(DefaultPoliciesPanel, { access }));
  assert.ok(policiesHtml.includes('data-cv-screen=""'));
  assert.ok(policiesHtml.includes("Chính sách riêng tư mặc định"));
  assert.ok(policiesHtml.includes("Chưa tạo được chính sách mặc định"));
});

test("Document screens preserve data-cv-screen, ARIA, and non-monospace Vietnamese copy", () => {
  const { session } = makeSession();
  const pdfsHtml = render(
    h(
      PdfUploads,
      { session, progressIntervalMs: 1000 },
      h(CandidatePdfs, {
        session,
        candidate: sampleCandidate(),
        canWrite: true,
      }),
    ),
  );
  assert.ok(pdfsHtml.includes('data-cv-screen=""'));
  assert.ok(pdfsHtml.includes("Tài liệu CV"));
  assert.ok(pdfsHtml.includes("Đang tải danh sách tài liệu…"));

  const hiddenPdfs = render(
    h(
      PdfUploads,
      { session, progressIntervalMs: 1000 },
      h(CandidatePdfs, {
        session,
        candidate: sampleCandidate({ consent_status: "expired" }),
        canWrite: true,
      }),
    ),
  );
  assert.equal(hiddenPdfs.includes("Tài liệu CV"), false);

  const paneHtml = render(
    h(PdfPane, {
      session,
      target: { candidate_id: "cand-1", revision: 3 },
      record: {
        id: "doc-1",
        revision: 1,
        version_number: 1,
        file_name: "cv-mau.pdf",
        page_count: 3,
        removed_at: null,
        invalidated_at: null,
        security_state: "not_required",
        integrity_verified_at: "2026-12-20T09:00:00+07:00",
      },
      page: 1,
      setPage: noop,
      onPreview: noop,
      quote: { text: "5 năm Python", seq: 1 },
      clearQuote: noop,
    }),
  );
  assert.ok(paneHtml.includes('data-cv-screen=""'));
  assert.ok(paneHtml.includes('aria-live="polite"'));
  assert.ok(paneHtml.includes("cv-selected-pill-25d"));
  assert.ok(paneHtml.includes("Trích dẫn · trang 1"));
  assertNoVietnameseInFontMono(paneHtml, "PdfPane");

  const initialFacts = render(
    h(PdfFacts, {
      session,
      target: { candidate_id: "cand-1", revision: 3 },
      documentId: "doc-1",
      canWrite: true,
      goTo: noop,
    }),
  );
  assert.ok(initialFacts.includes('data-cv-screen=""'));
  assert.ok(initialFacts.includes("Đang đọc dữ kiện…"));

  const baseState = {
    list: null,
    missing: false,
    message: "",
    busy: false,
    draft: null,
    value: "",
    setValue: noop,
    note: "",
    setNote: noop,
    extract: async () => {},
    submit: async () => {},
    confirmAll: async () => {},
    startCorrection: noop,
    cancel: noop,
  };
  const missingHtml = render(
    h(PdfFactsView, {
      state: { ...baseState, missing: true, message: "Chưa trích xuất được." },
      canWrite: true,
      goTo: noop,
    }),
  );
  assert.ok(missingHtml.includes("Trích xuất dữ kiện"));
  assert.ok(missingHtml.includes('role="alert"'));

  const factsHtml = render(
    h(PdfFactsView, {
      state: {
        ...baseState,
        list: {
          facts: [
            {
              item: 1,
              assertion: {
                kind: "skill",
                alias: "Python",
                quote: "5 năm Python",
                polarity: "asserted",
                locator: { page: 1 },
                quantity: null,
              },
              history: [
                {
                  revision: 1,
                  decision: "confirmed",
                  value: null,
                  note: null,
                  actor_login_name: "recruiter.anh",
                  created_at: "2026-12-20T09:00:00+07:00",
                },
              ],
            },
            {
              item: 2,
              assertion: {
                kind: "work_period",
                alias: null,
                quote: "Chưa có kinh nghiệm quản lý",
                polarity: "negated",
                locator: { page: 2 },
                quantity: null,
              },
              history: [],
            },
          ],
        },
      },
      canWrite: true,
      goTo: noop,
    }),
  );
  assert.ok(factsHtml.includes('data-cv-screen=""'));
  assert.match(
    factsHtml,
    /<p\b[^>]*tabindex="-1"[^>]*class="pdf-facts-progress/u,
  );
  assert.ok(factsHtml.includes("1/2"));
  assert.ok(factsHtml.includes("CV nói không có điều này."));
  const confirmedBtn =
    /<button\b[^>]*aria-label="Đã xác nhận: Kỹ năng Python"[^>]*>/u.exec(
      factsHtml,
    );
  assert.ok(confirmedBtn, "Reviewed button must keep factActionLabel");
  assert.ok(confirmedBtn[0].includes('aria-pressed="true"'));
  assert.ok(confirmedBtn[0].includes('aria-disabled="true"'));
  assert.equal(/\bdisabled(?:=""|\s|>)/u.test(confirmedBtn[0]), false);
  assert.ok(
    factsHtml.includes(
      'aria-label="Xác nhận: Thời gian làm việc Chưa có kinh nghiệm quản lý"',
    ),
  );
  assertNoVietnameseInFontMono(factsHtml, "PdfFactsView");
});

const UNTOUCHED_COMPANIES = new Set([
  "login.tsx",
  "setup.tsx",
  "first-run-models.tsx",
  "access.ts",
]);

function wave2Files() {
  const files = [];
  for (const dir of ["candidates", "companies", "documents"]) {
    const absDir = path.join(ROOT, "apps/desktop/src", dir);
    for (const entry of readdirSync(absDir)) {
      if (dir === "companies" && UNTOUCHED_COMPANIES.has(entry)) continue;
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

test("Wave 2 AST invariants: portals, legacy embeds, focus return, no legacy StateNotice/.cv-*/sketch, <= 700 lines", () => {
  const PORTALS = new Set([
    "DialogContent",
    "SelectContent",
    "PopoverContent",
    "TooltipContent",
  ]);
  const LEGACY_CLASSES = /\bcv-(?:dialog|dialog-actions|muted|field)\b/u;
  const dialogsChecked = new Set();

  for (const filePath of wave2Files()) {
    const rel = path.relative(ROOT, filePath).replaceAll("\\", "/");
    const source = readFileSync(filePath, "utf8");
    const lines = source.split("\n").length;
    assert.equal(
      source.includes("data-cv-legacy"),
      false,
      `${rel} embeds no unconverted screen`,
    );
    assert.ok(lines <= 700, `${rel} exceeds 700 lines (${String(lines)})`);
    assert.equal(/sketch/iu.test(source), false, `${rel} mentions "sketch"`);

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
        `${rel} must not use legacy design.css .cv-* classes`,
      );
    }

    const visit = (node, ancestors) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === "@cv/ui" &&
        node.importClause?.namedBindings &&
        ts.isNamedImports(node.importClause.namedBindings)
      ) {
        for (const spec of node.importClause.namedBindings.elements) {
          assert.notEqual(
            (spec.propertyName ?? spec.name).text,
            "StateNotice",
            `${rel} must import UiStateNotice, not legacy StateNotice`,
          );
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
      ts.forEachChild(node, (child) => visit(child, [...ancestors, node]));
    };
    visit(sf, []);
  }

  for (const dialogFile of [
    "apps/desktop/src/candidates/dialog.tsx",
    "apps/desktop/src/candidates/erasure.tsx",
    "apps/desktop/src/companies/dialog.tsx",
    "apps/desktop/src/documents/workspace.tsx",
    "apps/desktop/src/documents/viewer.tsx",
  ]) {
    assert.ok(dialogsChecked.has(dialogFile), `Missing check: ${dialogFile}`);
  }

  const companyCss = readFileSync(
    path.join(ROOT, "apps/desktop/src/companies/style.css"),
    "utf8",
  );
  for (const kept of [".first-run-models-footer"]) {
    assert.ok(companyCss.includes(kept), `companies/style.css missing ${kept}`);
  }
  for (const removed of [
    ".company-table",
    ".company-detail",
    ".company-dialog",
    ".company-login",
    ".company-login-form",
    ".session-limit",
    ".setup-attestation",
    ".setup-missing",
    ".models-list",
    ".models-actions",
    ".models-progress",
    ".models-found-path",
  ]) {
    assert.equal(companyCss.includes(removed), false);
  }
});

test("CandidateEditorDialog blocks Escape and disables Đóng while pending is true", async () => {
  const { CandidateEditorDialog: HarnessEditorDialog } = loadTsxModule(
    "apps/desktop/src/candidates/editor-dialog.tsx",
  );
  let closed = 0;
  const baseProps = {
    editor: {
      kind: "archive",
      base: {
        id: "cand-1",
        revision: 1,
        display_name: "Nguyễn Văn Mẫu",
      },
    },
    metadata: {
      constraints: {
        display_name_characters: 120,
        email_characters: 120,
        phone_characters: 32,
        source_description_characters: 200,
        reason_characters: 500,
      },
      policies: [],
    },
    blocked: false,
    stale: false,
    conflict: false,
    draft: {
      display_name: "Nguyễn Văn Mẫu",
      email: "",
      phone: "",
      source_kind: "direct_application",
      source_description: "",
      consent_expires_at: "",
      consent_confirmed: false,
      synthetic: false,
      policies: {},
    },
    onDraftChange: noop,
    reason: "Hết nhu cầu tuyển",
    onReasonChange: noop,
    syntheticAttestation: false,
    formBusy: true,
    pending: true,
    formFailure: null,
    policiesPending: false,
    onSubmit: noop,
    onPoliciesMore: noop,
    onReloadConflict: noop,
    onClose: () => {
      closed += 1;
    },
  };
  const pressEscape = () => {
    globalThis.window.dispatchEvent(
      Object.assign(new Event("keydown", { cancelable: true }), {
        key: "Escape",
      }),
    );
  };
  const view = mount(HarnessEditorDialog, baseProps);
  try {
    const closeBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    );
    assert.ok(closeBtn);
    assert.equal(closeBtn.props.disabled, true);

    pressEscape();
    await view.flush();
    assert.equal(closed, 0, "Escape must not close while pending is true");

    view.rerender({ ...baseProps, pending: false, formBusy: false });
    await view.flush();
    const unlockedCloseBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    );
    assert.equal(unlockedCloseBtn?.props.disabled, false);
    pressEscape();
    await view.flush();
    assert.equal(closed, 1, "Escape closes once pending is false");
  } finally {
    view.unmount();
  }
});
