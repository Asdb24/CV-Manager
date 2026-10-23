import {
  evidencePrivatePath,
  evidenceScratch,
} from "../../scripts/evidence.mjs";
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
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
  purpose: string;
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
  const granted = await fetch(`${fixture.api_origin}/staff/v1/purpose-grants`, {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": randomUUID() },
    body: JSON.stringify({
      user_id: fixture.recruiter,
      purpose_id: fixture.purpose,
      expected_revision: 0,
      active: true,
    }),
  });
  expect(granted.status).toBe(200);
});
async function operator(action: string, values: Record<string, string> = {}) {
  const id = randomUUID();
  writeFileSync(
    path.join(directory, "command.json"),
    JSON.stringify({ id, action, user_id: fixture.recruiter, ...values }),
  );
  await expect
    .poll(() => {
      const result = path.join(directory, "result.json");
      return existsSync(result)
        ? (JSON.parse(readFileSync(result, "utf8")) as { id: string }).id
        : "";
    })
    .toBe(id);
  return JSON.parse(
    readFileSync(path.join(directory, "result.json"), "utf8"),
  ) as { status?: number; body?: Company; count?: number };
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
  await page
    .getByLabel("Mục đích được cấp", { exact: true })
    .selectOption(fixture.purpose);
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
    body: JSON.stringify({ name, purpose_id: fixture.purpose }),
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
      await page
        .getByRole("button", { name: "Trang tiếp", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Về trang đầu", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Thêm công ty", exact: true })
        .focus();
      await page.keyboard.press("Enter");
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
      await page
        .getByLabel("Mục đích được cấp", { exact: true })
        .selectOption(fixture.purpose);
      await expect(page.getByRole("article")).toContainText(name);
      await expect(page.getByRole("article")).toContainText("Đã lưu trữ");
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
    await page
      .getByLabel("Mục đích được cấp", { exact: true })
      .selectOption(fixture.purpose);
    await expect(page.getByRole("article")).toContainText(record.name);
    await operator("position-lock", { company_id: record.id });
    await page
      .getByRole("button", { name: "Lưu trữ công ty", exact: true })
      .click();
    await page.getByRole("button", { name: "Lưu trữ", exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText("vị trí");
    expect(
      (await operator("read-back", { company_id: record.id })).body
        ?.archived_at,
    ).toBeNull();
    await page.keyboard.press("Escape");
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

test("connection loss and actual purpose revocation clear protected data", async ({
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
    await operator("revoke");
    await expect(
      page.getByRole("button", { name: "Đăng nhập", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(0);
  } finally {
    await operator("grant");
    await operator("api-start");
    await close(page);
  }
});

test("late real mutation cannot toast another company or release its pending submit", async ({
  page,
}) => {
  const first = await apiCreate(`SYNTHETIC late A ${randomUUID()}`);
  const second = await apiCreate(`SYNTHETIC late B ${randomUUID()}`);
  await page.addInitScript((origin) => {
    const original = window.fetch.bind(window);
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const request = args[0];
      if (
        request instanceof Request &&
        request.url.startsWith(`${origin}/staff/v1/companies/`) &&
        request.method === "POST"
      ) {
        const response = await original(request, {
          ...args[1],
          signal: new AbortController().signal,
        });
        document.documentElement.dataset["lastCommandSettled"] = request.url;
        return response;
      }
      return original(...args);
    };
  }, fixture.api_origin);
  let releaseA: (() => void) | undefined;
  let releaseB: (() => void) | undefined;
  let startedA: (() => void) | undefined;
  let startedB: (() => void) | undefined;
  const heldA = new Promise<void>((resolve) => {
    releaseA = resolve;
  });
  const heldB = new Promise<void>((resolve) => {
    releaseB = resolve;
  });
  const committedA = new Promise<void>((resolve) => {
    startedA = resolve;
  });
  const committedB = new Promise<void>((resolve) => {
    startedB = resolve;
  });
  for (const [record, held, started] of [
    [
      first,
      heldA,
      () => {
        startedA?.();
      },
    ],
    [
      second,
      heldB,
      () => {
        startedB?.();
      },
    ],
  ] as const) {
    await page.route(
      `${fixture.api_origin}/staff/v1/companies/${record.id}`,
      async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        started();
        await held;
        await route.fulfill({ response });
      },
    );
  }
  try {
    await login(page);
    await page.evaluate((id) => {
      location.hash = `companies/${id}`;
    }, first.id);
    await expect(page.getByRole("article")).toContainText(first.name);
    await page
      .getByRole("button", { name: "Sửa công ty", exact: true })
      .click();
    await page
      .getByLabel("Email liên hệ", { exact: true })
      .fill("late-a@synthetic.example.invalid");
    await page
      .getByRole("button", { name: "Lưu công ty", exact: true })
      .click();
    await committedA;
    await page.keyboard.press("Escape");
    await page.evaluate((id) => {
      location.hash = `companies/${id}`;
    }, second.id);
    await expect(page.getByRole("article")).toContainText(second.name);
    await page
      .getByRole("button", { name: "Sửa công ty", exact: true })
      .click();
    await page
      .getByLabel("Email liên hệ", { exact: true })
      .fill("late-b@synthetic.example.invalid");
    await page
      .getByRole("button", { name: "Lưu công ty", exact: true })
      .click();
    await committedB;
    releaseA?.();
    await expect(page.locator("html")).toHaveAttribute(
      "data-last-command-settled",
      `${fixture.api_origin}/staff/v1/companies/${first.id}`,
    );
    await expect(
      page.getByRole("button", { name: "Đang lưu…", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByText("Đã cập nhật công ty.", { exact: true }),
    ).toHaveCount(0);
    releaseB?.();
    await expect(
      page.getByText("Đã cập nhật công ty.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("article")).toContainText(second.name);
    expect(
      (await operator("audit-count", { company_id: first.id })).count,
    ).toBe(2);
    expect(
      (await operator("audit-count", { company_id: second.id })).count,
    ).toBe(2);
  } finally {
    releaseA?.();
    releaseB?.();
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
