import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {
  requireEvidenceContext,
  evidenceJson,
  evidenceBytes,
  evidencePrivatePath,
} from "../scripts/evidence.mjs";

requireEvidenceContext();
const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test");
const fixture = JSON.parse(
  readFileSync(evidencePrivatePath(process.env.UI_REPAIR_FIXTURE), "utf8"),
);
const web = process.env.UI_REPAIR_PUBLIC;
assert(web, "Explicit owned public origin required");
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  locale: "vi-VN",
  reducedMotion: "reduce",
});
const page = await context.newPage();
page.setDefaultTimeout(30000);
const checks = [],
  errors = [];
let token,
  enabledBackground,
  positionTitle,
  jdContent,
  policyOwnerRoles,
  candidateEmail;
page.on("pageerror", (error) => errors.push(error.message));
page.on("response", async (response) => {
  if (response.url() === fixture.api + "/auth/v1/login" && response.ok())
    token = (await response.json()).token;
});
async function check(name, fn) {
  try {
    await fn();
    checks.push({ name, status: "passed" });
  } catch (error) {
    checks.push({ name, status: "failed", error: error.message });
  }
}
async function route(name) {
  await page.evaluate((r) => {
    location.hash = r;
  }, name);
  await page.waitForTimeout(200);
}
async function screenshot(name) {
  evidenceBytes(name + ".png", await page.screenshot({ fullPage: true }));
}
try {
  await page.goto(fixture.desktop);
  await check("login main landmark describes the sign-in task", async () => {
    await page
      .getByRole("main", { name: "Đăng nhập nhân viên", exact: true })
      .waitFor();
    assert.equal(await page.getByRole("main").count(), 1);
  });
  await page
    .getByRole("textbox", { name: "Tên đăng nhập", exact: true })
    .fill(fixture.login);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await page.getByRole("heading", { name: "Tổng quan", exact: true }).waitFor();
  enabledBackground = await page
    .getByRole("button", { name: "Xem ứng viên", exact: true })
    .evaluate((e) => getComputedStyle(e).backgroundColor);
  await check(
    "real fixture candidate API is usable and remains unscored",
    async () => {
      for (const suffix of ["/metadata", "", "/" + fixture.candidate_id]) {
        const response = await context.request.get(
          fixture.api + "/staff/v1/candidates" + suffix,
          { headers: { Authorization: "Bearer " + token } },
        );
        assert.equal(response.status(), 200);
        const body = await response.json();
        if (suffix.startsWith("/") && suffix !== "/metadata") {
          assert.equal(body.score, null);
          candidateEmail = body.email;
          policyOwnerRoles = body.policy_pins.map((pin) => pin.owner_role);
          assert(policyOwnerRoles.length > 0);
        }
        if (suffix === "/metadata")
          assert(
            body.policies.length > 0,
            "Real approved synthetic policies are required",
          );
      }
      const path =
        fixture.api +
        "/staff/v1/companies/" +
        fixture.company_id +
        "/positions/" +
        fixture.position_id;
      const positionResponse = await context.request.get(path, {
        headers: { Authorization: "Bearer " + token },
      });
      assert.equal(positionResponse.status(), 200);
      const position = await positionResponse.json();
      positionTitle = position.title;
      assert(position.current_jd_id, "Fixture must have a real selected JD");
      const jdResponse = await context.request.get(
        path + "/jd-versions/" + position.current_jd_id,
        { headers: { Authorization: "Bearer " + token } },
      );
      assert.equal(jdResponse.status(), 200);
      jdContent = (await jdResponse.json()).content;
    },
  );
  for (const width of [1280, 1024]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 768 });
    await check("short workspace pages stay top aligned " + width, async () => {
      const observed = [];
      for (const name of ["overview", "compare", "reports", "settings"]) {
        await route(name);
        await page.evaluate(() => window.scrollTo(0, 0));
        const geometry = await page
          .locator("#workspace-main")
          .evaluate((e) => ({
            top: e.getBoundingClientRect().top,
            parentTop: e.parentElement.getBoundingClientRect().top,
            bottom: e.getBoundingClientRect().bottom,
            height: e.getBoundingClientRect().height,
            viewport: { width: innerWidth, height: innerHeight },
          }));
        assert(
          Math.abs(geometry.top - geometry.parentTop) <= 1,
          "Workspace content must start at the layout top, even on short pages",
        );
        observed.push({ route: name, ...geometry });
      }
      evidenceJson("workspace-top-alignment-" + width + ".json", observed);
    });
    await check(
      "profile preserves source dates with readable Vietnamese " + width,
      async () => {
        await route("candidates/" + fixture.candidate_id);
        const profile = page.getByRole("article", {
          name: "Chi tiết ứng viên",
          exact: true,
        });
        await profile.waitFor();
        const times = await profile
          .locator("time[datetime]")
          .evaluateAll((es) =>
            es
              .filter((e) => e.getClientRects().length)
              .map((e) => ({ source: e.dateTime, text: e.innerText })),
          );
        assert(times.length > 0);
        for (const t of times) {
          assert(!/^\d{4}-\d{2}-\d{2}T/.test(t.text));
          assert(
            /GMT|UTC/.test(t.text),
            "Timestamp must name its display offset",
          );
          assert(Number.isFinite(Date.parse(t.source)));
        }
        assert(!(await profile.innerText()).includes("(admin)"));
        assert(!(await profile.innerText()).includes("(recruiter)"));
        const ownerLabels = {
          "workspace-admin": "Quản trị viên không gian làm việc",
          "agency-admin": "Quản trị viên đơn vị tuyển dụng",
        };
        const roleLines = (await profile.locator("dd").allInnerTexts()).flatMap(
          (text) =>
            text
              .split(/\r?\n/u)
              .map((line) => line.trim())
              .filter((line) => line.startsWith("Vai trò phụ trách:")),
        );
        assert.equal(roleLines.length, policyOwnerRoles.length);
        for (const owner of new Set(policyOwnerRoles)) {
          assert(
            ownerLabels[owner],
            "Fixture has a declared privacy-owner role",
          );
          assert.equal(
            roleLines.filter(
              (line) => line === "Vai trò phụ trách: " + ownerLabels[owner],
            ).length,
            policyOwnerRoles.filter((role) => role === owner).length,
            "Privacy ownership must not be formatted as staff-session authority",
          );
        }
        const policySections = profile.locator(
          'section[aria-label="Nguồn và chính sách đã ghi nhận"]',
        );
        const versionDetails = policySections.locator("details");
        assert.equal(await versionDetails.count(), policyOwnerRoles.length);
        for (const details of await versionDetails.all()) {
          assert.equal(await details.getAttribute("open"), null);
          await details.locator("summary").click();
          await details.getByText(/^Phiên bản: /u).waitFor();
          await details.locator("summary").click();
        }
        evidenceJson("profile-policy-roles-" + width + ".json", {
          sourceRoles: policyOwnerRoles,
          renderedLines: roleLines,
        });
        assert.equal(
          await profile.getByText("staff_entry", { exact: true }).count(),
          0,
          "Machine creation reasons must be readable",
        );
        const emailLayout = await profile
          .locator(".live-profile-grid")
          .getByText(candidateEmail, { exact: true })
          .evaluate((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            return {
              text: element.textContent,
              lineRects: Array.from(range.getClientRects(), (rect) => ({
                top: rect.top,
                left: rect.left,
                right: rect.right,
              })),
              clientWidth: element.clientWidth,
              scrollWidth: element.scrollWidth,
              fontSize: getComputedStyle(element).fontSize,
            };
          });
        assert.equal(emailLayout.text, candidateEmail);
        assert.equal(
          emailLayout.lineRects.length,
          1,
          "Ordinary fixture email should fit without an isolated final character",
        );
        assert(emailLayout.scrollWidth <= emailLayout.clientWidth + 1);
        assert(
          parseFloat(emailLayout.fontSize) >= 14,
          "Keep the existing readable body size",
        );
        evidenceJson("profile-contact-layout-" + width + ".json", emailLayout);
        evidenceJson("profile-dates-" + width + ".json", times);
        await screenshot("profile-" + width);
      },
    );
    await check(
      "position create and one search stay reachable " + width,
      async () => {
        await route("positions/" + fixture.company_id);
        const item = page
          .locator(".staff-position-item")
          .filter({ hasText: positionTitle })
          .first();
        await item.waitFor();
        await item.click();
        await page
          .locator(".staff-position-detail")
          .getByRole("heading", { name: positionTitle, exact: true })
          .waitFor();
        const content = page.locator(
          ".staff-position-detail .live-position-content",
        );
        await content.waitFor();
        assert.equal(
          await content.innerText(),
          jdContent,
          "A visible toolbar does not prove the selected JD loaded",
        );
        const create = page.getByRole("button", {
          name: "Tạo vị trí mới",
          exact: true,
        });
        await create.waitFor();
        const bounds = await create.boundingBox();
        assert(
          bounds &&
            bounds.y >= 0 &&
            bounds.y + bounds.height <= page.viewportSize().height,
        );
        assert.equal(
          await page
            .getByRole("button", { name: "Tìm", exact: true })
            .filter({ visible: true })
            .count(),
          1,
        );
        const management = page.locator("summary").filter({
          hasText: "Quản lý vị trí, mô tả công việc và bộ tiêu chí",
        });
        await management.click();
        const jdField = page.getByLabel("Nội dung JD", { exact: true });
        await jdField.waitFor();
        const originalDraft = await jdField.inputValue();
        const draft =
          originalDraft + "\nBản nháp kiểm tra chọn lại cùng vị trí.";
        await jdField.fill(draft);
        const dialogs = [];
        const handleDialog = async (dialog) => {
          dialogs.push(dialog.message());
          await dialog.dismiss();
        };
        page.on("dialog", handleDialog);
        try {
          await item.click();
          await page.waitForTimeout(150);
          assert.deepEqual(
            dialogs,
            [],
            "Same-selection is not a change of record",
          );
          assert.equal(
            await jdField.inputValue(),
            draft,
            "Same-selection must not reset unsaved JD content",
          );
          await page
            .locator(".staff-position-detail")
            .getByRole("heading", { name: positionTitle, exact: true })
            .waitFor();
        } finally {
          page.off("dialog", handleDialog);
          if (await jdField.isVisible()) await jdField.fill(originalDraft);
        }
        assert.equal(
          await page
            .getByRole("button", { name: "Tìm", exact: true })
            .filter({ visible: true })
            .count(),
          1,
        );
        assert.equal(
          await page
            .getByRole("button", { name: "Đọc lại dữ liệu", exact: true })
            .filter({ visible: true })
            .count(),
          0,
        );
        assert.equal(
          await page
            .getByRole("button", { name: "Tải lại vị trí", exact: true })
            .filter({ visible: true })
            .count(),
          1,
        );
        await screenshot("positions-" + width);
      },
    );
    await check(
      "disabled evaluation actions cannot look enabled " + width,
      async () => {
        await route("review");
        const tabLayout = await page.getByRole("tab").evaluateAll((elements) =>
          elements.map((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            return {
              text: element.textContent,
              lineRects: Array.from(range.getClientRects(), (rect) => ({
                top: rect.top,
                left: rect.left,
                right: rect.right,
              })),
              fontSize: getComputedStyle(element).fontSize,
            };
          }),
        );
        assert.equal(tabLayout.length, 3);
        for (const tab of tabLayout) {
          assert.equal(
            tab.lineRects.length,
            1,
            "Short Vietnamese tab labels should use available panel space",
          );
          assert(parseFloat(tab.fontSize) >= 14);
        }
        evidenceJson("review-tab-layout-" + width + ".json", tabLayout);
        const observed = [];
        for (const name of ["Sửa đánh giá", "Tạo phiên bản mới"]) {
          const control = page.getByRole("button", { name, exact: true });
          assert(await control.isDisabled());
          const s = await control.evaluate((e) => {
            const s = getComputedStyle(e);
            return {
              background: s.backgroundColor,
              outline: s.outlineStyle,
              description: e.getAttribute("aria-describedby"),
            };
          });
          assert.notEqual(s.background, enabledBackground);
          assert(
            s.description &&
              (await page.locator("#" + s.description).isVisible()),
          );
          observed.push({
            name,
            disabled: await control.isDisabled(),
            ...s,
            enabledBackground,
          });
        }
        evidenceJson("disabled-controls-" + width + ".json", observed);
        await screenshot("review-disabled-" + width);
      },
    );
  }
  await check(
    "configuration refusal is actionable and retry reads the real API",
    async () => {
      const pattern = fixture.api + "/staff/v1/candidates?*";
      const inject = async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            code: "CANDIDATE_CONFIGURATION_INVALID",
            message: "Cấu hình giới hạn ứng viên chưa phù hợp.",
            field: null,
            action: "retry_same_command",
            errors: [],
          }),
        });
      };
      await page.route(pattern, inject);
      try {
        await route("candidates");
        await page
          .getByRole("alert")
          .filter({ hasText: "quản trị viên" })
          .waitFor();
        await screenshot("candidate-configuration-refusal");
      } finally {
        await page.unroute(pattern, inject);
      }
      await page.getByRole("button", { name: "Tải lại", exact: true }).click();
      await page.getByRole("button", { name: /Xem Nguyễn Minh An/ }).waitFor();
      assert.equal(await page.getByRole("alert").count(), 0);
    },
  );
  await check(
    "company owner labels distinguish create and edit without saving",
    async () => {
      await route("companies");
      await page
        .getByRole("button", { name: "Thêm công ty", exact: true })
        .click();
      let dialog = page.getByRole("dialog");
      await dialog.waitFor();
      assert(
        await dialog
          .getByRole("option", { name: "Dùng người tạo công ty", exact: true })
          .count(),
      );
      await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
      await route("companies/" + fixture.company_id);
      await page
        .getByRole("button", { name: "Sửa công ty", exact: true })
        .click();
      dialog = page.getByRole("dialog");
      await dialog.waitFor();
      assert(
        await dialog
          .getByRole("option", {
            name: "Giữ người phụ trách hiện tại",
            exact: true,
          })
          .count(),
      );
      await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
    },
  );
  for (const width of [1280, 390, 360, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
    await check(
      "public availability notice stays visible " + width,
      async () => {
        await page.goto(web + "/#jobs");
        await page
          .getByRole("heading", { name: "Vị trí tuyển dụng", exact: true })
          .waitFor();
        assert(
          await page
            .getByText("Chưa tiếp nhận hồ sơ", { exact: true })
            .isVisible(),
        );
        assert(
          await page
            .getByText(
              "Kiểm tra email và số điện thoại liên hệ ghi trong CV.",
              {
                exact: true,
              },
            )
            .isVisible(),
        );
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        );
        evidenceJson("public-notices-" + width + ".json", {
          width,
          headerVisible: await page
            .getByText("Chưa tiếp nhận hồ sơ", { exact: true })
            .isVisible(),
          guideVisible: await page
            .getByText(
              "Kiểm tra email và số điện thoại liên hệ ghi trong CV.",
              {
                exact: true,
              },
            )
            .isVisible(),
          pageWidth: await page.evaluate(
            () => document.documentElement.scrollWidth,
          ),
          viewportWidth: await page.evaluate(() => innerWidth),
        });
        await screenshot("public-jobs-" + width);
      },
    );
    await check(
      "public file control has Vietnamese display and truthful disabled state " +
        width,
      async () => {
        await page.goto(web + "/#apply");
        assert(await page.locator('input[type="file"]').isDisabled());
        assert(
          await page.getByText("Chọn tệp PDF", { exact: true }).isVisible(),
        );
        assert(
          await page.getByText("Chưa chọn tệp", { exact: true }).isVisible(),
        );
        assert(
          await page
            .getByRole("button", { name: "Gửi hồ sơ", exact: true })
            .isDisabled(),
        );
        evidenceJson("public-file-" + width + ".json", {
          width,
          inputDisabled: await page.locator('input[type="file"]').isDisabled(),
          submitDisabled: await page
            .getByRole("button", { name: "Gửi hồ sơ", exact: true })
            .isDisabled(),
          labelVisible: await page
            .getByText("Chọn tệp PDF", { exact: true })
            .isVisible(),
          statusVisible: await page
            .getByText("Chưa chọn tệp", { exact: true })
            .isVisible(),
        });
        await screenshot("public-apply-" + width);
      },
    );
  }
  const titles = new Set();
  for (const [view, word] of [
    ["jobs", "việc"],
    ["apply", "hồ sơ"],
    ["receipt", "biên nhận"],
    ["tracking", "tra cứu"],
  ]) {
    await check("public document title identifies " + view, async () => {
      await page.goto(web + "/#" + view);
      await page.waitForFunction(
        (w) => document.title.toLocaleLowerCase("vi-VN").includes(w),
        word,
      );
      titles.add(await page.title());
    });
  }
  await check(
    "public pages have four distinct titles and no runtime errors",
    async () => {
      assert.equal(titles.size, 4);
      assert.deepEqual(errors, []);
    },
  );
} finally {
  if (token) {
    const response = await context.request.post(
      fixture.api + "/auth/v1/logout",
      { headers: { Authorization: "Bearer " + token } },
    );
    checks.push({
      name: "polish owned session revoked",
      status: response.ok() ? "passed" : "failed",
    });
  }
  await browser.close();
  evidenceJson("results.json", {
    scope:
      "Current UI refinement: real owned SQL/API data plus one labelled controlled 503 refusal, no AI or release claim",
    checks,
    errors,
  });
}
console.log(JSON.stringify(checks, null, 2));
if (checks.some((c) => c.status !== "passed")) process.exitCode = 1;
