import { expect, test, type Page } from "@playwright/test";
import type { DuplicateRefreshProbe } from "./candidate-duplicate-refresh.fixture";

// The private runner supplies a built real-component IIFE. No API, DB or port.
async function mount(page: Page) {
  const bundle = process.env.CANDIDATE_DUPLICATE_COMPONENT_BUNDLE;
  if (!bundle) throw new Error("CANDIDATE_DUPLICATE_COMPONENT_BUNDLE_REQUIRED");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    route.request().url() === "https://candidate-component.synthetic.invalid/"
      ? route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="vi"><body><div id="root"></div></body></html>',
        })
      : route.abort(),
  );
  await page.goto("https://candidate-component.synthetic.invalid/");
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    window.duplicateRefreshProbe.mount();
  });
  await expect(suggestions(page)).toContainText(
    "SYNTHETIC withdrawn suggestion",
  );
  return errors;
}
function suggestions(page: Page) {
  return page.getByRole("region", { name: "Rà soát hồ sơ có liên hệ trùng" });
}
async function refresh(
  page: Page,
  mode: Parameters<DuplicateRefreshProbe["refresh"]>[0],
) {
  await page.evaluate((value) => {
    window.duplicateRefreshProbe.refresh(value);
  }, mode);
  await page.waitForFunction(
    () =>
      window.duplicateRefreshProbe.calls.filter(
        (call) =>
          call.method === "duplicates" && call.id === "synthetic-stable",
      ).length === 2,
  );
  // No flicker: the last authorized suggestions stay until the refresh answers.
  await expect(suggestions(page)).toContainText(
    "SYNTHETIC withdrawn suggestion",
  );
}
for (const mode of ["empty", "failed"] as const) {
  test(`duplicate ${mode} refresh removes private suggestions and preserves an unsaved draft`, async ({
    page,
  }) => {
    const errors = await mount(page);
    await page.getByRole("button", { name: "Sửa hồ sơ", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Hiệu chỉnh ứng viên" });
    const name = editor.getByRole("textbox", {
      name: "Họ và tên",
      exact: true,
    });
    await name.fill("SYNTHETIC unsaved correction");
    await refresh(page, mode);
    await expect(name).toHaveValue("SYNTHETIC unsaved correction");
    await page.evaluate(() => {
      window.duplicateRefreshProbe.release();
    });
    if (mode === "empty") await expect(suggestions(page)).toHaveCount(0);
    else {
      await expect(
        page.getByText(
          "Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại.",
          {
            exact: false,
          },
        ),
      ).toBeVisible();
      await expect(suggestions(page)).toHaveCount(0);
    }
    await expect(name).toHaveValue("SYNTHETIC unsaved correction");
    await expect(
      page.getByText("SYNTHETIC withdrawn suggestion", { exact: true }),
    ).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
test("selected-person withdrawal removes suggestions and closes the private editor", async ({
  page,
}) => {
  const errors = await mount(page);
  await page.getByRole("button", { name: "Sửa hồ sơ", exact: true }).click();
  await page.evaluate(() => {
    window.duplicateRefreshProbe.refresh("withdrawn");
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(suggestions(page)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Hồ sơ hạn chế truy cập", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        window.duplicateRefreshProbe.calls.filter(
          (call) => call.method === "duplicates",
        ).length,
    ),
  ).toBe(1);
  expect(errors).toEqual([]);
});
for (const change of ["selection", "session"] as const) {
  test(`late duplicate reply cannot revive a previous ${change} scope`, async ({
    page,
  }) => {
    const errors = await mount(page);
    await refresh(page, "stale");
    await page.evaluate((value) => {
      if (value === "selection") window.duplicateRefreshProbe.selectOther();
      else window.duplicateRefreshProbe.logout();
    }, change);
    if (change === "selection")
      await expect(
        page.getByRole("heading", {
          name: "SYNTHETIC other selected person",
          exact: true,
        }),
      ).toBeVisible();
    else
      await expect(
        page.getByRole("article", { name: "Chi tiết ứng viên" }),
      ).toHaveCount(0);
    await page.evaluate(() => {
      window.duplicateRefreshProbe.release();
    });
    // A browser task after resolution gives an ignored-abort response time to publish.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              resolve();
            }),
          ),
        ),
    );
    await expect(
      page.getByText("SYNTHETIC withdrawn suggestion", { exact: true }),
    ).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
test("duplicate authority denial clears private views and the editor", async ({
  page,
}) => {
  const errors = await mount(page);
  await page.getByRole("button", { name: "Sửa hồ sơ", exact: true }).click();
  await refresh(page, "denied");
  await page.evaluate(() => {
    window.duplicateRefreshProbe.release();
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên" }),
  ).toHaveCount(0);
  await expect(
    page.getByText("SYNTHETIC authority denied", { exact: true }),
  ).toBeVisible();
  await expect(suggestions(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("background refresh outage keeps the draft and the last view", async ({
  page,
}) => {
  const errors = await mount(page);
  await page.getByRole("button", { name: "Sửa hồ sơ", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Hiệu chỉnh ứng viên" });
  const name = editor.getByRole("textbox", { name: "Họ và tên", exact: true });
  await name.fill("SYNTHETIC draft during outage");
  await page.evaluate(() => {
    window.duplicateRefreshProbe.refresh("outage");
  });
  await expect(
    editor.getByText(
      "Chưa làm mới được dữ liệu, đang hiển thị lần tải gần nhất.",
      { exact: false },
    ),
  ).toBeVisible();
  await expect(name).toHaveValue("SYNTHETIC draft during outage");
  await expect(suggestions(page)).toContainText(
    "SYNTHETIC withdrawn suggestion",
  );
  await expect(page.getByText("SYNTHETIC outage", { exact: true })).toHaveCount(
    0,
  );
  expect(errors).toEqual([]);
});
