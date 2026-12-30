import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MemorySessionState } from "../packages/api-client/src/session.ts";
import { React, loadTsxModule, mount } from "./helpers/react-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gh = loadTsxModule("apps/desktop/src/documents/github-model.ts");
const api = loadTsxModule("apps/desktop/src/documents/github-client.ts");
const gs = loadTsxModule("apps/desktop/src/documents/github-store.ts");
const { PDF_READING_TIMEOUT_MS } = loadTsxModule(
  "apps/desktop/src/documents/timeouts.ts",
);
const { GithubPanel, LINK_ALERT_CLASS } = loadTsxModule(
  "apps/desktop/src/documents/github.tsx",
);
const { GithubReviewStrip, useReviewGithubMatches, CriterionGithubMatches } =
  loadTsxModule("apps/desktop/src/applications/review/github-matches.tsx");
const { CvLinksSection } = loadTsxModule(
  "apps/desktop/src/documents/links.tsx",
);
const { setBlindScoring } = loadTsxModule(
  "apps/desktop/src/applications/blind.ts",
);
const fmt = loadTsxModule("apps/desktop/src/format.ts");

const ACCOUNT = "ung-vien-mau";
const DOC = {
  target: { candidate_id: "cand-1", revision: 3 },
  documentId: "doc-1",
};
const POST_PATH =
  "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/github";
const GET_PATH = `${POST_PATH}/summaries/{summary_id}`;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settle(view) {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await view.flush();
}

function installWindowTimers() {
  const win = globalThis.window;
  const realSet = win.setTimeout;
  const realClear = win.clearTimeout;
  let nextId = 1;
  const active = new Map();
  const delays = [];
  win.setTimeout = (cb, ms) => {
    const id = nextId++;
    delays.push(ms);
    active.set(id, cb);
    return id;
  };
  win.clearTimeout = (id) => {
    active.delete(id);
  };
  return {
    delays,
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

function makeProject(index, overrides = {}) {
  return {
    name: `du-an-${String(index)}`,
    url: `https://github.com/${ACCOUNT}/du-an-${String(index)}`,
    description: `Mô tả dự án ${String(index)}`,
    language: index % 2 === 0 ? "TypeScript" : "Python",
    stars: index,
    fork: false,
    archived: false,
    pushed_at: "2026-11-15T09:00:00Z",
    ...overrides,
  };
}

function makeReport(overrides = {}) {
  const projects = Array.from({ length: 7 }, (_, i) => makeProject(i + 1));
  projects[1] = makeProject(2, { fork: true });
  projects[2] = makeProject(3, { archived: true, description: null });
  return {
    profile: {
      account: ACCOUNT,
      url: `https://github.com/${ACCOUNT}`,
      display_name: "Ứng Viên Mẫu",
      bio: "Lập trình viên backend tổng hợp.",
      created_at: "2021-04-10T08:30:00Z",
      public_repositories: 12,
      projects,
      languages: ["Python", "TypeScript"],
      fetched_at: "2026-12-20T08:15:00Z",
      ...(overrides.profile ?? {}),
    },
    summary_id: "summary_id" in overrides ? overrides.summary_id : "sum-0001",
    summary_message:
      "summary_message" in overrides ? overrides.summary_message : null,
  };
}

const INSTANCE_ID = "00000000-0000-4000-8000-000000000001";
let sessionSeq = 0;

const nextSessionId = () =>
  `00000000-0000-4000-8000-${String(++sessionSeq).padStart(12, "0")}`;

function makeIdentity(sessionId = nextSessionId()) {
  return {
    instance_id: INSTANCE_ID,
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: sessionId,
    login_name: "synthetic-staff",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
}

function makeSession({ onPost, onGet, onDelete, identity } = {}) {
  const clientCalls = [];
  const posts = [];
  const gets = [];
  const deletes = [];
  const session = new MemorySessionState({
    instanceId: INSTANCE_ID,
    realmKey: "synthetic-github-view",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  if (identity !== null) {
    assert.equal(
      session.accept(session.ticket(), {
        token: "synthetic-token",
        identity: identity
          ? { ...makeIdentity(), ...identity }
          : makeIdentity(),
      }),
      true,
    );
  }
  session.client = (options = {}) => {
    clientCalls.push(options);
    return {
      POST: async (apiPath, init) => {
        posts.push({ apiPath, init, options });
        if (!onPost) throw new Error("UNEXPECTED_POST");
        return onPost(apiPath, init, options);
      },
      GET: async (apiPath, init) => {
        gets.push({ apiPath, init, options });
        if (!onGet) throw new Error("UNEXPECTED_GET");
        return onGet(apiPath, init, options);
      },
      DELETE: async (apiPath, init) => {
        deletes.push({ apiPath, init, options });
        if (!onDelete)
          return { response: { ok: true, status: 204 }, data: undefined };
        return onDelete(apiPath, init, options);
      },
    };
  };
  return { clientCalls, posts, gets, deletes, session };
}

test("github-model helpers format labels, dates and polling backoff", () => {
  assert.equal(
    gh.githubNoticeText(ACCOUNT),
    `Phần mềm sẽ gửi tên tài khoản ${ACCOUNT} và tên các kho công khai của tài khoản đó tới GitHub để lấy dữ liệu công khai. Nội dung CV không được gửi đi.`,
  );
  assert.equal(gh.renamedAccountText(ACCOUNT, ACCOUNT), null);
  assert.equal(gh.renamedAccountText(ACCOUNT, ACCOUNT.toUpperCase()), null);
  assert.equal(
    gh.renamedAccountText(ACCOUNT, "ten-moi"),
    "GitHub cho biết tài khoản này nay tên là ten-moi.",
  );
  assert.equal(gh.publicReposText(12), "12 kho công khai");
  assert.equal(gh.moreProjectsLabel(2, false), "Xem thêm 2 dự án");
  assert.equal(gh.moreProjectsLabel(2, true), "Thu gọn 2 dự án");
  assert.equal(gh.queueAheadText(0), null);
  assert.equal(gh.queueAheadText(3), "Còn 3 việc trước.");

  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((n) => gh.nextSummaryPollMs(n)),
    [2000, 4000, 6000, 8000, 10000, 10000, 10000],
  );
  assert.equal(gh.nextSummaryPollMs(-2), 2000);

  const createdStamp = fmt.formatTimestamp("2021-04-10T08:30:00Z");
  const [createdDate] = createdStamp.split(" ");
  assert.equal(
    gh.createdDateText("2021-04-10T08:30:00Z"),
    `Tạo ngày ${createdDate}`,
  );
  assert.equal(gh.createdDateText("2021-04-10"), "Tạo ngày 10/04/2021");

  const pushedStamp = fmt.formatTimestamp("2026-11-15T09:00:00Z");
  const [pushedDate] = pushedStamp.split(" ");
  assert.equal(
    gh.updatedMonthText("2026-11-15T09:00:00Z"),
    `Cập nhật ${pushedDate.slice(3)}`,
  );
  assert.equal(gh.updatedMonthText(null), null);
  assert.equal(gh.updatedMonthText("not-a-date"), null);

  assert.deepEqual(
    gh.projectMeta(
      makeProject(1, {
        language: "Python",
        pushed_at: "2026-11-15T09:00:00Z",
        fork: true,
        archived: true,
      }),
    ),
    [
      "Python",
      `Cập nhật ${pushedDate.slice(3)}`,
      "Sao chép từ kho khác",
      "Đã đóng",
    ],
  );
  assert.deepEqual(
    gh.projectMeta(makeProject(1, { language: null, pushed_at: null })),
    [],
  );

  const fetchedStamp = fmt.formatTimestamp("2026-12-20T08:15:00Z");
  const [fetchedDate, fetchedTime] = fetchedStamp.split(" ");
  assert.equal(
    gh.fetchedNoticeText("2026-12-20T08:15:00Z"),
    `Dữ liệu công khai lấy lúc ${fetchedTime} ${fetchedDate}. Chưa kiểm chứng là do ứng viên làm. Không tính vào điểm.`,
  );
  assert.equal(
    gh.fetchedTimeText("2026-12-20T08:15:00Z"),
    `Lấy lúc ${fetchedTime}.`,
  );
  assert.equal(gh.githubAccountLabel(ACCOUNT), `GitHub: ${ACCOUNT}`);
  assert.equal(
    gh.contributionCountText(3, false),
    "3 pull request đã được gộp",
  );
  assert.equal(
    gh.contributionCountText(3, true),
    "ít nhất 3 pull request đã được gộp",
  );
  assert.equal(gh.summaryWaitingText(0), "AI đang đọc các dự án…");
  assert.equal(
    gh.summaryWaitingText(2),
    "AI đang đọc các dự án… Còn 2 việc trước.",
  );
});

test("resolveGithubMatches filters unknown criteria/sources, deduplicates and formats subtitles", () => {
  const pushedStamp = fmt.formatTimestamp("2026-11-15T09:00:00Z");
  const [pushedDate] = pushedStamp.split(" ");
  const report = makeReport({
    profile: {
      contributions: {
        partial: true,
        repositories: [
          {
            repository: "to-chuc/kho-mau",
            url: `https://github.com/to-chuc/kho-mau/pulls?q=is%3Apr+is%3Amerged+author%3A${ACCOUNT}`,
            merged_pull_requests: 4,
            last_merged_at: null,
            titles: ["Sửa truy vấn SQL"],
          },
        ],
      },
    },
  });
  const resolved = gh.resolveGithubMatches(
    report.profile,
    [
      { criterion_key: "python", source: "du-an-1", quote: "FastAPI service" },
      { criterion_key: "python", source: "du-an-1", quote: "Trùng nguồn" },
      {
        criterion_key: "python",
        source: "to-chuc/kho-mau",
        quote: "Sửa truy vấn SQL",
      },
      { criterion_key: "python", source: "khong-ton-tai", quote: "Nguồn lạ" },
      { criterion_key: "khong-co", source: "du-an-1", quote: "Tiêu chí lạ" },
    ],
    ["python", "sql"],
  );
  assert.deepEqual([...resolved.keys()], ["python", "sql"]);
  assert.deepEqual(resolved.get("sql"), []);
  assert.deepEqual(resolved.get("python"), [
    {
      account: ACCOUNT,
      criterionKey: "python",
      source: "du-an-1",
      subtitle: `Dự án của ứng viên · Python · Cập nhật ${pushedDate.slice(3)}`,
      quote: "FastAPI service",
      url: `https://github.com/${ACCOUNT}/du-an-1`,
    },
    {
      account: ACCOUNT,
      criterionKey: "python",
      source: "to-chuc/kho-mau",
      subtitle: "Đã đóng góp cho, ít nhất 4 pull request đã được gộp",
      quote: "Sửa truy vấn SQL",
      url: `https://github.com/to-chuc/kho-mau/pulls?q=is%3Apr+is%3Amerged+author%3A${ACCOUNT}`,
    },
  ]);

  const noContrib = gh.resolveGithubMatches(
    makeReport({ profile: { contributions: null } }).profile,
    [{ criterion_key: "python", source: "to-chuc/kho-mau", quote: "SQL" }],
    ["python"],
  );
  assert.deepEqual(noContrib.get("python"), []);
});

test("GitHub frontend files use no raw HTML injection, storage or console logging", () => {
  for (const rel of [
    "apps/desktop/src/documents/github-model.ts",
    "apps/desktop/src/documents/github-client.ts",
    "apps/desktop/src/documents/github-store.ts",
    "apps/desktop/src/documents/github.tsx",
    "apps/desktop/src/applications/review/github-matches.tsx",
  ]) {
    const src = readFileSync(path.join(ROOT, rel), "utf8");
    for (const banned of [
      "dangerouslySetInnerHTML",
      "innerHTML",
      "localStorage",
      "sessionStorage",
      "console.",
      "<a ",
    ]) {
      assert.equal(src.includes(banned), false, `${banned} found in ${rel}`);
    }
  }
});

test("github-client sends expected endpoints, timeout and maps server errors", async () => {
  const report = makeReport({ summary_id: null });
  const summary = {
    state: "completed",
    queue_ahead: 0,
    result: { prompt_version: "gh-v1", items: [], dropped: 0 },
    error_code: null,
    message: null,
  };
  const { session, posts, gets, deletes } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: report,
    }),
    onGet: async () => ({
      response: { ok: true, status: 200 },
      data: summary,
    }),
  });
  const ctrl = new AbortController();

  const gotReport = await api.readCandidateGithub(
    session,
    DOC,
    ACCOUNT,
    ctrl.signal,
  );
  assert.deepEqual(gotReport, report);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].apiPath, POST_PATH);
  assert.equal(posts[0].options.timeoutMs, PDF_READING_TIMEOUT_MS);
  assert.deepEqual(posts[0].init.params, {
    path: { candidate_id: "cand-1", document_id: "doc-1" },
    query: { revision: 3 },
  });
  assert.deepEqual(posts[0].init.body, { account: ACCOUNT });
  assert.equal(posts[0].init.signal, ctrl.signal);

  await api.readCandidateGithub(session, DOC, ACCOUNT, ctrl.signal, "app-1");
  assert.deepEqual(posts[1].init.body, {
    account: ACCOUNT,
    application_id: "app-1",
  });
  await api.readCandidateGithub(session, DOC, ACCOUNT, ctrl.signal, null);
  assert.deepEqual(posts[2].init.body, { account: ACCOUNT });

  const gotSummary = await api.getGithubSummary(
    session,
    DOC,
    "sum-9",
    ctrl.signal,
  );
  assert.deepEqual(gotSummary, summary);
  assert.equal(gets.length, 1);
  assert.equal(gets[0].apiPath, GET_PATH);
  assert.deepEqual(gets[0].init.params, {
    path: { candidate_id: "cand-1", document_id: "doc-1", summary_id: "sum-9" },
    query: { revision: 3 },
  });

  await api.cancelGithubSummary(session, DOC, "sum-9");
  assert.equal(deletes.length, 1);
  assert.equal(deletes[0].apiPath, GET_PATH);
  assert.deepEqual(deletes[0].init.params, {
    path: { candidate_id: "cand-1", document_id: "doc-1", summary_id: "sum-9" },
    query: { revision: 3 },
  });

  const failingDelete = makeSession({
    onDelete: async () => {
      throw new TypeError("Failed to fetch");
    },
  }).session;
  await api.cancelGithubSummary(failingDelete, DOC, "sum-9");

  const loggedOut = makeSession({ identity: null });
  await api.cancelGithubSummary(loggedOut.session, DOC, "sum-9");
  assert.equal(loggedOut.deletes.length, 0);

  const refusedSession = makeSession({
    onPost: async () => ({
      response: { ok: false, status: 404 },
      error: {
        code: "GITHUB_NOT_FOUND",
        message: "Không tìm thấy tài khoản GitHub này.",
      },
    }),
  }).session;
  await assert.rejects(
    api.readCandidateGithub(refusedSession, DOC, ACCOUNT),
    (err) =>
      err instanceof api.GithubRequestError &&
      err.code === "GITHUB_NOT_FOUND" &&
      err.message === "Không tìm thấy tài khoản GitHub này." &&
      err.refused === true,
  );

  const transientSession = makeSession({
    onGet: async () => ({
      response: { ok: false, status: 503 },
      error: null,
    }),
  }).session;
  await assert.rejects(
    api.getGithubSummary(transientSession, DOC, "sum-9"),
    (err) =>
      err instanceof api.GithubRequestError &&
      err.code === "GITHUB_SUMMARY_REQUEST_FAILED" &&
      err.refused === false,
  );
});

test("GithubPanel makes zero network calls before click and shows pre-click notice", async () => {
  setBlindScoring(false);
  const { session, posts, gets } = makeSession();
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  try {
    await settle(view);
    assert.equal(posts.length, 0);
    assert.equal(gets.length, 0);
    const btn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy thông tin GitHub",
    );
    assert.ok(btn);
    assert.equal(Boolean(btn.props.disabled), false);
    assert.ok(view.text().includes(gh.githubNoticeText(ACCOUNT)));
  } finally {
    view.unmount();
  }
});

test("GithubPanel handles loading, double-click guard, error alert and retry", async () => {
  setBlindScoring(false);
  let call = 0;
  const first = deferred();
  const report = makeReport({
    summary_id: null,
    summary_message: "AI tại máy chưa dùng được nên chưa có phần tóm tắt.",
  });
  const { session, posts, gets } = makeSession({
    onPost: () => {
      call += 1;
      if (call === 1) return first.promise;
      return Promise.resolve({
        response: { ok: true, status: 200 },
        data: report,
      });
    },
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  try {
    const fetchBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy thông tin GitHub",
    );
    fetchBtn.props.onClick();
    await view.flush();

    const status = view.find((n) => n.props.role === "status");
    assert.ok(status);
    assert.equal(status.text(), "Đang lấy từ GitHub…");
    const busyBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy thông tin GitHub",
    );
    assert.equal(busyBtn.props.disabled, true);
    busyBtn.props.onClick();
    assert.equal(posts.length, 1);

    const limitMessage =
      "GitHub tạm giới hạn số lần lấy từ mạng này. Thử lại sau khoảng một giờ.";
    first.resolve({
      response: { ok: false, status: 503 },
      error: { code: "GITHUB_LIMIT", message: limitMessage },
    });
    await settle(view);

    const alert = view.find((n) => n.props.role === "alert");
    assert.ok(alert);
    assert.ok(alert.text().includes(limitMessage));
    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Thử lại",
    );
    assert.ok(retryBtn);

    retryBtn.props.onClick();
    await settle(view);

    assert.equal(posts.length, 2);
    assert.equal(gets.length, 0);
    assert.ok(view.text().includes("Ứng Viên Mẫu"));
    const aiOffMsg = "AI tại máy chưa dùng được nên chưa có phần tóm tắt.";
    assert.ok(view.text().includes(aiOffMsg));
  } finally {
    view.unmount();
  }
});

test("GithubPanel renders profile, 5-project fold, metadata, openLink, disclaimer and refetch", async () => {
  setBlindScoring(false);
  const opened = [];
  const report = makeReport({ summary_id: null, summary_message: null });
  const { session, posts } = makeSession({
    onPost: async () => ({ response: { ok: true, status: 200 }, data: report }),
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async (url) => {
      opened.push(url);
    },
  });
  try {
    view
      .find((n) => n.type === "button" && n.text().includes("Lấy thông tin"))
      .props.onClick();
    await settle(view);

    const heading = view.find((n) => n.type === "h3");
    assert.ok(heading);
    assert.ok(heading.text().includes("Ứng Viên Mẫu"));
    assert.ok(heading.text().includes(ACCOUNT));
    assert.ok(view.find((n) => n.type === "h4"));

    const text = view.text();
    assert.ok(text.includes("Tạo ngày "));
    assert.ok(text.includes("12 kho công khai"));
    assert.ok(text.includes("Lập trình viên backend tổng hợp."));
    assert.ok(text.includes("Python"));
    assert.ok(text.includes("TypeScript"));
    assert.ok(text.includes("du-an-1"));
    assert.ok(text.includes("du-an-5"));
    assert.equal(text.includes("du-an-6"), false);
    assert.equal(text.includes("du-an-7"), false);
    assert.ok(text.includes("Sao chép từ kho khác"));
    assert.ok(text.includes("Đã đóng"));
    assert.ok(text.includes("Cập nhật "));
    assert.ok(text.includes(gh.fetchedNoticeText(report.profile.fetched_at)));

    const openFirst = view.find(
      (n) => n.type === "button" && n.props["aria-label"] === "Mở du-an-1",
    );
    assert.ok(openFirst);
    assert.equal(openFirst.text().trim(), "Mở");
    openFirst.props.onClick();
    await settle(view);
    assert.deepEqual(opened, [`https://github.com/${ACCOUNT}/du-an-1`]);

    const fold = view.find(
      (n) => n.type === "button" && n.text().includes("Xem thêm 2 dự án"),
    );
    assert.ok(fold);
    assert.equal(fold.props["aria-expanded"], false);
    fold.props.onClick();
    await settle(view);

    assert.ok(view.text().includes("du-an-6"));
    assert.ok(view.text().includes("du-an-7"));
    const collapse = view.find(
      (n) => n.type === "button" && n.text().includes("Thu gọn 2 dự án"),
    );
    assert.ok(collapse);
    assert.equal(collapse.props["aria-expanded"], true);

    const refetch = view.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy lại",
    );
    assert.ok(refetch);
    refetch.props.onClick();
    await settle(view);
    assert.equal(posts.length, 2);
    assert.equal(view.text().includes("du-an-6"), false);
    const refold = view.find(
      (n) => n.type === "button" && n.text().includes("Xem thêm 2 dự án"),
    );
    assert.ok(refold);
    assert.equal(refold.props["aria-expanded"], false);
  } finally {
    view.unmount();
  }
});

test("GithubPanel polls AI summary from 2 s to 10 s, handles queue, retry, done, empty, expired and refusal", async () => {
  setBlindScoring(false);
  const replies = [
    {
      response: { ok: true, status: 200 },
      data: {
        state: "queued",
        queue_ahead: 3,
        result: null,
        error_code: null,
        message: null,
      },
    },
    {
      response: { ok: true, status: 200 },
      data: {
        state: "running",
        queue_ahead: 0,
        result: null,
        error_code: null,
        message: null,
      },
    },
    { response: { ok: false, status: 503 }, error: null },
    {
      response: { ok: true, status: 200 },
      data: {
        state: "running",
        queue_ahead: 0,
        result: null,
        error_code: null,
        message: null,
      },
    },
    {
      response: { ok: true, status: 200 },
      data: {
        state: "running",
        queue_ahead: 0,
        result: null,
        error_code: null,
        message: null,
      },
    },
    {
      response: { ok: true, status: 200 },
      data: {
        state: "completed",
        queue_ahead: 0,
        result: {
          prompt_version: "gh-v1",
          items: [
            {
              project: "du-an-1",
              text_vi: "Xây dựng API đặt lịch bằng FastAPI và PostgreSQL.",
              quote: "Built scheduling API with FastAPI and PostgreSQL.",
            },
          ],
          dropped: 0,
        },
        error_code: null,
        message: null,
      },
    },
  ];
  let idx = 0;
  const { session } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport(),
    }),
    onGet: async () => replies[idx++],
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const timers = installWindowTimers();
  try {
    view
      .find((n) => n.type === "button" && n.text().includes("Lấy thông tin"))
      .props.onClick();
    await settle(view);

    assert.ok(view.text().includes("AI tóm tắt, chưa kiểm chứng"));
    assert.equal(
      view.find((n) => n.props.role === "status").text(),
      "AI đang đọc các dự án…",
    );
    assert.deepEqual(timers.delays, [2000]);

    timers.runNext();
    await settle(view);
    assert.equal(
      view.find((n) => n.props.role === "status").text(),
      "AI đang đọc các dự án… Còn 3 việc trước.",
    );

    timers.runNext();
    await settle(view);
    assert.equal(
      view.find((n) => n.props.role === "status").text(),
      "AI đang đọc các dự án…",
    );

    // 503 transient failure keeps polling on the backoff schedule.
    timers.runNext();
    await settle(view);
    assert.equal(timers.pendingCount(), 1);

    timers.runNext();
    await settle(view);
    timers.runNext();
    await settle(view);
    timers.runNext();
    await settle(view);

    assert.deepEqual(timers.delays, [2000, 4000, 6000, 8000, 10000, 10000]);
    assert.equal(timers.pendingCount(), 0);
    assert.ok(view.text().includes("du-an-1:"));
    assert.ok(
      view.text().includes("Xây dựng API đặt lịch bằng FastAPI và PostgreSQL."),
    );
    const quoteText = "“Built scheduling API with FastAPI and PostgreSQL.”";
    assert.ok(view.text().includes(quoteText));
  } finally {
    view.unmount();
    timers.restore();
  }

  for (const [reply, expectedText, expectAlert] of [
    [
      {
        response: { ok: true, status: 200 },
        data: {
          state: "completed",
          queue_ahead: 0,
          result: { prompt_version: "gh-v1", items: [], dropped: 0 },
          error_code: null,
          message: null,
        },
      },
      "Các dự án không ghi đủ thông tin để tóm tắt.",
      false,
    ],
    [
      {
        response: { ok: true, status: 200 },
        data: {
          state: "expired",
          queue_ahead: 0,
          result: null,
          error_code: "GITHUB_SUMMARY_EXPIRED",
          message:
            "Phần tóm tắt đã hết thời gian lưu tạm. Bấm Lấy lại để làm lại.",
        },
      },
      "Phần tóm tắt đã hết thời gian lưu tạm. Bấm Lấy lại để làm lại.",
      true,
    ],
    [
      {
        response: { ok: false, status: 403 },
        error: {
          code: "FORBIDDEN",
          message: "Không còn quyền xem phần tóm tắt này.",
        },
      },
      "Không còn quyền xem phần tóm tắt này.",
      true,
    ],
  ]) {
    const s = makeSession({
      onPost: async () => ({
        response: { ok: true, status: 200 },
        data: makeReport(),
      }),
      onGet: async () => reply,
    }).session;
    const sub = mount(GithubPanel, {
      session: s,
      target: DOC.target,
      documentId: DOC.documentId,
      account: ACCOUNT,
      headingLevel: 3,
      openLink: async () => undefined,
    });
    const subTimers = installWindowTimers();
    try {
      sub
        .find((n) => n.type === "button" && n.text().includes("Lấy thông tin"))
        .props.onClick();
      await settle(sub);
      subTimers.runNext();
      await settle(sub);
      assert.equal(subTimers.pendingCount(), 0);
      assert.ok(sub.text().includes(expectedText));
      const alert = sub.find((n) => n.props.role === "alert");
      assert.equal(Boolean(alert), expectAlert);
    } finally {
      sub.unmount();
      subTimers.restore();
    }
  }
});

test("GithubPanel renders HTML-like payloads from GitHub strictly as plain text", async () => {
  setBlindScoring(false);
  const script = "<script>alert(1)</script>";
  const img = "<img src=x onerror=alert(2)>";
  const bold = "<b>đậm</b>";
  const svg = "<svg onload=alert(3)>";
  const report = makeReport({
    profile: {
      display_name: script,
      bio: img,
      languages: [bold],
      projects: [makeProject(1, { name: svg, description: script })],
    },
  });
  const { session } = makeSession({
    onPost: async () => ({ response: { ok: true, status: 200 }, data: report }),
    onGet: async () => ({
      response: { ok: true, status: 200 },
      data: {
        state: "completed",
        queue_ahead: 0,
        result: {
          prompt_version: "gh-v1",
          items: [{ project: svg, text_vi: bold, quote: img }],
          dropped: 0,
        },
        error_code: null,
        message: null,
      },
    }),
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const timers = installWindowTimers();
  try {
    view
      .find((n) => n.type === "button" && n.text().includes("Lấy thông tin"))
      .props.onClick();
    await settle(view);
    timers.runNext();
    await settle(view);

    for (const tag of ["script", "img", "b", "svg", "a"]) {
      assert.deepEqual(
        view.findAll((n) => n.type === tag),
        [],
        `unexpected <${tag}> element rendered`,
      );
    }
    const text = view.text();
    for (const payload of [script, img, bold, svg]) {
      assert.ok(text.includes(payload), `missing literal ${payload}`);
    }
  } finally {
    view.unmount();
    timers.restore();
  }
});

test("unmount, document/candidate switch and blind scoring cancel waiting summaries and wipe memory", async () => {
  setBlindScoring(false);

  // 1. Unmount leaves an in-flight POST running and cancels its summary_id once it returns.
  const pendingPost = deferred();
  const postSignals = [];
  const lateCancel = makeSession({
    onPost: (_path, init) => {
      postSignals.push(init.signal);
      return pendingPost.promise;
    },
  });
  const v1 = mount(GithubPanel, {
    session: lateCancel.session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  v1.find((n) => n.type === "button").props.onClick();
  await v1.flush();
  assert.equal(postSignals.length, 1);
  assert.equal(postSignals[0], null);
  v1.unmount();
  assert.equal(lateCancel.deletes.length, 0);
  pendingPost.resolve({
    response: { ok: true, status: 200 },
    data: makeReport({ summary_id: "sum-late" }),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(lateCancel.deletes.length, 1);
  assert.equal(lateCancel.deletes[0].apiPath, GET_PATH);
  assert.deepEqual(lateCancel.deletes[0].init.params, {
    path: {
      candidate_id: "cand-1",
      document_id: "doc-1",
      summary_id: "sum-late",
    },
    query: { revision: 3 },
  });

  // Unmount during an in-flight POST with no summary_id sends no DELETE.
  const pendingNoSummary = deferred();
  const noSummarySession = makeSession({
    onPost: () => pendingNoSummary.promise,
  });
  const vNoSum = mount(GithubPanel, {
    session: noSummarySession.session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  vNoSum.find((n) => n.type === "button").props.onClick();
  await vNoSum.flush();
  vNoSum.unmount();
  pendingNoSummary.resolve({
    response: { ok: true, status: 200 },
    data: makeReport({ summary_id: null }),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(noSummarySession.deletes.length, 0);

  // 2. After a poll that found it still running, unmount stops summary polling, aborts in-flight GET, sends DELETE, and ignores DELETE error.
  const pendingGet = deferred();
  const getSignals = [];
  const pollCancel = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport({ summary_id: "sum-poll" }),
    }),
    onGet: (_path, init) => {
      getSignals.push(init.signal);
      if (getSignals.length > 1) return pendingGet.promise;
      return Promise.resolve({
        response: { ok: true, status: 200 },
        data: {
          state: "running",
          queue_ahead: 0,
          result: null,
          error_code: null,
          message: null,
        },
      });
    },
    onDelete: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  const v2 = mount(GithubPanel, {
    session: pollCancel.session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const t2 = installWindowTimers();
  try {
    v2.find((n) => n.type === "button").props.onClick();
    await settle(v2);
    assert.equal(t2.pendingCount(), 1);
    t2.runNext();
    await settle(v2);
    t2.runNext();
    assert.equal(getSignals.length, 2);
    assert.equal(getSignals[1].aborted, false);
    v2.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(getSignals[1].aborted, true);
    assert.equal(t2.pendingCount(), 0);
    assert.equal(pollCancel.deletes.length, 1);
    assert.equal(pollCancel.deletes[0].init.params.path.summary_id, "sum-poll");
  } finally {
    v2.unmount();
    t2.restore();
  }

  // Unmounting after a completed summary sends no DELETE.
  const settledSession = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport({ summary_id: "sum-done" }),
    }),
    onGet: async () => ({
      response: { ok: true, status: 200 },
      data: {
        state: "completed",
        queue_ahead: 0,
        result: { prompt_version: "gh-v1", items: [], dropped: 0 },
        error_code: null,
        message: null,
      },
    }),
  });
  const vDone = mount(GithubPanel, {
    session: settledSession.session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const tDone = installWindowTimers();
  try {
    vDone.find((n) => n.type === "button").props.onClick();
    await settle(vDone);
    tDone.runNext();
    await settle(vDone);
    vDone.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(settledSession.deletes.length, 0);
  } finally {
    vDone.unmount();
    tDone.restore();
  }

  // 3. Switching CV, switching candidate, and enabling blind scoring cancel summaries & clear memory.
  let summaryGets = 0;
  let postIndex = 0;
  const { session, posts, deletes } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport({ summary_id: `sum-${String(++postIndex)}` }),
    }),
    onGet: async (apiPath, init) => {
      if (apiPath.endsWith("/links")) {
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: init.params.path.document_id,
            links: [
              {
                kind: "github",
                url: `https://github.com/${ACCOUNT}`,
                page: 1,
                account: ACCOUNT,
              },
            ],
            omitted: 0,
            unread_pages: 0,
          },
        };
      }
      summaryGets += 1;
      return {
        response: { ok: true, status: 200 },
        data: {
          state: "running",
          queue_ahead: 0,
          result: null,
          error_code: null,
          message: null,
        },
      };
    },
  });
  const baseProps = {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    headingLevel: 3,
  };
  const fetchBtn = (view) =>
    view.find((n) => n.type === "button" && n.text().trim() === gh.TEXT.fetch);
  const v3 = mount(CvLinksSection, baseProps);
  const t3 = installWindowTimers();
  try {
    await settle(v3);
    fetchBtn(v3).props.onClick();
    await settle(v3);
    assert.ok(v3.text().includes("Lập trình viên backend tổng hợp."));
    assert.equal(t3.pendingCount(), 1);

    // Switch CV -> waiting summary cancelled, memory dropped, timer stopped, no auto-fetch.
    v3.rerender({ ...baseProps, documentId: "doc-2" });
    await settle(v3);
    assert.equal(t3.pendingCount(), 0);
    assert.equal(v3.text().includes("Lập trình viên backend tổng hợp."), false);
    assert.ok(v3.text().includes(gh.githubNoticeText(ACCOUNT)));
    assert.equal(posts.length, 1);
    assert.equal(summaryGets, 0);
    assert.deepEqual(
      deletes.map((d) => [
        d.init.params.path.candidate_id,
        d.init.params.path.document_id,
        d.init.params.path.summary_id,
      ]),
      [["cand-1", "doc-1", "sum-1"]],
    );

    // Fetch again, then switch candidate -> waiting summary cancelled, memory dropped.
    fetchBtn(v3).props.onClick();
    await settle(v3);
    assert.equal(t3.pendingCount(), 1);
    v3.rerender({
      ...baseProps,
      documentId: "doc-2",
      target: { candidate_id: "cand-2", revision: 1 },
    });
    await settle(v3);
    assert.equal(t3.pendingCount(), 0);
    assert.equal(v3.text().includes("Lập trình viên backend tổng hợp."), false);
    assert.equal(posts.length, 2);
    assert.deepEqual(
      deletes.map((d) => [
        d.init.params.path.candidate_id,
        d.init.params.path.document_id,
        d.init.params.path.summary_id,
      ]),
      [
        ["cand-1", "doc-1", "sum-1"],
        ["cand-1", "doc-2", "sum-2"],
      ],
    );

    // Fetch again, then enable blind scoring -> cancelled, hidden, memory wiped, timer stopped.
    fetchBtn(v3).props.onClick();
    await settle(v3);
    assert.ok(v3.text().includes("Lập trình viên backend tổng hợp."));
    assert.equal(t3.pendingCount(), 1);

    setBlindScoring(true);
    await settle(v3);
    assert.equal(t3.pendingCount(), 0);
    assert.equal(
      v3.findAll(
        (n) => n.type === "section" && n.props["aria-label"] === gh.TEXT.panel,
      ).length,
      0,
    );
    assert.equal(v3.text().includes("Lập trình viên backend tổng hợp."), false);
    assert.deepEqual(
      deletes.map((d) => [
        d.init.params.path.candidate_id,
        d.init.params.path.document_id,
        d.init.params.path.summary_id,
      ]),
      [
        ["cand-1", "doc-1", "sum-1"],
        ["cand-1", "doc-2", "sum-2"],
        ["cand-2", "doc-2", "sum-3"],
      ],
    );

    // Turn blind scoring off -> returns to clean idle state (old data never reappears).
    setBlindScoring(false);
    await settle(v3);
    assert.equal(t3.pendingCount(), 0);
    assert.equal(v3.text().includes("Lập trình viên backend tổng hợp."), false);
    assert.ok(v3.text().includes(gh.githubNoticeText(ACCOUNT)));
    assert.equal(posts.length, 3);

    // Tab hide/show keeps polling with zero DELETE; session switch cancels old session.
    fetchBtn(v3).props.onClick();
    await settle(v3);
    assert.equal(t3.pendingCount(), 1);
    const deletesBeforeTab = deletes.length;
    v3.rerender({
      ...baseProps,
      documentId: "doc-2",
      target: { candidate_id: "cand-2", revision: 1 },
      active: false,
    });
    await settle(v3);
    v3.rerender({
      ...baseProps,
      documentId: "doc-2",
      target: { candidate_id: "cand-2", revision: 1 },
      active: true,
    });
    await settle(v3);
    assert.equal(deletes.length, deletesBeforeTab);
    assert.equal(t3.pendingCount(), 1);

    const nextSession = makeSession({
      onGet: async () => ({
        response: { ok: true, status: 200 },
        data: {
          document_id: "doc-2",
          links: [],
          omitted: 0,
          unread_pages: 0,
        },
      }),
    });
    v3.rerender({
      ...baseProps,
      session: nextSession.session,
      documentId: "doc-2",
      target: { candidate_id: "cand-2", revision: 1 },
      active: true,
    });
    await settle(v3);
    assert.equal(deletes.length, deletesBeforeTab + 1);
    assert.equal(deletes.at(-1).init.params.path.summary_id, "sum-4");
    assert.equal(nextSession.deletes.length, 0);
  } finally {
    setBlindScoring(false);
    v3.unmount();
    t3.restore();
  }
});

test("GithubPanel stops summary polling after MAX_SUMMARY_POLL_ERRORS consecutive errors", async () => {
  setBlindScoring(false);
  let calls = 0;
  // 2 errors, then 1 success (resets streak), then MAX_SUMMARY_POLL_ERRORS consecutive errors.
  const { session } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport(),
    }),
    onGet: async () => {
      calls += 1;
      if (calls === 3) {
        return {
          response: { ok: true, status: 200 },
          data: {
            state: "running",
            queue_ahead: 0,
            result: null,
            error_code: null,
            message: null,
          },
        };
      }
      if (calls % 2 === 0) throw new TypeError("Failed to fetch");
      return { response: { ok: false, status: 503 }, error: null };
    },
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const timers = installWindowTimers();
  try {
    view
      .find((n) => n.type === "button" && n.text().includes("Lấy thông tin"))
      .props.onClick();
    await settle(view);

    const expectedPolls = 3 + gh.MAX_SUMMARY_POLL_ERRORS;
    for (let i = 0; i < expectedPolls; i += 1) {
      assert.equal(timers.pendingCount(), 1);
      timers.runNext();
      await settle(view);
    }
    assert.equal(calls, expectedPolls);
    assert.equal(timers.pendingCount(), 0);
    const alert = view.find((n) => n.props.role === "alert");
    assert.ok(alert);
    assert.ok(alert.text().includes(gh.TEXT.summaryFailed));
    assert.ok(alert.text().includes("Lấy lại"));
    // Profile remains visible when polling loses connection.
    assert.ok(view.text().includes("Ứng Viên Mẫu"));
  } finally {
    view.unmount();
    timers.restore();
  }
});

test("GithubPanel locks refetch while AI summarizes and preserves profile when refetch fails", async () => {
  setBlindScoring(false);
  let postCall = 0;
  const secondPost = deferred();
  const { session, posts } = makeSession({
    onPost: () => {
      postCall += 1;
      if (postCall === 1) {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: makeReport(),
        });
      }
      if (postCall === 2) return secondPost.promise;
      return Promise.resolve({
        response: { ok: false, status: 404 },
        error: {
          code: "GITHUB_NOT_FOUND",
          message: "Không tìm thấy tài khoản GitHub này.",
        },
      });
    },
    onGet: async () => ({
      response: { ok: true, status: 200 },
      data: {
        state: "completed",
        queue_ahead: 0,
        result: { prompt_version: "gh-v1", items: [], dropped: 0 },
        error_code: null,
        message: null,
      },
    }),
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const timers = installWindowTimers();
  try {
    const fetchBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Lấy thông tin"),
    );
    fetchBtn.props.onClick();
    await settle(view);

    // Locked while summary is waiting.
    const lockedRefetch = view.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy lại",
    );
    assert.equal(lockedRefetch.props.disabled, true);
    lockedRefetch.props.onClick();
    assert.equal(posts.length, 1);

    // Unlocks once summary settles.
    timers.runNext();
    await settle(view);
    const refetch = view.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy lại",
    );
    assert.equal(Boolean(refetch.props.disabled), false);

    // Refetch keeps current profile visible while loading and after failure.
    refetch.props.onClick();
    await view.flush();
    assert.equal(posts.length, 2);
    assert.ok(view.text().includes("Ứng Viên Mẫu"));
    assert.ok(view.text().includes("Đang lấy từ GitHub…"));
    const busyRefetch = view.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy lại",
    );
    assert.equal(busyRefetch.props.disabled, true);

    const limitMessage =
      "GitHub tạm giới hạn số lần lấy từ mạng này. Thử lại sau khoảng một giờ.";
    secondPost.resolve({
      response: { ok: false, status: 503 },
      error: { code: "GITHUB_LIMIT", message: limitMessage },
    });
    await settle(view);

    assert.ok(view.text().includes("Ứng Viên Mẫu"));
    assert.ok(view.text().includes("du-an-1"));
    const alert = view.find((n) => n.props.role === "alert");
    assert.ok(alert);
    assert.ok(alert.text().includes(limitMessage));
    const readyRefetch = view.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy lại",
    );
    assert.equal(Boolean(readyRefetch.props.disabled), false);

    // 404 GITHUB_NOT_FOUND on refetch also keeps the viewed profile and shows error.
    readyRefetch.props.onClick();
    await settle(view);
    assert.ok(view.text().includes("Ứng Viên Mẫu"));
    const notFoundAlert = view.find((n) => n.props.role === "alert");
    assert.ok(notFoundAlert);
    assert.ok(
      notFoundAlert.text().includes("Không tìm thấy tài khoản GitHub này."),
    );
  } finally {
    view.unmount();
    timers.restore();
  }
});

test("GithubPanel wipes profile when access is refused during summary poll or refetch", async () => {
  setBlindScoring(false);

  // 1. Refused (403) during summary poll clears profile from screen.
  const pollDenied = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport(),
    }),
    onGet: async () => ({
      response: { ok: false, status: 403 },
      error: {
        code: "STORAGE_DENIED",
        message: "Ứng viên đã rút đồng ý xử lý dữ liệu.",
      },
    }),
  }).session;
  const v1 = mount(GithubPanel, {
    session: pollDenied,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const t1 = installWindowTimers();
  try {
    v1.find((n) => n.type === "button").props.onClick();
    await settle(v1);
    assert.ok(v1.text().includes("Ứng Viên Mẫu"));
    t1.runNext();
    await settle(v1);
    assert.equal(t1.pendingCount(), 0);
    assert.equal(v1.text().includes("Ứng Viên Mẫu"), false);
    assert.equal(v1.text().includes("du-an-1"), false);
    const alert1 = v1.find((n) => n.props.role === "alert");
    assert.ok(alert1);
    assert.ok(alert1.text().includes("Ứng viên đã rút đồng ý xử lý dữ liệu."));
  } finally {
    v1.unmount();
    t1.restore();
  }

  // 2. Unstructured 403 during summary poll wipes profile without naming "Lấy lại".
  const pollRawDenied = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport(),
    }),
    onGet: async () => ({
      response: { ok: false, status: 403 },
      error: null,
    }),
  }).session;
  const vRaw = mount(GithubPanel, {
    session: pollRawDenied,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const tRaw = installWindowTimers();
  try {
    vRaw.find((n) => n.type === "button").props.onClick();
    await settle(vRaw);
    tRaw.runNext();
    await settle(vRaw);
    assert.equal(vRaw.text().includes("Ứng Viên Mẫu"), false);
    const rawAlert = vRaw.find((n) => n.props.role === "alert");
    assert.ok(rawAlert);
    assert.ok(rawAlert.text().includes(gh.TEXT.fetchFailed));
    assert.equal(rawAlert.text().includes("Lấy lại"), false);
  } finally {
    vRaw.unmount();
    tRaw.restore();
  }

  // 3. Refused (404 STORAGE_NOT_FOUND) during refetch also wipes the displayed profile.
  let postCall = 0;
  const refetchDenied = makeSession({
    onPost: async () => {
      postCall += 1;
      if (postCall === 1) {
        return {
          response: { ok: true, status: 200 },
          data: makeReport({ summary_id: null }),
        };
      }
      return {
        response: { ok: false, status: 404 },
        error: {
          code: "STORAGE_NOT_FOUND",
          message: "Không còn quyền xem tài liệu này.",
        },
      };
    },
  }).session;
  const v2 = mount(GithubPanel, {
    session: refetchDenied,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  try {
    v2.find((n) => n.type === "button").props.onClick();
    await settle(v2);
    assert.ok(v2.text().includes("Ứng Viên Mẫu"));
    const refetchBtn = v2.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy lại",
    );
    refetchBtn.props.onClick();
    await settle(v2);
    assert.equal(v2.text().includes("Ứng Viên Mẫu"), false);
    assert.equal(v2.text().includes("du-an-1"), false);
    const alert2 = v2.find((n) => n.props.role === "alert");
    assert.ok(alert2);
    assert.ok(alert2.text().includes("Không còn quyền xem tài liệu này."));
  } finally {
    v2.unmount();
  }
});

test("GithubPanel reports timeout errors with dedicated message", async () => {
  setBlindScoring(false);
  const { session } = makeSession({
    onPost: async () => {
      throw new DOMException("Timed out", "TimeoutError");
    },
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  try {
    view.find((n) => n.type === "button").props.onClick();
    await settle(view);
    const alert = view.find((n) => n.props.role === "alert");
    assert.ok(alert);
    assert.ok(alert.text().includes(gh.TEXT.fetchTimeout));
  } finally {
    view.unmount();
  }
});

test("GithubPanel includes failing project URL in browser-open error alert", async () => {
  setBlindScoring(false);
  let failOpen = true;
  const projectUrl = `https://github.com/${ACCOUNT}/du-an-1`;
  const { session } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport({ summary_id: null }),
    }),
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => {
      if (failOpen) throw new Error("LINK_FAILED");
    },
  });
  try {
    view.find((n) => n.type === "button").props.onClick();
    await settle(view);

    const openBtn = view.find(
      (n) => n.type === "button" && n.props["aria-label"] === "Mở du-an-1",
    );
    openBtn.props.onClick();
    await settle(view);
    const openAlert = view.find((n) => n.props.role === "alert");
    assert.ok(openAlert);
    assert.ok(openAlert.text().includes(gh.TEXT.openFailed));
    assert.ok(openAlert.text().includes(projectUrl));

    failOpen = false;
    openBtn.props.onClick();
    await settle(view);
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
  } finally {
    view.unmount();
  }
});

test("GithubPanel shows rename notice only when returned handle differs beyond case", async () => {
  setBlindScoring(false);
  let returnedAccount = "tai-khoan-moi";
  const { session } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport({
        summary_id: null,
        profile: {
          account: returnedAccount,
          url: `https://github.com/${returnedAccount}`,
        },
      }),
    }),
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  try {
    view.find((n) => n.type === "button").props.onClick();
    await settle(view);
    const renamedNotice =
      "GitHub cho biết tài khoản này nay tên là tai-khoan-moi.";
    assert.ok(view.text().includes(renamedNotice));

    returnedAccount = ACCOUNT.toUpperCase();
    const refetchBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Lấy lại",
    );
    refetchBtn.props.onClick();
    await settle(view);
    assert.equal(
      view.text().includes("GitHub cho biết tài khoản này nay tên là"),
      false,
    );
  } finally {
    view.unmount();
  }
});

test("GithubPanel treats completed summary with null result as failed and wraps narrow content", async () => {
  setBlindScoring(false);
  const { session } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport(),
    }),
    onGet: async () => ({
      response: { ok: true, status: 200 },
      data: {
        state: "completed",
        queue_ahead: 0,
        result: null,
        error_code: null,
        message: null,
      },
    }),
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const timers = installWindowTimers();
  try {
    assert.ok(LINK_ALERT_CLASS.includes("[overflow-wrap:anywhere]"));
    assert.ok(LINK_ALERT_CLASS.includes("min-w-0"));

    view.find((n) => n.type === "button").props.onClick();
    await settle(view);
    timers.runNext();
    await settle(view);

    const summaryAlert = view.find((n) => n.props.role === "alert");
    assert.ok(summaryAlert);
    assert.ok(summaryAlert.text().includes(gh.TEXT.summaryFailed));
    assert.equal(view.text().includes(gh.TEXT.summaryEmpty), false);
  } finally {
    view.unmount();
    timers.restore();
  }
});

test("createGithubStore runs outside React, loads links once and cancels late work on dispose", async () => {
  const LINKS_PATH =
    "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/links";
  const latePost = deferred();
  let linksCalls = 0;
  let linksSignal;
  const { session, posts, deletes } = makeSession({
    onPost: () => latePost.promise,
    onGet: async (apiPath, init) => {
      if (apiPath === LINKS_PATH) {
        linksCalls += 1;
        linksSignal = init.signal;
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: DOC.documentId,
            links: [
              {
                kind: "github",
                url: `https://github.com/${ACCOUNT}`,
                page: 1,
                account: ACCOUNT,
              },
            ],
            omitted: 0,
            unread_pages: 0,
          },
        };
      }
      throw new Error(`UNEXPECTED_GET_${apiPath}`);
    },
  });
  const store = gs.createGithubStore(session, {
    target: DOC.target,
    documentId: DOC.documentId,
    applicationId: "app-1",
  });
  let notifications = 0;
  const unsub = store.subscribe(() => {
    notifications += 1;
  });
  store.loadLinks();
  store.loadLinks();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(linksCalls, 1);
  assert.equal(linksSignal.aborted, false);
  assert.equal(store.getSnapshot().links.kind, "ready");
  assert.ok(notifications >= 2);

  store.fetch(ACCOUNT);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].init.body, {
    account: ACCOUNT,
    application_id: "app-1",
  });
  assert.equal(gs.accountPhase(store.getSnapshot(), ACCOUNT).kind, "loading");

  store.dispose();
  assert.equal(store.getSnapshot().links.kind, "idle");
  assert.equal(gs.accountPhase(store.getSnapshot(), ACCOUNT).kind, "idle");

  // Late POST arriving after dispose cancels its summary_id and never populates memory.
  latePost.resolve({
    response: { ok: true, status: 200 },
    data: makeReport({ summary_id: "sum-late" }),
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(deletes.length, 1);
  assert.equal(deletes[0].init.params.path.summary_id, "sum-late");
  assert.equal(gs.accountPhase(store.getSnapshot(), ACCOUNT).kind, "idle");
  assert.deepEqual(gs.accountPhase(store.getSnapshot(), "constructor"), {
    kind: "idle",
  });
  unsub();
});

test("GithubPanel renders Đã đóng góp cho in null, empty, exact and partial states with safe text and Mở button", async () => {
  setBlindScoring(false);
  const contribUrl = `https://github.com/to-chuc/kho-mau/pulls?q=is%3Apr+is%3Amerged+author%3A${ACCOUNT}`;
  const variants = [
    null,
    { partial: false, repositories: [] },
    {
      partial: false,
      repositories: [
        {
          repository: "to-chuc/kho-mau",
          url: contribUrl,
          merged_pull_requests: 3,
          last_merged_at: null,
          titles: [
            "Sửa lỗi truy vấn <img src=x onerror=alert(1)>",
            "Thêm kiểm thử đơn vị",
          ],
        },
      ],
    },
    {
      partial: true,
      repositories: [
        {
          repository: "to-chuc/kho-mau",
          url: contribUrl,
          merged_pull_requests: 3,
          last_merged_at: null,
          titles: ["Sửa lỗi truy vấn"],
        },
      ],
    },
  ];
  let idx = 0;
  const opened = [];
  let failOpen = false;
  const { session } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport({
        summary_id: null,
        profile: { contributions: variants[idx++] },
      }),
    }),
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async (url) => {
      if (failOpen) throw new Error("LINK_FAILED");
      opened.push(url);
    },
  });
  try {
    // 1. null -> unavailable copy (not role="alert").
    view.find((n) => n.type === "button").props.onClick();
    await settle(view);
    assert.ok(view.text().includes("Đã đóng góp cho"));
    assert.ok(
      view
        .text()
        .includes("GitHub chưa trả phần đóng góp. Bấm Lấy lại để thử lại."),
    );
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );

    // 2. Empty repositories -> empty copy.
    view
      .find((n) => n.type === "button" && n.text().trim() === "Lấy lại")
      .props.onClick();
    await settle(view);
    assert.ok(
      view
        .text()
        .includes("Không thấy pull request nào đã gộp vào kho của người khác."),
    );

    // 3. Populated, partial=false -> exact count, escaped title text, accessible Mở button.
    view
      .find((n) => n.type === "button" && n.text().trim() === "Lấy lại")
      .props.onClick();
    await settle(view);
    assert.ok(view.text().includes("to-chuc/kho-mau"));
    assert.ok(view.text().includes("3 pull request đã được gộp"));
    assert.equal(view.text().includes("ít nhất 3 pull request"), false);
    assert.ok(
      view.text().includes("Sửa lỗi truy vấn <img src=x onerror=alert(1)>"),
    );
    assert.equal(
      view.find((n) => n.type === "img"),
      null,
    );

    const openBtn = view.find(
      (n) =>
        n.type === "button" && n.props["aria-label"] === "Mở to-chuc/kho-mau",
    );
    assert.ok(openBtn);
    openBtn.props.onClick();
    await settle(view);
    assert.deepEqual(opened, [contribUrl]);

    failOpen = true;
    openBtn.props.onClick();
    await settle(view);
    const alert = view.find((n) => n.props.role === "alert");
    assert.ok(alert);
    assert.ok(alert.text().includes(gh.TEXT.openFailed));
    assert.ok(alert.text().includes(contribUrl));

    // 4. Populated, partial=true -> "ít nhất N pull request đã được gộp".
    failOpen = false;
    view
      .find((n) => n.type === "button" && n.text().trim() === "Lấy lại")
      .props.onClick();
    await settle(view);
    assert.ok(view.text().includes("ít nhất 3 pull request đã được gộp"));
  } finally {
    view.unmount();
  }
});

test("GithubReviewStrip and CriterionGithubMatches cover empty, waiting, matched, partial, null, failed and summary_message states", async () => {
  const LINKS_PATH =
    "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/links";
  const CRITERIA = [{ key: "python" }, { key: "sql" }];
  const opened = [];
  let failOpen = false;
  const openFn = async (url) => {
    if (failOpen) throw new Error("LINK_FAILED");
    opened.push(url);
  };
  function Harness({ store }) {
    const map = useReviewGithubMatches(store, CRITERIA);
    return React.createElement(
      "div",
      null,
      React.createElement(GithubReviewStrip, { store }),
      ...CRITERIA.map((c) => {
        const items = map?.get(c.key) ?? null;
        return React.createElement(
          "article",
          { key: c.key, "data-criterion": c.key },
          items !== null
            ? React.createElement(CriterionGithubMatches, {
                matches: items,
                open: openFn,
              })
            : null,
        );
      }),
    );
  }

  // 1. No GitHub link -> strip renders nothing.
  const emptySession = makeSession({
    onGet: async () => ({
      response: { ok: true, status: 200 },
      data: {
        document_id: DOC.documentId,
        links: [
          {
            kind: "web",
            url: "https://example.com",
            page: 1,
            account: null,
          },
        ],
        omitted: 0,
        unread_pages: 0,
      },
    }),
  }).session;
  const emptyStore = gs.createGithubStore(emptySession, {
    target: DOC.target,
    documentId: DOC.documentId,
    applicationId: "app-1",
  });
  emptyStore.loadLinks();
  const emptyView = mount(Harness, { store: emptyStore });
  try {
    await settle(emptyView);
    assert.equal(emptyView.text().trim(), "");
  } finally {
    emptyView.unmount();
    emptyStore.dispose();
  }

  // 2. Full lifecycle across states: idle -> loading -> failed -> waiting -> done(matches) -> done([]) -> done(null) -> failed AI -> none(summary_message).
  const contribUrl = `https://github.com/to-chuc/kho-mau/pulls?q=is%3Apr+is%3Amerged+author%3A${ACCOUNT}`;
  const fullReport = (extra = {}) =>
    makeReport({
      ...extra,
      profile: {
        contributions: {
          partial: true,
          repositories: [
            {
              repository: "to-chuc/kho-mau",
              url: contribUrl,
              merged_pull_requests: 3,
              last_merged_at: null,
              titles: ["Tối ưu ORM"],
            },
          ],
        },
        ...(extra.profile ?? {}),
      },
    });
  let postIdx = 0;
  let pollIdx = 0;
  const okPost = (summaryId) => () => ({
    response: { ok: true, status: 200 },
    data: fullReport({ summary_id: summaryId }),
  });
  const postResponses = [
    () => ({
      response: { ok: false, status: 503 },
      error: {
        code: "GITHUB_UNAVAILABLE",
        message: "GitHub tạm không phản hồi.",
      },
    }),
    okPost("sum-1"),
    okPost("sum-2"),
    okPost("sum-3"),
    okPost("sum-4"),
    () => ({
      response: { ok: true, status: 200 },
      data: fullReport({
        summary_id: null,
        summary_message: "Các dự án công khai không có nội dung để đọc.",
      }),
    }),
  ];
  const pollResponses = [
    // sum-1: queued -> done with valid + unknown criterion/source
    {
      state: "queued",
      queue_ahead: 2,
      result: null,
      error_code: null,
      message: null,
    },
    {
      state: "completed",
      queue_ahead: 0,
      result: {
        prompt_version: "gh-v1",
        items: [
          {
            project: "du-an-1",
            text_vi: "Dịch vụ Python",
            quote: "FastAPI",
          },
        ],
        matches: [
          {
            criterion_key: "python",
            source: "du-an-1",
            quote: "FastAPI service",
          },
          {
            criterion_key: "python",
            source: "to-chuc/kho-mau",
            quote: "Tối ưu ORM",
          },
          {
            criterion_key: "python",
            source: "khong-co-trong-bao-cao",
            quote: "Nguồn giả",
          },
          {
            criterion_key: "tieu-chi-la",
            source: "du-an-1",
            quote: "Khóa lạ",
          },
        ],
        dropped: 0,
      },
      error_code: null,
      message: null,
    },
    // sum-2: completed with empty matches []
    {
      state: "completed",
      queue_ahead: 0,
      result: { prompt_version: "gh-v1", items: [], matches: [], dropped: 0 },
      error_code: null,
      message: null,
    },
    // sum-3: completed with null matches
    {
      state: "completed",
      queue_ahead: 0,
      result: { prompt_version: "gh-v1", items: [], matches: null, dropped: 0 },
      error_code: null,
      message: null,
    },
    // sum-4: failed AI
    {
      state: "failed",
      queue_ahead: 0,
      result: null,
      error_code: "AI_FAILED",
      message: "AI lỗi",
    },
  ];
  const { session } = makeSession({
    onPost: async () => postResponses[postIdx++](),
    onGet: async (apiPath) => {
      if (apiPath === LINKS_PATH) {
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: DOC.documentId,
            links: [
              {
                kind: "github",
                url: `https://github.com/${ACCOUNT}`,
                page: 1,
                account: ACCOUNT,
              },
            ],
            omitted: 0,
            unread_pages: 0,
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: pollResponses[pollIdx++],
      };
    },
  });
  const store = gs.createGithubStore(session, {
    target: DOC.target,
    documentId: DOC.documentId,
    applicationId: "app-1",
  });
  const view = mount(Harness, { store });
  const timers = installWindowTimers();
  try {
    store.loadLinks();
    await settle(view);
    assert.ok(view.text().includes("Lấy thông tin GitHub"));
    assert.ok(view.text().includes(gh.githubNoticeText(ACCOUNT)));

    // First click fails -> retry alert.
    view
      .find(
        (n) =>
          n.type === "button" && n.text().trim() === "Lấy thông tin GitHub",
      )
      .props.onClick();
    await settle(view);
    assert.ok(view.text().includes("GitHub tạm không phản hồi."));
    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Thử lại",
    );
    assert.ok(retryBtn);

    // Retry -> waiting with queue ahead 2.
    retryBtn.props.onClick();
    await settle(view);
    assert.ok(view.text().includes("AI đang đọc các dự án…"));
    timers.runNext();
    await settle(view);
    const status = view.find((n) => n.props.role === "status");
    assert.ok(status);
    assert.ok(
      status.text().includes("AI đang đọc các dự án… Còn 2 việc trước."),
    );

    // Poll completes with matches.
    timers.runNext();
    await settle(view);
    const [, fetchedTime] = fmt
      .formatTimestamp("2026-12-20T08:15:00Z")
      .split(" ");
    assert.ok(view.text().includes(`GitHub: ${ACCOUNT}`));
    assert.ok(view.text().includes(`Lấy lúc ${fetchedTime}.`));
    assert.ok(
      view
        .text()
        .includes(
          "Chỉ để tham khảo, không đổi điểm và không đổi mức AI đề xuất.",
        ),
    );
    const pyBox = view.find((n) => n.props["data-criterion"] === "python");
    const sqlBox = view.find((n) => n.props["data-criterion"] === "sql");
    assert.ok(pyBox.text().includes("Trên GitHub"));
    assert.ok(pyBox.text().includes("AI tìm giúp, chưa kiểm chứng"));
    assert.ok(pyBox.text().includes("du-an-1"));
    assert.ok(pyBox.text().includes("Dự án của ứng viên"));
    assert.ok(pyBox.text().includes("“FastAPI service”"));
    assert.ok(pyBox.text().includes("to-chuc/kho-mau"));
    assert.ok(
      pyBox
        .text()
        .includes("Đã đóng góp cho, ít nhất 3 pull request đã được gộp"),
    );
    assert.ok(pyBox.text().includes("“Tối ưu ORM”"));
    assert.equal(pyBox.text().includes("khong-co-trong-bao-cao"), false);
    assert.equal(view.text().includes("Khóa lạ"), false);
    assert.equal(
      sqlBox.text().trim(),
      "Trên GitHub: không thấy dự án liên quan đến tiêu chí này.",
    );

    const openContrib = view.find(
      (n) =>
        n.type === "button" && n.props["aria-label"] === "Mở to-chuc/kho-mau",
    );
    assert.ok(openContrib);
    openContrib.props.onClick();
    await settle(view);
    assert.deepEqual(opened, [contribUrl]);
    failOpen = true;
    openContrib.props.onClick();
    await settle(view);
    assert.ok(pyBox.text().includes(gh.TEXT.openFailed));
    assert.ok(pyBox.text().includes(contribUrl));
    failOpen = false;

    // Refetch -> completed with empty matches [] -> empty line under every criterion, no error in strip.
    view
      .find((n) => n.type === "button" && n.text().trim() === "Lấy lại")
      .props.onClick();
    await settle(view);
    timers.runNext();
    await settle(view);
    assert.equal(
      view
        .find((n) => n.props["data-criterion"] === "python")
        .text()
        .trim(),
      "Trên GitHub: không thấy dự án liên quan đến tiêu chí này.",
    );
    assert.equal(
      view.text().includes("AI chưa tìm được phần liên quan."),
      false,
    );

    // Refetch -> completed with matches: null -> nothing under criteria, strip shows unavailable notice.
    view
      .find((n) => n.type === "button" && n.text().trim() === "Lấy lại")
      .props.onClick();
    await settle(view);
    timers.runNext();
    await settle(view);
    assert.equal(
      view
        .find((n) => n.props["data-criterion"] === "python")
        .text()
        .trim(),
      "",
    );
    assert.ok(
      view
        .text()
        .includes("AI chưa tìm được phần liên quan. Bấm Lấy lại để làm lại."),
    );

    // Refetch -> AI failed -> nothing under criteria, strip shows unavailable notice.
    view
      .find((n) => n.type === "button" && n.text().trim() === "Lấy lại")
      .props.onClick();
    await settle(view);
    timers.runNext();
    await settle(view);
    assert.equal(
      view
        .find((n) => n.props["data-criterion"] === "python")
        .text()
        .trim(),
      "",
    );
    assert.ok(
      view
        .text()
        .includes("AI chưa tìm được phần liên quan. Bấm Lấy lại để làm lại."),
    );

    // Refetch -> summary_id: null with summary_message -> nothing under criteria, strip shows summary_message.
    view
      .find((n) => n.type === "button" && n.text().trim() === "Lấy lại")
      .props.onClick();
    await settle(view);
    assert.equal(
      view
        .find((n) => n.props["data-criterion"] === "python")
        .text()
        .trim(),
      "",
    );
    assert.ok(
      view.text().includes("Các dự án công khai không có nội dung để đọc."),
    );
  } finally {
    view.unmount();
    store.dispose();
    timers.restore();
  }
});

test("createGithubStore skips DELETE cancel if another session took over before dispose", async () => {
  const savedWindow = globalThis.window;
  globalThis.window ??= {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
  const timers = installWindowTimers();
  const { session, deletes } = makeSession({
    identity: { session_id: "sess-user-a" },
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport({ summary_id: "sum-user-a" }),
    }),
    onGet: async () => ({
      response: { ok: true, status: 200 },
      data: {
        state: "running",
        queue_ahead: 0,
        result: null,
        error_code: null,
        message: null,
      },
    }),
  });
  const store = gs.createGithubStore(session, {
    target: DOC.target,
    documentId: DOC.documentId,
    applicationId: null,
  });
  try {
    store.fetch(ACCOUNT);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(timers.pendingCount(), 1);
    // User B replaces User A on the same MemorySessionState before store disposes.
    session.clear();
    assert.equal(
      session.accept(session.ticket(), {
        token: "synthetic-token-b",
        identity: makeIdentity("sess-user-b"),
      }),
      true,
    );
    store.dispose();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(timers.pendingCount(), 0);
    assert.equal(deletes.length, 0);
  } finally {
    store.dispose();
    timers.restore();
    if (savedWindow === undefined) delete globalThis.window;
    else globalThis.window = savedWindow;
  }
});

test("GithubPanel wipes memory and stops polling when the same MemorySessionState clears and accepts another login", async () => {
  setBlindScoring(false);
  const { session, posts, deletes } = makeSession({
    identity: { session_id: "sess-a" },
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport({ summary_id: "sum-sess-a" }),
    }),
    onGet: async () => ({
      response: { ok: true, status: 200 },
      data: {
        state: "running",
        queue_ahead: 0,
        result: null,
        error_code: null,
        message: null,
      },
    }),
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  const timers = installWindowTimers();
  try {
    view.find((n) => n.type === "button").props.onClick();
    await settle(view);
    assert.ok(view.text().includes("Ứng Viên Mẫu"));
    assert.equal(timers.pendingCount(), 1);

    session.clear();
    await settle(view);
    assert.equal(timers.pendingCount(), 0);
    assert.equal(deletes.length, 0);
    assert.equal(view.text().includes("Ứng Viên Mẫu"), false);

    assert.equal(
      session.accept(session.ticket(), {
        token: "synthetic-token-b",
        identity: makeIdentity("sess-b"),
      }),
      true,
    );
    await settle(view);
    assert.equal(posts.length, 1);
    assert.equal(view.text().includes("Ứng Viên Mẫu"), false);
    assert.ok(view.text().includes(gh.githubNoticeText(ACCOUNT)));
  } finally {
    view.unmount();
    timers.restore();
  }
});

test("GithubPanel never leaks failed open URL or fold state across candidate switch", async () => {
  setBlindScoring(false);
  let failOpen = true;
  const { session } = makeSession({
    onPost: async (_apiPath, init) => {
      const cid = init.params.path.candidate_id;
      const acct = cid === "cand-2" ? "ung-vien-hai" : ACCOUNT;
      return {
        response: { ok: true, status: 200 },
        data: makeReport({
          summary_id: null,
          profile: {
            account: acct,
            url: `https://github.com/${acct}`,
            projects: Array.from({ length: 7 }, (_, i) =>
              makeProject(i + 1, {
                url: `https://github.com/${acct}/du-an-${String(i + 1)}`,
              }),
            ),
          },
        }),
      };
    },
  });
  const view = mount(GithubPanel, {
    session,
    target: { candidate_id: "cand-1", revision: 1 },
    documentId: "doc-1",
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => {
      if (failOpen) throw new Error("LINK_FAILED");
    },
  });
  try {
    view.find((n) => n.type === "button").props.onClick();
    await settle(view);
    view
      .find((n) => n.type === "button" && n.text().includes("Xem thêm"))
      .props.onClick();
    view
      .find(
        (n) => n.type === "button" && n.props["aria-label"] === "Mở du-an-1",
      )
      .props.onClick();
    await settle(view);
    assert.ok(view.text().includes(`https://github.com/${ACCOUNT}/du-an-1`));
    assert.ok(view.text().includes("Thu gọn 2 dự án"));

    // Switch candidate/document without unmounting GithubPanel.
    failOpen = false;
    view.rerender({
      session,
      target: { candidate_id: "cand-2", revision: 1 },
      documentId: "doc-2",
      account: "ung-vien-hai",
      headingLevel: 3,
      openLink: async () => undefined,
    });
    await settle(view);
    view.find((n) => n.type === "button").props.onClick();
    await settle(view);

    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
    assert.equal(
      view.text().includes(`https://github.com/${ACCOUNT}/du-an-1`),
      false,
    );
    assert.ok(view.text().includes("Xem thêm 2 dự án"));
  } finally {
    view.unmount();
  }
});

test("useReviewGithubMatches deduplicates renamed handles and keeps OpenErrorAlert during another account poll", async () => {
  const LINKS_PATH =
    "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/links";
  const CRITERIA = [{ key: "python" }];
  const { session } = makeSession({
    onGet: async (apiPath) => {
      if (apiPath === LINKS_PATH) {
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: DOC.documentId,
            links: [
              {
                kind: "github",
                url: "https://github.com/ten-cu",
                page: 1,
                account: "ten-cu",
              },
              {
                kind: "github",
                url: "https://github.com/ten-moi",
                page: 1,
                account: "ten-moi",
              },
            ],
            omitted: 0,
            unread_pages: 0,
          },
        };
      }
      if (apiPath.endsWith("/summaries/{summary_id}")) {
        return {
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
                  source: "du-an-1",
                  quote: "FastAPI",
                },
              ],
              dropped: 0,
            },
            error_code: null,
            message: null,
          },
        };
      }
      throw new Error(`UNEXPECTED_${apiPath}`);
    },
    onPost: async (_apiPath, init) => ({
      response: { ok: true, status: 200 },
      data: makeReport({
        summary_id: `sum-${init.body.account}`,
        profile: {
          account: "ten-moi",
          url: "https://github.com/ten-moi",
        },
      }),
    }),
  });
  function Harness({ store }) {
    const map = useReviewGithubMatches(store, CRITERIA);
    const items = map?.get("python") ?? null;
    return items !== null
      ? React.createElement(CriterionGithubMatches, {
          matches: items,
          open: async () => {
            throw new Error("LINK_FAILED");
          },
        })
      : null;
  }
  const store = gs.createGithubStore(session, {
    target: DOC.target,
    documentId: DOC.documentId,
    applicationId: "app-1",
  });
  const view = mount(Harness, { store });
  const timers = installWindowTimers();
  try {
    store.loadLinks();
    await settle(view);
    store.fetch("ten-cu");
    store.fetch("ten-moi");
    await settle(view);
    timers.runNext();
    timers.runNext();
    await settle(view);
    // Both handles resolved to ten-moi/du-an-1 -> rendered only once.
    const openBtns = view.findAll(
      (n) => n.type === "button" && n.props["aria-label"] === "Mở du-an-1",
    );
    assert.equal(openBtns.length, 1);

    openBtns[0].props.onClick();
    await settle(view);
    assert.ok(view.find((n) => n.props.role === "alert"));
  } finally {
    view.unmount();
    store.dispose();
    timers.restore();
  }
});

test("GithubReviewStrip displays account name and keeps strip frame in loading and failed states", async () => {
  const LINKS_PATH =
    "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/links";
  const pendingFirst = deferred();
  const { session } = makeSession({
    onGet: async (apiPath) => {
      assert.equal(apiPath, LINKS_PATH);
      return {
        response: { ok: true, status: 200 },
        data: {
          document_id: DOC.documentId,
          links: [
            {
              kind: "github",
              url: "https://github.com/ung-vien-mot",
              page: 1,
              account: "ung-vien-mot",
            },
            {
              kind: "github",
              url: "https://github.com/ung-vien-hai",
              page: 1,
              account: "ung-vien-hai",
            },
          ],
          omitted: 0,
          unread_pages: 0,
        },
      };
    },
    onPost: (_apiPath, init) => {
      if (init.body.account === "ung-vien-mot") return pendingFirst.promise;
      return Promise.resolve({
        response: { ok: false, status: 404 },
        error: {
          code: "GITHUB_NOT_FOUND",
          message: "Không tìm thấy tài khoản GitHub này.",
        },
      });
    },
  });
  const store = gs.createGithubStore(session, {
    target: DOC.target,
    documentId: DOC.documentId,
    applicationId: "app-1",
  });
  const view = mount(GithubReviewStrip, { store });
  try {
    store.loadLinks();
    await settle(view);
    // Idle strips show notice text without redundant "GitHub: ..." header.
    assert.equal(view.text().includes("GitHub: ung-vien-mot"), false);

    store.fetch("ung-vien-mot");
    store.fetch("ung-vien-hai");
    await settle(view);

    const sections = view.findAll((n) => n.type === "section");
    assert.equal(sections.length, 2);
    assert.ok(sections[0].text().includes("GitHub: ung-vien-mot"));
    assert.ok(sections[0].text().includes("Đang lấy từ GitHub…"));
    assert.ok(sections[1].text().includes("GitHub: ung-vien-hai"));
    assert.ok(
      sections[1].text().includes("Không tìm thấy tài khoản GitHub này."),
    );
    assert.ok(sections[1].props.className.includes("border-border"));
  } finally {
    view.unmount();
    store.dispose();
  }
});

test("GithubPanel treats partial empty contributions as unavailable instead of claiming none", async () => {
  setBlindScoring(false);
  const { session } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport({
        summary_id: null,
        profile: { contributions: { partial: true, repositories: [] } },
      }),
    }),
  });
  const view = mount(GithubPanel, {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  try {
    view.find((n) => n.type === "button").props.onClick();
    await settle(view);
    assert.ok(view.text().includes(gh.TEXT.contributionsUnavailable));
    assert.equal(view.text().includes(gh.TEXT.contributionsEmpty), false);
  } finally {
    view.unmount();
  }
});

test("useReviewGithubMatches hides empty criterion line while another fetched account is pending or failed, keeping found matches", async () => {
  const LINKS_PATH =
    "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/links";
  const CRITERIA = [{ key: "python" }, { key: "sql" }];
  let secondMode = "failed";
  const { session } = makeSession({
    onGet: async (apiPath, init) => {
      if (apiPath === LINKS_PATH) {
        return {
          response: { ok: true, status: 200 },
          data: {
            document_id: DOC.documentId,
            links: [
              {
                kind: "github",
                url: "https://github.com/ung-vien-mot",
                page: 1,
                account: "ung-vien-mot",
              },
              {
                kind: "github",
                url: "https://github.com/ung-vien-hai",
                page: 1,
                account: "ung-vien-hai",
              },
            ],
            omitted: 0,
            unread_pages: 0,
          },
        };
      }
      const sid = init.params.path.summary_id;
      if (sid === "sum-mot") {
        return {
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
                  source: "du-an-1",
                  quote: "FastAPI",
                },
              ],
              dropped: 0,
            },
            error_code: null,
            message: null,
          },
        };
      }
      if (secondMode === "failed") {
        return {
          response: { ok: true, status: 200 },
          data: {
            state: "failed",
            queue_ahead: 0,
            result: null,
            error_code: "AI_FAILED",
            message: "AI lỗi",
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          state: "completed",
          queue_ahead: 0,
          result: {
            prompt_version: "gh-v1",
            items: [],
            matches: [],
            dropped: 0,
          },
          error_code: null,
          message: null,
        },
      };
    },
    onPost: async (_apiPath, init) => {
      const acct = init.body.account;
      return {
        response: { ok: true, status: 200 },
        data: makeReport({
          summary_id:
            acct === "ung-vien-mot" ? "sum-mot" : `sum-hai-${secondMode}`,
          profile: { account: acct, url: `https://github.com/${acct}` },
        }),
      };
    },
  });
  function Harness({ store }) {
    const map = useReviewGithubMatches(store, CRITERIA);
    return React.createElement(
      "div",
      null,
      React.createElement(GithubReviewStrip, { store }),
      ...CRITERIA.map((c) => {
        const items = map?.get(c.key) ?? null;
        return React.createElement(
          "article",
          { key: c.key, "data-criterion": c.key },
          items !== null
            ? React.createElement(CriterionGithubMatches, {
                matches: items,
                open: async () => undefined,
              })
            : null,
        );
      }),
    );
  }
  const store = gs.createGithubStore(session, {
    target: DOC.target,
    documentId: DOC.documentId,
    applicationId: "app-1",
  });
  const view = mount(Harness, { store });
  const timers = installWindowTimers();
  try {
    store.loadLinks();
    await settle(view);

    // Only acc-1 fetched (acc-2 stays idle) -> python matched, sql shows empty line.
    store.fetch("ung-vien-mot");
    await settle(view);
    timers.runNext();
    await settle(view);
    assert.ok(
      view
        .find((n) => n.props["data-criterion"] === "python")
        .text()
        .includes("du-an-1"),
    );
    assert.equal(
      view
        .find((n) => n.props["data-criterion"] === "sql")
        .text()
        .trim(),
      gh.TEXT.matchesEmpty,
    );

    // Fetching acc-2 (waiting then failed) hides sql empty line while keeping python match.
    store.fetch("ung-vien-hai");
    await settle(view);
    assert.ok(
      view
        .find((n) => n.props["data-criterion"] === "python")
        .text()
        .includes("du-an-1"),
    );
    assert.equal(
      view
        .find((n) => n.props["data-criterion"] === "sql")
        .text()
        .trim(),
      "",
    );

    timers.runNext();
    await settle(view);
    assert.ok(view.text().includes(gh.TEXT.matchesUnavailable));
    assert.ok(
      view
        .find((n) => n.props["data-criterion"] === "python")
        .text()
        .includes("du-an-1"),
    );
    assert.equal(
      view
        .find((n) => n.props["data-criterion"] === "sql")
        .text()
        .trim(),
      "",
    );

    // Once acc-2 refetches and completes with matches: [], sql empty line returns.
    secondMode = "done";
    store.fetch("ung-vien-hai");
    await settle(view);
    timers.runNext();
    await settle(view);
    assert.equal(
      view
        .find((n) => n.props["data-criterion"] === "sql")
        .text()
        .trim(),
      gh.TEXT.matchesEmpty,
    );
  } finally {
    view.unmount();
    store.dispose();
    timers.restore();
  }
});
