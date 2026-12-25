import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  evidenceJson,
  evidencePrivatePath,
  evidenceScratch,
} from "../../scripts/evidence.mjs";
import type { Position, JD } from "@cv/api-client/position";

if (!process.env["APP_CONFIG_FILE"])
  throw new Error("OWNED_RUBRIC_FIXTURE_REQUIRED");
const directory = evidencePrivatePath(
  path.dirname(process.env["APP_CONFIG_FILE"]),
);
const fixture = JSON.parse(
  readFileSync(path.join(directory, "private.json"), "utf8"),
) as {
  login: string;
  password: string;
  company: { id: string; name: string };
  api_origin: string;
  admin_token: string;
};

for (const width of [1280, 1024]) {
  test(`live position master/detail keeps real scope, keyboard tabs and guarded authoring ${String(width)}`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    const signed = await companyRepairLogin(page, width);
    const headers = { Authorization: `Bearer ${signed.token}` };
    const endpoint = `${fixture.api_origin}/staff/v1/companies/${fixture.company.id}/positions`;
    const title = `SYNTHETIC live QA ${randomUUID()}`;
    const created = await page.request.post(endpoint, {
      headers: { ...headers, "Idempotency-Key": randomUUID() },
      data: { title },
    });
    expect(created.status()).toBe(201);
    const initial = (await created.json()) as { position: Position };
    const content = `SYNTHETIC yêu cầu do nhân viên ghi nhận ${randomUUID()}.\nKhông phải kỹ năng đã xác minh của ứng viên.`;
    const authored = await page.request.post(
      `${endpoint}/${initial.position.id}/jd-versions`,
      {
        headers: { ...headers, "Idempotency-Key": randomUUID() },
        data: {
          expected_revision: initial.position.revision,
          previous_jd_id: null,
          content,
          source: "SYNTHETIC live presentation adapter test",
          reference_date: null,
          status: "approved",
        },
      },
    );
    expect(authored.status()).toBe(201);
    const saved = (await authored.json()) as { position: Position; jd: JD };
    expect(saved.position.readiness.total_out_of_5).toBeNull();
    await page
      .getByRole("navigation", { name: "Điều hướng chính" })
      .getByRole("button", { name: "Vị trí tuyển dụng", exact: true })
      .click();
    await page
      .getByRole("link", { name: fixture.company.name, exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`#positions/${fixture.company.id}$`),
    );
    await page
      .getByRole("searchbox", { name: "Tìm vị trí tuyển dụng", exact: true })
      .fill(title);
    await page.getByRole("button", { name: "Tìm", exact: true }).click();
    await page
      .getByRole("region", { name: "Danh sách vị trí", exact: true })
      .locator("button[aria-pressed]")
      .filter({ hasText: title })
      .click();
    const detail = page.getByRole("article");
    await expect(
      detail.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    const tabs = detail.getByRole("tablist", {
      name: "Chi tiết vị trí tuyển dụng",
      exact: true,
    });
    await tabs.getByRole("tab", { name: "Mô tả", exact: true }).click();
    await expect(
      detail
        .locator("section")
        .filter({
          has: page.getByRole("heading", {
            name: "Mô tả công việc hiện tại",
            exact: true,
          }),
        })
        .locator("p")
        .first(),
    ).toHaveText(content);
    await tabs.getByRole("tab", { name: "Mô tả", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(
      tabs.getByRole("tab", { name: "Tiêu chí", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(detail).toContainText("Vị trí chưa có bộ tiêu chí hiện hành");
    await page.keyboard.press("End");
    await expect(
      tabs.getByRole("tab", { name: "Hồ sơ", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    // A new position without an approved rubric cannot accept CVs yet.
    await expect(detail).toContainText("Chưa có hồ sơ nào.");
    await expect(detail).not.toContainText("Bấm Nạp CV ở trên");
    await page.keyboard.press("Home");
    await expect(
      tabs.getByRole("tab", { name: "Mô tả", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await page.screenshot({
      path: evidenceScratch(`live-position-detail-${String(width)}.png`),
      fullPage: true,
    });
    await detail.getByRole("button", { name: "Sửa tên", exact: true }).click();
    const renameDialog = page.getByRole("dialog", {
      name: "Đổi tên vị trí",
      exact: true,
    });
    const renamed = `${title} saved`;
    await renameDialog
      .getByLabel("Tên vị trí để sửa", { exact: true })
      .fill(renamed);
    const writing = page.waitForResponse(
      (reply) =>
        reply.request().method() === "POST" &&
        reply.url() === `${endpoint}/${initial.position.id}`,
    );
    await renameDialog
      .getByRole("button", { name: "Lưu tên", exact: true })
      .click();
    expect((await writing).status()).toBe(200);
    await expect(renameDialog).toHaveCount(0);
    await expect(
      detail.getByRole("heading", { name: renamed, exact: true }),
    ).toBeVisible();
    const readback = await page.request.get(
      `${endpoint}/${initial.position.id}`,
      { headers, params: {} },
    );
    expect(readback.status()).toBe(200);
    const current = (await readback.json()) as Position;
    expect(current.title).toBe(renamed);
    expect(current.revision).toBe(saved.position.revision + 1);
    expect(current.current_jd_id).toBe(saved.jd.id);
    expect(current.readiness.total_out_of_5).toBeNull();
    expect(errors).toEqual([]);
    evidenceJson(`live-position-adapter-${String(width)}.json`, {
      width,
      synthetic: true,
      retained_positions_route: true,
      tabs_keyboard: ["ArrowRight", "End", "Home"],
      position: current,
      source_jd_id: saved.jd.id,
      javascript_errors: errors,
    });
  });
}

async function companyRepairLogin(page: Page, width = 1280) {
  await page.setViewportSize({ width, height: width === 1024 ? 768 : 800 });
  await page.goto("/#companies");
  await page.getByLabel("Tên đăng nhập", { exact: true }).fill(fixture.login);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  const authenticating = page.waitForResponse(
    (response) =>
      response.url().endsWith("/auth/v1/login") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  const signed = (await (await authenticating).json()) as { token: string };
  await expect(
    page.getByRole("button", { name: "Thêm công ty", exact: true }),
  ).toBeVisible();
  return signed;
}

async function matchingCompanies(page: Page, name: string) {
  const response = await page.request.get(
    fixture.api_origin + "/staff/v1/companies",
    {
      headers: { Authorization: `Bearer ${fixture.admin_token}` },
      params: { q: name },
    },
  );
  expect(response.status()).toBe(200);
  const data = (await response.json()) as { items: { name: string }[] };
  evidenceJson(`company-readbacks/${randomUUID()}.json`, {
    status: response.status(),
    requested_name: name,
    body: data,
  });
  return data.items.filter((company) => company.name === name).length;
}

for (const width of [1280, 1024]) {
  test(`company pending Escape retains its lock and one committed record at ${String(width)}`, async ({
    page,
  }) => {
    await companyRepairLogin(page, width);
    const name = "SYNTHETIC pending company " + randomUUID();
    let committed!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      committed = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const keys: string[] = [];
    await page.route(
      fixture.api_origin + "/staff/v1/companies",
      async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        keys.push(route.request().headers()["idempotency-key"] ?? "");
        const response = await route.fetch();
        committed();
        await held;
        await route.fulfill({ response });
      },
    );
    try {
      await page
        .getByRole("button", { name: "Thêm công ty", exact: true })
        .click();
      await page.getByLabel("Tên công ty", { exact: true }).fill(name);
      await page
        .getByRole("button", { name: "Lưu công ty", exact: true })
        .click();
      await ready;
      await expect(
        page.getByRole("button", { name: "Đóng", exact: true }),
      ).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(
        page.getByLabel("Tên công ty", { exact: true }),
      ).toBeDisabled();
      expect(keys).toHaveLength(1);
      expect(await matchingCompanies(page, name)).toBe(1);
      await page.screenshot({
        path: evidenceScratch(`company-pending-${String(width)}.png`),
      });
      release();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(await matchingCompanies(page, name)).toBe(1);
      evidenceJson(`company-pending-${String(width)}.json`, {
        viewport: { width, height: width === 1024 ? 768 : 800 },
        pending_escape_preserved_dialog: true,
        requests: keys.length,
        operation_keys: keys,
      });
    } finally {
      release();
    }
  });
}

test("company uncertain close and reopen retries the same committed key", async ({
  page,
}) => {
  await companyRepairLogin(page);
  const name = "SYNTHETIC uncertain company " + randomUUID();
  const keys: string[] = [];
  await page.route(
    fixture.api_origin + "/staff/v1/companies",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"] ?? "");
      const response = await route.fetch();
      if (keys.length === 1) await route.abort("failed");
      else await route.fulfill({ response });
    },
  );
  await page.getByRole("button", { name: "Thêm công ty", exact: true }).click();
  await page.getByLabel("Tên công ty", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Lưu công ty", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Thử lại thao tác", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Thêm công ty", exact: true }).click();
  await expect(page.getByLabel("Tên công ty", { exact: true })).toHaveValue(
    name,
  );
  await expect(page.getByLabel("Tên công ty", { exact: true })).toBeDisabled();
  expect(keys).toHaveLength(1);
  await page
    .getByRole("button", { name: "Thử lại thao tác", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe("");
  expect(keys[1]).toBe(keys[0]);
  expect(await matchingCompanies(page, name)).toBe(1);
  evidenceJson("company-uncertain-reopen.json", {
    requests: keys.length,
    operation_keys: keys,
    same_key: keys[0] === keys[1],
  });
});

test("company committed response reconciles after leaving and remounting its view", async ({
  page,
}) => {
  await companyRepairLogin(page);
  const name = "SYNTHETIC remount company " + randomUUID();
  let committed!: () => void;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    committed = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const keys: string[] = [];
  await page.route(
    fixture.api_origin + "/staff/v1/companies",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"] ?? "");
      const response = await route.fetch();
      committed();
      await held;
      await route.fulfill({ response });
    },
  );
  try {
    await page
      .getByRole("button", { name: "Thêm công ty", exact: true })
      .click();
    await page.getByLabel("Tên công ty", { exact: true }).fill(name);
    await page
      .getByRole("button", { name: "Lưu công ty", exact: true })
      .click();
    await ready;
    await page.evaluate(() => {
      window.location.hash = "#overview";
    });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    release();
    await page.getByRole("button", { name: "Công ty", exact: true }).click();
    await page
      .getByRole("button", { name: "Thêm công ty", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByText("Đã tạo công ty.", { exact: true }),
    ).toBeVisible();
    expect(keys).toHaveLength(1);
    expect(await matchingCompanies(page, name)).toBe(1);
    evidenceJson("company-remount.json", {
      requests: keys.length,
      operation_keys: keys,
      restored_completion: true,
      persisted_companies: 1,
    });
  } finally {
    release();
  }
});

test("a late committed company response after session revocation cannot revive its command", async ({
  page,
}) => {
  const signed = await companyRepairLogin(page);
  const name = "SYNTHETIC revoked company " + randomUUID();
  let committed!: () => void;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    committed = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    fixture.api_origin + "/staff/v1/companies",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      committed();
      await held;
      try {
        await route.fulfill({ response });
      } catch {
        /* Session cancellation may end this request. */
      }
    },
  );
  try {
    await page
      .getByRole("button", { name: "Thêm công ty", exact: true })
      .click();
    await page.getByLabel("Tên công ty", { exact: true }).fill(name);
    await page
      .getByRole("button", { name: "Lưu công ty", exact: true })
      .click();
    await ready;
    const revoked = await page.request.post(
      fixture.api_origin + "/auth/v1/logout",
      {
        headers: { Authorization: `Bearer ${signed.token}` },
      },
    );
    expect(revoked.status()).toBe(200);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await expect(
      page.getByRole("button", { name: "Đăng nhập", exact: true }),
    ).toBeVisible();
    release();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByLabel("Tên đăng nhập", { exact: true }).fill(fixture.login);
    await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    // The ended session cleared the address, so the new one starts on Tổng quan.
    await page
      .getByRole("navigation", { name: "Điều hướng chính" })
      .getByRole("button", { name: "Công ty", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Thêm công ty", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Chưa xác nhận kết quả lưu", { exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Thêm công ty", exact: true })
      .click();
    await expect(page.getByLabel("Tên công ty", { exact: true })).toHaveValue(
      "",
    );
    await page.getByRole("button", { name: "Đóng", exact: true }).click();
    expect(await matchingCompanies(page, name)).toBe(1);
    evidenceJson("company-revoked-session.json", {
      session_revocation_status: revoked.status(),
      old_command_absent: true,
    });
  } finally {
    release();
  }
});

test("company revision conflict retains the draft and supports deliberate reapplication", async ({
  page,
}) => {
  const signed = await companyRepairLogin(page);
  const name = "SYNTHETIC company conflict " + randomUUID();
  const headers = {
    Authorization: `Bearer ${signed.token}`,
    "Idempotency-Key": randomUUID(),
  };
  const created = await page.request.post(
    fixture.api_origin + "/staff/v1/companies",
    { headers, data: { name } },
  );
  expect(created.status()).toBe(201);
  const initial = (await created.json()) as {
    company: { id: string; revision: number };
  };
  const url = fixture.api_origin + "/staff/v1/companies/" + initial.company.id;
  await page.goto("/#companies/" + initial.company.id);
  await page.getByRole("button", { name: "Sửa công ty", exact: true }).click();
  const draftName = name + " draft";
  const serverName = name + " server";
  await page.getByLabel("Tên công ty", { exact: true }).fill(draftName);
  let conflictSeen = false;
  let conflictRead = false;
  let allowAllReads = false;
  let releaseReads!: () => void;
  const heldReads = new Promise<void>((resolve) => {
    releaseReads = resolve;
  });
  const writes: { key: string; revision: number; status: number }[] = [];
  await page.route(url + "*", async (route) => {
    if (new URL(route.request().url()).pathname !== new URL(url).pathname)
      return route.continue();
    if (route.request().method() === "GET") {
      // Hold periodic rights reads so they cannot mask a broken command-specific
      // conflict refresh. The first read after409 is the active catch path.
      if (!allowAllReads && (!conflictSeen || conflictRead)) await heldReads;
      else if (!allowAllReads) conflictRead = true;
      await route.continue();
      return;
    }
    if (route.request().method() !== "POST") return route.continue();
    if (writes.length === 0) {
      const concurrent = await page.request.post(url, {
        headers: {
          Authorization: `Bearer ${fixture.admin_token}`,
          "Idempotency-Key": randomUUID(),
        },
        data: {
          expected_revision: initial.company.revision,
          name: serverName,
        },
      });
      expect(concurrent.status()).toBe(200);
    }
    const response = await route.fetch();
    const body = route.request().postDataJSON() as {
      expected_revision: number;
    };
    writes.push({
      key: route.request().headers()["idempotency-key"] ?? "",
      revision: body.expected_revision,
      status: response.status(),
    });
    if (response.status() === 409) conflictSeen = true;
    await route.fulfill({ response });
  });
  try {
    const rejected = page.waitForResponse(
      (response) =>
        response.url() === url && response.request().method() === "POST",
    );
    const refreshed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === new URL(url).pathname &&
        response.request().method() === "GET",
    );
    await page
      .getByRole("button", { name: "Lưu công ty", exact: true })
      .click();
    expect((await rejected).status()).toBe(409);
    const currentResponse = await refreshed;
    expect(currentResponse.status()).toBe(200);
    const current = (await currentResponse.json()) as {
      name: string;
      revision: number;
    };
    expect(current.name).toBe(serverName);
    expect(current.revision).toBe(initial.company.revision + 1);
    evidenceJson("company-conflict-observation.json", {
      writes,
      current,
      draft: await page.getByLabel("Tên công ty", { exact: true }).inputValue(),
    });
    await expect(
      page.getByRole("region", { name: "So sánh thay đổi" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "So sánh thay đổi" })
        .getByText(serverName, { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Tên công ty", { exact: true })).toHaveValue(
      draftName,
    );
    expect(conflictRead).toBe(true);
    allowAllReads = true;
    releaseReads();
    await page
      .getByRole("button", { name: "Áp dụng bản sửa của tôi", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const readback = await page.request.get(url, {
      headers: { Authorization: `Bearer ${fixture.admin_token}` },
      params: {},
    });
    expect(readback.status()).toBe(200);
    const stored = (await readback.json()) as {
      name: string;
      revision: number;
    };
    expect(stored.name).toBe(draftName);
    expect(stored.revision).toBe(initial.company.revision + 2);
    expect(writes.map((write) => write.status)).toEqual([409, 200]);
    expect(writes.map((write) => write.revision)).toEqual([
      initial.company.revision,
      initial.company.revision + 1,
    ]);
    expect(writes[0]?.key).not.toBe("");
    expect(writes[1]?.key).not.toBe(writes[0]?.key);
    evidenceJson("company-revision-conflict.json", {
      writes,
      command_specific_conflict_read: conflictRead,
      readback_status: readback.status(),
      stored,
    });
  } finally {
    allowAllReads = true;
    releaseReads();
    const close = page.getByRole("button", { name: "Đóng", exact: true });
    if ((await close.count()) && (await close.isEnabled())) await close.click();
  }
});

test.beforeEach(async ({ request }) => {
  // Separate synthetic identities avoid coupling cases through the unchanged
  // per-account login-attempt/session limits. Real login/rights checks still run.
  fixture.login = "synthetic-rubric-" + randomUUID();
  const created = await request.post(fixture.api_origin + "/staff/v1/users", {
    headers: {
      Authorization: `Bearer ${fixture.admin_token}`,
      "Idempotency-Key": randomUUID(),
    },
    data: {
      login_name: fixture.login,
      password: fixture.password,
      role: "recruiter",
    },
  });
  expect(created.status()).toBe(200);
  const identity = (await created.json()) as { user_id: string };
  expect(identity.user_id).not.toBe("");
});

test.afterEach(async ({ page }) => {
  const logout = page.getByRole("button", { name: "Đăng xuất", exact: true });
  if (await logout.count()) {
    const closed = page.waitForResponse((reply) =>
      reply.url().endsWith("/auth/v1/logout"),
    );
    await logout.click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Đăng xuất", exact: true })
      .click();
    expect((await closed).status()).toBe(200);
  }
});

test("real keyboard position and attributed JD authoring with saved readback", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  const title = "SYNTHETIC QA " + randomUUID();
  await createPositionByApi(page, title);
  const workspace = await openPositionWorkspace(page);
  await selectPosition(workspace, title);
  await workspace.getByRole("tab", { name: "Mô tả", exact: true }).click();
  await workspace.getByLabel("Nội dung JD", { exact: true }).focus();
  await page.keyboard.type(
    "SYNTHETIC kiểm thử phần mềm: kế hoạch kiểm thử, phân tích lỗi và bằng chứng thực hành.",
  );
  await workspace.locator('[data-fold="jd-advanced"]').click();
  await workspace
    .getByLabel("Nguồn JD", { exact: true })
    .fill("SYNTHETIC staff-authored job requirements");
  await workspace
    .getByLabel("Tính số năm kinh nghiệm đến ngày", { exact: true })
    .fill("2026-10-20");
  const committed = page.waitForResponse(
    (response) =>
      response.url().endsWith("/jd-versions") &&
      response.request().method() === "POST",
  );
  await workspace
    .getByRole("button", { name: "Duyệt JD mới", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  const response = await committed;
  expect(response.status()).toBe(201);
  const saved = (await response.json()) as {
    jd: { id: string; status: string; reference_date: string };
    position: { id: string; readiness: { total_out_of_5: null } };
  };
  expect(saved.jd.status).toBe("approved");
  expect(saved.jd.reference_date).toBe("2026-10-20");
  expect(saved.position.readiness.total_out_of_5).toBeNull();
  await workspace.getByText("JD đã lưu và lịch sử", { exact: true }).click();
  await expect(
    workspace.getByRole("heading", {
      name: "JD 1: đã duyệt (đang dùng)",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    workspace.locator("pre").filter({
      hasText:
        "SYNTHETIC kiểm thử phần mềm: kế hoạch kiểm thử, phân tích lỗi và bằng chứng thực hành.",
    }),
  ).toBeVisible();
  await page.screenshot({
    path: evidenceScratch("phase10-position-jd-1280.png"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

for (const job of [
  {
    viewport: { width: 1280, height: 800 },
    name: "SYNTHETIC Quality assurance",
    jd: "Kiểm thử yêu cầu, thiết kế ca kiểm thử và phân tích lỗi.",
    criteria: [
      {
        title: "Thiết kế ca kiểm thử",
        inputWeight: "70,25",
        weight: "70.25",
        description:
          "Thiết kế ca kiểm thử từ yêu cầu sản phẩm và rủi ro đã ghi nhận.",
      },
      {
        title: "Phân tích lỗi",
        inputWeight: "29.75",
        weight: "29.75",
        description:
          "Phân tích nguyên nhân lỗi bằng log và kịch bản tái hiện có bằng chứng.",
      },
    ],
    cutoffs: { review: "2,25", hire: "3,75" },
    boundaries: ["1", "2.25", "3.75", "5"],
  },
  {
    viewport: { width: 1024, height: 768 },
    name: "SYNTHETIC Accounting",
    jd: "Đối chiếu sổ cái, bút toán và hồ sơ kiểm soát kế toán.",
    criteria: [
      {
        title: "Rà soát sổ cái",
        inputWeight: "35.5",
        weight: "35.5",
        description:
          "Rà soát bút toán và chỉ rõ tài liệu gốc làm căn cứ ghi sổ.",
      },
      {
        title: "Đối chiếu kế toán",
        inputWeight: "64.5",
        weight: "64.5",
        description:
          "Đối chiếu chênh lệch số dư, truy nguyên chứng từ và nêu giới hạn bằng chứng.",
      },
    ],
    cutoffs: { review: "2,8", hire: "4,1" },
    boundaries: ["1", "2.8", "4.1", "5"],
  },
] as const) {
  test(`staff-authored rubric and policy ${job.name} at ${String(job.viewport.width)}`, async ({
    page,
  }) => {
    await page.setViewportSize(job.viewport);
    const title = job.name + " " + randomUUID();
    await createPositionByApi(page, title);
    const workspace = await openPositionWorkspace(page);
    await selectPosition(workspace, title);
    await workspace.getByRole("tab", { name: "Mô tả", exact: true }).click();
    await workspace.getByLabel("Nội dung JD", { exact: true }).fill(job.jd);
    await workspace.locator('[data-fold="jd-advanced"]').click();
    await workspace
      .getByLabel("Nguồn JD", { exact: true })
      .fill("SYNTHETIC authored requirement document");
    const jdResponse = page.waitForResponse(
      (reply) =>
        reply.url().endsWith("/jd-versions") &&
        reply.request().method() === "POST",
    );
    await workspace
      .getByRole("button", { name: "Duyệt JD mới", exact: true })
      .click();
    const jdReply = await jdResponse;
    expect(jdReply.status()).toBe(201);
    const savedJD = (await jdReply.json()) as {
      jd: { id: string; version: number };
    };
    await workspace.getByRole("tab", { name: "Tiêu chí", exact: true }).click();
    const sourcesFold = workspace.locator('[data-fold="position-sources"]');
    await sourcesFold.click();
    const sourcesSection = workspace.getByRole("region", {
      name: "Nguồn tham khảo của vị trí",
      exact: true,
    });
    await sourcesSection
      .getByLabel("Tên nguồn", { exact: true })
      .fill(job.name + " source");
    await sourcesSection
      .getByLabel("Nội dung nguồn", { exact: true })
      .fill("SYNTHETIC domain reference: " + job.jd);
    await sourcesSection
      .getByLabel("Xuất xứ nguồn", { exact: true })
      .fill("SYNTHETIC staff-owned job evidence requirements");
    await sourcesSection
      .getByLabel("Giấy phép / quyền sử dụng", { exact: true })
      .fill("SYNTHETIC fixture; local test use only");
    const sourceResponse = page.waitForResponse(
      (reply) =>
        reply.url().endsWith("/job-source-versions") &&
        reply.request().method() === "POST",
    );
    const heldSource = await holdActualWrite(page, "**/job-source-versions");
    await sourcesSection
      .getByRole("button", { name: "Duyệt nguồn mới", exact: true })
      .click();
    await heldSource.ready;
    try {
      await remountWhilePending(page, workspace);
    } finally {
      heldSource.release();
    }
    const sourceReply = await sourceResponse;
    expect(sourceReply.status()).toBe(201);
    await expect(
      workspace.getByText("Đã duyệt nguồn.", { exact: true }),
    ).toBeVisible();
    await expect(
      workspace.getByRole("button", {
        name: "Kiểm tra lại thao tác",
        exact: true,
      }),
    ).toHaveCount(0);
    await workspace.getByRole("tab", { name: "Tiêu chí", exact: true }).click();
    await workspace.locator('[data-fold="position-sources"]').click();
    await expect(
      workspace
        .getByRole("region", {
          name: "Nguồn tham khảo của vị trí",
          exact: true,
        })
        .getByLabel("Tên nguồn", { exact: true }),
    ).toHaveValue(job.name + " source");
    await expect(
      workspace.getByRole("group", {
        name: "Phiên bản nguồn mới",
        exact: true,
      }),
    ).toBeVisible();
    await workspace.locator('[data-fold="position-sources"]').click();
    await workspace
      .getByRole("button", { name: "Tự soạn, không dùng AI", exact: true })
      .click();
    await expect(
      workspace.getByLabel("Tên bộ tiêu chí", { exact: true }),
    ).toHaveValue(`Bộ tiêu chí ${title}`);
    await expect(
      workspace.getByText(
        `Theo JD bản ${String(savedJD.jd.version)} (đang dùng)`,
        { exact: true },
      ),
    ).toBeVisible();
    await workspace
      .getByLabel("Tên bộ tiêu chí", { exact: true })
      .fill(job.name + " rubric");
    await workspace
      .getByRole("button", { name: "Nhập trọng số cụ thể", exact: true })
      .click();
    for (const criterion of job.criteria) {
      await workspace
        .getByRole("button", { name: "Thêm tiêu chí", exact: true })
        .click();
      await workspace
        .getByRole("group", { name: "Tiêu chí chưa đặt tên", exact: true })
        .getByLabel("Tên tiêu chí", { exact: true })
        .fill(criterion.title);
      const editor = workspace.getByRole("group", {
        name: criterion.title,
        exact: true,
      });
      await editor
        .getByLabel("Trọng số (%)", { exact: true })
        .fill(criterion.inputWeight);
      await editor
        .getByLabel("Yêu cầu công việc", { exact: true })
        .fill(criterion.description);
      await expect(
        editor.getByLabel("Trọng số (%)", { exact: true }),
      ).toHaveValue(criterion.weight);
      await editor
        .getByLabel("Tìm bằng chứng ở đâu trong CV", { exact: true })
        .fill(
          "Cần trích công việc, tài liệu và phần thực hành trực tiếp; thiếu thông tin giữ Unknown.",
        );
      for (const level of [1, 2, 3, 4, 5])
        await editor
          .getByLabel(`Mô tả mức ${String(level)}`, { exact: true })
          .fill(
            `${criterion.title}: mức ${String(level)}, minh chứng thực hành và phạm vi trách nhiệm ${String(level)} theo JD.`,
          );
    }
    await workspace
      .getByRole("button", { name: "Đổi ngưỡng", exact: true })
      .click();
    await workspace
      .getByLabel("Từ điểm này là Xem xét", { exact: true })
      .fill(job.cutoffs.review);
    await workspace
      .getByLabel("Từ điểm này là Tuyển", { exact: true })
      .fill(job.cutoffs.hire);
    await workspace
      .getByRole("combobox", {
        name: "Khi không đạt điều kiện bắt buộc",
        exact: true,
      })
      .click();
    await page
      .getByRole("option", { name: "Khuyến nghị xem xét", exact: true })
      .click();
    const draftResponse = page.waitForResponse(
      (reply) =>
        reply.url().endsWith("/rubric-definitions") &&
        reply.request().method() === "POST",
    );
    const heldRubric = await holdActualWrite(page, "**/rubric-definitions");
    await workspace
      .getByRole("button", { name: "Lưu nháp bộ tiêu chí", exact: true })
      .click();
    await heldRubric.ready;
    try {
      await remountWhilePending(page, workspace);
    } finally {
      heldRubric.release();
    }
    const draftReply = await draftResponse;
    expect(draftReply.status()).toBe(201);
    const draft = (await draftReply.json()) as {
      rubric: {
        id: string;
        version: number;
        status: string;
        quality: { weight_total: string; execution_ready: boolean };
        definition: { criteria: { key: string; weight: string }[] };
      };
    };
    expect(draft.rubric.status).toBe("draft");
    expect(draft.rubric.quality.weight_total).toBe("100");
    expect(draft.rubric.quality.execution_ready).toBe(false);
    const draftKeys = draft.rubric.definition.criteria.map(
      (criterion) => criterion.key,
    );
    expect(draftKeys).toHaveLength(job.criteria.length);
    expect(draftKeys.every((key) => /^[a-z][a-z0-9_]*$/u.test(key))).toBe(true);
    expect(
      draft.rubric.definition.criteria.map((criterion) => criterion.weight),
    ).toEqual(job.criteria.map((criterion) => criterion.weight));
    await expect(
      workspace.getByRole("status").filter({
        hasText: `Đã lưu nháp bộ tiêu chí bản ${String(draft.rubric.version)}. Bản nháp chưa dùng để chấm.`,
      }),
    ).toBeVisible();
    await expect(
      workspace.getByRole("button", {
        name: "Kiểm tra lại thao tác",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      workspace.getByRole("button", { name: "Áp dụng lại", exact: true }),
    ).toHaveCount(0);
    await workspace.getByRole("tab", { name: "Tiêu chí", exact: true }).click();
    const quality = workspace.getByRole("region", {
      name: "Kiểm tra chất lượng",
      exact: true,
    });
    await expect(quality.getByRole("checkbox")).toHaveCount(1);
    await quality
      .getByRole("checkbox", {
        name: `Tôi đã đọc và kiểm tra nội dung của ${String(job.criteria.length)} tiêu chí.`,
        exact: true,
      })
      .check();
    const approvedResponse = page.waitForResponse(
      (reply) =>
        reply.url().endsWith("/rubric-definitions") &&
        reply.request().method() === "POST",
    );
    await workspace
      .getByRole("button", { name: "Duyệt bộ tiêu chí mới", exact: true })
      .click();
    const approvedReply = await approvedResponse;
    expect(approvedReply.status()).toBe(201);
    const approved = (await approvedReply.json()) as {
      rubric: {
        previous_id: string;
        version: number;
        engine_binding_id: null;
        execution_state: string;
        reviewed_warnings: string[];
        quality: { approval_ready: boolean };
        definition: {
          criteria: { key: string; weight: string }[];
          policy: { intervals: { lower: string; upper: string }[] };
        };
      };
    };
    expect(approved.rubric.previous_id).toBe(draft.rubric.id);
    expect(approved.rubric.version).toBe(2);
    expect(approved.rubric.engine_binding_id).toBeNull();
    expect(approved.rubric.execution_state).toBe("unqualified");
    expect(approved.rubric.quality.approval_ready).toBe(true);
    expect([...approved.rubric.reviewed_warnings].sort()).toEqual(
      draftKeys.map((key) => `SEMANTIC_REVIEW:${key}`).sort(),
    );
    expect(
      approved.rubric.definition.criteria.map((criterion) => criterion.key),
    ).toEqual(draftKeys);
    expect(
      approved.rubric.definition.criteria.map((criterion) => criterion.weight),
    ).toEqual(job.criteria.map((criterion) => criterion.weight));
    expect(approved.rubric.definition.policy.intervals[0]?.upper).toBe(
      job.boundaries[1],
    );
    expect(approved.rubric.definition.policy.intervals[1]?.lower).toBe(
      job.boundaries[1],
    );
    expect(approved.rubric.definition.policy.intervals[1]?.upper).toBe(
      job.boundaries[2],
    );
    expect(approved.rubric.definition.policy.intervals[2]?.lower).toBe(
      job.boundaries[2],
    );
    await expect(
      workspace.getByText("Đã duyệt bộ tiêu chí bản 2.", { exact: true }),
    ).toBeVisible();
    await expect(
      workspace.getByRole("group", {
        name: "Bộ tiêu chí đánh giá",
        exact: true,
      }),
    ).toHaveCount(0);
    await workspace
      .getByText("Bộ tiêu chí đã lưu và lịch sử", { exact: true })
      .click();
    await expect(
      workspace.getByRole("heading", {
        name: job.name + " rubric, bản 2 (đã duyệt)",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      workspace.getByRole("heading", {
        name: job.name + " rubric",
        exact: true,
      }),
    ).toBeVisible();
    await page.screenshot({
      path: evidenceScratch(`phase10-rubric-${String(job.viewport.width)}.png`),
      fullPage: true,
    });
    await workspace
      .getByRole("heading", { name: title, exact: true })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: evidenceScratch(
        `phase10-viewport-${String(job.viewport.width)}.png`,
      ),
    });
    const savedPolicy = workspace.getByRole("region", {
      name: "Chính sách đã lưu của bộ tiêu chí 2",
      exact: true,
    });
    await savedPolicy.scrollIntoViewIfNeeded();
    await expect(
      savedPolicy.getByText("Chính sách khuyến nghị đã lưu", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: evidenceScratch(`phase10-policy-${String(job.viewport.width)}.png`),
    });
  });
}

type SavedPosition = { id: string; title: string; revision: number };
const positionsURL = `${fixture.api_origin}/staff/v1/companies/${fixture.company.id}/positions`;

async function createPositionByApi(
  page: Page,
  title: string,
): Promise<SavedPosition> {
  const created = await page.request.post(positionsURL, {
    headers: {
      Authorization: `Bearer ${fixture.admin_token}`,
      "Idempotency-Key": randomUUID(),
    },
    data: { title },
  });
  expect(created.status()).toBe(201);
  return ((await created.json()) as { position: SavedPosition }).position;
}

async function openPositionWorkspace(page: Page): Promise<Locator> {
  await page.goto("/#positions");
  await page.getByLabel("Tên đăng nhập", { exact: true }).fill(fixture.login);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await page
    .getByRole("link", { name: fixture.company.name, exact: true })
    .click();
  const workspace = page.getByRole("region", {
    name: "Vị trí và tiêu chí đánh giá",
    exact: true,
  });
  await expect(
    workspace.getByRole("button", { name: "Tạo vị trí", exact: true }),
  ).toBeVisible();
  await expect(
    workspace.getByRole("button", { name: "Tải lại vị trí", exact: true }),
  ).toBeEnabled();
  return workspace;
}

async function selectPosition(workspace: Locator, title: string) {
  await workspace
    .getByRole("searchbox", { name: "Tìm vị trí tuyển dụng", exact: true })
    .fill(title);
  await workspace.getByRole("button", { name: "Tìm", exact: true }).click();
  await workspace
    .getByRole("region", { name: "Danh sách vị trí", exact: true })
    .locator("button[aria-pressed]")
    .filter({ hasText: title })
    .click();
  await expect(
    workspace.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
}

async function holdActualWrite(page: Page, target: string) {
  let held = false;
  let release: () => void = () => {
    throw new Error("WRITE_DELAY_NOT_READY");
  };
  let observed: () => void = () => {
    throw new Error("WRITE_OBSERVATION_NOT_READY");
  };
  const ready = new Promise<void>((resolve) => {
    observed = resolve;
  });
  const delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  const keys: string[] = [];
  await page.route(target, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const key = route.request().headers()["idempotency-key"];
    if (!key) throw new Error("WRITE_KEY_MISSING");
    keys.push(key);
    if (held) return route.continue();
    held = true;
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    observed();
    await delay;
    await route.fulfill({ response });
  });
  return { ready, release, keys };
}

async function remountWhilePending(page: Page, workspace: Locator) {
  await page.getByRole("button", { name: "Đổi công ty", exact: true }).click();
  await expect(workspace).toHaveCount(0);
  await page
    .getByRole("link", { name: fixture.company.name, exact: true })
    .click();
  await expect(
    workspace.getByRole("button", {
      name: "Kiểm tra lại thao tác",
      exact: true,
    }),
  ).toBeVisible();
}

test("pending rename reconciles on the remounted detail and preserves unrelated JD text", async ({
  page,
}) => {
  const title = "SYNTHETIC remount rename " + randomUUID();
  const created = await createPositionByApi(page, title);
  const workspace = await openPositionWorkspace(page);
  await selectPosition(workspace, title);
  const revised = title + " saved";
  const jdDraft = "SYNTHETIC unrelated JD " + randomUUID();
  await workspace.getByLabel("Nội dung JD", { exact: true }).fill(jdDraft);
  await workspace.getByRole("button", { name: "Sửa tên", exact: true }).click();
  const renameDialog = page.getByRole("dialog", {
    name: "Đổi tên vị trí",
    exact: true,
  });
  await renameDialog
    .getByLabel("Tên vị trí để sửa", { exact: true })
    .fill(revised);
  const target = positionsURL + "/" + created.id;
  const held = await holdActualWrite(page, target);
  await renameDialog
    .getByRole("button", { name: "Lưu tên", exact: true })
    .click();
  await held.ready;
  try {
    await page.evaluate(() => {
      window.location.hash = "#positions";
    });
    await expect(workspace).toHaveCount(0);
    await page
      .getByRole("link", { name: fixture.company.name, exact: true })
      .click();
    await expect(
      workspace.getByRole("button", {
        name: "Kiểm tra lại thao tác",
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    held.release();
  }
  await expect(
    workspace.getByRole("button", {
      name: "Kiểm tra lại thao tác",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole("heading", { name: revised, exact: true }),
  ).toBeVisible();
  await expect(
    workspace.getByLabel("Nội dung JD", { exact: true }),
  ).toHaveValue(jdDraft);
  await expect(
    workspace.getByRole("button", { name: "Sửa tên", exact: true }),
  ).toBeEnabled();
  await expect(
    workspace.getByRole("button", { name: "Áp dụng lại", exact: true }),
  ).toHaveCount(0);
  const readback = await page.request.get(target, {
    headers: { Authorization: `Bearer ${fixture.admin_token}` },
    params: {},
  });
  expect(readback.status()).toBe(200);
  const saved = (await readback.json()) as SavedPosition;
  expect(saved.title).toBe(revised);
  expect(saved.revision).toBe(created.revision + 1);
  expect(held.keys).toHaveLength(1);
  await page.screenshot({
    path: evidenceScratch("phase10-remount-rename.png"),
  });
});

test("a late committed rename after logout cannot revive the previous session command", async ({
  page,
}) => {
  const title = "SYNTHETIC late committed rename " + randomUUID();
  const created = await createPositionByApi(page, title);
  const workspace = await openPositionWorkspace(page);
  await selectPosition(workspace, title);
  const revised = title + " saved";
  const target = positionsURL + "/" + created.id;
  const held = await holdActualWrite(page, target);
  await workspace.getByRole("button", { name: "Sửa tên", exact: true }).click();
  const renameDialog = page.getByRole("dialog", {
    name: "Đổi tên vị trí",
    exact: true,
  });
  await renameDialog
    .getByLabel("Tên vị trí để sửa", { exact: true })
    .fill(revised);
  await renameDialog
    .getByRole("button", { name: "Lưu tên", exact: true })
    .click();
  await held.ready;
  try {
    await page.evaluate(() => {
      window.location.hash = "#positions";
    });
    await expect(workspace).toHaveCount(0);
    const closed = page.waitForResponse((r) =>
      r.url().endsWith("/auth/v1/logout"),
    );
    await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Đăng xuất", exact: true })
      .click();
    expect((await closed).status()).toBe(200);
  } finally {
    held.release();
  }
  await expect(workspace).toHaveCount(0);
  const reopened = await openPositionWorkspace(page);
  await expect(
    reopened.getByRole("button", {
      name: "Kiểm tra lại thao tác",
      exact: true,
    }),
  ).toHaveCount(0);
  await selectPosition(reopened, revised);
  const readback = await page.request.get(target, {
    headers: { Authorization: `Bearer ${fixture.admin_token}` },
    params: {},
  });
  expect(readback.status()).toBe(200);
  const saved = (await readback.json()) as SavedPosition;
  expect(saved.title).toBe(revised);
  expect(saved.revision).toBe(created.revision + 1);
  expect(held.keys).toHaveLength(1);
});

for (const fault of ["offline-before-commit", "drop-after-commit"] as const) {
  test(`same-key recovery after ${fault} preserves one persisted rename`, async ({
    page,
  }) => {
    const title = "SYNTHETIC uncertain " + randomUUID();
    const created = await createPositionByApi(page, title);
    const target = positionsURL + "/" + created.id;
    const revised = title + " renamed";
    const workspace = await openPositionWorkspace(page);
    await selectPosition(workspace, title);
    const keys: string[] = [];
    let persisted: SavedPosition | undefined;
    await page.route(target, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const key = route.request().headers()["idempotency-key"];
      if (!key) throw new Error("ACTUAL_COMMAND_KEY_MISSING");
      keys.push(key);
      if (keys.length === 1) {
        if (fault === "drop-after-commit") {
          const response = await route.fetch();
          expect(response.status()).toBe(200);
          persisted = ((await response.json()) as { position: SavedPosition })
            .position;
        }
        // Narrow transport failure: no fabricated API body or database result.
        await route.abort("failed");
      } else {
        const response = await route.fetch();
        const body = (await response.json()) as {
          position: SavedPosition;
          replayed: boolean;
        };
        expect(response.status()).toBe(200);
        expect(body.replayed).toBe(fault === "drop-after-commit");
        if (persisted) expect(body.position).toEqual(persisted);
        persisted = body.position;
        await route.fulfill({ response });
      }
    });
    await workspace
      .getByRole("button", { name: "Sửa tên", exact: true })
      .click();
    const renameDialog = page.getByRole("dialog", {
      name: "Đổi tên vị trí",
      exact: true,
    });
    await renameDialog
      .getByLabel("Tên vị trí để sửa", { exact: true })
      .fill(revised);
    await renameDialog
      .getByRole("button", { name: "Lưu tên", exact: true })
      .click();
    await expect(
      renameDialog.getByRole("button", { name: "Đóng", exact: true }),
    ).toBeEnabled();
    await renameDialog
      .getByRole("button", { name: "Đóng", exact: true })
      .click();
    await expect(renameDialog).toHaveCount(0);
    await expect(
      workspace.getByRole("button", {
        name: "Kiểm tra lại thao tác",
        exact: true,
      }),
    ).toBeVisible();
    await remountWhilePending(page, workspace);
    await expect(
      workspace.getByRole("button", { name: "Sửa tên", exact: true }),
    ).toBeDisabled();
    await page.screenshot({ path: evidenceScratch(`phase10-${fault}.png`) });
    await workspace
      .getByRole("button", { name: "Kiểm tra lại thao tác", exact: true })
      .click();
    await expect(
      workspace.getByRole("button", {
        name: "Kiểm tra lại thao tác",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      workspace.getByRole("heading", { name: revised, exact: true }),
    ).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    const actual = await page.request.get(target, {
      params: {},
      headers: { Authorization: `Bearer ${fixture.admin_token}` },
    });
    expect(actual.status()).toBe(200);
    const saved = (await actual.json()) as SavedPosition;
    expect(saved).toEqual(persisted);
    expect(saved.title).toBe(revised);
    expect(saved.revision).toBe(created.revision + 1);
  });
}

test("real conflict retains unsaved content until reload and deliberate reapplication", async ({
  page,
}) => {
  const title = "SYNTHETIC conflict " + randomUUID();
  const created = await createPositionByApi(page, title);
  const workspace = await openPositionWorkspace(page);
  await selectPosition(workspace, title);
  const localTitle = "SYNTHETIC local edit " + randomUUID();
  await workspace.getByRole("button", { name: "Sửa tên", exact: true }).click();
  const renameDialog = page.getByRole("dialog", {
    name: "Đổi tên vị trí",
    exact: true,
  });
  await renameDialog
    .getByLabel("Tên vị trí để sửa", { exact: true })
    .fill(localTitle);
  const target = positionsURL + "/" + created.id;
  const external = await page.request.post(target, {
    headers: {
      Authorization: `Bearer ${fixture.admin_token}`,
      "Idempotency-Key": randomUUID(),
    },
    data: {
      expected_revision: created.revision,
      title: "SYNTHETIC concurrent edit",
    },
  });
  expect(external.status()).toBe(200);
  const conflictReply = page.waitForResponse(
    (reply) => reply.url() === target && reply.request().method() === "POST",
  );
  await renameDialog
    .getByRole("button", { name: "Lưu tên", exact: true })
    .click();
  expect((await conflictReply).status()).toBe(409);
  await expect(
    renameDialog.getByLabel("Tên vị trí để sửa", { exact: true }),
  ).toHaveValue(localTitle);
  await renameDialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(renameDialog).toHaveCount(0);
  await expect(
    workspace.getByText("Có nội dung chưa lưu.", { exact: true }),
  ).toBeVisible();
  await workspace
    .getByRole("button", { name: "Đọc bản mới", exact: true })
    .click();
  await expect(
    workspace.getByRole("heading", {
      name: "SYNTHETIC concurrent edit",
      exact: true,
    }),
  ).toBeVisible();
  await workspace
    .getByRole("button", { name: "Áp dụng lại", exact: true })
    .click();
  await workspace.getByRole("button", { name: "Sửa tên", exact: true }).click();
  await expect(
    renameDialog.getByLabel("Tên vị trí để sửa", { exact: true }),
  ).toHaveValue(localTitle);
  const appliedReply = page.waitForResponse(
    (reply) => reply.url() === target && reply.request().method() === "POST",
  );
  await renameDialog
    .getByRole("button", { name: "Lưu tên", exact: true })
    .click();
  expect((await appliedReply).status()).toBe(200);
  await expect(renameDialog).toHaveCount(0);
  await expect(
    workspace.getByRole("heading", { name: localTitle, exact: true }),
  ).toBeVisible();
  const readback = await page.request.get(target, {
    headers: { Authorization: `Bearer ${fixture.admin_token}` },
    params: {},
  });
  const saved = (await readback.json()) as SavedPosition;
  expect(saved.title).toBe(localTitle);
  expect(saved.revision).toBe(created.revision + 2);
  // Real backend validation on the existing JD DTO keeps the typed form visible.
  await workspace
    .getByLabel("Nội dung JD", { exact: true })
    .fill("SYNTHETIC retained draft");
  const invalid = page.waitForResponse(
    (reply) =>
      reply.url().endsWith("/jd-versions") &&
      reply.request().method() === "POST",
  );
  await workspace
    .getByRole("button", { name: "Duyệt JD mới", exact: true })
    .click();
  expect((await invalid).status()).toBe(422);
  await expect(
    workspace.getByLabel("Nội dung JD", { exact: true }),
  ).toHaveValue("SYNTHETIC retained draft");
  await page.screenshot({
    path: evidenceScratch("phase10-conflict-validation.png"),
  });
});

test("a late actual read after logout cannot revive protected position content", async ({
  page,
}) => {
  let heldRequest = false;
  let release: () => void = () => {
    throw new Error("DELAY_NOT_INSTALLED");
  };
  const delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  let observed: () => void = () => {
    throw new Error("OBSERVATION_NOT_INSTALLED");
  };
  const ready = new Promise<void>((resolve) => {
    observed = resolve;
  });
  let finished: () => void = () => {
    throw new Error("FINISH_NOT_INSTALLED");
  };
  const completion = new Promise<void>((resolve) => {
    finished = resolve;
  });
  await page.route(
    (url) => url.origin + url.pathname === positionsURL,
    async (route) => {
      if (route.request().method() !== "GET" || heldRequest)
        return route.continue();
      heldRequest = true;
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      observed();
      await delay;
      try {
        await route.fulfill({ response });
      } finally {
        finished();
      }
    },
  );
  // The list read is deliberately held; company navigation remains interactive.
  await page.goto("/#positions");
  await page.getByLabel("Tên đăng nhập", { exact: true }).fill(fixture.login);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await page
    .getByRole("link", { name: fixture.company.name, exact: true })
    .click();
  await ready;
  const loggedOut = page.waitForResponse((reply) =>
    reply.url().endsWith("/auth/v1/logout"),
  );
  await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Đăng xuất", exact: true })
    .click();
  expect((await loggedOut).status()).toBe(200);
  release();
  await completion;
  await expect(
    page.getByRole("button", { name: "Đăng nhập", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", {
      name: "Vị trí và tiêu chí đánh giá",
      exact: true,
    }),
  ).toHaveCount(0);
  await page.screenshot({
    path: evidenceScratch("phase10-stale-read-logout.png"),
  });
});

test("temporary authority outage retains a scoped draft and logout discards it", async ({
  page,
  context,
}) => {
  const title = "SYNTHETIC outage draft " + randomUUID();
  const created = await createPositionByApi(page, title);
  const workspace = await openPositionWorkspace(page);
  await selectPosition(workspace, title);
  const revised =
    "SYNTHETIC retained through actual network denial " + randomUUID();
  const jdDraft = "SYNTHETIC private unsaved JD " + randomUUID();
  await workspace.getByLabel("Nội dung JD", { exact: true }).fill(jdDraft);
  await workspace.getByRole("button", { name: "Sửa tên", exact: true }).click();
  const renameDialog = page.getByRole("dialog", {
    name: "Đổi tên vị trí",
    exact: true,
  });
  await renameDialog
    .getByLabel("Tên vị trí để sửa", { exact: true })
    .fill(revised);
  await renameDialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(renameDialog).toHaveCount(0);
  await context.setOffline(true);
  try {
    await expect(
      page.getByText("Kết nối gián đoạn", { exact: true }),
    ).toBeVisible({ timeout: test.info().timeout / 2 });
    await expect(
      page.getByRole("region", {
        name: "Vị trí và tiêu chí đánh giá",
        exact: true,
      }),
    ).toHaveCount(0);
    await page.screenshot({
      path: evidenceScratch("phase10-outage-rights-hidden.png"),
    });
  } finally {
    await context.setOffline(false);
  }
  await expect(
    workspace.getByLabel("Nội dung JD", { exact: true }),
  ).toHaveValue(jdDraft, { timeout: test.info().timeout / 2 });
  await expect(
    workspace.getByText("Có nội dung chưa lưu.", { exact: true }),
  ).toBeVisible();
  await workspace.getByRole("button", { name: "Sửa tên", exact: true }).click();
  await expect(
    renameDialog.getByLabel("Tên vị trí để sửa", { exact: true }),
  ).toHaveValue(revised);
  await page.screenshot({
    path: evidenceScratch("phase10-outage-draft-restored.png"),
  });
  const savedReply = page.waitForResponse(
    (reply) =>
      reply.url() === positionsURL + "/" + created.id &&
      reply.request().method() === "POST",
  );
  await renameDialog
    .getByRole("button", { name: "Lưu tên", exact: true })
    .click();
  expect((await savedReply).status()).toBe(200);
  await expect(renameDialog).toHaveCount(0);
  await expect(
    workspace.getByRole("heading", { name: revised, exact: true }),
  ).toBeVisible();
  const closed = page.waitForResponse((reply) =>
    reply.url().endsWith("/auth/v1/logout"),
  );
  await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Đăng xuất", exact: true })
    .click();
  expect((await closed).status()).toBe(200);
  const reopened = await openPositionWorkspace(page);
  await selectPosition(reopened, revised);
  await expect(reopened.getByLabel("Nội dung JD", { exact: true })).toHaveValue(
    "",
  );
  await reopened.getByRole("button", { name: "Sửa tên", exact: true }).click();
  await expect(
    renameDialog.getByLabel("Tên vị trí để sửa", { exact: true }),
  ).toHaveValue(revised);
  await renameDialog.getByRole("button", { name: "Đóng", exact: true }).click();
});

test("locked rubric form on conflict still lets staff open closed criteria and read disabled inputs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  const title = "SYNTHETIC rubric lock " + randomUUID();
  const created = await createPositionByApi(page, title);
  const jdEndpoint = `${positionsURL}/${created.id}/jd-versions`;
  const jd1Res = await page.request.post(jdEndpoint, {
    headers: {
      Authorization: `Bearer ${fixture.admin_token}`,
      "Idempotency-Key": randomUUID(),
    },
    data: {
      expected_revision: created.revision,
      previous_jd_id: null,
      content: "SYNTHETIC JD v1 for conflict lock test.",
      source: "SYNTHETIC",
      reference_date: null,
      status: "approved",
    },
  });
  expect(jd1Res.status()).toBe(201);
  const afterJd1 = (await jd1Res.json()) as {
    position: SavedPosition;
    jd: { id: string };
  };

  const workspace = await openPositionWorkspace(page);
  await selectPosition(workspace, title);
  await workspace.getByRole("tab", { name: "Tiêu chí", exact: true }).click();
  await workspace
    .getByRole("button", { name: "Tự soạn, không dùng AI", exact: true })
    .click();

  const form = workspace.getByRole("group", {
    name: "Bộ tiêu chí đánh giá",
    exact: true,
  });
  await form
    .getByRole("button", { name: "Nhập trọng số cụ thể", exact: true })
    .click();

  await form
    .getByRole("button", { name: "Thêm tiêu chí", exact: true })
    .click();
  await form
    .getByRole("group", { name: "Tiêu chí chưa đặt tên", exact: true })
    .getByLabel("Tên tiêu chí", { exact: true })
    .fill("Tiêu chí đầu tiên");
  const crit1 = form.getByRole("group", {
    name: "Tiêu chí đầu tiên",
    exact: true,
  });
  await crit1.getByLabel("Trọng số (%)", { exact: true }).fill("50");
  await crit1
    .getByLabel("Yêu cầu công việc", { exact: true })
    .fill("Nội dung tiêu chí đầu tiên cần đối chiếu.");
  await crit1
    .getByRole("checkbox", {
      name: "Dùng các khoảng thời lượng theo tháng",
      exact: true,
    })
    .check();

  await form
    .getByRole("button", { name: "Thêm tiêu chí", exact: true })
    .click();
  await form
    .getByRole("group", { name: "Tiêu chí chưa đặt tên", exact: true })
    .getByLabel("Tên tiêu chí", { exact: true })
    .fill("Tiêu chí thứ hai");
  const crit2 = form.getByRole("group", {
    name: "Tiêu chí thứ hai",
    exact: true,
  });
  await crit2.getByLabel("Trọng số (%)", { exact: true }).fill("50");
  await crit2
    .getByLabel("Yêu cầu công việc", { exact: true })
    .fill("Nội dung tiêu chí thứ hai cần đối chiếu.");

  const crit1Fold = form.getByRole("button", { name: /^Tiêu chí đầu tiên/ });
  await expect(crit1Fold).toHaveAttribute("aria-expanded", "false");

  const jd2Res = await page.request.post(jdEndpoint, {
    headers: {
      Authorization: `Bearer ${fixture.admin_token}`,
      "Idempotency-Key": randomUUID(),
    },
    data: {
      expected_revision: afterJd1.position.revision,
      previous_jd_id: afterJd1.jd.id,
      content: "SYNTHETIC JD v2 concurrent update.",
      source: "SYNTHETIC",
      reference_date: null,
      status: "approved",
    },
  });
  expect(jd2Res.status()).toBe(201);

  const conflictReply = page.waitForResponse(
    (reply) =>
      reply.url().endsWith("/rubric-definitions") &&
      reply.request().method() === "POST",
  );
  await workspace
    .getByRole("button", { name: "Lưu nháp bộ tiêu chí", exact: true })
    .click();
  expect((await conflictReply).status()).toBe(409);

  await expect(
    workspace.getByRole("button", { name: "Áp dụng lại", exact: true }),
  ).toBeVisible();
  await expect(
    form.getByLabel("Tên bộ tiêu chí", { exact: true }),
  ).toBeDisabled();

  const formAdvanced = form.locator('[data-fold="rubric-advanced"]');
  await expect(formAdvanced).toHaveAttribute("aria-expanded", "false");
  await formAdvanced.click();
  await expect(formAdvanced).toHaveAttribute("aria-expanded", "true");
  await expect(
    form.getByRole("combobox", { name: "JD được tham chiếu", exact: true }),
  ).toBeDisabled();

  await crit1Fold.click();
  await expect(crit1Fold).toHaveAttribute("aria-expanded", "true");
  await expect(crit1.getByLabel("Tên tiêu chí", { exact: true })).toHaveValue(
    "Tiêu chí đầu tiên",
  );
  await expect(
    crit1.getByLabel("Tên tiêu chí", { exact: true }),
  ).toBeDisabled();
  await expect(crit1.getByLabel("Trọng số (%)", { exact: true })).toHaveValue(
    "50",
  );
  await expect(
    crit1.getByLabel("Trọng số (%)", { exact: true }),
  ).toBeDisabled();
  await expect(
    crit1.getByLabel("Yêu cầu công việc", { exact: true }),
  ).toHaveValue("Nội dung tiêu chí đầu tiên cần đối chiếu.");
  await expect(
    crit1.getByLabel("Yêu cầu công việc", { exact: true }),
  ).toBeDisabled();
  await expect(
    crit1.getByLabel("Tìm bằng chứng ở đâu trong CV", { exact: true }),
  ).toBeDisabled();
  await expect(crit1.getByLabel("Mô tả mức 1", { exact: true })).toBeDisabled();
  await expect(
    crit1.getByLabel("Mức 1: từ … tháng", { exact: true }),
  ).toBeDisabled();
  await expect(
    crit1.getByLabel("Mức 1: đến dưới … tháng (trống là không giới hạn)", {
      exact: true,
    }),
  ).toBeDisabled();

  const crit1Advanced = crit1.locator('[data-fold="criterion-advanced"]');
  await expect(crit1Advanced).toHaveAttribute("aria-expanded", "true");
  await crit1Advanced.click();
  await expect(crit1Advanced).toHaveAttribute("aria-expanded", "false");
  await crit1Advanced.click();
  await expect(crit1Advanced).toHaveAttribute("aria-expanded", "true");

  expect(errors).toEqual([]);
});

test("C5: new position with approved JD to approved rubric without opening the Nguồn fold", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  const title = "SYNTHETIC C5 approved JD " + randomUUID();
  const created = await createPositionByApi(page, title);
  const jdRes = await page.request.post(
    `${positionsURL}/${created.id}/jd-versions`,
    {
      headers: {
        Authorization: `Bearer ${fixture.admin_token}`,
        "Idempotency-Key": randomUUID(),
      },
      data: {
        expected_revision: created.revision,
        previous_jd_id: null,
        content: "SYNTHETIC JD đã duyệt cho kiểm thử C5.",
        source: "SYNTHETIC khách hàng gửi qua email",
        reference_date: null,
        status: "approved",
      },
    },
  );
  expect(jdRes.status()).toBe(201);

  const workspace = await openPositionWorkspace(page);
  await selectPosition(workspace, title);
  await expect(
    workspace.getByRole("tab", { name: "Tiêu chí", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  const sourcesFold = workspace.locator('[data-fold="position-sources"]');
  await expect(sourcesFold).toHaveAttribute("aria-expanded", "false");

  const c5Button = workspace.getByRole("button", {
    name: "Dùng JD đã duyệt làm nguồn",
    exact: true,
  });
  await expect(c5Button).toBeVisible();
  const sourceReplyPromise = page.waitForResponse(
    (reply) =>
      reply.url().endsWith("/job-source-versions") &&
      reply.request().method() === "POST",
  );
  await c5Button.click();
  expect((await sourceReplyPromise).status()).toBe(201);
  await expect(c5Button).toHaveCount(0);

  await workspace
    .getByRole("button", { name: "Tự soạn, không dùng AI", exact: true })
    .click();
  await workspace
    .getByRole("button", { name: "Thêm tiêu chí", exact: true })
    .click();
  await workspace
    .getByRole("group", { name: "Tiêu chí chưa đặt tên", exact: true })
    .getByLabel("Tên tiêu chí", { exact: true })
    .fill("Phân tích nghiệp vụ");
  const editor = workspace.getByRole("group", {
    name: "Phân tích nghiệp vụ",
    exact: true,
  });
  await editor
    .getByLabel("Yêu cầu công việc", { exact: true })
    .fill("Phân tích yêu cầu nghiệp vụ và đối chiếu tài liệu.");
  for (const level of [1, 2, 3, 4, 5]) {
    await editor
      .getByLabel(`Mô tả mức ${String(level)}`, { exact: true })
      .fill(`Phân tích nghiệp vụ mức ${String(level)} có minh chứng cụ thể.`);
  }

  const draftResp = page.waitForResponse(
    (reply) =>
      reply.url().endsWith("/rubric-definitions") &&
      reply.request().method() === "POST",
  );
  await workspace
    .getByRole("button", { name: "Lưu nháp bộ tiêu chí", exact: true })
    .click();
  expect((await draftResp).status()).toBe(201);

  const quality = workspace.getByRole("region", {
    name: "Kiểm tra chất lượng",
    exact: true,
  });
  await quality
    .getByRole("checkbox", {
      name: "Tôi đã đọc và kiểm tra nội dung của 1 tiêu chí.",
      exact: true,
    })
    .check();

  const approveResp = page.waitForResponse(
    (reply) =>
      reply.url().endsWith("/rubric-definitions") &&
      reply.request().method() === "POST",
  );
  await workspace
    .getByRole("button", { name: "Duyệt bộ tiêu chí mới", exact: true })
    .click();
  expect((await approveResp).status()).toBe(201);
  await expect(
    workspace.getByText("Đã duyệt bộ tiêu chí bản 2.", { exact: true }),
  ).toBeVisible();
  await expect(sourcesFold).toHaveAttribute("aria-expanded", "false");
  expect(errors).toEqual([]);
});

test("tabbing through the five level descriptions keeps each focused field above the sticky rubric bar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  const title = "SYNTHETIC sticky scroll " + randomUUID();
  const created = await createPositionByApi(page, title);
  const jdRes = await page.request.post(
    `${positionsURL}/${created.id}/jd-versions`,
    {
      headers: {
        Authorization: `Bearer ${fixture.admin_token}`,
        "Idempotency-Key": randomUUID(),
      },
      data: {
        expected_revision: created.revision,
        previous_jd_id: null,
        content: "SYNTHETIC JD for sticky rubric bar focus scrolling.",
        source: "SYNTHETIC",
        reference_date: null,
        status: "approved",
      },
    },
  );
  expect(jdRes.status()).toBe(201);

  const workspace = await openPositionWorkspace(page);
  await selectPosition(workspace, title);
  await workspace
    .getByRole("button", { name: "Tự soạn, không dùng AI", exact: true })
    .click();
  const form = workspace.getByRole("group", {
    name: "Bộ tiêu chí đánh giá",
    exact: true,
  });
  await form
    .getByRole("button", { name: "Thêm tiêu chí", exact: true })
    .click();

  const stickyBar = workspace
    .locator("div.sticky")
    .filter({
      has: workspace.getByRole("button", {
        name: "Lưu nháp bộ tiêu chí",
        exact: true,
      }),
    })
    .first();
  await expect(stickyBar).toBeVisible();

  await form
    .getByLabel("Tìm bằng chứng ở đâu trong CV", { exact: true })
    .focus();
  for (const level of [1, 2, 3, 4, 5]) {
    await page.keyboard.press("Tab");
    const field = form.getByLabel(`Mô tả mức ${String(level)}`, {
      exact: true,
    });
    await expect(field).toBeFocused();
    const fieldBottom = await field.evaluate(
      (el) => el.getBoundingClientRect().bottom,
    );
    const barTop = await stickyBar.evaluate(
      (el) => el.getBoundingClientRect().top,
    );
    expect(fieldBottom).toBeLessThanOrEqual(barTop + 1);
  }
  expect(errors).toEqual([]);
});
