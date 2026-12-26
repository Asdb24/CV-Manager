import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { components } from "../../packages/api-client/src/generated/staff";
import {
  evidencePrivatePath,
  evidenceJson,
  evidenceScratch,
} from "../../scripts/evidence.mjs";
const file = process.env["STAFF_ACCOUNTS_FIXTURE"];
if (!file) throw new Error("OWNED_ACCOUNTS_FIXTURE_REQUIRED");
const fixture = JSON.parse(readFileSync(evidencePrivatePath(file), "utf8")) as {
  admin_login: string;
  password: string;
  api_origin: string;
  employee: string;
};

// Use the already locked transitive axe-core. No browser helper dependency.
const axeScript = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
type AxeFinding = {
  id: string;
  impact: string | null;
  help: string;
  nodes: { target: (string | string[])[]; failureSummary?: string }[];
};
declare global {
  interface Window {
    axe: {
      version: string;
      run(
        context: Document,
        options: { runOnly: { type: "tag"; values: string[] } },
      ): Promise<{
        violations: AxeFinding[];
        incomplete: AxeFinding[];
        passes: { id: string }[];
      }>;
    };
  }
}
async function auditAccounts(page: Page, phase: string) {
  // A dialog fades in: colours are measured once it stands still.
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((item) => item.effect?.getComputedTiming().endTime !== Infinity)
        .map((item) => item.finished),
    ),
  );
  await page.addScriptTag({ path: axeScript });
  const result = await page.evaluate(async () => {
    const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
    const results = await window.axe.run(document, {
      runOnly: { type: "tag", values: tags },
    });
    const findings = (rows: AxeFinding[]) =>
      rows.map((row) => ({
        id: row.id,
        impact: row.impact,
        help: row.help,
        nodes: row.nodes.map((node) => ({
          target: node.target,
          failureSummary: node.failureSummary ?? null,
        })),
      }));
    return {
      axe_version: window.axe.version,
      tags,
      violations: findings(results.violations),
      incomplete: findings(results.incomplete),
      passed_rule_ids: results.passes.map((rule) => rule.id),
    };
  });
  evidenceJson(`accounts-axe-${phase}.json`, {
    phase,
    ...result,
    scope:
      "Automated tagged rules on this actual rendered state; incomplete findings require manual assessment; no full WCAG conformance claim",
  });
  expect(result.violations, phase).toEqual([]);
}
async function boundedAccounts(page: Page, phase: string) {
  const result = await page.evaluate(() => {
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const rect = dialog?.getBoundingClientRect();
    return {
      width: innerWidth,
      height: innerHeight,
      document_scroll_width: document.documentElement.scrollWidth,
      dialog:
        dialog && rect
          ? {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
              scroll_width: dialog.scrollWidth,
              client_width: dialog.clientWidth,
            }
          : null,
    };
  });
  evidenceJson(`accounts-layout-${phase}.json`, result);
  expect(result.document_scroll_width, phase).toBeLessThanOrEqual(result.width);
  if (result.dialog) {
    expect(result.dialog.left).toBeGreaterThanOrEqual(0);
    expect(result.dialog.top).toBeGreaterThanOrEqual(0);
    expect(result.dialog.right).toBeLessThanOrEqual(result.width);
    expect(result.dialog.bottom).toBeLessThanOrEqual(result.height);
    expect(result.dialog.scroll_width).toBeLessThanOrEqual(
      result.dialog.client_width + 1,
    );
  }
}
async function keyboardFocus(page: Page, target: Locator, phase: string) {
  // Traverse actual tab stops, rather than assigning focus to the target.
  if (await target.evaluate((node) => node === document.activeElement))
    await page.keyboard.press("Tab");
  const before = await target.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      outline: style.outline,
      shadow: style.boxShadow,
      border: style.borderColor,
    };
  });
  const limit =
    (await page
      .locator('a[href],button,input,select,textarea,[tabindex="0"]')
      .count()) + 2;
  for (let step = 0; step < limit; step += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((node) => node === document.activeElement)) break;
  }
  await expect(target).toBeFocused();
  const after = await target.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      focus_visible: node.matches(":focus-visible"),
      outline: style.outline,
      outline_width: Number.parseFloat(style.outlineWidth),
      outline_style: style.outlineStyle,
      shadow: style.boxShadow,
      border: style.borderColor,
    };
  });
  evidenceJson(`accounts-focus-${phase}.json`, { before, after });
  expect(after.focus_visible).toBe(true);
  expect(
    (after.outline_width > 0 && after.outline_style !== "none") ||
      after.shadow !== "none",
  ).toBe(true);
  expect(
    after.outline !== before.outline ||
      after.shadow !== before.shadow ||
      after.border !== before.border,
  ).toBe(true);
}

// An account may hold only a few open sessions, so every case signs out of its own.
const sessions: string[] = [];
test.afterEach(async ({ request }) => {
  for (const token of sessions.splice(0))
    await request.post(`${fixture.api_origin}/auth/v1/logout`, {
      headers: { Authorization: `Bearer ${token}` },
    });
});

async function login(page: Page, name: string) {
  await page.goto("/#settings");
  await page.getByLabel("Tên đăng nhập", { exact: true }).fill(name);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  const reply = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/auth/v1/login",
  );
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  const signedIn = await reply;
  expect(signedIn.status()).toBe(200);
  sessions.push(((await signedIn.json()) as { token: string }).token);
}
for (const width of [1280, 1024]) {
  test(`actual admin creates an employee without purpose and preserves pending Escape ${String(width)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 768 });
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    await login(page, fixture.admin_login);
    const area = page.getByRole("region", {
      name: "Tài khoản nhân viên",
      exact: true,
    });
    const opener = area.getByRole("button", {
      name: "Thêm tài khoản",
      exact: true,
    });
    await expect(opener).toBeEnabled();
    await expect(
      area.getByText("Đang tải danh sách tài khoản…", { exact: true }),
    ).toHaveCount(0);
    await auditAccounts(page, `admin-settings-${String(width)}`);
    await boundedAccounts(page, `admin-settings-${String(width)}`);
    await keyboardFocus(page, opener, `admin-opener-${String(width)}`);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: "Thêm tài khoản nhân viên",
      exact: true,
    });
    const loginField = dialog.getByLabel("Tên đăng nhập", { exact: true });
    const displayNameField = dialog.getByLabel(
      "Tên hiển thị (không bắt buộc)",
      { exact: true },
    );
    const roleSelect = dialog.getByRole("combobox", {
      name: "Vai trò",
      exact: true,
    });
    const close = dialog.getByRole("button", { name: "Đóng", exact: true });
    await expect(loginField).toBeFocused();
    await expect(roleSelect).toHaveText("Nhân viên tuyển dụng");
    await auditAccounts(page, `create-dialog-${String(width)}`);
    await boundedAccounts(page, `create-dialog-${String(width)}`);
    await page.keyboard.press("Shift+Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(loginField).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(displayNameField).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(roleSelect).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      dialog.getByLabel("Mật khẩu ban đầu", { exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    evidenceJson(`accounts-dialog-keyboard-${String(width)}.json`, {
      keyboard_open: true,
      initial_login_focus: true,
      reverse_forward_tab_wrap: true,
      field_tab_order: [
        "Tên đăng nhập",
        "Tên hiển thị (không bắt buộc)",
        "Vai trò",
        "Mật khẩu ban đầu",
      ],
      escape_restores_opener: true,
    });
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await expect(loginField).toBeFocused();
    const name =
      "synthetic-ui-" + randomUUID().replaceAll("-", "").slice(0, 16);
    await dialog.getByLabel("Tên đăng nhập", { exact: true }).fill(name);
    await roleSelect.click();
    await page
      .getByRole("option", { name: "Nhân viên tuyển dụng", exact: true })
      .click();
    await expect(roleSelect).toHaveText("Nhân viên tuyển dụng");
    await dialog
      .getByLabel("Mật khẩu ban đầu", { exact: true })
      .fill(fixture.password);
    let release: (() => void) | undefined;
    let committed: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      committed = resolve;
    });
    const keys: string[] = [];
    await page.route(fixture.api_origin + "/staff/v1/users", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"] ?? "");
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      committed?.();
      await held;
      await route.fulfill({ response });
    });
    try {
      await dialog
        .getByRole("button", { name: "Lưu tài khoản", exact: true })
        .click();
      await ready;
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Đóng", exact: true }),
      ).toBeDisabled();
      expect(keys).toHaveLength(1);
      await page.screenshot({
        path: evidenceScratch(`accounts-pending-${String(width)}.png`),
      });
      release?.();
      await expect(dialog).toHaveCount(0);
      await expect(area.getByText(name, { exact: true })).toBeVisible();
      await expect(
        page.getByLabel("Mục đích được cấp", { exact: true }),
      ).toHaveCount(0);
      await page
        .getByRole("button", { name: "Đăng xuất", exact: true })
        .click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Đăng xuất", exact: true })
        .click();
      await login(page, name);
      await expect(
        page.getByRole("heading", { name: "Tài khoản của bạn", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("Đang xác nhận quyền quản lý…", { exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("region", { name: "Tài khoản nhân viên", exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Thêm tài khoản", exact: true }),
      ).toHaveCount(0);
      expect(errors).toEqual([]);
      evidenceJson(`accounts-create-${String(width)}.json`, {
        width,
        login: name,
        requests: keys.length,
        pending_escape_preserved: true,
        employee_login_confirmed: true,
        javascript_errors: errors,
        synthetic: true,
      });
    } finally {
      release?.();
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}
for (const width of [1280, 1024]) {
  test(`employee settings does not request the staff directory ${String(width)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 768 });
    let directoryReads = 0;
    page.on("request", (request) => {
      if (
        request.method() === "GET" &&
        new URL(request.url()).pathname === "/staff/v1/users"
      )
        directoryReads += 1;
    });
    await login(page, fixture.employee);
    await expect(
      page.getByRole("heading", { name: "Tài khoản của bạn", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Đang xác nhận quyền quản lý…", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Tài khoản nhân viên", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Thêm tài khoản", exact: true }),
    ).toHaveCount(0);
    await auditAccounts(page, `employee-settings-${String(width)}`);
    await boundedAccounts(page, `employee-settings-${String(width)}`);
    await keyboardFocus(
      page,
      page.getByRole("button", { name: "Đổi mật khẩu", exact: true }),
      `employee-recheck-${String(width)}`,
    );
    expect(directoryReads).toBe(0);
    await page.screenshot({
      path: evidenceScratch(`accounts-employee-${String(width)}.png`),
    });
    evidenceJson(`accounts-employee-denied-${String(width)}.json`, {
      width,
      actual_directory_requests: directoryReads,
      synthetic: true,
    });
  });
}

for (const width of [1280, 1024]) {
  test(`controlled second-page conflict keeps draft and reads current revision inside dialog ${String(width)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 768 });
    const first = {
      user_id: randomUUID(),
      login_name: "synthetic-conflict-first-page",
      role: "recruiter",
      active: true,
      revision: 1,
      signed_in: false,
      last_sign_in_at: null,
    };
    const target = {
      ...first,
      user_id: randomUUID(),
      login_name: "synthetic-conflict-second-page",
    };
    let changed = false;
    const requests: { revision: number; role: string; key: string }[] = [];
    await page.route(fixture.api_origin + "/staff/v1/access", async (route) => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      const metadata =
        (await response.json()) as components["schemas"]["StaffAccess"];
      await route.fulfill({
        response,
        json: {
          ...metadata,
          constraints: { ...metadata.constraints, page_size: 1 },
        },
      });
    });
    await page.route(
      fixture.api_origin + "/staff/v1/users**",
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === "GET" && url.pathname === "/staff/v1/users") {
          const after = url.searchParams.get("after");
          const records =
            after === null
              ? [first]
              : after === first.user_id
                ? [{ ...target, revision: changed ? 2 : 1 }]
                : [];
          return route.fulfill({ status: 200, json: records });
        }
        if (
          request.method() === "POST" &&
          url.pathname === "/staff/v1/users/" + target.user_id
        ) {
          const body =
            request.postDataJSON() as components["schemas"]["StaffUpdate"];
          requests.push({
            revision: body.expected_revision,
            role: body.role,
            key: request.headers()["idempotency-key"] ?? "",
          });
          changed = true;
          return route.fulfill({
            status: 409,
            json: { code: "REVISION_CONFLICT" },
          });
        }
        return route.continue();
      },
    );
    try {
      await login(page, fixture.admin_login);
      await page
        .getByRole("button", { name: "Tải thêm tài khoản", exact: true })
        .click();
      await page
        .getByRole("button", {
          name: `Chỉnh sửa tài khoản ${target.login_name}`,
          exact: true,
        })
        .click();
      const dialog = page.getByRole("dialog", {
        name: "Chỉnh sửa tài khoản",
        exact: true,
      });
      await expect(
        dialog.getByLabel("Tên đăng nhập", { exact: true }),
      ).toHaveValue(target.login_name);
      await expect(
        dialog.getByLabel("Tên đăng nhập", { exact: true }),
      ).toHaveAttribute("readonly", "");
      const roleSelect = dialog.getByRole("combobox", {
        name: "Vai trò",
        exact: true,
      });
      await roleSelect.click();
      await page
        .getByRole("option", { name: "Quản trị viên", exact: true })
        .click();
      await expect(roleSelect).toHaveText("Quản trị viên");
      await dialog
        .getByRole("button", { name: "Lưu tài khoản", exact: true })
        .click();
      await dialog
        .getByRole("button", { name: "Tải lại danh sách", exact: true })
        .click();
      const more = dialog.getByRole("button", {
        name: "Tải thêm để tìm tài khoản này",
        exact: true,
      });
      await expect(more).toBeEnabled();
      await expect(
        dialog.getByRole("button", { name: "Lưu tài khoản", exact: true }),
      ).toBeDisabled();
      await more.focus();
      await page.keyboard.press("Enter");
      await expect(
        dialog.getByRole("button", {
          name: "Dùng phiên bản hiện tại",
          exact: true,
        }),
      ).toBeVisible();
      await expect(roleSelect).toHaveText("Quản trị viên");
      await auditAccounts(page, `conflict-second-page-${String(width)}`);
      await boundedAccounts(page, `conflict-second-page-${String(width)}`);
      await dialog
        .getByRole("button", { name: "Dùng phiên bản hiện tại", exact: true })
        .click();
      await expect(
        dialog.getByRole("button", { name: "Lưu tài khoản", exact: true }),
      ).toBeEnabled();
      await dialog
        .getByRole("button", { name: "Lưu tài khoản", exact: true })
        .click();
      await expect.poll(() => requests.length).toBe(2);
      expect(requests.map((row) => row.revision)).toEqual([1, 2]);
      expect(requests.map((row) => row.role)).toEqual(["admin", "admin"]);
      const [initial, retry] = requests;
      if (!initial || !retry)
        throw new Error("BOTH_CONFLICT_REQUESTS_REQUIRED");
      expect(initial.key).not.toBe("");
      expect(retry.key).not.toBe(initial.key);
      evidenceJson(`accounts-conflict-second-page-${String(width)}.json`, {
        width,
        revisions: requests.map((row) => row.revision),
        draft_role_preserved: true,
        modal_pagination_keyboard: true,
        scope:
          "Real login/rendered component with controlled synthetic directory and conflict responses; both writes intercepted, no SQL write claim",
      });
    } finally {
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}

test("create account dialog shows Vietnamese login rule instead of browser validation bubble", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  let createPosts = 0;
  await page.route(fixture.api_origin + "/staff/v1/users", async (route) => {
    if (route.request().method() === "POST") {
      createPosts += 1;
    }
    return route.continue();
  });
  try {
    await login(page, fixture.admin_login);
    const area = page.getByRole("region", {
      name: "Tài khoản nhân viên",
      exact: true,
    });
    const opener = area.getByRole("button", {
      name: "Thêm tài khoản",
      exact: true,
    });
    await expect(opener).toBeEnabled();
    await opener.click();
    const dialog = page.getByRole("dialog", {
      name: "Thêm tài khoản nhân viên",
      exact: true,
    });
    const loginField = dialog.getByLabel("Tên đăng nhập", { exact: true });
    await loginField.fill("Nguyễn Lan");
    await expect(loginField).toHaveValue("nguyễn lan");
    await dialog
      .getByLabel("Mật khẩu ban đầu", { exact: true })
      .fill(fixture.password);
    await dialog
      .getByRole("button", { name: "Lưu tài khoản", exact: true })
      .click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Tên đăng nhập 1–64 ký tự, chỉ dùng chữ thường không dấu, số, . _ - và bắt đầu bằng chữ hoặc số.",
    );
    expect(createPosts).toBe(0);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("signed-in AppShell header wraps without overflow or overlap across narrow viewports, connection loss, and 200% font size", async ({
  page,
}) => {
  await login(page, fixture.admin_login);
  await page.evaluate(() => {
    window.location.hash = "#positions";
  });
  const header = page.locator("header");
  const crumb = page.locator('[data-slot="cv-breadcrumb-page"]');
  const notice = page.locator(".cv-shell-notice");
  const themeBtn = header.locator('button[aria-label^="Chuyển sang chế độ"]');
  const searchBtn = header.getByRole("button", { name: /Tìm nhanh/u });
  await expect(crumb).toHaveText("Vị trí tuyển dụng");

  const overlaps = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number },
  ) =>
    a.x < b.x + b.width - 1 &&
    b.x < a.x + a.width - 1 &&
    a.y < b.y + b.height - 1 &&
    b.y < a.y + a.height - 1;

  const checkHeaderGeometry = async (phase: string) => {
    const viewport = await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    const noticeOverflow = await notice.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    const crumbBox = await crumb.boundingBox();
    const noticeBox = await notice.boundingBox();
    const themeBox = await themeBtn.boundingBox();
    const searchBox = await searchBtn.boundingBox();

    expect(viewport.scrollWidth, phase).toBeLessThanOrEqual(
      viewport.innerWidth,
    );
    expect(crumbBox, phase).not.toBeNull();
    expect(noticeBox, phase).not.toBeNull();
    expect(themeBox, phase).not.toBeNull();
    expect(searchBox, phase).not.toBeNull();
    if (!crumbBox || !noticeBox || !themeBox || !searchBox) return;

    expect(overlaps(crumbBox, noticeBox), phase).toBe(false);
    expect(overlaps(crumbBox, themeBox), phase).toBe(false);
    expect(noticeOverflow.scrollWidth, phase).toBeLessThanOrEqual(
      noticeOverflow.clientWidth + 1,
    );
    expect(searchBox.x, phase).toBeGreaterThanOrEqual(0);
    expect(searchBox.x + searchBox.width, phase).toBeLessThanOrEqual(
      viewport.innerWidth,
    );
    await expect(notice, phase).toContainText("AI chưa kiểm định độc lập");
    await expect(notice, phase).toContainText(/Bản (?:chạy )?thử/u);
  };

  try {
    await page.setViewportSize({ width: 320, height: 480 });
    await checkHeaderGeometry("positions-320x480");

    await page.setViewportSize({ width: 640, height: 480 });
    await checkHeaderGeometry("positions-640x480");

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await checkHeaderGeometry("positions-1024x768-zoom200");

    await page.evaluate(() => {
      document.documentElement.style.fontSize = "";
    });
    await page.route(fixture.api_origin + "/auth/v1/session", (route) =>
      route.abort(),
    );
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await page.setViewportSize({ width: 320, height: 480 });
    await expect(
      page.getByText("Mất kết nối tạm thời, đang thử lại"),
    ).toBeVisible();
    await checkHeaderGeometry("positions-320x480-connection-lost");

    await page.setViewportSize({ width: 640, height: 480 });
    await checkHeaderGeometry("positions-640x480-connection-lost");
  } finally {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "";
    });
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("marking an announcement read by keyboard moves focus to its card and never steals focus if moved elsewhere", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const ann1 = {
    id: randomUUID(),
    title: "Thông báo thử tiêu điểm 1",
    body: "Nội dung thông báo thứ nhất.",
    author_id: randomUUID(),
    author_login_name: fixture.admin_login,
    created_at: "2026-12-15T09:00:00Z",
    archived_at: null,
    read_at: null,
    read_count: 0,
    recipient_count: 2,
  };
  const ann2 = {
    id: randomUUID(),
    title: "Thông báo thử tiêu điểm 2",
    body: "Nội dung thông báo thứ hai.",
    author_id: randomUUID(),
    author_login_name: fixture.admin_login,
    created_at: "2026-12-15T08:00:00Z",
    archived_at: null,
    read_at: null,
    read_count: 0,
    recipient_count: 2,
  };
  let markRead2Reached: (() => void) | undefined;
  let releaseMarkRead2: (() => void) | undefined;
  const markRead2Started = new Promise<void>((resolve) => {
    markRead2Reached = resolve;
  });
  const markRead2Gate = new Promise<void>((resolve) => {
    releaseMarkRead2 = resolve;
  });

  await page.route(
    fixture.api_origin + "/staff/v1/announcements**",
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        request.method() === "GET" &&
        url.pathname === "/staff/v1/announcements"
      ) {
        return route.fulfill({
          status: 200,
          json: { items: [ann1, ann2], has_more: false, next_before: null },
        });
      }
      if (
        request.method() === "POST" &&
        url.pathname === `/staff/v1/announcements/${ann1.id}/read`
      ) {
        return route.fulfill({
          status: 200,
          json: { ...ann1, read_at: "2026-12-16T01:00:00Z", read_count: 1 },
        });
      }
      if (
        request.method() === "POST" &&
        url.pathname === `/staff/v1/announcements/${ann2.id}/read`
      ) {
        markRead2Reached?.();
        await markRead2Gate;
        return route.fulfill({
          status: 200,
          json: { ...ann2, read_at: "2026-12-16T02:00:00Z", read_count: 1 },
        });
      }
      return route.continue();
    },
  );

  try {
    await login(page, fixture.admin_login);
    await page.evaluate(() => {
      window.location.hash = "#announcements";
    });
    const card1 = page.locator(`article[data-announcement-id="${ann1.id}"]`);
    const card2 = page.locator(`article[data-announcement-id="${ann2.id}"]`);
    await expect(card1).toBeVisible();
    await expect(card2).toBeVisible();

    const markBtn1 = card1.getByRole("button", { name: "Đã đọc", exact: true });
    await markBtn1.focus();
    await expect(markBtn1).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(markBtn1).toHaveCount(0);
    await expect(card1).toBeFocused();

    const markBtn2 = card2.getByRole("button", { name: "Đã đọc", exact: true });
    const refreshBtn = page.getByRole("button", {
      name: "Tải lại",
      exact: true,
    });
    await markBtn2.focus();
    await page.keyboard.press("Enter");
    await markRead2Started;
    await refreshBtn.focus();
    await expect(refreshBtn).toBeFocused();
    releaseMarkRead2?.();
    await expect(markBtn2).toHaveCount(0);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              resolve();
            });
          });
        }),
    );
    await expect(refreshBtn).toBeFocused();
  } finally {
    releaseMarkRead2?.();
    await page.unrouteAll({ behavior: "wait" });
  }
});
