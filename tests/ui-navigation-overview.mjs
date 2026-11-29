import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import {
  requireEvidenceContext,
  evidencePrivatePath,
  evidenceJson,
  evidenceBytes,
} from "../scripts/evidence.mjs";

requireEvidenceContext();
const fixture = JSON.parse(
  readFileSync(evidencePrivatePath(process.env.NAV_OVERVIEW_FIXTURE), "utf8"),
);
const native = process.env.NAV_OVERVIEW_CDP;
const checks = [];
const errors = [];
const browser = native
  ? await chromium.connectOverCDP(native)
  : await chromium.launch({ headless: true });
let page;
let loginToken;
try {
  const context = native
    ? browser.contexts()[0]
    : await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = native ? context.pages()[0] : await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", async (response) => {
    if (response.url() === `${fixture.api}/auth/v1/login` && response.ok()) {
      loginToken = (await response.json()).token;
    }
  });
  if (!native) await page.goto(fixture.desktop);
  await page
    .getByRole("textbox", { name: "Tên đăng nhập", exact: true })
    .fill(fixture.login);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await page.getByRole("heading", { name: "Tổng quan", exact: true }).waitFor();

  const layouts = native
    ? [await page.evaluate(() => [innerWidth, innerHeight])]
    : [
        [1280, 800],
        [1024, 768],
        [1440, 900],
      ];
  for (const [width, height] of layouts) {
    if (!native) await page.setViewportSize({ width, height });
    for (const route of [
      "overview",
      "candidates",
      "companies",
      "positions",
      "review",
      "compare",
      "reports",
      "settings",
    ]) {
      await page.evaluate((route) => {
        location.hash = route;
      }, route);
      await page.waitForTimeout(250);
      await page.evaluate(() => scrollTo(0, 0));
      const geometry = await page.evaluate(() => {
        const main = document.querySelector("#workspace-main");
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          top: main.getBoundingClientRect().top,
          parentTop: main.parentElement.getBoundingClientRect().top,
          heading: main.querySelector("h1")?.textContent,
        };
      });
      assert(geometry.overflow <= 1, `${route}: page-wide horizontal overflow`);
      assert(
        Math.abs(geometry.top - geometry.parentTop) <= 1,
        `${route}: vertically centered content`,
      );
      assert(geometry.heading, `${route}: missing heading`);
      checks.push({ id: `${width}x${height}/${route}`, geometry });
    }
    await page.evaluate(() => {
      location.hash = "overview";
    });
    await page
      .getByRole("button", { name: "Xem ứng viên", exact: true })
      .waitFor();
    await evidenceBytes(
      `screenshots/${width}x${height}-overview.png`,
      await page.screenshot(),
    );
    const nav = page.getByRole("navigation", { name: "Điều hướng phần mềm" });
    const icons = await nav.locator("button > svg").evaluateAll((icons) =>
      icons.map((icon) => ({
        width: icon.getBoundingClientRect().width,
        height: icon.getBoundingClientRect().height,
        stroke: icon.getAttribute("stroke-width"),
        hidden: icon.getAttribute("aria-hidden"),
      })),
    );
    assert.equal(icons.length, 7);
    assert(
      icons.every(
        (icon) =>
          icon.width === 20 &&
          icon.height === 20 &&
          icon.stroke === "1.75" &&
          icon.hidden === "true",
      ),
    );
    checks.push({ id: `${width}x${height}/coherent-icons`, icons });
    for (const [route, action] of [
      ["candidates", "Thêm ứng viên"],
      ["companies", "Thêm công ty"],
      ["settings", "Thêm tài khoản"],
    ]) {
      await page.evaluate((route) => {
        location.hash = route;
      }, route);
      await page.getByRole("button", { name: action, exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      const bounds = await dialog.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: innerWidth,
          height: innerHeight,
          overflow: element.scrollWidth - element.clientWidth,
        };
      });
      assert(
        bounds.left >= -1 &&
          bounds.right <= bounds.width + 1 &&
          bounds.top >= -1 &&
          bounds.bottom <= bounds.height + 1 &&
          bounds.overflow <= 1,
        `${route}: dialog clips at ${width}`,
      );
      await evidenceBytes(
        `screenshots/${width}x${height}-${route}-form.png`,
        await page.screenshot(),
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      checks.push({ id: `${width}x${height}/${route}-form`, bounds });
    }
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    location.hash = "overview";
  });
  await page.waitForTimeout(300);
  const movement = await page.evaluate(async () => {
    const indicator = document.querySelector(".nav-selection");
    const start = getComputedStyle(indicator).transform;
    [...document.querySelectorAll(".animated-navigation button")]
      .find((button) => button.textContent === "Ứng viên")
      .click();
    const frames = [];
    for (let frame = 0; frame < 20; frame++) {
      await new Promise(requestAnimationFrame);
      const style = getComputedStyle(indicator);
      const animation = indicator.getAnimations()[0];
      const sample = {
        start,
        intermediate: style.transform,
        duration: style.transitionDuration,
        background: style.backgroundColor,
        running: animation?.playState === "running",
        time: animation?.currentTime ?? null,
      };
      frames.push(sample);
      if (sample.running && sample.time > 0 && sample.intermediate !== start)
        return { ...sample, frames };
    }
    return { ...frames[frames.length - 1], frames };
  });
  assert.equal(movement.duration, "0.25s");
  assert.equal(movement.background, "rgb(236, 238, 242)");
  assert(movement.running && movement.intermediate !== movement.start);
  checks.push({ id: "gray-indicator-intermediate-frame", ...movement });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reduced = await page
    .locator(".nav-selection")
    .evaluate((element) => getComputedStyle(element).transitionDuration);
  assert.equal(reduced, "0s");
  checks.push({ id: "reduced-motion", duration: reduced });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.evaluate((company) => {
    location.hash = `positions/${company}`;
  }, fixture.company_id);
  await page
    .locator(".staff-position-item")
    .filter({ hasText: "Chuyên viên vận hành — dữ liệu tổng hợp" })
    .click();
  await page
    .getByText(
      "Hồ sơ ứng tuyển vào vị trí được chấm theo bộ tiêu chí đã duyệt.",
      {
        exact: false,
      },
    )
    .first()
    .waitFor();
  const positionLayout = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    headings: [
      ...document.querySelectorAll(
        "#workspace-main h1, #workspace-main h2, #workspace-main h3",
      ),
    ].map((element) => ({
      text: element.textContent,
      height: element.getBoundingClientRect().height,
    })),
  }));
  assert(
    positionLayout.overflow <= 1 &&
      positionLayout.headings.every((item) => item.height > 0),
  );
  checks.push({ id: "actual-position-jd-rubric-detail", ...positionLayout });
  await evidenceBytes(
    "screenshots/position-detail.png",
    await page.screenshot(),
  );

  // Delay an actual authorized API response; do not fabricate a suggestion.
  let paused = false;
  let release;
  let held;
  let delayNext = false;
  await page.route("**/staff/v1/candidates/*/duplicates", async (route) => {
    const response = await route.fetch();
    if (delayNext) {
      delayNext = false;
      paused = true;
      await new Promise((resolve) => {
        release = resolve;
      });
    }
    await route.fulfill({ response });
  });
  await page.evaluate((id) => {
    location.hash = `candidates/${id}`;
  }, fixture.candidate_id);
  const detail = page.getByRole("article", { name: "Chi tiết ứng viên" });
  await detail.waitFor();
  const duplicate = detail.locator(".candidate-duplicate-review");
  const history = detail.getByRole("region", {
    name: "Lịch sử nguồn và hiệu chỉnh",
  });
  await duplicate
    .getByText("Không có gợi ý trùng trong phạm vi được phép.")
    .waitFor();
  await history.scrollIntoViewIfNeeded();
  const position = () =>
    history.evaluate((element) => ({
      top: element.getBoundingClientRect().top + scrollY,
      scrollY,
      height: document.documentElement.scrollHeight,
    }));
  const before = await position();
  delayNext = true;
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  for (let attempt = 0; !paused && attempt < 80; attempt++)
    await page.waitForTimeout(50);
  assert(
    paused,
    "actual duplicate response did not enter the controlled pause",
  );
  held = release;
  const during = await position();
  assert(
    Math.abs(before.top - during.top) <= 1,
    "history moved during authorization refresh",
  );
  assert(
    Math.abs(before.height - during.height) <= 1,
    "page height changed during authorization refresh",
  );
  assert.equal(await duplicate.locator("button").count(), 0);
  await duplicate
    .getByText("Gợi ý đang chờ xác nhận quyền và dữ liệu hiện tại.")
    .waitFor();
  held();
  await duplicate
    .getByText("Không có gợi ý trùng trong phạm vi được phép.")
    .waitFor();
  const after = await position();
  assert(Math.abs(before.top - after.top) <= 1);
  const spacing = await history.evaluate((element) => {
    const heading = element.querySelector("h3").getBoundingClientRect();
    const first = element.querySelector("li > strong").getBoundingClientRect();
    return first.top - heading.bottom;
  });
  assert(spacing >= 15, "history heading overlaps its first entry");
  checks.push({
    id: "live-authority-refresh-stable-history",
    before,
    during,
    after,
    headingGap: spacing,
  });
  await evidenceBytes(
    "screenshots/profile-history.png",
    await page.screenshot(),
  );

  await page.evaluate(() => {
    location.hash = "overview";
  });
  await page
    .getByRole("button", { name: "Xem ứng viên", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Xem ứng viên", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.hash === "#candidates");
  checks.push({
    id: "overview-keyboard-navigation",
    hash: await page.evaluate(() => location.hash),
  });
  assert.equal(errors.length, 0, errors.join("\n"));
  const environment = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    dpr: devicePixelRatio,
  }));
  evidenceJson("results.json", {
    scope: native
      ? "actual debug Windows + real API/SQL"
      : "Chromium + real API/SQL",
    environment,
    checks,
    errors,
  });
} finally {
  if (loginToken) {
    // An independent request survives disposal of the test's WebView/context.
    const response = await fetch(`${fixture.api}/auth/v1/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${loginToken}` },
    });
    assert(response.ok, "owned test session cleanup failed");
  }
  if (!native) await browser.close();
}
if (native) process.exit(0);
