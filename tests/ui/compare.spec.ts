import { expect, test, type Page, type Route } from "@playwright/test";
import { readdirSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import type { CompareProbe } from "./compare.fixture";
import type {
  AiProposal,
  AssessmentContext,
  AssessmentRecord,
} from "../../packages/api-client/src/assessment";
import type { components } from "../../packages/api-client/src/generated/staff";

type PdfRecord = components["schemas"]["PdfRecord"];
type ReportRow = components["schemas"]["ReportRow"];

// Mounts the real ComparePage (tests/ui/compare.fixture.tsx), bundled here, on a page whose
// API answers come from page.route: four applications pinned to rubric version 1 and one
// pinned to version 2. Synthetic data only; no server, database or model.
const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, ".local/ui-compare/bundle");
const ORIGIN = "http://127.0.0.1:65531";
const POSITION = "00000000-0000-4000-8000-0000000000aa";
const RUBRIC_1 = "00000000-0000-4000-8000-0000000000e1";
const RUBRIC_2 = "00000000-0000-4000-8000-0000000000e2";
const CREATED_AT = "2026-12-01T03:00:00Z";
const DIGEST = "0".repeat(64);

const NAMES = {
  a: "Ứng viên An SYNTHETIC",
  b: "Ứng viên Bình SYNTHETIC",
  c: "Ứng viên Chi SYNTHETIC",
  d: "Ứng viên Dũng SYNTHETIC",
  e: "Ứng viên Én SYNTHETIC",
} as const;
type Key = keyof typeof NAMES;
const app = (key: Key) =>
  `00000000-0000-4000-8000-00000000000${String(Object.keys(NAMES).indexOf(key) + 1)}`;
const candidate = (key: Key) => app(key).replace("8000", "9000");
const pdfId = (key: Key) => app(key).replace("8000", "a000");
const LONG_QUOTE =
  "Ba năm phát triển dịch vụ Python cho hệ thống theo dõi đơn hàng, thiết kế API nội bộ, viết kiểm thử tự động và tối ưu truy vấn PostgreSQL cho báo cáo hằng ngày của bộ phận vận hành.";

const CRITERIA: AssessmentContext["criteria"] = [
  ["python", "Kinh nghiệm Python", "50"],
  ["sql", "Cơ sở dữ liệu", "30"],
  ["teamwork", "Làm việc nhóm", "20"],
].map(([key = "", title = "", weight = "0"]) => ({
  key,
  title,
  description: `${title} theo mô tả công việc.`,
  weight,
  mandatory: null,
  levels: [1, 2, 3, 4, 5].map((level) => ({
    level,
    description: `Mức ${String(level)} của ${title}.`,
    duration: null,
  })),
}));

function factId(key: Key) {
  return app(key).replace("8000", "b000");
}

function record(
  key: Key,
  levels: (number | null)[],
  total: string | null,
  recommendation: AssessmentRecord["recommendation"],
): AssessmentRecord {
  return {
    id: app(key).replace("8000", "c000"),
    application_id: app(key),
    revision: 1,
    previous_id: null,
    rubric_definition_id: RUBRIC_1,
    exact_total: total,
    total,
    recommendation,
    mandatory: {},
    reasons: [],
    actor_id: "00000000-0000-4000-8000-0000000000bb",
    actor_login_name: "synthetic-recruiter",
    reason: null,
    created_at: CREATED_AT,
    ai_proposal_id: null,
    ratings: CRITERIA.map((criterion, index) => {
      const level = levels[index] ?? null;
      const cites = level !== null && index === 0;
      return {
        criterion_key: criterion.key,
        level,
        source: "staff",
        evidence_confirmed: level !== null,
        evidence: cites
          ? [
              {
                review_id: factId(key),
                document_id: pdfId(key),
                item: 0,
                kind: "work_period",
                alias: "Python",
                value: null,
                quote: "3 years Python developer",
                page: 2,
                decision: "confirmed",
              },
            ]
          : [],
        override_reason: null,
      };
    }),
  };
}

function proposal(key: Key, level: number | null, quote: string): AiProposal {
  return {
    id: app(key).replace("8000", "d000"),
    job_id: app(key).replace("8000", "e000"),
    application_id: app(key),
    rubric_definition_id: RUBRIC_1,
    runtime_tag: "synthetic",
    manifest_digest: "synthetic-manifest",
    criteria: [
      {
        criterion_key: "python",
        status: level === null ? "UNKNOWN" : "MATCH",
        level,
        reason: level === null ? "low_confidence" : "scored",
        probabilities: null,
        quotes: [
          { page: 1, start: 0, end: 6, text: "Python", kind: "DECLARED" },
          {
            page: 2,
            start: 0,
            end: quote.length,
            text: quote,
            kind: "SUPPORTED",
          },
        ],
        jd_keywords: [],
        explanation_vi: "",
        missing_vi: "",
        suggested_review_ids: [],
      },
    ],
    summary_vi: "",
    verify_items_vi: [],
    interview_questions_vi: [],
    rejected_quotes: 0,
    source: { document_id: pdfId(key), version_number: 1, state: "current" },
    created_at: CREATED_AT,
  };
}

function context(
  key: Key,
  history: AssessmentRecord[],
  ai: AiProposal | null,
  rubric = RUBRIC_1,
): AssessmentContext {
  return {
    application_id: app(key),
    archived: false,
    rubric_id: rubric,
    rubric_version: rubric === RUBRIC_1 ? 1 : 2,
    unavailable_reason: null,
    criteria: CRITERIA,
    current_revision: history.length,
    history,
    facts: [
      {
        review_id: factId(key),
        document_id: pdfId(key),
        item: 0,
        kind: "work_period",
        alias: "Python",
        value: null,
        quote: "3 years Python developer",
        page: 2,
        decision: "confirmed",
      },
    ],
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
    proposal: ai,
  };
}

// Python spreads 1–4 (the widest); An's teamwork is Unknown; Chi has no saved assessment.
const CONTEXTS: Record<Key, AssessmentContext> = {
  a: context(
    "a",
    [record("a", [4, 3, null], null, "pending")],
    proposal("a", 4, LONG_QUOTE),
  ),
  // Bình's cited fact was rejected after the save: the saved basis still shows.
  b: {
    ...context(
      "b",
      [record("b", [1, 3, 2], "2.10", "xem_xet")],
      proposal("b", null, "Python cơ bản"),
    ),
    facts: [],
  },
  c: context("c", [], null),
  d: context("d", [record("d", [2, 2, 3], "2.20", "xem_xet")], null),
  e: context("e", [], null, RUBRIC_2),
};

function reportRow(key: Key): ReportRow {
  return {
    application_id: app(key),
    application_revision: 1,
    candidate_id: candidate(key),
    candidate_name: NAMES[key],
    company_id: "00000000-0000-4000-8000-0000000000cc",
    company_name: "Công ty SYNTHETIC",
    position_id: POSITION,
    position_title: "Lập trình viên backend",
    rubric_version: key === "e" ? 2 : 1,
    score_group: "insufficient",
    stage: "evaluating",
    stage_label: "Đang đánh giá",
    ai_job_state: null,
    assessment: null,
  };
}

function pdfRecord(key: Key): PdfRecord {
  return {
    id: pdfId(key),
    document_id: pdfId(key),
    file_name: `cv-${key}-synthetic.pdf`,
    version_number: 1,
    page_count: 2,
    byte_count: 10,
    content_digest: DIGEST,
    integrity_verified_at: CREATED_AT,
    invalidated_at: null,
    removed_at: null,
    parser_state: "extracted",
    revision: 1,
    security_state: "not_required",
    state: "finalized",
  };
}

const KEYS = Object.keys(NAMES) as Key[];

test.beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: "warn",
    root,
    plugins: [react(), tailwindcss()],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir: out,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: path.join(root, "tests/ui/compare.fixture.tsx"),
        formats: ["iife"],
        name: "compareFixture",
        fileName: () => "fixture.js",
      },
    },
  });
});

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

/** Answers every API route with the synthetic records above; returns the paths asked for. */
async function mount(
  page: Page,
  keys: Key[],
  customRows?: readonly ReportRow[],
) {
  const seen: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort();
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="vi"><body><div id="root"></div></body></html>',
      });
    seen.push(url.pathname);
    if (url.pathname === "/staff/v1/reports/applications")
      return json(route, 200, {
        as_of: CREATED_AT,
        constraints: {},
        items: customRows ? [...customRows] : KEYS.map(reportRow),
        limit: 50,
        next_after: null,
        sort: "total_desc",
      });
    for (const key of KEYS) {
      if (url.pathname === `/staff/v1/applications/${app(key)}/assessments`)
        return json(route, 200, CONTEXTS[key]);
      if (url.pathname === `/staff/v1/applications/${app(key)}`)
        return json(route, 200, {
          id: app(key),
          candidate_id: candidate(key),
        });
      if (url.pathname === `/staff/v1/candidates/${candidate(key)}`)
        return json(route, 200, { id: candidate(key), revision: 1 });
      if (url.pathname === `/staff/v1/candidates/${candidate(key)}/pdfs`)
        return json(route, 200, { items: [pdfRecord(key)], next_after: null });
    }
    return json(route, 404, { code: "NOT_FOUND", message: "SYNTHETIC" });
  });
  await page.goto(`${ORIGIN}/`);
  await page.addScriptTag({ path: path.join(out, "fixture.js") });
  for (const css of readdirSync(out).filter((name) => name.endsWith(".css")))
    await page.addStyleTag({ path: path.join(out, css) });
  await page.evaluate(
    ([position, ids]) => {
      const probe: CompareProbe = window.compareProbe;
      probe.mount(position, ids);
    },
    [POSITION, keys.map(app)] as const,
  );
  return { seen, errors };
}

function table(page: Page, count: number) {
  return page.getByRole("table", {
    name: `So sánh ${String(count)} hồ sơ theo tiêu chí`,
  });
}

function cell(page: Page, count: number, criterion: string, column: number) {
  return table(page, count)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: criterion }) })
    .getByRole("cell")
    .nth(column);
}

test("two applications side by side: confirmed levels, AI labels, Unknown never 0", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { errors } = await mount(page, ["a", "b"]);
  const compared = table(page, 2);
  await expect(compared.getByRole("columnheader")).toHaveCount(3);
  const heads = compared.getByRole("columnheader");
  await expect(heads.nth(1)).toContainText(NAMES.a);
  await expect(heads.nth(1)).toContainText("Chưa đủ dữ liệu");
  await expect(heads.nth(1)).toContainText("Chờ bổ sung");
  await expect(heads.nth(2)).toContainText("2,10 / 5");
  await expect(heads.nth(2)).toContainText("Xem xét");

  const python = cell(page, 2, "Kinh nghiệm Python", 0);
  // Hidden words around the visible 4/5: a screen reader says "Mức 4 trên 5".
  await expect(
    python
      .locator("span")
      .filter({ hasText: /^Mức 4/u })
      .first(),
  ).toHaveText("Mức 4/5 trên 5");
  await expect(python.getByText("AI đề xuất: Mức 4")).toBeVisible();
  await expect(cell(page, 2, "Kinh nghiệm Python", 1)).toContainText(
    "AI đề xuất: Chưa rõ",
  );
  const unknown = cell(page, 2, "Làm việc nhóm", 0).getByText("Chưa rõ", {
    exact: true,
  });
  await expect(unknown).toHaveClass(/compare-level-unknown/u);
  await expect(compared).not.toContainText("0/5");

  // Python differs most (1 to 4) and is the one row marked.
  const widest = compared.locator("tr.compare-widest");
  await expect(widest).toHaveCount(1);
  await expect(widest.getByRole("rowheader")).toContainText(
    "Chênh lệch lớn nhất: 3 mức",
  );
  expect(errors).toEqual([]);
});

test("three and four applications keep one column each inside the panel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const keys of [
    ["a", "b", "c"],
    ["a", "b", "c", "d"],
  ] as Key[][]) {
    const { errors } = await mount(page, keys);
    const compared = table(page, keys.length);
    await expect(compared.getByRole("columnheader")).toHaveCount(
      keys.length + 1,
    );
    for (const row of await compared.locator("tbody tr").all())
      await expect(row.getByRole("cell")).toHaveCount(keys.length);
    // Chi has no saved assessment: no level, no total, never 0.
    await expect(cell(page, keys.length, "Cơ sở dữ liệu", 2)).toHaveText(
      "Chưa đánh giá",
    );
    await expect(compared.getByRole("columnheader").nth(3)).toContainText(
      "Chưa đủ dữ liệu",
    );
    const fits = await page
      .locator(".compare-scroll")
      .evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
    expect(fits).toBe(true);
    await page.screenshot({
      path: test.info().outputPath(`so-sanh-${String(keys.length)}-cot.png`),
      fullPage: true,
    });
    expect(errors).toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("applications on different rubric versions are not compared", async ({
  page,
}) => {
  const { errors } = await mount(page, ["a", "b", "e"]);
  await expect(page.getByRole("alert")).toContainText(
    "Hồ sơ này chấm theo bộ tiêu chí khác nên không so sánh chung được",
  );
  await expect(page.getByRole("table")).toHaveCount(0);
  const groups = page.getByRole("list", {
    name: "Hồ sơ theo phiên bản bộ tiêu chí",
  });
  const first = groups.getByRole("listitem", {
    name: "Bộ tiêu chí phiên bản 1",
  });
  await expect(first).toContainText(NAMES.a);
  await expect(first).toContainText(NAMES.b);
  await expect(
    first.getByRole("link", { name: "So sánh 2 hồ sơ này" }),
  ).toHaveAttribute("href", `#compare/${POSITION}/${app("a")},${app("b")}`);
  const second = groups.getByRole("listitem", {
    name: "Bộ tiêu chí phiên bản 2",
  });
  await expect(second).toContainText(NAMES.e);
  await expect(second.getByRole("link")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a quote expands and opens the candidate's CV at its page", async ({
  page,
}) => {
  const { seen, errors } = await mount(page, ["a", "b"]);
  const python = cell(page, 2, "Kinh nghiệm Python", 0);
  // The strongest quote (with a result) leads, folded until asked for.
  const more = python.getByRole("button", { name: "Xem đầy đủ" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(python.getByRole("button", { name: "Thu gọn" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(python.locator("blockquote")).toHaveText(LONG_QUOTE);

  await python
    .getByRole("button", { name: `Mở CV của ${NAMES.a} tại trang 2` })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("cv-a-synthetic.pdf")).toBeVisible();
  await expect(dialog.getByText(/Trang 2\s*\/\s*2/u)).toBeVisible();
  expect(seen).toContain(`/staff/v1/candidates/${candidate("a")}/pdfs`);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // A cited fact chip opens the same CV at the fact's page.
  await python.getByRole("button", { name: /^Xem trang 2 trong CV: / }).click();
  await expect(dialog.getByText("cv-a-synthetic.pdf")).toBeVisible();
  await expect(dialog.getByText(/Trang 2\s*\/\s*2/u)).toBeVisible();
  await page.keyboard.press("Escape");
  // A fact rejected since the save still shows the basis of Bình's level.
  await cell(page, 2, "Kinh nghiệm Python", 1)
    .getByRole("button", { name: /^Xem trang 2 trong CV: / })
    .click();
  await expect(dialog.getByText("cv-b-synthetic.pdf")).toBeVisible();
  // Read only here: no way to change the citation.
  await page.keyboard.press("Escape");
  await expect(python.getByRole("button", { name: /^Bỏ căn cứ/u })).toHaveCount(
    0,
  );
  expect(errors).toEqual([]);
});

test("the list ticks two to four applications of one rubric version", async ({
  page,
}) => {
  const { errors } = await mount(page, []);
  const bar = page.getByRole("group", { name: "So sánh hồ sơ" });
  await expect(
    bar.getByRole("button", { name: "So sánh 0 hồ sơ" }),
  ).toBeDisabled();
  const tick = (key: Key) =>
    page.getByRole("checkbox", {
      name: new RegExp(`^So sánh hồ sơ của ${NAMES[key]}`, "u"),
    });
  await tick("a").click();
  await expect(
    bar.getByRole("button", { name: "So sánh 1 hồ sơ" }),
  ).toBeDisabled();
  // Én is pinned to version 2: it cannot join An.
  await expect(tick("e")).toBeDisabled();
  await expect(tick("e")).toHaveAccessibleName(
    `So sánh hồ sơ của ${NAMES.e} (không chọn được: Hồ sơ này chấm theo bộ tiêu chí khác nên không so sánh chung được)`,
  );
  // It stays focusable; ticking it from the keyboard leaves it out and the bar says why.
  await tick("e").focus();
  await page.keyboard.press("Space");
  await expect(tick("e")).not.toBeChecked();
  await expect(bar).toContainText(
    "Không chọn được hồ sơ này: hồ sơ này chấm theo bộ tiêu chí khác nên không so sánh chung được.",
  );
  await tick("c").click();
  await expect(
    bar.getByRole("link", { name: "So sánh 2 hồ sơ" }),
  ).toHaveAttribute("href", `#compare/${POSITION}/${app("a")},${app("c")}`);
  await tick("b").click();
  await tick("d").click();
  await expect(
    bar.getByRole("link", { name: "So sánh 4 hồ sơ" }),
  ).toBeVisible();
  await tick("a").click();
  await expect(
    bar.getByRole("link", { name: "So sánh 3 hồ sơ" }),
  ).toHaveAttribute(
    "href",
    `#compare/${POSITION}/${app("c")},${app("b")},${app("d")}`,
  );
  expect(errors).toEqual([]);
});

test("the comparison bar stays in view", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const fortyRows: ReportRow[] = Array.from({ length: 40 }, (_, index) => {
    const n = index + 1;
    const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    return {
      ...reportRow("a"),
      application_id: id,
      candidate_id: id.replace("8000", "9000"),
      candidate_name: `Ứng viên Số ${String(n)} SYNTHETIC`,
    };
  });
  const { errors } = await mount(page, [], fortyRows);
  const bar = page.getByRole("group", { name: "So sánh hồ sơ" });
  await page
    .getByRole("checkbox", {
      name: /^So sánh hồ sơ của Ứng viên Số 1 SYNTHETIC$/u,
    })
    .click();
  await page.getByRole("button", { name: "Xem thêm 15 hồ sơ" }).click();
  const row30 = page.getByRole("checkbox", {
    name: /^So sánh hồ sơ của Ứng viên Số 30 SYNTHETIC$/u,
  });
  await row30.scrollIntoViewIfNeeded();
  await row30.click();
  await expect(bar).toBeInViewport();
  await expect(
    bar.getByRole("link", { name: "So sánh 2 hồ sơ" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("choosing again keeps the ticks", async ({ page }) => {
  const { errors } = await mount(page, ["a", "c"]);
  await expect(table(page, 2)).toBeVisible();
  await page.getByRole("link", { name: "Chọn lại hồ sơ" }).click();
  const tick = (key: Key) =>
    page.getByRole("checkbox", {
      name: new RegExp(`^So sánh hồ sơ của ${NAMES[key]}`, "u"),
    });
  await expect(tick("a")).toBeChecked();
  await expect(tick("c")).toBeChecked();
  await expect(
    page
      .getByRole("group", { name: "So sánh hồ sơ" })
      .getByRole("link", { name: "So sánh 2 hồ sơ" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
