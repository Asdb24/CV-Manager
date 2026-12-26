import { expect, test, type Page, type Route } from "@playwright/test";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import type { RubricAssistantProbe } from "./rubric-assistant.fixture";
import type {
  Definition,
  RubricDraftState,
} from "../../packages/api-client/src/position";

// Mounts the real RubricAssistant and RubricForm (tests/ui/rubric-assistant.fixture.tsx),
// bundled here, on a page whose API answers come from page.route. Synthetic data only.
const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, ".local/ui-rubric-assistant/bundle");
const ORIGIN = "http://127.0.0.1:65532";
const DRAFTS =
  "/staff/v1/companies/00000000-0000-4000-8000-0000000000cc/positions/00000000-0000-4000-8000-0000000000aa/rubric-drafts";
const FIRST = "00000000-0000-4000-8000-0000000000d1";
const SECOND = "00000000-0000-4000-8000-0000000000d2";
const JD = "00000000-0000-4000-8000-000000000001";
const SOURCE = "00000000-0000-4000-8000-000000000002";

function criterion(key: string, title: string, weight: string) {
  return {
    key,
    title,
    description: `Kinh nghiệm ${title} trong công việc.`,
    feature_kind: "job_requirement" as const,
    weight,
    levels: [1, 2, 3, 4, 5].map((level) => ({
      level,
      description: `${title}: năng lực bậc ${String(level)}.`,
      duration: null,
    })),
    evidence_requirement: `Dự án ${title}; CV chưa thể hiện thì để Chưa rõ.`,
    source_ids: [SOURCE],
    mandatory:
      key === "lap_trinh_python" ? { kind: "evidence_present" as const } : null,
  };
}

const definition: Definition = {
  title: "Bộ tiêu chí SYNTHETIC",
  jd_id: JD,
  calculation: "ordinal-1-5-unknown-v1",
  unknown:
    "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
  rounding: "half_up_once_two_decimal_places",
  criteria: [
    criterion("lap_trinh_python", "Lập trình Python", "50"),
    criterion("sql", "SQL", "30"),
    criterion("docker", "Docker", "20"),
  ],
  policy: null,
  declared_engine: null,
};

const completed: RubricDraftState = {
  state: "completed",
  queue_ahead: 0,
  error_code: null,
  message: null,
  result: {
    prompt_version: "rd-v1",
    turn: 1,
    definition,
    notes_vi: "Chưa rõ yêu cầu tiếng Anh.",
    quality: {
      weight_total: "100",
      approval_ready: false,
      execution_ready: false,
      issues: [
        {
          id: "POLICY_MISSING",
          code: "POLICY_MISSING",
          criterion_key: null,
          field: "policy",
          severity: "error",
          message: "Thêm các khoảng điểm ở phần Chính sách khuyến nghị.",
        },
        ...definition.criteria.map((c) => ({
          id: `SEMANTIC_REVIEW:${c.key}`,
          code: "SEMANTIC_REVIEW",
          criterion_key: c.key,
          field: "criteria" as const,
          severity: "warning" as const,
          message: "Tác giả cần kiểm tra.",
        })),
      ],
    },
  },
};

test.beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: "warn",
    root,
    plugins: [react()],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir: out,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: path.join(root, "tests/ui/rubric-assistant.fixture.tsx"),
        formats: ["iife"],
        name: "rubricAssistantFixture",
        fileName: () => "fixture.js",
      },
    },
  });
});

type Seen = { method: string; path: string; body: unknown };

async function mount(
  page: Page,
  answer: (route: Route, seen: Seen) => Promise<void>,
) {
  const seen: Seen[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) return route.abort();
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="vi"><body><div id="root"></div></body></html>',
      });
    const entry: Seen = {
      method: request.method(),
      path: url.pathname,
      body: request.postData() ? JSON.parse(request.postData() ?? "") : null,
    };
    seen.push(entry);
    return answer(route, entry);
  });
  await page.goto(`${ORIGIN}/`);
  await page.addScriptTag({ path: path.join(out, "fixture.js") });
  for (const css of readdirSync(out).filter((name) => name.endsWith(".css")))
    await page.addStyleTag({ path: path.join(out, css) });
  await page.evaluate(() => {
    const probe: RubricAssistantProbe = window.rubricAssistantProbe;
    probe.mount();
  });
  return { seen, errors };
}

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

test("a draft is asked for, shown, and only prefills the form for staff to review", async ({
  page,
}) => {
  let reads = 0;
  const { seen, errors } = await mount(page, (route, request) => {
    if (request.method === "POST" && request.path === DRAFTS) {
      const previous = (request.body as { previous_draft_id: string | null })
        .previous_draft_id;
      return json(route, 202, { draft_id: previous ? SECOND : FIRST });
    }
    if (request.path === `${DRAFTS}/${FIRST}`) {
      reads += 1;
      return json(
        route,
        200,
        reads === 1
          ? {
              state: "queued",
              queue_ahead: 1,
              result: null,
              error_code: null,
              message: null,
            }
          : completed,
      );
    }
    if (request.path === `${DRAFTS}/${SECOND}`)
      return json(route, 200, {
        state: "failed",
        queue_ahead: 0,
        result: null,
        error_code: "AI_OUTPUT_INVALID",
        message: "Mô hình AI trả về kết quả không hợp lệ.",
      });
    return json(route, 404, { code: "NOT_FOUND", message: "SYNTHETIC" });
  });
  const panel = page.getByRole("region", { name: "Trợ lý soạn bộ tiêu chí" });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole("combobox", { name: "JD cho trợ lý đọc" }),
  ).toHaveCount(0);
  await expect(
    panel.getByText("Trợ lý đọc JD bản 1 (đang dùng).", { exact: true }),
  ).toBeVisible();
  const send = panel.getByRole("button", { name: "Để AI soạn" });
  const requirementBox = panel.getByRole("textbox");
  await expect(requirementBox).toHaveValue(
    "Soạn bộ tiêu chí theo mô tả công việc.",
  );
  await expect(send).toBeEnabled();
  await requirementBox.fill("");
  await expect(send).toBeDisabled();
  await requirementBox.fill(
    "Cần backend Python, SQL, Docker; Python bắt buộc.",
  );
  await send.click();
  await expect(
    panel.getByRole("list").getByText("còn 1 việc trước"),
  ).toBeVisible();
  await expect(
    panel.getByText("Lập trình Python: trọng số 50, bắt buộc"),
  ).toBeVisible();
  await expect(
    panel.getByText("Ghi chú của AI: Chưa rõ yêu cầu tiếng Anh."),
  ).toBeVisible();
  await expect(panel.getByRole("alert")).toContainText(
    "Bổ sung trong biểu mẫu trước khi duyệt:",
  );
  await expect(panel.getByRole("alert")).not.toContainText(
    "Bấm “Đưa vào biểu mẫu”",
  );
  await expect(panel.getByRole("alert")).toContainText(
    "Thêm các khoảng điểm ở phần Chính sách khuyến nghị.",
  );
  await expect(
    panel.getByRole("button", { name: "Đưa lại vào biểu mẫu", exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("3 cảnh báo cần nhân viên xem lại"),
  ).toBeVisible();
  const [first] = seen.filter((s) => s.method === "POST");
  expect(first?.body).toEqual({
    jd_id: JD,
    requirement: "Cần backend Python, SQL, Docker; Python bắt buộc.",
    source_ids: [SOURCE],
    previous_draft_id: null,
  });

  // Completed draft auto-applies straight into the rubric form for staff to edit/save/approve.
  const form = page.getByRole("group", { name: "Bộ tiêu chí đánh giá" });
  await expect(
    form.getByText("Bản nháp do AI đề xuất — cần duyệt"),
  ).toBeVisible();
  const aiWeightsLine = form.getByText(
    "Trọng số AI gợi ý, khách hàng chưa xác nhận: sửa trong biểu mẫu nếu khách hàng nêu khác.",
    { exact: true },
  );
  await expect(aiWeightsLine).toBeVisible();
  await expect(form.getByLabel("Tên tiêu chí").first()).toHaveValue(
    "Lập trình Python",
  );
  await expect(form.getByLabel("Mã tiêu chí ổn định")).toHaveCount(0);
  await form.getByRole("button", { name: /^SQL\b/ }).click();
  await expect(form.getByLabel("Trọng số (%)", { exact: true })).toHaveValue(
    "30",
  );
  const quality = page.getByRole("region", {
    name: "Kiểm tra chất lượng",
    exact: true,
  });
  await expect(quality.getByRole("checkbox")).toHaveCount(1);
  await expect(
    quality.getByRole("checkbox", {
      name: "Tôi đã đọc và kiểm tra nội dung của 3 tiêu chí.",
      exact: true,
    }),
  ).toBeVisible();
  await form
    .getByRole("button", { name: "Dùng mức quan trọng", exact: true })
    .click();
  await form
    .getByRole("combobox", { name: "Mức quan trọng", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Rất quan trọng", exact: true })
    .click();
  await expect(aiWeightsLine).toHaveCount(0);

  // A follow-up continues the finished draft.
  await panel.getByRole("textbox").fill("Thêm tiêu chí tiếng Anh.");
  await panel.getByRole("button", { name: "Gửi yêu cầu chỉnh" }).click();
  await expect(
    panel.getByText("Mô hình AI trả về kết quả không hợp lệ."),
  ).toBeVisible();
  const posts = seen.filter((s) => s.method === "POST");
  expect(posts).toHaveLength(2);
  expect(
    (posts[1]?.body as { previous_draft_id: string }).previous_draft_id,
  ).toBe(FIRST);
  // Nothing was saved: the assistant never calls a rubric write.
  expect(seen.some((s) => s.path.includes("rubric-definitions"))).toBe(false);
  expect(errors).toEqual([]);
});

test("an unavailable assistant says why", async ({ page }) => {
  const { errors } = await mount(page, (route) =>
    json(route, 409, {
      code: "RUBRIC_ASSIST_UNAVAILABLE",
      message: "Trợ lý soạn bộ tiêu chí chưa dùng được lúc này.",
      reason: "RUBRIC_ASSIST_PROMPT_MISMATCH",
    }),
  );
  const panel = page.getByRole("region", { name: "Trợ lý soạn bộ tiêu chí" });
  await panel.getByRole("textbox").fill("Cần SQL.");
  await panel.getByRole("button", { name: "Để AI soạn" }).click();
  await expect(
    panel.getByText("Cấu hình trợ lý AI chưa được kiểm định", { exact: false }),
  ).toBeVisible();
  expect(errors).toEqual([]);
  expect(existsSync(path.join(out, "fixture.js"))).toBe(true);
});

test("a refused status read ends the wait instead of asking forever", async ({
  page,
}) => {
  const { seen, errors } = await mount(page, (route, request) =>
    request.method === "POST"
      ? json(route, 202, { draft_id: FIRST })
      : json(route, 403, {
          code: "POSITION_ACCESS_DENIED",
          message: "Quyền truy cập không hợp lệ.",
        }),
  );
  const panel = page.getByRole("region", { name: "Trợ lý soạn bộ tiêu chí" });
  await panel.getByRole("textbox").fill("Cần SQL.");
  await panel.getByRole("button", { name: "Để AI soạn" }).click();
  await expect(panel.getByText("Quyền truy cập không hợp lệ.")).toBeVisible();
  await expect(panel.getByRole("textbox")).toBeEnabled();
  await expect(
    panel.getByRole("button", { name: "Bắt đầu cuộc trao đổi mới" }),
  ).toBeEnabled();
  const draftReads = () =>
    seen.filter((s) => s.method === "GET" && s.path.startsWith(DRAFTS));
  const reads = draftReads().length;
  expect(reads).toBe(1);
  // Two more poll intervals: no further read.
  await page.waitForTimeout(6_500);
  expect(draftReads()).toHaveLength(reads);
  expect(errors).toEqual([]);
});

test("changing one importance removes the AI suggested-weights note on an importance-mode draft", async ({
  page,
}) => {
  const importanceDefinition: Definition = {
    ...definition,
    criteria: [
      criterion("lap_trinh_python", "Lập trình Python", "50"),
      criterion("sql", "SQL", "33"),
      criterion("docker", "Docker", "17"),
    ],
  };
  const importanceCompleted: RubricDraftState = {
    ...completed,
    result: completed.result
      ? { ...completed.result, definition: importanceDefinition }
      : null,
  };
  const { errors } = await mount(page, (route, request) => {
    if (request.method === "POST" && request.path === DRAFTS) {
      return json(route, 202, { draft_id: FIRST });
    }
    if (request.path === `${DRAFTS}/${FIRST}`) {
      return json(route, 200, importanceCompleted);
    }
    return json(route, 404, { code: "NOT_FOUND", message: "SYNTHETIC" });
  });
  const panel = page.getByRole("region", { name: "Trợ lý soạn bộ tiêu chí" });
  await panel.getByRole("textbox").fill("Cần Python, SQL, Docker.");
  await panel.getByRole("button", { name: "Để AI soạn" }).click();
  const form = page.getByRole("group", { name: "Bộ tiêu chí đánh giá" });
  const aiWeightsLine = form.getByText(
    "Trọng số AI gợi ý, khách hàng chưa xác nhận: sửa trong biểu mẫu nếu khách hàng nêu khác.",
    { exact: true },
  );
  await expect(aiWeightsLine).toBeVisible();
  await form
    .getByRole("combobox", { name: "Mức quan trọng", exact: true })
    .click();
  await page.getByRole("option", { name: "Quan trọng", exact: true }).click();
  await expect(aiWeightsLine).toHaveCount(0);
  expect(errors).toEqual([]);
});
