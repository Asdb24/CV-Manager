import { evidenceScratch } from "../../scripts/evidence.mjs";
import { test, expect, type Page } from "@playwright/test";
import { projection } from "../../scripts/config.mjs";
import path from "node:path";
import { observeContrast } from "./contrast";

const client = projection(
  "desktop",
  process.env["APP_CONFIG_FILE"],
  process.env["APP_PROFILE"],
);
const screenshots = evidenceScratch("screenshots");

async function geometry(page: Page) {
  return page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio,
    scroll: document.documentElement.scrollWidth,
    theme: document.querySelector(".cv-theme")?.getAttribute("data-theme"),
  }));
}

async function bounded(page: Page) {
  const result = await geometry(page);
  expect(result.scroll).toBeLessThanOrEqual(result.width);
  expect(result.scale).toBe(1);
}

for (const colorScheme of ["light", "dark"] as const) {
  for (const [width, height] of [
    [1280, 800],
    [1024, 768],
  ] as const) {
    test(`design desktop ${String(width)}x${String(height)} ${colorScheme}: shared patterns and no API`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      const errors: string[] = [];
      const requests: string[] = [];
      page.on("pageerror", (error) => {
        errors.push(error.message);
      });
      page.on("request", (request) => {
        if (request.url().startsWith(client.api_origin))
          requests.push(request.url());
      });
      await page.goto(`${client.desktop_origin}/#design-preview`);
      await expect(
        page.getByRole("heading", { name: "Công ty", exact: true }),
      ).toBeVisible();
      await expect(page.locator(".cv-theme")).toHaveAttribute(
        "data-theme",
        colorScheme,
      );
      await expect(
        page.getByRole("complementary", { name: "Phạm vi bản mẫu" }),
      ).toContainText("không gửi hoặc lưu dữ liệu");
      await expect(
        page.getByText(
          "Công ty mẫu Nghiên cứu và Phát triển Công nghệ Thông tin Phương Nam",
          { exact: true },
        ),
      ).toBeVisible();
      await bounded(page);
      if (width === 1024) {
        const scroll = page.getByRole("region", {
          name: "Danh sách công ty mẫu, có thể cuộn ngang",
        });
        await scroll.focus();
        await page.keyboard.press("ArrowRight");
        await expect
          .poll(() => scroll.evaluate((node) => node.scrollLeft))
          .toBeGreaterThan(0);
        await expect(
          page.getByRole("button", { name: "Thêm mẫu", exact: true }),
        ).toBeVisible();
        await scroll.evaluate((node) => {
          node.scrollLeft = 0;
        });
      }
      await page.screenshot({
        path: path.join(
          screenshots,
          `desktop-companies-${String(width)}x${String(height)}-${colorScheme}.png`,
        ),
        fullPage: true,
      });
      await page
        .getByLabel("Tìm công ty mẫu", { exact: true })
        .fill("không có công ty mẫu này");
      await expect(page.getByRole("status")).toContainText(
        "Chưa có mục phù hợp",
      );
      await page.getByLabel("Tìm công ty mẫu", { exact: true }).fill("");
      const trigger = page.getByRole("button", {
        name: "Thêm mẫu",
        exact: true,
      });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press("Tab");
        expect(
          await dialog.evaluate((node) =>
            node.contains(document.activeElement),
          ),
        ).toBe(true);
      }
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press("Shift+Tab");
        expect(
          await dialog.evaluate((node) =>
            node.contains(document.activeElement),
          ),
        ).toBe(true);
      }
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused();
      await page.getByRole("tab", { name: "Công ty", exact: true }).focus();
      await page.keyboard.press("End");
      await expect(
        page.getByRole("tab", { name: "Thành phần", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("Space");
      await expect(
        page.getByRole("tab", { name: "Thành phần", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Home");
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("tab", { name: "Công ty", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowRight");
      await expect(
        page.getByRole("tab", { name: "Công ty", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(
        page.getByLabel("Ví dụ trạng thái", { exact: true }),
      ).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(
        page.getByRole("tab", { name: "Công ty", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("tab", { name: "Vị trí", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      for (const [label, heading] of [
        ["Vị trí", "Vị trí"],
        ["Ứng viên", "Ứng viên"],
        ["PDF và đánh giá", "PDF và đánh giá"],
        ["Đăng nhập", "Đăng nhập"],
        ["Thành phần", "Thành phần"],
      ] as const) {
        await page.getByRole("tab", { name: label, exact: true }).click();
        await expect(
          page.getByRole("heading", { name: heading, exact: true, level: 1 }),
        ).toBeVisible();
        await bounded(page);
        const contrast = await observeContrast(page);
        for (const item of contrast)
          expect(
            item.ratio,
            `${item.tag}: ${item.text}`,
          ).toBeGreaterThanOrEqual(4.5);
        await testInfo.attach(`actual-control-text-contrast-${label}`, {
          body: JSON.stringify(contrast),
          contentType: "application/json",
        });
        await page.screenshot({
          path: path.join(
            screenshots,
            `desktop-${label}-${String(width)}x${String(height)}-${colorScheme}.png`,
          ),
          fullPage: true,
        });
        if (label === "Đăng nhập") {
          await page
            .getByRole("button", { name: "Xem phản hồi", exact: true })
            .click();
          await expect(
            page.getByLabel("Tên đăng nhập", { exact: true }),
          ).toBeFocused();
          await expect(
            page.getByLabel("Tên đăng nhập", { exact: true }),
          ).toHaveAttribute("aria-invalid", "true");
          const linked = await page
            .getByLabel("Tên đăng nhập", { exact: true })
            .getAttribute("aria-describedby");
          expect(linked).toBeTruthy();
          await page
            .getByLabel("Tên đăng nhập", { exact: true })
            .fill("synthetic-design-user");
          await page
            .getByLabel("Mật khẩu", { exact: true })
            .fill("synthetic-design-password");
          await page
            .getByRole("button", { name: "Xem phản hồi", exact: true })
            .click();
          await expect(page.getByRole("status")).toContainText(
            "Không có thông tin đăng nhập",
          );
        }
      }
      await page.getByRole("button", { name: "Thao tác chính" }).focus();
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("status").filter({ hasText: "Phản hồi nút mẫu" }),
      ).toContainText("Đã kích hoạt nút chính");
      await page
        .getByLabel("Giao diện", { exact: true })
        .selectOption(colorScheme === "light" ? "dark" : "light");
      await page
        .getByLabel("Khoảng cách", { exact: true })
        .selectOption("compact");
      await expect(page.locator(".cv-theme")).toHaveAttribute(
        "data-density",
        "compact",
      );
      await page
        .getByLabel("Giao diện", { exact: true })
        .selectOption("system");
      await expect(page.locator(".cv-theme")).toHaveAttribute(
        "data-theme",
        colorScheme,
      );
      for (const state of [
        "loading",
        "empty",
        "validation",
        "denied",
        "expired",
        "conflict",
        "unavailable",
        "confirmed",
      ]) {
        await page
          .getByLabel("Ví dụ trạng thái", { exact: true })
          .selectOption(state);
        await expect(
          page.getByText("Ví dụ:", { exact: false }).first(),
        ).toBeVisible();
        if (state === "denied" || state === "expired")
          await expect(page.locator(".cv-pattern-content")).toHaveCount(0);
        await bounded(page);
      }
      expect(requests).toEqual([]);
      expect(errors).toEqual([]);
      await testInfo.attach("browser-viewport-and-preview-network", {
        body: JSON.stringify({ ...(await geometry(page)), requests, errors }),
        contentType: "application/json",
      });
    });
  }
  for (const [width, height] of [
    [390, 844],
    [360, 800],
  ] as const) {
    test(`design public ${String(width)}x${String(height)} ${colorScheme}: browse/application controls without intake`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      const requests: string[] = [];
      const errors: string[] = [];
      page.on("request", (request) => {
        if (
          request.url().includes("/api/") ||
          request.url().startsWith(client.api_origin)
        )
          requests.push(request.url());
      });
      page.on("pageerror", (error) => {
        errors.push(error.message);
      });
      const response = await page.goto(`${client.web_origin}/design-preview`);
      expect(response?.headers()["cache-control"]).toContain("no-store");
      expect(response?.headers()["content-security-policy"]).toContain(
        "frame-ancestors 'none'",
      );
      await expect(
        page.getByRole("heading", { name: "Việc làm", level: 1 }),
      ).toBeVisible();
      await bounded(page);
      const contrast = await observeContrast(page);
      for (const item of contrast)
        expect(item.ratio, `${item.tag}: ${item.text}`).toBeGreaterThanOrEqual(
          4.5,
        );
      await testInfo.attach("actual-control-text-contrast", {
        body: JSON.stringify(contrast),
        contentType: "application/json",
      });
      await page.screenshot({
        path: path.join(
          screenshots,
          `public-browse-${String(width)}x${String(height)}-${colorScheme}.png`,
        ),
        fullPage: true,
      });
      await page
        .getByLabel("Tìm việc làm mẫu", { exact: true })
        .fill("không có vị trí mẫu này");
      await expect(page.getByRole("status")).toContainText(
        "Chưa có vị trí phù hợp",
      );
      await page.getByRole("tab", { name: "Ứng tuyển", exact: true }).click();
      await expect(
        page.getByRole("tab", { name: "Ứng tuyển", exact: true }),
      ).toHaveAttribute("tabindex", "0");
      const checkbox = page.getByRole("checkbox", {
        name: "Ví dụ chấp thuận mục đích tuyển dụng",
      });
      await expect(checkbox).not.toBeChecked();
      await page
        .getByRole("button", { name: "Xem phản hồi", exact: true })
        .click();
      await expect(page.getByLabel("Họ và tên", { exact: true })).toBeFocused();
      await page
        .getByLabel("Họ và tên", { exact: true })
        .fill(
          "Nhân vật tổng hợp thử biểu mẫu có tên dài nhiều âm tiết tiếng Việt",
        );
      await page
        .getByLabel("Email", { exact: true })
        .fill("synthetic-design@example.invalid");
      const choice = page.waitForEvent("filechooser");
      await page.getByLabel("CV dạng PDF", { exact: true }).focus();
      await page.keyboard.press("Enter");
      await (
        await choice
      ).setFiles({
        name: "synthetic-design.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\nSYNTHETIC DESIGN METADATA ONLY"),
      });
      await checkbox.focus();
      await page.keyboard.press("Space");
      await expect(checkbox).toBeChecked();
      await page
        .getByRole("button", { name: "Xem phản hồi", exact: true })
        .click();
      await expect(page.getByRole("status")).toContainText(
        "Không có thông tin đăng nhập, hồ sơ hay chấp thuận",
      );
      await bounded(page);
      for (const item of await observeContrast(page))
        expect(item.ratio, `${item.tag}: ${item.text}`).toBeGreaterThanOrEqual(
          4.5,
        );
      await page.screenshot({
        path: path.join(
          screenshots,
          `public-apply-${String(width)}x${String(height)}-${colorScheme}.png`,
        ),
        fullPage: true,
      });
      for (const state of [
        "loading",
        "empty",
        "validation",
        "denied",
        "expired",
        "conflict",
        "unavailable",
        "confirmed",
      ]) {
        await page
          .getByLabel("Ví dụ trạng thái", { exact: true })
          .selectOption(state);
        await bounded(page);
      }
      expect(requests).toEqual([]);
      expect(errors).toEqual([]);
      await testInfo.attach("mobile-preview-network-and-geometry", {
        body: JSON.stringify({ ...(await geometry(page)), requests, errors }),
        contentType: "application/json",
      });
    });
  }
}

test("real shell rejects duplicate same-tick health checks and stale replies", async ({
  page,
}) => {
  await page.goto(client.desktop_origin);
  let release: (() => void) | undefined;
  let start: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  let count = 0;
  await page.route(`${client.api_origin}/live`, async (route) => {
    count++;
    const response = await route.fetch(); // Real API response; held only to exercise concurrent UI input.
    start?.();
    await gate;
    await route.fulfill({ response });
  });
  await page
    .getByRole("button", { name: "Kiểm tra kết nối" })
    .evaluate((node) => {
      const button = node as HTMLButtonElement;
      button.click();
      button.click();
    });
  await started;
  expect(count).toBe(1);
  await page
    .getByRole("button", { name: "Xem mẫu thiết kế", exact: true })
    .click();
  release?.();
  await expect(
    page.getByRole("heading", { name: "Công ty", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Dịch vụ có phản hồi", { exact: false }),
  ).toHaveCount(0);
});
