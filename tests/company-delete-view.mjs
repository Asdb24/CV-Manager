import assert from "node:assert/strict";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const h = HarnessReact.createElement;

const {
  CANDIDATE_JOINED_OTHER_COMPANY,
  INTAKE_RUNNING_NOTICE,
  companyTarget,
  keptPeopleLine,
  previewLines,
  samePreview,
} = loadTsxModule("apps/desktop/src/companies/delete-model.ts");
const { DeleteCompaniesDialog } = loadTsxModule(
  "apps/desktop/src/companies/delete-company.tsx",
);
const { shortCandidateId } = loadTsxModule(
  "apps/desktop/src/candidates/erasure-model.ts",
);
const { intakeRunning, startIntake } = loadTsxModule(
  "apps/desktop/src/screening/store.ts",
);
const { intakeRow } = loadTsxModule(
  "apps/desktop/src/screening/orchestrator.ts",
);

function makePreview(overrides = {}) {
  return {
    companies: [
      {
        id: "comp-1",
        name: "Công ty A",
        revision: 1,
        positions: 2,
        applications: 5,
      },
    ],
    totals: {
      positions: 2,
      applications: 5,
      screening_runs: 1,
      assessments: 0,
      ai_proposals: 0,
      messages: 0,
      people: 5,
    },
    leaving: [
      { id: "11111111-1111-4111-8111-111111111111", revision: 1 },
      { id: "22222222-2222-4222-8222-222222222222", revision: 2 },
    ],
    ...overrides,
  };
}

function makeFakeSession(handlers, identityOverrides = {}) {
  const identity = {
    instance_id: "inst-1",
    tenant_id: "tenant-1",
    user_id: "admin-1",
    session_id: "sess-1",
    login_name: "admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    ...identityOverrides,
  };
  let generation = 0;
  return {
    context: {
      instanceId: identity.instance_id,
      realmKey: "realm-1",
      mode: "standalone",
      origin: "http://127.0.0.1:8237",
      timeoutMs: 5000,
    },
    identity: () => identity,
    ticket: () => ({ generation, instanceId: identity.instance_id }),
    isCurrent: (t) =>
      t.generation === generation && t.instanceId === identity.instance_id,
    subscribe: () => () => {},
    client: () => ({
      GET: (apiPath, options) => handlers.GET(apiPath, options),
      POST: (apiPath, options) => handlers.POST(apiPath, options),
    }),
  };
}

function findButton(view, label) {
  return view.find((n) => n.type === "button" && n.text().trim() === label);
}

test("previewLines, keptPeopleLine and samePreview follow exact wording and field comparisons", () => {
  const base = makePreview();
  assert.deepEqual(previewLines(base), [
    "2 vị trí tuyển dụng, cùng mô tả công việc và bộ tiêu chí",
    "5 hồ sơ ứng tuyển vào các vị trí đó",
    "1 lượt sàng lọc",
  ]);
  const withScored = makePreview({
    totals: {
      positions: 1,
      applications: 1,
      screening_runs: 0,
      assessments: 1,
      ai_proposals: 2,
      messages: 3,
      people: 1,
    },
  });
  assert.deepEqual(previewLines(withScored), [
    "1 vị trí tuyển dụng, cùng mô tả công việc và bộ tiêu chí",
    "1 hồ sơ ứng tuyển vào các vị trí đó",
    "1 hồ sơ đã được chấm điểm",
    "2 đề xuất của AI",
    "3 tin nhắn có gắn các hồ sơ này",
  ]);

  assert.equal(
    keptPeopleLine(base, false),
    "5 ứng viên, tệp CV và hồ sơ của họ ở công ty khác vẫn được giữ.",
  );
  assert.equal(
    keptPeopleLine(base, true),
    "3 ứng viên, tệp CV và hồ sơ của họ ở công ty khác vẫn được giữ.",
  );
  assert.equal(
    keptPeopleLine(
      makePreview({ totals: { ...base.totals, people: 2 } }),
      true,
    ),
    null,
  );

  assert.equal(samePreview(base, structuredClone(base)), true);
  assert.equal(
    samePreview(base, {
      ...base,
      totals: { ...base.totals, applications: 6 },
    }),
    false,
  );
  assert.equal(
    samePreview(base, {
      ...base,
      totals: { ...base.totals, ai_proposals: 1 },
    }),
    false,
  );
  assert.equal(
    samePreview(base, {
      ...base,
      leaving: [
        ...base.leaving,
        { id: "33333333-3333-4333-8333-333333333333", revision: 1 },
      ],
    }),
    false,
  );
  assert.equal(
    samePreview(base, {
      ...base,
      leaving: [
        { id: "11111111-1111-4111-8111-111111111111", revision: 9 },
        base.leaving[1],
      ],
    }),
    false,
  );
});

test("leaving checkbox starts unchecked, updates kept-people line, and unchecked delete skips erasures", async () => {
  const preview = makePreview();
  const calls = [];
  const closedWith = [];
  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath, options) => {
      calls.push({ apiPath, options });
      if (apiPath === "/staff/v1/companies/delete-preview") {
        return { response: { ok: true, status: 200 }, data: preview };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/delete") {
        return {
          response: { ok: true, status: 200 },
          data: { id: options.params.path.company_id, replayed: false },
        };
      }
      throw new Error(`Unexpected POST ${apiPath}`);
    },
  });

  const view = mount(DeleteCompaniesDialog, {
    session,
    targets: [{ id: "comp-1", label: "Công ty A" }],
    onClose: (ids) => {
      closedWith.push(ids);
    },
  });
  try {
    await view.waitFor(() => view.text().includes("Sẽ bị xóa:"));
    const checkbox = view.find((n) => n.props.role === "checkbox");
    assert.ok(checkbox);
    assert.equal(checkbox.props["aria-checked"], false);
    assert.ok(
      view
        .text()
        .includes(
          "5 ứng viên, tệp CV và hồ sơ của họ ở công ty khác vẫn được giữ.",
        ),
    );

    // Toggling the checkbox updates the kept-people line to totals.people - leaving.length.
    checkbox.props.onClick();
    await view.flush();
    assert.ok(
      view
        .text()
        .includes(
          "3 ứng viên, tệp CV và hồ sơ của họ ở công ty khác vẫn được giữ.",
        ),
    );
    checkbox.props.onClick();
    await view.flush();
    assert.ok(
      view
        .text()
        .includes(
          "5 ứng viên, tệp CV và hồ sơ của họ ở công ty khác vẫn được giữ.",
        ),
    );

    view
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "XÓA" },
      });
    await view.flush();
    view
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });

    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );
    assert.equal(calls.filter((c) => c.apiPath.includes("/erasure")).length, 0);
    const deleteCalls = calls.filter((c) => c.apiPath.endsWith("/delete"));
    assert.equal(deleteCalls.length, 1);
    assert.deepEqual(deleteCalls[0].options.body, {
      expected_revision: 1,
      positions: 2,
      applications: 5,
    });

    findButton(view, "Đóng").props.onClick();
    await view.flush();
    assert.deepEqual(closedWith, [["comp-1"]]);
  } finally {
    view.unmount();
  }
});

test("checked leaving deletes people first in order and still deletes company when one person is kept by policy", async () => {
  const c1 = "11111111-1111-4111-8111-111111111111";
  const c2 = "22222222-2222-4222-8222-222222222222";
  const preview = makePreview();
  const order = [];
  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        order.push("delete-preview");
        return { response: { ok: true, status: 200 }, data: preview };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
        const id = options.params.path.candidate_id;
        order.push(`erasure:${id}:${String(options.body.expected_revision)}`);
        if (id === c1) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "ERASURE_POLICY_REQUIRED",
              message: "Chính sách xóa không cho phép.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { candidate_id: id, requests: [], complete: true },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/delete") {
        order.push(`delete:${options.params.path.company_id}`);
        return {
          response: { ok: true, status: 200 },
          data: { id: "comp-1", replayed: false },
        };
      }
      throw new Error(`Unexpected POST ${apiPath}`);
    },
  });

  const view = mount(DeleteCompaniesDialog, {
    session,
    targets: [{ id: "comp-1", label: "Công ty A" }],
    onClose: () => {},
  });
  try {
    await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
    view.find((n) => n.props.role === "checkbox").props.onClick();
    view
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "XÓA" },
      });
    await view.flush();
    view
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });

    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );
    assert.deepEqual(order, [
      "delete-preview",
      "delete-preview",
      `erasure:${c1}:1`,
      `erasure:${c2}:2`,
      "delete:comp-1",
    ]);
    assert.ok(view.text().includes(shortCandidateId(c1)));
    assert.ok(view.text().includes("Chính sách xóa không cho phép."));
  } finally {
    view.unmount();
  }
});

test("503 on second leaving person blocks company delete; resume retries c2 only and then deletes company", async () => {
  const c1 = "11111111-1111-4111-8111-111111111111";
  const c2 = "22222222-2222-4222-8222-222222222222";
  const preview = makePreview();
  const erasures = [];
  const companyDeletes = [];
  let failC2 = true;
  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        return {
          response: { ok: true, status: 200 },
          data: failC2
            ? preview
            : makePreview({
                leaving: [{ id: c2, revision: 2 }],
              }),
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
        const id = options.params.path.candidate_id;
        erasures.push(id);
        if (id === c2 && failC2) {
          failC2 = false;
          return {
            response: { ok: false, status: 503 },
            error: { code: "DATABASE_UNAVAILABLE", message: "Mất kết nối." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { candidate_id: id, requests: [], complete: true },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/delete") {
        companyDeletes.push(options.body);
        return {
          response: { ok: true, status: 200 },
          data: { id: "comp-1", replayed: false },
        };
      }
      throw new Error(`Unexpected POST ${apiPath}`);
    },
  });

  const view = mount(DeleteCompaniesDialog, {
    session,
    targets: [{ id: "comp-1", label: "Công ty A" }],
    onClose: () => {},
  });
  try {
    await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
    view.find((n) => n.props.role === "checkbox").props.onClick();
    view
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "XÓA" },
      });
    await view.flush();
    view
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });

    await view.waitFor(() =>
      view.text().includes("Chưa xóa công ty nào vì chưa xóa hết ứng viên."),
    );
    assert.deepEqual(companyDeletes, []);
    assert.deepEqual(erasures, [c1, c2]);

    findButton(view, "Tiếp tục xóa").props.onClick();
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );
    assert.deepEqual(erasures, [c1, c2, c2]);
    assert.deepEqual(companyDeletes, [
      { expected_revision: 1, positions: 2, applications: 5 },
    ]);
  } finally {
    view.unmount();
  }
});

test("stopping during the last leaving person halts before company delete until Tiếp tục xóa is pressed", async () => {
  const c1 = "11111111-1111-4111-8111-111111111111";
  const c2 = "22222222-2222-4222-8222-222222222222";
  const preview = makePreview();
  let releaseC2;
  let c2Started;
  const c2Arrived = new Promise((resolve) => {
    c2Started = resolve;
  });
  const companyDeletes = [];

  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        return { response: { ok: true, status: 200 }, data: preview };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
        const id = options.params.path.candidate_id;
        if (id === c2) {
          c2Started();
          await new Promise((resolve) => {
            releaseC2 = resolve;
          });
        }
        return {
          response: { ok: true, status: 200 },
          data: { candidate_id: id, requests: [], complete: true },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/delete") {
        companyDeletes.push(options.params.path.company_id);
        return {
          response: { ok: true, status: 200 },
          data: { id: "comp-1", replayed: false },
        };
      }
      throw new Error(`Unexpected POST ${apiPath}`);
    },
  });

  const view = mount(DeleteCompaniesDialog, {
    session,
    targets: [{ id: "comp-1", label: "Công ty A" }],
    onClose: () => {},
  });
  try {
    await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
    view.find((n) => n.props.role === "checkbox").props.onClick();
    view
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "XÓA" },
      });
    await view.flush();
    view
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });

    await c2Arrived;
    await view.flush();
    findButton(view, "Dừng").props.onClick();
    await view.flush();
    releaseC2();

    await view.waitFor(
      () =>
        view.text().includes("Đã xóa vĩnh viễn 2 ứng viên.") &&
        view
          .text()
          .includes(
            "Đã xử lý hết ứng viên, chưa xóa công ty nào. Bấm Tiếp tục xóa để xóa công ty.",
          ) &&
        findButton(view, "Tiếp tục xóa") !== null,
    );
    assert.equal(view.text().includes("còn 0 chưa xóa"), false);
    assert.equal(view.text().includes("vì chưa xóa hết ứng viên"), false);
    assert.deepEqual(companyDeletes, []);

    findButton(view, "Tiếp tục xóa").props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );
    assert.deepEqual(companyDeletes, ["comp-1"]);
  } finally {
    view.unmount();
  }
});

test("on resume, a person absent from fresh preview is never erased: GET 200 marks kept, GET 404 marks deleted, new leaving ids are not added", async () => {
  const c1 = "11111111-1111-4111-8111-111111111111";
  const c2 = "22222222-2222-4222-8222-222222222222";
  const c3 = "33333333-3333-4333-8333-333333333333";

  for (const getStatus of [200, 404]) {
    let previewCalls = 0;
    let failC2 = true;
    const erasures = [];
    const gets = [];
    const companyDeletes = [];
    const session = makeFakeSession({
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          gets.push(options.params.path.candidate_id);
          return getStatus === 200
            ? {
                response: { ok: true, status: 200 },
                data: { id: options.params.path.candidate_id },
              }
            : {
                response: { ok: false, status: 404 },
                error: { code: "CANDIDATE_NOT_FOUND", message: "Không thấy" },
              };
        }
        throw new Error(`Unexpected GET ${apiPath}`);
      },
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/companies/delete-preview") {
          previewCalls += 1;
          // 1st (open) and 2nd (confirm) have c1, c2; 3rd (resume) drops c2 and adds unconfirmed c3.
          return {
            response: { ok: true, status: 200 },
            data:
              previewCalls < 3
                ? makePreview()
                : makePreview({
                    totals: { ...makePreview().totals, applications: 4 },
                    leaving: [{ id: c3, revision: 1 }],
                  }),
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
          const id = options.params.path.candidate_id;
          erasures.push(id);
          if (id === c2 && failC2) {
            failC2 = false;
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "DATABASE_UNAVAILABLE",
                message: "Tạm gián đoạn.",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { candidate_id: id, requests: [], complete: true },
          };
        }
        if (apiPath === "/staff/v1/companies/{company_id}/delete") {
          companyDeletes.push(options.body);
          return {
            response: { ok: true, status: 200 },
            data: { id: "comp-1", replayed: false },
          };
        }
        throw new Error(`Unexpected POST ${apiPath}`);
      },
    });

    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [{ id: "comp-1", label: "Công ty A" }],
      onClose: () => {},
    });
    try {
      await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
      view.find((n) => n.props.role === "checkbox").props.onClick();
      view
        .find((n) => n.type === "input")
        .props.onChange({
          target: { value: "XÓA" },
        });
      await view.flush();
      view
        .find((n) => n.type === "form")
        .props.onSubmit({
          preventDefault() {},
        });

      await view.waitFor(() => findButton(view, "Tiếp tục xóa") !== null);
      assert.deepEqual(erasures, [c1, c2]);

      findButton(view, "Tiếp tục xóa").props.onClick();
      await view.waitFor(() =>
        view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
      );

      // c2 was not posted again and unconfirmed c3 was never erased.
      assert.deepEqual(erasures, [c1, c2]);
      assert.deepEqual(gets, [c2]);
      assert.deepEqual(companyDeletes, [
        { expected_revision: 1, positions: 2, applications: 5 },
      ]);
      if (getStatus === 200) {
        assert.ok(view.text().includes(CANDIDATE_JOINED_OTHER_COMPANY));
        assert.ok(view.text().includes("Đã xóa vĩnh viễn 1 ứng viên."));
      } else {
        assert.equal(
          view.text().includes(CANDIDATE_JOINED_OTHER_COMPANY),
          false,
        );
        assert.ok(view.text().includes("Đã xóa vĩnh viễn 2 ứng viên."));
      }
    } finally {
      view.unmount();
    }
  }
});

test("changed preview on confirm refreshes numbers, clears XÓA, and sends no delete POST", async () => {
  let previewCalls = 0;
  const deletes = [];
  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        previewCalls += 1;
        return {
          response: { ok: true, status: 200 },
          data:
            previewCalls === 1
              ? makePreview()
              : makePreview({
                  totals: { ...makePreview().totals, applications: 6 },
                }),
        };
      }
      deletes.push(apiPath);
      return { response: { ok: true, status: 200 }, data: {} };
    },
  });

  const view = mount(DeleteCompaniesDialog, {
    session,
    targets: [{ id: "comp-1", label: "Công ty A" }],
    onClose: () => {},
  });
  try {
    await view.waitFor(() => view.text().includes("5 hồ sơ ứng tuyển"));
    view
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "XÓA" },
      });
    await view.flush();
    view
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });

    await view.waitFor(() =>
      view
        .text()
        .includes(
          "Dữ liệu vừa thay đổi. Xem lại số liệu bên trên rồi xác nhận lại.",
        ),
    );
    assert.ok(view.text().includes("6 hồ sơ ứng tuyển"));
    assert.equal(view.find((n) => n.type === "input")?.props.value, "");
    assert.deepEqual(deletes, []);
  } finally {
    view.unmount();
  }
});

test("multi-company delete continues past 409 COMPANY_CONTENTS_CHANGED and sends all selected ids without batching", async () => {
  const targets = [
    { id: "comp-1", label: "Công ty 1" },
    { id: "comp-2", label: "Công ty 2" },
    { id: "comp-3", label: "Công ty 3" },
  ];
  const previewBodies = [];
  const closedWith = [];
  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        previewBodies.push(options.body.company_ids);
        return {
          response: { ok: true, status: 200 },
          data: {
            companies: targets.map((t) => ({
              id: t.id,
              name: t.label,
              revision: 1,
              positions: 0,
              applications: 0,
            })),
            totals: {
              positions: 0,
              applications: 0,
              screening_runs: 0,
              assessments: 0,
              ai_proposals: 0,
              messages: 0,
              people: 0,
            },
            leaving: [],
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/delete") {
        const id = options.params.path.company_id;
        if (id === "comp-1") {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "COMPANY_CONTENTS_CHANGED",
              message: "Công ty vừa có thêm vị trí.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { id, replayed: false },
        };
      }
      throw new Error(`Unexpected POST ${apiPath}`);
    },
  });

  const view = mount(DeleteCompaniesDialog, {
    session,
    targets,
    onClose: (ids) => {
      closedWith.push(ids);
    },
  });
  try {
    await view.waitFor(() => findButton(view, "Xóa 3 công ty") !== null);
    assert.deepEqual(previewBodies, [["comp-1", "comp-2", "comp-3"]]);
    view
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "XÓA" },
      });
    await view.flush();
    view
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });

    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 2 công ty."),
    );
    assert.ok(view.text().includes("Công ty 1"));
    assert.ok(view.text().includes("Công ty vừa có thêm vị trí."));

    findButton(view, "Đóng").props.onClick();
    await view.flush();
    assert.deepEqual(closedWith, [["comp-2", "comp-3"]]);
  } finally {
    view.unmount();
  }
});

test("running CV intake disables company delete until the queue finishes", async () => {
  let releaseCandidate;
  const deleteCalls = [];
  const session = makeFakeSession(
    {
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/candidates") {
          return new Promise((resolve) => {
            releaseCandidate = resolve;
          });
        }
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return { response: { ok: true, status: 200 }, data: makePreview() };
        }
        deleteCalls.push(apiPath);
        return {
          response: { ok: true, status: 200 },
          data: { id: "comp-1", replayed: false },
        };
      },
    },
    { user_id: "admin-intake-guard" },
  );

  const queue = startIntake(
    session,
    {
      runId: "run-guard",
      positionId: "pos-1",
      candidate: {},
      progressIntervalMs: 1000,
    },
    [
      intakeRow(
        "row-1",
        new File(["%PDF"], "cv.pdf"),
        { display_name: "Ứng viên", email: "uv@example.com", phone: "" },
        null,
        () => "key-1",
      ),
    ],
  );
  assert.equal(intakeRunning(session), true);

  const view = mount(DeleteCompaniesDialog, {
    session,
    targets: [{ id: "comp-1", label: "Công ty A" }],
    onClose: () => {},
  });
  try {
    await view.waitFor(() => view.text().includes(INTAKE_RUNNING_NOTICE));
    view
      .find((n) => n.type === "input")
      .props.onChange({
        target: { value: "XÓA" },
      });
    await view.flush();

    const submitBtn = findButton(view, "Xóa công ty");
    assert.ok(submitBtn);
    assert.equal(submitBtn.props.disabled, true);
    view
      .find((n) => n.type === "form")
      .props.onSubmit({
        preventDefault() {},
      });
    await view.flush();
    assert.deepEqual(deleteCalls, []);

    queue.stop();
    releaseCandidate({
      response: { ok: false, status: 422 },
      error: { code: "CANDIDATE_INPUT_INVALID", message: "Dừng thử" },
    });
    await view.waitFor(
      () =>
        !intakeRunning(session) &&
        findButton(view, "Xóa công ty")?.props.disabled === false,
    );
    assert.equal(view.text().includes(INTAKE_RUNNING_NOTICE), false);
  } finally {
    queue.stop();
    releaseCandidate?.({
      response: { ok: false, status: 422 },
      error: { code: "CANDIDATE_INPUT_INVALID", message: "Dừng thử" },
    });
    view.unmount();
  }
});

test("multi-company confirmation lists every company name from preview with counts before XÓA; single omits the list", async () => {
  assert.deepEqual(companyTarget({ id: "c1", name: "Công ty A" }), {
    id: "c1",
    label: "Công ty A",
  });

  const multiPreview = {
    companies: [
      {
        id: "comp-1",
        name: "Công ty An Phát",
        revision: 2,
        positions: 3,
        applications: 7,
      },
      {
        id: "comp-2",
        name: "Công ty Bình Minh",
        revision: 1,
        positions: 0,
        applications: 0,
      },
    ],
    totals: {
      positions: 3,
      applications: 7,
      screening_runs: 0,
      assessments: 0,
      ai_proposals: 0,
      messages: 0,
      people: 4,
    },
    leaving: [],
  };

  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        return { response: { ok: true, status: 200 }, data: multiPreview };
      }
      throw new Error(`Unexpected POST ${apiPath}`);
    },
  });

  // Pass stale target.label values to prove names come from preview.companies, not target.label.
  const multiView = mount(DeleteCompaniesDialog, {
    session,
    targets: [
      { id: "comp-1", label: "Tên cũ 1" },
      { id: "comp-2", label: "Tên cũ 2" },
    ],
    onClose: () => {},
  });
  try {
    await multiView.waitFor(
      () =>
        multiView.find(
          (n) =>
            n.props.role === "region" &&
            n.props["aria-label"] === "Danh sách công ty sẽ bị xóa",
        ) !== null,
    );
    const listRegion = multiView.find(
      (n) =>
        n.props.role === "region" &&
        n.props["aria-label"] === "Danh sách công ty sẽ bị xóa",
    );
    assert.ok(listRegion);
    assert.equal(listRegion.props.tabIndex, 0);
    assert.ok(
      listRegion.text().includes("Công ty An Phát — 3 vị trí, 7 hồ sơ"),
    );
    assert.ok(
      listRegion.text().includes("Công ty Bình Minh — 0 vị trí, 0 hồ sơ"),
    );
    assert.equal(listRegion.text().includes("Tên cũ 1"), false);
    assert.equal(listRegion.text().includes("Tên cũ 2"), false);
    assert.ok(multiView.find((n) => n.type === "input"));
  } finally {
    multiView.unmount();
  }

  // Single-company dialog does not show the multi-company list region.
  const singleSession = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async () => ({
      response: { ok: true, status: 200 },
      data: makePreview(),
    }),
  });
  const singleView = mount(DeleteCompaniesDialog, {
    session: singleSession,
    targets: [{ id: "comp-1", label: "Công ty A" }],
    onClose: () => {},
  });
  try {
    await singleView.waitFor(() => singleView.find((n) => n.type === "input"));
    assert.equal(
      singleView.find(
        (n) =>
          n.props.role === "region" &&
          n.props["aria-label"] === "Danh sách công ty sẽ bị xóa",
      ),
      null,
    );
  } finally {
    singleView.unmount();
  }
});

test("DeleteCompaniesDialog calls onReload when closing with 0 companies deleted after an interrupted or step-1 run, and reports keptIds", async () => {
  // 1. Closing before starting does NOT call onReload.
  {
    let reloaded = 0;
    const closed = [];
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async () => ({
        response: { ok: true, status: 200 },
        data: makePreview(),
      }),
    });
    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [{ id: "comp-1", label: "Công ty A" }],
      onClose: (ids, kept) => {
        closed.push({ ids, kept });
      },
      onReload: () => {
        reloaded += 1;
      },
    });
    try {
      await view.waitFor(() => findButton(view, "Đóng") !== null);
      findButton(view, "Đóng").props.onClick();
      await view.flush();
      assert.deepEqual(closed, [{ ids: [], kept: [] }]);
      assert.equal(reloaded, 0);
    } finally {
      view.unmount();
    }
  }

  // 2. Company delete interrupted (503) -> closing calls onReload.
  {
    let reloaded = 0;
    const closed = [];
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return { response: { ok: true, status: 200 }, data: makePreview() };
        }
        return {
          response: { ok: false, status: 503 },
          error: { code: "DATABASE_UNAVAILABLE", message: "Mất phản hồi." },
        };
      },
    });
    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [{ id: "comp-1", label: "Công ty A" }],
      onClose: (ids, kept) => {
        closed.push({ ids, kept });
      },
      onReload: () => {
        reloaded += 1;
      },
    });
    try {
      await view.waitFor(() => view.find((n) => n.type === "input") !== null);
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
      assert.equal(reloaded, 1);
    } finally {
      view.unmount();
    }
  }

  // 3. Step 1 deletes people then stops before companies -> closing calls onReload.
  {
    let reloaded = 0;
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return { response: { ok: true, status: 200 }, data: makePreview() };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
          const id = options.params.path.candidate_id;
          if (id === "22222222-2222-4222-8222-222222222222") {
            return {
              response: { ok: false, status: 503 },
              error: { code: "DATABASE_UNAVAILABLE", message: "Mất kết nối." },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { candidate_id: id, requests: [], complete: true },
          };
        }
        throw new Error(`Unexpected POST ${apiPath}`);
      },
    });
    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [{ id: "comp-1", label: "Công ty A" }],
      onClose: () => {},
      onReload: () => {
        reloaded += 1;
      },
    });
    try {
      await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
      view.find((n) => n.props.role === "checkbox").props.onClick();
      view
        .find((n) => n.type === "input")
        .props.onChange({ target: { value: "XÓA" } });
      await view.flush();
      view
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view.waitFor(
        () =>
          view
            .text()
            .includes("Chưa xóa công ty nào vì chưa xóa hết ứng viên.") &&
          findButton(view, "Đóng") !== null,
      );
      findButton(view, "Đóng").props.onClick();
      await view.flush();
      assert.equal(reloaded, 1);
    } finally {
      view.unmount();
    }
  }

  // 4. Multi-company delete passes keptIds alongside deletedIds to onClose.
  {
    const closed = [];
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return {
            response: { ok: true, status: 200 },
            data: {
              companies: [
                {
                  id: "c1",
                  name: "C1",
                  revision: 1,
                  positions: 0,
                  applications: 0,
                },
                {
                  id: "c2",
                  name: "C2",
                  revision: 1,
                  positions: 0,
                  applications: 0,
                },
              ],
              totals: {
                positions: 0,
                applications: 0,
                screening_runs: 0,
                assessments: 0,
                ai_proposals: 0,
                messages: 0,
                people: 0,
              },
              leaving: [],
            },
          };
        }
        const id = options.params.path.company_id;
        if (id === "c1") {
          return {
            response: { ok: false, status: 409 },
            error: { code: "COMPANY_CONTENTS_CHANGED", message: "Vừa đổi." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { id, replayed: false },
        };
      },
    });
    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [
        { id: "c1", label: "C1" },
        { id: "c2", label: "C2" },
      ],
      onClose: (ids, kept) => {
        closed.push({ ids, kept });
      },
    });
    try {
      await view.waitFor(() => view.find((n) => n.type === "input") !== null);
      view
        .find((n) => n.type === "input")
        .props.onChange({ target: { value: "XÓA" } });
      await view.flush();
      view
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view.waitFor(() =>
        view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
      );
      findButton(view, "Đóng").props.onClick();
      await view.flush();
      assert.deepEqual(closed, [{ ids: ["c2"], kept: ["c1"] }]);
    } finally {
      view.unmount();
    }
  }
});

test("re-checking preview on submit and step-1 resume shows status text and keeps XÓA input readOnly", async () => {
  const c1 = "11111111-1111-4111-8111-111111111111";
  const c2 = "22222222-2222-4222-8222-222222222222";
  let previewCalls = 0;
  let releaseSecondPreview;
  let secondPreviewArrived;
  const waitSecondPreview = new Promise((resolve) => {
    secondPreviewArrived = resolve;
  });
  let releaseThirdPreview;
  let thirdPreviewArrived;
  const waitThirdPreview = new Promise((resolve) => {
    thirdPreviewArrived = resolve;
  });
  let failC2 = true;

  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        previewCalls += 1;
        if (previewCalls === 1) {
          return { response: { ok: true, status: 200 }, data: makePreview() };
        }
        if (previewCalls === 2) {
          secondPreviewArrived();
          await new Promise((resolve) => {
            releaseSecondPreview = resolve;
          });
          return { response: { ok: true, status: 200 }, data: makePreview() };
        }
        thirdPreviewArrived();
        await new Promise((resolve) => {
          releaseThirdPreview = resolve;
        });
        return {
          response: { ok: true, status: 200 },
          data: makePreview({ leaving: [{ id: c2, revision: 2 }] }),
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
        const id = options.params.path.candidate_id;
        if (id === c2 && failC2) {
          failC2 = false;
          return {
            response: { ok: false, status: 503 },
            error: { code: "DATABASE_UNAVAILABLE", message: "Mất kết nối." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { candidate_id: id, requests: [], complete: true },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: { id: "comp-1", replayed: false },
      };
    },
  });

  const view = mount(DeleteCompaniesDialog, {
    session,
    targets: [{ id: "comp-1", label: "Công ty A" }],
    onClose: () => {},
  });
  try {
    await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
    view.find((n) => n.props.role === "checkbox").props.onClick();
    const input = view.find((n) => n.type === "input");
    input.focus();
    input.props.onChange({ target: { value: "XÓA" } });
    await view.flush();

    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await waitSecondPreview;
    await view.flush();

    // During 2nd preview: status text is shown and input is readOnly (not disabled).
    const statusWhileSubmit = view.find(
      (n) =>
        n.props.role === "status" &&
        n.text().includes("Đang đếm dữ liệu sẽ bị xóa…"),
    );
    assert.ok(statusWhileSubmit);
    const inputWhileChecking = view.find((n) => n.type === "input");
    assert.equal(inputWhileChecking?.props.readOnly, true);
    assert.equal(Boolean(inputWhileChecking?.props.disabled), false);

    releaseSecondPreview();
    await view.waitFor(
      () =>
        view.text().includes("Mất kết nối.") &&
        findButton(view, "Tiếp tục xóa") !== null,
    );

    findButton(view, "Tiếp tục xóa").props.onClick();
    await waitThirdPreview;
    await view.flush();

    // During resume preview: status text replaces the step-1 DeleteRunView and its red alert.
    assert.ok(
      view.find(
        (n) =>
          n.props.role === "status" &&
          n.text().includes("Đang đếm dữ liệu sẽ bị xóa…"),
      ),
    );
    assert.equal(
      view.text().includes("Bấm Tiếp tục xóa để làm tiếp phần còn lại."),
      false,
    );

    releaseThirdPreview();
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );
  } finally {
    releaseSecondPreview?.();
    releaseThirdPreview?.();
    view.unmount();
  }
});

test("intake starting during people step holds company step with finished-people text and one Tiếp tục xóa button", async () => {
  const c2 = "22222222-2222-4222-8222-222222222222";
  let releaseC2;
  let c2Started;
  const waitC2 = new Promise((resolve) => {
    c2Started = resolve;
  });
  let releaseIntake;
  const companyDeletes = [];
  const session = makeFakeSession(
    {
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/candidates") {
          return new Promise((resolve) => {
            releaseIntake = resolve;
          });
        }
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return { response: { ok: true, status: 200 }, data: makePreview() };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
          const id = options.params.path.candidate_id;
          if (id === c2) {
            c2Started();
            await new Promise((resolve) => {
              releaseC2 = resolve;
            });
          }
          return {
            response: { ok: true, status: 200 },
            data: { candidate_id: id, requests: [], complete: true },
          };
        }
        if (apiPath === "/staff/v1/companies/{company_id}/delete") {
          companyDeletes.push(options.params.path.company_id);
          return {
            response: { ok: true, status: 200 },
            data: { id: "comp-1", replayed: false },
          };
        }
        throw new Error(`Unexpected POST ${apiPath}`);
      },
    },
    { user_id: "admin-intake-mid-step" },
  );

  let queue = null;
  const view = mount(DeleteCompaniesDialog, {
    session,
    targets: [{ id: "comp-1", label: "Công ty A" }],
    onClose: () => {},
  });
  try {
    await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
    view.find((n) => n.props.role === "checkbox").props.onClick();
    view
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "XÓA" } });
    await view.flush();
    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });

    await waitC2;
    queue = startIntake(
      session,
      {
        runId: "run-mid",
        positionId: "pos-1",
        candidate: {},
        progressIntervalMs: 1000,
      },
      [
        intakeRow(
          "row-1",
          new File(["%PDF"], "cv.pdf"),
          { display_name: "Ứng viên", email: "uv@example.com", phone: "" },
          null,
          () => "key-mid-1",
        ),
      ],
    );
    releaseC2();

    await view.waitFor(
      () =>
        view
          .text()
          .includes(
            "Đã xử lý hết ứng viên, chưa xóa công ty nào. Bấm Tiếp tục xóa để xóa công ty.",
          ) && view.text().includes(INTAKE_RUNNING_NOTICE),
    );
    const resumeButtons = view.findAll(
      (n) => n.type === "button" && n.text().trim() === "Tiếp tục xóa",
    );
    assert.equal(resumeButtons.length, 1);
    assert.equal(resumeButtons[0].props.disabled, true);
    assert.deepEqual(companyDeletes, []);

    queue.stop();
    releaseIntake({
      response: { ok: false, status: 422 },
      error: { code: "CANDIDATE_INPUT_INVALID", message: "Dừng thử" },
    });
    await view.waitFor(
      () => findButton(view, "Tiếp tục xóa")?.props.disabled === false,
    );
    findButton(view, "Tiếp tục xóa").props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );
    assert.deepEqual(companyDeletes, ["comp-1"]);
  } finally {
    queue?.stop();
    releaseC2?.();
    releaseIntake?.({
      response: { ok: false, status: 422 },
      error: { code: "CANDIDATE_INPUT_INVALID", message: "Dừng thử" },
    });
    view.unmount();
  }
});

test("DeleteCompaniesDialog focuses screen heading when opener is gone on close", async () => {
  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async () => ({
      response: { ok: true, status: 200 },
      data: makePreview(),
    }),
  });

  function Host({ open, showOpener }) {
    return h(
      "main",
      null,
      h("h1", { tabIndex: -1 }, "Công ty"),
      showOpener ? h("button", { type: "button" }, "Mở xóa") : null,
      open
        ? h(DeleteCompaniesDialog, {
            session,
            targets: [{ id: "comp-1", label: "Công ty A" }],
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
    const opener = findButton(view, "Mở xóa");
    assert.ok(opener);
    opener.focus();

    view.rerender({ open: true, showOpener: true });
    await view.waitFor(() => view.find((n) => n.props.role === "dialog"));

    // When opener stays connected, closing returns focus to opener.
    view.rerender({ open: false, showOpener: true });
    await view.flush();
    assert.equal(globalThis.document.activeElement, opener);

    // When opener leaves DOM before dialog closes, focus falls back to screen h1.
    view.rerender({ open: true, showOpener: true });
    await view.waitFor(() => view.find((n) => n.props.role === "dialog"));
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
});
