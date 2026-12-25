import {
  test,
  expect,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type {
  AiAssessmentLatest,
  AiCriterionProposal,
  AiJob,
  AiProposal,
  AiProposalSource,
  AssessmentContext,
  AssessmentResult,
  AssessmentWrite,
} from "../../packages/api-client/src/assessment";
import type { components } from "../../packages/api-client/src/generated/staff";

type PdfRecord = components["schemas"]["PdfRecord"];
type PdfPage = components["schemas"]["PdfPage"];

// M2 end-to-end tests for the desktop "Đề xuất AI" proposal flow.
// Uses the already-seeded development stack for authentication, candidate,
// application, and PDF endpoints, while mocking AI assessment routes with
// deterministic synthetic data. Never resets the database or prints secrets.
const root = path.resolve(import.meta.dirname, "../..");
const devConfig = JSON.parse(
  readFileSync(path.join(root, "infra/config/development.json"), "utf8"),
) as { network: { api_origin: string } };
const apiOrigin = devConfig.network.api_origin;

async function fetchLiveInstanceId(): Promise<string | null> {
  try {
    const response = await fetch(`${apiOrigin}/auth/v1/instance`);
    if (!response.ok) return null;
    const body = (await response.json()) as { instance_id?: unknown };
    return typeof body.instance_id === "string" ? body.instance_id : null;
  } catch {
    return null;
  }
}

function installationMatches(dir: string, liveInstanceId: string): boolean {
  const installationPath = path.join(dir, "installation.json");
  if (!existsSync(installationPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(installationPath, "utf8")) as {
      instance_id?: unknown;
    };
    return parsed.instance_id === liveInstanceId;
  } catch {
    return false;
  }
}

function hasDevState(dir: string): boolean {
  return (
    existsSync(path.join(dir, "admin.json")) &&
    existsSync(path.join(dir, "seed.json"))
  );
}

// Finds the .local/dev folder of the running development stack. CV_DEV_STATE_DIR
// names it explicitly; otherwise the folder must belong to the stack that answers,
// so a stale folder of another worktree is never used.
async function resolveDevStateDir(): Promise<string> {
  const envDir = process.env["CV_DEV_STATE_DIR"];
  if (envDir) {
    if (!hasDevState(envDir)) {
      throw new Error(
        "DEV_STATE_REQUIRED: CV_DEV_STATE_DIR has no admin.json and seed.json",
      );
    }
    return envDir;
  }
  const candidates: string[] = [path.join(root, ".local/dev")];
  // In linked git worktrees, .local/dev is gitignored and may live in another
  // worktree of the same repository that owns the running development stack.
  try {
    const output = execFileSync("git", ["worktree", "list", "--porcelain"], {
      cwd: root,
      encoding: "utf8",
    });
    for (const line of output.split(/\r?\n/u)) {
      if (!line.startsWith("worktree ")) continue;
      const worktreeRoot = line.slice("worktree ".length).trim();
      candidates.push(path.join(worktreeRoot, ".local/dev"));
    }
  } catch {
    // Ignore git lookup errors and rely on this worktree's folder.
  }

  const valid = candidates.filter(
    (dir, index) => candidates.indexOf(dir) === index && hasDevState(dir),
  );
  if (valid.length === 0) {
    throw new Error(
      "DEV_STATE_REQUIRED: .local/dev/admin.json and seed.json not found",
    );
  }
  const liveInstanceId = await fetchLiveInstanceId();
  if (liveInstanceId === null) {
    throw new Error(
      "DEV_STACK_REQUIRED: the development API does not answer; start scripts.dev_stack first",
    );
  }
  const matched = valid.find((dir) => installationMatches(dir, liveInstanceId));
  if (matched === undefined) {
    throw new Error(
      "DEV_STATE_MISMATCH: no .local/dev folder belongs to the running development stack; set CV_DEV_STATE_DIR",
    );
  }
  return matched;
}

// A valid two-page blank PDF, so a quote on page 2 must open page 2 (the seeded CV has one page).
function twoPagePdf(): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 420] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 420] >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

// Serves the seeded CV's PDF list with two pages and the two-page PDF as its content.
async function routeTwoPagePdf(page: Page): Promise<void> {
  const origin = new URL(apiOrigin).origin;
  const pdfsPath = `/staff/v1/candidates/${candidateId}/pdfs`;
  await page.route(
    (url) => url.origin === origin && url.pathname === pdfsPath,
    async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const listed = (await response.json()) as {
        items: Record<string, unknown>[];
      };
      await route.fulfill({
        response,
        json: {
          ...listed,
          items: listed.items.map((item) => ({ ...item, page_count: 2 })),
        },
      });
    },
  );
  await page.route(
    (url) =>
      url.origin === origin &&
      url.pathname.startsWith(`${pdfsPath}/`) &&
      url.pathname.endsWith("/content"),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/pdf",
        body: twoPagePdf(),
      });
    },
  );
}

// The seeded CV's PDFs as the API lists them (newest first), read with the session of an
// intercepted desktop request, so a synthetic proposal can name a real upload as its source.
async function listSeededPdfs(page: Page, route: Route): Promise<PdfPage> {
  const headers = {
    authorization: (await route.request().allHeaders())["authorization"] ?? "",
  };
  const candidate = await page.request.get(
    `${apiOrigin}/staff/v1/candidates/${candidateId}`,
    { headers },
  );
  expect(candidate.ok()).toBe(true);
  const { revision } = (await candidate.json()) as { revision: number };
  const listed = await page.request.get(
    `${apiOrigin}/staff/v1/candidates/${candidateId}/pdfs?revision=${String(revision)}`,
    { headers },
  );
  expect(listed.ok()).toBe(true);
  return (await listed.json()) as PdfPage;
}

function sourceOf(
  record: PdfRecord,
  state: AiProposalSource["state"],
): AiProposalSource {
  return {
    document_id: record.id,
    version_number: record.version_number,
    state,
  };
}

const shotsDir = path.join(root, "docs/demo/m2");
mkdirSync(shotsDir, { recursive: true });

let admin: { login_name: string; password: string } = {
  login_name: "",
  password: "",
};
let candidateId = "";
let applicationId = "";

const SYNTHETIC_JOB_ID = "11111111-2222-4333-8444-555555555551";
const SYNTHETIC_PREV_JOB_ID = "11111111-2222-4333-8444-555555555550";
const SYNTHETIC_FAILED_JOB_ID = "11111111-2222-4333-8444-555555555552";
const SYNTHETIC_RETRY_JOB_ID = "11111111-2222-4333-8444-555555555553";
const SYNTHETIC_PROPOSAL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1";
const SYNTHETIC_SOURCE_DOCUMENT_ID = "bbbbbbbb-cccc-4ddd-8eee-fffffffffff1";
const SYNTHETIC_NEWER_DOCUMENT_ID = "bbbbbbbb-cccc-4ddd-8eee-fffffffffff2";
const SYNTHETIC_CREATED_AT = "2026-11-23T05:10:00Z";
const SYNTHETIC_FINISHED_AT = "2026-11-23T05:11:30Z";

function makeJob(overrides: Partial<AiJob> = {}): AiJob {
  return {
    id: SYNTHETIC_JOB_ID,
    application_id: applicationId,
    state: "completed",
    error_code: null,
    created_at: SYNTHETIC_CREATED_AT,
    finished_at: SYNTHETIC_FINISHED_AT,
    ...overrides,
  };
}

function selectSuggestedFacts(context: AssessmentContext): {
  pythonFacts: string[];
  databaseFacts: string[];
} {
  const experienceKinds = new Set(context.evidence_policy.experience_kinds);
  const experienceFacts = context.facts.filter(
    (fact) => fact.kind !== null && experienceKinds.has(fact.kind),
  );
  const skillFacts = context.facts.filter(
    (fact) => fact.kind === null || !experienceKinds.has(fact.kind),
  );

  // Pick one skill fact and one experience fact for Python (allows up to level 4).
  const pythonFacts: string[] = [];
  if (skillFacts[0]) pythonFacts.push(skillFacts[0].review_id);
  if (experienceFacts[0]) pythonFacts.push(experienceFacts[0].review_id);
  if (pythonFacts.length < 2) {
    for (const fact of context.facts) {
      if (!pythonFacts.includes(fact.review_id)) {
        pythonFacts.push(fact.review_id);
      }
      if (pythonFacts.length === 2) break;
    }
  }

  // Pick one experience fact for Database (allows up to level 3, so level 2 fits).
  const databaseFacts: string[] = [];
  const dbCandidate =
    experienceFacts[1] ?? experienceFacts[0] ?? context.facts[0];
  if (dbCandidate) databaseFacts.push(dbCandidate.review_id);

  return { pythonFacts, databaseFacts };
}

function buildFourStatusContext(context: AssessmentContext): AssessmentContext {
  const hasTesting = context.criteria.some((item) => item.key === "testing");
  const testingCriterion: AssessmentContext["criteria"][number] = {
    key: "testing",
    title: "Kiểm thử tự động",
    description: "Viết kiểm thử đơn vị và kiểm thử tích hợp cho API.",
    weight: "0",
    mandatory: null,
    levels: [
      {
        level: 1,
        description: "Chỉ nhắc tên công cụ kiểm thử.",
        duration: null,
      },
      {
        level: 2,
        description: "Viết kiểm thử cơ bản theo hướng dẫn.",
        duration: null,
      },
      {
        level: 3,
        description: "Chủ động viết unit test cho tính năng mới.",
        duration: null,
      },
      {
        level: 4,
        description: "Thiết kế bộ kiểm thử tích hợp và CI.",
        duration: null,
      },
      {
        level: 5,
        description: "Dẫn dắt chuẩn chất lượng kiểm thử toàn nhóm.",
        duration: null,
      },
    ],
  };
  return {
    ...context,
    criteria: hasTesting
      ? context.criteria
      : [...context.criteria, testingCriterion],
  };
}

function buildSyntheticProposal(
  context: AssessmentContext,
  options: {
    includeTestingCriterion: boolean;
    jobId?: string;
    source?: AiProposalSource;
  },
): AiProposal {
  const { pythonFacts, databaseFacts } = selectSuggestedFacts(context);
  const criteria: AiCriterionProposal[] = [
    {
      criterion_key: "python",
      status: "MATCH",
      level: 4,
      reason: "scored",
      probabilities: { "1": 0.02, "2": 0.05, "3": 0.13, "4": 0.68, "5": 0.12 },
      quotes: [
        {
          page: 1,
          start: 35,
          end: 59,
          text: "3 years Python developer",
          kind: "SUPPORTED",
        },
        {
          page: 1,
          start: 7,
          end: 23,
          text: "Python, SQL, Git",
          kind: "CONTEXTUAL",
        },
      ],
      jd_keywords: ["Python", "API"],
      explanation_vi:
        "CV nêu rõ 3 năm phát triển Python kèm bộ kỹ năng Python, SQL, Git phù hợp mức 4.",
      missing_vi: "",
      suggested_review_ids: pythonFacts,
    },
    {
      criterion_key: "database",
      status: "PARTIAL",
      level: 2,
      reason: "declared_only",
      probabilities: { "1": 0.15, "2": 0.65, "3": 0.12, "4": 0.05, "5": 0.03 },
      quotes: [
        {
          page: 1,
          start: 60,
          end: 78,
          text: "2 years PostgreSQL",
          kind: "DECLARED",
        },
      ],
      jd_keywords: ["PostgreSQL", "cơ sở dữ liệu"],
      explanation_vi:
        "CV có đề cập PostgreSQL nhưng chưa mô tả bài toán tối ưu truy vấn hay thiết kế bảng.",
      missing_vi: "Chưa có thông tin về tối ưu truy vấn, index hoặc migration.",
      suggested_review_ids: databaseFacts,
    },
    {
      criterion_key: "teamwork",
      status: "NOT_SHOWN",
      level: null,
      reason: "no_quotes",
      probabilities: null,
      quotes: [],
      jd_keywords: ["review code", "nhóm sản phẩm"],
      explanation_vi:
        "CV chưa đề cập kinh nghiệm phối hợp nhóm hoặc quy trình review code.",
      missing_vi: "Cần làm rõ cách phối hợp nhóm và kinh nghiệm review code.",
      suggested_review_ids: [],
    },
  ];

  if (options.includeTestingCriterion) {
    criteria.push({
      criterion_key: "testing",
      status: "UNKNOWN",
      level: null,
      reason: "low_confidence",
      probabilities: { "1": 0.22, "2": 0.25, "3": 0.24, "4": 0.18, "5": 0.11 },
      quotes: [
        {
          page: 1,
          start: 7,
          end: 23,
          text: "Python, SQL, Git",
          kind: "DECLARED",
        },
      ],
      jd_keywords: ["unit test", "pytest"],
      explanation_vi:
        "Các đoạn trích hiện có chưa đủ căn cứ rõ ràng để xác định mức kiểm thử tự động.",
      missing_vi: "Chưa nêu khung kiểm thử và độ phủ kiểm thử đã thực hiện.",
      suggested_review_ids: [],
    });
  }

  return {
    id: SYNTHETIC_PROPOSAL_ID,
    job_id: options.jobId ?? SYNTHETIC_JOB_ID,
    application_id: applicationId,
    rubric_definition_id:
      context.rubric_id ?? "99999999-aaaa-4bbb-8ccc-ddddddddddd1",
    runtime_tag: "b11681",
    manifest_digest: "synthetic-manifest-digest-m2",
    criteria,
    summary_vi:
      "Ứng viên có nền tảng Python và PostgreSQL tốt; cần làm rõ thêm về làm việc nhóm và kiểm thử.",
    verify_items_vi: [
      "Xác minh quy mô hệ thống Python đã triển khai trong 3 năm.",
      "Hỏi thêm kinh nghiệm tối ưu truy vấn và migration trên PostgreSQL.",
    ],
    interview_questions_vi: [
      "Bạn đã xử lý bài toán hiệu năng API Python nào đáng chú ý nhất?",
      "Trong nhóm trước đây, quy trình review code của bạn diễn ra như thế nào?",
    ],
    rejected_quotes: 2,
    // Only tests that open a quote need a real upload here.
    source: options.source ?? {
      document_id: SYNTHETIC_SOURCE_DOCUMENT_ID,
      version_number: 1,
      state: "current",
    },
    created_at: SYNTHETIC_FINISHED_AT,
  };
}

async function fetchJsonContext(route: Route): Promise<AssessmentContext> {
  const response = await route.fetch();
  expect(response.status()).toBe(200);
  return (await response.json()) as AssessmentContext;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Tên đăng nhập").fill(admin.login_name);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  // Assert on the signed-in logout button rather than the password input so
  // Playwright error output can never echo the password input element.
  await expect(
    page.getByRole("button", { name: "Đăng xuất", exact: true }),
  ).toBeVisible();
}

/** Confirms the facts of the seeded CV that nobody has reviewed: a proposal cites reviewed ones. */
async function reviewSeededFacts(page: Page) {
  await page.evaluate((id) => {
    location.hash = `review/${id}`;
  }, applicationId);
  const panel = page.getByRole("region", {
    name: "Đánh giá hồ sơ",
    exact: true,
  });
  await showTab(panel, "Thông tin trong CV");
  await expect(
    panel.getByRole("radio", { name: "Tất cả", exact: true }),
  ).toBeVisible();
  const confirmAll = panel.getByRole("button", {
    name: /^Xác nhận máy đọc đúng \d+ mục$/u,
  });
  if (await confirmAll.isVisible()) {
    await confirmAll.click();
    await expect(confirmAll).toBeHidden();
  }
}

async function openApplicationAssessment(page: Page) {
  // Switch away first so returning mounts ReviewScreen and AssessmentPanel cleanly.
  await page.evaluate(() => {
    location.hash = "overview";
  });
  await page.evaluate((id) => {
    location.hash = `review/${id}`;
  }, applicationId);
  const panel = page.getByRole("region", {
    name: "Đánh giá hồ sơ",
    exact: true,
  });
  await showTab(panel, "AI");
  const aiPanel = panel.getByRole("region", {
    name: "Đề xuất AI",
    exact: true,
  });
  await expect(aiPanel).toBeVisible();
  return { panel, aiPanel };
}

/** Shows one tab of the review panel: Chấm điểm, AI, Thông tin trong CV or Lịch sử. */
async function showTab(panel: Locator, name: string) {
  const tab = panel.getByRole("tab", { name: new RegExp(`^${name}`, "u") });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** One criterion of the scoring tab. */
function criterionRow(panel: Locator, title: string) {
  return panel.getByRole("listitem", { name: title, exact: true });
}

/** The level segment of a criterion that is selected: "Mức N" or "Chưa rõ". */
function chosenLevel(panel: Locator, title: string, level: number | null) {
  return panel
    .getByRole("radiogroup", { name: title, exact: true })
    .getByRole("radio", {
      name: level === null ? "Chưa rõ" : `Mức ${String(level)}`,
      exact: true,
    });
}

async function chooseLevel(panel: Locator, title: string, level: number) {
  await chosenLevel(panel, title, level).click();
  await expect(chosenLevel(panel, title, level)).toHaveAttribute(
    "aria-checked",
    "true",
  );
}

async function expectLevel(
  panel: Locator,
  title: string,
  level: number | null,
) {
  await expect(chosenLevel(panel, title, level)).toHaveAttribute(
    "aria-checked",
    "true",
  );
}

/** Unfolds the AI's explanation in a criterion row and returns the row. */
async function explanation(panel: Locator, title: string) {
  const row = criterionRow(panel, title);
  await row.getByRole("button", { name: "Giải thích của AI" }).click();
  return row;
}

test.describe.serial("M2 AI proposal desktop UI", () => {
  let sharedPage: Page;

  test.beforeAll(async ({ browser }) => {
    const stateDir = await resolveDevStateDir();
    const readState = (name: string) =>
      JSON.parse(readFileSync(path.join(stateDir, name), "utf8")) as Record<
        string,
        unknown
      >;
    admin = readState("admin.json") as {
      login_name: string;
      password: string;
    };
    const seed = readState("seed.json") as {
      candidates: string[];
      applications: string[];
    };
    candidateId = seed.candidates[0] ?? "";
    applicationId = seed.applications[0] ?? "";
    if (!candidateId || !applicationId) {
      throw new Error("SEED_REQUIRED: seed.json missing candidate/application");
    }
    const context = await browser.newContext({
      viewport: { width: 1360, height: 900 },
      locale: "vi-VN",
    });
    sharedPage = await context.newPage();
    await signIn(sharedPage);
    await reviewSeededFacts(sharedPage);
  });

  test.afterEach(async () => {
    await sharedPage.unrouteAll({ behavior: "wait" });
  });

  test.afterAll(async () => {
    try {
      const logout = sharedPage.getByRole("button", {
        name: "Đăng xuất",
        exact: true,
      });
      if (await logout.isVisible()) {
        await logout.click();
        await sharedPage
          .getByRole("alertdialog")
          .getByRole("button", { name: "Đăng xuất", exact: true })
          .click();
      }
    } finally {
      await sharedPage.context().close();
    }
  });

  test("1. AI unavailable shows Vietnamese reason and disables run button", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    await sharedPage.route(contextUrl, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const base = await fetchJsonContext(route);
      const mocked: AssessmentContext = {
        ...base,
        ai: "unavailable",
        ai_reason: "LOCAL_AI_MODEL_MISSING",
        job: null,
        proposal: null,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mocked),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      const payload: AiAssessmentLatest = { job: null, proposal: null };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    const { panel, aiPanel } = await openApplicationAssessment(sharedPage);

    await expect(aiPanel.getByText("AI chưa khả dụng")).toBeVisible();
    await expect(
      aiPanel.getByText(
        "Chưa cài đặt đầy đủ tệp mô hình AI trên máy. Quản trị viên thêm ở Cài đặt > Mô hình AI.",
      ),
    ).toBeVisible();
    await expect(
      aiPanel.getByRole("button", { name: "Cho AI đọc CV này" }),
    ).toBeDisabled();
    // Manual scoring remains visible and usable.
    await showTab(panel, "Chấm điểm");
    await expect(
      panel.getByRole("list", { name: "Tiêu chí chấm" }),
    ).toBeVisible();

    await panel.screenshot({
      path: path.join(shotsDir, "01-ai-chua-kha-dung.png"),
    });
  });

  test("2. Run AI shows running state, polls once, renders complete proposal and opens the quoted PDF page", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const runUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    let builtProposal: AiProposal | null = null;
    let startedRun = false;
    let pollCallsAfterRun = 0;
    let capturedIdempotencyKey = "";

    await sharedPage.route(contextUrl, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const base = buildFourStatusContext(await fetchJsonContext(route));
      const [newest] = (await listSeededPdfs(sharedPage, route)).items;
      if (newest === undefined) throw new Error("SEED_REQUIRED: no CV PDF");
      const built = buildSyntheticProposal(base, {
        includeTestingCriterion: true,
        source: sourceOf(newest, "current"),
      });
      const pageTwoQuote = built.criteria[0]?.quotes[0];
      if (pageTwoQuote) pageTwoQuote.page = 2;
      builtProposal = built;
      const mocked: AssessmentContext = {
        ...base,
        ai: "idle",
        ai_reason: null,
        job: null,
        proposal: null,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mocked),
      });
    });

    await sharedPage.route(runUrl, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      capturedIdempotencyKey =
        route.request().headers()["idempotency-key"] ?? "";
      startedRun = true;
      const runningJob = makeJob({ state: "running", finished_at: null });
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify(runningJob),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      if (!startedRun) {
        const empty: AiAssessmentLatest = { job: null, proposal: null };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(empty),
        });
        return;
      }
      pollCallsAfterRun += 1;
      const done: AiAssessmentLatest = {
        job: makeJob({ state: "completed" }),
        proposal: builtProposal,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(done),
      });
    });

    await routeTwoPagePdf(sharedPage);

    const { panel, aiPanel } = await openApplicationAssessment(sharedPage);

    const runButton = aiPanel.getByRole("button", {
      name: "Cho AI đọc CV này",
    });
    await expect(runButton).toBeEnabled();

    // The polite live region exists and is rendered while still empty, so the
    // first "AI đang đánh giá…" is announced.
    const liveRegion = aiPanel.locator('[aria-live="polite"]');
    await expect(liveRegion).toHaveCount(1);
    await expect(liveRegion).toBeEmpty();
    expect(
      await liveRegion.evaluate((element) => getComputedStyle(element).display),
    ).not.toBe("none");

    await runButton.click();

    expect(capturedIdempotencyKey).not.toBe("");

    // Assert running state with polite live region and manual scoring unlocked.
    await expect(liveRegion).toContainText("AI đang đánh giá…");
    await expect(liveRegion).toContainText(
      "Quá trình đánh giá có thể mất vài phút cho mỗi CV. Bạn vẫn có thể chấm thủ công ở tab Chấm điểm trong lúc chờ.",
    );
    await expect(
      aiPanel.getByRole("button", { name: "AI đang đánh giá…" }),
    ).toBeDisabled();

    await aiPanel.screenshot({
      path: path.join(shotsDir, "02-ai-dang-danh-gia.png"),
    });

    // After one poll, the full proposal renders.
    await expect(aiPanel.getByText("Tóm tắt", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    expect(pollCallsAfterRun).toBe(1);

    // Disclaimer, timestamp, and rejected_quotes note.
    await expect(
      aiPanel.getByText(
        "Đề xuất của AI chỉ để tham khảo; nhân viên quyết định mức cuối cùng.",
      ),
    ).toBeVisible();
    await expect(
      aiPanel.locator(`time[datetime="${SYNTHETIC_FINISHED_AT}"]`),
    ).toBeVisible();
    await expect(
      aiPanel.getByText(/2 trích dẫn không khớp CV đã bị loại/u),
    ).toBeVisible();

    // General proposal sections: summary, verify items, interview questions.
    await expect(
      aiPanel.getByRole("region", { name: "Tóm tắt", exact: true }),
    ).toContainText("Ứng viên có nền tảng Python và PostgreSQL tốt");
    await expect(
      aiPanel.getByRole("region", { name: /^Điều cần xác minh/u }),
    ).toContainText(
      "Xác minh quy mô hệ thống Python đã triển khai trong 3 năm.",
    );
    await expect(
      aiPanel.getByRole("region", { name: /^Câu hỏi phỏng vấn/u }),
    ).toContainText(
      "Bạn đã xử lý bài toán hiệu năng API Python nào đáng chú ý nhất?",
    );

    // Probabilities: one table with a row per criterion, folded by default.
    const probTable = aiPanel.getByRole("table", {
      name: "Xác suất các mức theo tiêu chí",
    });
    await expect(probTable).toBeHidden();
    await aiPanel.getByRole("button", { name: "Chi tiết kỹ thuật" }).click();
    await expect(probTable).toBeVisible();
    // The level the AI chose is said in the cell's name and marked, not only bold.
    const chosen = probTable.locator(
      '[aria-label="Kinh nghiệm Python, mức 4: 68% (AI chọn)"]',
    );
    await expect(chosen).toBeVisible();
    await expect(chosen).toHaveText("68% ✓");
    await expect(
      probTable.locator('[aria-label="Kinh nghiệm Python, mức 3: 13%"]'),
    ).toHaveText("13%");

    await aiPanel.screenshot({
      path: path.join(shotsDir, "03-de-xuat-ai.png"),
    });

    // Each criterion's reading sits in its scoring row, folded until asked for.
    await showTab(panel, "Chấm điểm");

    // Criterion 1: MATCH, level 4/5, SUPPORTED + CONTEXTUAL quotes, empty missing_vi hidden.
    const pythonRow = criterionRow(panel, "Kinh nghiệm Python");
    await expect(
      pythonRow.getByText("AI: Mức 4", { exact: true }),
    ).toBeVisible();
    await expect(pythonRow.getByText("Có sản phẩm/kết quả")).toBeHidden();
    await explanation(panel, "Kinh nghiệm Python");
    await expect(pythonRow.getByText("Khớp", { exact: true })).toBeVisible();
    await expect(pythonRow.getByText("Có sản phẩm/kết quả")).toBeVisible();
    await expect(pythonRow.getByText("Có ngữ cảnh")).toBeVisible();
    await expect(pythonRow.getByText(/^Thông tin còn thiếu/u)).toHaveCount(0);
    await expect(pythonRow.getByText("Python", { exact: true })).toBeVisible();

    // Criterion 2: PARTIAL, level 2/5, declared_only reason, DECLARED quote, missing_vi shown.
    const databaseRow = await explanation(panel, "Cơ sở dữ liệu");
    await expect(
      databaseRow.getByText("Khớp một phần", { exact: true }),
    ).toBeVisible();
    await expect(
      databaseRow.getByText("AI: Mức 2", { exact: true }),
    ).toBeVisible();
    await expect(
      databaseRow.getByText("(CV chỉ liệt kê, mức bị giới hạn)"),
    ).toBeVisible();
    await expect(
      databaseRow.getByText("Chỉ liệt kê", { exact: true }),
    ).toBeVisible();
    await expect(databaseRow.getByText(/^Thông tin còn thiếu/u)).toBeVisible();
    await expect(
      databaseRow.getByText(
        "Chưa có thông tin về tối ưu truy vấn, index hoặc migration.",
      ),
    ).toBeVisible();

    // Criterion 3: NOT_SHOWN, level null -> "Chưa rõ" + no_quotes reason.
    const teamworkRow = await explanation(panel, "Làm việc nhóm");
    await expect(
      teamworkRow.getByText("CV chưa thể hiện", { exact: true }),
    ).toBeVisible();
    await expect(
      teamworkRow.getByText("AI: Chưa rõ", { exact: true }),
    ).toBeVisible();
    await expect(
      teamworkRow.getByText("(Không có trích dẫn hợp lệ)"),
    ).toBeVisible();
    await expect(teamworkRow.getByText(/^Thông tin còn thiếu/u)).toBeVisible();

    // Criterion 4: UNKNOWN, level null -> "Chưa rõ" + low_confidence reason.
    const testingRow = await explanation(panel, "Kiểm thử tự động");
    await expect(
      testingRow.getByText("AI: Chưa rõ", { exact: true }),
    ).toBeVisible();
    await expect(
      testingRow
        .getByRole("region", { name: "Giải thích của AI" })
        .getByText("Chưa rõ", { exact: true }),
    ).toBeVisible();
    await expect(testingRow.getByText("(AI chưa đủ chắc chắn)")).toBeVisible();

    // The SUPPORTED quote is on page 2 of a two-page PDF: clicking turns the inline CV pane to page 2.
    const documentPane = sharedPage.getByRole("region", {
      name: "CV của ứng viên",
      exact: true,
    });
    await pythonRow
      .getByRole("button", { name: "Xem trang 2 trong CV", exact: true })
      .click();
    await expect(sharedPage.getByRole("dialog")).toHaveCount(0);
    await expect(documentPane.getByText(/Trang 2\s*\/\s*2/u)).toBeVisible();
    await expect(
      documentPane.locator('canvas[aria-label="Trang 2 của tài liệu PDF"]'),
    ).toBeVisible();
    await expect(panel).toBeVisible();
  });

  test("3. Apply proposal pre-fills level and suggested facts, requires override reason on change, and sends ai_proposal_id + override_reason on save", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    let builtProposal: AiProposal | null = null;
    let capturedWriteBody: AssessmentWrite | null = null;
    let writeCalls = 0;

    await sharedPage.route(contextUrl, async (route) => {
      const method = route.request().method();
      if (method === "GET") {
        const base = await fetchJsonContext(route);
        // Ensure a clean revision-0 baseline so only AI override rules apply.
        const cleanBase: AssessmentContext = {
          ...base,
          current_revision: 0,
          history: [],
          ai: "idle",
          ai_reason: null,
          job: makeJob({ state: "completed" }),
          proposal: null,
        };
        builtProposal = buildSyntheticProposal(cleanBase, {
          includeTestingCriterion: false,
        });
        cleanBase.proposal = builtProposal;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(cleanBase),
        });
        return;
      }
      if (method === "POST") {
        writeCalls += 1;
        capturedWriteBody = route.request().postDataJSON() as AssessmentWrite;
        const syntheticResult: AssessmentResult = {
          replayed: false,
          assessment: {
            id: "bbbbbbbb-cccc-4ddd-8eee-fffffffffff1",
            application_id: applicationId,
            rubric_definition_id:
              builtProposal?.rubric_definition_id ??
              "99999999-aaaa-4bbb-8ccc-ddddddddddd1",
            ai_proposal_id: capturedWriteBody.ai_proposal_id ?? null,
            revision: 1,
            previous_id: null,
            actor_id: "11111111-1111-4111-8111-111111111111",
            actor_login_name: admin.login_name,
            reason: capturedWriteBody.reason ?? null,
            total: null,
            exact_total: null,
            recommendation: "pending",
            reasons: [],
            mandatory: {},
            ratings: capturedWriteBody.ratings.map((item) => ({
              criterion_key: item.criterion_key,
              level: item.level,
              evidence_confirmed: item.evidence_confirmed,
              evidence: [],
              override_reason: item.override_reason ?? null,
              source:
                capturedWriteBody?.ai_proposal_id != null
                  ? item.override_reason
                    ? "ai_overridden"
                    : "ai_confirmed"
                  : "staff",
            })),
            created_at: SYNTHETIC_FINISHED_AT,
          },
        };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(syntheticResult),
        });
        return;
      }
      return route.continue();
    });

    await sharedPage.route(latestUrl, async (route) => {
      const payload: AiAssessmentLatest = {
        job: makeJob({ state: "completed" }),
        proposal: builtProposal,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    const { panel } = await openApplicationAssessment(sharedPage);
    await showTab(panel, "Chấm điểm");

    // Apply Python and Database proposals via "Dùng đề xuất" in their rows.
    await panel
      .getByRole("button", { name: "Dùng đề xuất cho Kinh nghiệm Python" })
      .click();
    await panel
      .getByRole("button", { name: "Dùng đề xuất cho Cơ sở dữ liệu" })
      .click();

    await expectLevel(panel, "Kinh nghiệm Python", 4);
    await expectLevel(panel, "Cơ sở dữ liệu", 2);

    // Verify suggested_review_ids were cited: one chip per fact.
    const pythonRow = criterionRow(panel, "Kinh nghiệm Python");
    const databaseRow = criterionRow(panel, "Cơ sở dữ liệu");
    await expect(
      pythonRow
        .getByRole("list", { name: "Bằng chứng của Kinh nghiệm Python" })
        .getByRole("listitem"),
    ).toHaveCount(2);
    await expect(
      databaseRow
        .getByRole("list", { name: "Bằng chứng của Cơ sở dữ liệu" })
        .getByRole("listitem"),
    ).toHaveCount(1);
    // The draft is unsaved: the tab and the score bar say so.
    await expect(panel.getByRole("tab", { name: /^Chấm điểm/u })).toContainText(
      "(chưa lưu)",
    );
    await expect(
      panel.getByRole("group", { name: "Tổng điểm và lưu đánh giá" }),
    ).toContainText("chưa lưu");

    // Switching tabs keeps the draft.
    await showTab(panel, "Lịch sử");
    await showTab(panel, "Chấm điểm");
    await expectLevel(panel, "Kinh nghiệm Python", 4);

    // Change Python level from 4 to 3 -> an optional override reason toggle appears.
    await chooseLevel(panel, "Kinh nghiệm Python", 3);
    const overrideToggle = pythonRow.getByRole("button", {
      name: "Ghi lý do khác AI (không bắt buộc)",
      exact: true,
    });
    await expect(overrideToggle).toBeVisible();
    await overrideToggle.click();
    const overrideInput = pythonRow.getByLabel(
      "Lý do khác đề xuất AI (không bắt buộc)",
      { exact: true },
    );
    await expect(overrideInput).toBeVisible();
    await expect(overrideInput).not.toHaveAttribute("required");

    // Fill the override reason and capture screenshot before saving.
    const overrideText =
      "Phỏng vấn xác nhận ứng viên có 2 năm kinh nghiệm Python thực tế trong dự án sản phẩm.";
    await overrideInput.fill(overrideText);

    await panel.screenshot({
      path: path.join(shotsDir, "04-dung-de-xuat-va-ly-do-khac-ai.png"),
    });

    // Save from the sticky score bar; the body includes ai_proposal_id and override_reason.
    await panel
      .getByRole("group", { name: "Tổng điểm và lưu đánh giá" })
      .getByRole("button", { name: "Lưu đánh giá" })
      .click();
    await expect(panel.getByText("Đã lưu đánh giá.")).toBeVisible();

    expect(writeCalls).toBe(1);
    expect(capturedWriteBody).not.toBeNull();
    const sent = capturedWriteBody as unknown as AssessmentWrite;
    expect(sent.ai_proposal_id).toBe(SYNTHETIC_PROPOSAL_ID);

    const pythonRating = sent.ratings.find(
      (rating) => rating.criterion_key === "python",
    );
    const databaseRating = sent.ratings.find(
      (rating) => rating.criterion_key === "database",
    );
    const teamworkRating = sent.ratings.find(
      (rating) => rating.criterion_key === "teamwork",
    );
    expect(pythonRating?.level).toBe(3);
    expect(pythonRating?.override_reason).toBe(overrideText);
    expect(databaseRating?.level).toBe(2);
    expect(databaseRating?.override_reason ?? null).toBeNull();
    expect(teamworkRating?.level).toBeNull();
    expect(teamworkRating?.override_reason ?? null).toBeNull();
  });

  test("4. Job failed shows Vietnamese error message, stale proposal badge, and retry button", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const runUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    let earlierProposal: AiProposal | null = null;
    let retried = false;
    const failedJob = makeJob({
      id: SYNTHETIC_FAILED_JOB_ID,
      state: "failed",
      error_code: "AI_TIMEOUT",
    });

    await sharedPage.route(contextUrl, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const base = await fetchJsonContext(route);
      earlierProposal = buildSyntheticProposal(base, {
        includeTestingCriterion: false,
        jobId: SYNTHETIC_PREV_JOB_ID,
      });
      const mocked: AssessmentContext = {
        ...base,
        ai: "failed",
        ai_reason: "AI_TIMEOUT",
        job: failedJob,
        proposal: earlierProposal,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mocked),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      const payload: AiAssessmentLatest = {
        job: retried
          ? makeJob({
              id: SYNTHETIC_RETRY_JOB_ID,
              state: "running",
              finished_at: null,
            })
          : failedJob,
        proposal: earlierProposal,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    await sharedPage.route(runUrl, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      retried = true;
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify(
          makeJob({
            id: SYNTHETIC_RETRY_JOB_ID,
            state: "queued",
            finished_at: null,
          }),
        ),
      });
    });

    const { aiPanel } = await openApplicationAssessment(sharedPage);

    await expect(
      aiPanel.getByText("Chạy đề xuất AI không thành công"),
    ).toBeVisible();
    await expect(
      aiPanel.getByText("Mô hình AI không trả lời kịp thời gian cho phép."),
    ).toBeVisible();
    await expect(aiPanel.getByText("Đề xuất từ lần chạy trước")).toBeVisible();

    const retryButton = aiPanel.getByRole("button", { name: "Chạy lại" });
    await expect(retryButton).toBeVisible();
    await expect(retryButton).toBeEnabled();

    await aiPanel.screenshot({
      path: path.join(shotsDir, "05-ai-that-bai.png"),
    });

    await retryButton.click();
    expect(retried).toBe(true);
    await expect(aiPanel.locator('[aria-live="polite"]')).toContainText(
      "AI đang đánh giá…",
    );
  });

  test("5. AI_BUSY shows the job already running for this application and polls it", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const runUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    // Another staff device started a job after this screen loaded.
    let busy = false;
    let pollsWhileBusy = 0;

    await sharedPage.route(contextUrl, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const base = await fetchJsonContext(route);
      const mocked: AssessmentContext = {
        ...base,
        ai: "idle",
        ai_reason: null,
        job: null,
        proposal: null,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mocked),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      if (busy) pollsWhileBusy += 1;
      const payload: AiAssessmentLatest = busy
        ? {
            job: makeJob({ state: "running", finished_at: null }),
            proposal: null,
          }
        : { job: null, proposal: null };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    await sharedPage.route(runUrl, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      busy = true;
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          code: "AI_BUSY",
          message:
            "AI đang chạy cho hồ sơ này. Chờ lượt chạy xong rồi xem đề xuất.",
          field: null,
          reason: null,
        }),
      });
    });

    const { aiPanel } = await openApplicationAssessment(sharedPage);

    await aiPanel.getByRole("button", { name: "Cho AI đọc CV này" }).click();
    await expect(aiPanel.locator('[aria-live="polite"]')).toContainText(
      "AI đang đánh giá…",
    );
    await expect(
      aiPanel.getByRole("button", { name: "AI đang đánh giá…" }),
    ).toBeDisabled();
    await expect(aiPanel.getByRole("alert")).toHaveCount(0);
    // The block keeps polling the running job (once on AI_BUSY, then every 3.5 s).
    await expect
      .poll(() => pollsWhileBusy, { timeout: 15_000 })
      .toBeGreaterThan(1);

    await aiPanel.screenshot({
      path: path.join(shotsDir, "06-ai-dang-ban.png"),
    });
  });

  test("6. Idempotency-Key: an unknown outcome resends the same key, a new run uses a new key", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const runUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    const keys: string[] = [];
    let failed = false;

    await sharedPage.route(contextUrl, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const base = await fetchJsonContext(route);
      const mocked: AssessmentContext = {
        ...base,
        ai: "idle",
        ai_reason: null,
        job: null,
        proposal: null,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mocked),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      const payload: AiAssessmentLatest = {
        job: failed
          ? makeJob({
              id: SYNTHETIC_FAILED_JOB_ID,
              state: "failed",
              error_code: "AI_TIMEOUT",
            })
          : keys.length >= 2
            ? makeJob({ state: "running", finished_at: null })
            : null,
        proposal: null,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    await sharedPage.route(runUrl, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"] ?? "");
      if (keys.length === 1) {
        // The outcome is unknown: the client must resend the same key.
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            code: "SERVICE_UNAVAILABLE",
            message: "Máy chủ tạm thời chưa trả lời.",
            field: null,
            reason: null,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify(
          makeJob({
            id: keys.length === 2 ? SYNTHETIC_JOB_ID : SYNTHETIC_RETRY_JOB_ID,
            state: "queued",
            finished_at: null,
          }),
        ),
      });
    });

    const { aiPanel } = await openApplicationAssessment(sharedPage);

    const runButton = aiPanel.getByRole("button", {
      name: "Cho AI đọc CV này",
    });
    await runButton.click();
    await expect.poll(() => keys.length).toBe(1);
    await expect(runButton).toBeEnabled();
    await runButton.click();
    await expect.poll(() => keys.length).toBe(2);
    expect(keys[0]).not.toBe("");
    expect(keys[1]).toBe(keys[0]);

    // The job then fails; "Chạy lại" is a new command with a new key.
    failed = true;
    const retryButton = aiPanel.getByRole("button", { name: "Chạy lại" });
    await expect(retryButton).toBeEnabled({ timeout: 15_000 });
    await retryButton.click();
    await expect.poll(() => keys.length).toBe(3);
    expect(keys[2]).not.toBe("");
    expect(keys[2]).not.toBe(keys[0]);
  });

  test("7. Unknown criteria never display forbidden wording or level 1", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    let builtProposal: AiProposal | null = null;

    await sharedPage.route(contextUrl, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const base = buildFourStatusContext(await fetchJsonContext(route));
      builtProposal = buildSyntheticProposal(base, {
        includeTestingCriterion: true,
      });
      const mocked: AssessmentContext = {
        ...base,
        ai: "idle",
        ai_reason: null,
        job: makeJob({ state: "completed" }),
        proposal: builtProposal,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mocked),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      const payload: AiAssessmentLatest = {
        job: makeJob({ state: "completed" }),
        proposal: builtProposal,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    const { panel, aiPanel } = await openApplicationAssessment(sharedPage);
    await expect(aiPanel.getByText("Tóm tắt", { exact: true })).toBeVisible();

    // Check visible displayed text across the entire AI proposal panel.
    const visiblePanelText = (
      await aiPanel.evaluate((el) => (el as HTMLElement).innerText)
    ).toLowerCase();
    expect(visiblePanelText).not.toContain("ứng viên không có");
    expect(visiblePanelText).not.toContain("không biết");

    // Check both level = null ("Chưa rõ") criteria rows.
    await showTab(panel, "Chấm điểm");
    for (const title of ["Làm việc nhóm", "Kiểm thử tự động"]) {
      const card = await explanation(panel, title);
      await expect(
        card.getByText("AI: Chưa rõ", { exact: true }),
      ).toBeVisible();
      const headerText = (
        await card
          .locator("> div")
          .first()
          .evaluate((el) => (el as HTMLElement).innerText)
      ).toLowerCase();
      expect(headerText).not.toContain("mức 1");
      expect(headerText).not.toContain("mức đề xuất: 1/5");
      expect(headerText).not.toContain("mức đề xuất: 0/5");

      const visibleCardText = (
        await card.evaluate((el) => (el as HTMLElement).innerText)
      ).toLowerCase();
      expect(visibleCardText).not.toContain("ứng viên không có");
      expect(visibleCardText).not.toContain("không biết");
      // Forbid "mức 1" as a rating while allowing the "các mức 1–5" scale label.
      expect(visibleCardText).not.toMatch(/mức\s*1(?![–—-]\s*5)/u);
      expect(visibleCardText).not.toContain("mức đề xuất: 1/5");
      expect(visibleCardText).not.toContain("mức đề xuất: 0/5");
    }
  });

  test("8. Save errors and a newer proposal keep the staff's levels and let them unbind", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const runUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    const NEWER_PROPOSAL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee2";
    let firstProposal: AiProposal | null = null;
    let newerProposal: AiProposal | null = null;
    let reran = false;
    const writes: AssessmentWrite[] = [];

    const refusal = (code: string, message: string) => ({
      status: 422,
      contentType: "application/json",
      body: JSON.stringify({ code, message, field: null, reason: null }),
    });

    await sharedPage.route(contextUrl, async (route) => {
      const method = route.request().method();
      if (method === "GET") {
        const base = await fetchJsonContext(route);
        const cleanBase: AssessmentContext = {
          ...base,
          current_revision: 0,
          history: [],
          ai: "idle",
          ai_reason: null,
          job: makeJob({ state: "completed" }),
          proposal: null,
        };
        firstProposal = buildSyntheticProposal(cleanBase, {
          includeTestingCriterion: false,
        });
        newerProposal = {
          ...buildSyntheticProposal(cleanBase, {
            includeTestingCriterion: false,
            jobId: SYNTHETIC_RETRY_JOB_ID,
          }),
          id: NEWER_PROPOSAL_ID,
        };
        cleanBase.proposal = firstProposal;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(cleanBase),
        });
        return;
      }
      if (method !== "POST") return route.continue();
      const body = route.request().postDataJSON() as AssessmentWrite;
      writes.push(body);
      if (writes.length === 1) {
        await route.fulfill(
          refusal(
            "ASSESSMENT_OVERRIDE_REASON_REQUIRED",
            "Cần lý do khi mức khác đề xuất AI.",
          ),
        );
        return;
      }
      if (writes.length === 2) {
        await route.fulfill(
          refusal(
            "ASSESSMENT_PROPOSAL_INVALID",
            "Đề xuất AI không dùng được cho hồ sơ này.",
          ),
        );
        return;
      }
      const result: AssessmentResult = {
        replayed: false,
        assessment: {
          id: "bbbbbbbb-cccc-4ddd-8eee-fffffffffff2",
          application_id: applicationId,
          rubric_definition_id:
            firstProposal?.rubric_definition_id ??
            "99999999-aaaa-4bbb-8ccc-ddddddddddd1",
          ai_proposal_id: body.ai_proposal_id ?? null,
          revision: 1,
          previous_id: null,
          actor_id: "11111111-1111-4111-8111-111111111111",
          actor_login_name: admin.login_name,
          reason: null,
          total: null,
          exact_total: null,
          recommendation: "pending",
          reasons: [],
          mandatory: {},
          ratings: body.ratings.map((item) => ({
            criterion_key: item.criterion_key,
            level: item.level,
            evidence_confirmed: item.evidence_confirmed,
            evidence: [],
            override_reason: item.override_reason ?? null,
            source: "staff",
          })),
          created_at: SYNTHETIC_FINISHED_AT,
        },
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(result),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      const payload: AiAssessmentLatest = reran
        ? {
            job: makeJob({ id: SYNTHETIC_RETRY_JOB_ID, state: "completed" }),
            proposal: newerProposal,
          }
        : { job: makeJob({ state: "completed" }), proposal: firstProposal };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    await sharedPage.route(runUrl, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      reran = true;
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify(
          makeJob({
            id: SYNTHETIC_RETRY_JOB_ID,
            state: "running",
            finished_at: null,
          }),
        ),
      });
    });

    const { panel, aiPanel } = await openApplicationAssessment(sharedPage);
    await showTab(panel, "Chấm điểm");
    const saveButton = panel.getByRole("button", { name: "Lưu đánh giá" });
    const unbindButton = panel.getByRole("button", {
      name: "Lưu không kèm AI",
    });
    const overrideMessage =
      "Nhập lý do cho mọi tiêu chí có mức khác đề xuất AI trước khi lưu.";

    await panel.getByRole("button", { name: "Dùng tất cả đề xuất" }).click();
    await expectLevel(panel, "Kinh nghiệm Python", 4);
    await expect(unbindButton).toBeVisible();

    // The server asks for an override reason: one message, not two.
    await saveButton.click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]?.ai_proposal_id).toBe(SYNTHETIC_PROPOSAL_ID);
    await expect(panel.getByText(overrideMessage)).toHaveCount(1);
    await expect(
      panel.getByText("Cần lý do khi mức khác đề xuất AI."),
    ).toHaveCount(0);
    // No second override message in a status line: the only status that
    // mentions a reason is the "saving with the AI proposal" help.
    await expect(
      panel.getByRole("status").filter({ hasText: /lý do/u }),
    ).toHaveText([
      /^Đang lưu kèm đề xuất AI\. Tiêu chí có mức khác AI được ghi vào lịch sử/u,
    ]);
    await expect(panel.getByText("Chưa lưu được đánh giá.")).toHaveCount(0);
    await expect(unbindButton).toBeVisible();
    await expectLevel(panel, "Kinh nghiệm Python", 4);

    // The proposal is no longer valid: it is unbound and the levels stay.
    await saveButton.click();
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1]?.ai_proposal_id).toBe(SYNTHETIC_PROPOSAL_ID);
    await expect(
      panel.getByText(/Đề xuất AI đã gắn không còn dùng được cho hồ sơ này/u),
    ).toBeVisible();
    await expect(unbindButton).toHaveCount(0);
    await expectLevel(panel, "Kinh nghiệm Python", 4);

    // Saving again sends no proposal.
    await saveButton.click();
    await expect(panel.getByText("Đã lưu đánh giá.")).toBeVisible();
    expect(writes).toHaveLength(3);
    expect(writes[2]?.ai_proposal_id ?? null).toBeNull();

    // Attach the first proposal, then a new run brings a newer one: the staff can
    // still see that the older one is attached and unbind it.
    await panel.getByRole("button", { name: "Dùng tất cả đề xuất" }).click();
    await showTab(panel, "AI");
    await aiPanel.getByRole("button", { name: "Cho AI đọc lại" }).click();
    await expect(aiPanel.getByText("Tóm tắt", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await showTab(panel, "Chấm điểm");
    const staleNote = panel.getByText(/Đang gắn đề xuất từ lần chạy trước/u);
    await expect(staleNote).toBeVisible({ timeout: 15_000 });
    await expect(unbindButton).toBeVisible();
    await unbindButton.click();
    await expect(staleNote).toHaveCount(0);
    await expect(unbindButton).toHaveCount(0);

    await saveButton.click();
    await expect.poll(() => writes.length).toBe(4);
    expect(writes[3]?.ai_proposal_id ?? null).toBeNull();
  });

  test("9. AI_BUSY without a readable job shows a retry notice and does not stay running", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const runUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    // The server says a job is running, but the latest status cannot be read:
    // first it lists no job, then it fails.
    let runs = 0;
    let latestAfterRun = 0;

    await sharedPage.route(contextUrl, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const base = await fetchJsonContext(route);
      const mocked: AssessmentContext = {
        ...base,
        ai: "idle",
        ai_reason: null,
        job: null,
        proposal: null,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mocked),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      if (runs > 0) latestAfterRun += 1;
      if (runs >= 2) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            code: "INTERNAL_ERROR",
            message: "Máy chủ gặp lỗi.",
            field: null,
            reason: null,
          }),
        });
        return;
      }
      const payload: AiAssessmentLatest = { job: null, proposal: null };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    await sharedPage.route(runUrl, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      runs += 1;
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          code: "AI_BUSY",
          message:
            "AI đang chạy cho hồ sơ này. Chờ lượt chạy xong rồi xem đề xuất.",
          field: null,
          reason: null,
        }),
      });
    });

    const { aiPanel } = await openApplicationAssessment(sharedPage);

    const runButton = aiPanel.getByRole("button", {
      name: "Cho AI đọc CV này",
    });
    const notice = aiPanel.getByRole("alert");
    const liveRegion = aiPanel.locator('[aria-live="polite"]');
    const busyNotice =
      "AI đang chạy cho hồ sơ này nhưng chưa đọc được trạng thái. Hãy thử lại.";

    // The latest status lists no job.
    await runButton.click();
    await expect.poll(() => runs).toBe(1);
    await expect.poll(() => latestAfterRun).toBe(1);
    await expect(notice).toHaveText(busyNotice);
    await expect(notice).toBeVisible();
    await expect(runButton).toBeEnabled();
    await expect(liveRegion).not.toContainText("AI đang đánh giá…");

    // The latest status fails to load.
    await runButton.click();
    await expect.poll(() => runs).toBe(2);
    await expect.poll(() => latestAfterRun).toBe(2);
    await expect(notice).toHaveText(busyNotice);
    await expect(notice).toBeVisible();
    await expect(runButton).toBeEnabled();
    await expect(liveRegion).not.toContainText("AI đang đánh giá…");
  });

  test("10. A proposal made from an older CV opens that CV at the quoted page and says a newer CV exists", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;
    const origin = new URL(apiOrigin).origin;
    const pdfsPath = `/staff/v1/candidates/${candidateId}/pdfs`;

    // The seeded CV is the one the AI read; a newer upload arrived after the job ran.
    let cachedBase: AssessmentContext | null = null;
    let older: PdfRecord | null = null;
    let sourceState: AiProposalSource["state"] = "replaced";
    const opened: string[] = [];

    async function ensureFixture(
      route: Route,
    ): Promise<{ base: AssessmentContext; seeded: PdfRecord }> {
      if (cachedBase && older) return { base: cachedBase, seeded: older };
      const headers = {
        authorization:
          (await route.request().allHeaders())["authorization"] ?? "",
      };
      const [ctxResponse, pdfs] = await Promise.all([
        sharedPage.request.get(contextUrl, { headers }),
        listSeededPdfs(sharedPage, route),
      ]);
      expect(ctxResponse.ok()).toBe(true);
      cachedBase = (await ctxResponse.json()) as AssessmentContext;
      const [seeded] = pdfs.items;
      if (seeded === undefined) throw new Error("SEED_REQUIRED: no CV PDF");
      older = seeded;
      return { base: cachedBase, seeded: older };
    }

    function proposalForState(
      base: AssessmentContext,
      seeded: PdfRecord,
    ): AiProposal {
      const built = buildSyntheticProposal(base, {
        includeTestingCriterion: false,
        source: sourceOf(seeded, sourceState),
      });
      const pageTwoQuote = built.criteria[0]?.quotes[0];
      if (pageTwoQuote) pageTwoQuote.page = 2;
      return built;
    }

    await sharedPage.route(contextUrl, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const { base, seeded } = await ensureFixture(route);
      const proposal = proposalForState(base, seeded);
      const mocked: AssessmentContext = {
        ...base,
        ai: "idle",
        ai_reason: null,
        job: makeJob(),
        proposal,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mocked),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      const { base, seeded } = await ensureFixture(route);
      const payload: AiAssessmentLatest = {
        job: makeJob(),
        proposal: proposalForState(base, seeded),
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    // The list puts a newer upload first, as the API does once one is admitted.
    await sharedPage.route(
      (url) => url.origin === origin && url.pathname === pdfsPath,
      async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const response = await route.fetch();
        const listed = (await response.json()) as PdfPage;
        const seeded = listed.items.map((item) => ({ ...item, page_count: 2 }));
        const [first] = seeded;
        const newer: PdfRecord[] =
          first === undefined
            ? []
            : [
                {
                  ...first,
                  id: SYNTHETIC_NEWER_DOCUMENT_ID,
                  document_id: SYNTHETIC_NEWER_DOCUMENT_ID,
                  file_name: "CV cập nhật.pdf",
                  content_digest: "f".repeat(64),
                  version_number: first.version_number + 1,
                },
              ];
        await route.fulfill({
          response,
          json: { ...listed, items: [...newer, ...seeded] },
        });
      },
    );
    await sharedPage.route(
      (url) =>
        url.origin === origin &&
        url.pathname.startsWith(`${pdfsPath}/`) &&
        url.pathname.endsWith("/content"),
      async (route) => {
        const parts = new URL(route.request().url()).pathname.split("/");
        opened.push(parts[parts.length - 2] ?? "");
        await route.fulfill({
          status: 200,
          contentType: "application/pdf",
          body: twoPagePdf(),
        });
      },
    );

    const { panel, aiPanel } = await openApplicationAssessment(sharedPage);
    await expect(aiPanel.getByText("Tóm tắt", { exact: true })).toBeVisible();
    const source = older as PdfRecord | null;
    if (source === null) throw new Error("SEED_REQUIRED: no CV PDF");
    const version = String(source.version_number);

    const note = aiPanel
      .getByRole("note")
      .filter({ hasText: "CV của ứng viên đã có phiên bản mới hơn" });
    await expect(note).toBeVisible();
    await expect(note).toContainText(
      `Các trích dẫn thuộc phiên bản ${version} mà AI đã đọc`,
    );

    // The quote turns the inline CV pane to the older CV the AI read, at page 2, never the newer one.
    const documentPane = sharedPage.getByRole("region", {
      name: "CV của ứng viên",
      exact: true,
    });
    await showTab(panel, "Chấm điểm");
    const pythonCard = await explanation(panel, "Kinh nghiệm Python");
    await pythonCard
      .getByRole("button", { name: "Xem trang 2 trong CV", exact: true })
      .click();
    await expect(sharedPage.getByRole("dialog")).toHaveCount(0);
    await expect(documentPane.getByRole("heading", { level: 2 })).toHaveText(
      source.file_name,
    );
    await expect(
      documentPane.getByText(`Phiên bản ${version} ·`),
    ).toBeVisible();
    await expect(documentPane.getByText(/Trang 2\s*\/\s*2/u)).toBeVisible();
    await expect(
      documentPane.locator('canvas[aria-label="Trang 2 của tài liệu PDF"]'),
    ).toBeVisible();
    expect(opened.length).toBeGreaterThan(0);
    expect(new Set(opened)).toEqual(new Set([source.id]));

    // Once the CV the AI read can no longer be opened, its quotes stay disabled with a note.
    sourceState = "unavailable";
    opened.length = 0;
    const reopened = await openApplicationAssessment(sharedPage);
    const gone = reopened.aiPanel
      .getByRole("note")
      .filter({ hasText: "không còn được phép mở" });
    await expect(gone).toBeVisible();
    await expect(gone).toContainText(`Phiên bản ${version} của CV`);
    await showTab(reopened.panel, "Chấm điểm");
    await expect(
      (await explanation(reopened.panel, "Kinh nghiệm Python")).getByRole(
        "button",
        { name: "Xem trang 2 trong CV", exact: true },
      ),
    ).toBeDisabled();
    expect(opened).not.toContain(source.id);
    await expect(panel).toBeVisible();
  });

  test("11. While the API is still checking the model files, the page asks again and enables AI once they are ready", async () => {
    const contextUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/assessments`;
    const latestUrl = `${apiOrigin}/staff/v1/applications/${applicationId}/ai-assessments/latest`;

    // The API hashes the pinned models after it starts; the test decides when that ends.
    let modelsChecked = false;
    let contextReads = 0;

    await sharedPage.route(contextUrl, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      contextReads += 1;
      const base = await fetchJsonContext(route);
      const mocked: AssessmentContext = {
        ...base,
        ai: modelsChecked ? "idle" : "unavailable",
        ai_reason: modelsChecked ? null : "LOCAL_AI_CHECKING",
        job: null,
        proposal: null,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mocked),
      });
    });

    await sharedPage.route(latestUrl, async (route) => {
      const payload: AiAssessmentLatest = { job: null, proposal: null };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
    });

    const { panel, aiPanel } = await openApplicationAssessment(sharedPage);
    const runButton = aiPanel.getByRole("button", {
      name: "Cho AI đọc CV này",
    });
    const liveRegion = aiPanel.locator('[aria-live="polite"]');
    const checkingNote = aiPanel
      .getByRole("note")
      .filter({ hasText: "AI chưa khả dụng" });

    await expect(checkingNote).toContainText(
      "Hệ thống đang kiểm tra tệp mô hình AI; trang sẽ tự cập nhật khi kiểm tra xong.",
    );
    await expect(runButton).toBeDisabled();

    // Still checking: the page keeps asking, nothing is announced and AI stays off.
    const readsAtOpen = contextReads;
    await expect
      .poll(() => contextReads, { timeout: 15_000 })
      .toBeGreaterThanOrEqual(readsAtOpen + 2);
    await expect(runButton).toBeDisabled();
    await expect(liveRegion).toHaveText("");

    // The check finishes: AI becomes available without reloading the page.
    modelsChecked = true;
    await expect(runButton).toBeEnabled({ timeout: 15_000 });
    await expect(checkingNote).toHaveCount(0);
    await expect(liveRegion).toHaveText(
      "Đã kiểm tra xong mô hình AI. Bạn có thể chạy đề xuất AI.",
    );
    await showTab(panel, "Chấm điểm");
    await expect(
      panel.getByRole("list", { name: "Tiêu chí chấm" }),
    ).toBeVisible();

    // A lasting answer stops the readiness checks.
    const readsWhenReady = contextReads;
    await sharedPage.waitForTimeout(5_000);
    expect(contextReads).toBe(readsWhenReady);
  });
});
