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
  batch_screening: { progress_interval_ms: 1000 },
};

// Required by screening/entry.tsx when positions/workspace.tsx is imported.
globalThis.__CLIENT_CONFIGURATION__ = TEST_CONFIG;
// screening/store.ts registers its unload guard when it is imported.
globalThis.window ??= new EventTarget();

const { CandidateArea } =
  await import("../apps/desktop/src/candidates/index.tsx");
const { CandidateDetail, candidateInitials } =
  await import("../apps/desktop/src/candidates/detail.tsx");
const {
  consentLabels,
  contactText,
  latestConsentEnd,
  renewalEndProblem,
  suggestedRenewalEnd,
} = await import("../apps/desktop/src/candidates/consent.ts");
const { CandidateListView } =
  await import("../apps/desktop/src/candidates/list-view.tsx");
const { CandidateWorkspaceBanners } =
  await import("../apps/desktop/src/candidates/status-banners.tsx");
const { CandidateForm, candidateBody, candidateDraft } =
  await import("../apps/desktop/src/candidates/form.tsx");
const { batchCandidateConsent } =
  await import("../apps/desktop/src/candidates/draft.ts");
const { CandidateDialog } =
  await import("../apps/desktop/src/candidates/dialog.tsx");
const { buildCandidateCommand } =
  await import("../apps/desktop/src/candidates/command-helpers.ts");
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
const factsModule = await import("../apps/desktop/src/documents/facts.tsx");
const { PdfFacts } = factsModule;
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
  consent_max_seconds: 604800,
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
    can_renew: true,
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
    h(CandidateArea, {
      access,
      client: {},
      selectedId: null,
      onSelect: noop,
      onOpenPositions: noop,
    }),
  );
  assert.ok(areaHtml.includes('data-cv-screen=""'));
  assert.ok(areaHtml.includes("Nguyễn Minh Anh"));
  assert.equal(areaHtml.includes("recruiter.anh"), false);
  assert.ok(areaHtml.includes('aria-label="Không gian ứng viên"'));
  assert.match(areaHtml, /<h1\b[^>]*tabindex="-1"/u);

  const bannerBase = {
    pending: false,
    command: { active: false },
    blocked: true,
    canWrite: true,
    canRead: false,
    canIntake: true,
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
    intakeButtonRef: { current: null },
    onSelectList: noop,
    onIntake: noop,
    onCreate: noop,
    onReloadAll: noop,
    onResume: noop,
    onReloadAccess: noop,
  };
  const bannersHtml = render(
    h(CandidateWorkspaceBanners, { ...bannerBase, selectedId: "cand-1" }),
  );
  assert.match(bannersHtml, /<h1\b[^>]*tabindex="-1"/u);
  assert.ok(bannersHtml.includes("Hồ sơ ứng viên"));
  assert.ok(bannersHtml.includes("Danh sách ứng viên"));
  assert.equal(bannersHtml.includes("Nạp CV"), false);
  assert.equal(bannersHtml.includes("Thêm ứng viên không có CV"), false);
  assert.ok(bannersHtml.includes("Chưa xác nhận được quyền hiện tại"));
  assert.ok(bannersHtml.includes("Nhờ quản trị viên kiểm tra cấu hình"));
  assert.ok(bannersHtml.includes("Đã tạo ứng viên."));
  assert.ok(bannersHtml.includes("Chưa biết đã lưu được chưa"));
  assert.ok(bannersHtml.includes("Kiểm tra lại"));
  assert.ok(bannersHtml.includes('role="alert"'));
  assert.ok(bannersHtml.includes('role="status"'));

  const listBannersHtml = render(
    h(CandidateWorkspaceBanners, {
      ...bannerBase,
      selectedId: null,
      blocked: false,
      busy: false,
      command: null,
    }),
  );
  assert.ok(listBannersHtml.includes("Ứng viên"));
  assert.equal(listBannersHtml.includes("Danh sách ứng viên"), false);
  assert.match(
    listBannersHtml,
    /<button\b[^>]*data-variant="default"[^>]*>(?:(?!<\/button>)[\s\S])*Nạp CV<\/button>/u,
  );
  assert.match(
    listBannersHtml,
    /<button\b[^>]*data-variant="outline"[^>]*>(?:(?!<\/button>)[\s\S])*Thêm ứng viên không có CV<\/button>/u,
  );

  const noIntakeBannersHtml = render(
    h(CandidateWorkspaceBanners, {
      ...bannerBase,
      selectedId: null,
      blocked: false,
      busy: false,
      command: null,
      canWrite: true,
      canIntake: false,
    }),
  );
  const noIntakeBtn =
    /<button\b[^>]*>(?:(?!<\/button>)[\s\S])*Nạp CV<\/button>/u.exec(
      noIntakeBannersHtml,
    );
  assert.ok(noIntakeBtn);
  assert.match(noIntakeBtn[0], /\bdisabled(?:=""|\s|>)/u);

  const metadata = sampleMetadata();
  const emptyListHtml = render(
    h(CandidateListView, {
      search: "",
      onSearchChange: noop,
      query: { text: "", archived: false, after: null, before: [] },
      onQueryChange: noop,
      metadata,
      loading: true,
      page: { items: [], next_after: null },
      selectedId: null,
      onSelect: noop,
    }),
  );
  assert.ok(emptyListHtml.includes('aria-label="Đang tải hồ sơ ứng viên"'));
  assert.ok(emptyListHtml.includes("Chưa có ứng viên nào"));

  const listHtml = render(
    h(CandidateListView, {
      search: "",
      onSearchChange: noop,
      query: { text: "", archived: false, after: null, before: [] },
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
          sampleCandidate({
            id: "cand-3",
            display_name: "Lê Minh Đã Gỡ (giả định)",
            archived_at: "2026-12-21T08:00:00+07:00",
          }),
        ],
        next_after: null,
      },
      selectedId: "cand-1",
      onSelect: noop,
    }),
  );
  assert.ok(listHtml.includes("Trần Quốc Bảo (giả định)"));
  assert.ok(listHtml.includes(shortCandidateId("cand-2")));
  assert.ok(listHtml.includes("Không hiển thị"));
  assert.equal(listHtml.includes("Trong danh sách"), false);
  assert.equal((listHtml.match(/Đã gỡ khỏi danh sách/gu) ?? []).length, 1);
  assert.ok(
    listHtml.includes(
      "Nhập đúng toàn bộ email hoặc số điện thoại để tìm hồ sơ hết hạn đồng ý.",
    ),
  );
  assert.match(listHtml, /aria-describedby="[^"]*-search-hint"/u);
  assert.equal((listHtml.match(/role="checkbox"/gu) ?? []).length, 1);
  assert.equal(listHtml.includes('aria-label="Xóa '), false);
  assertNoVietnameseInFontMono(listHtml, "CandidateListView");

  const candDeleteHtml = render(
    h(CandidateListView, {
      search: "",
      onSearchChange: noop,
      query: { text: "", archived: false, after: null, before: [] },
      onQueryChange: noop,
      metadata,
      loading: false,
      page: {
        items: [
          sampleCandidate(),
          sampleCandidate({
            id: "6214ce28-8aba-4813-86ba-5eb175340d48",
            display_name: null,
            email: null,
            phone: null,
            consent_status: "expired",
            eligibility: {
              ...sampleCandidate().eligibility,
              can_request_erasure: false,
            },
          }),
        ],
        next_after: null,
      },
      selectedId: null,
      onSelect: noop,
      onDelete: noop,
      selecting: {
        list: {
          selection: new Map(),
          toggle: noop,
          clear: noop,
          remove: noop,
          targets: () => [],
          all: { kind: "idle" },
          countAll: noop,
          selectAll: noop,
        },
        disabled: false,
        onDelete: noop,
      },
    }),
  );
  assert.ok(
    candDeleteHtml.includes('aria-label="Xóa Trần Quốc Bảo (giả định)"'),
  );
  assert.equal((candDeleteHtml.match(/aria-label="Xóa /gu) ?? []).length, 1);
  // 1 filter checkbox + 1 header checkbox + 2 row checkboxes.
  assert.equal((candDeleteHtml.match(/role="checkbox"/gu) ?? []).length, 4);
  assert.ok(candDeleteHtml.includes('aria-label="Chọn cả trang"'));
  assert.ok(
    candDeleteHtml.includes('aria-label="Chọn Trần Quốc Bảo (giả định)"'),
  );
  assert.ok(candDeleteHtml.includes('aria-label="Chọn Hồ sơ #6214CE28"'));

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
      pdfPresence: "present",
      documents: h(
        "section",
        { "aria-label": "Slot tài liệu" },
        "Tài liệu mẫu",
      ),
      applications: h(
        "section",
        { "aria-label": "Slot ứng tuyển" },
        "Ứng tuyển mẫu",
      ),
      erasure: h("section", { "aria-label": "Slot xóa" }, "Xóa mẫu"),
    }),
  );
  assert.match(detailHtml, /<h2\b[^>]*tabindex="-1"/u);
  assert.match(detailHtml, /<span\b[^>]*aria-hidden="true"[^>]*>TB<\/span>/u);
  assert.equal(detailHtml.includes("(Đ"), false);
  assert.equal(detailHtml.includes("Sửa hồ sơ"), false);
  assert.equal(detailHtml.includes("Trong danh sách"), false);
  assert.ok(detailHtml.includes("Thông tin phiên bản"));
  assert.equal(detailHtml.includes("Phiên bản hồ sơ 3"), false);
  assert.ok(
    detailHtml.includes(
      "Hồ sơ đã có CV nên không sửa được. Nếu sai, gỡ khỏi danh sách rồi nạp lại CV; điểm đã chấm không chuyển theo.",
    ),
  );
  assert.ok(detailHtml.includes("CV này từ đâu có?"));
  assert.ok(detailHtml.includes("Ghi rõ thêm về nguồn"));
  assert.equal(detailHtml.includes("Theo dõi xử lý"), false);
  assert.ok(detailHtml.includes("Tài liệu mẫu"));
  assert.ok(detailHtml.includes("Ứng tuyển mẫu"));
  assert.ok(detailHtml.includes("Xóa mẫu"));
  assert.ok(
    detailHtml.indexOf("Ứng tuyển mẫu") <
      detailHtml.indexOf("Nguồn và chính sách đã ghi nhận"),
  );
  assert.ok(detailHtml.includes("Nguồn và chính sách đã ghi nhận"));
  assert.ok(detailHtml.includes("Lịch sử nguồn và hiệu chỉnh"));
  assert.equal(/<details\b[^>]*\bopen(?:\s|=|>)/u.test(detailHtml), false);
  assert.ok(
    detailHtml.includes('aria-label="Xem hồ sơ để rà soát: Trần Quốc Bảo"'),
  );
  assert.equal(detailHtml.includes("Người phụ trách tuyển dụng"), false);
  assert.equal(detailHtml.includes("Chưa có dữ liệu phân công"), false);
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

  const dupEmptyHtml = renderToStaticMarkup(
    h(CandidateDuplicateReview, { duplicates: { items: [] }, onSelect: noop }),
  );
  assert.equal(dupEmptyHtml, "");

  const dupPendingHtml = render(
    h(CandidateDuplicateReview, { duplicates: null, onSelect: noop }),
  );
  assert.ok(
    dupPendingHtml.includes(
      "Gợi ý đang chờ xác nhận quyền và dữ liệu hiện tại.",
    ),
  );

  const dupFoundHtml = render(
    h(CandidateDuplicateReview, {
      duplicates: {
        items: [
          {
            id: "cand-dup",
            display_name: "Trần Quốc Bảo",
            matched_fields: ["email"],
          },
        ],
      },
      onSelect: noop,
    }),
  );
  assert.ok(dupFoundHtml.includes("Liên hệ có thể trùng"));
  assert.ok(dupFoundHtml.includes("1 hồ sơ cần rà soát"));
  assert.ok(
    dupFoundHtml.includes('aria-label="Xem hồ sơ để rà soát: Trần Quốc Bảo"'),
  );

  const formHtml = render(
    h(CandidateForm, {
      draft: candidateDraft(sampleCandidate(), metadata),
      onChange: noop,
      metadata,
      editing: true,
      syntheticAttestation: true,
      busy: false,
      pending: false,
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

test("EraseCandidate and ErasureDueView preserve erasure wording, confirmation, and privacy", async () => {
  assert.equal(ERASE_CONFIRMATION, "XÓA");
  assert.equal(confirmationMatches("XÓA"), true);
  assert.equal(confirmationMatches("xoa"), true);
  assert.equal(confirmationMatches("DELETE"), false);
  assert.match(ERASE_WARNING, /Không thể hoàn tác/u);
  assert.match(ERASE_WARNING, /CSV đã xuất/u);
  assert.equal(
    DUE_INTRO,
    "Nội dung các hồ sơ này đang bị khóa. Hồ sơ chỉ hết hạn đồng ý vẫn gia hạn được.",
  );

  const dueId = "6214ce28-8aba-4813-86ba-5eb175340d48";
  const triggerHtml = render(
    h(EraseCandidate, {
      candidateId: dueId,
      expectedRevision: 3,
      disabled: false,
      onDelete: noop,
    }),
  );
  assert.ok(triggerHtml.includes("Xóa vĩnh viễn dữ liệu"));

  const dueBase = {
    disabled: false,
    onRetry: noop,
    onOpen: noop,
    onDelete: noop,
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
  const emptyHtml = renderToStaticMarkup(
    h(ErasureDueView, {
      ...dueBase,
      state: { kind: "ready", due: { files_pending: 0, total: 0, items: [] } },
    }),
  );
  assert.equal(emptyHtml, "");

  const closedDueId = "7325df39-9bcb-4924-97cb-6fc286451e59";
  const readyState = {
    kind: "ready",
    due: {
      files_pending: 2,
      total: 2,
      items: [
        {
          candidate_id: dueId,
          revision: 2,
          consent_status: "expired",
          consent_ended_at: "2026-12-01T00:00:00+07:00",
          applications: 1,
          positions: ["Kỹ sư Backend"],
          erasure_allowed: true,
          openable: true,
        },
        {
          candidate_id: closedDueId,
          revision: 1,
          consent_status: "expired",
          consent_ended_at: "2026-12-01T00:00:00+07:00",
          applications: 0,
          positions: [],
          erasure_allowed: true,
          openable: false,
        },
      ],
    },
  };
  const readyHtml = render(
    h(ErasureDueView, {
      ...dueBase,
      state: readyState,
    }),
  );
  assert.ok(readyHtml.includes("Hồ sơ hết hạn đồng ý (2)"));
  assert.ok(
    readyHtml.includes(
      "Còn 2 lần xóa chưa xóa xong tệp CV; ứng dụng sẽ tự xóa tiếp.",
    ),
  );
  assert.equal(readyHtml.includes(shortCandidateId(dueId)), false);
  assert.equal(readyHtml.includes("Mở hồ sơ"), false);
  assertNoVietnameseInFontMono(readyHtml, "ErasureDueView");

  const { ErasureDueView: HarnessErasureDueView } = loadTsxModule(
    "apps/desktop/src/candidates/erasure.tsx",
  );
  const dueView = mount(HarnessErasureDueView, {
    ...dueBase,
    state: readyState,
  });
  try {
    const foldBtn = dueView.find(
      (n) =>
        n.type === "button" && n.text().trim() === "Hồ sơ hết hạn đồng ý (2)",
    );
    assert.ok(foldBtn);
    assert.equal(foldBtn.props["aria-expanded"], false);
    foldBtn.props.onClick();
    await dueView.flush();

    const expandedText = dueView.text();
    assert.ok(expandedText.includes(shortCandidateId(dueId)));
    assert.ok(expandedText.includes(shortCandidateId(closedDueId)));
    assert.ok(
      expandedText.includes(
        "Còn 2 lần xóa chưa xóa xong tệp CV; ứng dụng sẽ tự xóa tiếp.",
      ),
    );
    assert.equal(
      dueView.findAll(
        (n) => n.type === "button" && n.text().trim() === "Mở hồ sơ",
      ).length,
      1,
    );
    assert.equal(
      dueView.findAll(
        (n) => n.type === "button" && n.text().trim() === "Xóa vĩnh viễn…",
      ).length,
      2,
    );
  } finally {
    dueView.unmount();
  }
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
      selectedId: "comp-1",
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
      query: {
        q: "Không thấy",
        archived: false,
        after: null,
        before: [],
        serial: 0,
      },
      onSearchSubmit: noop,
      onToggleArchived: noop,
      onQueryChange: noop,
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
      query: { q: "", archived: false, after: null, before: [], serial: 0 },
      onSearchSubmit: noop,
      onToggleArchived: noop,
      onQueryChange: noop,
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
  assert.equal((listDataHtml.match(/role="checkbox"/gu) ?? []).length, 1);
  assertNoVietnameseInFontMono(listDataHtml, "CompanyListView");

  const listSelectingHtml = render(
    h(CompanyListView, {
      search: "",
      onSearchChange: noop,
      query: { q: "", archived: false, after: null, before: [], serial: 0 },
      onSearchSubmit: noop,
      onToggleArchived: noop,
      onQueryChange: noop,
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
      selecting: {
        list: {
          selection: new Map(),
          toggle: noop,
          clear: noop,
          remove: noop,
          targets: () => [],
          all: { kind: "idle" },
          countAll: noop,
          selectAll: noop,
        },
        disabled: false,
        onDelete: noop,
      },
    }),
  );
  assert.equal((listSelectingHtml.match(/role="checkbox"/gu) ?? []).length, 4);
  assert.ok(listSelectingHtml.includes('aria-label="Chọn cả trang"'));
  assert.ok(
    listSelectingHtml.includes('aria-label="Chọn Công ty Mẫu Phương Đông"'),
  );
  assert.ok(
    listSelectingHtml.includes('aria-label="Chọn Công ty Chưa Có Liên Hệ"'),
  );

  const btnProps = () => ({ disabled: false, "aria-describedby": undefined });
  const detailHtml = render(
    h(CompanyDetailCard, {
      company: sampleCompany({ contact_email: null, contact_phone: null }),
      owners: OWNERS,
      canWrite: false,
      actionProps: btnProps,
      onOpen: noop,
    }),
  );
  assert.ok(detailHtml.includes("Xem vị trí tuyển dụng"));
  assert.equal(detailHtml.includes("Sửa công ty"), false);
  assert.equal(detailHtml.includes("Xóa vĩnh viễn công ty"), false);
  assertNoVietnameseInFontMono(detailHtml, "CompanyDetailCard");

  const adminActiveDetailHtml = render(
    h(CompanyDetailCard, {
      company: sampleCompany(),
      owners: OWNERS,
      canWrite: true,
      actionProps: btnProps,
      onOpen: noop,
      onDelete: noop,
    }),
  );
  assert.match(
    adminActiveDetailHtml,
    /<button\b[^>]*data-variant="outline"[^>]*>Sửa công ty<\/button>/u,
  );
  assert.ok(adminActiveDetailHtml.includes("Xóa vĩnh viễn công ty"));
  assertNoVietnameseInFontMono(
    adminActiveDetailHtml,
    "CompanyDetailCard admin active",
  );

  const adminArchivedDetailHtml = render(
    h(CompanyDetailCard, {
      company: sampleCompany({ archived_at: "2026-12-20T09:00:00Z" }),
      owners: OWNERS,
      canWrite: true,
      actionProps: btnProps,
      onOpen: noop,
      onDelete: noop,
    }),
  );
  assert.ok(adminArchivedDetailHtml.includes("Khôi phục công ty"));
  assert.ok(adminArchivedDetailHtml.includes("Xóa vĩnh viễn công ty"));
  assertNoVietnameseInFontMono(
    adminArchivedDetailHtml,
    "CompanyDetailCard admin archived",
  );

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

test("Document screens preserve data-cv-screen, ARIA, and non-monospace Vietnamese copy", async () => {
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
  assert.ok(initialFacts.includes("Đang đọc thông tin trong CV…"));

  assert.equal(
    "PdfFactsView" in factsModule,
    false,
    "PdfFactsView must stay module-private",
  );
  const { PdfFacts: HarnessPdfFacts } = loadTsxModule(
    "apps/desktop/src/documents/facts.tsx",
  );

  // Missing extraction state tested through PdfFacts.
  const missingSession = makeSession().session;
  missingSession.client = () => ({
    GET: async () => ({
      response: { ok: false, status: 409 },
      error: {
        code: "FACT_EXTRACTION_REQUIRED",
        message: "Chưa đọc CV.",
      },
    }),
    POST: async () => ({
      response: { ok: false, status: 500 },
      error: {
        code: "PDF_EXTRACTION_FAILED",
        message: "Chưa trích xuất được.",
      },
    }),
  });
  const missingView = mount(HarnessPdfFacts, {
    session: missingSession,
    target: { candidate_id: "cand-1", revision: 3 },
    documentId: "doc-missing",
    canWrite: true,
    goTo: noop,
  });
  try {
    await missingView.waitFor(() =>
      missingView.text().includes("CV này chưa được đọc."),
    );
    const readBtn = missingView.find(
      (n) => n.type === "button" && n.text().trim() === "Đọc CV",
    );
    assert.ok(readBtn);
    readBtn.props.onClick();
    await missingView.waitFor(
      () =>
        missingView.find((n) => n.props.role === "alert") !== null &&
        missingView.text().includes("Chưa trích xuất được."),
    );
  } finally {
    missingView.unmount();
  }

  // Loaded facts state tested through PdfFacts.
  const loadedSession = makeSession().session;
  loadedSession.client = () => ({
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: {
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
    }),
    POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
  });
  const factsView = mount(HarnessPdfFacts, {
    session: loadedSession,
    target: { candidate_id: "cand-1", revision: 3 },
    documentId: "doc-loaded",
    canWrite: true,
    goTo: noop,
  });
  try {
    await factsView.waitFor(() => factsView.text().includes("Đã xem 1/2"));
    const aside = factsView.find((n) => n.type === "aside");
    assert.ok(aside);
    assert.equal(aside.props["data-cv-screen"], "");
    assert.equal(aside.props["aria-label"], "Thông tin trong CV");
    const progressLine = factsView.find(
      (n) =>
        n.type === "p" &&
        String(n.props.className ?? "").includes("pdf-facts-progress"),
    );
    assert.ok(progressLine);
    assert.equal(progressLine.props.tabIndex, -1);
    assert.ok(factsView.text().includes("Thông tin trong CV"));
    assert.ok(factsView.text().includes("Chưa xem"));
    assert.ok(factsView.text().includes("Xác nhận máy đọc đúng 1 mục"));
    assert.ok(factsView.text().includes("CV nói không có điều này."));
    const confirmedBtn = factsView.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Đã xác nhận: Kỹ năng Python",
    );
    assert.ok(confirmedBtn, "Reviewed button must keep factActionLabel");
    assert.equal(confirmedBtn.props["aria-pressed"], true);
    assert.equal(confirmedBtn.props["aria-disabled"], true);
    assert.equal(Boolean(confirmedBtn.props.disabled), false);
    assert.ok(
      factsView.find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] ===
            "Đúng: Thời gian làm việc Chưa có kinh nghiệm quản lý",
      ),
    );
    for (const mono of factsView.findAll((n) =>
      String(n.props.className ?? "").includes("font-mono"),
    )) {
      for (const word of VIETNAMESE_FORBIDDEN_IN_MONO) {
        assert.equal(
          mono.text().includes(word),
          false,
          `PdfFacts must not render "${word}" in font-mono`,
        );
      }
    }
  } finally {
    factsView.unmount();
  }

  // Empty facts list shows FACTS_EMPTY_MESSAGE without a meaningless 0/0 progress line or badge.
  const emptyFactsSession = makeSession().session;
  emptyFactsSession.client = () => ({
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: { facts: [] },
    }),
    POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
  });
  const emptyFactsView = mount(HarnessPdfFacts, {
    session: emptyFactsSession,
    target: { candidate_id: "cand-1", revision: 3 },
    documentId: "doc-empty",
    canWrite: true,
    goTo: noop,
  });
  try {
    await emptyFactsView.waitFor(() =>
      emptyFactsView.text().includes(factsModule.FACTS_EMPTY_MESSAGE),
    );
    assert.equal(emptyFactsView.text().includes("0/0"), false);
  } finally {
    emptyFactsView.unmount();
  }
});

test("PdfFacts confirmAll skips the item currently being corrected and keeps the typed correction", async () => {
  const { PdfFacts: HarnessPdfFacts } = loadTsxModule(
    "apps/desktop/src/documents/facts.tsx",
  );
  const postedItems = [];
  const confirmed = new Set();
  const { session } = makeSession();
  session.client = () => ({
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: {
        facts: [1, 2].map((item) => ({
          item,
          assertion: {
            kind: "skill",
            alias: item === 1 ? "Python" : "SQL",
            quote: item === 1 ? "Python 3 năm" : "SQL 4 năm",
            polarity: "asserted",
            locator: { page: 1 },
            quantity: null,
          },
          history: confirmed.has(item)
            ? [
                {
                  revision: 1,
                  decision: "confirmed",
                  value: null,
                  note: null,
                  actor_login_name: "recruiter.anh",
                  created_at: "2026-12-20T09:00:00+07:00",
                },
              ]
            : [],
        })),
      },
    }),
    POST: async (_apiPath, options) => {
      const item = options?.params?.path?.item;
      postedItems.push(item);
      confirmed.add(item);
      return { response: { ok: true, status: 200 }, data: {} };
    },
  });

  const view = mount(HarnessPdfFacts, {
    session,
    target: { candidate_id: "cand-1", revision: 3 },
    documentId: "doc-edit-skip",
    canWrite: true,
    goTo: noop,
  });
  try {
    await view.waitFor(() =>
      view.text().includes("Xác nhận máy đọc đúng 2 mục"),
    );

    // Start correcting item 1 and type a new value without saving.
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Sửa: Kỹ năng Python",
      )
      .props.onClick();
    await view.flush();
    const input = view.find((n) => n.type === "input");
    assert.ok(input);
    input.props.onChange({ target: { value: "Python 6 năm" } });
    await view.flush();

    // Bulk confirm now counts only item 2 and skips item 1 while keeping the typed value.
    const bulkBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.text().trim() === "Xác nhận máy đọc đúng 1 mục",
    );
    assert.ok(bulkBtn);
    bulkBtn.props.onClick();
    await view.waitFor(() => view.text().includes("Đã xem 1/2"));
    assert.deepEqual(postedItems, [2]);
    assert.equal(
      view.find((n) => n.type === "input")?.props.value,
      "Python 6 năm",
    );
    assert.equal(
      view.find(
        (n) =>
          n.type === "button" && n.text().includes("Xác nhận máy đọc đúng"),
      ),
      null,
    );
  } finally {
    view.unmount();
  }
});

const UNTOUCHED_COMPANIES = new Set([
  "login.tsx",
  "setup.tsx",
  "first-run-models.tsx",
  "access.ts",
]);

function wave2Files() {
  const files = [];
  for (const dir of ["candidates", "companies", "deletion", "documents"]) {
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
    "apps/desktop/src/companies/dialog.tsx",
    "apps/desktop/src/deletion/dialog-parts.tsx",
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

function withInteractiveSelect(fn) {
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
      {
        type: "button",
        role: "combobox",
        disabled: ctx.disabled,
        ...rest,
      },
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
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      selectMod.Select = origSelect;
      selectMod.SelectTrigger = origSelectTrigger;
      selectMod.SelectItem = origSelectItem;
    });
}

function makeWorkspaceFixture({
  records,
  permissions = ["candidate.read", "candidate.write"],
  accessStatus = 200,
  onCreate = null,
  onWithdraw = null,
  onRenew = null,
  onGet = null,
  onList = null,
  onDue = null,
  pdfs = null,
  applications = null,
  assessmentContexts = null,
  duplicatesByCandidate = null,
  onErase = null,
}) {
  const access = makeAccess();
  const session = access.session;
  const identity = access.snapshot().identity;
  const metadata = {
    ...sampleMetadata(),
    policies: sampleMetadata().policies.map((item) => ({
      ...item,
      expires_at: "2099-01-01T00:00:00+07:00",
    })),
  };
  let currentPermissions = permissions;
  let currentAccessStatus = accessStatus;

  session.client = () => ({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        if (currentAccessStatus !== 200) {
          return {
            response: { ok: false, status: currentAccessStatus },
            error: {},
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            identity,
            permissions: currentPermissions,
            staff_access_version: 1,
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10_000_000, queue_size: 10 },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        const candidateId = options?.params?.path?.candidate_id;
        const items =
          typeof pdfs === "function"
            ? pdfs(candidateId)
            : Array.isArray(pdfs)
              ? pdfs
              : [];
        return {
          response: { ok: true, status: 200 },
          data: { items, next_after: null },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { state: "complete" },
        };
      }
      if (apiPath === "/staff/v1/applications") {
        const candidateId = options?.params?.query?.candidate_id;
        const items = applications
          ? applications.filter((item) => item.candidate_id === candidateId)
          : [];
        return {
          response: { ok: true, status: 200 },
          data: {
            items,
            next_after: null,
            limit: 25,
            constraints: {
              max_page_size: 100,
              page_size: 25,
              reason_characters: 500,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        const appId = options?.params?.path?.application_id;
        const found = applications?.find((item) => item.id === appId);
        if (found) return { response: { ok: true, status: 200 }, data: found };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/history") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_revision: null },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options?.params?.path?.application_id;
        const context = assessmentContexts?.get(appId);
        if (context)
          return { response: { ok: true, status: 200 }, data: context };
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
      if (apiPath === "/staff/v1/erasure/due") {
        if (onDue) return onDue();
        return {
          response: { ok: true, status: 200 },
          data: { files_pending: 0, total: 0, items: [] },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
        const candidateId = options?.params?.path?.candidate_id;
        if (onErase) return onErase(candidateId, options?.body);
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const client = {
    metadata: async () => metadata,
    list: async () => {
      onList?.();
      return {
        items: [...records.values()],
        next_after: null,
        limit: 25,
        constraints: metadata.constraints,
      };
    },
    get: async (id) => {
      onGet?.(id);
      const found = records.get(id);
      if (!found) throw new Error(`Missing test candidate ${id}`);
      return found;
    },
    history: async () => ({ items: [], next_after_revision: null, limit: 25 }),
    duplicates: async (id) => ({
      automatic_merge: false,
      items: duplicatesByCandidate?.get(id) ?? [],
      limit: 10,
    }),
    create: async (body, key, signal) => {
      if (!onCreate) throw new Error("Unexpected create");
      return onCreate(body, key, signal);
    },
    edit: async () => {
      throw new Error("Unexpected edit");
    },
    archive: async () => {
      throw new Error("Unexpected archive");
    },
    restore: async () => {
      throw new Error("Unexpected restore");
    },
    withdraw: async (id, body, key, signal) => {
      if (!onWithdraw) throw new Error("Unexpected withdraw");
      return onWithdraw(id, body, key, signal);
    },
    renew: async (id, body, key, signal) => {
      if (!onRenew) throw new Error("Unexpected renew");
      return onRenew(id, body, key, signal);
    },
  };

  return {
    access,
    session,
    client,
    metadata,
    setPermissions: (next) => {
      currentPermissions = next;
    },
    setAccessStatus: (status) => {
      currentAccessStatus = status;
    },
  };
}

test("CandidateWorkspace keeps create dialog open on inactive consent refresh but closes edit dialog and closes create on permission or session loss", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  // 1. Create dialog stays open and preserves draft when selected candidate A has inactive consent on refresh;
  //    then closes when candidate.write is revoked on refresh.
  {
    const records = new Map([
      [
        "cand-A",
        sampleCandidate({
          id: "cand-A",
          display_name: null,
          email: null,
          phone: null,
          source_description: null,
          consent_status: "expired",
        }),
      ],
    ]);
    const fixture = makeWorkspaceFixture({ records });
    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: null,
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }
    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.text().includes("Đã hết hạn") &&
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Thêm ứng viên") &&
              !n.props.disabled,
          ) !== null,
      );
      const createBtn = view.find(
        (n) => n.type === "button" && n.text().includes("Thêm ứng viên"),
      );
      createBtn.props.onClick();
      await view.flush();

      const nameInput = view.find(
        (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
      );
      assert.ok(nameInput);
      nameInput.props.onChange({ target: { value: "Nguyễn Tân (giả định)" } });
      await view.flush();

      const sourceInput = view.find(
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ghi rõ thêm về nguồn",
      );
      assert.ok(sourceInput);
      sourceInput.props.onChange({ target: { value: "Ghi nhận thử nghiệm" } });
      await view.flush();

      // Refresh observes inactive consent ("withdrawn") on candidate A in the list.
      records.set(
        "cand-A",
        sampleCandidate({
          id: "cand-A",
          display_name: null,
          email: null,
          phone: null,
          source_description: null,
          consent_status: "withdrawn",
        }),
      );
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(() => view.text().includes("Đã rút lại"));
      assert.ok(
        view.find((n) => n.props.role === "dialog"),
        "Create dialog must stay open when candidate consent in list is inactive",
      );
      assert.equal(
        view.find(
          (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
        )?.props.value,
        "Nguyễn Tân (giả định)",
      );
      assert.equal(
        view.find(
          (n) =>
            n.type === "textarea" &&
            n.props["aria-label"] === "Ghi rõ thêm về nguồn",
        )?.props.value,
        "Ghi nhận thử nghiệm",
      );

      // Revoking candidate.write MUST still close the create dialog.
      fixture.setPermissions(["candidate.read"]);
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(
        () => view.find((n) => n.props.role === "dialog") === null,
      );
    } finally {
      view.unmount();
    }
  }

  // 2. Edit dialog on candidate A DOES close when candidate A's consent flips to inactive on refresh.
  {
    const records = new Map([
      ["cand-A", sampleCandidate({ id: "cand-A", consent_status: "active" })],
    ]);
    const fixture = makeWorkspaceFixture({ records });
    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: "cand-A",
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }
    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Sửa hồ sơ") &&
              !n.props.disabled,
          ) !== null,
      );
      const editBtn = view.find(
        (n) => n.type === "button" && n.text().includes("Sửa hồ sơ"),
      );
      editBtn.props.onClick();
      await view.flush();
      assert.ok(view.find((n) => n.props.role === "dialog"));

      records.set(
        "cand-A",
        sampleCandidate({
          id: "cand-A",
          display_name: null,
          email: null,
          phone: null,
          source_description: null,
          consent_status: "withdrawn",
        }),
      );
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(
        () =>
          view.text().includes("Đồng ý đã được rút lại") &&
          view.find((n) => n.props.role === "dialog") === null,
      );
    } finally {
      view.unmount();
    }
  }

  // 3. Session loss (401) on refresh DOES close the create dialog.
  {
    const records = new Map([
      [
        "cand-A",
        sampleCandidate({
          id: "cand-A",
          display_name: null,
          email: null,
          phone: null,
          source_description: null,
          consent_status: "expired",
        }),
      ],
    ]);
    const fixture = makeWorkspaceFixture({ records });
    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: null,
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }
    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Thêm ứng viên") &&
              !n.props.disabled,
          ) !== null,
      );
      const createBtn = view.find(
        (n) => n.type === "button" && n.text().includes("Thêm ứng viên"),
      );
      createBtn.props.onClick();
      await view.flush();
      assert.ok(view.find((n) => n.props.role === "dialog"));

      fixture.setAccessStatus(401);
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(
        () => view.find((n) => n.props.role === "dialog") === null,
      );
    } finally {
      view.unmount();
    }
  }
});

test("CandidateWorkspace selects newly created candidate B and shows success banner when created while viewing candidate A", async () => {
  await withInteractiveSelect(async () => {
    const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
      "apps/desktop/src/candidates/workspace.tsx",
    );
    const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
      "apps/desktop/src/documents/uploads.tsx",
    );

    const candA = sampleCandidate({
      id: "cand-A",
      display_name: "Ứng viên A (giả định)",
    });
    const candB = sampleCandidate({
      id: "cand-B",
      display_name: "Ứng viên B (giả định)",
      email: "b@example.com",
      source_description: "Ứng viên gửi qua cổng tuyển dụng",
    });
    const records = new Map([["cand-A", candA]]);
    let createdBody = null;
    const selectedHistory = [];
    const fixture = makeWorkspaceFixture({
      records,
      onCreate: async (body) => {
        createdBody = body;
        records.set("cand-B", candB);
        return { candidate: candB, replayed: false };
      },
    });

    function Wrapper() {
      const [selectedId, setSelectedId] = HarnessReact.useState(null);
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId,
          onSelect: (nextId) => {
            selectedHistory.push(nextId);
            setSelectedId(nextId);
          },
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }

    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.text().includes("Ứng viên A (giả định)") &&
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Thêm ứng viên") &&
              !n.props.disabled,
          ) !== null,
      );

      view
        .find((n) => n.type === "button" && n.text().includes("Thêm ứng viên"))
        .props.onClick();
      await view.flush();

      view
        .find(
          (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
        )
        .props.onChange({ target: { value: "Ứng viên B (giả định)" } });
      await view.flush();

      view
        .find((n) => n.type === "input" && n.props["aria-label"] === "Email")
        .props.onChange({ target: { value: "b@example.com" } });
      await view.flush();

      const kindOption = view.find(
        (n) =>
          n.props.role === "option" &&
          n.props["data-select-value"] === "candidate_provided",
      );
      assert.ok(kindOption);
      kindOption.props.onClick();
      await view.flush();

      view
        .find(
          (n) =>
            n.type === "textarea" &&
            n.props["aria-label"] === "Ghi rõ thêm về nguồn",
        )
        .props.onChange({
          target: { value: "  Ứng viên gửi\r\n\n  qua cổng tuyển dụng  " },
        });
      await view.flush();

      const consentBox = view.find(
        (n) =>
          n.props.role === "checkbox" &&
          String(n.props.id ?? "").endsWith("-consent_confirmed"),
      );
      assert.ok(consentBox);
      consentBox.props.onClick();
      await view.flush();

      const syntheticBox = view.find(
        (n) =>
          n.props.role === "checkbox" &&
          String(n.props.id ?? "").endsWith("-synthetic"),
      );
      assert.ok(syntheticBox);
      syntheticBox.props.onClick();
      await view.flush();

      const form = view.find(
        (n) =>
          n.type === "form" && n.props["aria-label"] === "Thông tin ứng viên",
      );
      assert.ok(form);
      form.props.onSubmit({ preventDefault() {} });

      await view.waitFor(
        () =>
          selectedHistory.includes("cand-B") &&
          view.text().includes("Ứng viên B (giả định)"),
      );
      assert.deepEqual(selectedHistory, ["cand-B"]);
      assert.ok(
        view.text().includes("Đã thêm ứng viên. Tiếp theo: tải CV lên."),
      );
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
      assert.equal(
        createdBody?.source_description,
        "Ứng viên gửi qua cổng tuyển dụng",
      );
    } finally {
      view.unmount();
    }
  });
});

test("Candidate paragraph fields normalize whitespace on submit and count/validate on normalized text", async () => {
  const { session } = makeSession();
  const metadata = {
    ...sampleMetadata(),
    policies: sampleMetadata().policies.map((item) => ({
      ...item,
      expires_at: "2099-01-01T00:00:00+07:00",
    })),
  };
  const tightConstraints = {
    ...metadata.constraints,
    source_characters: 16,
    reason_characters: 25,
  };
  const baseDraft = {
    ...candidateDraft(null, metadata),
    display_name: "Trần An (giả định)",
    email: "an@example.com",
    source_kind: "candidate_provided",
    source_description: "  Nguồn 1\r\n\n\t  Nguồn 2  ",
    consent_confirmed: true,
    synthetic: true,
  };

  assert.equal(
    candidateBody(baseDraft, true)?.source_description,
    "Nguồn 1 Nguồn 2",
  );

  // Create: normalizes multiline/multispace text and validates normalized length.
  const created = buildCandidateCommand({
    editor: { kind: "create", base: null },
    draft: baseDraft,
    reason: "",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: tightConstraints,
  });
  assert.equal(created.ok, true);
  assert.equal(created.operation.body.source_description, "Nguồn 1 Nguồn 2");

  const emptySource = buildCandidateCommand({
    editor: { kind: "create", base: null },
    draft: { ...baseDraft, source_description: "  \n\t\u00a0 " },
    reason: "",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: tightConstraints,
  });
  assert.equal(emptySource.ok, false);
  assert.equal(emptySource.failure?.field, "source_description");
  assert.equal(emptySource.failure?.errors?.[0]?.code, "FIELD_REQUIRED");
  assert.equal(
    emptySource.failure?.message,
    "Ô “Ghi rõ thêm về nguồn” còn trống.",
  );

  const overSource = buildCandidateCommand({
    editor: { kind: "create", base: null },
    draft: { ...baseDraft, source_description: "12345678901234567" },
    reason: "",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: tightConstraints,
  });
  assert.equal(overSource.ok, false);
  assert.equal(overSource.failure?.field, "source_description");
  assert.equal(overSource.failure?.errors?.[0]?.code, "VALUE_INVALID");
  assert.equal(
    overSource.failure?.message,
    "Ô “Ghi rõ thêm về nguồn” tối đa 16 ký tự.",
  );

  // Edit: normalizes correction_reason and rejects empty or over-limit normalized text.
  const baseCandidate = sampleCandidate();
  const edited = buildCandidateCommand({
    editor: { kind: "edit", base: baseCandidate },
    draft: {
      ...baseDraft,
      scope_change_confirmed: true,
      correction_reason: "  Sửa email\r\n\n  theo xác nhận  ",
    },
    reason: "",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: tightConstraints,
  });
  assert.equal(edited.ok, true);
  assert.equal(
    edited.operation.body.correction_reason,
    "Sửa email theo xác nhận",
  );

  const emptyCorrection = buildCandidateCommand({
    editor: { kind: "edit", base: baseCandidate },
    draft: {
      ...baseDraft,
      scope_change_confirmed: true,
      correction_reason: " \n\r\t ",
    },
    reason: "",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: tightConstraints,
  });
  assert.equal(emptyCorrection.ok, false);
  assert.equal(emptyCorrection.failure?.field, "correction_reason");
  assert.equal(emptyCorrection.failure?.errors?.[0]?.code, "FIELD_REQUIRED");

  const overCorrection = buildCandidateCommand({
    editor: { kind: "edit", base: baseCandidate },
    draft: {
      ...baseDraft,
      scope_change_confirmed: true,
      correction_reason: "12345678901234567890123456",
    },
    reason: "",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: tightConstraints,
  });
  assert.equal(overCorrection.ok, false);
  assert.equal(overCorrection.failure?.field, "correction_reason");
  assert.equal(overCorrection.failure?.errors?.[0]?.code, "VALUE_INVALID");

  // Lifecycle (archive/restore/withdraw): normalizes reason and rejects empty/over-limit.
  const archived = buildCandidateCommand({
    editor: { kind: "archive", base: baseCandidate },
    draft: baseDraft,
    reason: "  Hết nhu cầu\r\n\t  tuyển  ",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: tightConstraints,
  });
  assert.equal(archived.ok, true);
  assert.equal(archived.operation.body.reason, "Hết nhu cầu tuyển");

  const emptyLifecycle = buildCandidateCommand({
    editor: { kind: "withdraw", base: baseCandidate },
    draft: baseDraft,
    reason: "\n\t   ",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: tightConstraints,
  });
  assert.equal(emptyLifecycle.ok, false);
  assert.equal(emptyLifecycle.failure?.field, "reason");
  assert.equal(emptyLifecycle.failure?.errors?.[0]?.code, "FIELD_REQUIRED");

  const overLifecycle = buildCandidateCommand({
    editor: { kind: "restore", base: baseCandidate },
    draft: baseDraft,
    reason: "12345678901234567890123456",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: tightConstraints,
  });
  assert.equal(overLifecycle.ok, false);
  assert.equal(overLifecycle.failure?.field, "reason");
  assert.equal(overLifecycle.failure?.errors?.[0]?.code, "VALUE_INVALID");

  // Mounted CandidateForm counts normalized characters (e.g. "a\n\n   b" -> 3, not 7).
  const { CandidateForm: HarnessCandidateForm } = loadTsxModule(
    "apps/desktop/src/candidates/form.tsx",
  );
  const smallMeta = {
    ...metadata,
    constraints: {
      ...metadata.constraints,
      source_characters: 10,
      reason_characters: 10,
    },
  };
  const formProps = {
    draft: {
      ...baseDraft,
      source_description: "a\n\n   b",
      correction_reason: "x\r\n\t   y",
    },
    onChange: noop,
    metadata: smallMeta,
    editing: true,
    syntheticAttestation: true,
    busy: false,
    pending: false,
    failure: null,
    onSubmit: noop,
    onClose: noop,
    onPoliciesMore: noop,
    policiesPending: false,
  };
  const formView = mount(HarnessCandidateForm, formProps);
  try {
    const sourceArea = formView.find(
      (n) =>
        n.type === "textarea" &&
        n.props["aria-label"] === "Ghi rõ thêm về nguồn",
    );
    const correctionArea = formView.find(
      (n) =>
        n.type === "textarea" && n.props["aria-label"] === "Lý do hiệu chỉnh",
    );
    assert.ok(sourceArea);
    assert.ok(correctionArea);
    assert.equal(sourceArea.props.maxLength, undefined);
    assert.equal(correctionArea.props.maxLength, undefined);
    assert.equal(sourceArea.props["aria-invalid"], undefined);
    assert.equal(correctionArea.props["aria-invalid"], undefined);
    const sourceHint = formView.find(
      (n) => n.props.id === sourceArea.props["aria-describedby"],
    );
    const correctionHint = formView.find(
      (n) => n.props.id === correctionArea.props["aria-describedby"],
    );
    assert.equal(
      sourceHint
        ?.text()
        .includes("Đây là lời ghi nhận có nguồn, chưa xác minh độc lập."),
      false,
    );
    assert.ok(sourceHint?.text().includes("3/10 ký tự."));
    assert.ok(correctionHint?.text().includes("3/10 ký tự."));

    formView.rerender({
      ...formProps,
      draft: {
        ...formProps.draft,
        source_description: "12345678901",
        correction_reason: "12345678901",
      },
    });
    await formView.flush();
    assert.equal(
      formView.find(
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ghi rõ thêm về nguồn",
      )?.props["aria-invalid"],
      true,
    );
    assert.equal(
      formView.find(
        (n) =>
          n.type === "textarea" && n.props["aria-label"] === "Lý do hiệu chỉnh",
      )?.props["aria-invalid"],
      true,
    );
  } finally {
    formView.unmount();
  }

  // Mounted CandidateEditorDialog counts normalized characters and disables submit on invalid reason.
  const { CandidateEditorDialog: HarnessEditorDialog } = loadTsxModule(
    "apps/desktop/src/candidates/editor-dialog.tsx",
  );
  const dialogBaseProps = {
    editor: { kind: "archive", base: baseCandidate },
    metadata: smallMeta,
    blocked: false,
    stale: false,
    conflict: false,
    draft: baseDraft,
    onDraftChange: noop,
    reason: "a\n\n   b",
    onReasonChange: noop,
    syntheticAttestation: false,
    formBusy: false,
    pending: false,
    formFailure: null,
    policiesPending: false,
    onSubmit: noop,
    onPoliciesMore: noop,
    onReloadConflict: noop,
    onClose: noop,
  };
  const dialogView = mount(HarnessEditorDialog, dialogBaseProps);
  try {
    const area = dialogView.find((n) => n.type === "textarea");
    assert.ok(area);
    assert.equal(area.props.maxLength, undefined);
    assert.equal(area.props["aria-invalid"], undefined);
    const limit = dialogView.find(
      (n) => n.props.id === area.props["aria-describedby"],
    );
    assert.ok(limit?.text().includes("3/10 ký tự."));
    assert.equal(
      dialogView.find(
        (n) => n.type === "button" && n.text().trim() === "Gỡ khỏi danh sách",
      )?.props.disabled,
      false,
    );

    // Archive reason is optional: blank text keeps the submit button enabled.
    dialogView.rerender({ ...dialogBaseProps, reason: "   \n\t  " });
    await dialogView.flush();
    assert.ok(dialogView.text().includes("0/10 ký tự."));
    assert.equal(
      dialogView.find(
        (n) => n.type === "button" && n.text().trim() === "Gỡ khỏi danh sách",
      )?.props.disabled,
      false,
    );

    // Raw text > 10 chars due to extra newlines/spaces, but normalized ("a b") is 3 <= 10.
    dialogView.rerender({ ...dialogBaseProps, reason: "   a\n\n\n\n   b   " });
    await dialogView.flush();
    assert.ok(dialogView.text().includes("3/10 ký tự."));
    assert.equal(
      dialogView.find((n) => n.type === "textarea")?.props["aria-invalid"],
      undefined,
    );
    assert.equal(
      dialogView.find(
        (n) => n.type === "button" && n.text().trim() === "Gỡ khỏi danh sách",
      )?.props.disabled,
      false,
    );

    // Normalized text > 10 chars disables submit and marks textarea invalid.
    dialogView.rerender({ ...dialogBaseProps, reason: "12345678901" });
    await dialogView.flush();
    assert.ok(dialogView.text().includes("11/10 ký tự."));
    assert.equal(
      dialogView.find((n) => n.type === "textarea")?.props["aria-invalid"],
      true,
    );
    assert.equal(
      dialogView.find(
        (n) => n.type === "button" && n.text().trim() === "Gỡ khỏi danh sách",
      )?.props.disabled,
      true,
    );
  } finally {
    dialogView.unmount();
  }
});

test("CandidateEditorDialog create/edit form disables Đóng and ignores close while pending", async () => {
  const { CandidateEditorDialog: HarnessEditorDialog } = loadTsxModule(
    "apps/desktop/src/candidates/editor-dialog.tsx",
  );
  const metadata = {
    ...sampleMetadata(),
    policies: sampleMetadata().policies.map((item) => ({
      ...item,
      expires_at: "2099-01-01T00:00:00+07:00",
    })),
  };
  const baseCandidate = sampleCandidate();
  const baseDraft = candidateDraft(baseCandidate, metadata);
  let closed = 0;
  const pressEscape = () => {
    globalThis.window.dispatchEvent(
      Object.assign(new Event("keydown", { cancelable: true }), {
        key: "Escape",
      }),
    );
  };
  const baseProps = {
    editor: { kind: "create", base: null },
    metadata,
    blocked: false,
    stale: false,
    conflict: false,
    draft: baseDraft,
    onDraftChange: noop,
    reason: "",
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
  const dialogView = mount(HarnessEditorDialog, baseProps);
  try {
    const createCloseBtn = dialogView.find(
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    );
    assert.ok(createCloseBtn);
    assert.equal(createCloseBtn.props.disabled, true);
    pressEscape();
    await dialogView.flush();
    assert.equal(closed, 0);

    dialogView.rerender({
      ...baseProps,
      editor: { kind: "edit", base: baseCandidate },
    });
    await dialogView.flush();
    const editCloseBtn = dialogView.find(
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    );
    assert.ok(editCloseBtn);
    assert.equal(editCloseBtn.props.disabled, true);
    pressEscape();
    await dialogView.flush();
    assert.equal(closed, 0);

    dialogView.rerender({
      ...baseProps,
      editor: { kind: "edit", base: baseCandidate },
      pending: false,
      formBusy: true,
    });
    await dialogView.flush();
    const unlockedBtn = dialogView.find(
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    );
    assert.equal(unlockedBtn?.props.disabled, false);
    pressEscape();
    await dialogView.flush();
    assert.equal(closed, 1);
  } finally {
    dialogView.unmount();
  }

  // Integrated with CandidateWorkspace: while create is pending, Đóng is disabled and
  // CandidateWorkspace onClose ignores dismissal; once settled, Đóng closes the dialog.
  await withInteractiveSelect(async () => {
    const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
      "apps/desktop/src/candidates/workspace.tsx",
    );
    const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
      "apps/desktop/src/documents/uploads.tsx",
    );
    const { CandidateRequestError: HarnessCandidateRequestError } =
      loadTsxModule("apps/desktop/src/candidates/client.ts");

    let resolveArrived;
    const createArrived = new Promise((res) => {
      resolveArrived = res;
    });
    let rejectCreate;
    const createPromise = new Promise((_res, rej) => {
      rejectCreate = rej;
    });
    const records = new Map([["cand-1", baseCandidate]]);
    const fixture = makeWorkspaceFixture({
      records,
      onCreate: () => {
        resolveArrived();
        return createPromise;
      },
    });
    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: null,
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }
    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Thêm ứng viên") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Thêm ứng viên"))
        .props.onClick();
      await view.flush();

      view
        .find(
          (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
        )
        .props.onChange({ target: { value: "Nguyễn Pending (giả định)" } });
      await view.flush();

      view
        .find((n) => n.type === "input" && n.props["aria-label"] === "Email")
        .props.onChange({ target: { value: "pending@example.com" } });
      await view.flush();

      view
        .find(
          (n) =>
            n.props.role === "option" &&
            n.props["data-select-value"] === "candidate_provided",
        )
        .props.onClick();
      await view.flush();

      view
        .find(
          (n) =>
            n.type === "textarea" &&
            n.props["aria-label"] === "Ghi rõ thêm về nguồn",
        )
        .props.onChange({ target: { value: "Ghi nhận thử pending" } });
      await view.flush();

      view
        .find(
          (n) =>
            n.props.role === "checkbox" &&
            String(n.props.id ?? "").endsWith("-consent_confirmed"),
        )
        .props.onClick();
      await view.flush();

      view
        .find(
          (n) =>
            n.props.role === "checkbox" &&
            String(n.props.id ?? "").endsWith("-synthetic"),
        )
        .props.onClick();
      await view.flush();

      view
        .find(
          (n) =>
            n.type === "form" && n.props["aria-label"] === "Thông tin ứng viên",
        )
        .props.onSubmit({ preventDefault() {} });

      await createArrived;
      await view.flush();

      const closeBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Đóng",
      );
      assert.ok(closeBtn);
      assert.equal(closeBtn.props.disabled, true);

      pressEscape();
      await view.flush();
      assert.ok(view.find((n) => n.props.role === "dialog"));

      closeBtn.props.onClick();
      await view.flush();
      assert.ok(view.find((n) => n.props.role === "dialog"));

      rejectCreate(
        new HarnessCandidateRequestError(422, {
          code: "CANDIDATE_INPUT_INVALID",
          message: "Dữ liệu chưa hợp lệ.",
          field: null,
          action: null,
          errors: [],
        }),
      );
      await view.waitFor(() => {
        const btn = view.find(
          (n) => n.type === "button" && n.text().trim() === "Đóng",
        );
        return btn !== null && btn.props.disabled === false;
      });

      view
        .find((n) => n.type === "button" && n.text().trim() === "Đóng")
        .props.onClick();
      await view.flush();
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
    } finally {
      view.unmount();
    }
  });
});

test("CandidateWorkspace allows withdrawing an expired candidate and keeps the withdraw dialog open across expired refresh", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  // 1. Expired record with eligibility.can_withdraw=true keeps Rút lại đồng ý clickable,
  //    preserves typed reason across an expired focus refresh, and submits the withdrawal.
  {
    const expiredRecord = sampleCandidate({
      id: "cand-exp",
      revision: 2,
      display_name: null,
      email: null,
      phone: null,
      source_description: null,
      consent_status: "expired",
      eligibility: {
        can_edit: false,
        can_archive: false,
        can_restore: false,
        can_withdraw: true,
        can_renew: true,
        can_request_erasure: true,
      },
    });
    const withdrawnRecord = sampleCandidate({
      ...expiredRecord,
      revision: 3,
      consent_status: "withdrawn",
      eligibility: {
        ...expiredRecord.eligibility,
        can_withdraw: false,
        can_renew: false,
      },
    });
    const records = new Map([["cand-exp", expiredRecord]]);
    const withdrawCalls = [];
    let getCount = 0;
    const fixture = makeWorkspaceFixture({
      records,
      onGet: () => {
        getCount += 1;
      },
      onWithdraw: async (id, body) => {
        withdrawCalls.push({ id, body });
        records.set(id, withdrawnRecord);
        return { candidate: withdrawnRecord, replayed: false };
      },
    });
    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: "cand-exp",
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }
    const view = mount(Wrapper, {});
    const openMoreActions = async () => {
      const btn = view.find(
        (n) => n.type === "button" && n.text().includes("Thao tác khác"),
      );
      assert.ok(btn);
      if (!btn.props["aria-expanded"]) {
        btn.props.onClick();
        await view.flush();
      }
    };
    try {
      await view.waitFor(
        () =>
          view.text().includes("Đồng ý đã hết hạn") &&
          view.find(
            (n) => n.type === "button" && n.text().includes("Thao tác khác"),
          ) !== null,
      );
      assert.equal(
        view.find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ")),
        null,
      );
      await openMoreActions();
      const withdrawBtn = view.find(
        (n) =>
          n.type === "button" &&
          n.text().trim() === "Ứng viên rút lại đồng ý…" &&
          !n.props.disabled,
      );
      assert.ok(withdrawBtn);
      withdrawBtn.props.onClick();
      await view.flush();

      const reasonArea = view.find(
        (n) =>
          n.type === "textarea" && n.props["aria-label"] === "Lý do thao tác",
      );
      assert.ok(reasonArea);
      reasonArea.props.onChange({
        target: { value: "Ứng viên xác nhận rút đồng ý sau hết hạn" },
      });
      await view.flush();

      // Background refresh observing the still-expired record must not drop the withdraw dialog.
      const getsBeforeFocus = getCount;
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(() => getCount > getsBeforeFocus);
      await view.flush();
      assert.ok(
        view.find((n) => n.props.role === "dialog"),
        "Withdraw dialog must remain open while consent is expired and can_withdraw is true",
      );
      assert.equal(
        view.find(
          (n) =>
            n.type === "textarea" && n.props["aria-label"] === "Lý do thao tác",
        )?.props.value,
        "Ứng viên xác nhận rút đồng ý sau hết hạn",
      );

      const form = view.find(
        (n) =>
          n.type === "form" &&
          n.props["aria-label"] === "Thay đổi trạng thái ứng viên",
      );
      assert.ok(form);
      form.props.onSubmit({ preventDefault() {} });

      await view.waitFor(
        () =>
          view.text().includes("Đồng ý đã được rút lại") &&
          view.find((n) => n.props.role === "dialog") === null,
      );
      assert.deepEqual(withdrawCalls, [
        {
          id: "cand-exp",
          body: {
            expected_revision: 2,
            reason: "Ứng viên xác nhận rút đồng ý sau hết hạn",
          },
        },
      ]);
      await openMoreActions();
      assert.equal(
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Ứng viên rút lại đồng ý…",
        )?.props.disabled,
        true,
      );
    } finally {
      view.unmount();
    }
  }

  // 2. If another session withdraws meanwhile (can_withdraw flips to false), refresh closes the dialog.
  {
    const expiredRecord = sampleCandidate({
      id: "cand-exp-2",
      revision: 1,
      display_name: null,
      email: null,
      phone: null,
      source_description: null,
      consent_status: "expired",
      eligibility: {
        can_edit: false,
        can_archive: false,
        can_restore: false,
        can_withdraw: true,
        can_renew: true,
        can_request_erasure: true,
      },
    });
    const records = new Map([["cand-exp-2", expiredRecord]]);
    const fixture = makeWorkspaceFixture({ records });
    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: "cand-exp-2",
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }
    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text().includes("Thao tác khác"),
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Thao tác khác"))
        .props.onClick();
      await view.flush();
      const withdrawBtn = view.find(
        (n) =>
          n.type === "button" &&
          n.text().trim() === "Ứng viên rút lại đồng ý…" &&
          !n.props.disabled,
      );
      assert.ok(withdrawBtn);
      withdrawBtn.props.onClick();
      await view.flush();
      assert.ok(view.find((n) => n.props.role === "dialog"));

      records.set(
        "cand-exp-2",
        sampleCandidate({
          ...expiredRecord,
          revision: 2,
          consent_status: "withdrawn",
          eligibility: {
            ...expiredRecord.eligibility,
            can_withdraw: false,
            can_renew: false,
          },
        }),
      );
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(
        () =>
          view.text().includes("Đồng ý đã được rút lại") &&
          view.find((n) => n.props.role === "dialog") === null,
      );
    } finally {
      view.unmount();
    }
  }
});

test("EraseCandidate sends the revision captured on open and reloads on CANDIDATE_REVISION_CONFLICT", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  const conflictMessage =
    "Hồ sơ này vừa được thay đổi. Tải lại rồi xem lại trước khi xóa.";
  const expiredRecord = sampleCandidate({
    id: "cand-stale",
    revision: 3,
    display_name: null,
    email: null,
    phone: null,
    source_description: null,
    consent_status: "expired",
  });
  const renewedRecord = sampleCandidate({
    id: "cand-stale",
    revision: 4,
    display_name: "Nguyễn Văn Mới Gia Hạn (giả định)",
    consent_status: "active",
  });
  const records = new Map([["cand-stale", expiredRecord]]);
  const erasePayloads = [];
  const selectedHistory = [];
  let getCount = 0;
  const fixture = makeWorkspaceFixture({
    records,
    permissions: ["candidate.read", "candidate.write", "staff.manage"],
    onGet: () => {
      getCount += 1;
    },
    onErase: (candidateId, body) => {
      erasePayloads.push({ candidateId, body });
      return {
        response: { ok: false, status: 409 },
        error: {
          code: "CANDIDATE_REVISION_CONFLICT",
          message: conflictMessage,
        },
      };
    },
  });

  function Wrapper() {
    return HarnessReact.createElement(
      HarnessPdfUploads,
      { session: fixture.session, progressIntervalMs: 1000 },
      HarnessReact.createElement(HarnessCandidateWorkspace, {
        session: fixture.session,
        client: fixture.client,
        access: fixture.access,
        selectedId: "cand-stale",
        onSelect: (nextId) => {
          selectedHistory.push(nextId);
        },
        onOpenPositions: noop,
        blocked: false,
      }),
    );
  }
  const view = mount(Wrapper, {});
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.type === "button" && n.text().includes("Xóa vĩnh viễn dữ liệu"),
        ) !== null,
    );
    const eraseBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Xóa vĩnh viễn dữ liệu"),
    );
    eraseBtn.props.onClick({ currentTarget: eraseBtn });
    await view.flush();

    // Another session renews while the confirm dialog is open and a focus refresh updates detail.
    records.set("cand-stale", renewedRecord);
    const getsBeforeRefresh = getCount;
    globalThis.window.dispatchEvent(new Event("focus"));
    await view.waitFor(() => getCount > getsBeforeRefresh);
    await view.flush();

    const dialog = view.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    const findIn = (node, pred) => {
      if (!node || typeof node !== "object") return null;
      if (pred(node)) return node;
      for (const child of node.children ?? []) {
        const hit = findIn(child, pred);
        if (hit) return hit;
      }
      return null;
    };
    const input = findIn(dialog, (n) => n.type === "input");
    assert.ok(input);
    input.props.onChange({ target: { value: "XÓA" } });
    await view.flush();

    const form = findIn(
      dialog,
      (n) =>
        n.type === "form" &&
        n.props.className?.includes("candidate-erasure-form"),
    );
    assert.ok(form);
    form.props.onSubmit({ preventDefault() {} });

    await view.waitFor(
      () =>
        view.text().includes(conflictMessage) &&
        findIn(
          view.find((n) => n.props.role === "dialog"),
          (n) => n.type === "button" && n.text().trim() === "Đóng",
        ) !== null,
    );
    // Must send revision 3 (seen when opening the dialog), not 4 (refreshed behind it).
    assert.deepEqual(erasePayloads, [
      { candidateId: "cand-stale", body: { expected_revision: 3 } },
    ]);
    assert.deepEqual(selectedHistory, []);

    const getsBeforeReload = getCount;
    const closeBtn = findIn(
      view.find((n) => n.props.role === "dialog"),
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    );
    assert.ok(closeBtn);
    closeBtn.props.onClick();
    await view.waitFor(
      () =>
        getCount > getsBeforeReload &&
        view.find((n) => n.props.role === "dialog") === null,
    );
    await view.waitFor(() =>
      view.text().includes("Nguyễn Văn Mới Gia Hạn (giả định)"),
    );
  } finally {
    view.unmount();
  }
});

test("CandidateWorkspace keeps due-list erase dialog open when a background refresh bumps the open candidate revision", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  const dueId = "22222222-2222-4222-8222-222222222222";
  const candX = sampleCandidate({
    id: "cand-X",
    revision: 1,
    display_name: "Ứng viên X (giả định)",
    consent_status: "active",
    archived_at: null,
  });
  const records = new Map([["cand-X", candX]]);
  let dueItems = [
    {
      candidate_id: dueId,
      revision: 2,
      consent_status: "expired",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 1,
      positions: ["Kỹ sư Backend"],
      erasure_allowed: true,
      openable: true,
    },
  ];
  let listCount = 0;
  let dueCount = 0;
  const erasePayloads = [];
  let resolveEraseStarted;
  const eraseStarted = new Promise((resolve) => {
    resolveEraseStarted = resolve;
  });
  let resolveErase;
  const erasePromise = new Promise((resolve) => {
    resolveErase = resolve;
  });

  const fixture = makeWorkspaceFixture({
    records,
    permissions: ["candidate.read", "candidate.write", "staff.manage"],
    onList: () => {
      listCount += 1;
    },
    onDue: () => {
      dueCount += 1;
      return {
        response: { ok: true, status: 200 },
        data: { files_pending: 0, total: dueItems.length, items: dueItems },
      };
    },
    onErase: (candidateId, body) => {
      erasePayloads.push({ candidateId, body });
      resolveEraseStarted();
      return erasePromise;
    },
  });

  const findIn = (node, pred) => {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const hit = findIn(child, pred);
      if (hit) return hit;
    }
    return null;
  };
  const detailArticle = (view) =>
    view.find(
      (n) =>
        n.type === "article" && n.props["aria-label"] === "Chi tiết ứng viên",
    );

  const dueSection = (v) =>
    v.find(
      (n) =>
        n.type === "section" &&
        n.props["aria-label"] === "Hồ sơ hết hạn đồng ý",
    );

  function Wrapper({ selectedId }) {
    return HarnessReact.createElement(
      HarnessPdfUploads,
      { session: fixture.session, progressIntervalMs: 1000 },
      HarnessReact.createElement(HarnessCandidateWorkspace, {
        session: fixture.session,
        client: fixture.client,
        access: fixture.access,
        selectedId,
        onSelect: noop,
        onOpenPositions: noop,
        blocked: false,
      }),
    );
  }

  const view = mount(Wrapper, { selectedId: "cand-X" });
  try {
    // 1. While viewing a candidate detail, ErasureDuePanel is not shown.
    await view.waitFor(
      () =>
        detailArticle(view)?.text().includes("Ứng viên X (giả định)") === true,
    );
    assert.equal(dueSection(view), null);

    // 2. On the list screen (selectedId: null), ErasureDuePanel renders below the list.
    view.rerender({ selectedId: null });
    await view.waitFor(
      () =>
        detailArticle(view) === null &&
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Hồ sơ hết hạn đồng ý (1)",
        ) !== null,
    );
    const fullText = view.text();
    assert.ok(
      fullText.indexOf("Ứng viên X (giả định)") <
        fullText.indexOf("Hồ sơ hết hạn đồng ý (1)"),
      "ErasureDuePanel should render below the candidate list",
    );

    const dueCountBeforeRefresh = dueCount;
    const dueFoldBtn = view.find(
      (n) =>
        n.type === "button" && n.text().trim() === "Hồ sơ hết hạn đồng ý (1)",
    );
    assert.ok(dueFoldBtn);
    dueFoldBtn.props.onClick();
    await view.flush();

    const dueEraseBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Xóa vĩnh viễn…",
    );
    assert.ok(dueEraseBtn);
    dueEraseBtn.props.onClick({ currentTarget: dueEraseBtn });
    await view.flush();

    const dialogBefore = view.find((n) => n.props.role === "dialog");
    assert.ok(dialogBefore);
    const inputBefore = findIn(dialogBefore, (n) => n.type === "input");
    assert.ok(inputBefore);
    inputBefore.props.onChange({ target: { value: "XÓA" } });
    await view.flush();

    // Background focus refresh updates the candidate list without closing the dialog or dropping "XÓA".
    records.set(
      "cand-X",
      sampleCandidate({
        ...candX,
        revision: 2,
        display_name: "Ứng viên X mới (giả định)",
      }),
    );
    const listCountBeforeFocus = listCount;
    globalThis.window.dispatchEvent(new Event("focus"));
    await view.waitFor(
      () =>
        listCount > listCountBeforeFocus &&
        view.text().includes("Ứng viên X mới (giả định)"),
    );
    await view.flush();

    assert.equal(dueCount, dueCountBeforeRefresh);
    const dialogAfter = view.find((n) => n.props.role === "dialog");
    assert.ok(dialogAfter);
    const inputAfter = findIn(dialogAfter, (n) => n.type === "input");
    assert.equal(inputAfter?.props.value, "XÓA");

    // Submit Y's erasure, then refresh the list again while the request is in flight.
    const form = findIn(
      dialogAfter,
      (n) =>
        n.type === "form" &&
        n.props.className?.includes("candidate-erasure-form"),
    );
    assert.ok(form);
    form.props.onSubmit({ preventDefault() {} });
    await eraseStarted;
    await view.flush();
    assert.ok(
      view.text().includes("Đang xóa 1 trên 1 ứng viên: Hồ sơ #22222222"),
    );

    records.set(
      "cand-X",
      sampleCandidate({
        ...candX,
        revision: 3,
        display_name: "Ứng viên X lần 3 (giả định)",
      }),
    );
    const listCountDuringErase = listCount;
    globalThis.window.dispatchEvent(new Event("focus"));
    await view.waitFor(
      () =>
        listCount > listCountDuringErase &&
        view.text().includes("Ứng viên X lần 3 (giả định)"),
    );
    await view.flush();

    assert.equal(dueCount, dueCountBeforeRefresh);
    assert.ok(view.find((n) => n.props.role === "dialog"));
    assert.ok(
      view.text().includes("Đang xóa 1 trên 1 ứng viên: Hồ sơ #22222222"),
    );

    // Resolve Y's erasure with pending CV files: closing refreshes the list and calls onDue to sweep files,
    // and ErasureDuePanel disappears once the due list is empty.
    dueItems = [];
    resolveErase({
      response: { ok: true, status: 200 },
      data: { candidate_id: dueId, requests: [], complete: false },
    });
    await view.waitFor(
      () =>
        view.text().includes("Một số tệp CV trên máy chưa xóa xong") &&
        findIn(
          view.find((n) => n.props.role === "dialog"),
          (n) => n.type === "button" && n.text().trim() === "Đóng",
        ) !== null,
    );

    const listCountBeforeClose = listCount;
    const dueCountBeforeClose = dueCount;
    const closeBtn = findIn(
      view.find((n) => n.props.role === "dialog"),
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    );
    assert.ok(closeBtn);
    closeBtn.props.onClick();
    await view.flush();

    await view.waitFor(
      () =>
        view.find((n) => n.props.role === "dialog") === null &&
        dueCount > dueCountBeforeClose &&
        listCount > listCountBeforeClose &&
        dueSection(view) === null,
    );
    assert.deepEqual(erasePayloads, [
      { candidateId: dueId, body: { expected_revision: 2 } },
    ]);
  } finally {
    view.unmount();
  }
});

test("the default policy is the one that lasts longest", () => {
  const base = sampleMetadata();
  const nonConsent = base.policies.filter((item) => item.kind !== "consent");
  const shorter = {
    id: "pol-consent-short",
    kind: "consent",
    version: "v1",
    description: "Chính sách đồng ý ngắn",
    owner_role: "agency-admin",
    expires_at: "2027-01-31T00:00:00Z",
    source_kinds: [],
  };
  const longer = {
    id: "pol-consent-long",
    kind: "consent",
    version: "v2",
    description: "Chính sách đồng ý dài",
    owner_role: "agency-admin",
    expires_at: "2027-06-30T00:00:00Z",
    source_kinds: [],
  };

  assert.equal(
    candidateDraft(null, {
      ...base,
      policies: [...nonConsent, shorter, longer],
    }).consent_policy_id,
    "pol-consent-long",
  );
  assert.equal(
    candidateDraft(null, {
      ...base,
      policies: [...nonConsent, longer, shorter],
    }).consent_policy_id,
    "pol-consent-long",
  );

  // Equal ends: the first listed wins.
  const tiedFirst = {
    ...longer,
    id: "pol-consent-first",
    expires_at: "2027-06-30T00:00:00Z",
  };
  const tiedSecond = {
    ...longer,
    id: "pol-consent-second",
    expires_at: "2027-06-30T00:00:00+00:00",
  };
  assert.equal(
    candidateDraft(null, {
      ...base,
      policies: [...nonConsent, tiedFirst, tiedSecond],
    }).consent_policy_id,
    "pol-consent-first",
  );

  // While next_after is set, defaults stay blank.
  assert.equal(
    candidateDraft(null, {
      ...base,
      next_after: "cursor-2",
      policies: [...nonConsent, longer],
    }).consent_policy_id,
    "",
  );
});

test("five chosen policies fold into one line", async () => {
  const { CandidatePolicyFields: HarnessPolicyFields } = loadTsxModule(
    "apps/desktop/src/candidates/policy-fields.tsx",
  );
  const metadata = {
    ...sampleMetadata(),
    policies: sampleMetadata().policies.map((item) => ({
      ...item,
      expires_at: "2099-01-01T00:00:00+07:00",
    })),
  };
  const draft = candidateDraft(null, metadata);
  const view = mount(HarnessPolicyFields, {
    draft,
    onChange: noop,
    metadata,
    syntheticAttestation: false,
    busy: false,
    failure: null,
    onPoliciesMore: noop,
    policiesPending: false,
  });
  try {
    assert.ok(view.text().includes("Áp dụng 5 chính sách hiện hành"));
    assert.ok(
      view
        .text()
        .includes(
          "Theo giờ máy này, tối đa 7 ngày từ hôm nay và không quá hạn chính sách.",
        ),
    );
    assert.equal(
      view.text().includes("Sau khi hồ sơ có CV thì không gia hạn được"),
      false,
    );
    assert.equal(
      view.find((n) => n.props["aria-label"] === "Chính sách nguồn"),
      null,
    );
    const foldBtn = view.find(
      (n) =>
        n.type === "button" && n.text().includes("Xem hoặc đổi chính sách"),
    );
    assert.ok(foldBtn);
    assert.equal(foldBtn.props["aria-expanded"], false);

    foldBtn.props.onClick();
    await view.flush();

    const expandedBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Thu gọn chính sách"),
    );
    assert.ok(expandedBtn);
    assert.equal(expandedBtn.props["aria-expanded"], true);
    for (const label of [
      "Chính sách nguồn",
      "Chính sách đồng ý",
      "Chính sách lưu giữ",
      "Chính sách xóa dữ liệu",
      "Chính sách tài nguyên",
    ]) {
      assert.ok(
        view.find((n) => n.props["aria-label"] === label),
        `expected ${label} control after opening fold`,
      );
    }
  } finally {
    view.unmount();
  }
});

test("a missing or refused policy opens the policies", async () => {
  const { CandidatePolicyFields: HarnessPolicyFields } = loadTsxModule(
    "apps/desktop/src/candidates/policy-fields.tsx",
  );
  const metadata = {
    ...sampleMetadata(),
    policies: sampleMetadata().policies.map((item) => ({
      ...item,
      expires_at: "2099-01-01T00:00:00+07:00",
    })),
  };
  const complete = candidateDraft(null, metadata);
  const missingSource = { ...complete, source_policy_id: "" };
  const baseProps = {
    onChange: noop,
    metadata,
    syntheticAttestation: false,
    busy: false,
    failure: null,
    onPoliciesMore: noop,
    policiesPending: false,
  };

  // One kind without a policy -> open at once, and still open after rerendering with it chosen.
  const viewMissing = mount(HarnessPolicyFields, {
    ...baseProps,
    draft: missingSource,
  });
  try {
    assert.ok(
      viewMissing.find((n) => n.props["aria-label"] === "Chính sách nguồn"),
    );
    const sourceKindTrigger = viewMissing.find(
      (n) => n.props["aria-label"] === "CV này từ đâu có?",
    );
    assert.equal(sourceKindTrigger?.props.disabled, true);
    assert.ok(
      viewMissing.text().includes("Chọn chính sách nguồn ở phần dưới trước."),
    );

    viewMissing.rerender({ ...baseProps, draft: complete });
    await viewMissing.flush();
    assert.ok(
      viewMissing.find((n) => n.props["aria-label"] === "Chính sách nguồn"),
      "policies stay open after missing kind is chosen",
    );
  } finally {
    viewMissing.unmount();
  }

  // A consent_policy_id error -> opens folded policies.
  const viewError = mount(HarnessPolicyFields, {
    ...baseProps,
    draft: complete,
  });
  try {
    assert.equal(
      viewError.find((n) => n.props["aria-label"] === "Chính sách đồng ý"),
      null,
    );
    viewError.rerender({
      ...baseProps,
      draft: complete,
      failure: {
        code: "POLICY_EXPIRED",
        message: "Chính sách không còn hiệu lực.",
        field: "consent_policy_id",
        action: null,
        errors: [
          {
            field: "consent_policy_id",
            code: "POLICY_EXPIRED",
            message: "Chọn lại chính sách đồng ý.",
          },
        ],
      },
    });
    await viewError.flush();
    assert.ok(
      viewError.find((n) => n.props["aria-label"] === "Chính sách đồng ý"),
    );
    assert.ok(viewError.text().includes("Chọn lại chính sách đồng ý."));
  } finally {
    viewError.unmount();
  }
});

test("nothing is ticked or preselected", () => {
  const { CandidatePolicyFields: HarnessPolicyFields } = loadTsxModule(
    "apps/desktop/src/candidates/policy-fields.tsx",
  );
  const metadata = {
    ...sampleMetadata(),
    source_kinds: ["staff_entry"],
    policies: sampleMetadata().policies.map((item) => ({
      ...item,
      expires_at: "2099-01-01T00:00:00+07:00",
      source_kinds: item.kind === "source" ? ["staff_entry"] : [],
    })),
  };
  const draft = candidateDraft(null, metadata);
  assert.equal(draft.source_kind, "");
  assert.equal(draft.consent_confirmed, false);
  assert.equal(draft.synthetic, false);

  const view = mount(HarnessPolicyFields, {
    draft,
    onChange: noop,
    metadata,
    syntheticAttestation: true,
    busy: false,
    failure: null,
    onPoliciesMore: noop,
    policiesPending: false,
  });
  try {
    const checkboxes = view.findAll((n) => n.props.role === "checkbox");
    assert.equal(checkboxes.length, 2);
    for (const box of checkboxes) {
      assert.equal(box.props["aria-checked"], false);
    }
    const sourceKindTrigger = view.find(
      (n) => n.props["aria-label"] === "CV này từ đâu có?",
    );
    assert.ok(sourceKindTrigger);
    assert.equal(sourceKindTrigger.props.disabled, false);
    assert.ok(sourceKindTrigger.text().includes("Chọn nguồn"));
  } finally {
    view.unmount();
  }
});

test("a new source policy keeps an allowed source kind", async () => {
  const { CandidatePolicyFields: HarnessPolicyFields } = loadTsxModule(
    "apps/desktop/src/candidates/policy-fields.tsx",
  );
  const base = sampleMetadata();
  const others = base.policies
    .filter((item) => item.kind !== "source")
    .map((item) => ({ ...item, expires_at: "2099-01-01T00:00:00+07:00" }));
  const metadata = {
    ...base,
    policies: [
      {
        id: "pol-source-1",
        kind: "source",
        version: "v1",
        description: "Nguồn một",
        owner_role: "agency-admin",
        expires_at: "2099-01-01T00:00:00+07:00",
        source_kinds: ["staff_entry", "referral"],
      },
      {
        id: "pol-source-2",
        kind: "source",
        version: "v2",
        description: "Nguồn hai",
        owner_role: "agency-admin",
        expires_at: "2099-01-01T00:00:00+07:00",
        source_kinds: ["referral"],
      },
      {
        id: "pol-source-3",
        kind: "source",
        version: "v3",
        description: "Nguồn ba",
        owner_role: "agency-admin",
        expires_at: "2099-01-01T00:00:00+07:00",
        source_kinds: ["staff_entry"],
      },
      ...others,
    ],
  };

  let latest = {
    ...candidateDraft(null, metadata),
    source_policy_id: "pol-source-1",
    source_kind: "referral",
  };
  function Wrapper() {
    const [draft, setDraft] = HarnessReact.useState(latest);
    latest = draft;
    return HarnessReact.createElement(HarnessPolicyFields, {
      draft,
      onChange: setDraft,
      metadata,
      syntheticAttestation: false,
      busy: false,
      failure: null,
      onPoliciesMore: noop,
      policiesPending: false,
    });
  }

  const view = mount(Wrapper, {});
  try {
    const foldBtn = view.find(
      (n) =>
        n.type === "button" && n.text().includes("Xem hoặc đổi chính sách"),
    );
    assert.ok(foldBtn);
    foldBtn.props.onClick();
    await view.flush();

    // Option text is "${description} · ${version}".
    const option2 = view.find(
      (n) =>
        n.props.role === "option" && n.props["data-value"] === "pol-source-2",
    );
    assert.ok(option2);
    assert.equal(option2.text(), "Nguồn hai · v2");
    option2.props.onClick({});
    await view.flush();
    assert.equal(latest.source_policy_id, "pol-source-2");
    assert.equal(latest.source_kind, "referral");

    const option3 = view.find(
      (n) =>
        n.props.role === "option" && n.props["data-value"] === "pol-source-3",
    );
    assert.ok(option3);
    option3.props.onClick({});
    await view.flush();
    assert.equal(latest.source_policy_id, "pol-source-3");
    assert.equal(latest.source_kind, "");
  } finally {
    view.unmount();
  }
});

test("N1 source fields autofill editable sentences without overwriting typed text and keep untouched expiry seconds", async () => {
  const { CandidatePolicyFields: HarnessPolicyFields } = loadTsxModule(
    "apps/desktop/src/candidates/policy-fields.tsx",
  );
  const { session } = makeSession();
  const metadata = {
    ...sampleMetadata(),
    policies: sampleMetadata().policies.map((item) => ({
      ...item,
      expires_at: "2099-01-01T00:00:00+07:00",
    })),
  };

  let latest = candidateDraft(null, metadata);
  function Wrapper() {
    const [draft, setDraft] = HarnessReact.useState(latest);
    latest = draft;
    return HarnessReact.createElement(HarnessPolicyFields, {
      draft,
      onChange: setDraft,
      metadata,
      syntheticAttestation: true,
      busy: false,
      failure: null,
      onPoliciesMore: noop,
      policiesPending: false,
    });
  }

  const view = mount(Wrapper, {});
  try {
    assert.ok(view.text().includes("CV này từ đâu có?"));
    assert.ok(view.text().includes("Ghi rõ thêm về nguồn"));
    assert.ok(view.text().includes("Được dùng hồ sơ đến"));
    assert.ok(
      view
        .text()
        .includes(
          "Ứng viên đã đồng ý cho dùng hồ sơ này để tuyển dụng, theo các chính sách ở trên.",
        ),
    );
    assert.ok(
      view
        .text()
        .includes("Đây là dữ liệu giả để thử phần mềm, không phải người thật."),
    );
    assert.equal(
      view
        .text()
        .includes("Đây là lời ghi nhận có nguồn, chưa xác minh độc lập."),
      false,
    );

    const opt = (val) =>
      view.find(
        (n) => n.props.role === "option" && n.props["data-value"] === val,
      );
    assert.equal(opt("candidate_provided")?.text(), "Ứng viên tự gửi");
    assert.equal(opt("referral")?.text(), "Có người giới thiệu");
    assert.equal(opt("staff_entry")?.text(), "Nhân viên tự nhập");

    const sourceArea = () =>
      view.find(
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ghi rõ thêm về nguồn",
      );

    opt("candidate_provided").props.onClick({});
    await view.flush();
    assert.equal(sourceArea().props.value, "Ứng viên tự gửi CV.");

    // Unedited filled-in sentence updates when switching source kind.
    opt("referral").props.onClick({});
    await view.flush();
    assert.equal(sourceArea().props.value, "CV do người khác giới thiệu.");

    opt("staff_entry").props.onClick({});
    await view.flush();
    assert.equal(
      sourceArea().props.value,
      "Nhân viên nhập theo thông tin nhận được.",
    );

    // Typed text is never overwritten when switching source kind again.
    sourceArea().props.onChange({
      target: { value: "Anh Nam giới thiệu qua Zalo." },
    });
    await view.flush();
    opt("candidate_provided").props.onClick({});
    await view.flush();
    assert.equal(sourceArea().props.value, "Anh Nam giới thiệu qua Zalo.");

    const expiryInput = view.find(
      (n) =>
        n.type === "input" && n.props["aria-label"] === "Được dùng hồ sơ đến",
    );
    assert.ok(expiryInput);
    assert.equal(expiryInput.props.step, 60);
    assert.match(expiryInput.props.value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u);
  } finally {
    view.unmount();
  }

  // Editing an existing candidate with non-zero seconds shows minutes only but submits original instant untouched.
  const exactExpiry = "2026-12-28T09:05:45+07:00";
  const existing = sampleCandidate({
    consent_expires_at: exactExpiry,
    policy_pins: metadata.policies.map((item) => ({
      id: item.id,
      kind: item.kind,
      version: item.version,
      owner_role: item.owner_role,
      expires_at: item.expires_at,
    })),
  });
  const editDraft = candidateDraft(existing, metadata);
  const editView = mount(HarnessPolicyFields, {
    draft: editDraft,
    onChange: noop,
    metadata,
    syntheticAttestation: true,
    busy: false,
    failure: null,
    onPoliciesMore: noop,
    policiesPending: false,
  });
  try {
    const expiryInput = editView.find(
      (n) =>
        n.type === "input" && n.props["aria-label"] === "Được dùng hồ sơ đến",
    );
    assert.equal(expiryInput?.props.step, 60);
    assert.match(expiryInput?.props.value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u);
  } finally {
    editView.unmount();
  }
  const built = buildCandidateCommand({
    editor: { kind: "edit", base: existing },
    draft: {
      ...editDraft,
      consent_confirmed: true,
      synthetic: true,
      scope_change_confirmed: true,
      correction_reason: "Cập nhật email.",
    },
    reason: "",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: metadata.constraints,
  });
  assert.equal(built.ok, true);
  assert.equal(built.operation.body.consent_expires_at, exactExpiry);
});

test("missing source and ticks produce field errors, mark checkboxes invalid, and focus first field", async () => {
  const { CandidateForm: HarnessCandidateForm } = loadTsxModule(
    "apps/desktop/src/candidates/form.tsx",
  );
  const { session } = makeSession();
  const metadata = {
    ...sampleMetadata(),
    policies: sampleMetadata().policies.map((item) => ({
      ...item,
      expires_at: "2099-01-01T00:00:00+07:00",
    })),
  };
  const emptyDraft = {
    ...candidateDraft(null, metadata),
    display_name: "Nguyễn An",
    email: "an@example.test",
  };

  // Single-candidate create returns individual field errors instead of a joint message.
  const missingAll = buildCandidateCommand({
    editor: { kind: "create", base: null },
    draft: emptyDraft,
    reason: "",
    session,
    authority: "auth-1",
    syntheticAttestation: true,
    constraints: metadata.constraints,
  });
  assert.equal(missingAll.ok, false);
  assert.deepEqual(
    missingAll.failure?.errors?.map((e) => [e.field, e.message]),
    [
      ["source_kind", "Chọn CV này từ đâu có."],
      ["consent_confirmed", "Đánh dấu ô này nếu ứng viên đã đồng ý."],
      ["synthetic", "Đánh dấu ô này để xác nhận là dữ liệu giả."],
    ],
  );

  // Batch consent with only ticks missing returns non-null failure with field errors.
  const onlyTicks = batchCandidateConsent(
    {
      ...emptyDraft,
      source_kind: "candidate_provided",
      source_description: "Ứng viên tự gửi CV.",
    },
    metadata,
    true,
  );
  assert.equal(onlyTicks.ok, false);
  assert.ok(onlyTicks.failure);
  assert.deepEqual(
    onlyTicks.failure.errors?.map((e) => [e.field, e.message]),
    [
      ["consent_confirmed", "Đánh dấu ô này nếu ứng viên đã đồng ý."],
      ["synthetic", "Đánh dấu ô này để xác nhận là dữ liệu giả."],
    ],
  );
  assert.equal(onlyTicks.message, "Đánh dấu ô này nếu ứng viên đã đồng ý.");

  const emptyBatchSource = batchCandidateConsent(
    {
      ...emptyDraft,
      source_kind: "candidate_provided",
      source_description: "   ",
      consent_confirmed: true,
      synthetic: true,
    },
    metadata,
    true,
  );
  assert.equal(emptyBatchSource.ok, false);
  assert.equal(emptyBatchSource.message, "Ô “Ghi rõ thêm về nguồn” còn trống.");

  const maxSourceChars = metadata.constraints.source_characters;
  const longBatchSource = batchCandidateConsent(
    {
      ...emptyDraft,
      source_kind: "candidate_provided",
      source_description: "a".repeat(maxSourceChars + 1),
      consent_confirmed: true,
      synthetic: true,
    },
    metadata,
    true,
  );
  assert.equal(longBatchSource.ok, false);
  assert.equal(
    longBatchSource.message,
    `Ô “Ghi rõ thêm về nguồn” tối đa ${String(maxSourceChars)} ký tự.`,
  );

  // Batch consent rejects past expiry, > 7 days, and expiry later than any chosen policy.
  const now = Date.parse("2026-12-25T10:00:00+07:00");
  const DAY_MS = 24 * 60 * 60 * 1000;
  const readyBatchDraft = {
    ...emptyDraft,
    source_kind: "candidate_provided",
    source_description: "Ứng viên tự gửi CV.",
    consent_confirmed: true,
    synthetic: true,
  };
  for (const [label, draftCase, metaCase] of [
    [
      "past expiry",
      {
        ...readyBatchDraft,
        consent_expires_at: new Date(now - 60_000).toISOString(),
      },
      metadata,
    ],
    [
      "beyond 7 days",
      {
        ...readyBatchDraft,
        consent_expires_at: new Date(now + 10 * DAY_MS).toISOString(),
      },
      metadata,
    ],
    [
      "later than chosen policy expires_at",
      {
        ...readyBatchDraft,
        consent_expires_at: new Date(now + 4 * DAY_MS).toISOString(),
      },
      {
        ...metadata,
        policies: metadata.policies.map((item) =>
          item.kind === "retention"
            ? { ...item, expires_at: new Date(now + 2 * DAY_MS).toISOString() }
            : item,
        ),
      },
    ],
  ]) {
    const result = batchCandidateConsent(draftCase, metaCase, true, now);
    assert.equal(result.ok, false, `${label} must fail`);
    assert.equal(result.failure.field, "consent_expires_at", label);
    assert.equal(
      result.failure.errors?.[0]?.field,
      "consent_expires_at",
      label,
    );
    assert.equal(result.failure.errors?.[0]?.code, "VALUE_INVALID", label);
  }
  const validConsent = batchCandidateConsent(
    {
      ...readyBatchDraft,
      consent_expires_at: new Date(now + 3 * DAY_MS).toISOString(),
    },
    metadata,
    true,
    now,
  );
  assert.equal(validConsent.ok, true);

  // CandidateForm renders errors next to checkboxes with aria-invalid/describedby and focuses first error.
  const formProps = {
    draft: {
      ...emptyDraft,
      source_kind: "candidate_provided",
      source_description: "Ứng viên tự gửi CV.",
    },
    onChange: noop,
    metadata,
    editing: false,
    syntheticAttestation: true,
    busy: false,
    pending: false,
    failure: null,
    onSubmit: noop,
    onClose: noop,
    onPoliciesMore: noop,
    policiesPending: false,
  };
  const view = mount(HarnessCandidateForm, formProps);
  try {
    const form = view.find((n) => n.type === "form");
    assert.ok(form);
    form.querySelector = (selector) => {
      const m = /^\[data-field="([^"]+)"\]$/u.exec(selector);
      if (!m) return null;
      return view.find((n) => n.props["data-field"] === m[1]);
    };

    view.rerender({ ...formProps, failure: onlyTicks.failure });
    await view.flush();

    const consentBox = view.find(
      (n) => n.props["data-field"] === "consent_confirmed",
    );
    const syntheticBox = view.find(
      (n) => n.props["data-field"] === "synthetic",
    );
    assert.ok(consentBox);
    assert.ok(syntheticBox);
    assert.equal(consentBox.props["aria-invalid"], true);
    assert.equal(syntheticBox.props["aria-invalid"], true);
    const consentErr = view.find(
      (n) => n.props.id === consentBox.props["aria-describedby"],
    );
    const syntheticErr = view.find(
      (n) => n.props.id === syntheticBox.props["aria-describedby"],
    );
    assert.equal(consentErr?.props.role, "alert");
    assert.equal(consentErr?.text(), "Đánh dấu ô này nếu ứng viên đã đồng ý.");
    assert.equal(syntheticErr?.props.role, "alert");
    assert.equal(
      syntheticErr?.text(),
      "Đánh dấu ô này để xác nhận là dữ liệu giả.",
    );
    assert.equal(globalThis.document.activeElement, consentBox);
  } finally {
    view.unmount();
  }
});

test("N1: uploading a CV automatically reads it, retries on busy, keeps the saved CV on read failure with Đọc lại, and simplifies CV rows", async () => {
  const { CandidatePdfs: HarnessCandidatePdfs } = loadTsxModule(
    "apps/desktop/src/documents/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );
  const { intakeTiming: harnessTiming } = loadTsxModule(
    "apps/desktop/src/screening/orchestrator.ts",
  );

  const prevRetryMs = harnessTiming.busyRetryMs;
  harnessTiming.busyRetryMs = 5;

  const makePdfRecord = (overrides = {}) => ({
    id: "doc-auto-1",
    document_id: "doc-auto-1",
    revision: 1,
    state: "finalized",
    byte_count: 16,
    content_digest: "a".repeat(64),
    integrity_verified_at: "2026-12-20T09:00:00Z",
    security_state: "not_required",
    parser_state: "pending",
    removed_at: null,
    invalidated_at: null,
    file_name: "cv-nguyen-an.pdf",
    page_count: 3,
    version_number: 1,
    ...overrides,
  });

  const makeFakePdf = (name = "cv-nguyen-an.pdf") => {
    const bytes = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
    return {
      name,
      size: bytes.byteLength,
      arrayBuffer: async () => bytes.buffer.slice(0),
    };
  };

  try {
    // 1. Happy path + PDF_EXTRACTION_BUSY / PDF_UPLOAD_BUSY retries + zero auto-confirm calls.
    {
      const { session } = makeSession();
      const records = [];
      let uploadPuts = 0;
      let extractCalls = 0;
      let reviewCalls = 0;
      const busyErrors = [
        {
          code: "PDF_EXTRACTION_BUSY",
          message: "Đang đọc CV khác. Hãy thử lại.",
        },
        {
          code: "PDF_UPLOAD_BUSY",
          message: "Lần tải tệp này đang được xử lý. Hãy thử lại.",
        },
      ];
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: sampleCandidate(),
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
            return {
              response: { ok: true, status: 200 },
              data: { max_bytes: 10_000_000, queue_size: 10 },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
            return {
              response: { ok: true, status: 200 },
              data: { items: [...records], next_after: null },
            };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: { state: extractCalls >= 3 ? "complete" : "pending" },
            };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/uploads/{operation}/progress"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: { received_bytes: 0 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/uploads") {
            return { response: { ok: true, status: 200 }, data: {} };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            extractCalls += 1;
            const busy = busyErrors.shift();
            if (busy) {
              return { response: { ok: false, status: 503 }, error: busy };
            }
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts/{item}"
          ) {
            reviewCalls += 1;
            return { response: { ok: true, status: 200 }, data: {} };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        PUT: async (apiPath) => {
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/uploads/{operation}/bytes"
          ) {
            uploadPuts += 1;
            const saved = makePdfRecord();
            records.splice(0, records.length, saved);
            return { response: { ok: true, status: 200 }, data: saved };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });

      const view = mount(
        () =>
          HarnessReact.createElement(
            HarnessPdfUploads,
            { session, progressIntervalMs: 1000 },
            HarnessReact.createElement(HarnessCandidatePdfs, {
              session,
              candidate: sampleCandidate(),
              canWrite: true,
            }),
          ),
        {},
      );
      try {
        await view.waitFor(
          () =>
            view.find(
              (n) =>
                n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
            ) !== null,
        );
        const fileInput = view.find(
          (n) => n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
        );
        fileInput.props.onChange({
          target: { files: [makeFakePdf()], value: "cv-nguyen-an.pdf" },
        });

        await view.waitFor(
          () =>
            view.text().includes("Đã đọc xong") &&
            view.text().includes("3 trang"),
        );
        assert.equal(uploadPuts, 1);
        assert.equal(extractCalls, 3);
        assert.equal(reviewCalls, 0, "auto-read must never confirm facts");
        // Single valid CV row: shows name, page count without 'bản 1', 'Xem CV', and no checklist.
        assert.ok(view.text().includes("3 trang"));
        assert.equal(view.text().includes("bản 1"), false);
        assert.ok(
          view.find((n) => n.type === "button" && n.text().includes("Xem CV")),
        );
        assert.equal(view.text().includes("Xem PDF"), false);
        assert.equal(view.text().includes("Đã tải xong"), false);
        assert.equal(view.text().includes("Đã kiểm tra toàn vẹn"), false);
        assert.equal(view.text().includes("Chưa mở xem trước"), false);
      } finally {
        view.unmount();
      }
    }

    // 2. Reading failure ("failed") keeps the saved CV (never "Chưa lưu được") and "Đọc lại" retries extraction only.
    {
      const { session } = makeSession();
      const records = [];
      let uploadPosts = 0;
      let uploadPuts = 0;
      let extractCalls = 0;
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: sampleCandidate(),
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
            return {
              response: { ok: true, status: 200 },
              data: { max_bytes: 10_000_000, queue_size: 10 },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
            return {
              response: { ok: true, status: 200 },
              data: { items: [...records], next_after: null },
            };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: { state: extractCalls >= 2 ? "partial" : "failed" },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/uploads") {
            uploadPosts += 1;
            return { response: { ok: true, status: 200 }, data: {} };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            extractCalls += 1;
            if (extractCalls === 1) {
              return {
                response: { ok: true, status: 200 },
                data: { state: "failed" },
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: { state: "partial" },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        PUT: async (apiPath) => {
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/uploads/{operation}/bytes"
          ) {
            uploadPuts += 1;
            const saved = makePdfRecord({ id: "doc-saved-1" });
            records.splice(0, records.length, saved);
            return { response: { ok: true, status: 200 }, data: saved };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });

      const view = mount(
        () =>
          HarnessReact.createElement(
            HarnessPdfUploads,
            { session, progressIntervalMs: 1000 },
            HarnessReact.createElement(HarnessCandidatePdfs, {
              session,
              candidate: sampleCandidate(),
              canWrite: true,
            }),
          ),
        {},
      );
      try {
        await view.waitFor(
          () =>
            view.find(
              (n) =>
                n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
            ) !== null,
        );
        view
          .find(
            (n) =>
              n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
          )
          .props.onChange({
            target: { files: [makeFakePdf()], value: "cv-nguyen-an.pdf" },
          });

        await view.waitFor(
          () =>
            view
              .text()
              .includes("Đã lưu CV nhưng chưa đọc được. Bấm Đọc lại.") &&
            view.text().includes("3 trang"),
        );
        assert.equal(view.text().includes("Chưa lưu được"), false);
        assert.ok(view.text().includes("Đã lưu CV"));
        assert.ok(view.text().includes("3 trang"));
        const retryReadBtn = view.find(
          (n) => n.type === "button" && n.text().trim() === "Đọc lại",
        );
        assert.ok(retryReadBtn);

        retryReadBtn.props.onClick();
        await view.waitFor(() => view.text().includes("Đã đọc xong"));
        assert.equal(uploadPosts, 1, "Đọc lại must not re-upload the CV");
        assert.equal(uploadPuts, 1, "Đọc lại must not re-send CV bytes");
        assert.equal(extractCalls, 2);
      } finally {
        view.unmount();
      }
    }

    // 3. Duplicate upload copy ("CV này đã có" / "Vẫn lưu tệp này") and bad-state single lines from GET .../extraction (parser_state stays "pending").
    {
      const { session } = makeSession();
      const uploadBodies = [];
      const queriedExtractionIds = [];
      const badRecords = [
        makePdfRecord({
          id: "doc-v2",
          file_name: "cv-ok-v2.pdf",
          version_number: 2,
          page_count: 2,
        }),
        makePdfRecord({
          id: "doc-removed",
          file_name: "cv-removed.pdf",
          version_number: 1,
          removed_at: "2026-12-20T09:00:00Z",
        }),
        makePdfRecord({
          id: "doc-invalid",
          file_name: "cv-invalid.pdf",
          version_number: 3,
          invalidated_at: "2026-12-20T09:00:00Z",
        }),
        makePdfRecord({
          id: "doc-quarantined",
          file_name: "cv-quarantined.pdf",
          version_number: 4,
          security_state: "quarantined",
        }),
        makePdfRecord({
          id: "doc-unverified",
          file_name: "cv-unverified.pdf",
          version_number: 5,
          integrity_verified_at: null,
        }),
        makePdfRecord({
          id: "doc-unreadable",
          file_name: "cv-unreadable.pdf",
          version_number: 6,
        }),
        makePdfRecord({
          id: "doc-failed",
          file_name: "cv-failed.pdf",
          version_number: 7,
        }),
        makePdfRecord({
          id: "doc-pending",
          file_name: "cv-pending.pdf",
          version_number: 8,
        }),
        makePdfRecord({
          id: "doc-running",
          file_name: "cv-running.pdf",
          version_number: 9,
        }),
      ];
      const statesById = {
        "doc-unreadable": "unreadable",
        "doc-failed": "failed",
        "doc-pending": "pending",
        "doc-running": "running",
        "doc-unverified": "complete",
      };
      session.client = () => ({
        GET: async (apiPath, options) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: sampleCandidate(),
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
            return {
              response: { ok: true, status: 200 },
              data: { max_bytes: 10_000_000, queue_size: 10 },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
            return {
              response: { ok: true, status: 200 },
              data: { items: badRecords, next_after: null },
            };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            const docId = options?.params?.path?.document_id;
            queriedExtractionIds.push(docId);
            if (docId === "doc-v2") {
              // Transient error must be ignored without marking the healthy CV broken.
              return {
                response: { ok: false, status: 503 },
                error: {
                  code: "PDF_EXTRACTION_UNAVAILABLE",
                  message: "Tạm bận.",
                },
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: { state: statesById[docId] ?? "complete" },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath, options) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/uploads") {
            uploadBodies.push(options?.body);
            if (!options?.body?.allow_duplicate) {
              return {
                response: { ok: false, status: 409 },
                error: {
                  code: "PDF_DUPLICATE_REVIEW",
                  message: "Hồ sơ đã có tài liệu trùng nội dung.",
                },
              };
            }
            return { response: { ok: true, status: 200 }, data: {} };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        PUT: async (apiPath) => {
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/uploads/{operation}/bytes"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: makePdfRecord({ id: "doc-dup-saved", version_number: 10 }),
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });

      const view = mount(
        () =>
          HarnessReact.createElement(
            HarnessPdfUploads,
            { session, progressIntervalMs: 1000 },
            HarnessReact.createElement(HarnessCandidatePdfs, {
              session,
              candidate: sampleCandidate(),
              canWrite: true,
            }),
          ),
        {},
      );
      try {
        await view.waitFor(
          () =>
            view.text().includes("Không đọc được chữ trong CV này.") &&
            view.text().includes("Chưa đọc được chữ trong CV này."),
        );
        const text = view.text();
        assert.ok(text.includes("2 trang · bản 2"));
        assert.ok(text.includes("Đã gỡ"));
        assert.ok(text.includes("Tệp này không còn mở được. Tải lại CV."));
        assert.ok(text.includes("Đang kiểm tra tệp, chưa mở được."));
        assert.ok(text.includes("Tệp chưa được kiểm tra."));
        assert.ok(text.includes("Không đọc được chữ trong CV này."));
        assert.ok(text.includes("Chưa đọc được chữ trong CV này."));
        assert.equal(text.includes("Đang cách ly"), false);
        // Non-viewable records are never queried for extraction status.
        assert.equal(queriedExtractionIds.includes("doc-removed"), false);
        assert.equal(queriedExtractionIds.includes("doc-invalid"), false);
        assert.equal(queriedExtractionIds.includes("doc-quarantined"), false);
        // Pending, running, and transient-error rows carry no problem line.
        const rowOf = (name) =>
          view.find((n) => n.type === "li" && n.text().includes(name));
        for (const cleanName of [
          "cv-ok-v2.pdf",
          "cv-pending.pdf",
          "cv-running.pdf",
        ]) {
          const rowText = rowOf(cleanName)?.text() ?? "";
          assert.equal(rowText.includes("Không đọc được"), false);
          assert.equal(rowText.includes("Chưa đọc được"), false);
        }

        // Upload duplicate -> "CV này đã có" + "Vẫn lưu tệp này" retries with allow_duplicate: true.
        view
          .find(
            (n) =>
              n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
          )
          .props.onChange({
            target: {
              files: [makeFakePdf("cv-trung.pdf")],
              value: "cv-trung.pdf",
            },
          });
        await view.waitFor(() => view.text().includes("CV này đã có"));
        const keepBtn = view.find(
          (n) => n.type === "button" && n.text().trim() === "Vẫn lưu tệp này",
        );
        assert.ok(keepBtn);
        keepBtn.props.onClick();
        await view.waitFor(() => view.text().includes("Đã đọc xong"));
        assert.deepEqual(
          uploadBodies.map((b) => b.allow_duplicate),
          [false, true],
        );
      } finally {
        view.unmount();
      }
    }
  } finally {
    harnessTiming.busyRetryMs = prevRetryMs;
  }
});

test("N4: optional archive/restore reasons default cleanly, withdraw stays required, and restore/success copy is concise", async () => {
  const {
    buildCandidateCommand: harnessBuildCommand,
    describeCandidateSuccess: harnessDescribeSuccess,
  } = loadTsxModule("apps/desktop/src/candidates/command-helpers.ts");
  const { describeRestore: harnessDescribeRestore } = loadTsxModule(
    "apps/desktop/src/restore-summary.ts",
  );
  const { CandidateEditorDialog: HarnessEditorDialog } = loadTsxModule(
    "apps/desktop/src/candidates/editor-dialog.tsx",
  );

  const { session } = makeSession();
  const metadata = sampleMetadata();
  const baseCandidate = sampleCandidate();
  const baseDraft = candidateDraft(baseCandidate, metadata);

  // Empty reason on archive/restore succeeds with DEFAULT_LIFECYCLE_REASON.
  for (const kind of ["archive", "restore"]) {
    const cmd = harnessBuildCommand({
      editor: { kind, base: baseCandidate },
      draft: baseDraft,
      reason: "   \n\t  ",
      session,
      authority: "auth-1",
      syntheticAttestation: false,
      constraints: metadata.constraints,
    });
    assert.equal(cmd.ok, true);
    assert.equal(cmd.operation.body.reason, "Nhân viên không ghi lý do.");
  }

  // Empty reason on withdraw is still refused.
  const emptyWithdraw = harnessBuildCommand({
    editor: { kind: "withdraw", base: baseCandidate },
    draft: baseDraft,
    reason: "   ",
    session,
    authority: "auth-1",
    syntheticAttestation: false,
    constraints: metadata.constraints,
  });
  assert.equal(emptyWithdraw.ok, false);
  assert.equal(emptyWithdraw.failure?.field, "reason");

  // Concise candidate success messages.
  assert.equal(
    harnessDescribeSuccess("create", { candidate: baseCandidate }),
    "Đã thêm ứng viên. Tiếp theo: tải CV lên.",
  );
  assert.equal(
    harnessDescribeSuccess("edit", { candidate: baseCandidate }),
    "Đã lưu thay đổi.",
  );
  assert.equal(
    harnessDescribeSuccess("archive", { candidate: baseCandidate }),
    "Đã gỡ khỏi danh sách.",
  );
  assert.equal(
    harnessDescribeSuccess("withdraw", { candidate: baseCandidate }),
    "Đã rút lại đồng ý.",
  );
  assert.equal(
    harnessDescribeSuccess("restore", { candidate: baseCandidate }),
    "Đã đưa lại vào danh sách.",
  );

  // Concise restore summaries (0 related, N positions, at least N applications, re-archived).
  assert.equal(
    harnessDescribeRestore(
      {
        archived_related_ids: [],
        archived_related_kind: "position",
        archived_related_has_more: false,
      },
      false,
    ),
    "Đã đưa lại vào danh sách.",
  );
  assert.equal(
    harnessDescribeRestore(
      {
        archived_related_ids: ["p1", "p2", "p3"],
        archived_related_kind: "position",
        archived_related_has_more: false,
      },
      false,
    ),
    "Đã đưa lại vào danh sách. Còn 3 vị trí vẫn đang lưu trữ.",
  );
  assert.equal(
    harnessDescribeRestore(
      {
        archived_related_ids: ["a1", "a2"],
        archived_related_kind: "application",
        archived_related_has_more: true,
      },
      false,
    ),
    "Đã đưa lại vào danh sách. Còn ít nhất 2 hồ sơ ứng tuyển vẫn đang lưu trữ.",
  );
  assert.equal(
    harnessDescribeRestore(
      {
        archived_related_ids: [],
        archived_related_kind: "application",
        archived_related_has_more: false,
      },
      true,
    ),
    "Đã khôi phục, nhưng sau đó mục này lại được lưu trữ.",
  );

  // CandidateEditorDialog labels and buttons for restore, withdraw, and conflict reload.
  const baseProps = {
    metadata,
    blocked: false,
    stale: false,
    conflict: true,
    draft: baseDraft,
    onDraftChange: noop,
    reason: "",
    onReasonChange: noop,
    syntheticAttestation: false,
    formBusy: false,
    pending: false,
    formFailure: null,
    policiesPending: false,
    onSubmit: noop,
    onPoliciesMore: noop,
    onReloadConflict: noop,
    onClose: noop,
  };
  const restoreView = mount(HarnessEditorDialog, {
    ...baseProps,
    editor: { kind: "restore", base: baseCandidate },
  });
  try {
    assert.ok(restoreView.text().includes("Lý do (không bắt buộc)"));
    const area = restoreView.find((n) => n.type === "textarea");
    assert.equal(area?.props["aria-required"], undefined);
    const submitBtn = restoreView.find(
      (n) => n.type === "button" && n.props.type === "submit",
    );
    assert.equal(submitBtn?.text().trim(), "Đưa lại vào danh sách");
    assert.equal(submitBtn?.props.disabled, false);
    assert.ok(
      restoreView.find(
        (n) => n.type === "button" && n.text().trim() === "Tải lại",
      ),
    );
  } finally {
    restoreView.unmount();
  }

  const withdrawView = mount(HarnessEditorDialog, {
    ...baseProps,
    editor: { kind: "withdraw", base: baseCandidate },
  });
  try {
    assert.ok(withdrawView.text().includes("Lý do thao tác"));
    const area = withdrawView.find((n) => n.type === "textarea");
    assert.equal(area?.props["aria-required"], "true");
    const submitBtn = withdrawView.find(
      (n) => n.type === "button" && n.props.type === "submit",
    );
    assert.equal(submitBtn?.text().trim(), "Rút lại đồng ý vĩnh viễn");
    assert.equal(submitBtn?.props.disabled, true);
  } finally {
    withdrawView.unmount();
  }
});

test("Lỗi 2, 3, 4, 5, 6: unreadable/server-reason reading, viewer reload without false red state, long reading timeout, revision bump retry, and live PdfFacts reading state", async () => {
  const { CandidatePdfs: HarnessCandidatePdfs } = loadTsxModule(
    "apps/desktop/src/documents/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );
  const { PDF_UNREADABLE_MESSAGE } = loadTsxModule(
    "apps/desktop/src/documents/facts.tsx",
  );
  const { PDF_READING_TIMEOUT_MS } = loadTsxModule(
    "apps/desktop/src/documents/timeouts.ts",
  );
  const { MemorySessionState: HarnessSessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );

  const makePdfRecord = (overrides = {}) => ({
    id: "doc-fix-1",
    document_id: "doc-fix-1",
    revision: 1,
    state: "finalized",
    byte_count: 16,
    content_digest: "b".repeat(64),
    integrity_verified_at: "2026-12-20T09:00:00Z",
    security_state: "not_required",
    parser_state: "pending",
    removed_at: null,
    invalidated_at: null,
    file_name: "cv-scan.pdf",
    page_count: 1,
    version_number: 1,
    ...overrides,
  });

  const makeFakePdf = (name = "cv-scan.pdf") => {
    const bytes = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
    return new File([bytes], name, { type: "application/pdf" });
  };

  // Ensure window timers/document exist for PdfViewer inside this test file.
  const prevWinSetTimeout = window.setTimeout;
  const prevWinClearTimeout = window.clearTimeout;
  const prevWinDocument = window.document;
  window.setTimeout = globalThis.setTimeout.bind(globalThis);
  window.clearTimeout = globalThis.clearTimeout.bind(globalThis);
  window.document ??= { getElementById: () => null };

  try {
    // Lỗi 2: unreadable CV shows PDF_UNREADABLE_MESSAGE with no Đọc lại button; server refusal preserves reason.
    {
      const { session } = makeSession();
      const records = [];
      let nextMode = "unreadable";
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}")
            return {
              response: { ok: true, status: 200 },
              data: sampleCandidate(),
            };
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits")
            return {
              response: { ok: true, status: 200 },
              data: { max_bytes: 10_000_000, queue_size: 10 },
            };
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs")
            return {
              response: { ok: true, status: 200 },
              data: { items: [...records], next_after: null },
            };
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: {
                state: nextMode === "unreadable" ? "unreadable" : "failed",
              },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/uploads")
            return { response: { ok: true, status: 200 }, data: {} };
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            if (nextMode === "unreadable")
              return {
                response: { ok: true, status: 200 },
                data: { state: "unreadable" },
              };
            return {
              response: { ok: false, status: 403 },
              error: {
                code: "CANDIDATE_ACCESS_DENIED",
                message: "Quyền hoặc đồng ý đã hết hiệu lực.",
              },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        PUT: async (apiPath) => {
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/uploads/{operation}/bytes"
          ) {
            const saved = makePdfRecord({ id: `doc-${nextMode}` });
            records.push(saved);
            return { response: { ok: true, status: 200 }, data: saved };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });

      const view = mount(
        () =>
          HarnessReact.createElement(
            HarnessPdfUploads,
            { session, progressIntervalMs: 1000 },
            HarnessReact.createElement(HarnessCandidatePdfs, {
              session,
              candidate: sampleCandidate(),
              canWrite: true,
            }),
          ),
        {},
      );
      try {
        await view.waitFor(
          () =>
            view.find(
              (n) =>
                n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
            ) !== null,
        );
        view
          .find(
            (n) =>
              n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
          )
          .props.onChange({
            target: { files: [makeFakePdf("scan.pdf")], value: "scan.pdf" },
          });
        await view.waitFor(() => view.text().includes(PDF_UNREADABLE_MESSAGE));
        assert.equal(
          view.find(
            (n) => n.type === "button" && n.text().trim() === "Đọc lại",
          ),
          null,
          "unreadable CV must not show Đọc lại",
        );

        nextMode = "denied";
        view
          .find(
            (n) =>
              n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
          )
          .props.onChange({
            target: { files: [makeFakePdf("denied.pdf")], value: "denied.pdf" },
          });
        await view.waitFor(() =>
          view
            .text()
            .includes(
              "Đã lưu CV nhưng chưa đọc được. Quyền hoặc đồng ý đã hết hiệu lực.",
            ),
        );
      } finally {
        view.unmount();
      }
    }

    // Lỗi 3: preview failure never marks a healthy row broken; closing viewer calls reload() to reflect real invalidation.
    {
      const { session } = makeSession();
      let listCalls = 0;
      let invalidated = false;
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits")
            return {
              response: { ok: true, status: 200 },
              data: { max_bytes: 10_000_000, queue_size: 10 },
            };
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
            listCalls += 1;
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [
                  makePdfRecord({
                    id: "doc-preview-1",
                    file_name: "cv-healthy.pdf",
                    invalidated_at: invalidated ? "2026-12-20T10:00:00Z" : null,
                  }),
                ],
                next_after: null,
              },
            };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/content"
          ) {
            return {
              response: { ok: false, status: 503, headers: new Headers() },
              error: { code: "PDF_UPLOAD_BUSY", message: "Hệ thống đang bận." },
            };
          }
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: {
                document_id: "doc-preview-1",
                version_number: 1,
                facts: [],
              },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });

      const view = mount(
        () =>
          HarnessReact.createElement(
            HarnessPdfUploads,
            { session, progressIntervalMs: 1000 },
            HarnessReact.createElement(HarnessCandidatePdfs, {
              session,
              candidate: sampleCandidate(),
              canWrite: true,
            }),
          ),
        {},
      );
      try {
        await view.waitFor(
          () =>
            view.find(
              (n) => n.type === "button" && n.text().includes("Xem CV"),
            ) !== null,
        );
        view
          .find((n) => n.type === "button" && n.text().includes("Xem CV"))
          .props.onClick();
        await view.waitFor(() => view.text().includes("Hệ thống đang bận."));

        const beforeClose = listCalls;
        view
          .find(
            (n) =>
              n.type === "button" && n.props["aria-label"] === "Đóng hộp thoại",
          )
          .props.onClick();
        await view.flush();
        await view.waitFor(
          () =>
            listCalls > beforeClose &&
            !view.find(
              (n) => n.type === "button" && n.text().trim() === "Tải lại",
            ).props.disabled,
        );
        assert.equal(
          view.text().includes("Tệp này không còn mở được. Tải lại CV."),
          false,
          "temporary preview error must not mark a healthy CV broken",
        );

        // Now server marks the PDF invalidated; opening and closing reloads and shows the row warning.
        view
          .find((n) => n.type === "button" && n.text().includes("Xem CV"))
          .props.onClick();
        await view.waitFor(
          () => view.find((n) => n.props?.role === "dialog") !== null,
        );
        invalidated = true;
        view
          .find(
            (n) =>
              n.type === "button" && n.props["aria-label"] === "Đóng hộp thoại",
          )
          .props.onClick();
        await view.waitFor(() =>
          view.text().includes("Tệp này không còn mở được. Tải lại CV."),
        );
      } finally {
        view.unmount();
      }
    }

    // Lỗi 4: reading timeout exceeds the control timeout (PDF_READING_TIMEOUT_MS = 120s > 70s) and slow reads still finish as "Đã đọc xong".
    {
      assert.ok(
        PDF_READING_TIMEOUT_MS >= 120_000,
        "PDF_READING_TIMEOUT_MS must cover slot wait + worker_task_timeout_ms",
      );
      const identity = {
        instance_id: "00000000-0000-4000-8000-000000000001",
        tenant_id: "00000000-0000-4000-8000-000000000002",
        user_id: "00000000-0000-4000-8000-000000000003",
        session_id: "00000000-0000-4000-8000-000000000004",
        login_name: "recruiter.anh",
        display_name: "Nguyễn Minh Anh",
        role: "recruiter",
        expires_at: "2099-01-01T00:00:00Z",
      };
      const session = new HarnessSessionState({
        instanceId: identity.instance_id,
        realmKey: TEST_CONFIG.realm_key,
        mode: "standalone",
        origin: "http://127.0.0.1:1",
        timeoutMs: 80,
      });
      session.accept(session.ticket(), { token: "synthetic-token", identity });

      const prevFetch = globalThis.fetch;
      const records = [];
      let slowReadCompleted = false;
      globalThis.fetch = async (input, init) => {
        const reqUrl = input instanceof Request ? input.url : String(input);
        const method =
          init?.method ?? (input instanceof Request ? input.method : "GET");
        const pathname = new URL(reqUrl).pathname;
        const json = (body, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { "Content-Type": "application/json" },
          });
        if (method === "GET" && pathname === "/staff/v1/candidates/cand-1")
          return json(sampleCandidate());
        if (
          method === "GET" &&
          pathname === "/staff/v1/candidates/cand-1/pdfs/limits"
        )
          return json({ max_bytes: 10_000_000, queue_size: 10 });
        if (method === "GET" && pathname === "/staff/v1/candidates/cand-1/pdfs")
          return json({ items: [...records], next_after: null });
        if (method === "GET" && pathname.endsWith("/extraction"))
          return json({ state: slowReadCompleted ? "complete" : "pending" });
        if (method === "GET" && pathname.endsWith("/progress"))
          return json({ received_bytes: 0 });
        if (
          method === "POST" &&
          pathname === "/staff/v1/candidates/cand-1/pdfs/uploads"
        )
          return json({});
        if (method === "PUT" && pathname.endsWith("/bytes")) {
          const saved = makePdfRecord({ id: "doc-slow-1" });
          records.splice(0, records.length, saved);
          return json(saved);
        }
        if (method === "POST" && pathname.endsWith("/extraction")) {
          // Wait 200ms (> 80ms control timeout) while respecting init.signal so old 10s/80ms timeout aborts and fails.
          await new Promise((resolve, reject) => {
            const sig = init?.signal;
            if (sig?.aborted) {
              reject(sig.reason);
              return;
            }
            const onAbort = () => {
              clearTimeout(timer);
              reject(sig.reason);
            };
            const timer = setTimeout(() => {
              sig?.removeEventListener("abort", onAbort);
              resolve();
            }, 200);
            sig?.addEventListener("abort", onAbort, { once: true });
          });
          slowReadCompleted = true;
          return json({ state: "complete" });
        }
        return json({}, 404);
      };

      const view = mount(
        () =>
          HarnessReact.createElement(
            HarnessPdfUploads,
            { session, progressIntervalMs: 1000 },
            HarnessReact.createElement(HarnessCandidatePdfs, {
              session,
              candidate: sampleCandidate(),
              canWrite: true,
            }),
          ),
        {},
      );
      try {
        await view.waitFor(
          () =>
            view.find(
              (n) =>
                n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
            ) !== null,
        );
        view
          .find(
            (n) =>
              n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
          )
          .props.onChange({
            target: { files: [makeFakePdf("slow.pdf")], value: "slow.pdf" },
          });
        await view.waitFor(() => view.text().includes("Đã đọc xong"), 2000);
        assert.equal(slowReadCompleted, true);
      } finally {
        view.unmount();
        session.clear();
        globalThis.fetch = prevFetch;
      }
    }

    // Lỗi 5: after candidate revision bumps, Đọc lại stays visible and reads using the new revision.
    {
      const { session } = makeSession();
      const records = [];
      let currentRevision = 1;
      const extractionRevisions = [];
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}")
            return {
              response: { ok: true, status: 200 },
              data: sampleCandidate({ revision: currentRevision }),
            };
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits")
            return {
              response: { ok: true, status: 200 },
              data: { max_bytes: 10_000_000, queue_size: 10 },
            };
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs")
            return {
              response: { ok: true, status: 200 },
              data: { items: [...records], next_after: null },
            };
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: {
                state: extractionRevisions.length >= 2 ? "complete" : "failed",
              },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath, options) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/uploads")
            return { response: { ok: true, status: 200 }, data: {} };
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            extractionRevisions.push(options?.params?.query?.revision);
            return {
              response: { ok: true, status: 200 },
              data: {
                state: extractionRevisions.length === 1 ? "failed" : "complete",
              },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        PUT: async (apiPath) => {
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/uploads/{operation}/bytes"
          ) {
            const saved = makePdfRecord({ id: "doc-rev-1" });
            records.splice(0, records.length, saved);
            return { response: { ok: true, status: 200 }, data: saved };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });

      function RevisionHost({ revision }) {
        return HarnessReact.createElement(
          HarnessPdfUploads,
          { session, progressIntervalMs: 1000 },
          HarnessReact.createElement(HarnessCandidatePdfs, {
            key: revision,
            session,
            candidate: sampleCandidate({ revision }),
            canWrite: true,
          }),
        );
      }
      const view = mount(RevisionHost, { revision: 1 });
      try {
        await view.waitFor(
          () =>
            view.find(
              (n) =>
                n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
            ) !== null,
        );
        view
          .find(
            (n) =>
              n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
          )
          .props.onChange({
            target: { files: [makeFakePdf("rev.pdf")], value: "rev.pdf" },
          });
        await view.waitFor(() =>
          view.text().includes("Đã lưu CV nhưng chưa đọc được. Bấm Đọc lại."),
        );

        // Candidate revision changes (e.g., consent renewed).
        currentRevision = 2;
        view.rerender({ revision: 2 });
        await view.flush();

        const retryBtn = view.find(
          (n) => n.type === "button" && n.text().trim() === "Đọc lại",
        );
        assert.ok(
          retryBtn,
          "Đọc lại must remain visible after revision changes",
        );
        retryBtn.props.onClick();
        await view.waitFor(() => view.text().includes("Đã đọc xong"));
        assert.deepEqual(extractionRevisions, [1, 2]);
      } finally {
        view.unmount();
      }
    }

    // Lỗi 6: PdfFacts inside viewer shows "Đang đọc CV…" while queue reads, and reloads automatically once reading ends.
    {
      const { session } = makeSession();
      const records = [];
      let releaseExtraction;
      const extractionGate = new Promise((resolve) => {
        releaseExtraction = resolve;
      });
      let extracted = false;
      let factsCalls = 0;
      session.client = () => ({
        GET: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}")
            return {
              response: { ok: true, status: 200 },
              data: sampleCandidate(),
            };
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits")
            return {
              response: { ok: true, status: 200 },
              data: { max_bytes: 10_000_000, queue_size: 10 },
            };
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs")
            return {
              response: { ok: true, status: 200 },
              data: { items: [...records], next_after: null },
            };
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            return {
              response: { ok: true, status: 200 },
              data: { state: extracted ? "complete" : "running" },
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
            factsCalls += 1;
            if (!extracted) {
              return {
                response: { ok: false, status: 409 },
                error: {
                  code: "FACT_EXTRACTION_REQUIRED",
                  message: "CV chưa được đọc.",
                },
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                document_id: "doc-live-1",
                version_number: 1,
                facts: [
                  {
                    item: 1,
                    assertion: {
                      kind: "skill",
                      alias: "Python",
                      quote: "5 năm Python",
                      polarity: "asserted",
                      locator: { page: 1 },
                    },
                    history: [],
                  },
                ],
              },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        POST: async (apiPath) => {
          if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/uploads")
            return { response: { ok: true, status: 200 }, data: {} };
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
          ) {
            await extractionGate;
            extracted = true;
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        PUT: async (apiPath) => {
          if (
            apiPath ===
            "/staff/v1/candidates/{candidate_id}/pdfs/uploads/{operation}/bytes"
          ) {
            const saved = makePdfRecord({
              id: "doc-live-1",
              file_name: "cv-live.pdf",
            });
            records.splice(0, records.length, saved);
            return { response: { ok: true, status: 200 }, data: saved };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });

      const view = mount(
        () =>
          HarnessReact.createElement(
            HarnessPdfUploads,
            { session, progressIntervalMs: 1000 },
            HarnessReact.createElement(HarnessCandidatePdfs, {
              session,
              candidate: sampleCandidate(),
              canWrite: true,
            }),
          ),
        {},
      );
      try {
        await view.waitFor(
          () =>
            view.find(
              (n) =>
                n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
            ) !== null,
        );
        view
          .find(
            (n) =>
              n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
          )
          .props.onChange({
            target: {
              files: [makeFakePdf("cv-live.pdf")],
              value: "cv-live.pdf",
            },
          });
        await view.waitFor(
          () =>
            view.text().includes("Đang đọc CV") &&
            view.find(
              (n) => n.type === "button" && n.text().includes("Xem CV"),
            ) !== null,
        );

        view
          .find((n) => n.type === "button" && n.text().includes("Xem CV"))
          .props.onClick();
        await view.waitFor(() => {
          const aside = view.find(
            (n) =>
              n.type === "aside" &&
              n.props["aria-label"] === "Thông tin trong CV",
          );
          return aside !== null && aside.text().includes("Đang đọc CV…");
        });
        const aside = view.find(
          (n) =>
            n.type === "aside" &&
            n.props["aria-label"] === "Thông tin trong CV",
        );
        assert.equal(aside.text().includes("CV này chưa được đọc."), false);
        assert.equal(
          view.find((n) => n.type === "button" && n.text().trim() === "Đọc CV"),
          null,
        );
        assert.equal(factsCalls, 0);

        releaseExtraction();
        await view.waitFor(() => view.text().includes("5 năm Python"));
        assert.equal(factsCalls, 1);
      } finally {
        releaseExtraction();
        view.unmount();
      }
    }
  } finally {
    window.setTimeout = prevWinSetTimeout;
    window.clearTimeout = prevWinClearTimeout;
    window.document = prevWinDocument;
  }
});

test("Lỗi 12: candidate create dialog stays retryable after 503 with Kiểm tra lại and resends the same Idempotency-Key", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { CandidateRequestError: HarnessCandidateError } = loadTsxModule(
    "apps/desktop/src/candidates/client.ts",
  );
  const { CandidateForm: HarnessCandidateForm } = loadTsxModule(
    "apps/desktop/src/candidates/form.tsx",
  );
  const { candidateCommands } = loadTsxModule(
    "apps/desktop/src/candidates/commands.ts",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );
  const { MemorySessionState: HarnessSessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );

  // Disabled form that is not pending never claims "Đang lưu…".
  const blockedForm = mount(HarnessCandidateForm, {
    draft: candidateDraft(null, sampleMetadata()),
    onChange: noop,
    metadata: sampleMetadata(),
    editing: false,
    syntheticAttestation: false,
    busy: true,
    pending: false,
    failure: null,
    onSubmit: noop,
    onClose: noop,
    onPoliciesMore: noop,
    policiesPending: false,
  });
  try {
    const submit = blockedForm.find(
      (n) => n.type === "button" && n.props.type === "submit",
    );
    assert.equal(submit?.props.disabled, true);
    assert.equal(submit?.text().trim(), "Lưu ứng viên");
  } finally {
    blockedForm.unmount();
  }

  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "recruiter.anh",
    display_name: "Nguyễn Minh Anh",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = new HarnessSessionState({
    instanceId: identity.instance_id,
    realmKey: TEST_CONFIG.realm_key,
    mode: "standalone",
    origin: TEST_CONFIG.api_origin,
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), { token: "synthetic-token", identity });
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity,
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const metadata = sampleMetadata();
  const createdCandidate = sampleCandidate({
    id: "cand-created-503",
    display_name: "Nguyễn Văn B",
    email: "b@example.com",
  });
  const createCalls = [];
  const client = {
    metadata: async () => metadata,
    list: async () => ({
      constraints: metadata.constraints,
      items: [],
      next_after: null,
      limit: 10,
    }),
    get: async () => createdCandidate,
    history: async () => ({ items: [], next_after_revision: null, limit: 10 }),
    duplicates: async () => ({
      items: [],
      limit: 10,
      automatic_merge: false,
    }),
    create: async (body, key) => {
      createCalls.push({ body, key });
      if (createCalls.length === 1) {
        throw new HarnessCandidateError(503, {
          code: "DATABASE_UNAVAILABLE",
          message:
            "Chưa biết đã lưu được chưa. Hãy gửi lại; ứng dụng không lưu trùng.",
          field: null,
          action: "retry_same_command",
          errors: [],
        });
      }
      return { candidate: createdCandidate, replayed: false };
    },
    edit: async () => {
      throw new Error("unexpected");
    },
    archive: async () => {
      throw new Error("unexpected");
    },
    restore: async () => {
      throw new Error("unexpected");
    },
    withdraw: async () => {
      throw new Error("unexpected");
    },
    renew: async () => {
      throw new Error("unexpected");
    },
  };
  const selectedIds = [];
  const access = {
    configuration: TEST_CONFIG,
    session,
    policiesPending: false,
    snapshot: () =>
      Object.freeze({
        state: "active",
        message: "",
        pending: false,
        identity,
      }),
    subscribe: () => noop,
  };

  const view = mount(
    () =>
      HarnessReact.createElement(
        HarnessPdfUploads,
        { session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session,
          client,
          access,
          selectedId: null,
          onSelect: (id) => {
            selectedIds.push(id);
          },
          onOpenPositions: noop,
          blocked: false,
        }),
      ),
    {},
  );
  try {
    await view.waitFor(() => {
      const addBtn = view.find(
        (n) => n.type === "button" && n.text().includes("Thêm ứng viên"),
      );
      return addBtn !== null && !addBtn.props.disabled;
    });
    view
      .find((n) => n.type === "button" && n.text().includes("Thêm ứng viên"))
      .props.onClick();
    await view.waitFor(
      () => view.find((n) => n.props?.role === "dialog") !== null,
    );

    const dialog = () => view.find((n) => n.props?.role === "dialog");
    const findIn = (node, pred) => {
      if (!node || typeof node !== "object") return null;
      if (pred(node)) return node;
      for (const child of node.children ?? []) {
        const hit = findIn(child, pred);
        if (hit) return hit;
      }
      return null;
    };
    const findAllIn = (node, pred, out = []) => {
      if (!node || typeof node !== "object") return out;
      if (pred(node)) out.push(node);
      for (const child of node.children ?? []) findAllIn(child, pred, out);
      return out;
    };
    const candidateForm = () =>
      findIn(
        dialog(),
        (n) =>
          n.type === "form" && n.props["aria-label"] === "Thông tin ứng viên",
      );
    // Flush after each change because CandidateForm updates draft from the current render.
    findIn(
      dialog(),
      (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
    ).props.onChange({ target: { value: "Nguyễn Văn B" } });
    await view.flush();
    findIn(
      dialog(),
      (n) => n.type === "input" && n.props["aria-label"] === "Email",
    ).props.onChange({ target: { value: "b@example.com" } });
    await view.flush();
    findIn(
      dialog(),
      (n) =>
        n.props?.role === "option" &&
        n.props["data-value"] === "candidate_provided",
    ).props.onClick();
    await view.flush();
    findIn(
      dialog(),
      (n) =>
        n.type === "textarea" &&
        n.props["aria-label"] === "Ghi rõ thêm về nguồn",
    ).props.onChange({ target: { value: "Ứng viên gửi qua email" } });
    await view.flush();
    const boxCount = findAllIn(
      dialog(),
      (n) => n.props?.role === "checkbox",
    ).length;
    for (let i = 0; i < boxCount; i += 1) {
      findAllIn(dialog(), (n) => n.props?.role === "checkbox")[
        i
      ].props.onClick();
      await view.flush();
    }

    // First submit hits 503 -> dialog stays open with enabled "Kiểm tra lại" submit button.
    candidateForm().props.onSubmit({ preventDefault() {} });
    await view.waitFor(() =>
      (dialog()?.text() ?? "").includes(
        "Chưa biết đã lưu được chưa. Hãy gửi lại; ứng dụng không lưu trùng.",
      ),
    );
    assert.equal(createCalls.length, 1);

    const retrySubmit = findIn(
      dialog(),
      (n) => n.type === "button" && n.props.type === "submit",
    );
    assert.ok(retrySubmit);
    assert.equal(retrySubmit.props.disabled, false);
    assert.equal(retrySubmit.text().trim(), "Kiểm tra lại");

    // Resend directly from the dialog -> exact same Idempotency-Key and body, succeeds and closes dialog.
    candidateForm().props.onSubmit({ preventDefault() {} });
    await view.waitFor(() => dialog() === null);
    assert.equal(createCalls.length, 2);
    assert.equal(createCalls[1].key, createCalls[0].key);
    assert.deepEqual(createCalls[1].body, createCalls[0].body);
    assert.deepEqual(selectedIds, ["cand-created-503"]);
  } finally {
    candidateCommands.purge(session);
    view.unmount();
    session.clear();
  }
});

test("an empty contact is not a hidden one", () => {
  assert.equal(consentLabels.active, "Đang có hiệu lực");
  assert.equal(consentLabels.expired, "Đã hết hạn");
  assert.equal(consentLabels.withdrawn, "Đã rút lại");

  assert.equal(contactText(null, "active", "phone"), "Chưa có số điện thoại");
  assert.equal(contactText("", "active", "phone"), "Chưa có số điện thoại");
  assert.equal(contactText(null, "active", "email"), "Chưa có email");
  assert.equal(contactText("", "active", "email"), "Chưa có email");
  assert.equal(contactText(null, "expired", "phone"), "Không hiển thị");
  assert.equal(contactText(null, "withdrawn", "email"), "Không hiển thị");
  assert.equal(
    contactText("bao@example.com", "active", "email"),
    "bao@example.com",
  );
  assert.equal(contactText("0901234567", "active", "phone"), "0901234567");

  const activeNoContact = sampleCandidate({
    email: null,
    phone: null,
    consent_status: "active",
  });
  const listHtml = render(
    h(CandidateListView, {
      search: "",
      onSearchChange: noop,
      query: { text: "", archived: false, after: null, before: [] },
      onQueryChange: noop,
      metadata: sampleMetadata(),
      loading: false,
      page: { items: [activeNoContact], next_after: null },
      selectedId: null,
      onSelect: noop,
    }),
  );
  assert.ok(listHtml.includes("Chưa có email"));
  assert.ok(listHtml.includes("Chưa có số điện thoại"));
  assert.equal(listHtml.includes("Không hiển thị"), false);

  const detailHtml = render(
    h(CandidateDetail, {
      record: activeNoContact,
      history: null,
      duplicates: null,
      onEdit: noop,
      onAction: noop,
      onSelect: noop,
      onHistoryMore: noop,
      disabled: false,
    }),
  );
  assert.ok(detailHtml.includes("Chưa có email"));
  assert.ok(detailHtml.includes("Chưa có số điện thoại"));
  assert.equal(detailHtml.includes("Không hiển thị"), false);
});

test("only a live consent counts down", () => {
  const futureExpiry = new Date(
    Date.now() + 5.5 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const metadata = sampleMetadata();
  const activeRecord = sampleCandidate({
    id: "11111111-1111-4111-8111-111111111111",
    consent_status: "active",
    consent_expires_at: futureExpiry,
  });
  const expiredRecord = sampleCandidate({
    id: "22222222-2222-4222-8222-222222222222",
    display_name: null,
    email: null,
    phone: null,
    consent_status: "expired",
    consent_expires_at: futureExpiry,
  });
  const withdrawnRecord = sampleCandidate({
    id: "33333333-3333-4333-8333-333333333333",
    display_name: null,
    email: null,
    phone: null,
    consent_status: "withdrawn",
    consent_expires_at: futureExpiry,
  });

  const renderList = (items) =>
    render(
      h(CandidateListView, {
        search: "",
        onSearchChange: noop,
        query: { text: "", archived: false, after: null, before: [] },
        onQueryChange: noop,
        metadata,
        loading: false,
        page: { items, next_after: null },
        selectedId: null,
        onSelect: noop,
      }),
    );

  const activeListHtml = renderList([activeRecord]);
  assert.ok(activeListHtml.includes("Đang có hiệu lực"));
  assert.ok(activeListHtml.includes("Đồng ý còn 5 ngày"));
  assert.equal(activeListHtml.includes("Trong danh sách"), false);

  const expiredListHtml = renderList([expiredRecord]);
  assert.ok(expiredListHtml.includes("Đã hết hạn"));
  assert.ok(expiredListHtml.includes("Hồ sơ #"));
  assert.equal(expiredListHtml.includes("Đồng ý còn"), false);

  const withdrawnListHtml = renderList([withdrawnRecord]);
  assert.ok(withdrawnListHtml.includes("Đã rút lại"));
  assert.equal(withdrawnListHtml.includes("Đồng ý còn"), false);

  const renderDetail = (record) =>
    render(
      h(CandidateDetail, {
        record,
        history: null,
        duplicates: null,
        onEdit: noop,
        onAction: noop,
        onSelect: noop,
        onHistoryMore: noop,
        disabled: false,
      }),
    );

  assert.ok(renderDetail(activeRecord).includes("Đồng ý còn"));
  assert.equal(renderDetail(expiredRecord).includes("Đồng ý còn"), false);
  assert.equal(renderDetail(withdrawnRecord).includes("Đồng ý còn"), false);
});

test("renewal end follows the policy and the pins", () => {
  const now = Date.parse("2026-12-24T09:00:00+07:00");
  const DAY_MS = 24 * 60 * 60 * 1000;
  const MINUTE_MS = 60 * 1000;

  const baseRecord = sampleCandidate({
    consent_expires_at: "2026-12-25T09:00:00+07:00",
    consent_max_seconds: 604800,
    policy_pins: [
      {
        id: "pol-source",
        kind: "source",
        version: "v1",
        owner_role: "agency-admin",
        expires_at: "2099-01-01T00:00:00+07:00",
      },
    ],
  });

  const sevenDaysLater = now + 604800 * 1000;
  assert.equal(latestConsentEnd(baseRecord, now), sevenDaysLater);

  const suggested = suggestedRenewalEnd(baseRecord, now);
  assert.ok(suggested.length > 0);
  assert.equal(
    Date.parse(suggested),
    Math.floor((sevenDaysLater - 5 * MINUTE_MS) / MINUTE_MS) * MINUTE_MS,
  );

  // Flooring down to the minute when `now` has non-zero seconds.
  const nowWithSeconds = now + 37_000;
  const flooredExpected =
    Math.floor((nowWithSeconds + 604800 * 1000 - 5 * MINUTE_MS) / MINUTE_MS) *
    MINUTE_MS;
  assert.equal(
    Date.parse(suggestedRenewalEnd(baseRecord, nowWithSeconds)),
    flooredExpected,
  );

  // A pin expiring sooner caps the latest allowed end.
  const twoDaysPin = new Date(now + 2 * DAY_MS).toISOString();
  const pinnedRecord = {
    ...baseRecord,
    policy_pins: [
      ...baseRecord.policy_pins,
      {
        id: "pol-consent",
        kind: "consent",
        version: "v1",
        owner_role: "agency-admin",
        expires_at: twoDaysPin,
      },
    ],
  };
  assert.equal(latestConsentEnd(pinnedRecord, now), Date.parse(twoDaysPin));

  // Missing consent_max_seconds yields null limit and empty suggestion.
  const noMaxRecord = { ...baseRecord, consent_max_seconds: null };
  assert.equal(latestConsentEnd(noMaxRecord, now), null);
  assert.equal(suggestedRenewalEnd(noMaxRecord, now), "");

  // Validation messages for boundary timestamps.
  assert.equal(
    renewalEndProblem(baseRecord, baseRecord.consent_expires_at, now),
    "Chọn thời điểm muộn hơn hạn hiện tại.",
  );
  assert.equal(
    renewalEndProblem(
      baseRecord,
      new Date(sevenDaysLater + MINUTE_MS).toISOString(),
      now,
    ),
    "Hạn mới vượt thời hạn tối đa của chính sách.",
  );
  assert.equal(
    renewalEndProblem(
      baseRecord,
      new Date(now + 3 * DAY_MS).toISOString(),
      now,
    ),
    null,
  );

  // Near policy ceiling (< 5 min left): suggestion is empty rather than <= current expiry.
  const nearMaxRecord = {
    ...baseRecord,
    consent_expires_at: new Date(sevenDaysLater - 2 * MINUTE_MS).toISOString(),
  };
  assert.equal(suggestedRenewalEnd(nearMaxRecord, now), "");

  // Near policy pin ceiling (< 5 min left): suggestion is empty.
  const nearPinRecord = {
    ...pinnedRecord,
    consent_expires_at: new Date(
      Date.parse(twoDaysPin) - 2 * MINUTE_MS,
    ).toISOString(),
  };
  assert.equal(suggestedRenewalEnd(nearPinRecord, now), "");

  // Already renewed to the suggested minute: reopening in the same minute suggests empty.
  const alreadySuggestedRecord = {
    ...baseRecord,
    consent_expires_at: suggested,
  };
  assert.equal(suggestedRenewalEnd(alreadySuggestedRecord, now), "");
  assert.equal(suggestedRenewalEnd(alreadySuggestedRecord, now + 30_000), "");

  // Invariant: whenever a renewal end is suggested, renewalEndProblem accepts it.
  for (const candidate of [
    baseRecord,
    pinnedRecord,
    noMaxRecord,
    nearMaxRecord,
    nearPinRecord,
    alreadySuggestedRecord,
  ]) {
    const pick = suggestedRenewalEnd(candidate, now);
    if (pick !== "") {
      assert.equal(renewalEndProblem(candidate, pick, now), null);
    }
  }
});

test("buildCandidateCommand renews", () => {
  const { session } = makeSession();
  const metadata = sampleMetadata();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const validEnd = new Date(Date.now() + 4 * DAY_MS).toISOString();
  const activeBase = sampleCandidate({
    revision: 3,
    consent_status: "active",
    consent_expires_at: new Date(Date.now() + DAY_MS).toISOString(),
    consent_max_seconds: 604800,
    policy_pins: [
      {
        id: "pol-source",
        kind: "source",
        version: "v1",
        owner_role: "agency-admin",
        expires_at: "2099-01-01T00:00:00+07:00",
      },
    ],
  });
  const expiredBase = {
    ...activeBase,
    display_name: null,
    email: null,
    phone: null,
    consent_status: "expired",
    consent_expires_at: new Date(Date.now() - DAY_MS).toISOString(),
  };
  const baseDraft = {
    ...candidateDraft(activeBase, metadata),
    consent_expires_at: validEnd,
  };

  // Active record without confirmation checkbox.
  const unconfirmed = buildCandidateCommand({
    editor: { kind: "renew", base: activeBase },
    draft: { ...baseDraft, consent_confirmed: false },
    reason: "Trả lời email",
    session,
    authority: "auth-1",
    constraints: metadata.constraints,
  });
  assert.equal(unconfirmed.ok, false);
  assert.equal(unconfirmed.failure?.field, "consent_confirmed");
  assert.deepEqual(
    unconfirmed.failure?.errors?.map((e) => e.field),
    ["consent_confirmed"],
  );

  // Expired record missing contact, reason and checkbox reports all three field errors.
  const expiredMissing = buildCandidateCommand({
    editor: { kind: "renew", base: expiredBase },
    draft: { ...baseDraft, consent_confirmed: false, renewal_contact: "   " },
    reason: "  \n ",
    session,
    authority: "auth-1",
    constraints: metadata.constraints,
  });
  assert.equal(expiredMissing.ok, false);
  assert.equal(expiredMissing.failure?.field, null);
  assert.deepEqual(
    expiredMissing.failure?.errors?.map((e) => e.field),
    ["contact", "reason", "consent_confirmed"],
  );

  // Valid active renewal produces exact wire body with contact: null.
  const activeRenew = buildCandidateCommand({
    editor: { kind: "renew", base: activeBase },
    draft: {
      ...baseDraft,
      consent_confirmed: true,
      renewal_contact: "ignored@example.com",
    },
    reason: "  Trả lời\n email  ",
    session,
    authority: "auth-1",
    syntheticAttestation: false,
    constraints: metadata.constraints,
  });
  assert.equal(activeRenew.ok, true);
  assert.equal(activeRenew.operation.kind, "renew");
  assert.equal(activeRenew.operation.id, activeBase.id);
  assert.deepEqual(activeRenew.operation.body, {
    expected_revision: 3,
    reason: "Trả lời email",
    consent_expires_at: validEnd,
    consent_confirmed: true,
    contact: null,
  });

  // Valid expired renewal trims/normalizes contact.
  const expiredRenew = buildCandidateCommand({
    editor: { kind: "renew", base: expiredBase },
    draft: {
      ...baseDraft,
      consent_confirmed: true,
      renewal_contact: "  bao@example.com  ",
    },
    reason: "Trả lời email",
    session,
    authority: "auth-1",
    syntheticAttestation: false,
    constraints: metadata.constraints,
  });
  assert.equal(expiredRenew.ok, true);
  assert.deepEqual(expiredRenew.operation.body, {
    expected_revision: 3,
    reason: "Trả lời email",
    consent_expires_at: validEnd,
    consent_confirmed: true,
    contact: "bao@example.com",
  });
});

test("CandidateWorkspace handles renewal flow, N2 action row, and refresh rules", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { CandidateDetail: HarnessCandidateDetail } = loadTsxModule(
    "apps/desktop/src/candidates/detail.tsx",
  );
  const { CandidateRequestError: HarnessCandidateError } = loadTsxModule(
    "apps/desktop/src/candidates/client.ts",
  );
  const { candidateCommands } = loadTsxModule(
    "apps/desktop/src/candidates/commands.ts",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  const DAY_MS = 24 * 60 * 60 * 1000;
  const findIn = (node, pred) => {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const hit = findIn(child, pred);
      if (hit) return hit;
    }
    return null;
  };

  // 1. Active candidate with a CV (editLocked=true): Sửa hồ sơ is absent, lock explanation shown,
  //    Gia hạn đồng ý opens RenewalForm (unchecked box, step=60), submits once, shows success banner.
  {
    const activeRecord = sampleCandidate({
      id: "cand-ren-1",
      revision: 2,
      consent_status: "active",
      consent_expires_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
      consent_max_seconds: 604800,
      policy_pins: [
        {
          id: "pol-source",
          kind: "source",
          version: "v1",
          owner_role: "agency-admin",
          expires_at: "2099-01-01T00:00:00+07:00",
        },
      ],
      eligibility: {
        can_edit: true,
        can_renew: true,
        can_archive: true,
        can_restore: false,
        can_withdraw: true,
        can_request_erasure: true,
      },
    });
    const records = new Map([["cand-ren-1", activeRecord]]);
    const renewCalls = [];
    const fixture = makeWorkspaceFixture({
      records,
      pdfs: [
        {
          id: "doc-lock-1",
          revision: 1,
          version_number: 1,
          file_name: "cv-lock.pdf",
          page_count: 1,
          removed_at: null,
          invalidated_at: null,
          security_state: "not_required",
          integrity_verified_at: "2026-12-20T09:00:00Z",
        },
      ],
      onRenew: async (id, body, key) => {
        renewCalls.push({ id, body: structuredClone(body), key });
        const renewed = sampleCandidate({
          ...activeRecord,
          revision: 3,
          consent_expires_at: body.consent_expires_at,
        });
        records.set(id, renewed);
        return { candidate: renewed, replayed: false };
      },
    });

    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: "cand-ren-1",
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }

    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view
            .text()
            .includes(
              "Hồ sơ đã có CV nên không sửa được. Nếu sai, gỡ khỏi danh sách rồi nạp lại CV; điểm đã chấm không chuyển theo.",
            ) &&
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Gia hạn đồng ý" &&
              !n.props.disabled,
          ) !== null,
      );
      assert.equal(
        view.find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ")),
        null,
      );

      const renewBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
      );
      assert.equal(renewBtn.props.disabled, false);
      assert.equal(renewBtn.props["data-variant"], "outline");
      renewBtn.props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props.role === "dialog");
      assert.ok(dialog());

      const confirmBox = findIn(
        dialog(),
        (n) => n.props?.["data-field"] === "consent_confirmed",
      );
      assert.ok(confirmBox);
      assert.equal(confirmBox.props["aria-checked"], false);

      const dateInput = findIn(
        dialog(),
        (n) =>
          n.type === "input" &&
          n.props["aria-label"] === "Đồng ý mới có hiệu lực đến",
      );
      assert.ok(dateInput);
      assert.equal(dateInput.props.type, "datetime-local");
      assert.equal(dateInput.props.step, 60);

      findIn(
        dialog(),
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
      ).props.onChange({ target: { value: "Trả lời email ngày 24/12" } });
      await view.flush();

      findIn(
        dialog(),
        (n) => n.props?.["data-field"] === "consent_confirmed",
      ).props.onClick();
      await view.flush();

      findIn(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });

      await view.waitFor(
        () =>
          dialog() === null &&
          view.text().includes("Đã gia hạn đồng ý đến") &&
          view.find(
            (n) =>
              n.type === "button" && n.text().includes("Thông tin phiên bản"),
          ) !== null,
      );
      assert.equal(renewCalls.length, 1);
      assert.equal(renewCalls[0].id, "cand-ren-1");
      assert.equal(typeof renewCalls[0].key, "string");
      assert.ok(renewCalls[0].key.length > 0);
      assert.equal(renewCalls[0].body.expected_revision, 2);
      assert.equal(renewCalls[0].body.reason, "Trả lời email ngày 24/12");
      assert.equal(renewCalls[0].body.consent_confirmed, true);
      assert.equal(renewCalls[0].body.contact, null);

      // Opening "Thông tin phiên bản" reveals the updated revision.
      const versionFold = view.find(
        (n) => n.type === "button" && n.text().includes("Thông tin phiên bản"),
      );
      assert.ok(versionFold);
      assert.equal(versionFold.props["aria-expanded"], false);
      versionFold.props.onClick();
      await view.flush();
      assert.ok(view.text().includes("Phiên bản hồ sơ 3"));
    } finally {
      candidateCommands.purge(fixture.session);
      view.unmount();
    }
  }

  // 2. Expired record promotes Gia hạn đồng ý to default variant with guidance; withdrawn disables it.
  {
    const expiredView = mount(HarnessCandidateDetail, {
      record: sampleCandidate({
        display_name: null,
        email: null,
        phone: null,
        consent_status: "expired",
        eligibility: {
          can_edit: false,
          can_renew: true,
          can_archive: false,
          can_restore: false,
          can_withdraw: true,
          can_request_erasure: true,
        },
      }),
      history: null,
      duplicates: null,
      onEdit: noop,
      onAction: noop,
      onSelect: noop,
      onHistoryMore: noop,
      disabled: false,
    });
    try {
      assert.ok(
        expiredView
          .text()
          .includes(
            "Bấm Gia hạn đồng ý để mở lại hồ sơ khi ứng viên đồng ý tiếp.",
          ),
      );
      const renewBtn = expiredView.find(
        (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
      );
      assert.ok(renewBtn);
      assert.equal(renewBtn.props.disabled, false);
      assert.equal(renewBtn.props["data-variant"], "default");
    } finally {
      expiredView.unmount();
    }

    const withdrawnView = mount(HarnessCandidateDetail, {
      record: sampleCandidate({
        display_name: null,
        email: null,
        phone: null,
        consent_status: "withdrawn",
        eligibility: {
          can_edit: false,
          can_renew: false,
          can_archive: false,
          can_restore: false,
          can_withdraw: false,
          can_request_erasure: true,
        },
      }),
      history: null,
      duplicates: null,
      onEdit: noop,
      onAction: noop,
      onSelect: noop,
      onHistoryMore: noop,
      disabled: false,
    });
    try {
      const renewBtn = withdrawnView.find(
        (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
      );
      assert.ok(renewBtn);
      assert.equal(renewBtn.props.disabled, true);
    } finally {
      withdrawnView.unmount();
    }
  }

  // 3. Active->expired refresh with the SAME revision shows the contact box, keeps the typed reason,
  //    and submits body.contact with expected_revision 2; withdrawn refresh closes an open dialog.
  {
    const activeRecord = sampleCandidate({
      id: "cand-ren-refresh",
      revision: 2,
      consent_status: "active",
      consent_expires_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
      consent_max_seconds: 604800,
      policy_pins: [
        {
          id: "pol-source",
          kind: "source",
          version: "v1",
          owner_role: "agency-admin",
          expires_at: "2099-01-01T00:00:00+07:00",
        },
      ],
      eligibility: {
        can_edit: true,
        can_renew: true,
        can_archive: true,
        can_restore: false,
        can_withdraw: true,
        can_request_erasure: true,
      },
    });
    const records = new Map([["cand-ren-refresh", activeRecord]]);
    const renewCalls = [];
    const fixture = makeWorkspaceFixture({
      records,
      onRenew: async (id, body, key) => {
        renewCalls.push({ id, body: structuredClone(body), key });
        const renewed = sampleCandidate({
          ...activeRecord,
          revision: 3,
          consent_status: "active",
          consent_expires_at: body.consent_expires_at,
        });
        records.set(id, renewed);
        return { candidate: renewed, replayed: false };
      },
    });

    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: "cand-ren-refresh",
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }

    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Gia hạn đồng ý" &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
        )
        .props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props.role === "dialog");
      assert.ok(dialog());
      assert.equal(
        findIn(
          dialog(),
          (n) =>
            n.type === "input" &&
            n.props["aria-label"] ===
              "Email hoặc số điện thoại của ứng viên đã đồng ý",
        ),
        null,
      );
      findIn(
        dialog(),
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
      ).props.onChange({ target: { value: "Ứng viên đồng ý qua điện thoại" } });
      await view.flush();

      findIn(
        dialog(),
        (n) => n.props?.["data-field"] === "consent_confirmed",
      ).props.onClick();
      await view.flush();

      // Refresh observes expired with the SAME revision -> dialog stays open, contact field appears, reason kept.
      records.set(
        "cand-ren-refresh",
        sampleCandidate({
          ...activeRecord,
          revision: 2,
          display_name: null,
          email: null,
          phone: null,
          source_description: null,
          consent_status: "expired",
          eligibility: {
            ...activeRecord.eligibility,
            can_edit: false,
            can_renew: true,
          },
        }),
      );
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(
        () =>
          findIn(
            dialog(),
            (n) =>
              n.type === "input" &&
              n.props["aria-label"] ===
                "Email hoặc số điện thoại của ứng viên đã đồng ý",
          ) !== null,
      );
      assert.ok(dialog());
      assert.equal(
        findIn(
          dialog(),
          (n) =>
            n.type === "textarea" &&
            n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
        )?.props.value,
        "Ứng viên đồng ý qua điện thoại",
      );

      // Type contact and submit -> sends typed contact with original expected_revision 2.
      findIn(
        dialog(),
        (n) =>
          n.type === "input" &&
          n.props["aria-label"] ===
            "Email hoặc số điện thoại của ứng viên đã đồng ý",
      ).props.onChange({ target: { value: "  bao@example.com  " } });
      await view.flush();
      findIn(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });

      await view.waitFor(
        () =>
          dialog() === null && view.text().includes("Đã gia hạn đồng ý đến"),
      );
      assert.equal(renewCalls.length, 1);
      assert.equal(renewCalls[0].body.contact, "bao@example.com");
      assert.equal(renewCalls[0].body.expected_revision, 2);
      assert.equal(renewCalls[0].body.reason, "Ứng viên đồng ý qua điện thoại");
      assert.equal(renewCalls[0].body.consent_confirmed, true);

      // Open renewal dialog again, then refresh observes withdrawn (can_renew: false) -> dialog closes.
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Gia hạn đồng ý" &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
        )
        .props.onClick();
      await view.flush();
      assert.ok(dialog());

      records.set(
        "cand-ren-refresh",
        sampleCandidate({
          ...activeRecord,
          revision: 4,
          display_name: null,
          email: null,
          phone: null,
          source_description: null,
          consent_status: "withdrawn",
          eligibility: {
            ...activeRecord.eligibility,
            can_edit: false,
            can_renew: false,
            can_withdraw: false,
          },
        }),
      );
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(
        () =>
          view.text().includes("Đồng ý đã được rút lại") && dialog() === null,
      );
    } finally {
      candidateCommands.purge(fixture.session);
      view.unmount();
    }
  }

  // 4. Active->expired refresh at a NEWER revision (3) does NOT move editor.base:
  //    submit still sends expected_revision 2 and displays the conflict banner.
  {
    const activeRecord = sampleCandidate({
      id: "cand-ren-rev-conflict",
      revision: 2,
      consent_status: "active",
      consent_expires_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
      consent_max_seconds: 604800,
      policy_pins: [
        {
          id: "pol-source",
          kind: "source",
          version: "v1",
          owner_role: "agency-admin",
          expires_at: "2099-01-01T00:00:00+07:00",
        },
      ],
      eligibility: {
        can_edit: true,
        can_renew: true,
        can_archive: true,
        can_restore: false,
        can_withdraw: true,
        can_request_erasure: true,
      },
    });
    const records = new Map([["cand-ren-rev-conflict", activeRecord]]);
    const renewCalls = [];
    let getCount = 0;
    const fixture = makeWorkspaceFixture({
      records,
      onGet: () => {
        getCount += 1;
      },
      onRenew: async (id, body, key) => {
        renewCalls.push({ id, body: structuredClone(body), key });
        throw new HarnessCandidateError(409, {
          code: "CANDIDATE_REVISION_CONFLICT",
          message: "Hồ sơ đã thay đổi trước khi lưu.",
          field: null,
          action: "reload_current_revision",
          errors: [],
        });
      },
    });

    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: "cand-ren-rev-conflict",
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }

    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Gia hạn đồng ý" &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
        )
        .props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props.role === "dialog");
      findIn(
        dialog(),
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
      ).props.onChange({ target: { value: "Đồng ý lại bản cũ" } });
      await view.flush();
      findIn(
        dialog(),
        (n) => n.props?.["data-field"] === "consent_confirmed",
      ).props.onClick();
      await view.flush();

      // Refresh returns expired record at revision 3 (newer than base revision 2).
      records.set(
        "cand-ren-rev-conflict",
        sampleCandidate({
          ...activeRecord,
          revision: 3,
          display_name: null,
          email: null,
          phone: null,
          source_description: null,
          consent_status: "expired",
          eligibility: {
            ...activeRecord.eligibility,
            can_edit: false,
            can_renew: true,
          },
        }),
      );
      const getsBefore = getCount;
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(
        () =>
          getCount > getsBefore && view.text().includes("Đồng ý đã hết hạn"),
      );
      await view.flush();

      assert.ok(dialog());
      assert.equal(
        findIn(
          dialog(),
          (n) =>
            n.type === "input" &&
            n.props["aria-label"] ===
              "Email hoặc số điện thoại của ứng viên đã đồng ý",
        ),
        null,
        "editor.base must not advance to revision 3",
      );

      findIn(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });
      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Hồ sơ đã thay đổi"),
      );
      assert.equal(renewCalls.length, 1);
      assert.equal(renewCalls[0].body.expected_revision, 2);
      assert.equal(renewCalls[0].body.contact, null);
    } finally {
      candidateCommands.purge(fixture.session);
      view.unmount();
    }
  }

  // 5. Consent expires AFTER opening renewal dialog and BEFORE any refresh:
  //    submit with contact: null gets CANDIDATE_RENEWAL_CONTACT_MISMATCH, re-reads record,
  //    switches to expired contact input with FIELD_REQUIRED message, keeps draft & reason,
  //    then shows mismatch on wrong contact and succeeds on right contact.
  {
    const activeRecord = sampleCandidate({
      id: "cand-ren-missed-expiry",
      revision: 2,
      consent_status: "active",
      consent_expires_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
      consent_max_seconds: 604800,
      policy_pins: [
        {
          id: "pol-source",
          kind: "source",
          version: "v1",
          owner_role: "agency-admin",
          expires_at: "2099-01-01T00:00:00+07:00",
        },
      ],
      eligibility: {
        can_edit: true,
        can_renew: true,
        can_archive: true,
        can_restore: false,
        can_withdraw: true,
        can_request_erasure: true,
      },
    });
    const expiredRecord = sampleCandidate({
      ...activeRecord,
      revision: 2,
      display_name: null,
      email: null,
      phone: null,
      source_description: null,
      consent_status: "expired",
      eligibility: {
        ...activeRecord.eligibility,
        can_edit: false,
        can_renew: true,
      },
    });
    const records = new Map([["cand-ren-missed-expiry", activeRecord]]);
    const renewCalls = [];
    let getCount = 0;
    const mismatchMsg =
      "Email hoặc số điện thoại không khớp với hồ sơ này. Kiểm tra lại đúng ứng viên đã đồng ý.";
    const fixture = makeWorkspaceFixture({
      records,
      onGet: () => {
        getCount += 1;
      },
      onRenew: async (id, body, key) => {
        renewCalls.push({ id, body: structuredClone(body), key });
        if (body.contact !== "bao@example.com") {
          throw new HarnessCandidateError(422, {
            code: "CANDIDATE_RENEWAL_CONTACT_MISMATCH",
            message: mismatchMsg,
            field: "contact",
            action: null,
            errors: [
              {
                field: "contact",
                code: "VALUE_INVALID",
                message: mismatchMsg,
              },
            ],
          });
        }
        const renewed = sampleCandidate({
          ...activeRecord,
          revision: 3,
          consent_status: "active",
          consent_expires_at: body.consent_expires_at,
        });
        records.set(id, renewed);
        return { candidate: renewed, replayed: false };
      },
    });

    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: "cand-ren-missed-expiry",
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }

    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Gia hạn đồng ý" &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
        )
        .props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props.role === "dialog");
      const contactInput = () =>
        findIn(
          dialog(),
          (n) =>
            n.type === "input" &&
            n.props["aria-label"] ===
              "Email hoặc số điện thoại của ứng viên đã đồng ý",
        );
      assert.equal(contactInput(), null);

      findIn(
        dialog(),
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
      ).props.onChange({
        target: { value: "Ứng viên xác nhận qua điện thoại" },
      });
      await view.flush();
      findIn(
        dialog(),
        (n) => n.props?.["data-field"] === "consent_confirmed",
      ).props.onClick();
      await view.flush();

      // Consent expires on the server before any refresh arrives.
      records.set("cand-ren-missed-expiry", expiredRecord);
      const getsBeforeSubmit = getCount;
      findIn(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });

      await view.waitFor(
        () =>
          contactInput() !== null &&
          (dialog()?.text() ?? "").includes(
            "Nhập email hoặc số điện thoại của ứng viên.",
          ),
      );
      assert.ok(getCount > getsBeforeSubmit);
      assert.equal((dialog()?.text() ?? "").includes(mismatchMsg), false);
      assert.equal(
        findIn(
          dialog(),
          (n) =>
            n.type === "textarea" &&
            n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
        )?.props.value,
        "Ứng viên xác nhận qua điện thoại",
      );
      assert.equal(
        findIn(dialog(), (n) => n.props?.["data-field"] === "consent_confirmed")
          ?.props["aria-checked"],
        true,
      );

      // Wrong contact now shows the mismatch error.
      contactInput().props.onChange({ target: { value: "sai@example.com" } });
      await view.flush();
      findIn(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });
      await view.waitFor(() => (dialog()?.text() ?? "").includes(mismatchMsg));

      // Correct contact succeeds with expected_revision 2.
      contactInput().props.onChange({ target: { value: "bao@example.com" } });
      await view.flush();
      findIn(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });
      await view.waitFor(
        () =>
          dialog() === null && view.text().includes("Đã gia hạn đồng ý đến"),
      );
      assert.deepEqual(
        renewCalls.map((call) => [
          call.body.expected_revision,
          call.body.contact,
        ]),
        [
          [2, null],
          [2, "sai@example.com"],
          [2, "bao@example.com"],
        ],
      );
    } finally {
      candidateCommands.purge(fixture.session);
      view.unmount();
    }
  }
});

test("CandidateWorkspace banner recovery after consent expiry explains reopening renewal instead of blaming contact", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { CandidateRequestError: HarnessCandidateError } = loadTsxModule(
    "apps/desktop/src/candidates/client.ts",
  );
  const { candidateCommands } = loadTsxModule(
    "apps/desktop/src/candidates/commands.ts",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  const DAY_MS = 24 * 60 * 60 * 1000;
  const findIn = (node, pred) => {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const hit = findIn(child, pred);
      if (hit) return hit;
    }
    return null;
  };
  const mismatchMsg =
    "Email hoặc số điện thoại không khớp với hồ sơ này. Kiểm tra lại đúng ứng viên đã đồng ý.";
  const activeRecord = sampleCandidate({
    id: "cand-ren-banner",
    revision: 2,
    consent_status: "active",
    consent_expires_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
    consent_max_seconds: 604800,
    policy_pins: [
      {
        id: "pol-source",
        kind: "source",
        version: "v1",
        owner_role: "agency-admin",
        expires_at: "2099-01-01T00:00:00+07:00",
      },
    ],
    eligibility: {
      can_edit: true,
      can_renew: true,
      can_archive: true,
      can_restore: false,
      can_withdraw: true,
      can_request_erasure: true,
    },
  });
  const expiredRecord = sampleCandidate({
    ...activeRecord,
    revision: 2,
    display_name: null,
    email: null,
    phone: null,
    source_description: null,
    consent_status: "expired",
    eligibility: {
      ...activeRecord.eligibility,
      can_edit: false,
      can_renew: true,
    },
  });
  const records = new Map([["cand-ren-banner", activeRecord]]);
  const renewCalls = [];
  const fixture = makeWorkspaceFixture({
    records,
    onRenew: async (id, body, key) => {
      renewCalls.push({ id, body: structuredClone(body), key });
      if (renewCalls.length === 1) {
        throw new HarnessCandidateError(503, {
          code: "DATABASE_UNAVAILABLE",
          message: "Chưa biết đã lưu được chưa.",
          field: null,
          action: "retry_same_command",
          errors: [],
        });
      }
      if (body.contact !== "bao@example.com") {
        throw new HarnessCandidateError(422, {
          code: "CANDIDATE_RENEWAL_CONTACT_MISMATCH",
          message: mismatchMsg,
          field: "contact",
          action: null,
          errors: [
            { field: "contact", code: "VALUE_INVALID", message: mismatchMsg },
          ],
        });
      }
      const renewed = sampleCandidate({
        ...activeRecord,
        revision: 3,
        consent_status: "active",
        consent_expires_at: body.consent_expires_at,
      });
      records.set(id, renewed);
      return { candidate: renewed, replayed: false };
    },
  });

  function Wrapper() {
    return HarnessReact.createElement(
      HarnessPdfUploads,
      { session: fixture.session, progressIntervalMs: 1000 },
      HarnessReact.createElement(HarnessCandidateWorkspace, {
        session: fixture.session,
        client: fixture.client,
        access: fixture.access,
        selectedId: "cand-ren-banner",
        onSelect: noop,
        onOpenPositions: noop,
        blocked: false,
      }),
    );
  }

  const view = mount(Wrapper, {});
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Gia hạn đồng ý" &&
            !n.props.disabled,
        ) !== null,
    );
    view
      .find((n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý")
      .props.onClick();
    await view.flush();

    const dialog = () => view.find((n) => n.props.role === "dialog");
    findIn(
      dialog(),
      (n) =>
        n.type === "textarea" &&
        n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
    ).props.onChange({ target: { value: "Ứng viên xác nhận qua email" } });
    await view.flush();
    findIn(
      dialog(),
      (n) => n.props?.["data-field"] === "consent_confirmed",
    ).props.onClick();
    await view.flush();

    findIn(
      dialog(),
      (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
    ).props.onSubmit({ preventDefault() {} });
    await view.waitFor(
      () =>
        renewCalls.length === 1 &&
        view.text().includes("Chưa biết đã lưu được chưa"),
    );

    findIn(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Đóng",
    ).props.onClick();
    await view.flush();
    assert.equal(dialog(), null);
    assert.ok(view.text().includes("Chưa biết đã lưu được chưa"));

    // Consent lapses on the server before staff press Kiểm tra lại on the banner.
    records.set("cand-ren-banner", expiredRecord);
    const resumeBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
    );
    assert.ok(resumeBtn);
    resumeBtn.props.onClick();
    await view.flush();

    const expiredMsg = "Đồng ý đã hết hạn nên chưa lưu.";
    const reopenMsg = "Mở lại Gia hạn đồng ý và nhập email hoặc số điện thoại.";
    await view.waitFor(
      () =>
        !view.text().includes("Chưa biết đã lưu được chưa") &&
        view.text().includes(expiredMsg),
    );
    assert.equal(dialog(), null);
    assert.equal(view.text().includes(mismatchMsg), false);
    assert.ok(view.text().includes(reopenMsg));
    assert.ok(view.text().includes("Đồng ý đã hết hạn"));
    assert.equal(renewCalls[1].key, renewCalls[0].key);
    assert.equal(renewCalls[1].body.contact, null);

    // Reopening Gia hạn đồng ý now asks for the contact and succeeds.
    view
      .find((n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý")
      .props.onClick();
    await view.flush();
    const contactInput = findIn(
      dialog(),
      (n) =>
        n.type === "input" &&
        n.props["aria-label"] ===
          "Email hoặc số điện thoại của ứng viên đã đồng ý",
    );
    assert.ok(contactInput);
    contactInput.props.onChange({ target: { value: "bao@example.com" } });
    await view.flush();
    findIn(
      dialog(),
      (n) =>
        n.type === "textarea" &&
        n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
    ).props.onChange({ target: { value: "Ứng viên xác nhận lại" } });
    await view.flush();
    findIn(
      dialog(),
      (n) => n.props?.["data-field"] === "consent_confirmed",
    ).props.onClick();
    await view.flush();
    findIn(
      dialog(),
      (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
    ).props.onSubmit({ preventDefault() {} });
    await view.waitFor(
      () => dialog() === null && view.text().includes("Đã gia hạn đồng ý đến"),
    );
    assert.equal(renewCalls[2].body.contact, "bao@example.com");
  } finally {
    candidateCommands.purge(fixture.session);
    view.unmount();
  }
});

test("CandidateWorkspace keeps open profile B history, duplicates, and in-flight load intact when resuming expired renewal for A", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { CandidateRequestError: HarnessCandidateError } = loadTsxModule(
    "apps/desktop/src/candidates/client.ts",
  );
  const { candidateCommands } = loadTsxModule(
    "apps/desktop/src/candidates/commands.ts",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  const DAY_MS = 24 * 60 * 60 * 1000;
  const findIn = (node, pred) => {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const hit = findIn(child, pred);
      if (hit) return hit;
    }
    return null;
  };
  const mismatchMsg =
    "Email hoặc số điện thoại không khớp với hồ sơ này. Kiểm tra lại đúng ứng viên đã đồng ý.";
  const candA = sampleCandidate({
    id: "cand-ren-a",
    revision: 2,
    display_name: "Nguyễn Văn A (giả định)",
    email: "a@example.com",
    consent_status: "active",
    consent_expires_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
    consent_max_seconds: 604800,
    policy_pins: [
      {
        id: "pol-source",
        kind: "source",
        version: "v1",
        owner_role: "agency-admin",
        expires_at: "2099-01-01T00:00:00+07:00",
      },
    ],
  });
  const expiredA = sampleCandidate({
    ...candA,
    display_name: null,
    email: null,
    phone: null,
    source_description: null,
    consent_status: "expired",
    eligibility: { ...candA.eligibility, can_edit: false, can_renew: true },
  });
  const candB = sampleCandidate({
    id: "cand-ren-b",
    revision: 1,
    display_name: "Lê Minh Châu (giả định)",
    email: "chau@example.com",
    consent_status: "active",
  });
  const historyForB = {
    items: [
      {
        revision: 1,
        action: "create",
        reason: "staff_entry",
        actor_id: "user-01",
        observed_at: "2026-12-20T08:00:00+07:00",
        record: { source_description: "Hồ sơ B tự gửi qua website." },
      },
    ],
    next_after_revision: null,
    limit: 25,
  };
  const duplicatesForB = [
    {
      id: "cand-b-dup",
      display_name: "Lê Minh Châu Trùng",
      matched_fields: ["email"],
    },
  ];

  // 1. B is already open with history and duplicates; resuming A's expired renewal keeps B intact.
  {
    const records = new Map([
      ["cand-ren-a", candA],
      ["cand-ren-b", candB],
    ]);
    let renewCount = 0;
    const fixture = makeWorkspaceFixture({
      records,
      duplicatesByCandidate: new Map([["cand-ren-b", duplicatesForB]]),
      onRenew: async () => {
        renewCount += 1;
        if (renewCount === 1) {
          throw new HarnessCandidateError(503, {
            code: "DATABASE_UNAVAILABLE",
            message: "Chưa biết đã lưu được chưa.",
            field: null,
            action: "retry_same_command",
            errors: [],
          });
        }
        throw new HarnessCandidateError(422, {
          code: "CANDIDATE_RENEWAL_CONTACT_MISMATCH",
          message: mismatchMsg,
          field: "contact",
          action: null,
          errors: [
            { field: "contact", code: "VALUE_INVALID", message: mismatchMsg },
          ],
        });
      },
    });
    fixture.client.history = async (id) =>
      id === "cand-ren-b"
        ? historyForB
        : { items: [], next_after_revision: null, limit: 25 };

    function Wrapper({ selectedId }) {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId,
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }

    const view = mount(Wrapper, { selectedId: "cand-ren-a" });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Gia hạn đồng ý" &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
        )
        .props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props.role === "dialog");
      findIn(
        dialog(),
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
      ).props.onChange({ target: { value: "Đồng ý qua email" } });
      await view.flush();
      findIn(
        dialog(),
        (n) => n.props?.["data-field"] === "consent_confirmed",
      ).props.onClick();
      await view.flush();
      findIn(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });
      await view.waitFor(
        () =>
          renewCount === 1 &&
          view.text().includes("Chưa biết đã lưu được chưa"),
      );

      // Navigate to candidate B while A's command is unresolved, then A's consent lapses.
      view.rerender({ selectedId: "cand-ren-b" });
      await view.waitFor(
        () =>
          view.text().includes("Lê Minh Châu (giả định)") &&
          view.text().includes("Lịch sử nguồn và hiệu chỉnh") &&
          view.text().includes("Hồ sơ B tự gửi qua website.") &&
          view.text().includes("Lê Minh Châu Trùng"),
      );

      records.set("cand-ren-a", expiredA);
      const resumeBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
      );
      assert.ok(resumeBtn);
      resumeBtn.props.onClick();
      await view.flush();

      await view.waitFor(
        () =>
          !view.text().includes("Chưa biết đã lưu được chưa") &&
          view
            .text()
            .includes("Đồng ý ứng viên trước đã hết hạn nên chưa lưu."),
      );
      const text = view.text();
      assert.equal(text.includes(mismatchMsg), false);
      assert.equal(text.includes("Đồng ý đã hết hạn"), false);
      assert.ok(text.includes("Lê Minh Châu (giả định)"));
      assert.ok(text.includes("Lịch sử nguồn và hiệu chỉnh"));
      assert.ok(text.includes("Hồ sơ B tự gửi qua website."));
      assert.ok(text.includes("Liên hệ có thể trùng"));
      assert.ok(text.includes("Lê Minh Châu Trùng"));
    } finally {
      candidateCommands.purge(fixture.session);
      view.unmount();
    }
  }

  // 2. Pressing Kiểm tra lại while B is still loading does not abort B's read.
  {
    const records = new Map([
      ["cand-ren-a", candA],
      ["cand-ren-b", candB],
    ]);
    let renewCount = 0;
    let resolveGetB;
    let getBSignal = null;
    const getBDeferred = new Promise((resolve) => {
      resolveGetB = () => {
        resolve(candB);
      };
    });
    const fixture = makeWorkspaceFixture({
      records,
      duplicatesByCandidate: new Map([["cand-ren-b", duplicatesForB]]),
      onRenew: async () => {
        renewCount += 1;
        if (renewCount === 1) {
          throw new HarnessCandidateError(503, {
            code: "DATABASE_UNAVAILABLE",
            message: "Chưa biết đã lưu được chưa.",
            field: null,
            action: "retry_same_command",
            errors: [],
          });
        }
        throw new HarnessCandidateError(422, {
          code: "CANDIDATE_RENEWAL_CONTACT_MISMATCH",
          message: mismatchMsg,
          field: "contact",
          action: null,
          errors: [
            { field: "contact", code: "VALUE_INVALID", message: mismatchMsg },
          ],
        });
      },
    });
    const baseGet = fixture.client.get;
    fixture.client.get = (id, signal) => {
      if (id === "cand-ren-b") {
        getBSignal = signal;
        return getBDeferred;
      }
      return baseGet(id, signal);
    };
    fixture.client.history = async (id) =>
      id === "cand-ren-b"
        ? historyForB
        : { items: [], next_after_revision: null, limit: 25 };

    function Wrapper({ selectedId }) {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId,
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }

    const view = mount(Wrapper, { selectedId: "cand-ren-a" });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Gia hạn đồng ý" &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
        )
        .props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props.role === "dialog");
      findIn(
        dialog(),
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
      ).props.onChange({ target: { value: "Đồng ý qua email" } });
      await view.flush();
      findIn(
        dialog(),
        (n) => n.props?.["data-field"] === "consent_confirmed",
      ).props.onClick();
      await view.flush();
      findIn(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });
      await view.waitFor(
        () =>
          renewCount === 1 &&
          view.text().includes("Chưa biết đã lưu được chưa"),
      );

      // Switch to B while B's read is still pending, then resume A's expired renewal.
      records.set("cand-ren-a", expiredA);
      view.rerender({ selectedId: "cand-ren-b" });
      await view.waitFor(
        () =>
          getBSignal !== null &&
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Kiểm tra lại" &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().trim() === "Kiểm tra lại")
        .props.onClick();
      await view.flush();

      await view.waitFor(() =>
        view.text().includes("Đồng ý ứng viên trước đã hết hạn nên chưa lưu."),
      );
      assert.equal(getBSignal.aborted, false);

      resolveGetB();
      await view.waitFor(
        () =>
          view.text().includes("Lê Minh Châu (giả định)") &&
          view.text().includes("Lịch sử nguồn và hiệu chỉnh") &&
          view.text().includes("Lê Minh Châu Trùng"),
      );
    } finally {
      resolveGetB();
      candidateCommands.purge(fixture.session);
      view.unmount();
    }
  }
});

test("CandidatePdfs shows pre-upload contact hint only before the first CV", async () => {
  const { CandidatePdfs: HarnessCandidatePdfs } = loadTsxModule(
    "apps/desktop/src/documents/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );
  const hint =
    "Kiểm tra tên và liên hệ trước khi tải CV; sau đó không sửa được.";

  // 0 documents: hint is shown once loading finishes.
  {
    const { session } = makeSession();
    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
          return {
            response: { ok: true, status: 200 },
            data: { max_bytes: 10_000_000, queue_size: 10 },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const view = mount(
      () =>
        HarnessReact.createElement(
          HarnessPdfUploads,
          { session, progressIntervalMs: 1000 },
          HarnessReact.createElement(HarnessCandidatePdfs, {
            session,
            candidate: sampleCandidate(),
            canWrite: true,
          }),
        ),
      {},
    );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text().includes("Thêm PDF"),
          ) !== null && view.text().includes("Hồ sơ chưa có tài liệu PDF."),
      );
      assert.ok(view.text().includes(hint));
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 1 document: hint is hidden.
  {
    const { session } = makeSession();
    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
          return {
            response: { ok: true, status: 200 },
            data: { max_bytes: 10_000_000, queue_size: 10 },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: "doc-hint-1",
                  revision: 1,
                  version_number: 1,
                  file_name: "cv-mot.pdf",
                  page_count: 2,
                  removed_at: null,
                  invalidated_at: null,
                  security_state: "not_required",
                  integrity_verified_at: "2026-12-20T09:00:00Z",
                },
              ],
              next_after: null,
            },
          };
        }
        if (
          apiPath ===
          "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: { state: "complete" },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const view = mount(
      () =>
        HarnessReact.createElement(
          HarnessPdfUploads,
          { session, progressIntervalMs: 1000 },
          HarnessReact.createElement(HarnessCandidatePdfs, {
            session,
            candidate: sampleCandidate(),
            canWrite: true,
          }),
        ),
      {},
    );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text().includes("Thêm PDF"),
          ) !== null && view.text().includes("cv-mot.pdf"),
      );
      assert.equal(view.text().includes(hint), false);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("CandidatePdfs uses UploadQueue capacity: stopped items of another candidate show no queue-full notice, while active items filling the queue do", async () => {
  const { CandidatePdfs: HarnessCandidatePdfs } = loadTsxModule(
    "apps/desktop/src/documents/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );
  const candA = sampleCandidate({
    id: "cand-queue-a",
    revision: 1,
    display_name: "Ứng viên A (giả định)",
  });
  const candB = sampleCandidate({
    id: "cand-queue-b",
    revision: 1,
    display_name: "Ứng viên B (giả định)",
  });
  const byId = new Map([
    [candA.id, candA],
    [candB.id, candB],
  ]);
  const recordsById = new Map([
    [candA.id, []],
    [candB.id, []],
  ]);
  const pdfBytes = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
  const makePdf = (name) =>
    new File([pdfBytes], name, { type: "application/pdf" });

  let docSeq = 0;
  let holdUpload = null;
  let releaseUpload = null;
  const { session } = makeSession();
  session.client = () => ({
    GET: async (apiPath, options) => {
      const candidateId = options?.params?.path?.candidate_id;
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: byId.get(candidateId) ?? candA,
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10_000_000, queue_size: 2 },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [...(recordsById.get(candidateId) ?? [])],
            next_after: null,
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { state: "complete" },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/uploads/{operation}/progress"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { received_bytes: 0 },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/uploads") {
        if (holdUpload) {
          const signal = options?.signal;
          await new Promise((resolve, reject) => {
            if (signal?.aborted) {
              reject(new DOMException("Aborted", "AbortError"));
              return;
            }
            const onAbort = () => {
              reject(new DOMException("Aborted", "AbortError"));
            };
            signal?.addEventListener("abort", onAbort, { once: true });
            holdUpload.then(() => {
              signal?.removeEventListener("abort", onAbort);
              resolve();
            });
          });
        }
        return { response: { ok: true, status: 200 }, data: {} };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { state: "complete" },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    PUT: async (apiPath, options) => {
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/uploads/{operation}/bytes"
      ) {
        const candidateId = options?.params?.path?.candidate_id ?? candA.id;
        docSeq += 1;
        const saved = {
          id: `doc-cap-${String(docSeq)}`,
          document_id: `doc-cap-${String(docSeq)}`,
          revision: 1,
          state: "finalized",
          byte_count: pdfBytes.byteLength,
          content_digest: "c".repeat(64),
          integrity_verified_at: "2026-12-20T09:00:00Z",
          security_state: "not_required",
          parser_state: "pending",
          removed_at: null,
          invalidated_at: null,
          file_name: `cv-${String(docSeq)}.pdf`,
          page_count: 1,
          version_number: docSeq,
        };
        recordsById.get(candidateId)?.push(saved);
        return { response: { ok: true, status: 200 }, data: saved };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  function Wrapper({ candidate }) {
    return HarnessReact.createElement(
      HarnessPdfUploads,
      { session, progressIntervalMs: 1000 },
      HarnessReact.createElement(HarnessCandidatePdfs, {
        key: candidate.id,
        session,
        candidate,
        canWrite: true,
      }),
    );
  }

  const view = mount(Wrapper, { candidate: candA });
  const findFileInput = () =>
    view.find(
      (n) => n.type === "input" && n.props["aria-label"] === "Chọn tệp PDF",
    );
  try {
    // 1. Two stopped (failed) items on candidate A must not trigger "Hàng đợi đã đầy" on candidate B.
    await view.waitFor(() => findFileInput() !== null);
    findFileInput().props.onChange({
      target: {
        files: [new File([], "e1.pdf"), new File([], "e2.pdf")],
        value: "e1.pdf",
      },
    });
    await view.flush();
    assert.ok(view.text().includes("e1.pdf"));
    assert.ok(view.text().includes("e2.pdf"));
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );

    view.rerender({ candidate: candB });
    await view.waitFor(() => findFileInput() !== null);
    findFileInput().props.onChange({
      target: { files: [makePdf("cand-b.pdf")], value: "cand-b.pdf" },
    });
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("cand-b.pdf") &&
        view.text().includes("Đã đọc xong"),
    );
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
    assert.equal(view.text().includes("Hàng đợi đã đầy"), false);

    // 2. Two genuinely active items on candidate A fill queue_size = 2 and trigger the alert on candidate B.
    holdUpload = new Promise((resolve) => {
      releaseUpload = resolve;
    });
    view.rerender({ candidate: candA });
    await view.waitFor(() => findFileInput() !== null);
    findFileInput().props.onChange({
      target: {
        files: [makePdf("a1.pdf"), makePdf("a2.pdf")],
        value: "a1.pdf",
      },
    });
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("a1.pdf") &&
        view.text().includes("Đang gửi") &&
        view.text().includes("a2.pdf") &&
        view.text().includes("Đang chờ gửi"),
    );
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );

    view.rerender({ candidate: candB });
    await view.waitFor(() => findFileInput() !== null);
    findFileInput().props.onChange({
      target: { files: [makePdf("b-overflow.pdf")], value: "b-overflow.pdf" },
    });
    await view.flush();
    const alert = view.find((n) => n.props.role === "alert");
    assert.ok(alert);
    assert.ok(
      alert.text().includes("Hàng đợi đã đầy. Một số tệp chưa được thêm."),
    );
    assert.equal(view.text().includes("b-overflow.pdf"), false);
  } finally {
    releaseUpload?.();
    view.unmount();
    session.clear();
  }
});

test("the candidate list keeps its search and page after a profile was opened", async () => {
  const { CandidateSection: HarnessCandidateSection } = loadTsxModule(
    "apps/desktop/src/shell-workspace-routes.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const { MemorySessionState: HarnessMemorySessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );

  const prevStorage = globalThis.localStorage;
  const storageMap = new Map();
  globalThis.localStorage = {
    get length() {
      return storageMap.size;
    },
    key: (index) => [...storageMap.keys()][index] ?? null,
    getItem: (key) => storageMap.get(String(key)) ?? null,
    setItem: (key, value) => {
      storageMap.set(String(key), String(value));
    },
    removeItem: (key) => {
      storageMap.delete(String(key));
    },
    clear: () => {
      storageMap.clear();
    },
  };

  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000099",
    login_name: "recruiter.memory",
    display_name: "Nhân viên Bộ Nhớ",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = new HarnessMemorySessionState({
    instanceId: identity.instance_id,
    realmKey: TEST_CONFIG.realm_key,
    mode: "standalone",
    origin: TEST_CONFIG.api_origin,
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), { token: "synthetic-token", identity });

  const candidateQueries = [];
  const meta = sampleMetadata();
  session.client = () => ({
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity,
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/metadata") {
        return { response: { ok: true, status: 200 }, data: meta };
      }
      if (apiPath === "/staff/v1/candidates") {
        const query = options?.params?.query ?? {};
        candidateQueries.push({ ...query });
        if (query.after === "cursor-page-2") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                sampleCandidate({
                  id: "cand-p2",
                  display_name: "Nguyễn An Trang 2",
                  score: null,
                }),
              ],
              next_after: null,
              constraints: meta.constraints,
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              sampleCandidate({
                id: "cand-p1",
                display_name: "Nguyễn An Trang 1",
                score: null,
              }),
            ],
            next_after: "cursor-page-2",
            constraints: meta.constraints,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
  });

  const access = {
    configuration: TEST_CONFIG,
    session,
    policiesPending: false,
    initialize: noop,
    recheck: async () => true,
    snapshot: () =>
      Object.freeze({
        state: "active",
        message: "",
        pending: false,
        identity,
      }),
    subscribe: () => noop,
  };

  const mountSection = () =>
    mount(
      () =>
        HarnessReact.createElement(
          HarnessPdfUploads,
          { session, progressIntervalMs: 1000 },
          HarnessReact.createElement(HarnessCandidateSection, {
            access,
            selectedId: null,
            onSelect: noop,
            onOpenPositions: noop,
          }),
        ),
      {},
    );

  clearScreenMemory();
  let view1 = null;
  let view2 = null;
  try {
    view1 = mountSection();
    await view1.waitFor(() => view1.text().includes("Nguyễn An Trang 1"));

    const searchInput = () =>
      view1.find(
        (n) =>
          n.type === "input" &&
          n.props["aria-label"] === "Tìm theo tên hoặc liên hệ",
      );
    searchInput().props.onChange({ target: { value: "an" } });
    await view1.flush();
    view1
      .find((n) => n.type === "form")
      .props.onSubmit({ preventDefault() {} });
    await view1.waitFor(() =>
      candidateQueries.some((q) => q.q === "an" && !q.after),
    );

    // Search term (which may be a candidate's name) must never touch localStorage.
    for (const [k, v] of storageMap) {
      assert.equal(k.toLowerCase().includes("an"), false);
      assert.equal(v.toLowerCase().includes("an"), false);
    }

    const nextPageButton = () =>
      view1.find(
        (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
      );
    await view1.waitFor(() => {
      const btn = nextPageButton();
      return (
        btn !== null &&
        !btn.props.disabled &&
        btn.props["aria-disabled"] === undefined
      );
    });
    nextPageButton().props.onClick();
    await view1.flush();
    await view1.waitFor(() => view1.text().includes("Nguyễn An Trang 2"));

    view1.unmount();
    view1 = null;

    // Remounting with the same signed-in session restores search and page on the very first GET.
    candidateQueries.length = 0;
    view2 = mountSection();
    await view2.waitFor(
      () =>
        candidateQueries.length >= 1 &&
        view2.text().includes("Nguyễn An Trang 2"),
    );

    const restoredInput = view2.find(
      (n) =>
        n.type === "input" &&
        n.props["aria-label"] === "Tìm theo tên hoặc liên hệ",
    );
    assert.equal(restoredInput?.props.value, "an");
    assert.equal(candidateQueries[0].q, "an");
    assert.equal(candidateQueries[0].after, "cursor-page-2");

    // Clicking "Trang trước" requests page 1 without an `after` cursor.
    const countBeforeBack = candidateQueries.length;
    const prevButton = view2.find(
      (n) => n.type === "button" && n.text().trim() === "Trang trước",
    );
    assert.ok(prevButton);
    assert.equal(prevButton.props.disabled, false);
    prevButton.props.onClick();
    await view2.waitFor(
      () =>
        candidateQueries.length > countBeforeBack &&
        view2.text().includes("Nguyễn An Trang 1"),
    );
    assert.equal(candidateQueries.at(-1).q, "an");
    assert.equal(candidateQueries.at(-1).after, undefined);

    for (const [k, v] of storageMap) {
      assert.equal(k.toLowerCase().includes("an"), false);
      assert.equal(v.toLowerCase().includes("an"), false);
    }
  } finally {
    view1?.unmount();
    view2?.unmount();
    clearScreenMemory();
    session.clear();
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test("CandidateWorkspace keeps detail open on guarded navigation and clears only after leaving or erasure", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );
  const {
    UnsavedDraftProvider: HarnessUnsavedDraftProvider,
    useRegisterUnsavedDraft: useHarnessRegisterUnsavedDraft,
    useUnsavedDraft: useHarnessUnsavedDraft,
  } = loadTsxModule("apps/desktop/src/unsaved-guard.tsx");

  function findIn(node, pred) {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const found = findIn(child, pred);
      if (found) return found;
    }
    return null;
  }

  function makeScenario({
    permissions = ["candidate.read", "candidate.write"],
    onErase = null,
    onGet = null,
    dirtyOnOpen = true,
  } = {}) {
    const cand1 = sampleCandidate({
      id: "cand-1",
      display_name: "Ứng viên 1 (giả định)",
      email: "a@example.com",
    });
    const cand2 = sampleCandidate({
      id: "cand-2",
      display_name: "Ứng viên 2 (giả định)",
      email: "b@example.com",
    });
    const records = new Map([
      ["cand-1", cand1],
      ["cand-2", cand2],
    ]);
    const app1 = {
      id: "app-1",
      candidate_id: "cand-1",
      company_id: "comp-1",
      company_name: "Công ty Mẫu",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      stage: "received",
      stage_label: "Đã nhận",
      revision: 1,
      jd_version: 1,
      rubric_version: 1,
      score: null,
      archived_at: null,
      created_at: "2026-12-20T09:00:00Z",
      updated_at: "2026-12-20T09:00:00Z",
    };
    const duplicatesByCandidate = new Map([
      [
        "cand-1",
        [
          {
            id: "cand-2",
            display_name: "Ứng viên 2 (giả định)",
            matched_fields: ["email"],
          },
        ],
      ],
    ]);
    const selectedHistory = [];
    const fixture = makeWorkspaceFixture({
      records,
      permissions,
      onGet,
      applications: [app1],
      duplicatesByCandidate,
      onErase: onErase
        ? (candidateId, body) => onErase(candidateId, body, records)
        : null,
    });

    function GuardedCandidate() {
      const [selectedId, setSelectedId] = HarnessReact.useState("cand-1");
      const guard = useHarnessUnsavedDraft();
      useHarnessRegisterUnsavedDraft(dirtyOnOpen && selectedId === "cand-1");
      return HarnessReact.createElement(HarnessCandidateWorkspace, {
        session: fixture.session,
        client: fixture.client,
        access: fixture.access,
        selectedId,
        onSelect: (nextId) => {
          if (nextId === selectedId) return;
          guard.confirmLeave(() => {
            selectedHistory.push(nextId);
            setSelectedId(nextId);
          });
        },
        onOpenPositions: noop,
        blocked: false,
      });
    }

    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(
          HarnessUnsavedDraftProvider,
          null,
          HarnessReact.createElement(GuardedCandidate, null),
        ),
      );
    }

    return { Wrapper, selectedHistory };
  }

  const detailArticle = (view) =>
    view.find(
      (n) =>
        n.type === "article" && n.props["aria-label"] === "Chi tiết ứng viên",
    );

  // 1. While selectedId !== null, CandidateListView is not mounted and ApplicationsWorkspace does
  //    not embed AssessmentPanel; staying keeps cand-1 detail, confirming Rời màn hình switches to cand-2.
  {
    const { Wrapper, selectedHistory } = makeScenario({ dirtyOnOpen: true });
    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.props["aria-label"] === "Chi tiết và lịch sử — Kỹ sư Backend",
          ) !== null,
      );
      // CandidateListView is hidden while a profile is open.
      assert.equal(view.text().includes("Tìm theo tên hoặc liên hệ"), false);
      assert.equal(
        view.find(
          (n) =>
            n.type === "button" &&
            n.props["aria-label"] === "Xem Ứng viên 2 (giả định)",
        ),
        null,
      );
      // Expanding application details does not mount AssessmentPanel.
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.props["aria-label"] === "Chi tiết và lịch sử — Kỹ sư Backend",
        )
        .props.onClick();
      await view.waitFor(() => view.text().includes("Lịch sử giai đoạn"));
      assert.equal(
        view.find((n) => n.props["aria-label"] === "Đánh giá hồ sơ"),
        null,
      );

      // Attempt Danh sách ứng viên -> dialog stays open, cand-1 detail stays visible.
      view
        .find(
          (n) => n.type === "button" && n.text().includes("Danh sách ứng viên"),
        )
        .props.onClick();
      await view.flush();
      assert.ok(
        view
          .find((n) => n.props.role === "dialog")
          ?.text()
          .includes("Bản nháp đánh giá chưa lưu"),
      );
      assert.ok(detailArticle(view)?.text().includes("Ứng viên 1 (giả định)"));
      assert.deepEqual(selectedHistory, []);

      // Stay -> dialog closes and cand-1 detail remains open.
      view
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Ở lại tiếp tục chấm",
        )
        .props.onClick();
      await view.flush();
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
      assert.ok(detailArticle(view)?.text().includes("Ứng viên 1 (giả định)"));

      // Attempt duplicate review link -> confirm Rời màn hình -> loads cand-2 and clears cand-1 detail.
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.props["aria-label"] ===
              "Xem hồ sơ để rà soát: Ứng viên 2 (giả định)",
        )
        .props.onClick();
      await view.flush();
      assert.ok(
        view
          .find((n) => n.props.role === "dialog")
          ?.text()
          .includes("Bản nháp đánh giá chưa lưu"),
      );
      assert.ok(detailArticle(view)?.text().includes("Ứng viên 1 (giả định)"));

      view
        .find((n) => n.type === "button" && n.text().trim() === "Rời màn hình")
        .props.onClick();
      await view.waitFor(
        () =>
          detailArticle(view)?.text().includes("Ứng viên 1 (giả định)") ===
          false,
      );
      assert.ok(detailArticle(view).text().includes("Ứng viên 2 (giả định)"));
      assert.deepEqual(selectedHistory, ["cand-2"]);
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
    } finally {
      view.unmount();
    }
  }

  // 2. Confirming Rời màn hình on Danh sách ứng viên leaves to null, clears detail, and shows the list.
  {
    const { Wrapper, selectedHistory } = makeScenario({ dirtyOnOpen: true });
    const view = mount(Wrapper, {});
    try {
      await view.waitFor(() =>
        detailArticle(view)?.text().includes("Ứng viên 1 (giả định)"),
      );

      view
        .find(
          (n) => n.type === "button" && n.text().includes("Danh sách ứng viên"),
        )
        .props.onClick();
      await view.flush();
      assert.ok(
        view
          .find((n) => n.props.role === "dialog")
          ?.text()
          .includes("Bản nháp đánh giá chưa lưu"),
      );

      view
        .find((n) => n.type === "button" && n.text().trim() === "Rời màn hình")
        .props.onClick();
      await view.waitFor(
        () =>
          selectedHistory.includes(null) &&
          detailArticle(view) === null &&
          view.text().includes("Ứng viên 2 (giả định)"),
      );
      assert.deepEqual(selectedHistory, [null]);
      assert.ok(view.text().includes("Tìm theo tên hoặc liên hệ"));
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
    } finally {
      view.unmount();
    }
  }

  // 3. Erasing the opened candidate leaves cleanly without re-fetching it.
  {
    const getCalls = [];
    const erasedPayloads = [];
    const { Wrapper, selectedHistory } = makeScenario({
      permissions: ["candidate.read", "candidate.write", "staff.manage"],
      dirtyOnOpen: false,
      onGet: (id) => {
        getCalls.push(id);
      },
      onErase: (candidateId, body, records) => {
        erasedPayloads.push({ candidateId, body });
        records.delete(candidateId);
        return {
          response: { ok: true, status: 200 },
          data: { candidate_id: candidateId, requests: [], complete: true },
        };
      },
    });
    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" && n.text().includes("Xóa vĩnh viễn dữ liệu"),
          ) !== null,
      );

      const eraseBtn = view.find(
        (n) =>
          n.type === "button" && n.text().includes("Xóa vĩnh viễn dữ liệu"),
      );
      assert.ok(eraseBtn);
      eraseBtn.props.onClick({ currentTarget: eraseBtn });
      await view.flush();

      const eraseDialog = view.find((n) => n.props.role === "dialog");
      assert.ok(eraseDialog);
      const confirmInput = findIn(eraseDialog, (n) => n.type === "input");
      assert.ok(confirmInput);
      confirmInput.props.onChange({ target: { value: "XÓA" } });
      await view.flush();

      const eraseForm = findIn(
        view.find((n) => n.props.role === "dialog"),
        (n) => n.type === "form",
      );
      assert.ok(eraseForm);
      eraseForm.props.onSubmit({ preventDefault() {} });
      await view.waitFor(() =>
        view.text().includes("Đã xóa vĩnh viễn 1 ứng viên."),
      );

      const cand1GetsBeforeClose = getCalls.filter(
        (id) => id === "cand-1",
      ).length;
      const doneCloseBtn = findIn(
        view.find((n) => n.props.role === "dialog"),
        (n) => n.type === "button" && n.text().trim() === "Đóng",
      );
      assert.ok(doneCloseBtn);
      doneCloseBtn.props.onClick();

      await view.waitFor(
        () =>
          selectedHistory.includes(null) &&
          detailArticle(view) === null &&
          view.text().includes("Ứng viên 2 (giả định)"),
      );
      assert.deepEqual(selectedHistory, [null]);
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
      assert.equal(
        getCalls.filter((id) => id === "cand-1").length,
        cand1GetsBeforeClose,
        "Erased candidate must not be fetched again after erasure",
      );
      assert.equal(
        view.find((n) => n.props.role === "alert"),
        null,
      );
      assert.deepEqual(erasedPayloads, [
        { candidateId: "cand-1", body: { expected_revision: 3 } },
      ]);
    } finally {
      view.unmount();
    }
  }
});

test("a profile hides the list and folds its records", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  const cand1 = sampleCandidate({
    id: "cand-1",
    display_name: "Trần Quốc Bảo (giả định)",
  });
  const cand2 = sampleCandidate({
    id: "cand-2",
    display_name: "Lê Minh Châu (giả định)",
    email: "chau@example.com",
  });
  const records = new Map([
    ["cand-1", cand1],
    ["cand-2", cand2],
  ]);
  const fixture = makeWorkspaceFixture({
    records,
    permissions: ["candidate.read", "candidate.write", "staff.manage"],
    duplicatesByCandidate: new Map([["cand-1", []]]),
  });
  fixture.client.history = async () => ({
    items: [
      {
        revision: 1,
        action: "create",
        reason: "staff_entry",
        actor_id: "user-01",
        observed_at: "2026-12-20T08:00:00+07:00",
        record: { source_description: "Ứng viên tự gửi CV." },
      },
    ],
    next_after_revision: null,
    limit: 25,
  });

  const view = mount(
    () =>
      HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: "cand-1",
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      ),
    {},
  );
  try {
    await view.waitFor(
      () =>
        view.text().includes("Vị trí đang ứng tuyển") &&
        view.text().includes("Nguồn và chính sách đã ghi nhận") &&
        view.text().includes("Lịch sử nguồn và hiệu chỉnh"),
    );

    const text = view.text();
    // CandidateListView is not rendered while a profile is open.
    assert.equal(
      view.find(
        (n) =>
          n.props["aria-label"] === "Danh sách ứng viên, có thể cuộn ngang",
      ),
      null,
    );
    assert.equal(text.includes("Tìm theo tên hoặc liên hệ"), false);
    assert.equal(text.includes("Lê Minh Châu (giả định)"), false);

    // No "Theo dõi xử lý" text and no empty duplicates card.
    assert.equal(text.includes("Theo dõi xử lý"), false);
    assert.equal(text.includes("Liên hệ có thể trùng"), false);

    // Both policy and history folds start closed (no open attribute).
    const policyDetails = view.find(
      (n) =>
        n.type === "details" &&
        n.text().includes("Nguồn và chính sách đã ghi nhận"),
    );
    const historyDetails = view.find(
      (n) =>
        n.type === "details" &&
        n.text().includes("Lịch sử nguồn và hiệu chỉnh"),
    );
    assert.ok(policyDetails);
    assert.ok(historyDetails);
    assert.equal(Boolean(policyDetails.props.open), false);
    assert.equal(Boolean(historyDetails.props.open), false);

    // Applications come before folded policies.
    const appsPos = text.indexOf("Vị trí đang ứng tuyển");
    const policyPos = text.indexOf("Nguồn và chính sách đã ghi nhận");
    assert.ok(appsPos !== -1 && policyPos !== -1 && appsPos < policyPos);

    // The expired records of other people belong to the list, not to this profile.
    assert.equal(
      view.find(
        (n) =>
          n.type === "section" &&
          n.props["aria-label"] === "Hồ sơ hết hạn đồng ý",
      ),
      null,
    );
  } finally {
    view.unmount();
  }
});

test("CandidateWorkspace returns keyboard focus by candidate id for masked and duplicate-name rows, and falls back to the heading", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  const expiredRecord = sampleCandidate({
    id: "cand-focus-expired",
    display_name: null,
    email: null,
    phone: null,
    source_description: null,
    consent_status: "expired",
    eligibility: {
      can_edit: false,
      can_renew: true,
      can_archive: false,
      can_restore: false,
      can_withdraw: true,
      can_request_erasure: true,
    },
  });
  const sameFirst = sampleCandidate({
    id: "cand-focus-same-1",
    display_name: "Nguyễn Văn Trùng (giả định)",
    email: "trung1@example.com",
  });
  const sameSecond = sampleCandidate({
    id: "cand-focus-same-2",
    display_name: "Nguyễn Văn Trùng (giả định)",
    email: "trung2@example.com",
  });
  const goneRecord = sampleCandidate({
    id: "cand-focus-gone",
    display_name: "Phạm Tạm Thời (giả định)",
    email: "tam@example.com",
  });
  const records = new Map([
    [expiredRecord.id, expiredRecord],
    [sameFirst.id, sameFirst],
    [sameSecond.id, sameSecond],
    [goneRecord.id, goneRecord],
  ]);
  const fixture = makeWorkspaceFixture({ records });

  function Wrapper() {
    const [selectedId, setSelectedId] = HarnessReact.useState(null);
    return HarnessReact.createElement(
      HarnessPdfUploads,
      { session: fixture.session, progressIntervalMs: 1000 },
      HarnessReact.createElement(HarnessCandidateWorkspace, {
        session: fixture.session,
        client: fixture.client,
        access: fixture.access,
        selectedId,
        onSelect: setSelectedId,
        onOpenPositions: noop,
        blocked: false,
      }),
    );
  }

  const view = mount(Wrapper, {});
  const prevDocQuerySelector = globalThis.document.querySelector;
  try {
    const section = view.find(
      (n) =>
        n.type === "section" && n.props["aria-label"] === "Không gian ứng viên",
    );
    assert.ok(section);
    section.querySelectorAll = (selector) =>
      selector === "button" ? view.findAll((n) => n.type === "button") : [];
    globalThis.document.querySelector = (selector) =>
      selector.includes("h1") ? view.find((n) => n.type === "h1") : null;

    const viewButtonFor = (id) =>
      view.find(
        (n) => n.type === "button" && n.props["data-candidate-id"] === id,
      );
    const backToListBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text().includes("Danh sách ứng viên"),
      );

    await view.waitFor(() => viewButtonFor(expiredRecord.id) !== null);

    // 1. Returning from a masked record (display_name null) focuses its Xem button.
    viewButtonFor(expiredRecord.id).props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        backToListBtn() !== null && view.text().includes("Đồng ý đã hết hạn"),
    );
    backToListBtn().props.onClick();
    await view.flush();
    await view.waitFor(() => viewButtonFor(expiredRecord.id) !== null);
    assert.equal(
      globalThis.document.activeElement,
      viewButtonFor(expiredRecord.id),
    );

    // 2. Returning from the second of two candidates with the same name focuses the second row.
    viewButtonFor(sameSecond.id).props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        backToListBtn() !== null && view.text().includes("trung2@example.com"),
    );
    backToListBtn().props.onClick();
    await view.flush();
    await view.waitFor(() => viewButtonFor(sameSecond.id) !== null);
    assert.equal(
      globalThis.document.activeElement,
      viewButtonFor(sameSecond.id),
    );

    // 3. When the opened row is no longer on the page, focus moves to the screen heading.
    viewButtonFor(goneRecord.id).props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        backToListBtn() !== null &&
        view.text().includes("Phạm Tạm Thời (giả định)"),
    );
    records.delete(goneRecord.id);
    backToListBtn().props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        viewButtonFor(expiredRecord.id) !== null &&
        viewButtonFor(goneRecord.id) === null,
    );
    const heading = view.find((n) => n.type === "h1");
    assert.ok(heading);
    assert.equal(heading.text().trim(), "Ứng viên");
    assert.equal(globalThis.document.activeElement, heading);
  } finally {
    globalThis.document.querySelector = prevDocQuerySelector;
    view.unmount();
  }
});

test("CandidateWorkspace skips list and erasure-due requests while a profile loads, refreshes, or fails, and fetches both on the list", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { CandidateRequestError: HarnessCandidateError } = loadTsxModule(
    "apps/desktop/src/candidates/client.ts",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );

  const cand1 = sampleCandidate({
    id: "cand-1",
    display_name: "Trần Quốc Bảo (giả định)",
  });
  const records = new Map([["cand-1", cand1]]);
  let listCount = 0;
  let dueCount = 0;
  let getCount = 0;
  let pendingGet = null;
  let resolveGetArrived = null;
  const nextGetArrived = () =>
    new Promise((resolve) => {
      resolveGetArrived = resolve;
    });
  const fixture = makeWorkspaceFixture({
    records,
    permissions: ["candidate.read", "candidate.write", "staff.manage"],
    onList: () => {
      listCount += 1;
    },
    onDue: () => {
      dueCount += 1;
      return {
        response: { ok: true, status: 200 },
        data: {
          files_pending: 0,
          total: 1,
          items: [
            {
              candidate_id: "22222222-2222-4222-8222-222222222222",
              revision: 1,
              consent_status: "expired",
              consent_ended_at: "2026-12-01T00:00:00+07:00",
              applications: 0,
              positions: [],
              erasure_allowed: true,
              openable: false,
            },
          ],
        },
      };
    },
  });
  fixture.client.get = (id) => {
    getCount += 1;
    if (id === "cand-fail") {
      return Promise.reject(
        new HarnessCandidateError(503, {
          code: "DATABASE_UNAVAILABLE",
          message: "Tạm thời không tải được hồ sơ.",
          field: null,
          action: "retry_same_command",
          errors: [],
        }),
      );
    }
    const promise = new Promise((resolve) => {
      pendingGet = () => {
        resolve(cand1);
      };
    });
    resolveGetArrived?.();
    resolveGetArrived = null;
    return promise;
  };

  function Wrapper({ selectedId }) {
    return HarnessReact.createElement(
      HarnessPdfUploads,
      { session: fixture.session, progressIntervalMs: 1000 },
      HarnessReact.createElement(HarnessCandidateWorkspace, {
        session: fixture.session,
        client: fixture.client,
        access: fixture.access,
        selectedId,
        onSelect: noop,
        onOpenPositions: noop,
        blocked: false,
      }),
    );
  }

  const dueSection = (v) =>
    v.find(
      (n) =>
        n.type === "section" &&
        n.props["aria-label"] === "Hồ sơ hết hạn đồng ý",
    );

  const firstGet = nextGetArrived();
  const view = mount(Wrapper, { selectedId: "cand-1" });
  try {
    // 1. While delayed client.get is in flight: no list request, no due request, no due panel, no Nạp CV buttons.
    await firstGet;
    await view.flush();
    assert.equal(getCount, 1);
    assert.equal(dueCount, 0);
    assert.equal(listCount, 0);
    assert.equal(dueSection(view), null);
    assert.equal(view.text().includes("Đang tải danh sách…"), false);
    assert.equal(
      view.find((n) => n.type === "button" && n.text().trim() === "Nạp CV"),
      null,
    );
    assert.equal(
      view.find(
        (n) =>
          n.type === "button" &&
          n.text().trim() === "Thêm ứng viên không có CV",
      ),
      null,
    );
    assert.ok(
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Danh sách ứng viên",
      ),
    );

    // 2. Resolve profile read and trigger a focus refresh: still zero list and zero due requests.
    pendingGet();
    pendingGet = null;
    await view.waitFor(() => view.text().includes("Trần Quốc Bảo (giả định)"));
    assert.equal(dueCount, 0);
    assert.equal(listCount, 0);

    const secondGet = nextGetArrived();
    globalThis.window.dispatchEvent(new Event("focus"));
    await secondGet;
    assert.equal(getCount, 2);
    pendingGet();
    pendingGet = null;
    await view.flush();
    await view.flush();
    assert.equal(dueCount, 0);
    assert.equal(listCount, 0);

    // 3. Even when reading a profile fails, ErasureDuePanel stays absent and no list/due request runs.
    view.rerender({ selectedId: "cand-fail" });
    await view.waitFor(() =>
      view.text().includes("Tạm thời không tải được hồ sơ."),
    );
    assert.equal(dueCount, 0);
    assert.equal(listCount, 0);
    assert.equal(dueSection(view), null);

    // 4. Returning to the list fetches both the list and the due panel, and restores list actions.
    view.rerender({ selectedId: null });
    await view.waitFor(
      () =>
        view.text().includes("Trần Quốc Bảo (giả định)") &&
        view.text().includes("Hồ sơ hết hạn đồng ý (1)"),
    );
    assert.equal(listCount, 1);
    assert.equal(dueCount, 1);
    assert.ok(
      view.find((n) => n.type === "button" && n.text().trim() === "Nạp CV"),
    );
    assert.ok(
      view.find(
        (n) =>
          n.type === "button" &&
          n.text().trim() === "Thêm ứng viên không có CV",
      ),
    );
  } finally {
    pendingGet?.();
    view.unmount();
  }
});

test("an application row leads to scoring", async () => {
  const { ApplicationsWorkspace: HarnessApplicationsWorkspace } = loadTsxModule(
    "apps/desktop/src/applications/workspace.tsx",
  );
  const { session, identity } = makeSession();
  const app1 = {
    id: "app-1",
    candidate_id: "cand-1",
    company_id: "comp-1",
    company_name: "Công ty Mẫu Phương Đông",
    position_id: "pos-1",
    position_title: "Kỹ sư Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 1,
    jd_version: 1,
    rubric_version: 2,
    score: null,
    archived_at: null,
    created_at: "2026-12-20T09:00:00+07:00",
    updated_at: "2026-12-20T09:00:00+07:00",
  };
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [app1],
            next_after: null,
            limit: 25,
            constraints: {
              max_page_size: 100,
              page_size: 25,
              reason_characters: 500,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        return { response: { ok: true, status: 200 }, data: app1 };
      }
      if (apiPath === "/staff/v1/applications/{application_id}/history") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "ev-1",
                revision: 1,
                from_stage: null,
                to_stage: "received",
                actor_login_name: "recruiter.anh",
                created_at: "2026-12-20T09:00:00+07:00",
                reason: null,
              },
            ],
            next_after_revision: null,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(HarnessApplicationsWorkspace, {
    session,
    candidate: sampleCandidate({ id: "cand-1" }),
    access: {
      identity,
      permissions: [
        "candidate.read",
        "candidate.write",
        "company.read",
        "position.read",
      ],
    },
    blocked: false,
    onOpenCandidate: noop,
  });
  try {
    await view.waitFor(
      () =>
        view.find((n) => n.type === "a" && n.props.href === "#review/app-1") !==
        null,
    );

    const scoreLink = view.find(
      (n) => n.type === "a" && n.props.href === "#review/app-1",
    );
    assert.ok(scoreLink);
    assert.ok(scoreLink.text().includes("Chấm điểm"));
    assert.equal(scoreLink.props["aria-label"], "Chấm điểm — Kỹ sư Backend");

    const moveBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Chuyển giai đoạn — Kỹ sư Backend",
    );
    assert.ok(moveBtn);
    assert.ok(moveBtn.text().includes("Chuyển giai đoạn"));

    const detailsBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Chi tiết và lịch sử — Kỹ sư Backend",
    );
    assert.ok(detailsBtn);
    assert.ok(detailsBtn.text().includes("Chi tiết và lịch sử"));

    detailsBtn.props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("Lịch sử giai đoạn") &&
        view.text().includes("Tạo hồ sơ · Đã nhận"),
    );
    assert.ok(view.find((n) => n.props["aria-label"] === "Chi tiết ứng tuyển"));
    assert.equal(
      view.find((n) => n.props["aria-label"] === "Đánh giá hồ sơ"),
      null,
    );
    assert.equal(view.text().includes("Đánh giá hồ sơ"), false);
  } finally {
    view.unmount();
  }
});

test("CandidateWorkspace refreshes revisions after conflict/reload and disables every erase button on an unresolved command", async () => {
  const { CandidateWorkspace: HarnessCandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { PdfUploads: HarnessPdfUploads } = loadTsxModule(
    "apps/desktop/src/documents/uploads.tsx",
  );
  const { candidateCommands } = loadTsxModule(
    "apps/desktop/src/candidates/commands.ts",
  );
  const { staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );

  const findIn = (node, pred) => {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const hit = findIn(child, pred);
      if (hit) return hit;
    }
    return null;
  };

  // 1. Tick candidate at rev 1, server bumps to rev 2 -> first bulk delete kept (409),
  //    closing deselects & reloads, re-ticking sends rev 2 and deletes.
  {
    const candA = sampleCandidate({
      id: "cand-rev-a",
      revision: 1,
      display_name: "Ứng viên Đổi Bản A (giả định)",
    });
    const records = new Map([["cand-rev-a", candA]]);
    const erasePayloads = [];
    const fixture = makeWorkspaceFixture({
      records,
      permissions: ["candidate.read", "candidate.write", "staff.manage"],
      onErase: (candidateId, body) => {
        erasePayloads.push({ candidateId, body });
        const current = records.get(candidateId);
        if (!current || body.expected_revision !== current.revision) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "CANDIDATE_REVISION_CONFLICT",
              message:
                "Hồ sơ này vừa được thay đổi. Tải lại rồi xem lại trước khi xóa.",
            },
          };
        }
        records.delete(candidateId);
        return {
          response: { ok: true, status: 200 },
          data: { candidate_id: candidateId, requests: [], complete: true },
        };
      },
    });

    function Wrapper() {
      return HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId: null,
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );
    }

    const view = mount(Wrapper, {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.props.role === "checkbox" &&
              n.props["aria-label"] === "Chọn Ứng viên Đổi Bản A (giả định)",
          ) !== null,
      );

      // Tick row at revision 1.
      view
        .find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn Ứng viên Đổi Bản A (giả định)",
        )
        .props.onClick();
      await view.flush();

      // Another edit bumps revision to 2 before bulk delete runs.
      records.set(
        "cand-rev-a",
        sampleCandidate({
          ...candA,
          revision: 2,
          display_name: "Ứng viên Đổi Bản A mới (giả định)",
        }),
      );

      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Xóa 1 ứng viên",
        )
        .props.onClick();
      await view.flush();

      const firstDialog = view.find((n) => n.props.role === "dialog");
      assert.ok(firstDialog);
      findIn(firstDialog, (n) => n.type === "input").props.onChange({
        target: { value: "XÓA" },
      });
      await view.flush();
      findIn(firstDialog, (n) => n.type === "form").props.onSubmit({
        preventDefault() {},
      });

      await view.waitFor(
        () =>
          view.text().includes("Hồ sơ này vừa được thay đổi.") &&
          findIn(
            view.find((n) => n.props.role === "dialog"),
            (n) => n.type === "button" && n.text().trim() === "Đóng",
          ) !== null,
      );
      assert.deepEqual(erasePayloads, [
        { candidateId: "cand-rev-a", body: { expected_revision: 1 } },
      ]);

      // Closing deselects the kept candidate and reloads the list with revision 2.
      findIn(
        view.find((n) => n.props.role === "dialog"),
        (n) => n.type === "button" && n.text().trim() === "Đóng",
      ).props.onClick();
      await view.flush();

      await view.waitFor(
        () =>
          view.find((n) => n.props.role === "dialog") === null &&
          view.find(
            (n) =>
              n.props.role === "checkbox" &&
              n.props["aria-label"] ===
                "Chọn Ứng viên Đổi Bản A mới (giả định)",
          ) !== null,
      );
      assert.equal(
        view.find((n) => n.props["aria-label"] === "Các mục đã chọn"),
        null,
      );

      // Tick again (now at revision 2) -> next delete sends expected_revision: 2 and succeeds.
      view
        .find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn Ứng viên Đổi Bản A mới (giả định)",
        )
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Xóa 1 ứng viên",
        )
        .props.onClick();
      await view.flush();

      const secondDialog = view.find((n) => n.props.role === "dialog");
      assert.ok(secondDialog);
      findIn(secondDialog, (n) => n.type === "input").props.onChange({
        target: { value: "XÓA" },
      });
      await view.flush();
      findIn(secondDialog, (n) => n.type === "form").props.onSubmit({
        preventDefault() {},
      });

      await view.waitFor(() =>
        view.text().includes("Đã xóa vĩnh viễn 1 ứng viên."),
      );
      assert.deepEqual(erasePayloads, [
        { candidateId: "cand-rev-a", body: { expected_revision: 1 } },
        { candidateId: "cand-rev-a", body: { expected_revision: 2 } },
      ]);
    } finally {
      view.unmount();
    }
  }

  // 2. An unresolved command of the open profile disables its erase button and the due list.
  {
    const candA = sampleCandidate({
      id: "cand-cmd-lock",
      revision: 1,
      display_name: "Ứng viên Đang Chờ (giả định)",
    });
    const records = new Map([["cand-cmd-lock", candA]]);
    const fixture = makeWorkspaceFixture({
      records,
      permissions: ["candidate.read", "candidate.write", "staff.manage"],
      onDue: () => ({
        response: { ok: true, status: 200 },
        data: {
          files_pending: 0,
          total: 1,
          items: [
            {
              candidate_id: "33333333-3333-4333-8333-333333333333",
              revision: 1,
              consent_status: "expired",
              consent_ended_at: "2026-12-01T00:00:00+07:00",
              applications: 0,
              positions: [],
              erasure_allowed: true,
              openable: false,
            },
          ],
        },
      }),
    });

    candidateCommands.begin(fixture.session, "cand-cmd-lock", {
      kind: "edit",
      id: "cand-cmd-lock",
      ticket: fixture.session.ticket(),
      key: "pending-key-1",
      authority: staffAuthorityKey(fixture.session),
      target: "cand-cmd-lock",
      draft: candidateDraft(candA, sampleMetadata()),
      active: false,
      completion: null,
      body: {
        expected_revision: 1,
        display_name: candA.display_name,
        email: candA.email,
        phone: candA.phone,
        source_kind: "candidate_provided",
        source_description: candA.source_description,
        consent_policy_id: "pol-consent",
        retention_policy_id: "pol-retention",
        erasure_policy_id: "pol-erasure",
        consent_confirmed: true,
        synthetic_attestation: true,
        scope_change_confirmed: true,
        correction_reason: "Chờ xác nhận",
      },
    });

    // The profile and the list each hold their own erase buttons.
    const openWorkspace = (selectedId) => () =>
      HarnessReact.createElement(
        HarnessPdfUploads,
        { session: fixture.session, progressIntervalMs: 1000 },
        HarnessReact.createElement(HarnessCandidateWorkspace, {
          session: fixture.session,
          client: fixture.client,
          access: fixture.access,
          selectedId,
          onSelect: noop,
          onOpenPositions: noop,
          blocked: false,
        }),
      );

    let view = mount(openWorkspace("cand-cmd-lock"), {});
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" && n.text().includes("Xóa vĩnh viễn dữ liệu"),
          ) !== null,
      );

      const profileEraseBtn = view.find(
        (n) =>
          n.type === "button" && n.text().includes("Xóa vĩnh viễn dữ liệu"),
      );
      assert.equal(profileEraseBtn?.props.disabled, true);

      view.unmount();
      view = mount(openWorkspace(null), {});
      const findDueErase = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Xóa vĩnh viễn…",
        );
      const findDueFold = () =>
        view.find(
          (n) =>
            n.type === "button" && n.text().includes("Hồ sơ hết hạn đồng ý"),
        );
      await view.waitFor(() => findDueFold() !== null);
      findDueFold().props.onClick();
      await view.flush();
      assert.equal(findDueErase()?.props.disabled, true);
    } finally {
      candidateCommands.purge(fixture.session);
      view.unmount();
    }
  }
});

test("CompanyWorkspace keeps IntakeDialog and its draft/idempotency key across transient blocked outages and closes fail-closed on lost access or authority change", async () => {
  const { CompanyWorkspace: HarnessCompanyWorkspace } = loadTsxModule(
    "apps/desktop/src/companies/workspace.tsx",
  );
  const { MemorySessionState: HarnessSessionState } = loadTsxModule(
    "packages/api-client/src/session.ts",
  );
  const { intakeFor: harnessIntakeFor } = loadTsxModule(
    "apps/desktop/src/screening/store.ts",
  );

  const findIn = (node, pred) => {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const hit = findIn(child, pred);
      if (hit) return hit;
    }
    return null;
  };

  const identityA = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "recruiter.nap1",
    display_name: "Nguyễn Minh Anh",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const identityB = {
    ...identityA,
    user_id: "00000000-0000-4000-8000-000000000099",
    session_id: "00000000-0000-4000-8000-000000000098",
    login_name: "recruiter.other",
  };
  const session = new HarnessSessionState({
    instanceId: identityA.instance_id,
    realmKey: TEST_CONFIG.realm_key,
    mode: "standalone",
    origin: TEST_CONFIG.api_origin,
    timeoutMs: 1000,
  });
  assert.equal(
    session.accept(session.ticket(), {
      token: "synthetic-nap1-token",
      identity: identityA,
    }),
    true,
  );

  const readyPosition = {
    id: "pos-1",
    company_id: "comp-1",
    title: "Kỹ sư Backend (mẫu)",
    revision: 2,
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

  let currentPermissions = [
    "company.read",
    "position.read",
    "candidate.read",
    "candidate.write",
  ];
  let failCreateRun = true;
  const runCreateKeys = [];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: currentPermissions,
          },
        };
      }
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [sampleCompany()],
            next_after: null,
            constraints: COMPANY_CONSTRAINTS,
          },
        };
      }
      if (apiPath === "/staff/v1/company-owners") {
        return {
          response: { ok: true, status: 200 },
          data: { items: OWNERS, next_after: null },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}") {
        return {
          response: { ok: true, status: 200 },
          data: sampleCompany(),
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [readyPosition],
            next_after: null,
            constraints: {
              title_characters: 200,
              jd_content_characters: 20000,
              jd_source_characters: 500,
              search_characters: 120,
              max_page_size: 50,
            },
          },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: readyPosition };
      }
      if (
        apiPath ===
          "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions" ||
        apiPath ===
          "/staff/v1/companies/{company_id}/positions/{position_id}/job-source-versions"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after_version: null },
        };
      }
      if (
        apiPath ===
        "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [],
            next_after_version: null,
            bounds: {
              text_characters: 2000,
              decimal_characters: 12,
              criteria_limit: 20,
              interval_limit: 10,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/screening-runs") {
        return { response: { ok: true, status: 200 }, data: { items: [] } };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null, sort: "total_desc" },
        };
      }
      if (apiPath === "/staff/v1/candidates/metadata") {
        return {
          response: { ok: true, status: 200 },
          data: sampleMetadata(),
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
        return {
          response: { ok: true, status: 200 },
          data:
            file.name === "cv-1.pdf"
              ? {
                  display_name: "",
                  contacts: [{ kind: "email", value: "mot@example.test" }],
                }
              : {
                  display_name: "Trần Hai",
                  contacts: [{ kind: "email", value: "hai@example.test" }],
                },
        };
      }
      if (apiPath === "/staff/v1/screening-runs") {
        runCreateKeys.push(options.params.header["Idempotency-Key"]);
        if (failCreateRun) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "UPSTREAM_TIMEOUT", message: "Mất kết nối." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { run: { id: "run-nap-1" } },
        };
      }
      if (apiPath === "/staff/v1/candidates") {
        return {
          response: { ok: false, status: 401 },
          error: { code: "AUTH_DENIED", message: "Dừng kiểm thử." },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const baseProps = {
    presentation: "positions",
    selectedId: "comp-1",
    session,
    access: {
      configuration: TEST_CONFIG,
      session,
      recheck: async () => true,
    },
    onSelect: noop,
    blocked: false,
    onOpenPosition: noop,
  };

  const hadLocation = "location" in globalThis.window;
  const prevLocation = globalThis.window.location;
  globalThis.window.location = { hash: "" };

  const view = mount(HarnessCompanyWorkspace, baseProps);
  const openIntakeFromEntry = async () => {
    const positionBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text().includes("Kỹ sư Backend (mẫu)"),
      );
    const applicantsTab = () =>
      view.find(
        (n) =>
          n.type === "button" &&
          n.props.role === "tab" &&
          n.text().trim() === "Hồ sơ",
      );
    if (!applicantsTab()) {
      await view.waitFor(() => positionBtn() !== null);
      positionBtn().props.onClick();
      await view.flush();
      await view.waitFor(() => applicantsTab() !== null);
    }
    applicantsTab().props.onClick();
    await view.flush();
    const entrySection = () =>
      view.find((n) => n.props["aria-labelledby"] === "screening-pos-1");
    await view.waitFor(() => entrySection() !== null);
    const openBtn = findIn(
      entrySection(),
      (n) => n.type === "button" && n.text().includes("Nạp CV"),
    );
    assert.ok(openBtn);
    openBtn.props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.find((n) => n.props.role === "dialog") !== null &&
        !view.text().includes("Đang tải chính sách ứng viên"),
    );
  };

  try {
    await openIntakeFromEntry();
    assert.equal(view.findAll((n) => n.props.role === "dialog").length, 1);

    const picker = view.find(
      (n) => n.type === "input" && n.props.type === "file",
    );
    assert.ok(picker);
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
        view.text().includes("Bắt đầu nạp 2 CV") &&
        view.text().includes("Cần xử lý (1)") &&
        !view.text().includes("Đang kiểm tra trùng"),
    );

    const nameInput = view.find(
      (n) => n.props["aria-label"] === "Họ và tên của cv-1.pdf",
    );
    assert.ok(nameInput);
    nameInput.props.onChange({ target: { value: "Nguyễn Đã Sửa" } });
    await view.flush();

    const readyToggle = view.find(
      (n) => n.props["data-ready-toggle"] !== undefined,
    );
    assert.ok(readyToggle);
    readyToggle.props.onClick();
    await view.flush();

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
    view.find((n) => n.props["data-field"] === "synthetic").props.onClick();
    await view.flush();

    const intakeForm = () =>
      view.find((n) => n.type === "form" && n.props["aria-label"] === "Nạp CV");
    intakeForm().props.onSubmit({ preventDefault() {} });
    await view.flush();
    await view.waitFor(
      () =>
        runCreateKeys.length === 1 &&
        view.find(
          (n) =>
            n.type === "input" && n.props["aria-label"] === "Tên lượt sàng lọc",
        )?.props.disabled === true,
    );

    // Transient outage: blocked=true hides company/position DOM but keeps IntakeDialog mounted.
    view.rerender({ ...baseProps, blocked: true });
    await view.flush();
    assert.ok(view.text().includes("Kết nối gián đoạn"));
    assert.equal(
      view.find((n) => n.props.className?.includes("company-workspace")),
      null,
    );
    assert.equal(view.text().includes("Công ty Mẫu Phương Đông"), false);
    assert.equal(view.findAll((n) => n.props.role === "dialog").length, 1);
    assert.ok(view.text().includes("Bắt đầu nạp 2 CV"));
    assert.ok(view.text().includes("cv-1.pdf"));
    assert.ok(view.text().includes("cv-2.pdf"));
    assert.ok(view.text().includes("Nguyễn Đã Sửa"));
    assert.equal(
      view.find(
        (n) =>
          n.type === "input" && n.props["aria-label"] === "Tên lượt sàng lọc",
      )?.props.disabled,
      true,
    );

    // Recovery: blocked=false reloads workspace while keeping the exact same IntakeDialog & Idempotency-Key.
    failCreateRun = false;
    view.rerender({ ...baseProps, blocked: false });
    await view.flush();
    await view.waitFor(() => view.text().includes("Công ty Mẫu Phương Đông"));
    assert.equal(view.findAll((n) => n.props.role === "dialog").length, 1);

    intakeForm().props.onSubmit({ preventDefault() {} });
    await view.flush();
    await view.waitFor(
      () =>
        runCreateKeys.length === 2 &&
        view.find((n) => n.props.role === "dialog") === null,
    );
    assert.equal(runCreateKeys[1], runCreateKeys[0]);
    assert.ok(globalThis.window.location.hash.endsWith("screening/run-nap-1"));
    harnessIntakeFor(session, "run-nap-1")?.stop();

    // Fail-closed 1: losing candidate.write after blocked->false closes IntakeDialog and never auto-reopens it.
    await openIntakeFromEntry();
    view.rerender({ ...baseProps, blocked: true });
    await view.flush();
    assert.equal(view.findAll((n) => n.props.role === "dialog").length, 1);

    currentPermissions = ["company.read", "position.read", "candidate.read"];
    view.rerender({ ...baseProps, blocked: false });
    await view.flush();
    await view.waitFor(
      () => view.find((n) => n.props.role === "dialog") === null,
    );

    currentPermissions = [
      "company.read",
      "position.read",
      "candidate.read",
      "candidate.write",
    ];
    view.rerender({ ...baseProps, blocked: true });
    await view.flush();
    view.rerender({ ...baseProps, blocked: false });
    await view.flush();
    await view.waitFor(() => view.text().includes("Công ty Mẫu Phương Đông"));
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );

    // Fail-closed 2: switching authority/account immediately closes an open IntakeDialog.
    await openIntakeFromEntry();
    assert.equal(view.findAll((n) => n.props.role === "dialog").length, 1);
    session.clear();
    assert.equal(
      session.accept(session.ticket(), {
        token: "synthetic-nap1-token-b",
        identity: identityB,
      }),
      true,
    );
    view.rerender({ ...baseProps });
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
  } finally {
    harnessIntakeFor(session, "run-nap-1")?.stop();
    session.clear();
    view.unmount();
    if (hadLocation) globalThis.window.location = prevLocation;
    else delete globalThis.window.location;
  }
});
