import { test, expect, type Page, type Route } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { components } from "../../packages/api-client/src/generated/staff";

type BoardRow = components["schemas"]["BoardRow"];
type ScreeningBoard = components["schemas"]["ScreeningBoard"];

// Batch screening (#screening/<run>) and the "Nạp CV" intake on a position. Signs in
// to the development stack like reports.spec.ts; every screening, candidate, application,
// PDF and AI route is mocked with page.route and serves synthetic (fictional) data, so no
// record is written. Never resets the database or prints secrets.
const root = path.resolve(import.meta.dirname, "../..");
const devConfig = JSON.parse(
  readFileSync(path.join(root, "infra/config/development.json"), "utf8"),
) as { network: { api_origin: string } };
const apiOrigin = new URL(devConfig.network.api_origin).origin;
const shotsDir = path.join(root, "docs/demo/screening");
mkdirSync(shotsDir, { recursive: true });

function hasDevState(dir: string): boolean {
  return (
    existsSync(path.join(dir, "admin.json")) &&
    existsSync(path.join(dir, "seed.json"))
  );
}

async function resolveDevStateDir(): Promise<string> {
  const envDir = process.env["CV_DEV_STATE_DIR"];
  if (envDir) {
    if (!hasDevState(envDir))
      throw new Error("DEV_STATE_REQUIRED: CV_DEV_STATE_DIR is incomplete");
    return envDir;
  }
  const candidates = [path.join(root, ".local/dev")];
  try {
    const output = execFileSync("git", ["worktree", "list", "--porcelain"], {
      cwd: root,
      encoding: "utf8",
    });
    for (const line of output.split(/\r?\n/u))
      if (line.startsWith("worktree "))
        candidates.push(
          path.join(line.slice("worktree ".length).trim(), ".local/dev"),
        );
  } catch {
    // This worktree's folder only.
  }
  const response = await fetch(`${apiOrigin}/auth/v1/instance`).catch(
    () => null,
  );
  if (!response?.ok)
    throw new Error("DEV_STACK_REQUIRED: start scripts.dev_stack first");
  const { instance_id: live } = (await response.json()) as {
    instance_id?: unknown;
  };
  const matched = candidates.find((dir) => {
    if (!hasDevState(dir)) return false;
    try {
      const installation = JSON.parse(
        readFileSync(path.join(dir, "installation.json"), "utf8"),
      ) as { instance_id?: unknown };
      return installation.instance_id === live;
    } catch {
      return false;
    }
  });
  if (!matched)
    throw new Error("DEV_STATE_MISMATCH: set CV_DEV_STATE_DIR explicitly");
  return matched;
}

let admin = { login_name: "", password: "" };
let seededCompany = "";

const RUN_ID = "5c5c5c5c-0000-4000-8000-000000000001";
const POSITION_ID = "34343434-5656-4787-8989-010101010001";
const AT = "2026-12-04T03:00:00+00:00";
const id = (n: number) =>
  `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;

const RUN = {
  id: RUN_ID,
  position_id: POSITION_ID,
  position_title: "Kế toán tổng hợp",
  company_id: id(902),
  rubric_definition_id: id(900),
  rubric_version: 2,
  title: "Lô thứ Năm",
  created_by: id(901),
  created_at: AT,
};

function boardRow(
  n: number,
  name: string,
  options: {
    confirmed?: string | null;
    estimate?: string;
    job?: "queued" | "running" | "completed" | "failed";
    error?: string;
    unknown?: boolean;
    integrity?: BoardRow["integrity"];
    // An estimate on the known criteria only, and how much of the rubric the AI knew.
    partial?: string;
    coverage?: BoardRow["ai_coverage"];
  },
): BoardRow {
  const job = options.job ?? "completed";
  return {
    application_id: id(n),
    application_revision: 1,
    candidate_id: id(n + 100),
    candidate_name: name,
    stage: "received",
    added_at: `2026-12-04T03:0${String(n % 10)}:00+00:00`,
    rubric_version: 2,
    rubric_matches_run: true,
    document: {
      upload: "ready",
      document_id: id(n + 200),
      version_number: 1,
      extraction: "complete",
      extraction_error: null,
    },
    ai_job: {
      id: id(n + 300),
      state: job,
      error_code: options.error ?? null,
      created_at: AT,
      source_document_id: id(n + 200),
      started_at: job === "queued" ? null : AT,
      finished_at: job === "completed" || job === "failed" ? AT : null,
    },
    ai_proposal:
      job === "completed"
        ? {
            id: id(n + 400),
            job_id: id(n + 300),
            created_at: AT,
            source_state: "current",
            from_latest_job: true,
          }
        : null,
    confirmed:
      options.confirmed === undefined
        ? null
        : {
            kind: "staff_confirmed",
            revision: 1,
            total: options.confirmed,
            exact_total: options.confirmed,
            recommendation: options.confirmed === null ? "pending" : "xem_xet",
            rubric_version: 2,
            assessed_at: AT,
            ai_assisted: true,
          },
    ai_estimate:
      options.estimate === undefined
        ? null
        : {
            kind: "ai_estimate",
            proposal_id: id(n + 400),
            total: options.estimate,
            exact_total: options.estimate,
          },
    ai_partial_estimate:
      options.partial === undefined
        ? null
        : {
            kind: "ai_partial_estimate",
            proposal_id: id(n + 400),
            value: options.partial,
            exact_value: options.partial,
          },
    ai_coverage: options.coverage ?? null,
    // Review hints of the row's current CV; null shows nothing.
    integrity: options.integrity ?? null,
  };
}

/** A coverage of the 30/25/25/20 demo rubric. */
function coverage(
  known: number,
  percent: number,
  share: string,
  changes: Partial<NonNullable<BoardRow["ai_coverage"]>> = {},
): NonNullable<BoardRow["ai_coverage"]> {
  return {
    known,
    weighted: 4,
    known_weight_percent: percent,
    exact_share: share,
    unknown: [],
    mandatory_unknown: [],
    mandatory_below: [],
    ...changes,
  };
}

const BOARD: ScreeningBoard = {
  run: RUN,
  ai_ms_per_cv: 150_000,
  as_of: AT,
  partial_rule: { min_known: 2, min_share: "1/2", min_weight_percent: 50 },
  items: [
    boardRow(1, "Trần Thị Đã Chấm (hư cấu)", { confirmed: "3.10" }),
    boardRow(2, "Lê Văn Chưa Đủ (hư cấu)", { confirmed: null }),
    boardRow(3, "Phạm Thị Cao (hư cấu)", {
      confirmed: "4.20",
      integrity: {
        version: "ig-v1",
        document_id: id(203),
        count: 2,
        codes: ["HIDDEN_TEXT_PAGE", "INSTRUCTION_LINE"],
      },
    }),
    boardRow(4, "Đỗ Văn Ước Thấp (hư cấu)", {
      estimate: "2.50",
      integrity: {
        version: "ig-v1",
        document_id: id(204),
        count: 1,
        codes: ["KEYWORD_STUFFING"],
      },
    }),
    boardRow(5, "Ngô Thị Ước Cao (hư cấu)", {
      estimate: "4.75",
      coverage: coverage(4, 100, "1", {
        mandatory_below: [
          { key: "python", title: "Kinh nghiệm Python", level: 2, minimum: 3 },
        ],
      }),
    }),
    boardRow(6, "Vũ Văn Chưa Rõ (hư cấu)", {
      unknown: true,
      coverage: coverage(1, 30, "0.3", {
        unknown: [
          { key: "sql", title: "SQL" },
          { key: "docker", title: "Docker" },
          { key: "english", title: "Tiếng Anh" },
        ],
      }),
    }),
    boardRow(9, "Lý Thị Một Phần (hư cấu)", {
      partial: "4.40",
      coverage: coverage(3, 70, "0.7", {
        unknown: [{ key: "python", title: "Kinh nghiệm Python" }],
        mandatory_unknown: [{ key: "python", title: "Kinh nghiệm Python" }],
      }),
    }),
    boardRow(7, "Hồ Thị Gián Đoạn (hư cấu)", {
      job: "failed",
      error: "AI_INTERRUPTED",
    }),
    boardRow(8, "Bùi Văn Chờ (hư cấu)", { job: "queued" }),
  ],
};

type Call = { method: string; path: string; body: unknown; key: string | null };

/** One handler for every mocked API path; returns the calls it saw. */
async function routeApi(
  page: Page,
  answer: (call: Call, url: URL) => unknown,
): Promise<Call[]> {
  const calls: Call[] = [];
  await page.route(
    (url) =>
      url.origin === apiOrigin &&
      (url.pathname.startsWith("/staff/v1/screening-runs") ||
        url.pathname.startsWith("/staff/v1/intake") ||
        url.pathname.startsWith("/staff/v1/candidates") ||
        url.pathname.startsWith("/staff/v1/applications")),
    async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      let body: unknown = null;
      const type = request.headers()["content-type"] ?? "";
      if (type.includes("json")) body = request.postDataJSON() as unknown;
      const call = {
        method: request.method(),
        path: url.pathname,
        body,
        key: request.headers()["idempotency-key"] ?? null,
      };
      calls.push(call);
      const json = answer(call, url);
      if (json === undefined) return route.continue();
      if (json instanceof Response)
        return route.fulfill({
          status: json.status,
          json: (await json.json()) as unknown,
        });
      return route.fulfill({ json });
    },
  );
  return calls;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Tên đăng nhập").fill(admin.login_name);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  const replace = page.getByRole("button", {
    name: "Đóng phiên cũ nhất và đăng nhập",
  });
  const logout = page.getByRole("button", { name: "Đăng xuất", exact: true });
  await expect(replace.or(logout)).toBeVisible();
  if (await replace.isVisible()) await replace.click();
  await expect(logout).toBeVisible();
}

async function go(page: Page, hash: string): Promise<void> {
  await page.evaluate(() => {
    location.hash = "settings";
  });
  await page.evaluate((target) => {
    location.hash = target;
  }, hash);
}

function pdf(name: string) {
  return {
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from(`%PDF-1.7\n% synthetic ${name}\n%%EOF\n`),
  };
}

const policy = (kind: string, n: number) => ({
  id: id(700 + n),
  kind,
  version: `v-${kind}`,
  owner_user_id: id(799),
  owner_role: "admin",
  expires_at: "2027-12-31T00:00:00+00:00",
  synthetic_only: true,
  description: `Chính sách ${kind} mẫu`,
  source_kinds: ["staff_entry", "candidate_provided", "referral"],
  data_classes: [],
});

const METADATA = {
  policies: ["source", "consent", "retention", "erasure", "resource"].map(
    policy,
  ),
  next_after: null,
  limit: 25,
  source_kinds: ["staff_entry", "candidate_provided", "referral"],
  actual_erasure: false,
  constraints: {
    version: 1,
    name_characters: 120,
    email_characters: 254,
    phone_characters: 32,
    source_characters: 500,
    reason_characters: 500,
    page_size: 25,
    max_page_size: 100,
    search_characters: 120,
    duplicate_limit: 10,
  },
};

const EXISTING = {
  id: id(600),
  revision: 3,
  privacy_epoch: id(601),
  scope_id: id(602),
  display_name: "Nguyễn Văn Có Sẵn (hư cấu)",
  email: "co.san@example.test",
  phone: null,
};

const EXISTING_SECOND = {
  id: id(605),
  revision: 2,
  privacy_epoch: id(606),
  scope_id: id(607),
  display_name: "Trần Thị Trùng Hai (hư cấu)",
  email: "trung.hai@example.test",
  phone: null,
};

async function openIntakeDialog(page: Page) {
  await go(page, `positions/${seededCompany}`);
  const positionList = page.getByRole("region", {
    name: "Danh sách vị trí",
    exact: true,
  });
  await positionList.locator("button[aria-pressed]").first().click();
  const detail = page.getByRole("article");
  await detail.getByRole("tab", { name: "Hồ sơ", exact: true }).click();
  await detail.getByRole("button", { name: "Nạp CV", exact: true }).click();
  return page.getByRole("dialog", { name: /Nạp CV/u });
}

test.describe.serial("Batch screening", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    const stateDir = await resolveDevStateDir();
    const read = (name: string) =>
      JSON.parse(readFileSync(path.join(stateDir, name), "utf8")) as Record<
        string,
        unknown
      >;
    admin = read("admin.json") as typeof admin;
    const seed = read("seed.json") as { company_id?: string };
    seededCompany = seed.company_id ?? "";
    if (!seededCompany)
      throw new Error("SEED_REQUIRED: seed.json has no company");
    const context = await browser.newContext({
      viewport: { width: 1360, height: 900 },
      locale: "vi-VN",
    });
    page = await context.newPage();
    await signIn(page);
  });

  test.afterEach(async () => {
    await page.unrouteAll({ behavior: "wait" });
  });

  test.afterAll(async () => {
    try {
      const logout = page.getByRole("button", {
        name: "Đăng xuất",
        exact: true,
      });
      if (await logout.isVisible()) {
        await logout.click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "Đăng xuất", exact: true })
          .click();
      }
    } finally {
      await page.context().close();
    }
  });

  test("1. The board keeps confirmed scores and AI estimates apart", async () => {
    const calls = await routeApi(page, (call) => {
      if (call.path.endsWith("/board")) return BOARD;
      if (call.path.endsWith("/ai-assessments") && call.method === "POST")
        return {
          id: id(999),
          application_id: id(7),
          state: "queued",
          error_code: null,
          created_at: AT,
          finished_at: null,
        };
      return undefined;
    });
    await go(page, `screening/${RUN_ID}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Lô thứ Năm" }),
    ).toBeVisible();

    const confirmed = page.getByRole("table", { name: "Hồ sơ đã chấm" });
    await expect(
      page.getByRole("button", { name: "Đã chấm (3)", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Điểm do nhân viên chấm")).toBeVisible();
    await expect(confirmed.locator("[data-screening-candidate]")).toHaveText([
      "Phạm Thị Cao (hư cấu)",
      "Trần Thị Đã Chấm (hư cấu)",
      "Lê Văn Chưa Đủ (hư cấu)",
    ]);
    await expect(confirmed.locator("[data-screening-total]")).toHaveText([
      "4,20",
      "3,10",
      "Chưa xác định",
    ]);
    // A confirmed row never shows an AI number.
    await expect(confirmed).not.toContainText("AI ước tính");

    const pending = page.getByRole("table", { name: "Hồ sơ chờ chấm" });
    // Band 0 (estimates) and Band 2 (needs staff) open initially; Band 1 starts closed.
    await expect(pending.locator("[data-screening-candidate]")).toHaveText([
      "Ngô Thị Ước Cao (hư cấu)",
      "Lý Thị Một Phần (hư cấu)",
      "Đỗ Văn Ước Thấp (hư cấu)",
      "Hồ Thị Gián Đoạn (hư cấu)",
      "Bùi Văn Chờ (hư cấu)",
    ]);
    // Each group has a heading row that names it, counts its rows and counts rows needing staff.
    await expect(pending.locator("[data-screening-group] th")).toHaveText([
      "Có ước tính AI (3)",
      "AI chưa rõ đủ tiêu chí để ước tính (1)",
      "Chưa có gợi ý của AI (2) · 1 hồ sơ cần thao tác",
    ]);
    await expect(
      pending.locator('[data-screening-group] th[scope="rowgroup"]'),
    ).toHaveCount(3);
    // Opening the closed group shows all six pending rows in order.
    await pending
      .getByRole("button", {
        name: "AI chưa rõ đủ tiêu chí để ước tính (1)",
        exact: true,
      })
      .click();
    await expect(pending.locator("[data-screening-candidate]")).toHaveText([
      "Ngô Thị Ước Cao (hư cấu)",
      "Lý Thị Một Phần (hư cấu)",
      "Đỗ Văn Ước Thấp (hư cấu)",
      "Vũ Văn Chưa Rõ (hư cấu)",
      "Hồ Thị Gián Đoạn (hư cấu)",
      "Bùi Văn Chờ (hư cấu)",
    ]);
    await expect(pending.locator("caption")).toContainText(
      "Thứ tự do AI gợi ý, chưa phải điểm. Mở từng hồ sơ để chấm.",
    );
    const captionBox = await pending.locator("caption").boundingBox();
    const headerBox = await pending.locator("thead").boundingBox();
    expect(captionBox).not.toBeNull();
    expect(headerBox).not.toBeNull();
    if (captionBox && headerBox) {
      expect(captionBox.y + captionBox.height).toBeLessThanOrEqual(
        headerBox.y + 1,
      );
    }
    await expect(
      page.getByText("Xếp theo ước tính của AI, chưa phải điểm."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Cách xếp thứ tự" }),
    ).toHaveCount(0);
    // Two sections, never one shared numeric column.
    await expect(pending.getByRole("columnheader")).not.toContainText([
      "Tổng điểm đã chấm",
    ]);
    const high = pending.getByRole("row", { name: /Ngô Thị Ước Cao/u });
    await expect(high).toContainText("AI ước tính · chưa xác nhận");
    await expect(high).toContainText("4,75");
    const badge = high.locator('[data-variant="estimate"]');
    await expect(badge).toHaveCSS("border-top-style", "dashed");
    // A note on a mandatory criterion changes neither the number nor the order.
    await expect(high).toContainText(
      "Bắt buộc “Kinh nghiệm Python”: AI gợi ý mức 2, yêu cầu từ mức 3, cần kiểm tra",
    );
    // An estimate on the known criteria says so in words, not only by its look.
    const partly = pending.getByRole("row", { name: /Lý Thị Một Phần/u });
    await expect(partly).toContainText("AI đã đọc");
    await expect(partly).toContainText("AI ước tính · chưa đủ tiêu chí");
    await expect(partly).not.toContainText("AI ước tính · chưa xác nhận");
    await expect(partly).toContainText("4,40");
    await expect(partly).toContainText(
      "Đã rõ 70% trọng số (3/4 tiêu chí) — chưa đủ",
    );
    await expect(partly).toContainText(
      "Tiêu chí bắt buộc chưa rõ: Kinh nghiệm Python",
    );
    await partly.locator("summary").click();
    await expect(partly).toContainText("Chưa rõ: Kinh nghiệm Python");
    // "3/4" is spoken "3 trên 4": the visible line is hidden from screen readers.
    const spoken = partly.getByText(/3 trên 4 tiêu chí/u);
    await expect(spoken).toHaveCount(1);
    await expect(spoken).not.toHaveAttribute("aria-hidden", "true");
    await expect(
      partly.locator('[aria-hidden="true"]', { hasText: "(3/4 tiêu chí)" }),
    ).toHaveCount(1);
    const unknown = pending.getByRole("row", { name: /Vũ Văn Chưa Rõ/u });
    await expect(unknown).toContainText("AI đã đọc");
    await expect(unknown).toContainText("AI mới rõ 1/4 tiêu chí");
    await unknown.locator("summary").click();
    await expect(unknown).toContainText("Đã rõ 30% trọng số.");
    await expect(unknown).toContainText("Chưa rõ: SQL, Docker, Tiếng Anh");
    await expect(unknown).not.toContainText("0,00");
    await expect(
      page.getByText(/1 hồ sơ đang chờ AI, còn khoảng 3 phút/u),
    ).toBeVisible();

    // A review hint is a neutral note under the name: it keeps the order above and only
    // shows where there is something to look at, never "0".
    const hinted = confirmed.getByRole("row", { name: /Phạm Thị Cao/u });
    const hint = hinted.locator(".integrity-badge");
    await expect(hint).toBeVisible();
    await expect(hint).toContainText("Nên đọc kỹ CV (2 chỗ)");
    await expect(hint).toHaveAttribute(
      "title",
      "Nên đọc kỹ CV: Trang chưa đọc được do cách trình bày; Dòng giống câu ra lệnh cho phần mềm",
    );
    await expect(hint).toHaveAttribute("data-variant", "outline");
    await expect(hinted).toContainText(
      "Trang chưa đọc được do cách trình bày; Dòng giống câu ra lệnh cho phần mềm",
    );
    const low = pending.getByRole("row", { name: /Đỗ Văn Ước Thấp/u });
    const lowHint = low.locator(".integrity-badge");
    await expect(lowHint).toContainText(
      "Nên đọc kỹ: Kỹ năng liệt kê hoặc lặp nhiều",
    );
    await expect(lowHint).toHaveAttribute(
      "title",
      "Nên đọc kỹ CV: Kỹ năng liệt kê hoặc lặp nhiều",
    );
    await expect(page.locator(".integrity-badge")).toHaveCount(2);
    await expect(page.getByText(/Nên đọc kỹ CV \(0/u)).toHaveCount(0);
    for (const word of ["gian lận", "điểm đỏ", "cảnh báo", "lừa đảo"]) {
      await expect(confirmed).not.toContainText(word);
      await expect(pending).not.toContainText(word);
    }

    await expect(
      hinted.getByRole("link", { name: /^Chấm điểm/u }),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(shotsDir, "screening-board.png"),
      fullPage: true,
    });

    // Closing "Đã chấm" hides its table and stays closed after a refresh.
    const boardReadsBefore = calls.filter((call) =>
      call.path.endsWith("/board"),
    ).length;
    await page
      .getByRole("button", { name: "Đã chấm (3)", exact: true })
      .click();
    await expect(confirmed).toHaveCount(0);
    await expect(page.getByText("Điểm do nhân viên chấm")).toBeVisible();

    // "Chạy lại AI" only where the job was interrupted; it reloads the board.
    await expect(
      pending.getByRole("button", { name: "Chạy lại AI" }),
    ).toHaveCount(1);
    const interrupted = pending.getByRole("row", { name: /Hồ Thị Gián Đoạn/u });
    await expect(interrupted).toContainText("AI bị gián đoạn");
    await expect(
      interrupted.getByRole("link", { name: /^Chấm điểm/u }),
    ).toBeVisible();
    await interrupted.getByRole("button", { name: "Chạy lại AI" }).click();
    await expect(page.getByText(/Đã xếp hàng AI cho hồ sơ/u)).toBeVisible();
    // The pressed button is disabled and leaves its row: focus waits on the notice.
    await expect(page.getByText(/Đã xếp hàng AI cho hồ sơ/u)).toBeFocused();
    await expect
      .poll(() => calls.filter((call) => call.path.endsWith("/board")).length)
      .toBeGreaterThan(boardReadsBefore);
    await expect(confirmed).toHaveCount(0);
    const rerun = calls.find(
      (call) => call.method === "POST" && call.path.endsWith("/ai-assessments"),
    );
    // On the run's rubric, through the run.
    expect(rerun?.path).toBe(
      `/staff/v1/screening-runs/${RUN_ID}/items/${id(7)}/ai-assessments`,
    );
    expect(rerun?.key).toBeTruthy();

    await expect(
      high.getByRole("link", { name: /^Xem đề xuất/u }),
    ).toHaveAttribute("href", `#review/${id(5)}/${RUN_ID}`);
    await high.getByRole("link", { name: /^Xem đề xuất/u }).click();
    await expect(page).toHaveURL(new RegExp(`#review/${id(5)}/${RUN_ID}$`));
  });

  test("2. Dropping CVs files each one in order and opens the board", async () => {
    let candidates = 0;
    const calls = await routeApi(page, (call, url) => {
      const p = call.path;
      if (p === "/staff/v1/screening-runs" && call.method === "GET")
        return { items: [] };
      if (p === "/staff/v1/screening-runs" && call.method === "POST")
        return { run: RUN, replayed: false };
      if (p === "/staff/v1/intake/limits")
        return { max_bytes: 10 * 1024 * 1024 };
      if (p === "/staff/v1/intake/preview") {
        candidates += 1;
        return candidates === 1
          ? {
              display_name: "Lý Thị Mới (hư cấu)",
              contacts: [{ kind: "email", value: "ly.moi@example.test" }],
            }
          : {
              display_name: "Nguyễn Văn Có Sẵn (hư cấu)",
              contacts: [{ kind: "email", value: "co.san@example.test" }],
            };
      }
      if (p === "/staff/v1/candidates/metadata") return METADATA;
      if (p === "/staff/v1/candidates" && call.method === "GET") {
        const q = url.searchParams.get("q") ?? "";
        return {
          items: q === "co.san@example.test" ? [EXISTING] : [],
          next_after: null,
        };
      }
      if (p === "/staff/v1/candidates" && call.method === "POST")
        return {
          candidate: {
            id: id(610),
            revision: 1,
            privacy_epoch: id(611),
            scope_id: id(612),
          },
          replayed: false,
        };
      if (p === "/staff/v1/applications" && call.method === "POST") {
        const body = call.body as { candidate_id: string };
        if (body.candidate_id === EXISTING.id)
          return new Response(
            JSON.stringify({
              code: "APPLICATION_DUPLICATE",
              message: "Ứng viên đã có hồ sơ cho vị trí trong phạm vi này.",
            }),
            { status: 409 },
          );
        return {
          application: { id: id(620), scope_id: id(612) },
          event: null,
          replayed: false,
        };
      }
      if (p === "/staff/v1/applications" && call.method === "GET")
        return {
          items: [{ id: id(630), scope_id: id(602) }],
          next_after: null,
        };
      if (p.endsWith("/items"))
        return {
          item: {
            run_id: RUN_ID,
            application_id: id(620),
            added_by: id(901),
            added_at: AT,
          },
          added: true,
          replayed: false,
        };
      if (p.endsWith("/pdfs") && call.method === "GET")
        return { items: [], next_after: null };
      if (p.endsWith("/uploads") && call.method === "POST") return {};
      if (p.endsWith("/progress")) return { received_bytes: 0 };
      if (p.endsWith("/bytes")) return { document_id: id(640) };
      if (p.endsWith("/extraction")) return { state: "complete" };
      if (p.endsWith("/ai-assessments"))
        return {
          id: id(650),
          application_id: id(620),
          state: "queued",
          error_code: null,
          created_at: AT,
          finished_at: null,
        };
      if (p.endsWith("/board")) return { ...BOARD, items: [] };
      // The intake reads one row of the run, not the board.
      if (
        call.method === "GET" &&
        /\/screening-runs\/[0-9a-f-]{36}\/items\/[0-9a-f-]{36}$/u.test(p)
      )
        return { run_id: RUN_ID, item: null, as_of: AT };
      return undefined;
    });

    const dialog = await openIntakeDialog(page);
    await expect(dialog.getByLabel("Tên lượt sàng lọc")).toHaveValue(
      /^Lô \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/u,
    );
    await dialog.getByLabel("Chọn tệp CV dạng PDF").setInputFiles([
      pdf("ly-moi.pdf"),
      pdf("co-san.pdf"),
      {
        name: "ghi-chu.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("không phải PDF"),
      },
    ]);
    await expect(
      dialog.getByText("Bỏ qua 1 tệp rỗng hoặc không phải PDF."),
    ).toBeVisible();
    await expect(dialog.getByText("Cần xử lý (1)")).toBeVisible();
    await expect(dialog.locator("[data-ready-toggle]")).toContainText(
      "Đã đủ thông tin (1)",
    );
    await expect(dialog.getByText("Còn 1 CV cần xử lý")).toBeVisible();

    // Open "Đã đủ thông tin (1)" and edit ly-moi.pdf.
    await dialog.locator("[data-ready-toggle]").click();
    await dialog
      .getByRole("button", {
        name: "Sửa thông tin của ly-moi.pdf",
        exact: true,
      })
      .click();
    await expect(dialog.getByLabel("Họ và tên của ly-moi.pdf")).toHaveValue(
      "Lý Thị Mới (hư cấu)",
    );

    // The second CV matches an existing candidate: Start focuses its duplicate choice.
    const choice = dialog.getByRole("combobox", {
      name: "Ứng viên trùng với co-san.pdf",
      exact: true,
    });
    await expect(choice).toBeVisible();
    await dialog
      .getByRole("button", { name: "Bắt đầu nạp 2 CV", exact: true })
      .click();
    await expect(choice).toBeFocused();
    await expect(
      dialog.getByText(/co-san.pdf: Chọn dùng ứng viên có sẵn hay tạo mới/u),
    ).toBeVisible();
    await choice.click();
    await page
      .getByRole("option", {
        name: `Dùng ứng viên có sẵn: ${EXISTING.display_name} · ${EXISTING.email}`,
        exact: true,
      })
      .click();
    // The closed list hands focus back to its control; moving focus regroups co-san into ready.
    await expect(choice).toBeFocused();

    // Editing an email and pressing Enter (no blur) never files the row with the
    // old duplicate check: Start automatically rechecks the new email.
    const email = dialog.getByLabel("Email của ly-moi.pdf");
    await email.fill("ly.moi.khac@example.test");
    await expect(dialog.locator("[data-ready-toggle]")).toContainText(
      "Đã đủ thông tin (2)",
    );
    await email.press("Enter");
    await expect(
      dialog.locator("[data-draft-row]", { hasText: "ly-moi.pdf" }),
    ).toContainText("Không trùng");

    await dialog
      .getByRole("combobox", { name: "CV này từ đâu có?", exact: true })
      .click();
    await page
      .getByRole("option", { name: "Nhân viên tự nhập", exact: true })
      .click();
    await dialog
      .getByLabel("Ghi rõ thêm về nguồn")
      .fill("Ứng viên gửi CV qua email tuyển dụng (hư cấu).");
    await dialog
      .getByText(/Ứng viên đã đồng ý cho dùng hồ sơ này để tuyển dụng/u)
      .click();
    const synthetic = dialog.getByText(/Đây là dữ liệu giả để thử phần mềm/u);
    if (await synthetic.isVisible()) await synthetic.click();
    await dialog
      .getByRole("button", { name: "Bắt đầu nạp 2 CV", exact: true })
      .click();

    await expect(page).toHaveURL(new RegExp(`#screening/${RUN_ID}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: "Lô thứ Năm" }),
    ).toBeVisible();
    await expect
      .poll(
        () =>
          calls.filter((call) => call.path.endsWith("/ai-assessments")).length,
      )
      .toBe(2);

    // Nothing is written by the preview; the batch consent goes with each new candidate.
    const created = calls.filter(
      (call) => call.method === "POST" && call.path === "/staff/v1/candidates",
    );
    expect(created).toHaveLength(1);
    expect(created[0]?.body).toMatchObject({
      display_name: "Lý Thị Mới (hư cấu)",
      email: "ly.moi.khac@example.test",
      consent_confirmed: true,
      source_kind: "staff_entry",
    });
    // Strictly one CV after the other, in demo-seed order.
    const steps = calls
      .filter(
        (call) =>
          call.method !== "GET" &&
          !call.path.endsWith("/progress") &&
          !call.path.endsWith("/preview"),
      )
      .map((call) =>
        call.path.replace(/[0-9a-f-]{36}/gu, ":id").replace("/staff/v1/", ""),
      );
    expect(steps).toEqual([
      "screening-runs",
      "candidates",
      "applications",
      "screening-runs/:id/items",
      "candidates/:id/pdfs/uploads",
      "candidates/:id/pdfs/uploads/:id/bytes",
      "candidates/:id/pdfs/:id/extraction",
      "screening-runs/:id/items/:id/ai-assessments",
      "applications",
      "screening-runs/:id/items",
      "candidates/:id/pdfs/uploads",
      "candidates/:id/pdfs/uploads/:id/bytes",
      "candidates/:id/pdfs/:id/extraction",
      "screening-runs/:id/items/:id/ai-assessments",
    ]);
    const attached = calls.find(
      (call) =>
        call.path.endsWith("/items") &&
        (call.body as { application_id: string }).application_id === id(630),
    );
    expect(attached, "the duplicate application is attached").toBeTruthy();
    // The AI step reads the application's row, never the whole board.
    const reads = calls
      .filter(
        (call) =>
          call.method === "GET" && /\/items\/[0-9a-f-]{36}$/u.test(call.path),
      )
      .map((call) => call.path.replace(/[0-9a-f-]{36}/gu, ":id"));
    expect(reads.length).toBeGreaterThanOrEqual(2);
    expect(new Set(reads)).toEqual(
      new Set(["/staff/v1/screening-runs/:id/items/:id"]),
    );
  });

  test("3. Closing a batch asks before it throws the files away", async () => {
    const calls = await routeApi(page, (call) => {
      if (call.path === "/staff/v1/screening-runs" && call.method === "GET")
        return { items: [] };
      if (call.path === "/staff/v1/intake/limits")
        return { max_bytes: 10 * 1024 * 1024 };
      if (call.path === "/staff/v1/intake/preview")
        return {
          display_name: "Lê Văn Giữ (hư cấu)",
          contacts: [{ kind: "email", value: "giu@example.test" }],
        };
      if (call.path === "/staff/v1/candidates/metadata") return METADATA;
      if (call.path === "/staff/v1/candidates" && call.method === "GET")
        return { items: [], next_after: null };
      return undefined;
    });

    const dialog = await openIntakeDialog(page);
    await expect(dialog).toBeVisible();
    // Esc with no files closes at once.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await page
      .getByRole("article")
      .getByRole("button", { name: "Nạp CV", exact: true })
      .click();
    await expect(dialog).toBeVisible();
    await dialog
      .getByLabel("Chọn tệp CV dạng PDF")
      .setInputFiles([pdf("mot.pdf")]);
    await expect(
      dialog.getByRole("button", { name: "Bắt đầu nạp 1 CV", exact: true }),
    ).toBeVisible();

    await page.keyboard.press("Escape");
    const alert = page.getByRole("alertdialog", { name: "Bỏ lô gồm 1 CV?" });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Chưa có gì được lưu.");
    await expect(
      alert.getByRole("button", { name: "Ở lại", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(alert).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Bắt đầu nạp 1 CV", exact: true }),
    ).toBeVisible();

    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
    await expect(alert).toBeVisible();
    await alert.getByRole("button", { name: "Bỏ lô", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(
      calls.filter(
        (call) =>
          call.method === "POST" && call.path === "/staff/v1/screening-runs",
      ),
    ).toHaveLength(0);
  });

  test("4. Start stays in view with twelve files", async () => {
    let seen = 0;
    await routeApi(page, (call) => {
      if (call.path === "/staff/v1/screening-runs" && call.method === "GET")
        return { items: [] };
      if (call.path === "/staff/v1/intake/limits")
        return { max_bytes: 10 * 1024 * 1024 };
      if (call.path === "/staff/v1/intake/preview") {
        seen += 1;
        return {
          display_name: "",
          contacts: [
            { kind: "email", value: `muoi-hai-${String(seen)}@example.test` },
          ],
        };
      }
      if (call.path === "/staff/v1/candidates/metadata") return METADATA;
      if (call.path === "/staff/v1/candidates" && call.method === "GET")
        return { items: [], next_after: null };
      return undefined;
    });

    const dialog = await openIntakeDialog(page);
    const twelve = Array.from({ length: 12 }, (_, index) =>
      pdf(`cv-${String(index + 1)}.pdf`),
    );
    await dialog.getByLabel("Chọn tệp CV dạng PDF").setInputFiles(twelve);
    await expect(dialog.getByText("Cần xử lý (12)")).toBeVisible();

    const startBtn = dialog.getByRole("button", {
      name: "Bắt đầu nạp 12 CV",
      exact: true,
    });
    await expect(startBtn).toBeVisible();
    const box = await startBtn.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(900);
    }

    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Bỏ lô", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
  });

  test("5. One choice for all clear duplicates", async () => {
    let seen = 0;
    await routeApi(page, (call, url) => {
      if (call.path === "/staff/v1/screening-runs" && call.method === "GET")
        return { items: [] };
      if (call.path === "/staff/v1/intake/limits")
        return { max_bytes: 10 * 1024 * 1024 };
      if (call.path === "/staff/v1/intake/preview") {
        seen += 1;
        return seen === 1
          ? {
              display_name: EXISTING.display_name,
              contacts: [{ kind: "email", value: EXISTING.email }],
            }
          : {
              display_name: EXISTING_SECOND.display_name,
              contacts: [{ kind: "email", value: EXISTING_SECOND.email }],
            };
      }
      if (call.path === "/staff/v1/candidates/metadata") return METADATA;
      if (call.path === "/staff/v1/candidates" && call.method === "GET") {
        const q = url.searchParams.get("q") ?? "";
        if (q === EXISTING.email)
          return { items: [EXISTING], next_after: null };
        if (q === EXISTING_SECOND.email)
          return { items: [EXISTING_SECOND], next_after: null };
        return { items: [], next_after: null };
      }
      return undefined;
    });

    const dialog = await openIntakeDialog(page);
    await dialog
      .getByLabel("Chọn tệp CV dạng PDF")
      .setInputFiles([pdf("trung-1.pdf"), pdf("trung-2.pdf")]);
    await expect(dialog.getByText("Cần xử lý (2)")).toBeVisible();
    await dialog
      .getByRole("button", {
        name: "Dùng ứng viên có sẵn cho 2 CV",
        exact: true,
      })
      .click();
    await expect(dialog.locator("[data-ready-toggle]")).toContainText(
      "Đã đủ thông tin (2)",
    );
    await expect(dialog.getByText(/Cần xử lý/u)).toHaveCount(0);

    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Bỏ lô", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
  });

  test("6. Editing row 1 then clicking Bỏ on row 3 removes only row 3", async () => {
    let seen = 0;
    await routeApi(page, (call) => {
      if (call.path === "/staff/v1/screening-runs" && call.method === "GET")
        return { items: [] };
      if (call.path === "/staff/v1/intake/limits")
        return { max_bytes: 10 * 1024 * 1024 };
      if (call.path === "/staff/v1/intake/preview") {
        seen += 1;
        return {
          display_name: "",
          contacts: [
            { kind: "email", value: `row-${String(seen)}@example.test` },
          ],
        };
      }
      if (call.path === "/staff/v1/candidates/metadata") return METADATA;
      if (call.path === "/staff/v1/candidates" && call.method === "GET")
        return { items: [], next_after: null };
      return undefined;
    });

    const dialog = await openIntakeDialog(page);
    await dialog
      .getByLabel("Chọn tệp CV dạng PDF")
      .setInputFiles([pdf("dong-1.pdf"), pdf("dong-2.pdf"), pdf("dong-3.pdf")]);
    await expect(dialog.getByText("Cần xử lý (3)")).toBeVisible();

    await dialog
      .getByLabel("Họ và tên của dong-1.pdf")
      .fill("Nguyễn Văn Một (hư cấu)");
    await dialog
      .getByRole("button", { name: "Bỏ dong-3.pdf khỏi lô", exact: true })
      .click();

    await expect(
      dialog.getByRole("button", { name: "Bắt đầu nạp 2 CV", exact: true }),
    ).toBeVisible();
    await expect(dialog.getByText("Cần xử lý (1)")).toBeVisible();
    await expect(dialog.locator("[data-ready-toggle]")).toContainText(
      "Đã đủ thông tin (1)",
    );
    await expect(dialog).toContainText("dong-2.pdf");
    await expect(dialog).not.toContainText("dong-3.pdf");
    await dialog.locator("[data-ready-toggle]").click();
    await expect(dialog).toContainText("dong-1.pdf");

    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Bỏ lô", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
  });

  test("scoring goes from one CV of the batch to the next and back", async () => {
    const app1 = id(5);
    const app2 = id(9);
    let savedFirst = false;
    const criteria = [
      {
        key: "python",
        title: "Kinh nghiệm Python",
        description: "Kinh nghiệm phát triển dịch vụ Python.",
        weight: "100",
        mandatory: null,
        levels: [1, 2, 3, 4, 5].map((level) => ({
          level,
          description: `Mức ${String(level)}`,
          duration: null,
        })),
      },
    ];
    const savedRecord = {
      id: id(850),
      application_id: app1,
      rubric_definition_id: id(900),
      ai_proposal_id: null,
      revision: 1,
      previous_id: null,
      actor_id: id(901),
      actor_login_name: admin.login_name,
      reason: null,
      total: null,
      exact_total: null,
      recommendation: "pending",
      reasons: [],
      mandatory: {},
      ratings: [
        {
          criterion_key: "python",
          level: null,
          evidence_confirmed: false,
          evidence: [],
          override_reason: null,
          source: "staff",
        },
      ],
      created_at: AT,
    };

    await routeApi(page, (call) => {
      const p = call.path;
      if (p.endsWith("/board")) {
        return {
          ...BOARD,
          items: [
            boardRow(5, "Ngô Thị Ước Cao (hư cấu)", {
              ...(savedFirst ? { confirmed: null } : { estimate: "4.75" }),
            }),
            boardRow(9, "Lý Thị Một Phần (hư cấu)", { estimate: "4.40" }),
          ],
        };
      }
      if (p === `/staff/v1/applications/${app1}` && call.method === "GET") {
        return {
          id: app1,
          candidate_id: id(105),
          company_id: RUN.company_id,
          company_name: "Công ty Mẫu",
          position_id: POSITION_ID,
          position_title: RUN.position_title,
          stage: "evaluating",
          stage_label: "Đang đánh giá",
          revision: 1,
          jd_version: 1,
          rubric_version: 2,
          score: null,
        };
      }
      if (p === `/staff/v1/applications/${app2}` && call.method === "GET") {
        return {
          id: app2,
          candidate_id: id(109),
          company_id: RUN.company_id,
          company_name: "Công ty Mẫu",
          position_id: POSITION_ID,
          position_title: RUN.position_title,
          stage: "evaluating",
          stage_label: "Đang đánh giá",
          revision: 1,
          jd_version: 1,
          rubric_version: 2,
          score: null,
        };
      }
      if (p === `/staff/v1/candidates/${id(105)}` && call.method === "GET") {
        return {
          id: id(105),
          display_name: "Ngô Thị Ước Cao (hư cấu)",
          consent_status: "active",
          archived_at: null,
          revision: 1,
          scope_id: id(602),
          privacy_epoch: id(601),
        };
      }
      if (p === `/staff/v1/candidates/${id(109)}` && call.method === "GET") {
        return {
          id: id(109),
          display_name: "Lý Thị Một Phần (hư cấu)",
          consent_status: "active",
          archived_at: null,
          revision: 1,
          scope_id: id(602),
          privacy_epoch: id(601),
        };
      }
      if (p.endsWith("/pdfs") && call.method === "GET") {
        return { items: [], next_after: null };
      }
      if (p === `/staff/v1/applications/${app1}/assessments`) {
        if (call.method === "POST") {
          savedFirst = true;
          return { assessment: savedRecord, replayed: false };
        }
        return {
          application_id: app1,
          archived: false,
          rubric_id: id(900),
          rubric_version: 2,
          unavailable_reason: null,
          criteria,
          current_revision: savedFirst ? 1 : 0,
          history: savedFirst ? [savedRecord] : [],
          facts: [],
          reviewable_facts: 0,
          evidence_policy: {
            experience_kinds: ["work_period"],
            levels_by_citations: [3, 4, 5],
            skill_only_max_level: 2,
          },
          reason_characters: 500,
          ai: "idle",
          ai_reason: null,
          job: null,
          proposal: null,
        };
      }
      if (
        p === `/staff/v1/applications/${app2}/assessments` &&
        call.method === "GET"
      ) {
        return {
          application_id: app2,
          archived: false,
          rubric_id: id(900),
          rubric_version: 2,
          unavailable_reason: null,
          criteria,
          current_revision: 0,
          history: [],
          facts: [],
          reviewable_facts: 0,
          evidence_policy: {
            experience_kinds: ["work_period"],
            levels_by_citations: [3, 4, 5],
            skill_only_max_level: 2,
          },
          reason_characters: 500,
          ai: "idle",
          ai_reason: null,
          job: null,
          proposal: null,
        };
      }
      if (p.endsWith("/ai-assessments/latest")) {
        return { job: null, proposal: null, busy: null };
      }
      if (p.endsWith("/timeline")) {
        return {
          application_id: p.includes(app2) ? app2 : app1,
          state: "none",
          document_id: null,
          version_number: null,
          version: "tl-v1",
          as_of: { year: 2026, month: 12 },
          work_months: 0,
          omitted: 0,
          notes_omitted: 0,
          spans: [],
          notes: [],
        };
      }
      if (p.endsWith("/integrity")) {
        return {
          application_id: p.includes(app2) ? app2 : app1,
          state: "none",
          document_id: null,
          version_number: null,
          version: "ig-v1",
          items: [],
        };
      }
      return undefined;
    });

    await go(page, `screening/${RUN_ID}`);
    const firstRow = page.getByRole("row", { name: /Ngô Thị Ước Cao/u });
    const firstLink = firstRow.getByRole("link", { name: /^Xem đề xuất/u });
    await expect(firstLink).toHaveAttribute(
      "href",
      `#review/${app1}/${RUN_ID}`,
    );
    await firstLink.click();
    await expect(page).toHaveURL(new RegExp(`#review/${app1}/${RUN_ID}$`));

    await page
      .getByRole("button", { name: "Lưu đánh giá", exact: true })
      .click();
    await expect(
      page.getByText("Đã lưu đánh giá.", { exact: true }),
    ).toBeVisible();
    const nextButton = page.getByRole("button", {
      name: "Hồ sơ tiếp theo: Lý Thị Một Phần (hư cấu)",
    });
    await expect(nextButton).toBeVisible();
    await nextButton.click();
    await expect(page).toHaveURL(new RegExp(`#review/${app2}/${RUN_ID}$`));
    await expect(page.getByText("Lý Thị Một Phần (hư cấu)")).toBeVisible();

    await page.getByRole("link", { name: "Về lượt sàng lọc" }).click();
    await expect(page).toHaveURL(new RegExp(`#screening/${RUN_ID}$`));
  });
});
