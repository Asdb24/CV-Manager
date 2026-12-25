import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  evidencePrivatePath,
  evidenceJson,
  evidenceScratch,
} from "../../scripts/evidence.mjs";
const file = process.env["STAFF_ACCOUNTS_FIXTURE"];
if (!file) throw new Error("OWNED_ROLE_BUSINESS_FIXTURE_REQUIRED");
const fixture = JSON.parse(readFileSync(evidencePrivatePath(file), "utf8")) as {
  login: string;
  password: string;
  api_origin: string;
  employee: string;
};
async function openCompanyFromList(page: Page, companyName: string) {
  await page
    .getByRole("navigation", { name: "Điều hướng chính" })
    .getByRole("button", { name: "Công ty", exact: true })
    .click();
  await page
    .getByLabel("Tìm theo tên hoặc địa điểm", { exact: true })
    .fill(companyName);
  await page.getByRole("button", { name: "Tìm", exact: true }).click();
  await page.getByRole("link", { name: companyName, exact: true }).click();
}
for (const width of [1280, 1024]) {
  test(`employee company and JD workflow requires no purpose ${String(width)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 768 });
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    await page.goto("/#companies");
    await page
      .getByLabel("Tên đăng nhập", { exact: true })
      .fill(fixture.employee);
    await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
    const logged = page.waitForResponse(
      (reply) =>
        reply.url().endsWith("/auth/v1/login") &&
        reply.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    const signed = (await (await logged).json()) as { token: string };
    await expect(
      page.getByLabel("Mục đích được cấp", { exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Thêm công ty", exact: true })
      .click();
    const companyName = "SYNTHETIC role company " + randomUUID();
    await page.getByLabel("Tên công ty", { exact: true }).fill(companyName);
    const writing = page.waitForResponse(
      (reply) =>
        reply.url() === fixture.api_origin + "/staff/v1/companies" &&
        reply.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Lưu công ty", exact: true })
      .click();
    const savedReply = await writing;
    expect(savedReply.status()).toBe(201);
    const saved = (await savedReply.json()) as { company: { id: string } };
    expect(savedReply.request().postDataJSON()).not.toHaveProperty(
      "purpose_id",
    );
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page
      .getByRole("navigation", { name: "Điều hướng chính" })
      .getByRole("button", { name: "Vị trí tuyển dụng", exact: true })
      .click();
    await expect(
      page.getByRole("region", {
        name: "Tất cả vị trí tuyển dụng",
        exact: true,
      }),
    ).toBeVisible();
    await openCompanyFromList(page, companyName);
    await page
      .getByRole("link", { name: "Mở màn Vị trí", exact: true })
      .click();
    const workspace = page.getByRole("region", {
      name: "Vị trí và tiêu chí đánh giá",
      exact: true,
    });
    await workspace
      .getByRole("button", { name: "Tạo vị trí", exact: true })
      .click();
    const createDialog = page.getByRole("dialog", {
      name: "Tạo vị trí",
      exact: true,
    });
    const title = "SYNTHETIC role job " + randomUUID();
    await createDialog
      .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
      .fill(title);
    const submitCreate = createDialog.getByRole("button", {
      name: "Tạo vị trí",
      exact: true,
    });
    await expect(submitCreate).not.toHaveAttribute("aria-disabled", "true");
    await submitCreate.click();
    await expect(createDialog).toHaveCount(0);
    const detail = page.getByRole("article");
    await expect(detail).toContainText(title);
    await detail.getByRole("tab", { name: "Mô tả", exact: true }).click();
    const content =
      "SYNTHETIC yêu cầu công việc được ghi nhận, không phải năng lực ứng viên đã xác minh.";
    await detail.getByLabel("Nội dung JD", { exact: true }).fill(content);
    await detail.locator('[data-fold="jd-advanced"]').click();
    await detail
      .getByLabel("Nguồn JD", { exact: true })
      .fill("SYNTHETIC staff authored source");
    const jdWrite = page.waitForResponse(
      (reply) =>
        reply.url().endsWith("/jd-versions") &&
        reply.request().method() === "POST",
    );
    await detail
      .getByRole("button", { name: "Duyệt JD mới", exact: true })
      .click();
    const jdReply = await jdWrite;
    expect(jdReply.status()).toBe(201);
    expect(jdReply.request().postDataJSON()).not.toHaveProperty("purpose_id");
    const body = (await jdReply.json()) as {
      position: { id: string; readiness: { total_out_of_5: null } };
      jd: { id: string; content: string };
    };
    expect(body.position.readiness.total_out_of_5).toBeNull();
    const readback = await page.request.get(
      `${fixture.api_origin}/staff/v1/companies/${saved.company.id}/positions/${body.position.id}/jd-versions/${body.jd.id}`,
      { headers: { Authorization: `Bearer ${signed.token}` } },
    );
    expect(readback.status()).toBe(200);
    expect(((await readback.json()) as { content: string }).content).toBe(
      content,
    );
    await openCompanyFromList(page, companyName);
    const companyPositions = page.getByRole("region", {
      name: "Vị trí tuyển dụng",
      exact: true,
    });
    await companyPositions
      .getByRole("button", { name: title, exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`#positions/${saved.company.id}$`));
    await expect(
      page
        .getByRole("article")
        .getByRole("heading", { name: title, exact: true }),
    ).toBeFocused();
    await page.screenshot({
      path: evidenceScratch(`role-business-${String(width)}.png`),
      fullPage: true,
    });
    expect(errors).toEqual([]);
    evidenceJson(`role-business-${String(width)}.json`, {
      width,
      company_id: saved.company.id,
      position_id: body.position.id,
      jd_id: body.jd.id,
      no_purpose_request: true,
      actual_readback: true,
      errors,
      synthetic: true,
    });
  });
}
