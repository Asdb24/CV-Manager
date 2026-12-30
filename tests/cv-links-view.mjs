import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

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
          fileName: url,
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
const { CvLinksBlindSection, CvLinksSection } =
  await import("../apps/desktop/src/documents/links.tsx");

const model = loadTsxModule("apps/desktop/src/documents/links-model.ts");
const { pdfLinks } = loadTsxModule("apps/desktop/src/documents/client.ts");
const { PDF_READING_TIMEOUT_MS } = loadTsxModule(
  "apps/desktop/src/documents/timeouts.ts",
);
const {
  LINK_KIND_LABELS,
  LINKS_BLIND_NOTE,
  LINKS_EMPTY,
  LINKS_FAILED,
  LINKS_LOADING,
  LINKS_OPEN_FAILED,
  LINKS_SUBTITLE,
  LINKS_TITLE,
  linksOmittedText,
  linksUnreadPagesText,
  openLink,
  openLinkLabel,
} = model;

const LINKS_PATH =
  "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/links";
const GITHUB_PATH =
  "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/github";
const GITHUB_SUMMARY_PATH = `${GITHUB_PATH}/summaries/{summary_id}`;
const APP_1 = "11111111-1111-4111-8111-111111111101";
const APP_2 = "11111111-1111-4111-8111-111111111102";
const POS_1 = "22222222-2222-4222-8222-222222222201";
const RUBRIC_1 = "33333333-3333-4333-8333-333333333301";
const TARGET_1 = { candidate_id: "cand-1", revision: 1 };
const TARGET_2 = { candidate_id: "cand-2", revision: 1 };

function renderWithUi(element) {
  return renderToStaticMarkup(
    React.createElement(
      UIProvider,
      null,
      React.createElement(TooltipProvider, null, element),
    ),
  );
}

let sessionSeq = 0;

function makeSession(handlers = {}) {
  const n = String(++sessionSeq).padStart(12, "0");
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: `00000000-0000-4000-8000-${n}`,
    login_name: "synthetic-staff",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-cv-links-view",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), { token: "synthetic-token", identity });
  session.client = (clientOptions) => ({
    GET: async (apiPath, options) =>
      handlers.GET
        ? handlers.GET(apiPath, options, clientOptions)
        : {
            response: { ok: false, status: 404, headers: new Headers() },
            error: {},
          },
    POST: async (apiPath, options) =>
      handlers.POST
        ? handlers.POST(apiPath, options, clientOptions)
        : {
            response: { ok: false, status: 404, headers: new Headers() },
            error: {},
          },
    DELETE: async (apiPath, options) =>
      handlers.DELETE
        ? handlers.DELETE(apiPath, options, clientOptions)
        : { response: { ok: true, status: 204 }, data: undefined },
  });
  return session;
}

function withGlobals(patch, run) {
  const saved = new Map();
  for (const [key, value] of Object.entries(patch)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
  return Promise.resolve()
    .then(run)
    .finally(() => {
      for (const [key, descriptor] of saved) {
        if (descriptor === undefined) delete globalThis[key];
        else Object.defineProperty(globalThis, key, descriptor);
      }
    });
}

test("labels, copy and omitted/action text match exact Vietnamese wording", () => {
  assert.equal(LINKS_TITLE, "Đường dẫn trong CV");
  assert.equal(
    LINKS_SUBTITLE,
    "Lấy từ nội dung CV, chưa kiểm chứng. Xem kỹ địa chỉ trước khi mở.",
  );
  assert.equal(LINKS_LOADING, "Đang tìm đường dẫn…");
  assert.equal(
    LINKS_FAILED,
    "Chưa tìm được đường dẫn. Kiểm tra kết nối rồi bấm Thử lại.",
  );
  assert.equal(LINKS_EMPTY, "Không tìm thấy đường dẫn trong nội dung CV.");
  assert.equal(
    LINKS_OPEN_FAILED,
    "Chưa mở được trình duyệt. Bạn có thể chép địa chỉ và mở bằng tay.",
  );
  assert.equal(
    LINKS_BLIND_NOTE,
    "Đường dẫn trong CV được ẩn khi chấm ẩn danh vì có thể lộ tên.",
  );
  assert.deepEqual(LINK_KIND_LABELS, {
    github: "GitHub",
    linkedin: "LinkedIn",
    web: "Trang khác",
  });
  assert.equal(linksOmittedText(0), null);
  assert.equal(linksOmittedText(4), "Còn 4 đường dẫn khác không hiện.");
  assert.equal(linksUnreadPagesText(0), null);
  assert.equal(
    linksUnreadPagesText(2),
    "Có 2 trang phần mềm không đọc được chữ, đường dẫn ở đó có thể bị thiếu.",
  );
  assert.equal(
    openLinkLabel("https://github.com/ung-vien-mau"),
    "Mở https://github.com/ung-vien-mau bằng trình duyệt",
  );
});

test("pdfLinks uses PDF_READING_TIMEOUT_MS", async () => {
  const seen = [];
  const session = makeSession({
    GET: async (apiPath, options, clientOptions) => {
      seen.push({ apiPath, options, clientOptions });
      return {
        response: { ok: true, status: 200 },
        data: {
          document_id: "doc-1",
          links: [],
          omitted: 0,
          unread_pages: 0,
        },
      };
    },
  });
  const controller = new AbortController();
  const report = await pdfLinks(session, TARGET_1, "doc-1", controller.signal);
  assert.equal(report.document_id, "doc-1");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].apiPath, LINKS_PATH);
  assert.equal(seen[0].clientOptions?.timeoutMs, PDF_READING_TIMEOUT_MS);
  assert.equal(seen[0].options.signal, controller.signal);
});

test("openLink uses shell when present, window.open otherwise, and refuses non-web URLs", async () => {
  const invoked = [];
  await withGlobals(
    {
      __TAURI__: {
        core: {
          invoke: async (command, args) => {
            invoked.push([command, args]);
            return null;
          },
        },
        event: { listen: async () => () => {} },
      },
      window: undefined,
    },
    async () => {
      await openLink("https://github.com/ung-vien-mau");
      assert.deepEqual(invoked, [
        ["open_link", { url: "https://github.com/ung-vien-mau" }],
      ]);

      for (const bad of [
        "",
        "javascript:alert(1)",
        "file:///C:/Windows/win.ini",
        "mailto:ung-vien-mau@example.com",
        "github.com/ung-vien-mau",
      ]) {
        await assert.rejects(openLink(bad), /^Error: LINK_REFUSED$/u, bad);
      }
      assert.equal(invoked.length, 1);
    },
  );

  for (const shellError of ["LINK_REFUSED", "LINK_FAILED"]) {
    await withGlobals(
      {
        __TAURI__: {
          core: { invoke: async () => Promise.reject(shellError) },
          event: { listen: async () => () => {} },
        },
      },
      async () => {
        await assert.rejects(
          openLink("https://example.com/cv"),
          new RegExp(`^Error: ${shellError}$`, "u"),
        );
      },
    );
  }

  await withGlobals(
    {
      __TAURI__: {
        core: { invoke: async () => Promise.reject(new Error("boom")) },
        event: { listen: async () => () => {} },
      },
    },
    async () => {
      await assert.rejects(
        openLink("https://example.com/cv"),
        /^Error: LINK_FAILED$/u,
      );
    },
  );

  const opened = [];
  await withGlobals(
    {
      __TAURI__: undefined,
      window: {
        open(url, target, features) {
          opened.push([url, target, features]);
          // Browsers return null when noopener is requested; that is still a success.
          return null;
        },
      },
    },
    async () => {
      await openLink("http://example.com/ho-so");
      await openLink("https://example.com:8080/path?tab=1#sec");
      assert.deepEqual(opened, [
        ["http://example.com/ho-so", "_blank", "noopener,noreferrer"],
        [
          "https://example.com:8080/path?tab=1#sec",
          "_blank",
          "noopener,noreferrer",
        ],
      ]);
      for (const bad of [
        "javascript:alert(1)",
        "file:///C:/Windows/win.ini",
        "mailto:ung-vien-mau@example.com",
      ]) {
        await assert.rejects(openLink(bad), /^Error: LINK_REFUSED$/u, bad);
      }
      assert.equal(opened.length, 2);
    },
  );

  await withGlobals({ __TAURI__: undefined, window: undefined }, async () => {
    await assert.rejects(
      openLink("https://example.com/cv"),
      /^Error: LINK_UNAVAILABLE$/u,
    );
  });
});

test("SSR markup of CvLinksSection and CvLinksBlindSection matches review structure", () => {
  const session = makeSession();
  const loadingHtml = renderWithUi(
    React.createElement(CvLinksSection, {
      session,
      target: TARGET_1,
      documentId: "doc-1",
      headingLevel: 3,
    }),
  );
  assert.ok(loadingHtml.includes(LINKS_TITLE));
  assert.ok(loadingHtml.includes(LINKS_SUBTITLE));
  assert.ok(loadingHtml.includes('role="status"'));
  assert.ok(loadingHtml.includes(LINKS_LOADING));

  const blindHtml = renderWithUi(
    React.createElement(CvLinksBlindSection, { headingLevel: 3 }),
  );
  assert.ok(blindHtml.includes(LINKS_TITLE));
  assert.ok(blindHtml.includes(LINKS_BLIND_NOTE));
  assert.equal(blindHtml.includes("https://"), false);
  assert.equal(blindHtml.includes("<a "), false);
});

test("CvLinksSection covers loading, links, omitted note, open failure, empty, retry and abort", async () => {
  const { CvLinksSection: HarnessLinks } = loadTsxModule(
    "apps/desktop/src/documents/links.tsx",
  );

  let mode = "pending";
  let resolvePending;
  const signals = [];
  let retryCalls = 0;

  const session = makeSession({
    GET: (apiPath, options) => {
      assert.equal(apiPath, LINKS_PATH);
      signals.push(options.signal);
      if (mode === "pending") {
        return new Promise((resolve) => {
          resolvePending = resolve;
        });
      }
      if (mode === "empty") {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            document_id: "doc-empty",
            links: [],
            omitted: 0,
            unread_pages: 0,
          },
        });
      }
      if (mode === "server-error") {
        retryCalls += 1;
        if (retryCalls === 1) {
          return Promise.resolve({
            response: { ok: false, status: 503 },
            error: {
              code: "PDF_LINKS_UNAVAILABLE",
              message: "Hiện chưa tìm được đường dẫn trong CV.",
            },
          });
        }
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            document_id: "doc-retry",
            links: [
              {
                kind: "web",
                url: "https://example.com/sau-khi-thu-lai",
                page: 1,
                account: null,
              },
            ],
            omitted: 0,
            unread_pages: 0,
          },
        });
      }
      if (mode === "unstructured-error") {
        return Promise.resolve({
          response: { ok: false, status: 502 },
          error: "bad gateway",
        });
      }
      if (mode === "network-error") {
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      return Promise.resolve({
        response: { ok: true, status: 200 },
        data: {
          document_id: options.params.path.document_id,
          links: [
            {
              kind: "github",
              url: "https://github.com/ung-vien-mau",
              page: 1,
              account: "ung-vien-mau",
            },
            {
              kind: "linkedin",
              url: "https://vn.linkedin.com/in/ung-vien-mau",
              page: 1,
              account: null,
            },
            {
              kind: "web",
              url: "https://ung-vien-mau.github.io",
              page: 2,
              account: null,
            },
          ],
          omitted: 3,
          unread_pages: 0,
        },
      });
    },
  });

  const view = mount(HarnessLinks, {
    session,
    target: TARGET_1,
    documentId: "doc-1",
    headingLevel: 3,
  });
  try {
    // 1. Loading state while request is in flight.
    assert.ok(view.text().includes(LINKS_LOADING));
    assert.ok(view.find((node) => node.props.role === "status"));

    // 2. Ready state: labels, selectable non-anchor URLs, pages, aria-labels, omitted note.
    resolvePending({
      response: { ok: true, status: 200 },
      data: {
        document_id: "doc-1",
        links: [
          {
            kind: "github",
            url: "https://github.com/ung-vien-mau",
            page: 1,
            account: "ung-vien-mau",
          },
          {
            kind: "linkedin",
            url: "https://vn.linkedin.com/in/ung-vien-mau",
            page: 1,
            account: null,
          },
          {
            kind: "web",
            url: "https://ung-vien-mau.github.io",
            page: 2,
            account: null,
          },
        ],
        omitted: 3,
        unread_pages: 0,
      },
    });
    await view.waitFor(() =>
      view.text().includes("https://github.com/ung-vien-mau"),
    );
    assert.equal(
      view.findAll((node) => node.type === "a").length,
      0,
      "URLs must be selectable text, never anchor tags",
    );
    assert.equal(view.findAll((node) => node.type === "li").length, 3);
    assert.ok(view.text().includes("GitHub"));
    assert.ok(view.text().includes("LinkedIn"));
    assert.ok(view.text().includes("Trang khác"));
    assert.ok(view.text().includes("Trang 1"));
    assert.ok(view.text().includes("Trang 2"));
    assert.ok(view.text().includes("Còn 3 đường dẫn khác không hiện."));
    const openGitHub = view.find(
      (node) =>
        node.type === "button" &&
        node.props["aria-label"] ===
          "Mở https://github.com/ung-vien-mau bằng trình duyệt",
    );
    assert.ok(openGitHub);

    // 3. Open failure alert and recovery on retry click.
    const opened = [];
    let shouldFailOpen = true;
    await withGlobals(
      {
        __TAURI__: {
          core: {
            invoke: async (command, args) => {
              if (shouldFailOpen) return Promise.reject("LINK_FAILED");
              opened.push([command, args]);
              return null;
            },
          },
          event: { listen: async () => () => {} },
        },
      },
      async () => {
        openGitHub.props.onClick();
        await view.waitFor(() => view.text().includes(LINKS_OPEN_FAILED));
        assert.ok(view.find((node) => node.props.role === "alert"));

        shouldFailOpen = false;
        openGitHub.props.onClick();
        await view.waitFor(() => !view.text().includes(LINKS_OPEN_FAILED));
        assert.deepEqual(opened, [
          ["open_link", { url: "https://github.com/ung-vien-mau" }],
        ]);
      },
    );

    // 4. Empty state.
    mode = "empty";
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-empty",
      headingLevel: 3,
    });
    await view.waitFor(() => view.text().includes(LINKS_EMPTY));
    assert.equal(view.findAll((node) => node.type === "ul").length, 0);

    // 5. Structured server error + retry succeeds.
    mode = "server-error";
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-retry",
      headingLevel: 3,
    });
    await view.waitFor(() =>
      view.text().includes("Hiện chưa tìm được đường dẫn trong CV."),
    );
    assert.ok(view.find((node) => node.props.role === "alert"));
    const retryBtn = view.find(
      (node) => node.type === "button" && node.text() === "Thử lại",
    );
    assert.ok(retryBtn);
    retryBtn.props.onClick();
    await view.waitFor(() =>
      view.text().includes("https://example.com/sau-khi-thu-lai"),
    );

    // 6. Unstructured server error and network error fall back to LINKS_FAILED.
    mode = "unstructured-error";
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-502",
      headingLevel: 3,
    });
    await view.waitFor(() => view.text().includes(LINKS_FAILED));

    mode = "network-error";
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-net",
      headingLevel: 3,
    });
    await view.waitFor(() => view.text().includes(LINKS_FAILED));

    // 7. Switching CV aborts the previous request and starts blank; switching candidate clears state.
    mode = "pending";
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-slow",
      headingLevel: 3,
    });
    const slowSignal = signals.at(-1);
    assert.equal(slowSignal.aborted, false);

    mode = "ready";
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-fast",
      headingLevel: 3,
    });
    assert.equal(slowSignal.aborted, true);
    await view.waitFor(() =>
      view.text().includes("https://github.com/ung-vien-mau"),
    );

    mode = "pending";
    view.rerender({
      session,
      target: TARGET_2,
      documentId: "doc-fast",
      headingLevel: 3,
    });
    assert.ok(view.text().includes(LINKS_LOADING));
    assert.equal(
      view.text().includes("https://github.com/ung-vien-mau"),
      false,
    );
  } finally {
    view.unmount();
  }
});

test("CvLinksSection wires GithubPanel per account, blind mode and open errors", async () => {
  const { CvLinksSection: HarnessLinks } = loadTsxModule(
    "apps/desktop/src/documents/links.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const FETCH_LABEL = "Lấy thông tin GitHub";
  const projectUrl = "https://github.com/ung-vien-mot/du-an-mau";

  const reportsByDoc = {
    "doc-same-account": {
      document_id: "doc-same-account",
      links: [
        {
          kind: "github",
          url: "https://github.com/Ung-Vien-Mau",
          page: 1,
          account: "Ung-Vien-Mau",
        },
        {
          kind: "github",
          url: "https://github.com/ung-vien-mau/du-an-1",
          page: 1,
          account: "ung-vien-mau",
        },
        {
          kind: "github",
          url: "https://github.com/explore",
          page: 2,
          account: null,
        },
        {
          kind: "linkedin",
          url: "https://linkedin.com/in/ung-vien-mau",
          page: 2,
          account: null,
        },
      ],
      omitted: 0,
      unread_pages: 0,
    },
    "doc-two-accounts": {
      document_id: "doc-two-accounts",
      links: [
        {
          kind: "github",
          url: "https://github.com/ung-vien-mot",
          page: 1,
          account: "ung-vien-mot",
        },
        {
          kind: "github",
          url: "https://github.com/UNG-VIEN-MOT/du-an-phu",
          page: 1,
          account: "UNG-VIEN-MOT",
        },
        {
          kind: "github",
          url: "https://github.com/ung-vien-hai/du-an-hai",
          page: 2,
          account: "ung-vien-hai",
        },
      ],
      omitted: 0,
      unread_pages: 0,
    },
  };

  let linksGets = 0;
  const githubPosts = [];
  const session = makeSession({
    GET: async (apiPath, options) => {
      assert.equal(apiPath, LINKS_PATH);
      linksGets += 1;
      const docId = options.params.path.document_id;
      return {
        response: { ok: true, status: 200 },
        data: reportsByDoc[docId],
      };
    },
    POST: async (apiPath, options) => {
      assert.equal(apiPath, GITHUB_PATH);
      const account = options.body.account;
      githubPosts.push(account);
      return {
        response: { ok: true, status: 200 },
        data: {
          profile: {
            account,
            url: `https://github.com/${account}`,
            display_name: "Ứng Viên Mẫu",
            bio: "Hồ sơ mẫu.",
            created_at: "2022-01-10T08:00:00Z",
            public_repositories: 1,
            projects: [
              {
                name: "du-an-mau",
                url: `https://github.com/${account}/du-an-mau`,
                description: "Dự án kiểm thử mở trình duyệt.",
                language: "Python",
                stars: 2,
                fork: false,
                archived: false,
                pushed_at: "2026-11-10T08:00:00Z",
              },
            ],
            languages: ["Python"],
            fetched_at: "2026-12-20T09:00:00Z",
          },
          summary_id: null,
          summary_message:
            "AI tại máy chưa dùng được nên chưa có phần tóm tắt.",
        },
      };
    },
  });

  const fetchButtons = (view) =>
    view.findAll(
      (node) => node.type === "button" && node.text().trim() === FETCH_LABEL,
    );

  setHarnessBlind(false);
  const view = mount(HarnessLinks, {
    session,
    target: TARGET_1,
    documentId: "doc-same-account",
    headingLevel: 3,
  });
  try {
    // 1. Two links for the same account (differing only in case) and a reserved page
    //    render one fetch button under the first link of that account.
    await view.waitFor(() =>
      view.text().includes("https://github.com/ung-vien-mau/du-an-1"),
    );
    assert.equal(githubPosts.length, 0);
    assert.equal(fetchButtons(view).length, 1);
    const sameItems = view.findAll((node) => node.type === "li");
    assert.equal(sameItems.length, 4);
    assert.ok(sameItems[0].text().includes(FETCH_LABEL));
    assert.ok(sameItems[0].text().includes("Ung-Vien-Mau"));
    assert.equal(sameItems[1].text().includes(FETCH_LABEL), false);
    assert.equal(sameItems[2].text().includes(FETCH_LABEL), false);
    assert.equal(sameItems[3].text().includes(FETCH_LABEL), false);

    // 2. Two distinct GitHub accounts render two fetch buttons, under the first row of each.
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-two-accounts",
      headingLevel: 3,
    });
    await view.waitFor(() =>
      view.text().includes("https://github.com/ung-vien-hai/du-an-hai"),
    );
    assert.equal(fetchButtons(view).length, 2);
    const twoItems = view.findAll((node) => node.type === "li");
    assert.equal(twoItems.length, 3);
    assert.ok(twoItems[0].text().includes(FETCH_LABEL));
    assert.equal(twoItems[1].text().includes(FETCH_LABEL), false);
    assert.ok(twoItems[2].text().includes(FETCH_LABEL));

    // 3. Opening a project inside GithubPanel surfaces its open error with the project URL.
    fetchButtons(view)[0].props.onClick();
    await view.waitFor(() => view.text().includes("du-an-mau"));
    assert.deepEqual(githubPosts, ["ung-vien-mot"]);
    const openProject = view.find(
      (node) =>
        node.type === "button" && node.props["aria-label"] === "Mở du-an-mau",
    );
    assert.ok(openProject);

    const opened = [];
    let failOpen = true;
    await withGlobals(
      {
        __TAURI__: {
          core: {
            invoke: async (command, args) => {
              if (failOpen) return Promise.reject("LINK_FAILED");
              opened.push([command, args]);
              return null;
            },
          },
          event: { listen: async () => () => {} },
        },
      },
      async () => {
        openProject.props.onClick();
        await view.waitFor(() => view.text().includes(LINKS_OPEN_FAILED));
        assert.ok(
          view.find(
            (node) =>
              node.props.role === "alert" &&
              node.text().includes(LINKS_OPEN_FAILED) &&
              node.text().includes(projectUrl),
          ),
        );

        failOpen = false;
        openProject.props.onClick();
        await view.waitFor(() => !view.text().includes(LINKS_OPEN_FAILED));
        assert.deepEqual(opened, [["open_link", { url: projectUrl }]]);
      },
    );

    // 4. Enabling blind scoring hides links and GithubPanel, wipes memory, and blocks requests.
    const getsBeforeBlind = linksGets;
    setHarnessBlind(true);
    await view.waitFor(() => view.text().includes(LINKS_BLIND_NOTE));
    assert.equal(fetchButtons(view).length, 0);
    assert.equal(
      view.findAll(
        (node) =>
          node.type === "section" &&
          node.props["aria-label"] === "Thông tin GitHub",
      ).length,
      0,
    );
    assert.equal(
      view.text().includes("https://github.com/ung-vien-mot"),
      false,
    );
    assert.equal(
      view.text().includes("https://github.com/ung-vien-hai/du-an-hai"),
      false,
    );
    assert.equal(view.text().includes("du-an-mau"), false);
    assert.equal(view.text().includes("Hồ sơ mẫu."), false);

    // Switching CV while blind makes zero /links requests.
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-same-account",
      headingLevel: 3,
    });
    await view.flush();
    assert.equal(linksGets, getsBeforeBlind);
    assert.ok(view.text().includes(LINKS_BLIND_NOTE));

    // Turning blind scoring off reloads links and leaves GithubPanel clean (old data gone).
    setHarnessBlind(false);
    await view.waitFor(() =>
      view.text().includes("https://github.com/Ung-Vien-Mau"),
    );
    assert.equal(fetchButtons(view).length, 1);
    assert.equal(view.text().includes("Hồ sơ mẫu."), false);
  } finally {
    view.unmount();
    setHarnessBlind(false);
    session.clear();
  }
});

test("CvLinksSection shows unread_pages warning both with links and when empty", async () => {
  const { CvLinksSection: HarnessLinks } = loadTsxModule(
    "apps/desktop/src/documents/links.tsx",
  );
  const reports = {
    "doc-with-links": {
      document_id: "doc-with-links",
      links: [
        {
          kind: "web",
          url: "https://example.com/cv",
          page: 1,
          account: null,
        },
      ],
      omitted: 0,
      unread_pages: 2,
    },
    "doc-empty-unread": {
      document_id: "doc-empty-unread",
      links: [],
      omitted: 0,
      unread_pages: 3,
    },
    "doc-empty-clean": {
      document_id: "doc-empty-clean",
      links: [],
      omitted: 0,
      unread_pages: 0,
    },
  };
  const session = makeSession({
    GET: async (apiPath, options) => {
      assert.equal(apiPath, LINKS_PATH);
      return {
        response: { ok: true, status: 200 },
        data: reports[options.params.path.document_id],
      };
    },
  });

  const view = mount(HarnessLinks, {
    session,
    target: TARGET_1,
    documentId: "doc-with-links",
    headingLevel: 3,
  });
  try {
    await view.waitFor(() => view.text().includes("https://example.com/cv"));
    assert.ok(
      view
        .text()
        .includes(
          "Có 2 trang phần mềm không đọc được chữ, đường dẫn ở đó có thể bị thiếu.",
        ),
    );

    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-empty-unread",
      headingLevel: 3,
    });
    await view.waitFor(() => view.text().includes(LINKS_EMPTY));
    assert.equal(view.findAll((node) => node.type === "ul").length, 0);
    assert.ok(
      view
        .text()
        .includes(
          "Có 3 trang phần mềm không đọc được chữ, đường dẫn ở đó có thể bị thiếu.",
        ),
    );

    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-empty-clean",
      headingLevel: 3,
    });
    await view.waitFor(
      () =>
        view.text().includes(LINKS_EMPTY) &&
        !view.text().includes("không đọc được chữ"),
    );
  } finally {
    view.unmount();
    session.clear();
  }
});

function installWindowTimers() {
  const win = globalThis.window;
  const realSet = win.setTimeout;
  const realClear = win.clearTimeout;
  let nextId = 1;
  const active = new Map();
  win.setTimeout = (cb, ms) => {
    if (!ms) return realSet(cb, ms);
    const id = nextId++;
    active.set(id, cb);
    return id;
  };
  win.clearTimeout = (id) => {
    if (!active.delete(id)) realClear(id);
  };
  return {
    pendingCount: () => active.size,
    runNext() {
      const next = active.entries().next();
      if (next.done) throw new Error("NO_PENDING_TIMER");
      const [id, cb] = next.value;
      active.delete(id);
      cb();
    },
    restore() {
      if (globalThis.window === win) {
        win.setTimeout = realSet;
        win.clearTimeout = realClear;
      }
    },
  };
}

function makeReviewGithubReport(account, summaryId = "sum-review-1") {
  return {
    profile: {
      account,
      url: `https://github.com/${account}`,
      display_name: "Ứng Viên Mẫu GitHub",
      bio: "Kỹ sư hệ thống tổng hợp.",
      created_at: "2021-04-10T08:30:00Z",
      public_repositories: 4,
      projects: [
        {
          name: "dich-vu-python",
          url: `https://github.com/${account}/dich-vu-python`,
          description: "API viết bằng FastAPI",
          language: "Python",
          stars: 5,
          fork: false,
          archived: false,
          pushed_at: "2026-11-15T09:00:00Z",
        },
      ],
      contributions: {
        partial: false,
        repositories: [
          {
            repository: "to-chuc/thu-vien-mau",
            url: `https://github.com/to-chuc/thu-vien-mau/pulls?q=is%3Apr+is%3Amerged+author%3A${account}`,
            merged_pull_requests: 2,
            last_merged_at: null,
            titles: ["Sửa lỗi đọc cấu hình"],
          },
        ],
      },
      languages: ["Python"],
      fetched_at: "2026-12-20T08:15:00Z",
    },
    summary_id: summaryId,
    summary_message: null,
  };
}

function makeReviewSession({
  onLinks,
  onGithub,
  onSummaryGet,
  onSummaryDelete,
  archived = false,
}) {
  const session = makeSession({
    POST: (apiPath, options) => {
      if (apiPath === GITHUB_PATH) {
        const res = onGithub?.(options);
        if (res) return Promise.resolve(res);
      }
      return Promise.resolve({
        response: { ok: false, status: 404, headers: new Headers() },
        error: {},
      });
    },
    DELETE: (apiPath, options) => {
      if (apiPath === GITHUB_SUMMARY_PATH) onSummaryDelete?.(options);
      return Promise.resolve({
        response: { ok: true, status: 204 },
        data: undefined,
      });
    },
    GET: (apiPath, options) => {
      if (apiPath === GITHUB_SUMMARY_PATH && onSummaryGet) {
        return Promise.resolve(onSummaryGet(options));
      }
      if (apiPath === LINKS_PATH) {
        const docId = options?.params?.path?.document_id ?? "doc-1";
        onLinks(docId);
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            document_id: docId,
            links:
              docId === "doc-2"
                ? []
                : [
                    {
                      kind: "github",
                      url: "https://github.com/ung-vien-mau-bi-mat",
                      page: 1,
                      account: "ung-vien-mau-bi-mat",
                    },
                  ],
            omitted: 0,
            unread_pages: 0,
          },
        });
      }
      if (apiPath === "/staff/v1/access") {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
            constraints: { reason_characters: 500 },
          },
        });
      }
      if (apiPath === "/staff/v1/applications/{application_id}") {
        const appId = options?.params?.path?.application_id ?? APP_1;
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            id: appId,
            candidate_id: appId === APP_2 ? "cand-2" : "cand-1",
            company_id: "comp-1",
            company_name: "Công ty Mẫu Phương Đông",
            position_id: POS_1,
            position_title: "Kỹ sư Backend",
            stage: "evaluating",
            stage_label: "Đang đánh giá",
            revision: 1,
            score: null,
            archived_at: null,
          },
        });
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        const candId = options?.params?.path?.candidate_id ?? "cand-1";
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            id: candId,
            display_name:
              candId === "cand-2" ? "Ứng Viên Thứ Hai" : "Ứng Viên Mẫu",
            consent_status: "active",
            consent_expires_at: "2099-01-01T00:00:00Z",
            archived_at: null,
            scope_id: "scope-1",
            privacy_epoch: "epoch-1",
            revision: 1,
            score: null,
          },
        });
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        const candId = options?.params?.path?.candidate_id ?? "cand-1";
        const docId = candId === "cand-2" ? "doc-2" : "doc-1";
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: docId,
                version_number: 1,
                file_name: `${docId}.pdf`,
                page_count: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
                revision: 1,
                byte_count: 100,
                content_digest: "d",
                created_at: "2026-12-01T00:00:00Z",
                parser_state: "complete",
              },
            ],
            next_after: null,
          },
        });
      }
      if (
        apiPath ===
        "/staff/v1/applications/{application_id}/ai-assessments/latest"
      ) {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: { job: null, proposal: null },
        });
      }
      if (apiPath === "/staff/v1/applications/{application_id}/assessments") {
        const appId = options?.params?.path?.application_id ?? APP_1;
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            application_id: appId,
            archived,
            ai: "idle",
            ai_reason: null,
            criteria: [
              {
                key: "python",
                title: "Kinh nghiệm Python",
                description: "Phát triển hệ thống Python",
                weight: "60",
                mandatory: null,
                levels: [1, 2, 3, 4, 5].map((level) => ({
                  level,
                  description: `Mức ${String(level)}`,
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
                  description: `Mức ${String(level)}`,
                })),
              },
            ],
            current_revision: 0,
            evidence_policy: {
              levels_by_citations: [3, 4, 5],
              experience_kinds: ["work_period", "job_text"],
              skill_only_max_level: 2,
            },
            facts: [],
            history: [],
            job: null,
            proposal: null,
            reason_characters: 500,
            reviewable_facts: 0,
            rubric_id: RUBRIC_1,
            rubric_version: 1,
            unavailable_reason: null,
          },
        });
      }
      if (apiPath === "/staff/v1/applications/{application_id}/timeline") {
        const appId = options?.params?.path?.application_id ?? APP_1;
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            application_id: appId,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "tl-v1",
            as_of: { year: 2026, month: 12 },
            spans: [],
            work_months: 0,
            omitted: 0,
            notes: [],
            notes_omitted: 0,
          },
        });
      }
      if (apiPath === "/staff/v1/applications/{application_id}/integrity") {
        const appId = options?.params?.path?.application_id ?? APP_1;
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            application_id: appId,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "ig-v1",
            items: [],
          },
        });
      }
      if (apiPath === "/staff/v1/applications/{application_id}/blind-pages") {
        const appId = options?.params?.path?.application_id ?? APP_1;
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            application_id: appId,
            state: "ready",
            document_id: appId === APP_2 ? "doc-2" : "doc-1",
            version_number: 1,
            marker: "[đã ẩn]",
            pages: [
              {
                page: 1,
                state: "extracted",
                text: "Kỹ năng: Python",
                reason: null,
              },
            ],
          },
        });
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction/facts"
      ) {
        const docId = options?.params?.path?.document_id ?? "doc-1";
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: { document_id: docId, version_number: 1, facts: [] },
        });
      }
      return Promise.resolve({
        response: { ok: false, status: 404, headers: new Headers() },
        error: {},
      });
    },
  });
  return session;
}

test("ReviewScreen hides CV links in blind mode without calling the server", async () => {
  const { ReviewScreen: HarnessReview } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  let linksCalls = 0;
  let githubCalls = 0;
  const session = makeReviewSession({
    onLinks: () => {
      linksCalls += 1;
    },
    onGithub: () => {
      githubCalls += 1;
    },
  });

  setHarnessBlind(true);
  const view = mount(HarnessReview, {
    session,
    applicationId: APP_1,
    openReview() {},
    blocked: false,
  });
  try {
    await view.waitFor(() => view.text().includes(LINKS_BLIND_NOTE));
    assert.equal(linksCalls, 0);
    assert.equal(githubCalls, 0);
    assert.equal(view.text().includes("Lấy thông tin GitHub"), false);
    assert.equal(view.text().includes("ung-vien-mau-bi-mat"), false);
    assert.equal(view.text().includes("https://github.com"), false);
  } finally {
    view.unmount();
    setHarnessBlind(false);
    session.clear();
  }
});

test("ReviewScreen scans CV links once and shares one GitHub fetch across Chấm điểm and Thông tin trong CV", async () => {
  const { ReviewScreen: HarnessReview } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  let linksCalls = 0;
  const githubPosts = [];
  const session = makeReviewSession({
    onLinks: () => {
      linksCalls += 1;
    },
    onGithub: (options) => {
      githubPosts.push(options.body);
      return {
        response: { ok: true, status: 200 },
        data: makeReviewGithubReport("ung-vien-mau-bi-mat", "sum-shared-1"),
      };
    },
    onSummaryGet: () => ({
      response: { ok: true, status: 200 },
      data: {
        state: "completed",
        queue_ahead: 0,
        result: {
          prompt_version: "gh-v1",
          items: [
            {
              project: "dich-vu-python",
              text_vi: "Dịch vụ web FastAPI",
              quote: "API viết bằng FastAPI",
            },
          ],
          matches: [
            {
              criterion_key: "python",
              source: "dich-vu-python",
              quote: "API viết bằng FastAPI",
            },
          ],
          dropped: 0,
        },
        error_code: null,
        message: null,
      },
    }),
  });

  setHarnessBlind(false);
  const view = mount(HarnessReview, {
    session,
    applicationId: APP_1,
    openReview() {},
    blocked: false,
  });
  const timers = installWindowTimers();
  try {
    await view.waitFor(() => view.text().includes("Lấy thông tin GitHub"));
    assert.equal(linksCalls, 1);

    // Fetch once from Chấm điểm tab -> sends application_id.
    view
      .find(
        (node) =>
          node.type === "button" &&
          node.text().trim() === "Lấy thông tin GitHub",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("AI đang đọc các dự án…"));
    assert.deepEqual(githubPosts, [
      { account: "ung-vien-mau-bi-mat", application_id: APP_1 },
    ]);

    timers.runNext();
    await view.waitFor(() =>
      view.text().includes("AI tìm giúp, chưa kiểm chứng"),
    );
    assert.ok(view.text().includes("Trên GitHub"));
    assert.ok(view.text().includes("dich-vu-python"));
    assert.ok(view.text().includes("“API viết bằng FastAPI”"));
    assert.ok(
      view
        .text()
        .includes("Trên GitHub: không thấy dự án liên quan đến tiêu chí này."),
    );

    // Switching to Thông tin trong CV reuses the same scan and GitHub result with zero extra calls.
    const factsTab = view.find(
      (node) =>
        node.props.role === "tab" && node.text().includes("Thông tin trong CV"),
    );
    factsTab.props.onClick();
    await view.waitFor(() =>
      view.text().includes("https://github.com/ung-vien-mau-bi-mat"),
    );
    assert.equal(linksCalls, 1);
    assert.equal(githubPosts.length, 1);
    assert.ok(view.text().includes("Ứng Viên Mẫu GitHub"));
    assert.ok(view.text().includes("Đã đóng góp cho"));
    assert.ok(view.text().includes("to-chuc/thu-vien-mau"));
    assert.ok(view.text().includes("Dịch vụ web FastAPI"));

    const scoreTab = view.find(
      (node) => node.props.role === "tab" && node.text().includes("Chấm điểm"),
    );
    scoreTab.props.onClick();
    await view.flush();
    assert.equal(linksCalls, 1);
    assert.equal(githubPosts.length, 1);
    assert.ok(view.text().includes("AI tìm giúp, chưa kiểm chứng"));
  } finally {
    view.unmount();
    timers.restore();
    setHarnessBlind(false);
    session.clear();
  }
});

test("ReviewScreen cancels running GitHub AI and drops late results when switching application mid-flight", async () => {
  const { ReviewScreen: HarnessReview } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const deleted = [];
  let resolveLatePoll;
  const session = makeReviewSession({
    onLinks: () => {},
    onGithub: () => ({
      response: { ok: true, status: 200 },
      data: makeReviewGithubReport("ung-vien-mau-bi-mat", "sum-switch-1"),
    }),
    onSummaryGet: () =>
      new Promise((resolve) => {
        resolveLatePoll = resolve;
      }),
    onSummaryDelete: (options) => {
      deleted.push(options.params.path.summary_id);
    },
  });

  setHarnessBlind(false);
  const view = mount(HarnessReview, {
    session,
    applicationId: APP_1,
    openReview() {},
    blocked: false,
  });
  const timers = installWindowTimers();
  try {
    await view.waitFor(() => view.text().includes("Lấy thông tin GitHub"));
    view
      .find(
        (node) =>
          node.type === "button" &&
          node.text().trim() === "Lấy thông tin GitHub",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("AI đang đọc các dự án…"));
    timers.runNext();
    await view.flush();

    // Switch to APP_2 while summary poll is still in flight.
    view.rerender({
      session,
      applicationId: APP_2,
      openReview() {},
      blocked: false,
    });
    await view.waitFor(() => view.text().includes("Ứng Viên Thứ Hai"));
    assert.deepEqual(deleted, ["sum-switch-1"]);

    // Late poll response from APP_1 must never appear on APP_2.
    resolveLatePoll({
      response: { ok: true, status: 200 },
      data: {
        state: "completed",
        queue_ahead: 0,
        result: {
          prompt_version: "gh-v1",
          items: [],
          matches: [
            {
              criterion_key: "python",
              source: "dich-vu-python",
              quote: "API viết bằng FastAPI",
            },
          ],
          dropped: 0,
        },
        error_code: null,
        message: null,
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    await view.flush();
    assert.equal(view.text().includes("dich-vu-python"), false);
    assert.equal(view.text().includes("API viết bằng FastAPI"), false);
  } finally {
    view.unmount();
    timers.restore();
    setHarnessBlind(false);
    session.clear();
  }
});

test("ReviewScreen cancels running GitHub AI when blind mode turns on and requires manual refetch after turning off", async () => {
  const { ReviewScreen: HarnessReview } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  let linksCalls = 0;
  let githubCalls = 0;
  const deleted = [];
  const session = makeReviewSession({
    onLinks: () => {
      linksCalls += 1;
    },
    onGithub: () => {
      githubCalls += 1;
      return {
        response: { ok: true, status: 200 },
        data: makeReviewGithubReport("ung-vien-mau-bi-mat", "sum-blind-1"),
      };
    },
    onSummaryDelete: (options) => {
      deleted.push(options.params.path.summary_id);
    },
  });

  setHarnessBlind(false);
  const view = mount(HarnessReview, {
    session,
    applicationId: APP_1,
    openReview() {},
    blocked: false,
  });
  const timers = installWindowTimers();
  try {
    await view.waitFor(() => view.text().includes("Lấy thông tin GitHub"));
    view
      .find(
        (node) =>
          node.type === "button" &&
          node.text().trim() === "Lấy thông tin GitHub",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("AI đang đọc các dự án…"));
    assert.equal(timers.pendingCount(), 1);

    // Enable blind mode mid-AI: sends DELETE cancel, clears timers, hides strip & links, makes no requests.
    const linksBeforeBlind = linksCalls;
    setHarnessBlind(true);
    await view.flush();
    assert.deepEqual(deleted, ["sum-blind-1"]);
    assert.equal(timers.pendingCount(), 0);
    assert.equal(view.text().includes("Lấy thông tin GitHub"), false);
    assert.equal(view.text().includes("ung-vien-mau-bi-mat"), false);
    assert.equal(view.text().includes("Trên GitHub"), false);
    assert.equal(linksCalls, linksBeforeBlind);

    // Turn blind mode off again: user must click fetch again (old state does not return).
    setHarnessBlind(false);
    await view.waitFor(() => view.text().includes("Lấy thông tin GitHub"));
    assert.equal(githubCalls, 1);
    assert.equal(view.text().includes("AI đang đọc các dự án…"), false);
    assert.equal(view.text().includes("Trên GitHub"), false);
  } finally {
    view.unmount();
    timers.restore();
    setHarnessBlind(false);
    session.clear();
  }
});

test("ReviewScreen hides GitHub strip on archived application while Thông tin trong CV fetches with application_id", async () => {
  const { ReviewScreen: HarnessReview } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  const githubPosts = [];
  const session = makeReviewSession({
    archived: true,
    onLinks: () => {},
    onGithub: (options) => {
      githubPosts.push(options.body);
      return {
        response: { ok: true, status: 200 },
        data: makeReviewGithubReport("ung-vien-mau-bi-mat", null),
      };
    },
  });

  setHarnessBlind(false);
  const view = mount(HarnessReview, {
    session,
    applicationId: APP_1,
    openReview() {},
    blocked: false,
  });
  try {
    await view.waitFor(() => view.text().includes("Hồ sơ đã lưu trữ."));
    assert.equal(view.text().includes("Lấy thông tin GitHub"), false);

    const factsTab = view.find(
      (node) =>
        node.props.role === "tab" && node.text().includes("Thông tin trong CV"),
    );
    factsTab.props.onClick();
    await view.waitFor(() => view.text().includes("Lấy thông tin GitHub"));
    view
      .find(
        (node) =>
          node.type === "button" &&
          node.text().trim() === "Lấy thông tin GitHub",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Ứng Viên Mẫu GitHub"));
    assert.deepEqual(githubPosts, [
      { account: "ung-vien-mau-bi-mat", application_id: APP_1 },
    ]);

    const scoreTab = view.find(
      (node) => node.props.role === "tab" && node.text().includes("Chấm điểm"),
    );
    scoreTab.props.onClick();
    await view.flush();
    assert.equal(
      view.find(
        (node) =>
          node.type === "section" &&
          node.props["aria-label"] === "GitHub: ung-vien-mau-bi-mat",
      ),
      null,
    );
    assert.equal(view.text().includes("Trên GitHub"), false);
  } finally {
    view.unmount();
    setHarnessBlind(false);
    session.clear();
  }
});

test("CvLinksSection defers scanning across CV switches while inactive", async () => {
  const { CvLinksSection: HarnessLinks } = loadTsxModule(
    "apps/desktop/src/documents/links.tsx",
  );
  const requested = [];
  const session = makeSession({
    GET: async (apiPath, options) => {
      assert.equal(apiPath, LINKS_PATH);
      const docId = options.params.path.document_id;
      requested.push(docId);
      return {
        response: { ok: true, status: 200 },
        data: {
          document_id: docId,
          links: [
            {
              kind: "web",
              url: `https://example.com/${docId}`,
              page: 1,
              account: null,
            },
          ],
          omitted: 0,
          unread_pages: 0,
        },
      };
    },
  });

  const view = mount(HarnessLinks, {
    session,
    target: TARGET_1,
    documentId: "doc-1",
    headingLevel: 3,
    active: false,
  });
  try {
    await view.flush();
    assert.deepEqual(requested, []);

    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-2",
      headingLevel: 3,
      active: false,
    });
    await view.flush();
    assert.deepEqual(requested, []);

    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-2",
      headingLevel: 3,
      active: true,
    });
    await view.waitFor(() => view.text().includes("https://example.com/doc-2"));
    assert.deepEqual(requested, ["doc-2"]);

    // Hide tab, switch to doc-3, then back to doc-2 while hidden: no background scan.
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-2",
      headingLevel: 3,
      active: false,
    });
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-3",
      headingLevel: 3,
      active: false,
    });
    await view.flush();
    assert.equal(view.text().includes("https://example.com/doc-2"), false);
    assert.deepEqual(requested, ["doc-2"]);

    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-2",
      headingLevel: 3,
      active: false,
    });
    await view.flush();
    assert.deepEqual(requested, ["doc-2"]);

    // Fresh target object with same candidate/revision does not refetch; revision change does.
    view.rerender({
      session,
      target: TARGET_1,
      documentId: "doc-2",
      headingLevel: 3,
      active: true,
    });
    await view.waitFor(() => view.text().includes("https://example.com/doc-2"));
    assert.deepEqual(requested, ["doc-2", "doc-2"]);

    view.rerender({
      session,
      target: { candidate_id: TARGET_1.candidate_id, revision: 1 },
      documentId: "doc-2",
      headingLevel: 3,
      active: true,
    });
    await view.flush();
    assert.deepEqual(requested, ["doc-2", "doc-2"]);

    view.rerender({
      session,
      target: { candidate_id: TARGET_1.candidate_id, revision: 2 },
      documentId: "doc-2",
      headingLevel: 3,
      active: true,
    });
    await view.waitFor(() => requested.length === 3);
    assert.deepEqual(requested, ["doc-2", "doc-2", "doc-2"]);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("CvLinksSection keeps scanning across tab hides and restarts cleanly on session switch", async () => {
  const { CvLinksSection: HarnessLinks } = loadTsxModule(
    "apps/desktop/src/documents/links.tsx",
  );
  let resolveHidden;
  let hiddenSignal;
  let hiddenCalls = 0;
  const session0 = makeSession({
    GET: (apiPath, options) => {
      assert.equal(apiPath, LINKS_PATH);
      hiddenCalls += 1;
      hiddenSignal = options.signal;
      return new Promise((resolve) => {
        resolveHidden = resolve;
      });
    },
  });
  let resolveFirst;
  let firstSignal;
  let calls = 0;
  const session1 = makeSession({
    GET: (apiPath, options) => {
      assert.equal(apiPath, LINKS_PATH);
      calls += 1;
      firstSignal = options.signal;
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    },
  });
  let resolveSecond;
  let secondCalls = 0;
  const session2 = makeSession({
    GET: (apiPath) => {
      assert.equal(apiPath, LINKS_PATH);
      secondCalls += 1;
      return new Promise((resolve) => {
        resolveSecond = resolve;
      });
    },
  });

  const view = mount(HarnessLinks, {
    session: session0,
    target: TARGET_1,
    documentId: "doc-1",
    headingLevel: 3,
    active: true,
  });
  try {
    assert.equal(hiddenCalls, 1);
    assert.equal(hiddenSignal.aborted, false);

    // Hiding the tab while scanning keeps the request running and preserves the result.
    view.rerender({
      session: session0,
      target: TARGET_1,
      documentId: "doc-1",
      headingLevel: 3,
      active: false,
    });
    assert.equal(hiddenSignal.aborted, false);
    resolveHidden({
      response: { ok: true, status: 200 },
      data: {
        document_id: "doc-1",
        links: [
          {
            kind: "web",
            url: "https://example.com/xong-khi-an",
            page: 1,
            account: null,
          },
        ],
        omitted: 0,
        unread_pages: 0,
      },
    });
    await view.flush();
    view.rerender({
      session: session0,
      target: TARGET_1,
      documentId: "doc-1",
      headingLevel: 3,
      active: true,
    });
    await view.waitFor(() =>
      view.text().includes("https://example.com/xong-khi-an"),
    );
    assert.equal(hiddenCalls, 1);

    // Switching session cancels prior work, clears old results, and starts fresh.
    view.rerender({
      session: session1,
      target: TARGET_1,
      documentId: "doc-1",
      headingLevel: 3,
      active: true,
    });
    assert.equal(calls, 1);
    assert.equal(firstSignal.aborted, false);
    assert.equal(
      view.text().includes("https://example.com/xong-khi-an"),
      false,
    );

    view.rerender({
      session: session2,
      target: TARGET_1,
      documentId: "doc-1",
      headingLevel: 3,
      active: true,
    });
    assert.equal(firstSignal.aborted, true);
    assert.equal(secondCalls, 1);
    assert.ok(view.text().includes(LINKS_LOADING));

    // Late resolution from the old session never appears.
    resolveFirst({
      response: { ok: true, status: 200 },
      data: {
        document_id: "doc-1",
        links: [
          {
            kind: "web",
            url: "https://example.com/phien-cu",
            page: 1,
            account: null,
          },
        ],
        omitted: 0,
        unread_pages: 0,
      },
    });
    await view.flush();
    assert.equal(view.text().includes("https://example.com/phien-cu"), false);
    assert.ok(view.text().includes(LINKS_LOADING));

    resolveSecond({
      response: { ok: true, status: 200 },
      data: {
        document_id: "doc-1",
        links: [
          {
            kind: "web",
            url: "https://example.com/phien-moi",
            page: 1,
            account: null,
          },
        ],
        omitted: 0,
        unread_pages: 0,
      },
    });
    await view.waitFor(() =>
      view.text().includes("https://example.com/phien-moi"),
    );
    assert.equal(view.text().includes("https://example.com/phien-cu"), false);
  } finally {
    view.unmount();
    session0.clear();
    session1.clear();
    session2.clear();
  }
});

test("CvLinksSection with respectBlind={false} stays open in blind mode while default and review hide", async () => {
  const { CvLinksSection: HarnessLinks } = loadTsxModule(
    "apps/desktop/src/documents/links.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  let linksCalls = 0;
  const session = makeSession({
    GET: async (apiPath) => {
      assert.equal(apiPath, LINKS_PATH);
      linksCalls += 1;
      return {
        response: { ok: true, status: 200 },
        data: {
          document_id: "doc-1",
          links: [
            {
              kind: "github",
              url: "https://github.com/ung-vien-mau",
              page: 1,
              account: "ung-vien-mau",
            },
          ],
          omitted: 0,
          unread_pages: 0,
        },
      };
    },
  });

  setHarnessBlind(true);
  const visibleView = mount(HarnessLinks, {
    session,
    target: TARGET_1,
    documentId: "doc-1",
    headingLevel: 3,
    respectBlind: false,
  });
  const blindDefaultView = mount(HarnessLinks, {
    session,
    target: TARGET_1,
    documentId: "doc-2",
    headingLevel: 3,
  });
  try {
    await visibleView.waitFor(() =>
      visibleView.text().includes("https://github.com/ung-vien-mau"),
    );
    assert.equal(linksCalls, 1);
    assert.equal(visibleView.text().includes(LINKS_BLIND_NOTE), false);
    assert.ok(visibleView.text().includes("Lấy thông tin GitHub"));

    // Default (respectBlind=true) remains hidden with zero server requests.
    assert.ok(blindDefaultView.text().includes(LINKS_BLIND_NOTE));
    assert.equal(
      blindDefaultView.text().includes("https://github.com/ung-vien-mau"),
      false,
    );
    assert.equal(linksCalls, 1);

    // Candidate profile PDF viewer opts out; ReviewScreen keeps blind hiding.
    const workspaceSrc = readFileSync(
      new URL("../apps/desktop/src/documents/workspace.tsx", import.meta.url),
      "utf8",
    );
    const reviewSrc = readFileSync(
      new URL("../apps/desktop/src/applications/review.tsx", import.meta.url),
      "utf8",
    );
    assert.match(
      workspaceSrc,
      /<CvLinksSection[\s\S]*?respectBlind=\{false\}/u,
    );
    assert.equal(reviewSrc.includes("respectBlind={false}"), false);
  } finally {
    visibleView.unmount();
    blindDefaultView.unmount();
    setHarnessBlind(false);
    session.clear();
  }
});

test("Candidate profile CvLinksSection fetches GitHub without application_id", async () => {
  const { CvLinksSection: HarnessLinks } = loadTsxModule(
    "apps/desktop/src/documents/links.tsx",
  );
  const githubBodies = [];
  const session = makeSession({
    GET: async (apiPath) => {
      assert.equal(apiPath, LINKS_PATH);
      return {
        response: { ok: true, status: 200 },
        data: {
          document_id: "doc-1",
          links: [
            {
              kind: "github",
              url: "https://github.com/ung-vien-mau",
              page: 1,
              account: "ung-vien-mau",
            },
          ],
          omitted: 0,
          unread_pages: 0,
        },
      };
    },
    POST: async (apiPath, options) => {
      assert.equal(apiPath, GITHUB_PATH);
      githubBodies.push(options.body);
      return {
        response: { ok: true, status: 200 },
        data: makeReviewGithubReport("ung-vien-mau", null),
      };
    },
  });

  const view = mount(HarnessLinks, {
    session,
    target: TARGET_1,
    documentId: "doc-1",
    headingLevel: 3,
    respectBlind: false,
  });
  try {
    await view.waitFor(() => view.text().includes("Lấy thông tin GitHub"));
    view
      .find(
        (node) =>
          node.type === "button" &&
          node.text().trim() === "Lấy thông tin GitHub",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Ứng Viên Mẫu GitHub"));
    assert.deepEqual(githubBodies, [{ account: "ung-vien-mau" }]);
    assert.equal("application_id" in githubBodies[0], false);
  } finally {
    view.unmount();
    session.clear();
  }
});
