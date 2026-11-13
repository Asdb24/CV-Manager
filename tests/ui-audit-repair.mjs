import {
  requireEvidenceContext,
  evidenceJson,
  evidenceBytes,
  evidencePrivatePath,
} from "../scripts/evidence.mjs";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
requireEvidenceContext();
const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test");
const fixture = JSON.parse(
  readFileSync(evidencePrivatePath(process.env.UI_REPAIR_FIXTURE), "utf8"),
);
const browser = await chromium.launch();
const checks = [];
const errors = [];
const axe = require.resolve("axe-core/axe.min.js");
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  locale: "vi-VN",
  reducedMotion: "reduce",
});
let loginToken;
const page = await context.newPage();
page.on("response", async (response) => {
  if (response.url() === fixture.api + "/auth/v1/login" && response.ok())
    loginToken = (await response.json()).token;
});
page.setDefaultTimeout(60000);
page.on("pageerror", (e) => errors.push(e.message));
async function check(name, fn) {
  try {
    await fn();
    checks.push({ name, status: "passed" });
  } catch (e) {
    checks.push({ name, status: "failed", error: e.message });
  }
}
async function skip() {
  const hash = await page.evaluate(() => location.hash);
  await page.keyboard.press("Control+Home");
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Tab");
  // Start at the actual skip link without relying on current focus after a route.
  const link = page.getByRole("link", {
    name: "Đến nội dung chính",
    exact: true,
  });
  await link.focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => location.hash), hash);
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    "workspace-main",
  );
}
try {
  await page.goto(fixture.desktop + "/#__proto__", {
    waitUntil: "domcontentloaded",
    timeout: 120000,
  });
  await page
    .getByRole("textbox", { name: "Tên đăng nhập", exact: true })
    .fill(fixture.login);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await page.getByRole("heading", { name: "Tổng quan", exact: true }).waitFor();
  await check(
    "invalid initial route is recovered after real HTTP login",
    async () =>
      assert.equal(await page.locator("main h1").innerText(), "Tổng quan"),
  );
  for (const hash of [
    "#constructor",
    "#toString",
    "#__proto__",
    "#unexpected",
  ]) {
    await check("safe hash " + hash, async () => {
      await page.evaluate((h) => {
        location.hash = h;
      }, hash);
      await page
        .getByRole("heading", { name: "Tổng quan", exact: true })
        .waitFor();
      assert.equal(await page.locator("main").count(), 1);
    });
  }
  const routes = [
    "overview",
    "companies",
    "positions",
    "candidates",
    "review",
    "compare",
    "reports",
    "settings",
  ];
  for (const route of routes) {
    await check("skip preserves route " + route, async () => {
      await page.evaluate((r) => {
        location.hash = r;
      }, route);
      await page.waitForTimeout(150);
      await skip();
    });
  }
  await check("skip preserves selected company deep link", async () => {
    await page.evaluate((id) => {
      location.hash = "companies/" + id;
    }, fixture.company_id);
    await page
      .getByRole("heading", {
        name: "DOANH NGHIỆP KIỂM THỬ GIAO DIỆN",
        exact: true,
      })
      .waitFor();
    await skip();
  });
  for (const size of [
    { width: 1280, height: 800 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    for (const route of [
      "overview",
      "companies",
      "candidates",
      "review",
      "settings",
    ]) {
      await check(`${route} ${size.width} render/axe`, async () => {
        await page.evaluate((r) => {
          location.hash = r;
        }, route);
        await page.waitForTimeout(300);
        await page.evaluate(() => document.fonts.ready);
        await page.addScriptTag({ path: axe });
        const result = await page.evaluate(() =>
          window.axe.run(document, {
            runOnly: {
              type: "tag",
              values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
            },
          }),
        );
        evidenceJson(`${route}-${size.width}-axe.json`, result);
        evidenceBytes(
          `${route}-${size.width}.png`,
          await page.screenshot({ fullPage: true }),
        );
        assert.deepEqual(
          result.violations.map((v) => ({
            id: v.id,
            targets: v.nodes.map((n) => n.target),
          })),
          [],
        );
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          "page-wide horizontal overflow",
        );
      });
    }
  }
  await check("tabs expose a visible keyboard focus", async () => {
    await page.evaluate(() => {
      location.hash = "review";
    });
    const tab = page.getByRole("tab", { name: "Câu hỏi", exact: true });
    await tab.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(() => {
      const e = document.activeElement,
        s = getComputedStyle(e);
      return {
        role: e?.getAttribute("role"),
        outline: s.outlineStyle,
        width: s.outlineWidth,
      };
    });
    assert.equal(focus.role, "tabpanel");
    assert.notEqual(focus.outline, "none");
    assert(parseFloat(focus.width) >= 2);
  });
  await check("no page-level runtime errors", async () =>
    assert.deepEqual(errors, []),
  );
} finally {
  if (loginToken) {
    const response = await context.request.post(
      fixture.api + "/auth/v1/logout",
      { headers: { Authorization: "Bearer " + loginToken } },
    );
    checks.push({
      name: "owned HTTP session revoked during cleanup",
      status: response.ok() ? "passed" : "failed",
    });
  }
  await browser.close();
  evidenceJson("results.json", {
    scope:
      "Actual current desktop source + actual API/PostgreSQL, synthetic owned data; browser only, no native claim",
    checks,
    errors,
  });
}
console.log(
  JSON.stringify(
    checks.map((c) => ({ name: c.name, status: c.status, error: c.error })),
    null,
    2,
  ),
);
if (checks.some((c) => c.status !== "passed")) process.exitCode = 1;
