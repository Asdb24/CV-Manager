import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gh = loadTsxModule("apps/desktop/src/documents/github-model.ts");
const api = loadTsxModule("apps/desktop/src/documents/github-client.ts");
const { GithubPanel } = loadTsxModule("apps/desktop/src/documents/github.tsx");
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

function makeSession({ onPost, onGet } = {}) {
  const clientCalls = [];
  const posts = [];
  const gets = [];
  return {
    clientCalls,
    posts,
    gets,
    session: {
      client(options = {}) {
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
        };
      },
    },
  };
}

test("github-model helpers format labels, dates and polling backoff", () => {
  assert.equal(
    gh.githubNoticeText(ACCOUNT),
    `Phần mềm sẽ gửi tên tài khoản ${ACCOUNT} tới GitHub để lấy dữ liệu công khai. Nội dung CV không được gửi đi.`,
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
});

test("GitHub frontend files use no raw HTML injection, storage or console logging", () => {
  for (const rel of [
    "apps/desktop/src/documents/github-model.ts",
    "apps/desktop/src/documents/github-client.ts",
    "apps/desktop/src/documents/github.tsx",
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
  const { session, posts, gets } = makeSession({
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
  assert.equal(posts[0].options.timeoutMs, gh.GITHUB_FETCH_TIMEOUT_MS);
  assert.deepEqual(posts[0].init.params, {
    path: { candidate_id: "cand-1", document_id: "doc-1" },
    query: { revision: 3 },
  });
  assert.deepEqual(posts[0].init.body, { account: ACCOUNT });
  assert.equal(posts[0].init.signal, ctrl.signal);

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

test("unmount, document/candidate switch and blind scoring abort, stop polling and wipe memory", async () => {
  setBlindScoring(false);

  // 1. Unmount aborts an in-flight fetch.
  const pendingPost = deferred();
  const postSignals = [];
  const abortSession = makeSession({
    onPost: (_path, init) => {
      postSignals.push(init.signal);
      return pendingPost.promise;
    },
  }).session;
  const v1 = mount(GithubPanel, {
    session: abortSession,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  });
  v1.find((n) => n.type === "button").props.onClick();
  await v1.flush();
  assert.equal(postSignals.length, 1);
  assert.equal(postSignals[0].aborted, false);
  v1.unmount();
  assert.equal(postSignals[0].aborted, true);
  pendingPost.resolve({
    response: { ok: true, status: 200 },
    data: makeReport(),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  // 2. Unmount stops summary polling timers and aborts in-flight summary GET.
  const pendingGet = deferred();
  const getSignals = [];
  const pollSession = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport(),
    }),
    onGet: (_path, init) => {
      getSignals.push(init.signal);
      return pendingGet.promise;
    },
  }).session;
  const v2 = mount(GithubPanel, {
    session: pollSession,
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
    assert.equal(getSignals.length, 1);
    assert.equal(getSignals[0].aborted, false);
    v2.unmount();
    assert.equal(getSignals[0].aborted, true);
    assert.equal(t2.pendingCount(), 0);
  } finally {
    v2.unmount();
    t2.restore();
  }

  // 3. Switching CV, switching candidate, and enabling blind scoring clear memory and stop polling.
  const { session, posts, gets } = makeSession({
    onPost: async () => ({
      response: { ok: true, status: 200 },
      data: makeReport(),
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
  const baseProps = {
    session,
    target: DOC.target,
    documentId: DOC.documentId,
    account: ACCOUNT,
    headingLevel: 3,
    openLink: async () => undefined,
  };
  const v3 = mount(GithubPanel, baseProps);
  const t3 = installWindowTimers();
  try {
    v3.find((n) => n.type === "button").props.onClick();
    await settle(v3);
    assert.ok(v3.text().includes("Lập trình viên backend tổng hợp."));
    assert.equal(t3.pendingCount(), 1);

    // Switch CV -> memory dropped, timer stopped, no auto-fetch.
    v3.rerender({ ...baseProps, documentId: "doc-2" });
    await settle(v3);
    assert.equal(t3.pendingCount(), 0);
    assert.equal(v3.text().includes("Lập trình viên backend tổng hợp."), false);
    assert.ok(v3.text().includes(gh.githubNoticeText(ACCOUNT)));
    assert.equal(posts.length, 1);
    assert.equal(gets.length, 0);

    // Fetch again, then switch candidate -> memory dropped, timer stopped.
    v3.find((n) => n.type === "button").props.onClick();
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

    // Fetch again, then enable blind scoring -> hidden, memory wiped, timer stopped.
    v3.find((n) => n.type === "button").props.onClick();
    await settle(v3);
    assert.ok(v3.text().includes("Lập trình viên backend tổng hợp."));
    assert.equal(t3.pendingCount(), 1);

    setBlindScoring(true);
    await settle(v3);
    assert.equal(t3.pendingCount(), 0);
    assert.equal(v3.tree().length, 0);
    assert.equal(v3.text(), "");

    // Turn blind scoring off -> returns to clean idle state (old data never reappears).
    setBlindScoring(false);
    await settle(v3);
    assert.equal(t3.pendingCount(), 0);
    assert.equal(v3.text().includes("Lập trình viên backend tổng hợp."), false);
    assert.ok(v3.text().includes(gh.githubNoticeText(ACCOUNT)));
    assert.equal(posts.length, 3);
  } finally {
    setBlindScoring(false);
    v3.unmount();
    t3.restore();
  }
});
