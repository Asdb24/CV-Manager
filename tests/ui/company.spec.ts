import {
  evidencePrivatePath,
  evidenceScratch,
} from "../../scripts/evidence.mjs";
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Company, CompanyCommand } from "@cv/api-client/company";

const directory = evidencePrivatePath(
  path.dirname(process.env["APP_CONFIG_FILE"] ?? ""),
);
if (!process.env["APP_CONFIG_FILE"])
  throw new Error("EXPLICIT_COMPANY_FIXTURE_REQUIRED");
const fixture = JSON.parse(
  readFileSync(path.join(directory, "private.json"), "utf8"),
) as {
  recruiter_login: string;
  password: string;
  token: string;
  api_origin: string;
  recruiter: string;
};
test.beforeEach(async () => {
  fixture.recruiter_login = `synthetic-ui-${randomUUID()}`;
  const headers = {
    Authorization: `Bearer ${fixture.token}`,
    "Content-Type": "application/json",
    "Idempotency-Key": randomUUID(),
  };
  const created = await fetch(`${fixture.api_origin}/staff/v1/users`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      login_name: fixture.recruiter_login,
      password: fixture.password,
      role: "recruiter",
    }),
  });
  expect(created.status).toBe(200);
  fixture.recruiter = ((await created.json()) as { user_id: string }).user_id;
});
async function operator(action: string, values: Record<string, string> = {}) {
  const id = randomUUID();
  const request = path.join(directory, `${id}.company-command.json`);
  const pending = request + ".pending";
  const result = path.join(directory, `${id}.company-result.json`);
  writeFileSync(
    pending,
    JSON.stringify({ id, action, user_id: fixture.recruiter, ...values }),
    { flag: "wx" },
  );
  renameSync(pending, request);
  await expect.poll(() => existsSync(result)).toBe(true);
  const reply = JSON.parse(readFileSync(result, "utf8")) as {
    id: string;
    status?: number;
    body?: Company;
    count?: number;
  };
  expect(reply.id).toBe(id);
  return reply;
}
async function login(page: Page) {
  await page.goto("/#companies");
  await page
    .getByLabel("Tên đăng nhập", { exact: true })
    .fill(fixture.recruiter_login);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  const authenticated = page.waitForResponse(
    (reply) =>
      reply.url() === `${fixture.api_origin}/auth/v1/login` &&
      reply.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  const authResponse = await authenticated;
  expect(authResponse.status(), "actual login HTTP status").toBe(200);
  await expect(
    page.getByRole("button", { name: "Thêm công ty", exact: true }),
  ).toBeVisible();
}
async function close(page: Page) {
  if (page.isClosed()) return;
  await page.keyboard.press("Escape");
  const button = page.getByRole("button", { name: "Đăng xuất", exact: true });
  if (await button.isVisible()) {
    const closed = page.waitForResponse(
      (reply) =>
        reply.url() === `${fixture.api_origin}/auth/v1/logout` &&
        reply.request().method() === "POST",
    );
    await button.click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Đăng xuất", exact: true })
      .click();
    expect((await closed).status()).toBe(200);
  }
}
async function apiCreate(name: string) {
  const response = await fetch(`${fixture.api_origin}/staff/v1/companies`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${fixture.token}`,
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify({ name }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as CompanyCommand).company;
}
for (const [width, height] of [
  [1280, 800],
  [1024, 768],
] as const) {
  test(`real workflow ${String(width)}x${String(height)}: keyboard, backend errors, CRUD, conflict and history`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const name = `SYNTHETIC UI ${randomUUID()}`;
    try {
      await login(page);
      const firstRowLink = page.locator(".company-table tbody tr a").first();
      await expect(firstRowLink).toBeVisible();
      const firstCompanyName = (
        (await firstRowLink.textContent()) ?? ""
      ).trim();
      const previousPage = page.getByRole("button", {
        name: "Trang trước",
        exact: true,
      });
      await expect(previousPage).toBeDisabled();
      await page
        .getByRole("button", { name: "Trang tiếp", exact: true })
        .click();
      await expect(previousPage).toBeEnabled();
      await previousPage.click();
      await expect(firstRowLink).toHaveText(firstCompanyName);
      await expect(previousPage).toBeDisabled();
      await page
        .getByRole("button", { name: "Trang tiếp", exact: true })
        .click();
      const add = page.getByRole("button", {
        name: "Thêm công ty",
        exact: true,
      });
      const firstPage = page.getByRole("button", {
        name: "Về trang đầu",
        exact: true,
      });
      const list = (url: URL) =>
        url.origin === fixture.api_origin &&
        url.pathname === "/staff/v1/companies" &&
        !url.searchParams.has("after");
      const release = Promise.withResolvers<undefined>();
      const loaded = Promise.withResolvers<number>();
      await page.route(list, async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const response = await route.fetch();
        loaded.resolve(response.status());
        await release.promise;
        await route.fulfill({ response });
      });
      try {
        await firstPage.click();
        expect(await loaded.promise).toBe(200);
        await expect(add).toBeDisabled();
      } finally {
        release.resolve(undefined);
        await page.unrouteAll({ behavior: "wait" });
      }
      await expect(firstPage).toBeDisabled();
      await expect(add).toBeEnabled();
      await add.press("Enter");
      await expect(
        page.getByLabel("Tên công ty", { exact: true }),
      ).toBeFocused();
      await page.keyboard.type(name);
      await page.keyboard.press("Tab");
      await expect(
        page.getByLabel("Văn phòng / địa điểm", { exact: true }),
      ).toBeFocused();
      await page.keyboard.type("SYNTHETIC Hà Nội");
      await page.keyboard.press("Tab");
      await page.keyboard.type("a..b@example.invalid");
      await page.keyboard.press("Tab");
      await page.keyboard.type("+84 00 123");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(
        page.getByRole("button", { name: "Lưu công ty", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(
        page.getByLabel("Email liên hệ", { exact: true }),
      ).toHaveAttribute("aria-invalid", "true");
      await page.getByLabel("Email liên hệ", { exact: true }).focus();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("initial@synthetic.example.invalid");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(
        page.getByText("Đã tạo công ty.", { exact: true }),
      ).toBeVisible();
      const id = decodeURIComponent(
        new URL(page.url()).hash.slice("#companies/".length),
      );
      const read = await operator("read-back", { company_id: id });
      expect(read.status).toBe(200);
      expect(read.body?.name).toBe(name);
      expect(read.body?.revision).toBe(1);
      await expect(page.getByRole("article")).toContainText(
        "initial@synthetic.example.invalid",
      );
      await page
        .getByRole("button", { name: "Sửa công ty", exact: true })
        .click();
      await page
        .getByLabel("Email liên hệ", { exact: true })
        .fill("my-edit@synthetic.example.invalid");
      await operator("edit-contact", {
        company_id: id,
        email: "other-staff@synthetic.example.invalid",
      });
      // The open form learns of the newer revision on the refresh that focus starts.
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(
        page.getByRole("region", { name: "So sánh thay đổi" }),
      ).toContainText("other-staff@synthetic.example.invalid");
      await page
        .getByRole("button", { name: "Tải lại bản mới", exact: true })
        .click();
      await expect(
        page.getByLabel("Email liên hệ", { exact: true }),
      ).toHaveValue("other-staff@synthetic.example.invalid");
      await page
        .getByLabel("Email liên hệ", { exact: true })
        .fill("deliberate@synthetic.example.invalid");
      await operator("edit-contact", {
        company_id: id,
        email: "other-again@synthetic.example.invalid",
      });
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(
        page.getByRole("button", {
          name: "Áp dụng bản sửa của tôi",
          exact: true,
        }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Áp dụng bản sửa của tôi", exact: true })
        .click();
      await expect(
        page.getByText("Đã cập nhật công ty.", { exact: true }),
      ).toBeVisible();
      expect(
        (await operator("read-back", { company_id: id })).body?.contact_email,
      ).toBe("deliberate@synthetic.example.invalid");
      await page
        .getByRole("button", { name: "Lưu trữ công ty", exact: true })
        .click();
      await page.getByRole("button", { name: "Lưu trữ", exact: true }).click();
      await expect(
        page.getByText("Đã lưu trữ công ty.", { exact: true }),
      ).toBeVisible();
      await close(page);
      await page.reload();
      await page
        .getByLabel("Tên đăng nhập", { exact: true })
        .fill(fixture.recruiter_login);
      await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
      await page
        .getByRole("button", { name: "Đăng nhập", exact: true })
        .click();
      // Signing out clears the address, so the new session starts on Tổng quan.
      await page.goto(`/#companies/${id}`);
      const saved = page.getByRole("article", {
        name: "Thông tin công ty đã lưu",
      });
      await expect(saved).toContainText(name);
      await expect(saved).toContainText("Đã lưu trữ");
      expect(
        (await operator("read-back", { company_id: id })).body?.archived_at,
      ).toBeTruthy();
      await page.screenshot({
        path: evidenceScratch(
          `company-${String(width)}x${String(height)}-history.png`,
        ),
        fullPage: true,
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await close(page);
    }
  });
}

test("real dependencies: archive guard, duplicate pending, lost committed reply and same-key retry", async ({
  page,
}) => {
  const record = await apiCreate(`SYNTHETIC guard ${randomUUID()}`);
  try {
    await login(page);
    await page.goto(`/#companies/${record.id}`);
    await expect(page.getByRole("article")).toContainText(record.name);
    await operator("position-lock", { company_id: record.id });
    await page
      .getByRole("button", { name: "Lưu trữ công ty", exact: true })
      .click();
    const archiveDialog = page.getByRole("dialog", {
      name: "Lưu trữ công ty",
      exact: true,
    });
    await archiveDialog
      .getByRole("button", { name: "Lưu trữ", exact: true })
      .click();
    await expect(archiveDialog.getByRole("alert")).toContainText(
      "Công ty còn vị trí đang hoạt động",
    );
    await expect(
      archiveDialog.getByRole("button", { name: "Đóng", exact: true }),
    ).toBeEnabled();
    expect(
      (await operator("read-back", { company_id: record.id })).body
        ?.archived_at,
    ).toBeNull();
    await page.keyboard.press("Escape");
    await expect(archiveDialog).toHaveCount(0);
    await page
      .getByRole("button", { name: "Sửa công ty", exact: true })
      .click();
    await page
      .getByLabel("Email liên hệ", { exact: true })
      .fill("retry@synthetic.example.invalid");
    const keys: string[] = [];
    let intercepted = false;
    let releaseFirst: (() => void) | undefined;
    let firstCommitted: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const committed = new Promise<void>((resolve) => {
      firstCommitted = resolve;
    });
    await page.route(
      `${fixture.api_origin}/staff/v1/companies/${record.id}`,
      async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        keys.push(route.request().headers()["idempotency-key"] ?? "");
        const response = await route.fetch();
        if (!intercepted) {
          intercepted = true;
          firstCommitted?.();
          await held;
          await route.abort("connectionreset");
        } else await route.fulfill({ response });
      },
    );
    await page
      .getByRole("button", { name: "Lưu công ty", exact: true })
      .click();
    await committed;
    const saving = page.getByRole("button", { name: "Đang lưu…", exact: true });
    await expect(saving).toBeDisabled();
    await page
      .getByRole("form", { name: "Thông tin công ty" })
      .evaluate((node) => {
        if (!(node instanceof HTMLFormElement))
          throw new Error("ACTUAL_COMPANY_FORM_REQUIRED");
        node.requestSubmit();
      });
    expect(keys).toHaveLength(1);
    releaseFirst?.();
    await expect(
      page.getByRole("button", { name: "Thử lại thao tác", exact: true }),
    ).toBeVisible();
    const freshRead = await page.waitForResponse(
      (reply) =>
        reply.url() ===
          `${fixture.api_origin}/staff/v1/companies/${record.id}` &&
        reply.request().method() === "GET" &&
        reply.status() === 200,
    );
    const updated = (await freshRead.json()) as Company;
    expect(updated.revision).toBe(2);
    await expect(
      // Behind the edit dialog, which stays open until the save is confirmed.
      page.getByRole("article", {
        name: "Thông tin công ty đã lưu",
        includeHidden: true,
      }),
    ).toContainText("retry@synthetic.example.invalid");
    await expect(
      page.getByRole("region", { name: "So sánh thay đổi", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Đã cập nhật công ty.", { exact: true }),
    ).toHaveCount(0);
    expect(
      (await operator("read-back", { company_id: record.id })).body?.revision,
    ).toBe(2);
    await page
      .getByRole("button", { name: "Thử lại thao tác", exact: true })
      .click();
    await expect(
      page.getByText("Đã cập nhật công ty.", { exact: true }),
    ).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).not.toBe("");
    expect(
      (await operator("audit-count", { company_id: record.id })).count,
    ).toBe(2);
  } finally {
    await close(page);
  }
});

test("connection loss and actual account revocation clear protected data", async ({
  page,
}) => {
  try {
    await login(page);
    await operator("api-stop");
    await expect(
      page.getByText("Kết nối gián đoạn", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await operator("api-start");
    await page
      .getByRole("button", { name: "Kiểm tra lại", exact: true })
      .click();
    await expect(page.getByRole("table")).toBeVisible();
    await operator("account-disable");
    await expect(
      page.getByRole("button", { name: "Đăng nhập", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(0);
  } finally {
    await operator("account-enable");
    await operator("api-start");
    await close(page);
  }
});

test("an unresolved company update blocks other actions until the same command is reconciled", async ({
  page,
}) => {
  const first = await apiCreate(`SYNTHETIC pending A ${randomUUID()}`);
  const second = await apiCreate(`SYNTHETIC pending B ${randomUUID()}`);
  const archived = await apiCreate(
    `SYNTHETIC pending archived ${randomUUID()}`,
  );
  const firstEmail = "pending-a@synthetic.example.invalid";
  const secondEmail = "pending-b@synthetic.example.invalid";
  const companyEndpoint = `${fixture.api_origin}/staff/v1/companies`;
  const firstUpdate = `${companyEndpoint}/${first.id}`;
  const secondUpdate = `${companyEndpoint}/${second.id}`;
  const writes: string[] = [];
  const responseHeld = Promise.withResolvers<undefined>();
  const firstCommitted = Promise.withResolvers<number>();
  const recoveryReadStarted = Promise.withResolvers<undefined>();
  const releaseRecoveryRead = Promise.withResolvers<undefined>();
  let holdRecoveryRead = false;
  const detail = page.getByRole("article", {
    name: "Thông tin công ty đã lưu",
  });
  const edit = detail.getByRole("button", { name: "Sửa công ty", exact: true });
  const archive = detail.getByRole("button", {
    name: "Lưu trữ công ty",
    exact: true,
  });
  const restore = detail.getByRole("button", {
    name: "Khôi phục công ty",
    exact: true,
  });
  const create = page.getByRole("button", {
    name: "Thêm công ty",
    exact: true,
  });
  const back = page.getByRole("button", { name: "Về danh sách", exact: true });
  const save = page.getByRole("button", { name: "Lưu công ty", exact: true });
  const email = page.getByLabel("Email liên hệ", { exact: true });
  const success = page.getByText("Đã cập nhật công ty.", { exact: true });
  const recovery = page.getByRole("status").filter({
    has: page.getByText("Chưa xác nhận kết quả lưu", { exact: true }),
  });
  const resume = recovery.getByRole("button", {
    name: "Tiếp tục thao tác",
    exact: true,
  });

  async function showCompany(company: Company) {
    await page.evaluate((id) => {
      location.hash = `companies/${encodeURIComponent(id)}`;
    }, company.id);
    await expect(
      detail.getByRole("heading", { name: company.name, exact: true }),
    ).toBeVisible();
  }

  try {
    await login(page);
    await showCompany(archived);
    await archive.click();
    await page.getByRole("button", { name: "Lưu trữ", exact: true }).click();
    await expect(restore).toBeEnabled();

    page.on("request", (request) => {
      const url = request.url();
      if (
        request.method() === "POST" &&
        (url === companyEndpoint || url.startsWith(`${companyEndpoint}/`))
      )
        writes.push(url);
    });
    await page.route(firstUpdate, async (route) => {
      if (holdRecoveryRead && route.request().method() === "GET") {
        recoveryReadStarted.resolve(undefined);
        await releaseRecoveryRead.promise;
      }
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      firstCommitted.resolve(response.status());
      await responseHeld.promise;
      await route.fulfill({ response });
    });

    await showCompany(first);
    await edit.click();
    await email.fill(firstEmail);
    await save.click();
    expect(await firstCommitted.promise).toBe(200);

    await showCompany(second);
    await expect(edit).toBeDisabled();
    await expect(archive).toBeDisabled();
    await expect(recovery).toBeVisible();
    await expect(recovery).toContainText(
      "Xác nhận lần lưu trước để mở các thao tác còn lại.",
    );
    await expect(edit).toHaveAccessibleDescription(
      "Xác nhận lần lưu trước để mở các thao tác còn lại.",
    );
    await expect(resume).toBeEnabled();

    // Deliver A's real reply while B is selected, before using either recovery action.
    const delivered = page.waitForResponse(
      (reply) =>
        reply.url() === firstUpdate && reply.request().method() === "POST",
    );
    responseHeld.resolve(undefined);
    const firstReply = await delivered;
    expect(firstReply.status()).toBe(200);
    expect(await firstReply.finished()).toBeNull();
    await expect(success).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await back.click();
    await expect(create).toBeDisabled();
    await showCompany(archived);
    await expect(restore).toBeDisabled();
    await showCompany(second);
    await expect(edit).toBeDisabled();
    await expect(archive).toBeDisabled();
    await expect(success).toHaveCount(0);
    expect(writes).toEqual([firstUpdate]);
    expect(
      (await operator("audit-count", { company_id: first.id })).count,
    ).toBe(2);
    expect(
      (await operator("audit-count", { company_id: second.id })).count,
    ).toBe(1);

    holdRecoveryRead = true;
    await resume.focus();
    await page.keyboard.press("Enter");
    await recoveryReadStarted.promise;
    await expect(resume).toBeDisabled();
    await expect(resume).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(writes).toEqual([firstUpdate]);
    releaseRecoveryRead.resolve(undefined);
    await expect(
      detail.getByRole("heading", { name: first.name, exact: true }),
    ).toBeVisible();
    await expect(resume).toBeEnabled();
    await expect(resume).toBeFocused();
    await expect(edit).toBeEnabled();
    await expect(archive).toBeDisabled();
    await expect(success).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(success).toBeVisible();
    await expect(detail).toContainText(firstEmail);
    await expect(recovery).toHaveCount(0);
    await expect(archive).toBeEnabled();
    expect(writes).toEqual([firstUpdate]);

    await back.click();
    await expect(create).toBeEnabled();
    await showCompany(archived);
    await expect(restore).toBeEnabled();
    await showCompany(second);
    await expect(edit).toBeEnabled();
    await expect(archive).toBeEnabled();
    await expect(success).toHaveCount(0);
    await edit.click();
    await email.fill(secondEmail);
    await save.click();
    await expect(success).toBeVisible();
    await expect(detail).toContainText(secondEmail);
    expect(writes).toEqual([firstUpdate, secondUpdate]);

    for (const [company, expectedEmail] of [
      [first, firstEmail],
      [second, secondEmail],
    ] as const) {
      const read = await operator("read-back", { company_id: company.id });
      expect(read.status).toBe(200);
      expect(read.body?.revision).toBe(company.revision + 1);
      expect(read.body?.contact_email).toBe(expectedEmail);
      expect(
        (await operator("audit-count", { company_id: company.id })).count,
      ).toBe(2);
    }
    expect(
      (await operator("audit-count", { company_id: archived.id })).count,
    ).toBe(2);
  } finally {
    responseHeld.resolve(undefined);
    releaseRecoveryRead.resolve(undefined);
    await close(page);
  }
});

test("late actual search response cannot replace the newer search", async ({
  page,
}) => {
  const first = await apiCreate(`SYNTHETIC Search A ${randomUUID()}`);
  const second = await apiCreate(`SYNTHETIC Search B ${randomUUID()}`);
  await page.addInitScript((origin) => {
    const original = window.fetch.bind(window);
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const request = args[0];
      if (
        request instanceof Request &&
        request.url.startsWith(`${origin}/staff/v1/companies?`)
      ) {
        const response = await original(request, {
          ...args[1],
          signal: new AbortController().signal,
        });
        document.documentElement.dataset["lastSearchSettled"] =
          new URL(request.url).searchParams.get("q") ?? "";
        return response;
      }
      return original(...args);
    };
  }, fixture.api_origin);
  let release: (() => void) | undefined;
  let started: (() => void) | undefined;
  let firstOnly = true;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const captured = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route(
    `${fixture.api_origin}/staff/v1/companies?**`,
    async (route) => {
      if (
        new URL(route.request().url()).searchParams.get("q") !== first.name ||
        !firstOnly
      )
        return route.continue();
      firstOnly = false;
      const response = await route.fetch();
      started?.();
      await held;
      await route.fulfill({ response });
    },
  );
  try {
    await login(page);
    const search = page.getByLabel("Tìm theo tên hoặc địa điểm", {
      exact: true,
    });
    await search.fill(first.name);
    await page.getByRole("button", { name: "Tìm", exact: true }).click();
    await captured;
    await search.fill(second.name);
    await page.getByRole("button", { name: "Tìm", exact: true }).click();
    await expect(page.getByRole("table")).toContainText(second.name);
    release?.();
    await expect(page.locator("html")).toHaveAttribute(
      "data-last-search-settled",
      first.name,
    );
    await expect(page.getByRole("table")).toContainText(second.name);
    await expect(page.getByRole("table")).not.toContainText(first.name);
  } finally {
    release?.();
    await close(page);
  }
});

test("actual session expiry hides protected company views", async ({
  page,
}) => {
  try {
    await login(page);
    await operator("expire");
    await expect(
      page.getByRole("button", { name: "Đăng nhập", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(0);
  } finally {
    await close(page);
  }
});
