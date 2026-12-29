import { evidenceScratch } from "../../scripts/evidence.mjs";
import { test, expect } from "@playwright/test";
import { projection } from "../../scripts/config.mjs";
import path from "node:path";

const client = projection(
  "desktop",
  process.env["APP_CONFIG_FILE"],
  process.env["APP_PROFILE"],
);
for (const colorScheme of ["light", "dark"] as const) {
  for (const [kind, origin, sizes] of [
    [
      "desktop",
      client.desktop_origin,
      [
        [1280, 800],
        [1024, 768],
      ],
    ],
    [
      "public",
      client.web_origin,
      [
        [390, 844],
        [360, 800],
      ],
    ],
  ] as const) {
    for (const [width, height] of sizes) {
      test(`${kind} ${String(width)}x${String(height)} ${colorScheme}: actual shell and connection`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme });
        const errors: string[] = [];
        page.on("pageerror", (error) => {
          errors.push(error.message);
        });
        // Staff choose the theme on their device; "system" follows the emulated scheme.
        if (kind === "desktop")
          await page.addInitScript(() => {
            window.localStorage.setItem(
              "cv-manager-display-preferences",
              JSON.stringify({ theme: "system" }),
            );
          });
        const response = await page.goto(origin);
        if (kind === "public") {
          const headers = response?.headers();
          const csp = headers?.["content-security-policy"];
          expect(csp).toContain("script-src 'self' 'nonce-");
          expect(csp).toContain("frame-ancestors 'none'");
          expect(headers?.["cache-control"]).toContain("no-store");
          if (testInfo.project.name === "development")
            expect(csp).toContain("'unsafe-eval'");
          else expect(csp).not.toContain("'unsafe-eval'");
        }
        // The build notice says what this build is not yet: the staff app's AI has
        // not been independently qualified, and the public site takes no applications.
        await expect(
          page.getByText(
            kind === "desktop"
              ? "AI chưa kiểm định độc lập"
              : "Chưa tiếp nhận hồ sơ",
          ),
        ).toBeVisible();
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        if (kind === "public") {
          const button = page.getByRole("button", { name: "Kiểm tra kết nối" });
          await expect(button).toBeVisible();
          await button.focus();
          await expect(button).toBeFocused();
          await page.keyboard.press("Enter");
          await expect(page.getByRole("status")).toContainText(
            "Dịch vụ có phản hồi",
          );
          await expect(page.getByRole("status")).toContainText("chưa khả dụng");
          await expect(button).toBeEnabled();
          // Capture the settled enabled control, after Fluent's state transitions.
          await button.evaluate(async (node) => {
            await Promise.allSettled(
              node.getAnimations().map((animation) => animation.finished),
            );
          });
        } else {
          // The form opens only after the service has answered.
          await expect(
            page.getByLabel("Tên đăng nhập", { exact: true }),
          ).toBeEnabled();
          const reveal = page.getByRole("button", {
            name: "Hiện mật khẩu",
            exact: true,
          });
          await reveal.focus();
          await expect(reveal).toBeFocused();
          await page.keyboard.press("Enter");
          await expect(
            page.getByRole("button", { name: "Ẩn mật khẩu", exact: true }),
          ).toBeVisible();
        }
        const contrast = await page.evaluate(() => {
          // WCAG relative luminance and alpha compositing, not a product threshold.
          const rgba = (value: string) => {
            const parts = value.match(/[\d.]+/g)?.map(Number);
            if (!parts || parts.length < 3)
              throw new Error("COMPUTED_RGB_REQUIRED");
            return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
          };
          const composite = (front: number[], back: number[]) =>
            [0, 1, 2].map(
              (i) =>
                (front[i] ?? 0) * (front[3] ?? 1) +
                (back[i] ?? 0) * (1 - (front[3] ?? 1)),
            );
          const luminance = (color: number[]) =>
            color.reduce((sum, channel, i) => {
              const c = channel / 255;
              return (
                sum +
                (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) *
                  ([0.2126, 0.7152, 0.0722][i] ?? 0)
              );
            }, 0);
          return [...document.querySelectorAll("button")].map((node) => {
            const chain: Element[] = [];
            for (
              let ancestor: Element | null = node;
              ancestor;
              ancestor = ancestor.parentElement
            )
              chain.push(ancestor);
            let background = [255, 255, 255];
            for (const ancestor of chain.reverse())
              background = composite(
                rgba(getComputedStyle(ancestor).backgroundColor),
                background,
              );
            const foreground = composite(
              rgba(getComputedStyle(node).color),
              background,
            );
            const f = luminance(foreground),
              b = luminance(background);
            return {
              label: node.textContent,
              ratio: (Math.max(f, b) + 0.05) / (Math.min(f, b) + 0.05),
            };
          });
        });
        for (const control of contrast)
          expect(control.ratio, control.label).toBeGreaterThanOrEqual(4.5);
        await testInfo.attach("computed-enabled-button-contrast", {
          body: JSON.stringify(contrast),
          contentType: "application/json",
        });
        const geometry = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          width: window.innerWidth,
          scale: window.devicePixelRatio,
          theme: document
            .querySelector(".cv-theme")
            ?.getAttribute("data-theme"),
        }));
        expect(geometry.scroll).toBeLessThanOrEqual(geometry.width);
        expect(geometry.scale).toBe(1);
        // The public site has no theme of its own.
        if (kind === "desktop") expect(geometry.theme).toBe(colorScheme);
        expect(errors).toEqual([]);
        await page.screenshot({
          path: path.join(
            evidenceScratch("screenshots"),
            `${kind}-${String(width)}x${String(height)}-${colorScheme}.png`,
          ),
          fullPage: true,
        });
      });
    }
  }
}

test("public connection loss is actionable and exposes no data", async ({
  page,
}) => {
  await page.goto(client.web_origin);
  await page.route("**/api/status", (route) => route.abort());
  await page.getByRole("button", { name: "Kiểm tra kết nối" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Không kết nối được dịch vụ" }),
  ).toContainText("Không kết nối được dịch vụ");
});

test("desktop F11 stays silent without Tauri and invokes toggle_fullscreen once when held with Tauri on login", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });

  // 1. Plain browser (no __TAURI__): pressing F11 is silent and throws no errors.
  await page.goto(client.desktop_origin);
  await expect(page.getByLabel("Tên đăng nhập", { exact: true })).toBeEnabled();
  await page.keyboard.press("F11");
  await expect(
    page.getByText("Bấm F11 để thoát toàn màn hình."),
  ).not.toBeVisible();
  expect(errors).toEqual([]);

  // 2. With __TAURI__ bridge: holding F11 invokes toggle_fullscreen once and announces exit hint.
  await page.addInitScript(() => {
    const win = window as unknown as {
      __TAURI__?: {
        core: { invoke: (cmd: string) => Promise<boolean> };
        event: { listen: () => Promise<() => void> };
      };
      __fullscreenCalls?: string[];
    };
    const calls: string[] = [];
    let fullscreen = false;
    win.__fullscreenCalls = calls;
    win.__TAURI__ = {
      core: {
        invoke: (cmd: string) => {
          calls.push(cmd);
          if (cmd === "toggle_fullscreen") {
            fullscreen = !fullscreen;
            return Promise.resolve(fullscreen);
          }
          return Promise.resolve(false);
        },
      },
      event: {
        listen: () => Promise.resolve(() => undefined),
      },
    };
  });
  await page.goto(client.desktop_origin);
  await expect(page.getByLabel("Tên đăng nhập", { exact: true })).toBeEnabled();

  await page.evaluate(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "F11",
        repeat: false,
        cancelable: true,
      }),
    );
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "F11",
        repeat: true,
        cancelable: true,
      }),
    );
  });
  await expect(
    page.locator('[data-slot="fullscreen-hint"][role="status"]'),
  ).toHaveText("Bấm F11 để thoát toàn màn hình.");
  const callsAfterHold = await page.evaluate(
    () =>
      (window as unknown as { __fullscreenCalls?: string[] })
        .__fullscreenCalls ?? [],
  );
  expect(callsAfterHold).toEqual(["toggle_fullscreen"]);

  await page.keyboard.press("F11");
  await expect(
    page.locator('[data-slot="fullscreen-hint"][role="status"]'),
  ).toHaveText("");
  expect(errors).toEqual([]);
});

test("desktop sidebar overlay hover, quick sweep, click-then-leave, and persisted pin keep main width stable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });

  // Mock authenticated session against the configured API origin so the signed-in shell renders.
  const api = client.api_origin;
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "nv.mau",
    display_name: "Nhân viên mẫu",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
    password_change_required: false,
  };
  const corsHeaders = {
    "access-control-allow-origin": client.desktop_origin,
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  };
  await page.route(`${api}/**`, async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname === "/auth/v1/instance") {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          instance_id: identity.instance_id,
          realm_key: client.realm_key,
          state: "initialized",
        }),
      });
      return;
    }
    if (pathname === "/auth/v1/login") {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          token: "synthetic-token",
          identity,
          password_change_required: false,
        }),
      });
      return;
    }
    if (pathname === "/auth/v1/session") {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify(identity),
      });
      return;
    }
    if (pathname === "/staff/v1/access") {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          identity,
          permissions: [
            "company.read",
            "candidate.read",
            "support.read",
            "announcement.read",
          ],
        }),
      });
      return;
    }
    if (pathname === "/staff/v1/support/unread") {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({ messages: 0, announcements: 0, total: 0 }),
      });
      return;
    }
    if (pathname === "/staff/v1/reports/summary") {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          as_of: "2026-12-22T02:00:00Z",
          filter: {
            company_id: null,
            company_name: null,
            position_id: null,
            position_title: null,
          },
          applications: 0,
          locked_by_consent: 0,
          rubric_versions: [],
          stages: {
            received: 0,
            evaluating: 0,
            interview: 0,
            hired: 0,
            not_continuing: 0,
          },
          assessments: {
            scored: 0,
            not_assessed: 4,
            total_unknown: 0,
            ai_assisted: 0,
          },
          recommendations: { tot: 0, xem_xet: 0, pending: 0, loai: 0 },
          mandatory: { passed: 0, failed: 0, unknown: 0, not_required: 0 },
          ai_jobs: { completed: 0, queued: 0, running: 0, none: 0, failed: 0 },
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: corsHeaders,
      contentType: "application/json",
      body: JSON.stringify({ items: [], next_after: null }),
    });
  });

  await page.goto(client.desktop_origin);
  await page.getByLabel("Tên đăng nhập", { exact: true }).fill("nv.mau");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("MatKhauMau123456");
  await page.getByRole("button", { name: "Đăng nhập" }).click();

  const rail = page.locator('[data-slot="sidebar-rail"]');
  const sidebar = page.locator('[data-slot="desktop-sidebar"]');
  const main = page.locator("main#workspace-main");
  const widthOf = async (locator: typeof rail) =>
    Math.round((await locator.boundingBox())?.width ?? 0);
  await expect(sidebar).toBeVisible();
  await expect(sidebar).toHaveAttribute("data-sidebar-state", "compact");
  await expect.poll(() => widthOf(rail)).toBe(80);

  const compactMainWidth = await widthOf(main);
  expect(compactMainWidth).toBeGreaterThan(0);

  // Quick hover sweep (< 150ms) does not expand.
  await page.mouse.move(40, 200);
  await page.waitForTimeout(50);
  await page.mouse.move(500, 200);
  await page.waitForTimeout(220);
  await expect(sidebar).toHaveAttribute("data-sidebar-state", "compact");

  // Hover >= 150ms expands as overlay without shifting rail or main width.
  await page.mouse.move(40, 200);
  await expect(sidebar).toHaveAttribute("data-sidebar-state", "overlay");
  await expect.poll(() => widthOf(sidebar)).toBe(240);
  expect(await widthOf(rail)).toBe(80);
  expect(await widthOf(main)).toBe(compactMainWidth);

  // Click a nav item then move pointer away -> collapses despite retaining focus.
  const reportsItem = sidebar.getByRole("button", { name: "Báo cáo" });
  await reportsItem.click();
  await page.mouse.move(600, 300);
  await expect(sidebar).toHaveAttribute("data-sidebar-state", "compact");

  // Pinning keeps menu open, widens rail to w-60, and survives reload.
  await page.mouse.move(40, 200);
  await expect(sidebar).toHaveAttribute("data-sidebar-state", "overlay");
  const pinButton = sidebar.getByRole("button", { name: "Ghim menu" });
  await expect(pinButton).toHaveAttribute("aria-pressed", "false");
  await pinButton.click();
  await expect(sidebar).toHaveAttribute("data-sidebar-state", "pinned");
  await expect.poll(() => widthOf(rail)).toBe(240);
  await expect(
    sidebar.getByRole("button", { name: "Bỏ ghim menu" }),
  ).toHaveAttribute("aria-pressed", "true");
  const savedPin = await page.evaluate(() =>
    window.localStorage.getItem("cv-manager-sidebar-pinned"),
  );
  expect(savedPin).toBe("true");

  await page.reload();
  await expect(sidebar).toBeVisible();
  await expect(sidebar).toHaveAttribute("data-sidebar-state", "pinned");
  await expect.poll(() => widthOf(rail)).toBe(240);
  expect(errors).toEqual([]);
});
