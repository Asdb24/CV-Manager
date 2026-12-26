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
  await page.getByRole("button", { name: "Xem CV" }).first().click();
  const facts = page.getByRole("complementary", { name: "Thông tin trong CV" });
  await expect(facts.getByText(/Đã xem 0\/\d+\./u)).toBeVisible();
  const total = Number(
    /Đã xem 0\/(\d+)/u.exec((await facts.textContent()) ?? "")?.[1],
  );
  expect(total).toBeGreaterThan(0);
  for (let reviewed = 1; reviewed <= total; reviewed += 1) {
    await facts
      .getByRole("listitem")
      .filter({ hasText: "Chưa xem" })
      .first()
      .getByRole("button", { name: /^Đúng:/u })
      .click();
    await expect(
      facts.getByText(`Đã xem ${String(reviewed)}/${String(total)}.`),
    ).toBeVisible();
  }
  // The current decision stays visibly selected.
  await expect(
    facts
      .getByRole("listitem")
      .first()
      .getByRole("button", { name: /^Đã xác nhận:/u }),
  ).toHaveAttribute("aria-pressed", "true");
  await facts.getByRole("button", { name: "Trang 1" }).first().click();
  await page.screenshot({ path: path.join(shots, "01-duyet-du-kien.png") });
  await page.keyboard.press("Escape");

  // 2. Score: every level cites a reviewed fact; no fact means "Chưa rõ".
  await page
    .getByRole("link", { name: /^Chấm điểm/u })
    .first()
    .click();
  const panel = page.getByRole("region", { name: "Chấm điểm" });
  const bar = panel.getByRole("group", { name: "Tổng điểm và lưu đánh giá" });
  await expect(bar.getByText("Chưa chấm")).toBeVisible();
  const level = (title: string, value: number) =>
    panel
      .getByRole("radiogroup", { name: title, exact: true })
      .getByRole("radio", { name: `Mức ${String(value)}`, exact: true });
  async function choose(title: string, value: number) {
    await level(title, value).click();
    await expect(level(title, value)).toHaveAttribute("aria-checked", "true");
  }
  async function check(title: string, fact: RegExp) {
    const picker = page.getByRole("dialog", {
      name: `Bằng chứng trong CV cho ${title}`,
    });
    if (!(await picker.isVisible())) {
      await panel
        .getByRole("button", {
          name: new RegExp(
            `^(?:Chọn bằng chứng trong CV|Thêm bằng chứng) cho ${title.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`,
            "u",
          ),
        })
        .click();
    }
    await picker.getByRole("checkbox", { name: fact }).check();
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
  }
  const row = (title: string) =>
    panel.getByRole("listitem", { name: title, exact: true });
  // A skill line alone caps the level at 2; an experience fact opens more.
  await check("Kinh nghiệm Python", /^Kỹ năng python: Python, SQL, Git/u);
  await expect(level("Kinh nghiệm Python", 2)).toBeEnabled();
  await expect(level("Kinh nghiệm Python", 3)).toBeDisabled();
  await expect(row("Kinh nghiệm Python")).toContainText(
    "Mới có kỹ năng hoặc học vấn nên chỉ chọn được tới mức 2",
  );
  await check(
    "Kinh nghiệm Python",
    /^Thời lượng, con số[^:]*: 3 years Python developer/u,
  );
  await expect(level("Kinh nghiệm Python", 4)).toBeEnabled();
  await expect(level("Kinh nghiệm Python", 5)).toBeDisabled();
  await expect(row("Kinh nghiệm Python")).toContainText(
    "Mới có 2 bằng chứng khác nhau nên chỉ chọn được tới mức 4",
  );
  await choose("Kinh nghiệm Python", 4);
  await check("Cơ sở dữ liệu", /^Thời lượng, con số[^:]*: 2 years PostgreSQL/u);
  await choose("Cơ sở dữ liệu", 3);
  // The CV says nothing about teamwork, so that level cannot be chosen.
  await expect(level("Làm việc nhóm", 1)).toBeDisabled();
  await bar.getByRole("button", { name: "Lưu đánh giá" }).click();
  await expect(panel.getByText("Đã lưu đánh giá.")).toBeVisible();
  await expect(
    bar
      .getByRole("definition")
      .filter({ hasText: "Chưa đủ thông tin để tính tổng" }),
  ).toBeVisible();
  await expect(
    bar.getByRole("definition").filter({ hasText: "Chờ bổ sung" }),
  ).toBeVisible();
  await panel.screenshot({ path: path.join(shots, "02-cham-diem.png") });

  // 3. Revise with a reason, then compare the two revisions. Level 5 needs a third fact.
  await check(
    "Kinh nghiệm Python",
    /^Kỹ năng python: 3 years Python developer/u,
  );
  await choose("Kinh nghiệm Python", 5);
  await bar
    .getByLabel("Vì sao bạn sửa điểm? (bắt buộc)")
    .fill("Phỏng vấn xác nhận ứng viên dẫn dắt dự án Python.");
  await bar.getByRole("button", { name: "Lưu điểm đã sửa" }).click();
  await expect(panel.getByText("Đã lưu đánh giá.")).toBeVisible();
  await panel.getByRole("tab", { name: /^Lịch sử/u }).click();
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
