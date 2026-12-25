import { test, expect, type Page, type Route } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type {
  ReportPage,
  ReportRow,
  ReportSummary,
} from "../../packages/api-client/src/report";

// Reports (#reports), the position "Hồ sơ" tab and the overview counts. Signs in to the
// development stack like review.spec.ts; every report route is mocked with page.route
// and serves synthetic (fictional) applications, so the suite never depends on the seeded
// data's scores. Never resets the database or prints secrets.
const root = path.resolve(import.meta.dirname, "../..");
const devConfig = JSON.parse(
  readFileSync(path.join(root, "infra/config/development.json"), "utf8"),
) as { network: { api_origin: string } };
const apiOrigin = devConfig.network.api_origin;
const shotsDir = path.join(root, "docs/demo/reports");
mkdirSync(shotsDir, { recursive: true });

function hasDevState(dir: string): boolean {
  return (
    existsSync(path.join(dir, "admin.json")) &&
    existsSync(path.join(dir, "seed.json"))
  );
}

// The .local/dev folder of the stack that answers (same rule as the review suite).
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
let seededPosition = "";

const COMPANY_ID = "12121212-3434-4565-8787-909090909001";
const POSITION_ID = "34343434-5656-4787-8989-010101010001";
const AS_OF = "2026-12-01T03:00:00+00:00";
const IDS = {
  high: "aaaaaaaa-0000-4000-8000-000000000001",
  low: "aaaaaaaa-0000-4000-8000-000000000002",
  unknown: "aaaaaaaa-0000-4000-8000-000000000003",
  fresh: "aaaaaaaa-0000-4000-8000-000000000004",
};

function row(
  id: string,
  name: string,
  total: string | null,
  options: {
    assessed?: boolean;
    recommendation?: "tot" | "xem_xet" | "loai" | "pending";
    ai?: ReportRow["ai_job_state"];
    aiAssisted?: boolean;
    stage?: ReportRow["stage"];
  } = {},
): ReportRow {
  const assessed = options.assessed ?? true;
  const stage = options.stage ?? "received";
  const labels: Record<ReportRow["stage"], string> = {
    received: "Đã nhận",
    evaluating: "Đang đánh giá",
    interview: "Phỏng vấn",
    hired: "Đã tuyển",
    not_continuing: "Không tiếp tục",
  };
  return {
    application_id: id,
    application_revision: 1,
    candidate_id: id.replace("aaaaaaaa", "bbbbbbbb"),
    candidate_name: name,
    company_id: COMPANY_ID,
    company_name: "Công ty Mẫu An Bình (hư cấu)",
    position_id: POSITION_ID,
    position_title: "Kế toán tổng hợp",
    stage,
    stage_label: labels[stage],
    rubric_version: 2,
    score_group: total === null ? "insufficient" : "scored",
    assessment: assessed
      ? {
          revision: 1,
          total,
          exact_total: total,
          recommendation: options.recommendation ?? "pending",
          mandatory: total === null ? "unknown" : "pass",
          rubric_version: 2,
          assessed_at: AS_OF,
          ai_assisted: options.aiAssisted ?? false,
        }
      : null,
    ai_job_state: options.ai ?? null,
  };
}

// Already in the server's order: confirmed totals high to low, then "Chưa đủ dữ liệu".
const ROWS: ReportRow[] = [
  row(IDS.high, "Nguyễn Văn Cao (hư cấu)", "4.25", {
    recommendation: "tot",
    ai: "completed",
    aiAssisted: true,
    stage: "interview",
  }),
  row(IDS.low, "Trần Thị Thấp (hư cấu)", "2.00", {
    recommendation: "loai",
    stage: "evaluating",
  }),
  row(IDS.unknown, "Lê Văn Chưa Rõ (hư cấu)", null, { ai: "failed" }),
  row(IDS.fresh, "Phạm Thị Mới (hư cấu)", null, { assessed: false }),
];

const SUMMARY: ReportSummary = {
  as_of: AS_OF,
  filter: {
    company_id: null,
    company_name: null,
    position_id: null,
    position_title: null,
  },
  applications: 4,
  locked_by_consent: 0,
  stages: {
    received: 2,
    evaluating: 1,
    interview: 1,
    hired: 0,
    not_continuing: 0,
  },
  assessments: { scored: 2, total_unknown: 1, not_assessed: 1, ai_assisted: 1 },
  recommendations: { tot: 1, xem_xet: 0, loai: 1, pending: 1 },
  mandatory: { passed: 2, failed: 0, unknown: 1, not_required: 0 },
  ai_jobs: { none: 2, queued: 0, running: 0, completed: 1, failed: 1 },
  rubric_versions: [2],
};

const CSV =
  "﻿Báo cáo,Hồ sơ ứng tuyển và tổng điểm đã chấm\r\n\r\nỨng viên,Công ty\r\n'=1+1 Mẫu (hư cấu),Công ty Mẫu\r\n";

async function fulfill(route: Route, json: unknown): Promise<void> {
  await route.fulfill({ json });
}

type Seen = { summary: URL[]; rows: URL[]; csv: URL[] };

/**
 * Mocks the report API and records each request's query. With `filters`, the company
 * and position lists of the report filter are mocked too (not on the positions page,
 * which reads the seeded company for real).
 */
async function routeReports(page: Page, filters = false): Promise<Seen> {
  const origin = new URL(apiOrigin).origin;
  const at = (pathname: string) => (url: URL) =>
    url.origin === origin && url.pathname === pathname;
  const seen: Seen = { summary: [], rows: [], csv: [] };
  await page.route(at("/staff/v1/reports/summary"), (route) => {
    const url = new URL(route.request().url());
    seen.summary.push(url);
    const position = url.searchParams.get("position_id");
    return fulfill(
      route,
      position
        ? {
            ...SUMMARY,
            filter: {
              company_id: COMPANY_ID,
              company_name: "Công ty Mẫu An Bình (hư cấu)",
              position_id: position,
              position_title: "Kế toán tổng hợp",
            },
          }
        : SUMMARY,
    );
  });
  await page.route(at("/staff/v1/reports/applications"), (route) => {
    const url = new URL(route.request().url());
    seen.rows.push(url);
    // Two pages: the client must follow the cursor across the group boundary.
    const after = url.searchParams.get("after_id");
    const first = after === null;
    const body: ReportPage = {
      items: first ? ROWS.slice(0, 2) : ROWS.slice(2),
      limit: 2,
      sort: "total_desc",
      as_of: AS_OF,
      next_after: first ? { total: "2", id: IDS.low } : null,
      constraints: { page_size: 2, max_page_size: 200 },
    };
    return fulfill(route, body);
  });
  await page.route(at("/staff/v1/reports/applications.csv"), (route) => {
    seen.csv.push(new URL(route.request().url()));
    return route.fulfill({
      status: 200,
      body: Buffer.from(CSV, "utf8"),
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="bao-cao-ho-so-20261201-030000.csv"',
        "Access-Control-Expose-Headers": "Content-Disposition",
      },
    });
  });
  if (!filters) return seen;
  await page.route(at("/staff/v1/companies"), (route) => {
    if (route.request().method() !== "GET") return route.continue();
    return fulfill(route, {
      items: [
        {
          id: COMPANY_ID,
          name: "Công ty Mẫu An Bình (hư cấu)",
          archived_at: null,
          contact_email: "lienhe@example.invalid",
          contact_phone: "0900 000 101",
          recruiter_owner_id: null,
          revision: 1,
        },
      ],
      limit: 25,
      next_after: null,
      constraints: {},
    });
  });
  await page.route(at(`/staff/v1/companies/${COMPANY_ID}/positions`), (route) =>
    fulfill(route, {
      items: [{ id: POSITION_ID, title: "Kế toán tổng hợp" }],
      limit: 25,
      next_after: null,
      constraints: {},
    }),
  );
  return seen;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Tên đăng nhập").fill(admin.login_name);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  // An earlier run may have left the account at its session limit: close the oldest one.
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

test.describe.serial("Reports", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    const stateDir = await resolveDevStateDir();
    const read = (name: string) =>
      JSON.parse(readFileSync(path.join(stateDir, name), "utf8")) as Record<
        string,
        unknown
      >;
    admin = read("admin.json") as typeof admin;
    const seed = read("seed.json") as {
      company_id?: string;
      position_id?: string;
    };
    seededCompany = seed.company_id ?? "";
    seededPosition = seed.position_id ?? "";
    if (!seededCompany || !seededPosition)
      throw new Error("SEED_REQUIRED: seed.json has no company or position");
    const browserContext = await browser.newContext({
      viewport: { width: 1360, height: 900 },
      locale: "vi-VN",
      acceptDownloads: true,
    });
    page = await browserContext.newPage();
    await signIn(page);
  });

  test.afterEach(async () => {
    await page.unrouteAll({ behavior: "wait" });
    await page.setViewportSize({ width: 1360, height: 900 });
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

  test("1. The reports page shows counts with their denominators", async () => {
    await routeReports(page);
    await go(page, "reports");
    await expect(
      page.getByRole("heading", { level: 1, name: "Báo cáo" }),
    ).toBeVisible();
    const stages = page.getByRole("region", { name: "Giai đoạn" });
    await expect(stages).toContainText("4 hồ sơ");
    await expect(stages).not.toContainText("trong phạm vi");
    await expect(stages).toContainText("Phỏng vấn1");
    const assessed = page.getByRole("region", { name: "Đánh giá đã chấm" });
    await expect(assessed).toContainText("2 / 4 hồ sơ có tổng điểm");
    await expect(assessed).toContainText("Đã chấm nhưng còn mục Chưa rõ1");
    await expect(assessed).toContainText("Chưa đánh giá1");
    const recommendations = page.getByRole("region", { name: "Khuyến nghị" });
    await expect(recommendations).toContainText("Trên 3 hồ sơ đã chấm");
    await expect(recommendations).toContainText("Tuyển1");
    const ai = page.getByRole("region", { name: "Đề xuất AI" });
    await expect(ai).toContainText("1 / 3 bản chấm có tham khảo AI");
    await expect(page.getByText(/^Số liệu lúc /u)).toBeVisible();
    await expect(page.getByText(/^Số liệu lúc /u)).not.toContainText(
      "Bộ tiêu chí phiên bản 2",
    );
    await page.screenshot({
      path: path.join(shotsDir, "reports-page.png"),
      fullPage: true,
    });
  });

  test("2. The table sorts by confirmed total and puts missing totals last", async () => {
    const seen = await routeReports(page);
    await go(page, "reports");
    const table = page.getByRole("table", {
      name: "Hồ sơ ứng tuyển trong báo cáo",
    });
    await expect(table).toBeVisible();
    await expect(table.locator("caption")).toContainText(
      "Sắp xếp theo tổng điểm đã chấm",
    );
    const names = table.locator("tbody tr:has(td) td:nth-child(1)");
    await expect(names).toHaveText([
      "Nguyễn Văn Cao (hư cấu)",
      "Trần Thị Thấp (hư cấu)",
      "Lê Văn Chưa Rõ (hư cấu)",
      "Phạm Thị Mới (hư cấu)",
    ]);
    // Both pages were read; the second one with the cursor of the first.
    expect(seen.rows.length).toBeGreaterThanOrEqual(2);
    expect(seen.rows.at(-1)?.searchParams.get("after_id")).toBe(IDS.low);
    expect(seen.rows.at(-1)?.searchParams.get("after_total")).toBe("2");
    await expect(table.locator('th[scope="colgroup"]')).toHaveText([
      "Đã chấm, còn mục Chưa rõ (1)",
      "Chưa chấm (1)",
    ]);
    const unknown = table.getByRole("row", { name: /Lê Văn Chưa Rõ/u });
    // A missing total is "Chưa có tổng" or "Chưa chấm", never 0.
    await expect(unknown.getByRole("cell").nth(3)).toHaveText("Chưa có tổng");
    await expect(unknown).not.toContainText("0,00");
    await expect(unknown).toContainText("AI lỗi");
    const fresh = table.getByRole("row", { name: /Phạm Thị Mới/u });
    await expect(fresh.getByRole("cell").nth(3)).toHaveText("Chưa chấm");
    await expect(fresh).not.toContainText("0,00");
    await expect(table).not.toContainText("Chưa đủ dữ liệu");
    await expect(table).not.toContainText("Chưa xác định");
    const high = table.getByRole("row", { name: /Nguyễn Văn Cao/u });
    await expect(high.getByRole("cell").nth(3)).toHaveText("4,25");
    await expect(high).toContainText("Tuyển");
    await expect(high).toContainText("Có đề xuất AI");
    await expect(high).toContainText("Điểm đã chấm có tham khảo đề xuất AI");
    await expect(page.getByText("xếp hạng tự động")).toHaveCount(0);
    await high.getByRole("link", { name: /^Chấm điểm: mở hồ sơ của/u }).click();
    await expect(page).toHaveURL(new RegExp(`#review/${IDS.high}$`));
  });

  test("3. Filters reach the server and Tải CSV saves the server's file", async () => {
    const seen = await routeReports(page, true);
    await go(page, "reports");
    await expect(
      page.getByRole("table", { name: "Hồ sơ ứng tuyển trong báo cáo" }),
    ).toBeVisible();
    await page.getByRole("combobox", { name: "Công ty" }).click();
    await page
      .getByRole("option", { name: "Công ty Mẫu An Bình (hư cấu)" })
      .click();
    await expect
      .poll(() => seen.summary.at(-1)?.searchParams.get("company_id"))
      .toBe(COMPANY_ID);
    await page.getByRole("combobox", { name: "Vị trí" }).click();
    await page.getByRole("option", { name: "Kế toán tổng hợp" }).click();
    await expect
      .poll(() => seen.rows.at(-1)?.searchParams.get("position_id"))
      .toBe(POSITION_ID);
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Tải bảng Excel (.csv)" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(
      "bao-cao-ho-so-20261201-030000.csv",
    );
    const saved = path.join(root, ".local/ui-m2", "report.csv");
    await download.saveAs(saved);
    const bytes = readFileSync(saved);
    // UTF-8 with BOM, Vietnamese intact, formula cells kept escaped.
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString("utf8")).toContain("'=1+1 Mẫu (hư cấu)");
    expect(seen.csv.at(-1)?.searchParams.get("position_id")).toBe(POSITION_ID);
    await expect(
      page.getByRole("status").filter({ hasText: "Đã lưu" }),
    ).toBeVisible();
  });

  test("4. A refused report says why and offers to retry", async () => {
    await routeReports(page);
    const origin = new URL(apiOrigin).origin;
    await page.route(
      (url) =>
        url.origin === origin && url.pathname === "/staff/v1/reports/summary",
      (route) =>
        route.fulfill({
          status: 404,
          json: {
            code: "REPORT_FILTER_NOT_FOUND",
            message:
              "Không tìm thấy công ty hoặc vị trí trong phạm vi được phép.",
            field: null,
          },
        }),
    );
    await go(page, "reports");
    const alert = page.getByRole("alert").filter({
      hasText: "Không tìm thấy công ty hoặc vị trí trong phạm vi được phép.",
    });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("button", { name: "Thử lại" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Giai đoạn" })).toHaveCount(
      0,
    );
  });

  test("5. The position tab lists its applications by confirmed total", async () => {
    const seen = await routeReports(page);
    await go(page, `positions/${seededCompany}`);
    await page
      .getByRole("region", { name: "Danh sách vị trí", exact: true })
      .locator("button[aria-pressed]")
      .first()
      .click();
    const detail = page.getByRole("article");
    await expect(detail.getByRole("heading", { level: 2 })).toBeVisible();
    await detail.getByRole("tab", { name: "Hồ sơ", exact: true }).click();
    const table = detail.getByRole("table");
    await expect(table.locator("tbody tr:has(td) td:nth-child(1)")).toHaveText([
      "Nguyễn Văn Cao (hư cấu)",
      "Trần Thị Thấp (hư cấu)",
      "Lê Văn Chưa Rõ (hư cấu)",
      "Phạm Thị Mới (hư cấu)",
    ]);
    await expect(table.locator("caption")).toContainText(
      "Sắp xếp theo tổng điểm đã chấm",
    );
    await expect(table.locator('th[scope="colgroup"]')).toHaveText([
      "Đã chấm, còn mục Chưa rõ (1)",
      "Chưa chấm (1)",
    ]);
    // The tab reads only the selected position.
    expect(seen.rows.at(-1)?.searchParams.get("position_id")).toBeTruthy();
    expect(seen.rows.at(-1)?.searchParams.get("company_id")).toBeNull();
    await expect(
      table.getByRole("link", { name: /^Chấm điểm: mở hồ sơ của/u }),
    ).toHaveCount(4);
    await page.screenshot({
      path: path.join(shotsDir, "position-applications.png"),
      fullPage: true,
    });
  });

  test("6. The overview shows real counts from the summary", async () => {
    await routeReports(page);
    await go(page, "overview");
    const figures = page.getByRole("region", { name: "Số liệu hồ sơ" });
    await expect(figures).toContainText("Tổng hồ sơ ứng tuyển4");
    await expect(figures).toContainText("Đã chấm: 2");
    await expect(figures).toContainText("Chờ chấm điểm1");
    await expect(figures).toContainText("Chưa rõ: 1");
    await page.getByRole("button", { name: "Xem báo cáo" }).click();
    await expect(page).toHaveURL(/#reports$/u);
  });
});
