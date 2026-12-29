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
  openLink,
  openLinkLabel,
} = model;

const LINKS_PATH =
  "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/links";
const GITHUB_PATH =
  "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/github";
const APP_1 = "11111111-1111-4111-8111-111111111101";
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

function makeSession(handlers = {}) {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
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
  session.client = () => ({
    GET: async (apiPath, options) =>
      handlers.GET
        ? handlers.GET(apiPath, options)
        : { response: { ok: false, status: 404 }, error: {} },
    POST: async (apiPath, options) =>
      handlers.POST
        ? handlers.POST(apiPath, options)
        : { response: { ok: false, status: 404 }, error: {} },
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
  assert.equal(
    openLinkLabel("https://github.com/ung-vien-mau"),
    "Mở https://github.com/ung-vien-mau bằng trình duyệt",
  );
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
        "javascript:alert(1)",
        "file:///C:/Windows/win.ini",
        "mailto:ung-vien-mau@example.com",
        "github.com/ung-vien-mau",
      ]) {
        await assert.rejects(openLink(bad), /^Error: LINK_REFUSED$/u);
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
      assert.deepEqual(opened, [
        ["http://example.com/ho-so", "_blank", "noopener,noreferrer"],
      ]);
      await assert.rejects(
        openLink("javascript:alert(1)"),
        /^Error: LINK_REFUSED$/u,
      );
      assert.equal(opened.length, 1);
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
          data: { document_id: "doc-empty", links: [], omitted: 0 },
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

    // 3. Opening a project inside GithubPanel surfaces LINKS_OPEN_FAILED on failure.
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
              node.text().includes(LINKS_OPEN_FAILED),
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

test("ReviewScreen hides CV links in blind mode without calling the server", async () => {
  const { ReviewScreen: HarnessReview } = loadTsxModule(
    "apps/desktop/src/applications/review.tsx",
  );
  const { setBlindScoring: setHarnessBlind } = loadTsxModule(
    "apps/desktop/src/applications/blind.ts",
  );
  let linksCalls = 0;
  let githubCalls = 0;

  const session = makeSession({
    POST: (apiPath) => {
      if (apiPath === GITHUB_PATH) githubCalls += 1;
      return Promise.resolve({
        response: { ok: false, status: 404 },
        error: {},
      });
    },
    GET: (apiPath) => {
      if (apiPath === LINKS_PATH) {
        linksCalls += 1;
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            document_id: "doc-1",
            links: [
              {
                kind: "github",
                url: "https://github.com/ung-vien-mau-bi-mat",
                page: 1,
                account: "ung-vien-mau-bi-mat",
              },
            ],
            omitted: 0,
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
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            id: APP_1,
            candidate_id: "cand-1",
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
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            id: "cand-1",
            display_name: "Ứng Viên Mẫu",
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
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-1",
                version_number: 1,
                file_name: "cv-mau.pdf",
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
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            archived: false,
            ai: "idle",
            ai_reason: null,
            criteria: [
              {
                key: "python",
                title: "Kinh nghiệm Python",
                description: "Phát triển hệ thống Python",
                weight: "100",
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
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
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
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "unavailable",
            document_id: null,
            version_number: null,
            version: "ig-v1",
            items: [],
          },
        });
      }
      if (apiPath === "/staff/v1/applications/{application_id}/blind-pages") {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            application_id: APP_1,
            state: "ready",
            document_id: "doc-1",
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
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: { document_id: "doc-1", version_number: 1, facts: [] },
        });
      }
      return Promise.resolve({
        response: { ok: false, status: 404 },
        error: {},
      });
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
