import {
  requireEvidenceContext,
  evidenceJson,
  evidenceBytes,
  evidencePrivatePath,
} from "../scripts/evidence.mjs";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import path from "node:path";
requireEvidenceContext();
const req = createRequire(import.meta.url);
const { chromium } = req("@playwright/test");
const fixture = JSON.parse(
  readFileSync(evidencePrivatePath(process.env.UI_REPAIR_FIXTURE), "utf8"),
);
const web = process.env.UI_REPAIR_PUBLIC;
assert(web && new URL(web).hostname === "127.0.0.1");
const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "vi-VN",
  reducedMotion: "reduce",
});
const page = await context.newPage();
page.setDefaultTimeout(30000);
let loginToken;
const checks = [],
  errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", async (response) => {
  if (response.url() === fixture.api + "/auth/v1/login" && response.ok())
    loginToken = (await response.json()).token;
});
const axe = req.resolve("axe-core/axe.min.js");
async function check(name, fn) {
  try {
    await fn();
    checks.push({ name, status: "passed" });
  } catch (e) {
    checks.push({ name, status: "failed", error: e.message });
  }
}
async function recheckScrolledContrast(name, initial) {
  if (!initial.incomplete.length) return;
  const observations = [];
  const pending = [];
  async function geometry(target) {
    return page.locator(target).evaluate((element) => {
      const region = element.closest(".staff-accounts-table-wrap");
      if (!region) return null;
      const rect = element.getBoundingClientRect();
      const box = region.getBoundingClientRect();
      const left = box.left + region.clientLeft;
      const top = box.top + region.clientTop;
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        clipLeft: Math.max(0, left),
        clipRight: Math.min(innerWidth, left + region.clientWidth),
        clipTop: Math.max(0, top),
        clipBottom: Math.min(innerHeight, top + region.clientHeight),
        scrollLeft: region.scrollLeft,
        scrollWidth: region.scrollWidth,
        clientWidth: region.clientWidth,
        regionRole: region.getAttribute("role"),
        regionTabIndex: region.tabIndex,
        overflowX: getComputedStyle(region).overflowX,
        regionFocused: document.activeElement === region,
        url: location.href,
        origin: location.origin,
        viewport: { width: innerWidth, height: innerHeight },
      };
    });
  }
  try {
    // Capture every original target before any scroll can change its clipping.
    for (const rule of initial.incomplete) {
      assert.equal(rule.id, "color-contrast", "Unexpected incomplete rule");
      assert(rule.nodes.length, "Incomplete rule has no targets");
      for (const node of rule.nodes) {
        assert.equal(node.target.length, 1, "Unsupported nested axe target");
        assert.equal(typeof node.target[0], "string");
        const key = JSON.stringify(node.target);
        assert(!pending.some((item) => item.key === key), "Duplicate target");
        const reasons = [...node.any, ...node.all, ...node.none];
        assert(reasons.length, "Incomplete target has no cause");
        for (const reason of reasons) {
          assert.equal(reason.id, "color-contrast");
          assert.equal(reason.data?.messageKey, "elmPartiallyObscured");
          assert.equal(reason.data.expectedContrastRatio, "4.5:1");
        }
        const target = page.locator(node.target[0]);
        assert.equal(await target.count(), 1, "Target must resolve uniquely");
        const before = await geometry(node.target[0]);
        assert(before, "Incomplete target is outside the account table");
        assert.equal(before.regionRole, "region");
        assert.equal(before.regionTabIndex, 0);
        assert(["auto", "scroll"].includes(before.overflowX));
        assert(before.scrollWidth > before.clientWidth + 1);
        assert(before.right > before.left && before.bottom > before.top);
        assert(before.clipRight > before.clipLeft);
        assert(
          before.left < before.clipLeft - 0.5 ||
            before.right > before.clipRight + 0.5,
          "Target is not horizontally clipped by its account-table region",
        );
        assert.equal(before.url, initial.url);
        assert.equal(before.origin, new URL(fixture.desktop).origin);
        pending.push({ key, node, before });
      }
    }
    for (const { node, before } of pending) {
      const target = page.locator(node.target[0]);
      const observation = {
        rule: "color-contrast",
        target: node.target,
        messageKey: "elmPartiallyObscured",
        before,
      };
      observations.push(observation);
      await target.evaluate((element, scrollLeft) => {
        const region = element.closest(".staff-accounts-table-wrap");
        region.scrollLeft = scrollLeft;
        region.scrollIntoView({ block: "nearest", inline: "nearest" });
        region.focus({ preventScroll: true });
      }, before.scrollLeft);
      const keyboardBefore = await geometry(node.target[0]);
      assert(
        keyboardBefore.regionFocused,
        "Scroll region did not receive focus",
      );
      assert(
        keyboardBefore.scrollLeft <
          keyboardBefore.scrollWidth - keyboardBefore.clientWidth - 1,
        "No remaining rightward scroll for keyboard proof",
      );
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction(
        ({ selector, scrollLeft }) =>
          document.querySelector(selector).closest(".staff-accounts-table-wrap")
            .scrollLeft >
          scrollLeft + 1,
        { selector: node.target[0], scrollLeft: keyboardBefore.scrollLeft },
      );
      await page.waitForTimeout(200);
      const keyboardAfter = await geometry(node.target[0]);
      observation.keyboard = {
        key: "ArrowRight",
        focused: keyboardBefore.regionFocused && keyboardAfter.regionFocused,
        before: keyboardBefore.scrollLeft,
        after: keyboardAfter.scrollLeft,
      };
      assert(observation.keyboard.focused);
      assert(observation.keyboard.after > observation.keyboard.before + 1);
      await target.evaluate((element) => {
        element.scrollIntoView({
          block: "center",
          inline: "center",
          behavior: "instant",
        });
      });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(resolve)),
      );
      observation.after = await geometry(node.target[0]);
      const after = observation.after;
      assert.equal(after.url, before.url);
      assert.equal(after.origin, before.origin);
      assert(after.left >= after.clipLeft - 0.5);
      assert(after.right <= after.clipRight + 0.5);
      assert(after.top >= after.clipTop - 0.5);
      assert(after.bottom <= after.clipBottom + 0.5);
      observation.result = await target.evaluate((element) =>
        window.axe.run(element, {
          runOnly: { type: "rule", values: ["color-contrast"] },
          resultTypes: ["violations", "incomplete", "passes", "inapplicable"],
        }),
      );
      const artifact = `${name}-contrast-target-${observations.length}`;
      observation.screenshot = artifact + ".png";
      evidenceJson(artifact + "-axe.json", observation.result);
      evidenceBytes(
        observation.screenshot,
        await page.screenshot({ fullPage: true }),
      );
      assert.deepEqual(observation.result.violations, []);
      assert.deepEqual(observation.result.incomplete, []);
      const passes = observation.result.passes
        .filter((rule) => rule.id === "color-contrast")
        .flatMap((rule) => rule.nodes)
        .filter(
          (passed) =>
            JSON.stringify(passed.target) === JSON.stringify(node.target),
        );
      assert(passes.length, "Exact initial target has no contrast pass node");
      const contrast = passes
        .flatMap((passed) => [...passed.any, ...passed.all, ...passed.none])
        .filter((passed) => passed.id === "color-contrast");
      assert(contrast.length, "No actual contrast pass data");
      for (const passed of contrast) {
        assert(Number.isFinite(passed.data?.contrastRatio));
        assert(passed.data.contrastRatio >= 4.5);
        assert.equal(passed.data.expectedContrastRatio, "4.5:1");
        assert.equal(typeof passed.data.fgColor, "string");
        assert.equal(typeof passed.data.bgColor, "string");
      }
    }
    assert.equal(observations.length, pending.length);
  } finally {
    evidenceJson(`${name}-scroll-contrast.json`, {
      schema: "cv-ui-contrast-scroll/v1",
      observations,
    });
  }
}
async function audit(name) {
  await page.evaluate(
    (source) => {
      const script = document.createElement("script");
      const nonce = document.querySelector("script[nonce]")?.nonce;
      if (nonce) script.nonce = nonce;
      script.textContent = source;
      document.head.append(script);
    },
    readFileSync(axe, "utf8"),
  );
  const result = await page.evaluate(() =>
    window.axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      },
    }),
  );
  evidenceJson(name + "-axe.json", result);
  evidenceBytes(name + ".png", await page.screenshot({ fullPage: true }));
  assert.deepEqual(
    result.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => n.target),
    })),
    [],
  );
  await recheckScrolledContrast(name, result);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "horizontal overflow",
  );
}
try {
  await page.goto(fixture.desktop, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("textbox", { name: "Tên đăng nhập", exact: true })
    .fill(fixture.login);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await page.getByRole("heading", { name: "Tổng quan", exact: true }).waitFor();
  await check(
    "settings selection clears the previous navigation marker",
    async () => {
      await page.evaluate(() => {
        location.hash = "review";
      });
      await page
        .getByRole("heading", { name: "Đánh giá hồ sơ", exact: true })
        .waitFor();
      await page.evaluate(() => {
        location.hash = "settings";
      });
      await page
        .getByRole("button", { name: "Thêm tài khoản", exact: true })
        .waitFor();
      assert.equal(
        await page
          .locator(".animated-navigation")
          .getAttribute("data-indicator-ready"),
        "false",
      );
      assert.equal(
        await page
          .getByRole("button", { name: "Cài đặt", exact: true })
          .getAttribute("aria-current"),
        "page",
      );
    },
  );
  await check(
    "account dialog localized close, focus trap and Escape restore",
    async () => {
      const open = page.getByRole("button", {
        name: "Thêm tài khoản",
        exact: true,
      });
      await open.click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await audit("account-dialog");
      assert((await dialog.locator("input").count()) > 0);
      await page.keyboard.press("Shift+Tab");
      assert(
        await page.evaluate(
          () => document.activeElement.closest("dialog,[role=dialog]") !== null,
        ),
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert(await open.evaluate((e) => document.activeElement === e));
    },
  );
  await check(
    "company form fields, accessibility and Escape close",
    async () => {
      await page.evaluate(() => {
        location.hash = "companies";
      });
      await page
        .getByRole("button", { name: "Thêm công ty", exact: true })
        .waitFor();
      await page
        .getByRole("button", { name: "Thêm công ty", exact: true })
        .click();
      const name = page.getByRole("textbox", {
        name: "Tên công ty",
        exact: true,
      });
      await name.fill("CÔNG TY KIỂM THỬ KHẢ NĂNG TIẾP CẬN");
      await audit("company-form");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    },
  );
  for (const width of [1280, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: width >= 1024 ? 800 : 844 });
    for (const route of [
      "overview",
      "positions",
      "compare",
      "reports",
      "settings",
    ]) {
      await check(`staff ${route} ${width}`, async () => {
        await page.evaluate((r) => {
          location.hash = r;
        }, route);
        await page.waitForTimeout(250);
        if (route === "settings") {
          await page
            .getByRole("button", { name: "Thêm tài khoản", exact: true })
            .waitFor();
          // The control appears when rights load, before its separate list read.
          await page
            .getByRole("button", {
              name: `Chỉnh sửa tài khoản ${fixture.login}`,
              exact: true,
            })
            .waitFor();
        }
        await page.evaluate(() => document.activeElement?.blur());
        await audit(`staff-${route}-${width}`);
      });
    }
  }
  await check(
    "200 percent text remains readable without page overflow",
    async () => {
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.evaluate(() => {
        location.hash = "settings";
        document.documentElement.style.fontSize = "200%";
      });
      await page
        .getByRole("button", { name: "Thêm tài khoản", exact: true })
        .waitFor();
      await audit("staff-settings-text-200");
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "";
      });
    },
  );
  await context.clearCookies();
  for (const width of [1280, 390, 360, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
    for (const route of ["jobs", "apply", "receipt", "tracking"]) {
      await check(`public ${route} ${width}`, async () => {
        await page.goto(web + "/#" + route, {
          waitUntil: "networkidle",
          timeout: 120000,
        });
        await page.locator("main h1").waitFor();
        const hash = await page.evaluate(() => location.hash);
        await page
          .getByRole("link", { name: "Đến nội dung chính", exact: true })
          .focus();
        await page.keyboard.press("Enter");
        assert.equal(await page.evaluate(() => location.hash), hash);
        assert.equal(
          await page.evaluate(() => document.activeElement.id),
          "public-content",
        );
        await page.keyboard.press("Tab");
        assert.equal(
          await page.evaluate(
            () => document.activeElement.closest("nav") !== null,
          ),
          false,
          "Skip must bypass public navigation, not return to its first control",
        );
        await page.evaluate(() => document.activeElement.blur());
        await audit(`web-${route}-${width}`);
      });
    }
  }
  await check(
    "forced colors retains selected control and keyboard outlines",
    async () => {
      await page.emulateMedia({ forcedColors: "active" });
      await page.goto(web + "/#tracking");
      await page
        .getByRole("button", { name: "Tra cứu hồ sơ", exact: true })
        .first()
        .focus();
      evidenceBytes(
        "web-forced-colors.png",
        await page.screenshot({ fullPage: true }),
      );
      const style = await page
        .getByRole("button", { name: "Tra cứu hồ sơ", exact: true })
        .first()
        .evaluate((e) => {
          const s = getComputedStyle(e);
          return { outline: s.outlineStyle, border: s.borderStyle };
        });
      assert(style.outline !== "none" || style.border !== "none");
    },
  );
  await check("no runtime exceptions across desktop/public", async () =>
    assert.deepEqual(errors, []),
  );
} finally {
  if (loginToken) {
    const r = await context.request.post(fixture.api + "/auth/v1/logout", {
      headers: { Authorization: "Bearer " + loginToken },
    });
    checks.push({
      name: "owned HTTP session revoked during cleanup",
      status: r.ok() ? "passed" : "failed",
    });
  }
  await browser.close();
  evidenceJson("results.json", {
    checks,
    errors,
    scope:
      "Actual browser/frontend, owned real SQL/API; no native or full WCAG certification",
  });
}
console.log(JSON.stringify(checks, null, 2));
if (!checks.length || checks.some((c) => c.status !== "passed"))
  process.exitCode = 1;
