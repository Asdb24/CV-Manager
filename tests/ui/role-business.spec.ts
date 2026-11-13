import { test, expect } from "@playwright/test";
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
      .getByRole("navigation", { name: "Điều hướng phần mềm" })
      .getByRole("button", { name: "Vị trí tuyển dụng", exact: true })
      .click();
    await page.getByRole("link", { name: companyName, exact: true }).click();
    const adapter = page.locator(".live-position-details");
    const editor = adapter.getByRole("region", {
      name: "Vị trí và tiêu chí đánh giá",
      exact: true,
    });
    const title = "SYNTHETIC role job " + randomUUID();
    await editor.getByLabel("Tên vị trí mới", { exact: true }).fill(title);
    await editor
      .getByRole("button", { name: "Tạo vị trí", exact: true })
      .click();
    await adapter
      .locator(".staff-position-list button")
      .filter({ hasText: title })
      .click();
    await expect(adapter.locator(".staff-position-detail")).toContainText(
      title,
    );
    await adapter
      .getByText("Quản lý vị trí, mô tả công việc và bộ tiêu chí", {
        exact: true,
      })
      .click();
    const content =
      "SYNTHETIC yêu cầu công việc được ghi nhận, không phải năng lực ứng viên đã xác minh.";
    await editor.getByLabel("Nội dung JD", { exact: true }).fill(content);
    await editor
      .getByLabel("Nguồn JD", { exact: true })
      .fill("SYNTHETIC staff authored source");
    const jdWrite = page.waitForResponse(
      (reply) =>
        reply.url().endsWith("/jd-versions") &&
        reply.request().method() === "POST",
    );
    await editor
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
