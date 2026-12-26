import assert from "node:assert/strict";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const h = HarnessReact.createElement;

const {
  INTAKE_RUNNING_NOTICE,
  UNSUPPORTED_COMPANY_REASON,
  companyTarget,
  keptPeopleLine,
  previewLines,
  samePreview,
} = loadTsxModule("apps/desktop/src/companies/delete-model.ts");
const { DeleteCompaniesDialog } = loadTsxModule(
  "apps/desktop/src/companies/delete-company.tsx",
);
const { CompanyRepository, LARGE_OPERATION_TIMEOUT_MS } = loadTsxModule(
  "packages/api-client/src/company.ts",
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
        unsupported: false,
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
      companies: [{ ...base.companies[0], unsupported: true }],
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

test("checked leaving deletes companies first, sends deleted company ids in only_in_companies, and finishes when server keeps one person", async () => {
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
      if (apiPath === "/staff/v1/companies/{company_id}/delete") {
        order.push(`delete:${options.params.path.company_id}`);
        return {
          response: { ok: true, status: 200 },
          data: { id: "comp-1", replayed: false },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
        const id = options.params.path.candidate_id;
        order.push(`erasure:${id}:${String(options.body.expected_revision)}`);
        assert.deepEqual(options.body.only_in_companies, ["comp-1"]);
        if (id === c1) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "CANDIDATE_APPLIED_ELSEWHERE",
              message: "Vừa có hồ sơ ở công ty khác.",
            },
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
      view.text().includes("Đã xóa vĩnh viễn 1 ứng viên."),
    );
    assert.deepEqual(order, [
      "delete-preview",
      "delete-preview",
      "delete:comp-1",
      `erasure:${c1}:1`,
      `erasure:${c2}:2`,
    ]);
    assert.ok(view.text().includes("Bước 1 trên 2: xóa công ty"));
    assert.ok(view.text().includes("Bước 2 trên 2: xóa ứng viên"));
    assert.ok(view.text().includes("Đã xóa vĩnh viễn 1 công ty."));
    assert.ok(view.text().includes(shortCandidateId(c1)));
    assert.ok(view.text().includes("Vừa có hồ sơ ở công ty khác."));
  } finally {
    view.unmount();
  }
});

test("503 on company step blocks people erasures; resume retries company and then erases leaving people (including step-2 503 resume)", async () => {
  const c1 = "11111111-1111-4111-8111-111111111111";
  const c2 = "22222222-2222-4222-8222-222222222222";
  const preview = makePreview();
  const erasures = [];
  const companyDeletes = [];
  let failCompany = true;
  let failC2 = true;
  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        return { response: { ok: true, status: 200 }, data: preview };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/delete") {
        companyDeletes.push(options.body);
        if (failCompany) {
          failCompany = false;
          return {
            response: { ok: false, status: 503 },
            error: { code: "DATABASE_UNAVAILABLE", message: "Mất kết nối." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { id: "comp-1", replayed: false },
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
      view.text().includes("Chưa xóa ứng viên nào vì chưa xóa hết công ty."),
    );
    assert.deepEqual(erasures, []);
    assert.equal(companyDeletes.length, 1);

    // Resume Step 1: company succeeds, Step 2 runs and hits 503 on c2.
    findButton(view, "Tiếp tục xóa").props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("Bước 2 trên 2: xóa ứng viên") &&
        view.text().includes("Mất kết nối."),
    );
    assert.equal(companyDeletes.length, 2);
    assert.deepEqual(erasures, [c1, c2]);

    // Resume Step 2: retries c2 only without re-deleting company.
    findButton(view, "Tiếp tục xóa").props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 2 ứng viên."),
    );
    assert.equal(companyDeletes.length, 2);
    assert.deepEqual(erasures, [c1, c2, c2]);
  } finally {
    view.unmount();
  }
});

test("stopping during the last company halts before people erasures until Tiếp tục xóa is pressed", async () => {
  const c1 = "11111111-1111-4111-8111-111111111111";
  const c2 = "22222222-2222-4222-8222-222222222222";
  const preview = makePreview();
  let releaseCompany;
  let companyStarted;
  const companyArrived = new Promise((resolve) => {
    companyStarted = resolve;
  });
  const companyDeletes = [];
  const erasures = [];

  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        return { response: { ok: true, status: 200 }, data: preview };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/delete") {
        companyDeletes.push(options.params.path.company_id);
        companyStarted();
        await new Promise((resolve) => {
          releaseCompany = resolve;
        });
        return {
          response: { ok: true, status: 200 },
          data: { id: "comp-1", replayed: false },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
        const id = options.params.path.candidate_id;
        erasures.push(id);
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

    await companyArrived;
    await view.flush();
    findButton(view, "Dừng").props.onClick();
    await view.flush();
    releaseCompany();

    await view.waitFor(
      () =>
        view.text().includes("Đã xóa vĩnh viễn 1 công ty.") &&
        view
          .text()
          .includes(
            "Đã xử lý hết công ty, chưa xóa ứng viên. Bấm Tiếp tục xóa.",
          ) &&
        findButton(view, "Tiếp tục xóa") !== null,
    );
    assert.equal(view.text().includes("còn 0 chưa xóa"), false);
    assert.equal(view.text().includes("vì chưa xóa hết công ty"), false);
    assert.deepEqual(erasures, []);

    findButton(view, "Tiếp tục xóa").props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 2 ứng viên."),
    );
    assert.deepEqual(companyDeletes, ["comp-1"]);
    assert.deepEqual(erasures, [c1, c2]);
  } finally {
    releaseCompany?.();
    view.unmount();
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
              unsupported: false,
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
  let askedCandidate;
  // The CV is read before the first request, so that request comes a moment later.
  const askedCandidateRequest = new Promise((resolve) => {
    askedCandidate = resolve;
  });
  const deleteCalls = [];
  const session = makeFakeSession(
    {
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/candidates") {
          return new Promise((resolve) => {
            releaseCandidate = resolve;
            askedCandidate();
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

    await askedCandidateRequest;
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
        unsupported: false,
      },
      {
        id: "comp-2",
        name: "Công ty Bình Minh",
        revision: 1,
        positions: 0,
        applications: 0,
        unsupported: false,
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

  // 3. Step 1 company refused with 409 skips people erasures and closing calls onReload.
  {
    let reloaded = 0;
    const erasures = [];
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return { response: { ok: true, status: 200 }, data: makePreview() };
        }
        if (apiPath === "/staff/v1/companies/{company_id}/delete") {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "COMPANY_PURGE_UNSUPPORTED",
              message: UNSUPPORTED_COMPANY_REASON,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
          erasures.push(apiPath);
          return {
            response: { ok: true, status: 200 },
            data: { candidate_id: "c", requests: [], complete: true },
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
            .includes(
              "Không xóa được công ty nào nên không xóa ứng viên nào.",
            ) && findButton(view, "Đóng") !== null,
      );
      assert.deepEqual(erasures, []);
      assert.equal(findButton(view, "Tiếp tục xóa"), null);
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
                  unsupported: false,
                },
                {
                  id: "c2",
                  name: "C2",
                  revision: 1,
                  positions: 0,
                  applications: 0,
                  unsupported: false,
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

test("re-checking preview on submit shows status text and keeps XÓA input readOnly", async () => {
  let previewCalls = 0;
  let releaseSecondPreview;
  let secondPreviewArrived;
  const waitSecondPreview = new Promise((resolve) => {
    secondPreviewArrived = resolve;
  });

  const session = makeFakeSession({
    GET: async () => ({ response: { ok: false, status: 404 } }),
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        previewCalls += 1;
        if (previewCalls === 2) {
          secondPreviewArrived();
          await new Promise((resolve) => {
            releaseSecondPreview = resolve;
          });
        }
        return { response: { ok: true, status: 200 }, data: makePreview() };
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
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );
  } finally {
    releaseSecondPreview?.();
    view.unmount();
  }
});

test("intake starting during company step holds people step with finished-company text and one Tiếp tục xóa button", async () => {
  const c1 = "11111111-1111-4111-8111-111111111111";
  const c2 = "22222222-2222-4222-8222-222222222222";
  let releaseCompany;
  let companyStarted;
  const waitCompany = new Promise((resolve) => {
    companyStarted = resolve;
  });
  let releaseIntake;
  let askedIntake;
  // The CV is read before the first request, so that request comes a moment later.
  const askedIntakeRequest = new Promise((resolve) => {
    askedIntake = resolve;
  });
  const erasures = [];
  const session = makeFakeSession(
    {
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/candidates") {
          return new Promise((resolve) => {
            releaseIntake = resolve;
            askedIntake();
          });
        }
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return { response: { ok: true, status: 200 }, data: makePreview() };
        }
        if (apiPath === "/staff/v1/companies/{company_id}/delete") {
          companyStarted();
          await new Promise((resolve) => {
            releaseCompany = resolve;
          });
          return {
            response: { ok: true, status: 200 },
            data: { id: "comp-1", replayed: false },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
          const id = options.params.path.candidate_id;
          erasures.push(id);
          return {
            response: { ok: true, status: 200 },
            data: { candidate_id: id, requests: [], complete: true },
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

    await waitCompany;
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
    releaseCompany();

    await view.waitFor(
      () =>
        view
          .text()
          .includes(
            "Đã xử lý hết công ty, chưa xóa ứng viên. Bấm Tiếp tục xóa.",
          ) && view.text().includes(INTAKE_RUNNING_NOTICE),
    );
    const resumeButtons = view.findAll(
      (n) => n.type === "button" && n.text().trim() === "Tiếp tục xóa",
    );
    assert.equal(resumeButtons.length, 1);
    assert.equal(resumeButtons[0].props.disabled, true);
    assert.deepEqual(erasures, []);

    await askedIntakeRequest;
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
      view.text().includes("Đã xóa vĩnh viễn 2 ứng viên."),
    );
    assert.deepEqual(erasures, [c1, c2]);
  } finally {
    queue?.stop();
    releaseCompany?.();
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

test("DeleteCompaniesDialog blocks unsupported legacy companies, excludes them from counts, and sends only deleted companies in only_in_companies", async () => {
  assert.equal(
    UNSUPPORTED_COMPANY_REASON,
    "Dữ liệu từ bản cũ nên chưa xóa được. Hãy lưu trữ công ty và báo người phụ trách ứng dụng.",
  );
  // 1. All selected companies unsupported -> shows name + reason, no XÓA input, no submit button.
  {
    const posts = [];
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath) => {
        posts.push(apiPath);
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return {
            response: { ok: true, status: 200 },
            data: {
              companies: [
                {
                  id: "comp-legacy",
                  name: "Công ty Bản Cũ",
                  revision: 1,
                  positions: 1,
                  applications: 2,
                  unsupported: true,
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
        throw new Error(`Unexpected POST ${apiPath}`);
      },
    });
    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [{ id: "comp-legacy", label: "Công ty Bản Cũ" }],
      onClose: () => {},
    });
    try {
      await view.waitFor(() =>
        view.text().includes(UNSUPPORTED_COMPANY_REASON),
      );
      assert.ok(view.text().includes("Công ty Bản Cũ"));
      assert.equal(
        view.find((n) => n.type === "input"),
        null,
      );
      assert.equal(findButton(view, "Xóa công ty"), null);
      assert.deepEqual(posts, ["/staff/v1/companies/delete-preview"]);
    } finally {
      view.unmount();
    }
  }

  // 2. Mixed batch [legacy, deletable]: deletes only deletable company; and when a batch [c1(409), c2(200)] runs with leaving checked, only_in_companies sends only ["comp-2"].
  {
    const c1 = "11111111-1111-4111-8111-111111111111";
    const deletedCompanies = [];
    const erasureBodies = [];
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return {
            response: { ok: true, status: 200 },
            data: {
              companies: [
                {
                  id: "comp-legacy",
                  name: "Công ty Cũ",
                  revision: 1,
                  positions: 1,
                  applications: 1,
                  unsupported: true,
                },
                {
                  id: "comp-1",
                  name: "Công ty Giữ Lại",
                  revision: 1,
                  positions: 1,
                  applications: 1,
                  unsupported: false,
                },
                {
                  id: "comp-2",
                  name: "Công ty Xóa Được",
                  revision: 1,
                  positions: 1,
                  applications: 1,
                  unsupported: false,
                },
              ],
              totals: {
                positions: 2,
                applications: 2,
                screening_runs: 0,
                assessments: 0,
                ai_proposals: 0,
                messages: 0,
                people: 1,
              },
              leaving: [{ id: c1, revision: 1 }],
            },
          };
        }
        if (apiPath === "/staff/v1/companies/{company_id}/delete") {
          const id = options.params.path.company_id;
          deletedCompanies.push(id);
          if (id === "comp-1") {
            return {
              response: { ok: false, status: 409 },
              error: {
                code: "COMPANY_CONTENTS_CHANGED",
                message: "Công ty vừa đổi.",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { id, replayed: false },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
          erasureBodies.push(options.body);
          return {
            response: { ok: true, status: 200 },
            data: { candidate_id: c1, requests: [], complete: true },
          };
        }
        throw new Error(`Unexpected POST ${apiPath}`);
      },
    });
    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [
        { id: "comp-legacy", label: "Công ty Cũ" },
        { id: "comp-1", label: "Công ty Giữ Lại" },
        { id: "comp-2", label: "Công ty Xóa Được" },
      ],
      onClose: () => {},
    });
    try {
      await view.waitFor(() => findButton(view, "Xóa 2 công ty") !== null);
      assert.ok(view.text().includes("Công ty Cũ"));
      assert.ok(view.text().includes(UNSUPPORTED_COMPANY_REASON));

      view.find((n) => n.props.role === "checkbox").props.onClick();
      view
        .find((n) => n.type === "input")
        .props.onChange({ target: { value: "XÓA" } });
      await view.flush();
      view
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view.flush();

      await view.waitFor(() =>
        view.text().includes("Đã xóa vĩnh viễn 1 ứng viên."),
      );
      assert.deepEqual(deletedCompanies, ["comp-1", "comp-2"]);
      assert.deepEqual(erasureBodies, [
        { expected_revision: 1, only_in_companies: ["comp-2"] },
      ]);
    } finally {
      view.unmount();
    }
  }
});

test("DeleteCompaniesDialog uses fresh preview name for single company and handles missing companies accurately", async () => {
  // 1. Single company renamed between list and preview -> description shows fresh name "Beta Keep".
  {
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async () => ({
        response: { ok: true, status: 200 },
        data: makePreview({
          companies: [
            {
              id: "comp-1",
              name: "Beta Keep",
              revision: 2,
              positions: 0,
              applications: 0,
              unsupported: false,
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
        }),
      }),
    });
    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [{ id: "comp-1", label: "Alpha Tech" }],
      onClose: () => {},
    });
    try {
      await view.waitFor(() => view.find((n) => n.type === "input") !== null);
      assert.ok(view.text().includes("Beta Keep"));
      assert.equal(view.text().includes("Alpha Tech"), false);
    } finally {
      view.unmount();
    }
  }

  // 2. Single target already deleted (preview.companies: []) -> no XÓA form, 0 /delete POSTs, onClose gets missingIds and calls onReload.
  {
    const deleteCalls = [];
    const closed = [];
    let reloaded = 0;
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return {
            response: { ok: true, status: 200 },
            data: {
              companies: [],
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
        deleteCalls.push(apiPath);
        return { response: { ok: true, status: 200 }, data: {} };
      },
    });
    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [{ id: "comp-a", label: "Công ty A" }],
      onClose: (ids, kept, missing) => {
        closed.push({ ids, kept, missing });
      },
      onReload: () => {
        reloaded += 1;
      },
    });
    try {
      await view.waitFor(() =>
        view.text().includes("Công ty đã chọn không còn tồn tại."),
      );
      assert.equal(
        view.find((n) => n.type === "input"),
        null,
      );
      assert.equal(findButton(view, "Xóa công ty"), null);
      assert.deepEqual(deleteCalls, []);

      findButton(view, "Đóng").props.onClick();
      await view.flush();
      assert.deepEqual(closed, [{ ids: [], kept: [], missing: ["comp-a"] }]);
      assert.equal(reloaded, 1);
    } finally {
      view.unmount();
    }
  }

  // 3. Targets [A, B, C] where preview returns [A, B] and both return 409 -> button says "Xóa 2 công ty", only 2 /delete POSTs, reports 0 deleted + 2 kept + missing C.
  {
    const deleteIds = [];
    const closed = [];
    let reloaded = 0;
    const session = makeFakeSession({
      GET: async () => ({ response: { ok: false, status: 404 } }),
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/companies/delete-preview") {
          return {
            response: { ok: true, status: 200 },
            data: {
              companies: [
                {
                  id: "comp-a",
                  name: "Công ty A",
                  revision: 1,
                  positions: 0,
                  applications: 0,
                  unsupported: false,
                },
                {
                  id: "comp-b",
                  name: "Công ty B",
                  revision: 1,
                  positions: 0,
                  applications: 0,
                  unsupported: false,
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
        if (apiPath === "/staff/v1/companies/{company_id}/delete") {
          deleteIds.push(options.params.path.company_id);
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "COMPANY_CONTENTS_CHANGED",
              message: "Công ty vừa thay đổi.",
            },
          };
        }
        throw new Error(`Unexpected POST ${apiPath}`);
      },
    });
    const view = mount(DeleteCompaniesDialog, {
      session,
      targets: [
        { id: "comp-a", label: "Công ty A" },
        { id: "comp-b", label: "Công ty B" },
        { id: "comp-c", label: "Công ty C" },
      ],
      onClose: (ids, kept, missing) => {
        closed.push({ ids, kept, missing });
      },
      onReload: () => {
        reloaded += 1;
      },
    });
    try {
      await view.waitFor(() => findButton(view, "Xóa 2 công ty") !== null);
      assert.equal(findButton(view, "Xóa 3 công ty"), null);
      assert.ok(view.text().includes("1 công ty đã chọn không còn tồn tại"));

      view
        .find((n) => n.type === "input")
        .props.onChange({ target: { value: "XÓA" } });
      await view.flush();
      view
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await view.flush();

      await view.waitFor(() =>
        view.text().includes("Đã xóa vĩnh viễn 0 công ty."),
      );
      assert.deepEqual(deleteIds, ["comp-a", "comp-b"]);
      assert.ok(view.text().includes("2 công ty chưa xóa được:"));

      findButton(view, "Đóng").props.onClick();
      await view.flush();
      assert.deepEqual(closed, [
        { ids: [], kept: ["comp-a", "comp-b"], missing: ["comp-c"] },
      ]);
      assert.equal(reloaded, 1);
    } finally {
      view.unmount();
    }
  }
});

test("CompanyRepository.deletePreview passes LARGE_OPERATION_TIMEOUT_MS to session.client", async () => {
  const seenOptions = [];
  const fakeSession = {
    client(options) {
      seenOptions.push(options);
      return {
        POST: async () => ({
          response: { ok: true, status: 200 },
          data: makePreview(),
        }),
      };
    },
  };
  const repo = new CompanyRepository(fakeSession);
  await repo.deletePreview(["comp-1"], new AbortController().signal);
  assert.equal(seenOptions.length, 1);
  assert.equal(seenOptions[0]?.timeoutMs, LARGE_OPERATION_TIMEOUT_MS);
  assert.equal(LARGE_OPERATION_TIMEOUT_MS, 130_000);
});

test("nguoi-8: DeleteCompaniesDialog Step 2 reports pending CV files when resumed candidate erasure gets 404", async () => {
  const c1 = "11111111-1111-4111-8111-111111111111";
  const c2 = "22222222-2222-4222-8222-222222222222";
  const filesWarning =
    "Một số tệp CV trên máy chưa xóa xong. Mở mục Ứng viên để xóa tiếp.";
  const preview = makePreview();
  const erasures = [];
  let c1Attempts = 0;
  let dueCalls = 0;
  const closed = [];

  const session = makeFakeSession({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/erasure/due") {
        dueCalls += 1;
        return {
          response: { ok: true, status: 200 },
          data: { items: [], total: 0, files_pending: 1 },
        };
      }
      return { response: { ok: false, status: 404 } };
    },
    POST: async (apiPath, options) => {
      if (apiPath === "/staff/v1/companies/delete-preview") {
        return { response: { ok: true, status: 200 }, data: preview };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/delete") {
        return {
          response: { ok: true, status: 200 },
          data: { id: options.params.path.company_id, replayed: false },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/erasure") {
        const id = options.params.path.candidate_id;
        erasures.push(id);
        if (id === c1) {
          c1Attempts += 1;
          if (c1Attempts === 1) {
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
    onClose: (ids) => {
      closed.push(ids);
    },
  });
  try {
    await view.waitFor(() => view.find((n) => n.props.role === "checkbox"));
    view.find((n) => n.props.role === "checkbox").props.onClick();
    view
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "XÓA" } });
    await view.flush();
    const form = view.find((n) => n.type === "form");
    form.props.onSubmit({ preventDefault() {} });

    await view.waitFor(
      () =>
        view.text().includes("Mất phản hồi.") &&
        findButton(view, "Tiếp tục xóa") !== null,
    );
    assert.equal(dueCalls, 0);

    findButton(view, "Tiếp tục xóa").props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 2 ứng viên."),
    );
    assert.deepEqual(erasures, [c1, c1, c2]);
    assert.equal(dueCalls, 1);
    assert.ok(view.text().includes(filesWarning));

    findButton(view, "Đóng").props.onClick();
    await view.flush();
    assert.deepEqual(closed, [["comp-1"]]);
  } finally {
    view.unmount();
  }
});
