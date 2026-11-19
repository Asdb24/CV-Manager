import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

// M1 end to end on the seeded development stack: review the CV facts, score
// against the rubric by citing them, revise with a reason and compare. Each
// step saves a screenshot to docs/demo/m1 for the project demo.
const root = path.resolve(import.meta.dirname, "../..");
const local = (name: string) =>
  JSON.parse(
    readFileSync(path.join(root, ".local/dev", name), "utf8"),
  ) as Record<string, unknown>;
const admin = local("admin.json") as { login_name: string; password: string };
const seed = local("seed.json") as { candidates: string[] };
const shots = path.join(root, "docs/demo/m1");
mkdirSync(shots, { recursive: true });

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Tên đăng nhập").fill(admin.login_name);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page.getByLabel("Mật khẩu", { exact: true })).toBeHidden();
}

test("review CV facts, score by citing them, revise and compare", async ({
  page,
}) => {
  const candidate = seed.candidates[0];
  if (!candidate) throw new Error("SEED_REQUIRED: run scripts.dev_seed first");
  await signIn(page);
  await page.goto(`/#candidates/${candidate}`);

  // 1. Review the extracted facts beside the PDF page they come from.
  await page.getByRole("button", { name: "Xem PDF" }).first().click();
  const facts = page.getByRole("complementary", { name: "Dữ kiện trích xuất" });
  await expect(facts.getByText(/Đã duyệt 0\/\d+ dữ kiện/u)).toBeVisible();
  const total = Number(
    /Đã duyệt 0\/(\d+)/u.exec((await facts.textContent()) ?? "")?.[1],
  );
  expect(total).toBeGreaterThan(0);
  for (let reviewed = 1; reviewed <= total; reviewed += 1) {
    await facts
      .getByRole("listitem")
      .filter({ hasText: "Chưa duyệt" })
      .first()
      .getByRole("button", { name: "Xác nhận" })
      .click();
    await expect(
      facts.getByText(`Đã duyệt ${String(reviewed)}/${String(total)} dữ kiện`),
    ).toBeVisible();
  }
  // The current decision stays visibly selected.
  await expect(
    facts
      .getByRole("listitem")
      .first()
      .getByRole("button", { name: "Xác nhận" }),
  ).toHaveAttribute("aria-pressed", "true");
  await facts.getByRole("button", { name: "Trang 1" }).first().click();
  await page.screenshot({ path: path.join(shots, "01-duyet-du-kien.png") });
  await page.keyboard.press("Escape");

  // 2. Score: every level cites a reviewed fact; no fact means "Chưa rõ".
  await page
    .getByRole("button", { name: /^Xem ứng tuyển/u })
    .first()
    .click();
  const panel = page.getByRole("region", { name: "Đánh giá hồ sơ" });
  await expect(panel.getByText("Chưa chấm")).toBeVisible();
  const row = (title: string) =>
    panel
      .getByRole("row")
      .filter({ has: page.getByText(title, { exact: true }) });
  const option = (title: string, level: string) =>
    panel
      .getByLabel(title, { exact: true })
      .locator(`option[value="${level}"]`);
  async function check(title: string, fact: RegExp) {
    await row(title).getByRole("checkbox", { name: fact }).check();
  }
  async function open(title: string) {
    await row(title)
      .locator("summary", { hasText: "Chọn dữ kiện làm căn cứ" })
      .click();
  }
  // A skill line alone caps the level at 2; an experience fact opens more.
  await open("Kinh nghiệm Python");
  await check("Kinh nghiệm Python", /^Kỹ năng python: Python, SQL, Git/u);
  await expect(option("Kinh nghiệm Python", "2")).toBeEnabled();
  await expect(option("Kinh nghiệm Python", "3")).toBeDisabled();
  await expect(row("Kinh nghiệm Python")).toContainText("Tối đa mức 2");
  await check(
    "Kinh nghiệm Python",
    /^Số lượng[^:]*: 3 years Python developer/u,
  );
  await expect(option("Kinh nghiệm Python", "4")).toBeEnabled();
  await expect(option("Kinh nghiệm Python", "5")).toBeDisabled();
  await panel
    .getByLabel("Kinh nghiệm Python", { exact: true })
    .selectOption("4");
  await open("Cơ sở dữ liệu");
  await check("Cơ sở dữ liệu", /^Số lượng[^:]*: 2 years PostgreSQL/u);
  await panel.getByLabel("Cơ sở dữ liệu", { exact: true }).selectOption("3");
  // The CV says nothing about teamwork, so that level cannot be chosen.
  await expect(
    panel.getByLabel("Làm việc nhóm", { exact: true }),
  ).toBeDisabled();
  await panel.getByRole("button", { name: "Lưu đánh giá" }).click();
  await expect(panel.getByText("Đã lưu đánh giá.")).toBeVisible();
  await expect(
    panel
      .getByRole("definition")
      .filter({ hasText: "Chưa đủ dữ kiện để tính tổng" }),
  ).toBeVisible();
  await expect(
    panel.getByRole("definition").filter({ hasText: "Chờ bổ sung" }),
  ).toBeVisible();
  await panel.screenshot({ path: path.join(shots, "02-cham-diem.png") });

  // 3. Revise with a reason, then compare the two revisions. Level 5 needs a third fact.
  await check(
    "Kinh nghiệm Python",
    /^Kỹ năng python: 3 years Python developer/u,
  );
  await panel
    .getByLabel("Kinh nghiệm Python", { exact: true })
    .selectOption("5");
  await panel
    .getByLabel("Lý do sửa đánh giá")
    .fill("Phỏng vấn xác nhận ứng viên dẫn dắt dự án Python.");
  await panel.getByRole("button", { name: "Lưu phiên bản mới" }).click();
  await expect(panel.getByText("Đã lưu đánh giá.")).toBeVisible();
  const history = panel.getByRole("list").filter({ hasText: "Phiên bản 2" });
  await history.getByRole("checkbox").nth(0).check();
  await history.getByRole("checkbox").nth(1).check();
  const comparison = panel.getByRole("table", {
    name: "So sánh hai phiên bản",
  });
  await expect(comparison).toBeVisible();
  await expect(
    comparison.getByRole("row").filter({ hasText: "Kinh nghiệm Python" }),
  ).toContainText("4");
  await panel.screenshot({
    path: path.join(shots, "03-so-sanh-phien-ban.png"),
  });
});
