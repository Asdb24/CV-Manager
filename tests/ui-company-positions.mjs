import assert from "node:assert/strict";
import test from "node:test";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const { MemorySessionState } = loadTsxModule(
  "packages/api-client/src/session.ts",
);
const { CompanyPositions } = loadTsxModule(
  "apps/desktop/src/companies/company-positions.tsx",
);
const { positionReadinessReason } = loadTsxModule(
  "apps/desktop/src/positions/readiness.ts",
);

const CONSTRAINTS = {
  title_characters: 120,
  search_characters: 120,
  jd_content_characters: 8000,
  jd_source_characters: 200,
  page_size: 20,
  max_page_size: 100,
  version: "1",
};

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
    realmKey: "synthetic-company-positions",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), {
    token: "synthetic-test-token",
    identity,
  });
  return {
    session,
    access: {
      identity,
      permissions,
      staff_access_version: 1,
    },
  };
}

function makePosition(id, companyId, title, overrides = {}) {
  return {
    id,
    company_id: companyId,
    title,
    revision: 1,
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
    ...overrides,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test("lists two positions, clicking the second calls onOpenPosition('comp-1', 'pos-2') once; no input, textarea or 'Lưu' button is rendered", async () => {
  const { session, access } = makeSessionAndAccess([
    "company.read",
    "position.read",
    "position.write",
  ]);
  const pos1 = makePosition("pos-1", "comp-1", "Kỹ sư Backend");
  const pos2 = makePosition("pos-2", "comp-1", "Chuyên viên Kiểm thử", {
    current_jd_id: "jd-2",
    readiness: {
      authored_requirements: "approved",
      rubric_id: null,
      recommendation_policy_id: null,
      rating_contract: "ordinal-1-5-unknown-v1",
      rubric_binding: "unbound",
      ai_execution: "unavailable",
      total_out_of_5: null,
    },
  });
  const pos3 = makePosition("pos-3", "comp-1", "Kế toán tổng hợp", {
    current_jd_id: null,
    readiness: {
      authored_requirements: "absent",
      rubric_id: null,
      recommendation_policy_id: null,
      rating_contract: "ordinal-1-5-unknown-v1",
      rubric_binding: "unbound",
      ai_execution: "unavailable",
      total_out_of_5: null,
    },
  });

  const queries = [];
  session.client = () => ({
    GET: async (_apiPath, options) => {
      const after = options?.params?.query?.after ?? null;
      queries.push(options?.params);
      if (after === "cursor-2") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [pos3],
            next_after: null,
            constraints: CONSTRAINTS,
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [pos1, pos2],
          next_after: "cursor-2",
          constraints: CONSTRAINTS,
        },
      };
    },
  });

  const opened = [];
  const view = mount(CompanyPositions, {
    session,
    access,
    companyId: "comp-1",
    archived: false,
    onOpenPosition: (companyId, positionId) => {
      opened.push([companyId, positionId]);
    },
  });
  try {
    await view.waitFor(() => view.text().includes("Chuyên viên Kiểm thử"));
    const text = view.text();
    assert.ok(text.includes("Vị trí tuyển dụng"));
    assert.ok(text.includes("Mở màn Vị trí"));
    assert.ok(text.includes("Kỹ sư Backend"));
    assert.ok(text.includes("Nhận được CV"));
    assert.ok(text.includes("Chuyên viên Kiểm thử"));
    assert.ok(text.includes("Chưa nhận được CV"));
    const expectedReason = positionReadinessReason(pos2.readiness);
    assert.ok(expectedReason);
    assert.ok(text.includes(expectedReason));

    const openScreenLink = view.find(
      (node) => node.type === "a" && node.text() === "Mở màn Vị trí",
    );
    assert.ok(openScreenLink);
    assert.equal(openScreenLink.props.href, "#positions/comp-1");

    assert.equal(view.findAll((node) => node.type === "input").length, 0);
    assert.equal(view.findAll((node) => node.type === "textarea").length, 0);
    assert.equal(
      view.findAll(
        (node) => node.type === "button" && node.text().includes("Lưu"),
      ).length,
      0,
    );

    const secondBtn = view.find(
      (node) =>
        node.type === "button" && node.text() === "Chuyên viên Kiểm thử",
    );
    assert.ok(secondBtn);
    secondBtn.props.onClick();
    assert.deepEqual(opened, [["comp-1", "pos-2"]]);

    // Paging: Trang tiếp -> page 2 -> Trang đầu -> page 1.
    const nextBtn = view.find(
      (node) => node.type === "button" && node.text() === "Trang tiếp",
    );
    const firstBtn = view.find(
      (node) => node.type === "button" && node.text() === "Trang đầu",
    );
    assert.ok(nextBtn && firstBtn);
    assert.equal(firstBtn.props.disabled, true);
    assert.equal(nextBtn.props.disabled, false);

    nextBtn.props.onClick();
    await view.waitFor(() => view.text().includes("Kế toán tổng hợp"));
    assert.equal(queries.at(-1)?.query?.after, "cursor-2");

    const backFirst = view.find(
      (node) => node.type === "button" && node.text() === "Trang đầu",
    );
    assert.ok(backFirst);
    assert.equal(backFirst.props.disabled, false);
    backFirst.props.onClick();
    await view.waitFor(() => view.text().includes("Kỹ sư Backend"));
    assert.equal(queries.at(-1)?.query?.after, null);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("without position.read: zero requests; failed read shows 'Thử lại', then the list after retry", async () => {
  const denied = makeSessionAndAccess(["company.read"]);
  let deniedCalls = 0;
  denied.session.client = () => ({
    GET: async () => {
      deniedCalls += 1;
      return { response: { ok: false, status: 403 }, error: {} };
    },
  });

  const deniedView = mount(CompanyPositions, {
    session: denied.session,
    access: denied.access,
    companyId: "comp-1",
    archived: false,
    onOpenPosition: () => {},
  });
  try {
    await deniedView.flush();
    assert.equal(deniedCalls, 0);
    assert.ok(
      deniedView.text().includes("Chưa có quyền xem vị trí tuyển dụng"),
    );
  } finally {
    deniedView.unmount();
    denied.session.clear();
  }

  const reader = makeSessionAndAccess(["company.read", "position.read"]);
  let attempts = 0;
  const firstRead = deferred();
  const pos1 = makePosition("pos-1", "comp-1", "Kỹ sư Dữ liệu");
  reader.session.client = () => ({
    GET: async () => {
      attempts += 1;
      if (attempts === 1) {
        return firstRead.promise;
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [pos1],
          next_after: null,
          constraints: CONSTRAINTS,
        },
      };
    },
  });

  const retryView = mount(CompanyPositions, {
    session: reader.session,
    access: reader.access,
    companyId: "comp-1",
    archived: false,
    onOpenPosition: () => {},
  });
  try {
    await retryView.flush();
    assert.ok(retryView.find((node) => node.props.role === "status"));

    firstRead.resolve({
      response: { ok: false, status: 503 },
      error: { message: "Tạm thời gián đoạn." },
    });
    await retryView.waitFor(() =>
      retryView.text().includes("Chưa tải được danh sách vị trí."),
    );
    const retryBtn = retryView.find(
      (node) => node.type === "button" && node.text() === "Thử lại",
    );
    assert.ok(retryBtn);

    retryBtn.props.onClick();
    await retryView.waitFor(() => retryView.text().includes("Kỹ sư Dữ liệu"));
    assert.equal(attempts, 2);
    assert.equal(
      retryView.text().includes("Chưa tải được danh sách vị trí."),
      false,
    );
  } finally {
    retryView.unmount();
    reader.session.clear();
  }
});

test("a late reply for the previous company is not shown", async () => {
  const { session, access } = makeSessionAndAccess([
    "company.read",
    "position.read",
  ]);
  const comp1Reply = deferred();
  const pos1 = makePosition("pos-old", "comp-1", "Vị trí công ty cũ");
  const pos2 = makePosition("pos-new", "comp-2", "Vị trí công ty mới");

  session.client = () => ({
    GET: async (_apiPath, options) => {
      const companyId = options?.params?.path?.company_id;
      if (companyId === "comp-1") {
        return comp1Reply.promise;
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [pos2],
          next_after: null,
          constraints: CONSTRAINTS,
        },
      };
    },
  });

  const baseProps = {
    session,
    access,
    archived: false,
    onOpenPosition: () => {},
  };
  const view = mount(CompanyPositions, { ...baseProps, companyId: "comp-1" });
  try {
    await view.flush();
    view.rerender({ ...baseProps, companyId: "comp-2" });
    await view.waitFor(() => view.text().includes("Vị trí công ty mới"));

    comp1Reply.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [pos1],
        next_after: null,
        constraints: CONSTRAINTS,
      },
    });
    await view.flush();
    await view.flush();

    assert.ok(view.text().includes("Vị trí công ty mới"));
    assert.equal(view.text().includes("Vị trí công ty cũ"), false);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("empty list and archived company stay read-only and show archived badge", async () => {
  const { session, access } = makeSessionAndAccess([
    "company.read",
    "position.read",
  ]);
  const archivedPos = makePosition("pos-arch", "comp-arch", "Vị trí đã đóng", {
    archived_at: "2026-12-01T00:00:00Z",
  });
  const requests = [];
  session.client = () => ({
    GET: async (_apiPath, options) => {
      const companyId = options?.params?.path?.company_id;
      requests.push(options?.params);
      if (companyId === "comp-empty") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null, constraints: CONSTRAINTS },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [archivedPos],
          next_after: null,
          constraints: CONSTRAINTS,
        },
      };
    },
  });

  const opened = [];
  const view = mount(CompanyPositions, {
    session,
    access,
    companyId: "comp-empty",
    archived: false,
    onOpenPosition: (companyId, positionId) => {
      opened.push([companyId, positionId]);
    },
  });
  try {
    await view.waitFor(() => view.text().includes("Chưa có vị trí nào."));
    assert.equal(
      view.text().includes("Chưa có vị trí nào. Tạo vị trí ở màn Vị trí."),
      false,
    );

    view.rerender({
      session,
      access,
      companyId: "comp-arch",
      archived: true,
      onOpenPosition: (companyId, positionId) => {
        opened.push([companyId, positionId]);
      },
    });
    await view.waitFor(() => view.text().includes("Vị trí đã đóng"));
    assert.equal(requests.at(-1)?.query?.include_archived, true);
    assert.ok(view.text().includes("Đã lưu trữ"));
    assert.equal(view.text().includes("Nhận được CV"), false);
    assert.equal(view.text().includes("Chưa nhận được CV"), false);
    assert.equal(view.findAll((node) => node.type === "input").length, 0);
    assert.equal(view.findAll((node) => node.type === "textarea").length, 0);
    assert.equal(
      view.findAll(
        (node) => node.type === "button" && node.text().includes("Lưu"),
      ).length,
      0,
    );

    const archivedBtn = view.find(
      (node) => node.type === "button" && node.text() === "Vị trí đã đóng",
    );
    assert.ok(archivedBtn);
    archivedBtn.props.onClick();
    assert.deepEqual(opened, [["comp-arch", "pos-arch"]]);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("N2: CompanyPositions renders primary 'Tạo vị trí' only with position.write on active companies and opens compact company dialog", async () => {
  const { session, access } = makeSessionAndAccess([
    "company.read",
    "position.read",
    "position.write",
  ]);
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "comp-1",
                name: "Công ty Mẫu Alpha",
                office_location: "Hà Nội",
                archived_at: null,
                revision: 1,
              },
            ],
            next_after: null,
            constraints: {
              name_characters: 200,
              location_characters: 200,
              page_size: 20,
              max_page_size: 100,
            },
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: { items: [], next_after: null, constraints: CONSTRAINTS },
      };
    },
  });

  const view = mount(CompanyPositions, {
    session,
    access,
    companyId: "comp-1",
    companyName: "Công ty Mẫu Alpha",
    archived: false,
    onOpenPosition: () => {},
  });
  try {
    await view.waitFor(() => view.text().includes("Chưa có vị trí nào."));
    const createBtn = view.find(
      (node) => node.type === "button" && node.text() === "Tạo vị trí",
    );
    assert.ok(createBtn, "must render primary 'Tạo vị trí' button");
    assert.equal(createBtn.props["data-variant"], "default");

    createBtn.props.onClick();
    await view.flush();
    const dialog = view.find((node) => node.props?.role === "dialog");
    assert.ok(dialog);
    assert.ok(view.text().includes("Công ty: Công ty Mẫu Alpha"));
    const changeBtn = view.find(
      (node) => node.type === "button" && node.text() === "Đổi",
    );
    assert.ok(changeBtn);

    // Clicking 'Đổi' expands the merged search-and-pick combobox.
    changeBtn.props.onClick();
    await view.waitFor(
      () => view.find((node) => node.props?.role === "combobox") !== null,
    );
    assert.ok(view.find((node) => node.props?.role === "combobox"));

    view
      .find((node) => node.type === "button" && node.text() === "Đóng")
      .props.onClick();
    await view.flush();

    // Archived company hides 'Tạo vị trí'.
    view.rerender({
      session,
      access,
      companyId: "comp-1",
      companyName: "Công ty Mẫu Alpha",
      archived: true,
      onOpenPosition: () => {},
    });
    await view.flush();
    assert.equal(
      view.find(
        (node) => node.type === "button" && node.text() === "Tạo vị trí",
      ),
      null,
    );

    // Without position.write hides 'Tạo vị trí'.
    view.rerender({
      session,
      access: { ...access, permissions: ["company.read", "position.read"] },
      companyId: "comp-1",
      companyName: "Công ty Mẫu Alpha",
      archived: false,
      onOpenPosition: () => {},
    });
    await view.flush();
    assert.equal(
      view.find(
        (node) => node.type === "button" && node.text() === "Tạo vị trí",
      ),
      null,
    );
  } finally {
    view.unmount();
    session.clear();
  }
});

test("CompanyPositions passes constraints to QuickCreateLauncher, refreshes after partial close, and opens created position without forcing tab", async () => {
  const { session, access } = makeSessionAndAccess([
    "company.read",
    "position.read",
    "position.write",
  ]);
  let listGets = 0;
  let postCount = 0;
  let failJd = true;
  const createdPositions = [];
  const opened = [];

  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "comp-1",
                name: "Công ty Mẫu Alpha",
                office_location: "Hà Nội",
                archived_at: null,
                revision: 1,
              },
            ],
            next_after: null,
            constraints: {
              name_characters: 200,
              location_characters: 200,
              page_size: 20,
              max_page_size: 100,
            },
          },
        };
      }
      listGets += 1;
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [...createdPositions],
          next_after: null,
          constraints: CONSTRAINTS,
        },
      };
    },
    POST: async (apiPath, options) => {
      postCount += 1;
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        const pos = makePosition("pos-partial", "comp-1", options.body.title, {
          current_jd_id: null,
          readiness: {
            authored_requirements: "absent",
            rubric_id: null,
            recommendation_policy_id: null,
            rating_contract: "ordinal-1-5-unknown-v1",
            rubric_binding: "unbound",
            ai_execution: "unavailable",
            total_out_of_5: null,
          },
        });
        createdPositions.push(pos);
        return {
          response: { ok: true, status: 201 },
          data: { position: pos },
        };
      }
      if (apiPath.endsWith("/jd-versions")) {
        if (failJd) {
          return {
            response: { ok: false, status: 503 },
            error: { message: "Tạm thời không lưu được JD." },
          };
        }
        return {
          response: { ok: true, status: 201 },
          data: {
            jd: { id: "jd-new", version: 1, source: options.body.source },
            position: { revision: 2 },
          },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: true, status: 201 },
          data: { source: { id: "src-new" }, position_revision: 3 },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(CompanyPositions, {
    session,
    access,
    companyId: "comp-1",
    companyName: "Công ty Mẫu Alpha",
    archived: false,
    onOpenPosition: (...args) => {
      opened.push(args);
    },
  });
  try {
    await view.waitFor(() => view.text().includes("Chưa có vị trí nào."));
    assert.equal(listGets, 1);

    const openDialog = () =>
      view
        .find((node) => node.type === "button" && node.text() === "Tạo vị trí")
        .props.onClick();
    openDialog();
    await view.flush();

    // Lỗi 10: over-length title is stopped client-side using activePage.constraints with zero POSTs.
    const titleInput = view.find(
      (node) =>
        node.type === "input" &&
        node.props["aria-label"] === "Tên vị trí tuyển dụng",
    );
    assert.ok(titleInput);
    titleInput.props.onChange({
      target: { value: "A".repeat(CONSTRAINTS.title_characters + 1) },
    });
    await view.flush();
    const form = view.find((node) => node.type === "form");
    form.props.onSubmit({ preventDefault() {} });
    await view.waitFor(() =>
      view
        .text()
        .includes(`tối đa ${String(CONSTRAINTS.title_characters)} ký tự`),
    );
    assert.equal(postCount, 0);

    // Lỗi 9: partial creation (step 2 succeeds, step 3 fails) -> close & keep progress refreshes list.
    titleInput.props.onChange({ target: { value: "Kỹ sư Tạo Dở" } });
    const jdInput = view.find(
      (node) =>
        node.type === "textarea" &&
        node.props["aria-label"] === "Nội dung mô tả công việc (JD)",
    );
    jdInput.props.onChange({ target: { value: "Yêu cầu Node.js" } });
    await view.flush();
    form.props.onSubmit({ preventDefault() {} });
    await view.waitFor(() =>
      view.text().includes("Tạm thời không lưu được JD."),
    );
    assert.equal(postCount, 2);

    view
      .find((node) => node.type === "button" && node.text() === "Đóng")
      .props.onClick();
    await view.flush();
    view
      .find(
        (node) =>
          node.type === "button" &&
          node.text() === "Vẫn đóng và giữ tiến trình",
      )
      .props.onClick();
    await view.waitFor(
      () => listGets === 2 && view.text().includes("Kỹ sư Tạo Dở"),
    );

    // Lỗi 12: resume and finish -> onOpenPosition receives only (companyId, positionId), no tab.
    failJd = false;
    view
      .find(
        (node) =>
          node.type === "button" && node.text() === "Tiếp tục tạo vị trí",
      )
      .props.onClick();
    await view.flush();
    const resumeForm = view.find((node) => node.type === "form");
    resumeForm.props.onSubmit({ preventDefault() {} });
    await view.waitFor(() => opened.length === 1);
    assert.deepEqual(opened, [["comp-1", "pos-partial"]]);
  } finally {
    view.unmount();
    session.clear();
  }
});
