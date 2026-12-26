import assert from "node:assert/strict";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const h = HarnessReact.createElement;

const erasure = loadTsxModule("apps/desktop/src/candidates/erasure-model.ts");
const {
  DUE_INTRO,
  ERASE_WARNING,
  candidateTarget,
  confirmationMatches,
  dueStatusText,
  shortCandidateId,
} = erasure;

const { ErasureDueView } = loadTsxModule(
  "apps/desktop/src/candidates/erasure.tsx",
);
const { DeleteCandidatesDialog } = loadTsxModule(
  "apps/desktop/src/candidates/delete-dialog.tsx",
);

function findButton(view, label) {
  return view.find((n) => n.type === "button" && n.text().trim() === label);
}

test("only XÓA unlocks the erase button", () => {
  for (const typed of [
    "XÓA",
    "xóa",
    " Xóa ",
    "xoá",
    "xoá".normalize("NFD"),
    "XOÁ",
    "XOA",
    "xoa",
  ])
    assert.ok(confirmationMatches(typed), typed);
  for (const typed of ["", "XO", "XÓA DỮ LIỆU", "DELETE", "x ó a"])
    assert.ok(!confirmationMatches(typed), typed);
});

test("a due candidate is shown by a short id, never a name", () => {
  assert.equal(
    shortCandidateId("6214ce28-8aba-4813-86ba-5eb175340d48"),
    "Hồ sơ #6214CE28",
  );
  assert.equal(
    DUE_INTRO,
    "Nội dung các hồ sơ này đang bị khóa. Hồ sơ chỉ hết hạn đồng ý vẫn gia hạn được.",
  );
  const item = (consent_status, openable = false) => ({
    candidate_id: "a",
    revision: 1,
    consent_status,
    consent_ended_at: "2026-12-01T00:00:00+07:00",
    applications: 0,
    positions: [],
    erasure_allowed: true,
    openable,
  });
  assert.equal(dueStatusText(item("withdrawn", true)), "Đã rút lại đồng ý");
  assert.equal(dueStatusText(item("expired", true)), "Hết hạn đồng ý");
  assert.equal(
    dueStatusText({ ...item("policy_ended"), consent_ended_at: null }),
    "Chính sách của hồ sơ đã hết hiệu lực",
  );
  // Nothing has ended when the PC clock is behind: the row asks to check it first.
  const early = { ...item("policy_not_started"), consent_ended_at: null };
  assert.match(dueStatusText(early), /kiểm tra ngày giờ của máy/u);
  assert.equal("dueRecordOpens" in erasure, false);
  assert.equal("ERASED_BEFORE" in erasure, false);
  assert.equal("receiptText" in erasure, false);
  assert.equal("ERASURE_FAILED" in erasure, false);
  assert.deepEqual(
    candidateTarget({
      id: "6214ce28-8aba-4813-86ba-5eb175340d48",
      display_name: "Nguyễn Văn A",
      revision: 3,
    }),
    {
      id: "6214ce28-8aba-4813-86ba-5eb175340d48",
      label: "Nguyễn Văn A",
      revision: 3,
    },
  );
  assert.deepEqual(
    candidateTarget({
      id: "6214ce28-8aba-4813-86ba-5eb175340d48",
      display_name: null,
      revision: 4,
    }),
    {
      id: "6214ce28-8aba-4813-86ba-5eb175340d48",
      label: "Hồ sơ #6214CE28",
      revision: 4,
    },
  );
});

test("ErasureDueView shows Mở hồ sơ only when item.openable is true and passes revision to onDelete", async () => {
  const opened = [];
  const requested = [];
  const items = [
    {
      candidate_id: "11111111-1111-4111-8111-111111111111",
      revision: 1,
      consent_status: "expired",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 1,
      positions: ["Kỹ sư Backend"],
      erasure_allowed: true,
      openable: true,
    },
    {
      candidate_id: "22222222-2222-4222-8222-222222222222",
      revision: 2,
      consent_status: "expired",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: false,
    },
    {
      candidate_id: "33333333-3333-4333-8333-333333333333",
      revision: 3,
      consent_status: "withdrawn",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: false,
    },
    {
      candidate_id: "44444444-4444-4444-8444-444444444444",
      revision: 4,
      consent_status: "withdrawn",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: true,
    },
    {
      candidate_id: "55555555-5555-4555-8555-555555555555",
      revision: 5,
      consent_status: "policy_ended",
      consent_ended_at: null,
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: false,
    },
    {
      candidate_id: "66666666-6666-4666-8666-666666666666",
      revision: 6,
      consent_status: "policy_not_started",
      consent_ended_at: null,
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: false,
    },
  ];
  const view = mount(ErasureDueView, {
    state: {
      kind: "ready",
      due: { files_pending: 0, total: items.length, items },
    },
    disabled: false,
    onRetry: () => {},
    onOpen: (id) => {
      opened.push(id);
    },
    onDelete: (target) => {
      requested.push(target);
    },
  });
  try {
    const foldButton = findButton(view, "Hồ sơ hết hạn đồng ý (6)");
    assert.ok(foldButton);
    assert.equal(foldButton.props["aria-expanded"], false);
    assert.equal(findButton(view, "Mở hồ sơ"), null);
    assert.equal(findButton(view, "Xóa vĩnh viễn…"), null);

    foldButton.props.onClick();
    await view.flush();
    assert.ok(view.text().includes(DUE_INTRO));

    const openButtons = view.findAll(
      (node) => node.type === "button" && node.text().trim() === "Mở hồ sơ",
    );
    assert.equal(openButtons.length, 2);
    for (const button of openButtons) button.props.onClick();
    assert.deepEqual(opened, [
      "11111111-1111-4111-8111-111111111111",
      "44444444-4444-4444-8444-444444444444",
    ]);

    const eraseButtons = view.findAll(
      (node) =>
        node.type === "button" && node.text().trim() === "Xóa vĩnh viễn…",
    );
    assert.equal(eraseButtons.length, 6);
    for (const button of eraseButtons) {
      assert.equal(button.props["data-variant"], "outline");
    }
    eraseButtons[4].props.onClick();
    assert.deepEqual(requested, [
      {
        id: "55555555-5555-4555-8555-555555555555",
        label: "Hồ sơ #55555555",
        revision: 5,
      },
    ]);
  } finally {
    view.unmount();
  }
});

test("ErasureDueView hides when nothing is due and shows pending CV cleanup outside the fold when files_pending > 0", async () => {
  const baseProps = {
    disabled: false,
    onRetry: () => {},
    onOpen: () => {},
    onDelete: () => {},
  };

  const emptyView = mount(ErasureDueView, {
    ...baseProps,
    state: { kind: "ready", due: { files_pending: 0, total: 0, items: [] } },
  });
  try {
    assert.equal(emptyView.text(), "");
    assert.equal(
      emptyView.find((node) => node.type === "button"),
      null,
    );
  } finally {
    emptyView.unmount();
  }

  const pendingView = mount(ErasureDueView, {
    ...baseProps,
    state: { kind: "ready", due: { files_pending: 2, total: 0, items: [] } },
  });
  try {
    assert.equal(findButton(pendingView, "Hồ sơ hết hạn đồng ý (0)"), null);
    assert.equal(
      pendingView.find((node) => node.type === "button"),
      null,
    );
    assert.ok(
      pendingView
        .text()
        .includes(
          "Còn 2 lần xóa chưa xóa xong tệp CV; ứng dụng sẽ tự xóa tiếp.",
        ),
    );
  } finally {
    pendingView.unmount();
  }
});

test("ErasureDueView shows uncapped total in the fold label, notes earliest cap when truncated, and keeps files_pending outside the fold", async () => {
  const items = [
    {
      candidate_id: "11111111-1111-4111-8111-111111111111",
      revision: 1,
      consent_status: "expired",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 1,
      positions: ["Kỹ sư Backend"],
      erasure_allowed: true,
      openable: true,
    },
    {
      candidate_id: "22222222-2222-4222-8222-222222222222",
      revision: 2,
      consent_status: "expired",
      consent_ended_at: "2026-12-02T00:00:00+07:00",
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: false,
    },
  ];
  const view = mount(ErasureDueView, {
    state: { kind: "ready", due: { files_pending: 1, total: 250, items } },
    disabled: false,
    onRetry: () => {},
    onOpen: () => {},
    onDelete: () => {},
  });
  try {
    assert.ok(
      view
        .text()
        .includes(
          "Còn 1 lần xóa chưa xóa xong tệp CV; ứng dụng sẽ tự xóa tiếp.",
        ),
    );
    const foldButton = findButton(view, "Hồ sơ hết hạn đồng ý (250)");
    assert.ok(foldButton);
    assert.equal(findButton(view, "Hồ sơ hết hạn đồng ý (2)"), null);
    assert.equal(
      view.text().includes("Đang hiện 2 hồ sơ hết hạn sớm nhất."),
      false,
    );

    foldButton.props.onClick();
    await view.flush();
    assert.ok(view.text().includes(DUE_INTRO));
    assert.ok(view.text().includes("Đang hiện 2 hồ sơ hết hạn sớm nhất."));
  } finally {
    view.unmount();
  }
});

test("the warning says it cannot be undone and what stays outside the app", () => {
  assert.match(ERASE_WARNING, /Không thể hoàn tác/u);
  assert.match(ERASE_WARNING, /CSV đã xuất/u);
});

test("eraseCandidate sends expected_revision in the POST body and captures status on error", async () => {
  const calls = [];
  const fakeSession = {
    client: () => ({
      POST: async (apiPath, options) => {
        calls.push({ apiPath, options });
        return {
          response: { ok: true, status: 200 },
          data: {
            candidate_id: "cand-9",
            requests: [],
            complete: true,
          },
        };
      },
    }),
  };
  const receipt = await erasure.eraseCandidate(fakeSession, "cand-9", 4);
  assert.equal(receipt.complete, true);
  assert.deepEqual(calls, [
    {
      apiPath: "/staff/v1/candidates/{candidate_id}/erasure",
      options: {
        params: { path: { candidate_id: "cand-9" } },
        body: { expected_revision: 4 },
      },
    },
  ]);

  const errorSession = {
    client: () => ({
      POST: async () => ({
        response: { ok: false, status: 409 },
        error: {
          code: "ERASURE_POLICY_REQUIRED",
          message: "Chính sách không cho xóa.",
        },
      }),
    }),
  };
  await assert.rejects(
    erasure.eraseCandidate(errorSession, "cand-9", 4),
    (error) =>
      error instanceof erasure.ErasureRequestError &&
      error.status === 409 &&
      error.code === "ERASURE_POLICY_REQUIRED",
  );
});

test("DeleteCandidatesDialog unlocks on xóa, hides Đóng while running, reports kept 409 and pending files", async () => {
  const posts = [];
  let releaseFirst;
  let firstStarted;
  const firstArrived = new Promise((resolve) => {
    firstStarted = resolve;
  });
  const closedWith = [];

  const fakeSession = {
    client: () => ({
      POST: async (apiPath, options) => {
        const id = options.params.path.candidate_id;
        posts.push({ apiPath, id, body: options.body });
        if (id === "c1") {
          firstStarted();
          await new Promise((resolve) => {
            releaseFirst = resolve;
          });
          return {
            response: { ok: true, status: 200 },
            data: { candidate_id: "c1", requests: [], complete: false },
          };
        }
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "ERASURE_POLICY_REQUIRED",
            message: "Chính sách xóa không cho phép lúc này.",
          },
        };
      },
    }),
  };

  const view = mount(DeleteCandidatesDialog, {
    session: fakeSession,
    targets: [
      { id: "c1", label: "Nguyễn Văn A", revision: 1 },
      { id: "c2", label: "Trần Thị B", revision: 2 },
    ],
    onClose: (ids) => {
      closedWith.push(ids);
    },
  });
  try {
    assert.ok(view.text().includes("Xóa vĩnh viễn 2 ứng viên"));
    const submitBtn = () => findButton(view, "Xóa 2 ứng viên");
    assert.equal(submitBtn()?.props.disabled, true);

    view
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "xóa" },
      });
    await view.flush();
    assert.equal(submitBtn()?.props.disabled, false);

    view
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });
    await firstArrived;
    await view.flush();

    // While running, Đóng is absent and Dừng is shown.
    assert.equal(findButton(view, "Đóng"), null);
    assert.ok(findButton(view, "Dừng"));

    releaseFirst();
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 ứng viên."),
    );

    assert.deepEqual(posts, [
      {
        apiPath: "/staff/v1/candidates/{candidate_id}/erasure",
        id: "c1",
        body: { expected_revision: 1 },
      },
      {
        apiPath: "/staff/v1/candidates/{candidate_id}/erasure",
        id: "c2",
        body: { expected_revision: 2 },
      },
    ]);
    assert.ok(view.text().includes("1 ứng viên chưa xóa được:"));
    assert.ok(
      view
        .text()
        .includes("Trần Thị B: Chính sách xóa không cho phép lúc này."),
    );
    assert.ok(
      view
        .text()
        .includes(
          "Một số tệp CV trên máy chưa xóa xong. Mở mục Ứng viên để xóa tiếp.",
        ),
    );

    findButton(view, "Đóng").props.onClick();
    await view.flush();
    assert.deepEqual(closedWith, [["c1"]]);
  } finally {
    view.unmount();
  }
});

test("DeleteCandidatesDialog treats 404 CANDIDATE_NOT_FOUND as deleted and 409 CANDIDATE_REVISION_CONFLICT as kept", async () => {
  const closedNotFound = [];
  const notFoundView = mount(DeleteCandidatesDialog, {
    session: {
      client: () => ({
        POST: async () => ({
          response: { ok: false, status: 404 },
          error: {
            code: "CANDIDATE_NOT_FOUND",
            message: "Không tìm thấy ứng viên.",
          },
        }),
      }),
    },
    targets: [{ id: "c-gone", label: "Ứng viên đã xóa", revision: 1 }],
    onClose: (ids) => {
      closedNotFound.push(ids);
    },
  });
  try {
    notFoundView
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "XÓA" },
      });
    await notFoundView.flush();
    notFoundView
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });
    await notFoundView.waitFor(() =>
      notFoundView.text().includes("Đã xóa vĩnh viễn 1 ứng viên."),
    );
    findButton(notFoundView, "Đóng").props.onClick();
    await notFoundView.flush();
    assert.deepEqual(closedNotFound, [["c-gone"]]);
  } finally {
    notFoundView.unmount();
  }

  const closedConflict = [];
  const conflictMessage =
    "Hồ sơ này vừa được thay đổi. Tải lại rồi xem lại trước khi xóa.";
  const conflictView = mount(DeleteCandidatesDialog, {
    session: {
      client: () => ({
        POST: async (_apiPath, options) => {
          const id = options.params.path.candidate_id;
          if (id === "c1") {
            return {
              response: { ok: false, status: 409 },
              error: {
                code: "CANDIDATE_REVISION_CONFLICT",
                message: conflictMessage,
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { candidate_id: id, requests: [], complete: true },
          };
        },
      }),
    },
    targets: [
      { id: "c1", label: "Hồ sơ đổi phiên bản", revision: 5 },
      { id: "c2", label: "Hồ sơ bình thường", revision: 1 },
    ],
    onClose: (ids) => {
      closedConflict.push(ids);
    },
  });
  try {
    conflictView
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "XÓA" },
      });
    await conflictView.flush();
    conflictView
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });
    await conflictView.waitFor(() =>
      conflictView.text().includes("Đã xóa vĩnh viễn 1 ứng viên."),
    );
    assert.ok(conflictView.text().includes(conflictMessage));
    findButton(conflictView, "Đóng").props.onClick();
    await conflictView.flush();
    assert.deepEqual(closedConflict, [["c2"]]);
  } finally {
    conflictView.unmount();
  }
});

test("DeleteCandidatesDialog calls onReload after a 0-deleted interrupted run, reports keptIds, and focuses h1 when opener is gone", async () => {
  // 1. Closing before starting does NOT call onReload.
  {
    let reloads = 0;
    const closed = [];
    const view = mount(DeleteCandidatesDialog, {
      session: { client: () => ({ POST: async () => ({}) }) },
      targets: [{ id: "c1", label: "Nguyễn Văn A", revision: 1 }],
      onClose: (ids, kept) => {
        closed.push({ ids, kept });
      },
      onReload: () => {
        reloads += 1;
      },
    });
    try {
      findButton(view, "Đóng").props.onClick();
      await view.flush();
      assert.deepEqual(closed, [{ ids: [], kept: [] }]);
      assert.equal(reloads, 0);
    } finally {
      view.unmount();
    }
  }

  // 2. Closing after 503 interruption (0 deleted, 0 kept) calls onReload.
  {
    let reloads = 0;
    const closed = [];
    const view = mount(DeleteCandidatesDialog, {
      session: {
        client: () => ({
          POST: async () => ({
            response: { ok: false, status: 503 },
            error: { code: "DATABASE_UNAVAILABLE", message: "Mất phản hồi." },
          }),
        }),
      },
      targets: [{ id: "c1", label: "Nguyễn Văn A", revision: 1 }],
      onClose: (ids, kept) => {
        closed.push({ ids, kept });
      },
      onReload: () => {
        reloads += 1;
      },
    });
    try {
      view
        .find((n) => n.type === "input")
        .props.onChange({ target: { value: "XÓA" } });
      await view.flush();
      view
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view.waitFor(
        () =>
          view.text().includes("Mất phản hồi.") &&
          findButton(view, "Đóng") !== null,
      );
      findButton(view, "Đóng").props.onClick();
      await view.flush();
      assert.deepEqual(closed, [{ ids: [], kept: [] }]);
      assert.equal(reloads, 1);
    } finally {
      view.unmount();
    }
  }

  // 3. Conflict keeps c1 while deleting c2 -> onClose receives (["c2"], ["c1"]).
  {
    const closed = [];
    const view = mount(DeleteCandidatesDialog, {
      session: {
        client: () => ({
          POST: async (_apiPath, options) => {
            const id = options.params.path.candidate_id;
            if (id === "c1") {
              return {
                response: { ok: false, status: 409 },
                error: {
                  code: "CANDIDATE_REVISION_CONFLICT",
                  message: "Hồ sơ vừa đổi.",
                },
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: { candidate_id: id, requests: [], complete: true },
            };
          },
        }),
      },
      targets: [
        { id: "c1", label: "Ứng viên 1", revision: 1 },
        { id: "c2", label: "Ứng viên 2", revision: 1 },
      ],
      onClose: (ids, kept) => {
        closed.push({ ids, kept });
      },
    });
    try {
      view
        .find((n) => n.type === "input")
        .props.onChange({ target: { value: "XÓA" } });
      await view.flush();
      view
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view.waitFor(() =>
        view.text().includes("Đã xóa vĩnh viễn 1 ứng viên."),
      );
      findButton(view, "Đóng").props.onClick();
      await view.flush();
      assert.deepEqual(closed, [{ ids: ["c2"], kept: ["c1"] }]);
    } finally {
      view.unmount();
    }
  }

  // 4. Focus falls back to screen heading when opener is gone on close.
  {
    function Host({ open, showOpener }) {
      return h(
        "main",
        null,
        h("h1", { tabIndex: -1 }, "Ứng viên"),
        showOpener ? h("button", { type: "button" }, "Xóa dòng") : null,
        open
          ? h(DeleteCandidatesDialog, {
              session: { client: () => ({ POST: async () => ({}) }) },
              targets: [{ id: "c1", label: "Nguyễn Văn A", revision: 1 }],
              onClose: () => {},
            })
          : null,
      );
    }
    const view = mount(Host, { open: false, showOpener: true });
    const prevQuery = globalThis.document.querySelector;
    globalThis.document.querySelector = (selector) => {
      if (selector === "main h1" || selector === "h1") {
        return view.find((n) => n.type === "h1");
      }
      return null;
    };
    try {
      const opener = findButton(view, "Xóa dòng");
      assert.ok(opener);
      opener.focus();

      view.rerender({ open: true, showOpener: true });
      await view.flush();
      view.rerender({ open: true, showOpener: false });
      await view.flush();
      assert.equal(opener.isConnected, false);

      view.rerender({ open: false, showOpener: false });
      await view.flush();
      assert.equal(
        globalThis.document.activeElement,
        view.find((n) => n.type === "h1"),
      );
    } finally {
      globalThis.document.querySelector = prevQuery;
      view.unmount();
    }
  }
});

test("nguoi-8: DeleteCandidatesDialog reports pending CV files when resumed erasure gets 404", async () => {
  const filesWarning =
    "Một số tệp CV trên máy chưa xóa xong. Mở mục Ứng viên để xóa tiếp.";

  async function runResumed404(dueReply) {
    let postCalls = 0;
    let dueCalls = 0;
    const closed = [];
    const view = mount(DeleteCandidatesDialog, {
      session: {
        client: () => ({
          POST: async () => {
            postCalls += 1;
            if (postCalls === 1) {
              return {
                response: { ok: false, status: 503 },
                error: {
                  code: "DATABASE_UNAVAILABLE",
                  message: "Mất phản hồi.",
                },
              };
            }
            return {
              response: { ok: false, status: 404 },
              error: {
                code: "CANDIDATE_NOT_FOUND",
                message: "Không còn ứng viên.",
              },
            };
          },
          GET: async (apiPath) => {
            assert.equal(apiPath, "/staff/v1/erasure/due");
            dueCalls += 1;
            return dueReply;
          },
        }),
      },
      targets: [{ id: "u1", label: "Nguyễn Văn A", revision: 1 }],
      onClose: (ids) => {
        closed.push(ids);
      },
    });
    try {
      view
        .find((n) => n.type === "input")
        .props.onChange({ target: { value: "XÓA" } });
      await view.flush();
      view
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view.waitFor(
        () =>
          view.text().includes("Mất phản hồi.") &&
          findButton(view, "Tiếp tục xóa") !== null,
      );
      assert.equal(dueCalls, 0);

      findButton(view, "Tiếp tục xóa").props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Đã xóa vĩnh viễn 1 ứng viên."),
      );
      const reportText = view.text();
      findButton(view, "Đóng").props.onClick();
      await view.flush();
      return { reportText, dueCalls, postCalls, closed };
    } finally {
      view.unmount();
    }
  }

  // 1. Committed erasure left CV files pending -> warning is shown on resumed 404.
  {
    const result = await runResumed404({
      response: { ok: true, status: 200 },
      data: { items: [], total: 0, files_pending: 1 },
    });
    assert.equal(result.postCalls, 2);
    assert.equal(result.dueCalls, 1);
    assert.ok(result.reportText.includes(filesWarning));
    assert.deepEqual(result.closed, [["u1"]]);
  }

  // 2. Committed erasure finished deleting files -> no pending-files warning.
  {
    const result = await runResumed404({
      response: { ok: true, status: 200 },
      data: { items: [], total: 0, files_pending: 0 },
    });
    assert.equal(result.postCalls, 2);
    assert.equal(result.dueCalls, 1);
    assert.equal(result.reportText.includes(filesWarning), false);
    assert.deepEqual(result.closed, [["u1"]]);
  }

  // 3. Reading /staff/v1/erasure/due fails -> conservatively shows pending-files warning.
  {
    const result = await runResumed404({
      response: { ok: false, status: 503 },
      error: { code: "DATABASE_UNAVAILABLE", message: "Mất kết nối." },
    });
    assert.equal(result.postCalls, 2);
    assert.equal(result.dueCalls, 1);
    assert.ok(result.reportText.includes(filesWarning));
    assert.deepEqual(result.closed, [["u1"]]);
  }
});
