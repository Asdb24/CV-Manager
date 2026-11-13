import { randomUUID } from "node:crypto";
import {
  requireEvidenceContext,
  evidenceJson,
  evidenceBytes,
  evidencePrivatePath,
} from "../scripts/evidence.mjs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
requireEvidenceContext();
const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test");
const fixture = JSON.parse(
  readFileSync(evidencePrivatePath(process.env.UI_REPAIR_FIXTURE), "utf8"),
);
const checks = [],
  windows = [];
for (const small of [false, true]) {
  const reservation = createServer();
  await new Promise((r) => reservation.listen(0, "127.0.0.1", r));
  const port = reservation.address().port;
  await new Promise((r) => reservation.close(r));
  const profile = path.join(
    path.dirname(evidencePrivatePath(fixture.config)),
    `${small ? "native-small" : "native-large"}-${randomUUID()}`,
  );
  const exe = path.resolve(
    "apps/desktop/src-tauri/target/debug/agency-cv-shell.exe",
  );
  const child = spawn(exe, small ? ["--inspection-small-window"] : [], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,
      WEBVIEW2_USER_DATA_FOLDER: profile,
    },
    stdio: "ignore",
  });
  let browser, token;
  try {
    let ready = false;
    const until = Date.now() + 30000;
    while (Date.now() < until && !ready) {
      try {
        ready = (await fetch(`http://127.0.0.1:${port}/json/version`)).ok;
      } catch {}
      if (!ready) await new Promise((r) => setTimeout(r, 250));
    }
    assert(ready, "owned WebView2 CDP did not become ready");
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0];
    const page = context.pages()[0];
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", async (response) => {
      if (response.url() === fixture.api + "/auth/v1/login" && response.ok())
        token = (await response.json()).token;
    });
    await page
      .getByRole("main", { name: "Đăng nhập nhân viên", exact: true })
      .waitFor();
    await page
      .getByRole("textbox", { name: "Tên đăng nhập", exact: true })
      .fill(fixture.login);
    await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await page
      .getByRole("heading", { name: "Tổng quan", exact: true })
      .waitFor();
    const enabledBackground = await page
      .getByRole("button", { name: "Xem ứng viên", exact: true })
      .evaluate((e) => getComputedStyle(e).backgroundColor);
    const dimensions = await page.evaluate(() => ({
      innerWidth,
      innerHeight,
      outerWidth,
      outerHeight,
      dpr: devicePixelRatio,
      url: location.origin,
    }));
    windows.push({
      pid: child.pid,
      configuredLogicalSize: small ? "1024x768" : "1280x800",
      ...dimensions,
    });
    const topAlignment = [];
    for (const route of [
      "overview",
      "companies",
      "positions",
      "candidates",
      "review",
      "compare",
      "reports",
      "settings",
    ]) {
      await page.evaluate((r) => {
        location.hash = r;
      }, route);
      await page.waitForTimeout(200);
      const hash = await page.evaluate(() => location.hash);
      await page
        .getByRole("link", { name: "Đến nội dung chính", exact: true })
        .focus();
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => location.hash), hash);
      assert.equal(
        await page.evaluate(() => document.activeElement.id),
        "workspace-main",
      );
      await page.evaluate(() => window.scrollTo(0, 0));
      const geometry = await page.locator("#workspace-main").evaluate((e) => ({
        top: e.getBoundingClientRect().top,
        parentTop: e.parentElement.getBoundingClientRect().top,
        height: e.getBoundingClientRect().height,
      }));
      assert(
        Math.abs(geometry.top - geometry.parentTop) <= 1,
        "Native business content must stay anchored to the layout top",
      );
      topAlignment.push({ route, ...geometry });
      checks.push({
        name: `native ${small ? "small" : "large"} skip ${route}`,
        status: "passed",
      });
    }
    evidenceJson(
      `native-top-alignment-${small ? "small" : "large"}.json`,
      topAlignment,
    );
    checks.push({
      name: `native ${small ? "small" : "large"} content top aligned`,
      status: "passed",
    });
    await page.evaluate(() => {
      location.hash = "__proto__";
    });
    await page
      .getByRole("heading", { name: "Tổng quan", exact: true })
      .waitFor();
    assert.deepEqual(errors, []);
    checks.push({
      name: `native ${small ? "small" : "large"} malformed-route render`,
      status: "passed",
    });
    await page.evaluate(() => document.activeElement.blur());
    evidenceBytes(
      small ? "native-1024.png" : "native-1280.png",
      await page.screenshot({ fullPage: true }),
    );
    const radius = await page
      .locator(".overview-readiness")
      .evaluate((e) => getComputedStyle(e).borderRadius);
    assert.notEqual(radius, "0px");
    checks.push({
      name: `native production radius ${small ? "small" : "large"}`,
      status: "passed",
      radius,
    });
    await page.evaluate((id) => {
      location.hash = "candidates/" + id;
    }, fixture.candidate_id);
    const profile = page.getByRole("article", {
      name: "Chi tiết ứng viên",
      exact: true,
    });
    await profile.waitFor();
    const dates = await profile.locator("time[datetime]").evaluateAll((nodes) =>
      nodes
        .filter((e) => e.getClientRects().length)
        .map((e) => ({
          source: e.dateTime,
          text: e.innerText,
        })),
    );
    assert(dates.length > 0);
    assert(
      dates.every((d) => /GMT|UTC/.test(d.text) && !/^\d{4}-/.test(d.text)),
    );
    evidenceJson(
      `native-profile-dates-${small ? "small" : "large"}.json`,
      dates,
    );
    evidenceBytes(
      `native-profile-${small ? "small" : "large"}.png`,
      await page.screenshot({ fullPage: true }),
    );
    checks.push({
      name: `native profile readable dates ${small ? "small" : "large"}`,
      status: "passed",
    });
    await page.evaluate((id) => {
      location.hash = "positions/" + id;
    }, fixture.company_id);
    const positionResponse = await fetch(
      fixture.api +
        "/staff/v1/companies/" +
        fixture.company_id +
        "/positions/" +
        fixture.position_id,
      { headers: { Authorization: "Bearer " + token } },
    );
    assert.equal(positionResponse.status, 200);
    const expectedPosition = await positionResponse.json();
    await page
      .locator(".staff-position-item")
      .filter({ hasText: expectedPosition.title })
      .first()
      .click();
    await page
      .locator(".staff-position-detail")
      .getByRole("heading", { name: expectedPosition.title, exact: true })
      .waitFor();
    const jdText = page.locator(
      ".staff-position-detail .live-position-content",
    );
    await jdText.waitFor();
    assert((await jdText.innerText()).trim().length > 0);
    const create = page.getByRole("button", {
      name: "Tạo vị trí mới",
      exact: true,
    });
    await create.waitFor();
    const createBounds = await create.boundingBox();
    assert(
      createBounds &&
        createBounds.y >= 0 &&
        createBounds.y + createBounds.height <= dimensions.innerHeight,
    );
    evidenceBytes(
      `native-positions-${small ? "small" : "large"}.png`,
      await page.screenshot({ fullPage: true }),
    );
    checks.push({
      name: `native position create reachable ${small ? "small" : "large"}`,
      status: "passed",
    });
    await page.evaluate(() => {
      location.hash = "review";
    });
    await page.getByRole("tab", { name: "Đánh giá", exact: true }).waitFor();
    const tabLines = await page.getByRole("tab").evaluateAll((elements) =>
      elements.map((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return {
          text: element.textContent,
          lines: range.getClientRects().length,
        };
      }),
    );
    assert.equal(tabLines.length, 3);
    assert(
      tabLines.every((tab) => tab.lines === 1),
      "Native short tab labels remain on one line without shrinking type",
    );
    const disabled = [];
    for (const name of ["Sửa đánh giá", "Tạo phiên bản mới"]) {
      const control = page.getByRole("button", { name, exact: true });
      assert(await control.isDisabled());
      const background = await control.evaluate(
        (e) => getComputedStyle(e).backgroundColor,
      );
      assert.notEqual(background, enabledBackground);
      disabled.push({ name, disabled: true, background, enabledBackground });
    }
    assert.deepEqual(errors, []);
    evidenceJson(`native-disabled-${small ? "small" : "large"}.json`, disabled);
    evidenceBytes(
      `native-review-${small ? "small" : "large"}.png`,
      await page.screenshot({ fullPage: true }),
    );
    checks.push({
      name: `native disabled actions distinct ${small ? "small" : "large"}`,
      status: "passed",
    });
  } catch (e) {
    checks.push({
      name: `native ${small ? "small" : "large"} failure`,
      status: "failed",
      error: e.message,
    });
  } finally {
    if (token) {
      const response = await fetch(fixture.api + "/auth/v1/logout", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      });
      checks.push({
        name: `native session cleanup ${small ? "small" : "large"}`,
        status: response.ok ? "passed" : "failed",
      });
    }
    if (browser) await browser.close().catch(() => {});
    if (child.exitCode === null) {
      await new Promise((resolve) => {
        const stop = spawn(
          "taskkill",
          ["/PID", String(child.pid), "/T", "/F"],
          { stdio: "ignore", windowsHide: true },
        );
        stop.once("exit", resolve);
      });
    }
  }
}
evidenceJson("results.json", {
  scope:
    "Owned actual debug Tauri/WebView2 processes with built production assets, real SQL/API and synthetic records; WebView2 content screenshots, not Windows titlebar captures",
  windows,
  checks,
});
console.log(JSON.stringify({ windows, checks }, null, 2));
if (checks.some((x) => x.status !== "passed")) process.exitCode = 1;
