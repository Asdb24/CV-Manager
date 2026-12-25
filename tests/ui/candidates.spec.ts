import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  linkSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";
import { staffClient } from "@cv/api-client/staff";
import { environment } from "../../scripts/config.mjs";
import type {
  Candidate,
  CandidateCreate,
  CandidatePolicy,
  CandidateResult,
} from "../../apps/desktop/src/candidates/client";
import {
  formatTimestamp,
  localDateTimeOf,
  policyOwnerRoleLabel,
} from "../../apps/desktop/src/format";
import { sourceLabels } from "../../apps/desktop/src/candidates/draft";
import {
  evidenceBytes,
  evidenceJson,
  evidencePrivatePath,
} from "../../scripts/evidence.mjs";

/** The text a date and time field holds: minutes without seconds (`step` 60). */
function fieldDateTime(instant: string): string {
  return localDateTimeOf(instant);
}

// This is an explicit synthetic fixture configuration, not a fabricated API reply.
type Fixture = {
  api_origin: string;
  ui_origin: string;
  request_timeout_ms: number;
  login: string;
  password: string;
  token: string;
  create: CandidateCreate;
  operator_directory: string;
};
const fixturePath = process.env["CANDIDATE_UI_FIXTURE"];
if (!fixturePath)
  throw new Error("EXPLICIT_OWNED_CANDIDATE_UI_FIXTURE_REQUIRED");
const fixture = JSON.parse(
  readFileSync(evidencePrivatePath(fixturePath), "utf8"),
) as Fixture;
const operatorDirectory = evidencePrivatePath(fixture.operator_directory);
const client = staffClient(fixture.api_origin, fixture.request_timeout_ms);
const authorization = { Authorization: `Bearer ${fixture.token}` };
const browserSessions = new WeakMap<Page, string>();
const recheckMs = environment("desktop").company_ui.session_recheck_ms;

test.afterEach(async ({ page }) => {
  const token = browserSessions.get(page);
  try {
    if (!token) return;
    const closed = await client.POST("/auth/v1/logout", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(
      closed.response.status,
      "actual per-case recruiter session logout",
    ).toBe(200);
  } finally {
    browserSessions.delete(page);
  }
});

function record(value: Omit<Candidate, "score">): Candidate {
  if (!("score" in value) || value.score !== null)
    throw new Error("ACTUAL_NULL_CANDIDATE_SCORE_REQUIRED");
  return { ...value, score: value.score };
}
function command(
  value: Omit<CandidateResult, "candidate"> & {
    candidate: Omit<Candidate, "score">;
  },
): CandidateResult {
  return { ...value, candidate: record(value.candidate) };
}
async function create(
  name: string,
  email = `${randomUUID()}@synthetic.example.invalid`,
  expiresAt?: string,
) {
  const result = await client.POST("/staff/v1/candidates", {
    body: {
      ...fixture.create,
      display_name: name,
      email,
      ...(expiresAt ? { consent_expires_at: expiresAt } : {}),
    },
    headers: authorization,
    params: { header: { "Idempotency-Key": randomUUID() } },
  });
  expect(result.response.status).toBe(201);
  if (!result.data) throw new Error("ACTUAL_CANDIDATE_CREATE_REQUIRED");
  return command(result.data).candidate;
}
async function read(id: string) {
  const result = await client.GET("/staff/v1/candidates/{candidate_id}", {
    headers: authorization,
    params: {
      path: { candidate_id: id },
    },
  });
  expect(result.response.status).toBe(200);
  if (!result.data) throw new Error("ACTUAL_CANDIDATE_READ_REQUIRED");
  return record(result.data);
}
async function operator(action: string, candidateId: string) {
  const id = randomUUID();
  const pendingPath = path.join(operatorDirectory, `.pending-${id}`);
  const commandPath = path.join(operatorDirectory, `${id}.command.json`);
  writeFileSync(
    pendingPath,
    JSON.stringify({
      id,
      action,
      candidate_id: candidateId,
    }),
    { flag: "wx", flush: true },
  );
  // Publish closed complete bytes without replacing an existing command.
  // On publication failure, retain our incomplete file for diagnosis.
  linkSync(pendingPath, commandPath);
  unlinkSync(pendingPath);
  const resultPath = path.join(operatorDirectory, `${id}.result.json`);
  await expect.poll(() => existsSync(resultPath)).toBe(true);
  const result: unknown = JSON.parse(readFileSync(resultPath, "utf8"));
  if (
    !result ||
    typeof result !== "object" ||
    !("id" in result) ||
    result.id !== id ||
    !("executed" in result) ||
    result.executed !== true
  )
    throw new Error("ACTUAL_OWNED_SQL_OPERATOR_EXECUTION_REQUIRED");
  return result;
}
async function persisted(id: string, revision: number, email: string | null) {
  const value = await operator("candidate-readback", id);
  expect("revision" in value ? value.revision : undefined).toBe(revision);
  expect("email" in value ? value.email : undefined).toBe(email);
  expect("candidate_id" in value ? value.candidate_id : undefined).toBe(id);
}
async function login(page: Page, id?: string, useOperatorRecruiter = false) {
  let recruiterLogin = fixture.login;
  if (!useOperatorRecruiter) {
    recruiterLogin = `synthetic-ui-${randomUUID()}`;
    const created = await client.POST("/staff/v1/users", {
      headers: authorization,
      params: { header: { "Idempotency-Key": randomUUID() } },
      body: {
        login_name: recruiterLogin,
        password: fixture.password,
        role: "recruiter",
      },
    });
    expect(created.response.status, "actual isolated recruiter creation").toBe(
      200,
    );
    if (!created.data) throw new Error("ACTUAL_TEST_RECRUITER_REQUIRED");
  }
  await page.goto(
    `${fixture.ui_origin}/#candidates${id ? `/${encodeURIComponent(id)}` : ""}`,
  );
  await page.getByLabel("Tên đăng nhập", { exact: true }).fill(recruiterLogin);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  const authenticated = page.waitForResponse(
    (response) =>
      response.url() === `${fixture.api_origin}/auth/v1/login` &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  const response = await authenticated;
  expect(
    response.status(),
    "actual recruiter login HTTP status before verified role access",
  ).toBe(200);
  const body: unknown = await response.json();
  if (
    !body ||
    typeof body !== "object" ||
    !("token" in body) ||
    typeof body.token !== "string" ||
    body.token.length === 0
  )
    throw new Error("ACTUAL_RECRUITER_LOGIN_TOKEN_REQUIRED");
  browserSessions.set(page, body.token);
  await expect(
    page.getByLabel("Mục đích được cấp", { exact: true }),
  ).toHaveCount(0);
  if (id) {
    await page.evaluate((candidateId) => {
      location.hash = `candidates/${candidateId}`;
    }, id);
    await expect(
      page.getByRole("article", { name: "Chi tiết ứng viên" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Nạp CV", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: "Thêm ứng viên không có CV",
        exact: true,
      }),
    ).toHaveCount(0);
  } else {
    await expect(
      page.getByRole("button", { name: "Nạp CV", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Thêm ứng viên không có CV",
        exact: true,
      }),
    ).toBeVisible();
  }
}
async function edit(page: Page, email: string) {
  await page.getByRole("button", { name: "Sửa hồ sơ", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page
    .getByLabel("Lý do hiệu chỉnh", { exact: true })
    .fill("SYNTHETIC staff source correction");
  await page
    .getByRole("checkbox", {
      name: "Ứng viên đã đồng ý cho dùng hồ sơ này để tuyển dụng, theo các chính sách ở trên.",
      exact: true,
    })
    .check();
  await page
    .getByRole("checkbox", {
      name: "Đây là dữ liệu giả để thử phần mềm, không phải người thật.",
      exact: true,
    })
    .check();
  await page
    .getByRole("checkbox", {
      name: "Tôi hiểu CV, hồ sơ ứng tuyển và đề xuất AI hiện có sẽ không còn hiển thị.",
      exact: true,
    })
    .check();
}

async function openPolicies(page: Page) {
  const toggle = page.getByRole("button", {
    name: "Xem hoặc đổi chính sách",
    exact: true,
  });
  if (await toggle.isVisible()) {
    await toggle.click();
  }
}

async function openMoreActions(page: Page) {
  const toggle = page.getByRole("button", {
    name: "Thao tác khác",
    exact: true,
  });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
}

async function loadAllPolicies(page: Page) {
  await openPolicies(page);
  const more = page.getByRole("button", {
    name: "Chính sách tiếp",
    exact: true,
  });
  while (await more.isVisible()) {
    const reply = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname === "/staff/v1/candidates/metadata" &&
        new URL(response.url()).searchParams.has("after"),
    );
    await more.click();
    expect((await reply).status()).toBe(200);
    await expect(
      page.getByRole("button", { name: "Đang tải chính sách…", exact: true }),
    ).toHaveCount(0);
  }
}

async function fetchAllPolicies(page: Page): Promise<CandidatePolicy[]> {
  const token = browserSessions.get(page);
  if (!token) throw new Error("ACTUAL_LAYOUT_RECRUITER_SESSION_REQUIRED");
  const policies: CandidatePolicy[] = [];
  const fetchPage = (cursor: string | null) =>
    client.GET("/staff/v1/candidates/metadata", {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        query: {
          ...(cursor ? { after: cursor } : {}),
        },
      },
    });
  let after: string | null = null;
  do {
    const result = await fetchPage(after);
    expect(result.response.status, "actual layout policy metadata").toBe(200);
    if (!result.data) throw new Error("ACTUAL_LAYOUT_METADATA_REQUIRED");
    policies.push(...result.data.policies);
    after = result.data.next_after;
  } while (after);
  return policies;
}

async function pickComboOption(
  page: Page,
  combobox: Locator,
  optionName: string,
) {
  await combobox.click();
  await page.getByRole("option", { name: optionName, exact: true }).click();
  await expect(combobox).toHaveText(optionName);
}

async function pickPoliciesAndSourceKind(page: Page, container: Locator) {
  const policies = await fetchAllPolicies(page);
  await loadAllPolicies(page);
  for (const [label, id] of [
    ["Chính sách nguồn", fixture.create.source_policy_id],
    ["Chính sách đồng ý", fixture.create.consent_policy_id],
    ["Chính sách lưu giữ", fixture.create.retention_policy_id],
    ["Chính sách xóa dữ liệu", fixture.create.erasure_policy_id],
    ["Chính sách tài nguyên", fixture.create.resource_policy_id],
  ] as const) {
    const policy = policies.find((item) => item.id === id);
    if (!policy) throw new Error("ACTUAL_SELECTED_POLICY_REQUIRED");
    await pickComboOption(
      page,
      container.getByRole("combobox", { name: label, exact: true }),
      `${policy.description} · ${policy.version}`,
    );
  }
  await pickComboOption(
    page,
    container.getByRole("combobox", { name: "CV này từ đâu có?", exact: true }),
    sourceLabels[fixture.create.source_kind],
  );
}

async function assertCandidateDialogLayout(page: Page) {
  const policies = await fetchAllPolicies(page);
  await loadAllPolicies(page);

  const dialog = page.getByRole("dialog");
  for (const [label, id] of [
    ["Chính sách nguồn", fixture.create.source_policy_id],
    ["Chính sách đồng ý", fixture.create.consent_policy_id],
    ["Chính sách lưu giữ", fixture.create.retention_policy_id],
    ["Chính sách xóa dữ liệu", fixture.create.erasure_policy_id],
    ["Chính sách tài nguyên", fixture.create.resource_policy_id],
  ] as const) {
    const policy = policies.find((item) => item.id === id);
    if (!policy) throw new Error("ACTUAL_SELECTED_LAYOUT_POLICY_REQUIRED");
    const select = dialog.getByRole("combobox", { name: label, exact: true });
    await expect(select).toHaveText(
      `${policy.description} · ${policy.version}`,
    );
    const describedBy = await select.getAttribute("aria-describedby");
    const hintId = describedBy
      ?.split(/\s+/u)
      .find((item) => item.endsWith("-hint"));
    if (!hintId) throw new Error("ACTUAL_POLICY_HINT_REQUIRED");
    const hint = dialog.locator(`[id="${hintId}"]`);
    await expect(hint).toContainText(policy.description);
    await expect(hint).toContainText(policyOwnerRoleLabel(policy.owner_role));
    await expect(hint).toContainText(formatTimestamp(policy.expires_at));
  }

  const viewport = page.viewportSize();
  if (!viewport) throw new Error("EXPLICIT_LAYOUT_VIEWPORT_REQUIRED");
  const artifact = `candidate-layout/${String(viewport.width)}x${String(viewport.height)}-${randomUUID()}`;
  await dialog
    .getByRole("combobox", { name: "Chính sách nguồn", exact: true })
    .scrollIntoViewIfNeeded();
  evidenceBytes(`${artifact}-policies.png`, await page.screenshot());

  const reason = dialog.getByLabel("Lý do hiệu chỉnh", { exact: true });
  const reasonField = reason.locator("..");
  await reasonField.scrollIntoViewIfNeeded();
  await reason.focus();
  const draftReason = "SYNTHETIC layout correction reason remains visible";
  await reason.fill(draftReason);
  await expect(reason).toHaveValue(draftReason);
  await expect(reason).toBeFocused();

  const geometry = await dialog.evaluate((root) => {
    if (
      !(root instanceof HTMLElement) ||
      root.getAttribute("role") !== "dialog"
    )
      throw new Error("ACTUAL_DIALOG_ELEMENT_REQUIRED");
    const rect = (node: Element) => {
      const box = node.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      };
    };
    const outer = root.getBoundingClientRect();
    const fields = Array.from(
      root.querySelectorAll(
        '[data-slot="cv-input"], [data-slot="cv-textarea"], [data-slot="cv-select-trigger"]',
      ),
      (control) => {
        const field = control.parentElement;
        if (!field) throw new Error("ACTUAL_LAYOUT_FIELD_CONTAINER_REQUIRED");
        return {
          label:
            field.querySelector('label[data-slot="cv-label"]')?.textContent ??
            "",
          bounds: rect(field),
          clientWidth: field.clientWidth,
          scrollWidth: field.scrollWidth,
          controls: [
            {
              bounds: rect(control),
              nativeSelect: control instanceof HTMLSelectElement,
              fontSize: Number.parseFloat(getComputedStyle(control).fontSize),
            },
          ],
          text: Array.from(
            field.querySelectorAll('label[data-slot="cv-label"], p'),
            (node) => {
              const range = document.createRange();
              range.selectNodeContents(node);
              const style = getComputedStyle(node);
              return {
                hint: node.id.endsWith("-hint"),
                policyHint:
                  node.id.endsWith("-hint") &&
                  node.textContent.includes("Vai trò phụ trách:"),
                fontSize: Number.parseFloat(style.fontSize),
                overflowX: style.overflowX,
                textOverflow: style.textOverflow,
                lineClamp: style.webkitLineClamp,
                lines: Array.from(range.getClientRects(), (line) => ({
                  left: line.left,
                  right: line.right,
                  top: line.top,
                  bottom: line.bottom,
                })),
              };
            },
          ),
        };
      },
    );
    const reasonControl = root.querySelector(
      'textarea[aria-label="Lý do hiệu chỉnh"]',
    );
    const actions = root.querySelector('button[type="submit"]')?.parentElement;
    const reasonOwner = reasonControl?.parentElement;
    if (!reasonControl || !reasonOwner || !actions)
      throw new Error("ACTUAL_LAYOUT_REASON_AND_ACTIONS_REQUIRED");
    const reasonBounds = rect(reasonControl);
    return {
      viewport: { width: innerWidth, height: innerHeight },
      dialog: {
        clientWidth: root.clientWidth,
        scrollWidth: root.scrollWidth,
        left: outer.left + root.clientLeft,
        right: outer.left + root.clientLeft + root.clientWidth,
        top: outer.top + root.clientTop,
        bottom: outer.top + root.clientTop + root.clientHeight,
        overflowX: getComputedStyle(root).overflowX,
      },
      fields,
      reason: {
        bounds: reasonBounds,
        field: rect(reasonOwner),
        centerHit:
          document.elementFromPoint(
            (reasonBounds.left + reasonBounds.right) / 2,
            (reasonBounds.top + reasonBounds.bottom) / 2,
          ) === reasonControl,
      },
      actions: rect(actions),
    };
  });
  evidenceJson(`${artifact}.json`, {
    kind: "actual-browser-candidate-dialog-layout",
    synthetic_only: true,
    policy_count: 5,
    css_pixel_rounding_tolerance: 1,
    geometry,
  });
  evidenceBytes(`${artifact}-reason.png`, await page.screenshot());

  // One CSS pixel permits subpixel rounding, not hidden/clipped content.
  const tolerance = 1;
  expect(geometry.viewport).toEqual(viewport);
  expect(geometry.dialog.scrollWidth).toBeLessThanOrEqual(
    geometry.dialog.clientWidth + tolerance,
  );
  expect(geometry.dialog.overflowX).not.toMatch(/hidden|clip/);
  for (const field of geometry.fields) {
    expect(field.bounds.width, field.label).toBeGreaterThan(0);
    expect(field.bounds.left, field.label).toBeGreaterThanOrEqual(
      geometry.dialog.left - tolerance,
    );
    expect(field.bounds.right, field.label).toBeLessThanOrEqual(
      geometry.dialog.right + tolerance,
    );
    expect(field.scrollWidth, field.label).toBeLessThanOrEqual(
      field.clientWidth + tolerance,
    );
    for (const control of field.controls) {
      expect(control.bounds.left, field.label).toBeGreaterThanOrEqual(
        field.bounds.left - tolerance,
      );
      expect(control.bounds.right, field.label).toBeLessThanOrEqual(
        field.bounds.right + tolerance,
      );
      if (!control.nativeSelect)
        expect(control.fontSize, field.label).toBeGreaterThanOrEqual(16);
    }
    for (const text of field.text) {
      expect(text.fontSize, field.label).toBeGreaterThanOrEqual(
        text.hint ? 14 : 16,
      );
      expect(text.overflowX, field.label).not.toMatch(/hidden|clip/);
      expect(text.textOverflow, field.label).not.toBe("ellipsis");
      expect(["none", "0"], field.label).toContain(text.lineClamp);
      for (const line of text.lines) {
        expect(line.left, field.label).toBeGreaterThanOrEqual(
          field.bounds.left - tolerance,
        );
        expect(line.right, field.label).toBeLessThanOrEqual(
          field.bounds.right + tolerance,
        );
        expect(line.top, field.label).toBeGreaterThanOrEqual(
          field.bounds.top - tolerance,
        );
        expect(line.bottom, field.label).toBeLessThanOrEqual(
          field.bounds.bottom + tolerance,
        );
      }
    }
  }
  const policyHints = geometry.fields.flatMap((field) =>
    field.text.filter((text) => text.policyHint),
  );
  expect(policyHints).toHaveLength(5);
  for (const hint of policyHints)
    expect(new Set(hint.lines.map((line) => line.top)).size).toBeGreaterThan(1);
  for (const [index, field] of geometry.fields.entries())
    for (const other of geometry.fields.slice(index + 1)) {
      const horizontal =
        Math.min(field.bounds.right, other.bounds.right) -
        Math.max(field.bounds.left, other.bounds.left);
      const vertical =
        Math.min(field.bounds.bottom, other.bounds.bottom) -
        Math.max(field.bounds.top, other.bounds.top);
      expect(
        horizontal > tolerance && vertical > tolerance,
        `${field.label} must not overlap ${other.label}`,
      ).toBe(false);
    }
  expect(geometry.reason.field.top).toBeGreaterThanOrEqual(
    geometry.dialog.top - tolerance,
  );
  expect(geometry.reason.field.bottom).toBeLessThanOrEqual(
    geometry.dialog.bottom + tolerance,
  );
  expect(geometry.reason.centerHit).toBe(true);
  expect(geometry.actions.top).toBeGreaterThanOrEqual(
    geometry.reason.field.bottom - tolerance,
  );
  // The edit warning's acknowledgement sits between the reason and the actions.
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("checkbox", {
      name: "Tôi hiểu CV, hồ sơ ứng tuyển và đề xuất AI hiện có sẽ không còn hiển thị.",
      exact: true,
    }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Đóng", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Lưu ứng viên", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(reason).toBeFocused();
}

test("real create form keeps source and consent explicit, then supports search and safe empty state", async ({
  page,
}) => {
  await login(page);
  await page
    .getByRole("button", { name: "Thêm ứng viên không có CV", exact: true })
    .click();
  await expect(
    page.getByRole("checkbox", {
      name: "Ứng viên đã đồng ý cho dùng hồ sơ này để tuyển dụng, theo các chính sách ở trên.",
      exact: true,
    }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", {
      name: "Đây là dữ liệu giả để thử phần mềm, không phải người thật.",
      exact: true,
    }),
  ).not.toBeChecked();
  const name = `SYNTHETIC UI tạo mới ${randomUUID()}`;
  const email = `new-${randomUUID()}@synthetic.example.invalid`;
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Họ và tên", { exact: true }).fill(name);
  await dialog.getByLabel("Email", { exact: true }).fill(email);
  await pickPoliciesAndSourceKind(page, dialog);
  await page
    .getByLabel("Ghi rõ thêm về nguồn", { exact: true })
    .fill("SYNTHETIC explicit source assertion, not external verification");
  await page
    .getByLabel("Được dùng hồ sơ đến", { exact: true })
    .fill(fieldDateTime(fixture.create.consent_expires_at));
  await page
    .getByRole("checkbox", {
      name: "Ứng viên đã đồng ý cho dùng hồ sơ này để tuyển dụng, theo các chính sách ở trên.",
      exact: true,
    })
    .check();
  await page
    .getByRole("checkbox", {
      name: "Đây là dữ liệu giả để thử phần mềm, không phải người thật.",
      exact: true,
    })
    .check();
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/staff/v1/candidates",
  );
  await page.getByRole("button", { name: "Lưu ứng viên", exact: true }).click();
  expect((await created).status()).toBe(201);
  await expect(
    page.getByText("Đã thêm ứng viên. Tiếp theo: tải CV lên.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("article")).toContainText(name);
  const id = await page.evaluate(() =>
    decodeURIComponent(location.hash.slice("#candidates/".length)),
  );
  await persisted(id, 1, email);
  await page
    .getByRole("button", { name: "Danh sách ứng viên", exact: true })
    .click();
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(
    page.getByLabel("Tìm theo tên hoặc liên hệ", { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Tìm theo tên hoặc liên hệ", { exact: true })
    .fill(name);
  await page.getByRole("button", { name: "Tìm", exact: true }).click();
  await expect(page.getByRole("table")).toContainText(name);
  await page
    .getByLabel("Tìm theo tên hoặc liên hệ", { exact: true })
    .fill(`SYNTHETIC-NO-MATCH-${randomUUID()}`);
  await page.getByRole("button", { name: "Tìm", exact: true }).click();
  await expect(
    page.getByText("Không có hồ sơ trong kết quả hiện tại", { exact: true }),
  ).toBeVisible();
});

for (const [width, height] of [
  [1280, 800],
  [1024, 768],
] as const) {
  test(`real candidate read, duplicate review, correction and lifecycle ${String(width)}x${String(height)}`, async ({
    page,
  }) => {
    const email = `shared-${randomUUID()}@synthetic.example.invalid`;
    const first = await create(`SYNTHETIC người một ${randomUUID()}`, email);
    const second = await create(`SYNTHETIC người hai ${randomUUID()}`, email);
    expect(first.id).not.toBe(second.id);
    await page.setViewportSize({ width, height });
    await login(page, first.id);
    await expect(page.getByRole("article")).toContainText(
      first.display_name ?? "",
    );
    await expect(
      page.getByRole("region", { name: "Rà soát hồ sơ có liên hệ trùng" }),
    ).toContainText(second.display_name ?? "");
    await page.getByRole("button", { name: "Sửa hồ sơ", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Họ và tên", { exact: true })).toBeFocused();
    await assertCandidateDialogLayout(page);
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Sửa hồ sơ", exact: true }),
    ).toBeFocused();
    const changed = `corrected-${randomUUID()}@synthetic.example.invalid`;
    await edit(page, changed);
    await page
      .getByRole("button", { name: "Lưu ứng viên", exact: true })
      .click();
    await expect(
      page.getByText("Đã lưu thay đổi.", { exact: true }),
    ).toBeVisible();
    expect((await read(first.id)).email).toBe(changed);
    await persisted(first.id, first.revision + 1, changed);
    await page
      .locator("summary", { hasText: "Lịch sử nguồn và hiệu chỉnh" })
      .click();
    await expect(
      page.getByRole("region", { name: "Lịch sử nguồn và hiệu chỉnh" }),
    ).toContainText("SYNTHETIC staff source correction");
    await openMoreActions(page);
    await page
      .getByRole("button", { name: "Gỡ khỏi danh sách", exact: true })
      .click();
    await page
      .getByLabel("Lý do (không bắt buộc)", { exact: true })
      .fill("SYNTHETIC operational removal");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Gỡ khỏi danh sách", exact: true })
      .click();
    await expect(page.getByRole("article")).toContainText(
      "Đã gỡ khỏi danh sách",
    );
    await openMoreActions(page);
    await page
      .getByRole("button", { name: "Đưa lại vào danh sách", exact: true })
      .click();
    await page
      .getByLabel("Lý do (không bắt buộc)", { exact: true })
      .fill("SYNTHETIC eligible restore");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Đưa lại vào danh sách", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("article")).toContainText(
      first.display_name ?? "",
    );
    await expect(page.getByRole("article")).not.toContainText(
      "Đã gỡ khỏi danh sách",
    );
    expect((await read(second.id)).email).toBe(email);
    await persisted(second.id, second.revision, email);
  });
}

test("actual committed response loss preserves exact key/body across area disposal and retry", async ({
  page,
}) => {
  const first = await create(`SYNTHETIC retry ${randomUUID()}`);
  const changed = `retry-${randomUUID()}@synthetic.example.invalid`;
  await login(page, first.id);
  await edit(page, changed);
  const keys: string[] = [];
  const bodies: (string | null)[] = [];
  let release: (() => void) | undefined;
  let committed: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const accepted = new Promise<void>((resolve) => {
    committed = resolve;
  });
  let drop = true;
  await page.route(
    `${fixture.api_origin}/staff/v1/candidates/${first.id}`,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"] ?? "");
      bodies.push(route.request().postData());
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      if (drop) {
        drop = false;
        committed?.();
        await held;
        await route.abort("connectionreset");
      } else await route.fulfill({ response });
    },
  );
  try {
    await page
      .getByRole("button", { name: "Lưu ứng viên", exact: true })
      .click();
    await accepted;
    await persisted(first.id, first.revision + 1, changed);
    // The dialog stays while the outcome is open; the area can still go away under it.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.evaluate(() => {
      location.hash = "overview";
    });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.evaluate(() => {
      location.hash = "candidates";
    });
    await expect(
      page.getByText("Chưa biết đã lưu được chưa", { exact: true }),
    ).toBeVisible();
    release?.();
    await page
      .getByRole("button", { name: /Đang chờ kết quả…|Kiểm tra lại/ })
      .click();
    await expect(
      page.getByRole("button", { name: "Kiểm tra lại", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Kiểm tra lại", exact: true })
      .click();
    await expect(
      page.getByText("Chưa biết đã lưu được chưa", { exact: true }),
    ).toHaveCount(0);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe("");
    expect(keys[0]).toBe(keys[1]);
    expect(bodies[0]).toBe(bodies[1]);
    await persisted(first.id, first.revision + 1, changed);
  } finally {
    release?.();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("old actual correction response after navigation cannot revive previous person", async ({
  page,
}) => {
  const first = await create(`SYNTHETIC stale first ${randomUUID()}`);
  const next = await create(`SYNTHETIC selected second ${randomUUID()}`);
  await login(page, first.id);
  let release: (() => void) | undefined;
  let committed: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const accepted = new Promise<void>((resolve) => {
    committed = resolve;
  });
  await page.route(
    `${fixture.api_origin}/staff/v1/candidates/${first.id}`,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      committed?.();
      await held;
      await route.fulfill({ response });
    },
  );
  try {
    const changed = `stale-${randomUUID()}@synthetic.example.invalid`;
    await edit(page, changed);
    await page
      .getByRole("button", { name: "Lưu ứng viên", exact: true })
      .click();
    await accepted;
    await page.keyboard.press("Escape");
    await page.evaluate((id) => {
      location.hash = `candidates/${id}`;
    }, next.id);
    await expect(page.getByRole("article")).toContainText(
      next.display_name ?? "",
    );
    release?.();
    await expect
      .poll(async () => (await read(first.id)).revision)
      .toBe(first.revision + 1);
    await expect(page.getByRole("article")).toContainText(
      next.display_name ?? "",
    );
    await expect(page.getByRole("article")).not.toContainText(changed);
    await expect(
      page.getByText("Đã lưu thay đổi.", { exact: true }),
    ).toHaveCount(0);
    await persisted(first.id, first.revision + 1, changed);
  } finally {
    release?.();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("real withdrawal redacts private fields, browser storage remains free of contacts", async ({
  page,
}) => {
  const person = await create(`SYNTHETIC privacy ${randomUUID()}`);
  await login(page, person.id);
  await openMoreActions(page);
  await page
    .getByRole("button", { name: "Ứng viên rút lại đồng ý…", exact: true })
    .click();
  await page
    .getByLabel("Lý do thao tác", { exact: true })
    .fill("SYNTHETIC consent withdrawal");
  await page
    .getByRole("button", { name: "Rút lại đồng ý vĩnh viễn", exact: true })
    .click();
  await expect(page.getByRole("article")).toContainText(
    "Đồng ý đã được rút lại",
  );
  await expect(page.getByRole("article")).not.toContainText(
    person.email ?? "@synthetic.example.invalid",
  );
  expect((await read(person.id)).email).toBeNull();
  const stored = await page.evaluate(() =>
    JSON.stringify({
      local: Object.keys(localStorage).map((key) => [
        key,
        localStorage.getItem(key),
      ]),
      session: Object.keys(sessionStorage).map((key) => [
        key,
        sessionStorage.getItem(key),
      ]),
    }),
  );
  expect(stored).not.toContain(person.email ?? "@synthetic.example.invalid");
  expect(stored).not.toContain("consent_expires_at");
  const closed = page.waitForResponse(
    (response) =>
      response.url() === `${fixture.api_origin}/auth/v1/logout` &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Đăng xuất", exact: true })
    .click();
  expect((await closed).status(), "actual explicit UI logout").toBe(200);
  browserSessions.delete(page);
  await expect(
    page.getByRole("button", { name: "Đăng nhập", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("actual stale revision refuses the old editor without replacing its correction", async ({
  page,
}) => {
  const person = await create(`SYNTHETIC revision ${randomUUID()}`);
  await login(page, person.id);
  const refused = `refused-${randomUUID()}@synthetic.example.invalid`;
  await edit(page, refused);
  const accepted = `concurrent-${randomUUID()}@synthetic.example.invalid`;
  const changed = await client.POST("/staff/v1/candidates/{candidate_id}", {
    body: {
      ...fixture.create,
      display_name: person.display_name ?? "SYNTHETIC concurrent",
      email: accepted,
      expected_revision: person.revision,
      correction_reason: "SYNTHETIC actual concurrent correction",
    },
    headers: authorization,
    params: {
      path: { candidate_id: person.id },
      header: { "Idempotency-Key": randomUUID() },
    },
  });
  expect(changed.response.status).toBe(200);
  // Fresh detail may advance while this editor keeps its original base revision.
  await focusAuthority(page, person.id, "");
  await expect(
    page.getByRole("article", {
      name: "Chi tiết ứng viên",
      includeHidden: true,
    }),
  ).toContainText(accepted);
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(refused);
  const denied = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/staff/v1/candidates/${person.id}`,
  );
  await page.getByRole("button", { name: "Lưu ứng viên", exact: true }).click();
  const refusal = await denied;
  expect(refusal.status()).toBe(409);
  expect(refusal.request().postDataJSON()).toMatchObject({
    expected_revision: person.revision,
  });
  await expect(page.getByRole("dialog")).toContainText("Hồ sơ đã thay đổi");
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(refused);
  await persisted(person.id, person.revision + 1, accepted);
  await page.getByRole("button", { name: "Tải lại", exact: true }).click();
  await expect(page.getByRole("article")).toContainText(accepted);
});

test("account disabled while a real edit is held refuses final write and clears private view", async ({
  page,
}) => {
  const person = await create(`SYNTHETIC revoked edit ${randomUUID()}`);
  await login(page, person.id, true);
  await edit(page, `denied-${randomUUID()}@synthetic.example.invalid`);
  let release: (() => void) | undefined;
  let intercepted: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    intercepted = resolve;
  });
  let observeDenied: (status: number) => void = () => {};
  const denied = new Promise<number>((resolve) => {
    observeDenied = resolve;
  });
  await page.route(
    `${fixture.api_origin}/staff/v1/candidates/${person.id}`,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      intercepted?.();
      await held;
      // The real API result stays observable even if session revocation has
      // already cancelled the browser's original request.
      const response = await route.fetch();
      observeDenied(response.status());
      await route.fulfill({ response }).catch(() => {
        // Only delivery may be cancelled; backend refusal is asserted below.
      });
    },
  );
  try {
    await page
      .getByRole("button", { name: "Lưu ứng viên", exact: true })
      .click();
    await started;
    await operator("account-disable", person.id);
    release?.();
    // Disabling the account ends its sessions, so the write is refused as signed out.
    expect(await denied).toBe(401);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Đăng nhập", exact: true }),
    ).toBeVisible();
    await persisted(person.id, person.revision, person.email);
    const revokedToken = browserSessions.get(page);
    if (!revokedToken) throw new Error("ACTUAL_REVOKED_SESSION_REQUIRED");
    const revoked = await client.GET("/auth/v1/session", {
      headers: { Authorization: `Bearer ${revokedToken}` },
    });
    expect(
      revoked.response.status,
      "disabled account session stays revoked",
    ).toBe(401);
    browserSessions.delete(page);
  } finally {
    release?.();
    await operator("account-enable", person.id);
    await page.unrouteAll({ behavior: "wait" });
  }
});

async function explicitCreateAuthority(page: Page) {
  await pickPoliciesAndSourceKind(page, page.getByRole("dialog"));
  await page
    .getByLabel("Ghi rõ thêm về nguồn", { exact: true })
    .fill(fixture.create.source_description);
  await page
    .getByLabel("Được dùng hồ sơ đến", { exact: true })
    .fill(fieldDateTime(fixture.create.consent_expires_at));
  await page
    .getByRole("checkbox", {
      name: "Ứng viên đã đồng ý cho dùng hồ sơ này để tuyển dụng, theo các chính sách ở trên.",
      exact: true,
    })
    .check();
  await page
    .getByRole("checkbox", {
      name: "Đây là dữ liệu giả để thử phần mềm, không phải người thật.",
      exact: true,
    })
    .check();
}

async function searchCandidates(page: Page, query: string) {
  const reply = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === "GET" &&
      url.pathname === "/staff/v1/candidates" &&
      !url.searchParams.has("purpose_id") &&
      url.searchParams.get("q") === query
    );
  });
  await page
    .getByLabel("Tìm theo tên hoặc liên hệ", { exact: true })
    .fill(query);
  await page.getByRole("button", { name: "Tìm", exact: true }).click();
  const response = await reply;
  expect(response.status(), "actual UI search response").toBe(200);
  await expect(
    page.getByRole("status", { name: "Đang tải hồ sơ ứng viên", exact: true }),
  ).toHaveCount(0);
  return response;
}

async function selectCandidate(page: Page, person: Candidate) {
  if (!person.display_name) throw new Error("ACTUAL_ACTIVE_NAME_REQUIRED");
  await page
    .getByRole("button", { name: `Xem ${person.display_name}`, exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên" }),
  ).toContainText(person.display_name);
}

async function expired(person: Candidate) {
  let latest = person;
  const responses: { status: number; code?: string }[] = [];
  await expect
    .poll(
      async () => {
        const result = await client.GET("/staff/v1/candidates/{candidate_id}", {
          headers: authorization,
          params: {
            path: { candidate_id: person.id },
          },
        });
        // A read spanning the expiry instant must be refused at final commit.
        // Require the actual redacted 200 response before this helper succeeds.
        if (result.response.status === 403) {
          expect(result.error?.code).toBe("CANDIDATE_ACCESS_DENIED");
          responses.push({ status: 403, code: "CANDIDATE_ACCESS_DENIED" });
          return "authorization_boundary";
        }
        responses.push({ status: result.response.status });
        expect(result.response.status).toBe(200);
        if (!result.data) throw new Error("ACTUAL_CANDIDATE_READ_REQUIRED");
        latest = record(result.data);
        return latest.consent_status;
      },
      {
        timeout:
          Math.max(0, Date.parse(person.consent_expires_at) - Date.now()) +
          fixture.request_timeout_ms,
      },
    )
    .toBe("expired");
  expect(latest.email).toBeNull();
  expect(latest.phone).toBeNull();
  expect(latest.revision).toBe(person.revision);
  evidenceJson(`candidate-expiry-polls/${randomUUID()}.json`, {
    candidate_id: person.id,
    responses,
    final_status: latest.consent_status,
    redacted_contacts: latest.email === null && latest.phone === null,
    revision_unchanged: latest.revision === person.revision,
    synthetic: true,
  });
  return latest;
}

async function focusAuthority(page: Page, id: string | null, query = "") {
  const reply =
    id !== null
      ? page.waitForResponse(
          (response) =>
            response.request().method() === "GET" &&
            new URL(response.url()).pathname === `/staff/v1/candidates/${id}`,
        )
      : page.waitForResponse((response) => {
          const url = new URL(response.url());
          return (
            response.request().method() === "GET" &&
            url.pathname === "/staff/v1/candidates" &&
            (url.searchParams.get("q") ?? "") === query
          );
        });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect(
    (await reply).status(),
    id !== null
      ? "current selected authority on focus"
      : "current list authority on focus",
  ).toBe(200);
}

for (const [width, height, displayedPhone, canonicalPhone] of [
  [1280, 800, "+84 (00) 123-456", "+8400123456"],
  [1024, 768, "+84 (00) 123-457", "+8400123457"],
] as const) {
  test(`displayed and canonical phone search find the same real UI-created person ${String(width)}x${String(height)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await login(page);
    await page
      .getByRole("button", { name: "Thêm ứng viên không có CV", exact: true })
      .click();
    const name = `SYNTHETIC phone roundtrip ${randomUUID()}`;
    await page.getByLabel("Họ và tên", { exact: true }).fill(name);
    await page.getByLabel("Email", { exact: true }).fill("");
    await page
      .getByLabel("Số điện thoại", { exact: true })
      .fill(displayedPhone);
    await explicitCreateAuthority(page);
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/staff/v1/candidates",
    );
    await page
      .getByRole("button", { name: "Lưu ứng viên", exact: true })
      .click();
    const response = await saved;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON()).toMatchObject({
      email: null,
      phone: displayedPhone,
    });
    await expect(
      page.getByText("Đã thêm ứng viên. Tiếp theo: tải CV lên.", {
        exact: true,
      }),
    ).toBeVisible();
    const id = await page.evaluate(() =>
      decodeURIComponent(location.hash.slice("#candidates/".length)),
    );
    const person = await read(id);
    expect(person.email).toBeNull();
    expect(person.phone).toBe(displayedPhone);
    expect(person.revision).toBe(1);
    const article = page.getByRole("article", { name: "Chi tiết ứng viên" });
    const phone = await article
      .getByRole("region", { name: "Thông tin hồ sơ", exact: true })
      .locator("dl > div")
      .filter({ has: page.getByText("Số điện thoại", { exact: true }) })
      .locator("dd")
      .innerText();
    expect(phone).toBe(displayedPhone);
    for (const query of [phone, canonicalPhone]) {
      await page
        .getByRole("button", { name: "Danh sách ứng viên", exact: true })
        .click();
      await expect(
        page.getByLabel("Tìm theo tên hoặc liên hệ", { exact: true }),
      ).toBeVisible();
      const found = await searchCandidates(page, query);
      const body: unknown = await found.json();
      expect(body).toMatchObject({
        items: [{ id, email: null, phone: displayedPhone, score: null }],
      });
      await expect(page.getByRole("table").getByRole("row")).toHaveCount(2);
      await page
        .getByRole("button", { name: `Xem ${name}`, exact: true })
        .click();
      await expect(article).toContainText(displayedPhone);
      expect(
        await page.evaluate(() =>
          decodeURIComponent(location.hash.slice("#candidates/".length)),
        ),
      ).toBe(id);
    }
    expect((await read(id)).revision).toBe(person.revision);
    await persisted(id, person.revision, null);
    evidenceJson(`candidate-regressions/${randomUUID()}.json`, {
      kind: "displayed-phone-roundtrip",
      width,
      height,
      id,
      displayed_phone: phone,
      canonical_phone: canonicalPhone,
      email: null,
      revision: person.revision,
      same_identity: true,
      synthetic: true,
    });
  });

  test(`another visible person's expiry refreshes table while preserving the selected editor ${String(width)}x${String(height)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await login(page);
    const group = `SYNTHETIC poll expiry ${randomUUID()}`;
    const stable = await create(`${group} stable`);
    const other = await create(
      `${group} expiring`,
      `poll-${randomUUID()}@synthetic.example.invalid`,
      new Date(Date.now() + fixture.request_timeout_ms * 2).toISOString(),
    );
    await searchCandidates(page, group);
    await expect(page.getByRole("table")).toContainText(
      other.email ?? "ACTUAL_EMAIL_REQUIRED",
    );
    await selectCandidate(page, stable);
    const article = page.getByRole("article", {
      name: "Chi tiết ứng viên",
      includeHidden: true,
    });
    const draftEmail = `preserved-${randomUUID()}@synthetic.example.invalid`;
    await edit(page, draftEmail);
    const actual = await expired(other);
    await focusAuthority(page, stable.id, group);
    await expect(article).toContainText(
      stable.email ?? "ACTUAL_EMAIL_REQUIRED",
    );
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue(
      draftEmail,
    );
    await expect(
      page.getByLabel("Lý do hiệu chỉnh", { exact: true }),
    ).toHaveValue("SYNTHETIC staff source correction");
    await focusAuthority(page, stable.id, group);
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue(
      draftEmail,
    );
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: "Danh sách ứng viên", exact: true })
      .click();
    await expect(page.getByRole("table")).not.toContainText(
      other.email ?? "ACTUAL_EMAIL_REQUIRED",
    );
    await expect(page.getByRole("table")).toContainText(
      stable.email ?? "ACTUAL_EMAIL_REQUIRED",
    );
    await persisted(stable.id, stable.revision, stable.email);
    await persisted(other.id, other.revision, other.email);
    evidenceJson(`candidate-regressions/${randomUUID()}.json`, {
      kind: "other-row-poll-and-focus-expiry",
      width,
      height,
      selected_id: stable.id,
      expired_id: other.id,
      expires_at: other.consent_expires_at,
      api: actual,
      selected_editor_preserved: true,
      recheck_ms: recheckMs,
      synthetic: true,
    });
  });

  test(`held real list reply cannot restore another person's expired contact after query replacement ${String(width)}x${String(height)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await login(page);
    const group = `SYNTHETIC stale list ${randomUUID()}`;
    const stable = await create(`${group} stable`);
    const other = await create(
      `${group} expiring`,
      `stale-list-${randomUUID()}@synthetic.example.invalid`,
      new Date(
        Date.now() + Math.floor(fixture.request_timeout_ms / 2),
      ).toISOString(),
    );
    await searchCandidates(page, group);
    await expect(page.getByRole("table")).toContainText(
      other.email ?? "ACTUAL_EMAIL_REQUIRED",
    );
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let finished: (() => void) | undefined;
    const ended = new Promise<void>((resolve) => {
      finished = resolve;
    });
    let captured = false;
    let aborted = false;
    await page.route(
      `${fixture.api_origin}/staff/v1/candidates?*`,
      async (route) => {
        if (route.request().method() !== "GET" || captured)
          return route.continue();
        const actual = await route.fetch();
        expect(actual.status()).toBe(200);
        expect(await actual.text()).toContain(
          other.email ?? "ACTUAL_EMAIL_REQUIRED",
        );
        captured = true;
        await held;
        try {
          await route.fulfill({ response: actual });
        } catch (error) {
          aborted = route.request().failure() !== null;
          if (!aborted) throw error;
        } finally {
          finished?.();
        }
      },
    );
    try {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect.poll(() => captured).toBe(true);
      const actual = await expired(other);
      // Submit the same real query: the foreground lane must cancel the older authority lane.
      await searchCandidates(page, group);
      await expect(page.getByRole("table")).not.toContainText(
        other.email ?? "ACTUAL_EMAIL_REQUIRED",
      );
      release?.();
      await ended;
      await expect(page.getByRole("table")).not.toContainText(
        other.email ?? "ACTUAL_EMAIL_REQUIRED",
      );
      await selectCandidate(page, stable);
      await focusAuthority(page, stable.id, group);
      await expect(
        page.getByRole("article", { name: "Chi tiết ứng viên" }),
      ).toContainText(stable.email ?? "ACTUAL_EMAIL_REQUIRED");
      await page
        .getByRole("button", { name: "Danh sách ứng viên", exact: true })
        .click();
      await expect(page.getByRole("table")).not.toContainText(
        other.email ?? "ACTUAL_EMAIL_REQUIRED",
      );
      await persisted(other.id, other.revision, other.email);
      evidenceJson(`candidate-regressions/${randomUUID()}.json`, {
        kind: "held-list-after-replacement",
        width,
        height,
        selected_id: stable.id,
        expired_id: other.id,
        held_actual_active_contact: captured,
        cancelled_transport: aborted,
        api: actual,
        synthetic: true,
      });
    } finally {
      release?.();
      await page.unrouteAll({ behavior: "wait" });
    }
  });

  test(`list transport outage keeps the last view, says so and recovers, even with an actual selected-detail reply held ${String(width)}x${String(height)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await login(page);
    const group = `SYNTHETIC list outage ${randomUUID()}`;
    const stable = await create(`${group} stable`);
    const other = await create(
      `${group} expiring`,
      `outage-${randomUUID()}@synthetic.example.invalid`,
      new Date(Date.now() + fixture.request_timeout_ms).toISOString(),
    );
    await searchCandidates(page, group);
    await expect(page.getByRole("table")).toContainText(
      other.email ?? "ACTUAL_EMAIL_REQUIRED",
    );
    let failures = 0;
    await page.route(
      `${fixture.api_origin}/staff/v1/candidates**`,
      async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (
          route.request().method() === "GET" &&
          pathname === "/staff/v1/candidates"
        ) {
          failures += 1;
          await route.abort("connectionreset");
        } else {
          await route.continue();
        }
      },
    );
    try {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      const staleNotice = page.getByText(
        "Chưa làm mới được dữ liệu. Đang hiển thị lần tải gần nhất, bản nháp vẫn được giữ. Ứng dụng sẽ thử lại tự động.",
        { exact: true },
      );
      await expect(staleNotice).toBeVisible();
      expect(failures).toBeGreaterThan(0);
      await expect(page.getByRole("table")).toContainText(
        stable.email ?? "ACTUAL_EMAIL_REQUIRED",
      );
      const actual = await expired(other);
      await page.unrouteAll({ behavior: "wait" });
      await focusAuthority(page, null, group);
      await expect(staleNotice).toHaveCount(0);
      await expect(page.getByRole("table")).toContainText(
        stable.email ?? "ACTUAL_EMAIL_REQUIRED",
      );
      await expect(page.getByRole("table")).not.toContainText(
        other.email ?? "ACTUAL_EMAIL_REQUIRED",
      );
      await selectCandidate(page, stable);
      await focusAuthority(page, stable.id, group);
      await expect(
        page.getByRole("article", { name: "Chi tiết ứng viên" }),
      ).toContainText(stable.email ?? "ACTUAL_EMAIL_REQUIRED");
      await page
        .getByRole("button", { name: "Danh sách ứng viên", exact: true })
        .click();
      await expect(page.getByRole("table")).toContainText(
        stable.email ?? "ACTUAL_EMAIL_REQUIRED",
      );
      await expect(page.getByRole("table")).not.toContainText(
        other.email ?? "ACTUAL_EMAIL_REQUIRED",
      );
      await persisted(stable.id, stable.revision, stable.email);
      await persisted(other.id, other.revision, other.email);
      evidenceJson(`candidate-regressions/${randomUUID()}.json`, {
        kind: "list-outage-held-detail-and-recovery",
        width,
        height,
        selected_id: stable.id,
        expired_id: other.id,
        aborted_list_requests: failures,
        api: actual,
        synthetic: true,
      });
    } finally {
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}

test("real consent renewal updates revision and history without leaking contacts in the URL", async ({
  page,
}) => {
  const email = `renew-${randomUUID()}@synthetic.example.invalid`;
  const initialExpiry = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const person = await create(
    `SYNTHETIC renew ${randomUUID()}`,
    email,
    initialExpiry,
  );
  await login(page, person.id);
  await page
    .getByRole("button", { name: "Gia hạn đồng ý", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  const confirmBox = dialog.getByRole("checkbox", {
    name: "Tôi xác nhận ứng viên đã đồng ý cho lưu và dùng hồ sơ để tuyển dụng đến thời điểm trên.",
    exact: true,
  });
  await expect(confirmBox).not.toBeChecked();
  const renewedExpiry = new Date(
    Date.parse(person.consent_expires_at) + 5 * 60 * 1000,
  ).toISOString();
  await dialog
    .getByLabel("Đồng ý mới có hiệu lực đến", { exact: true })
    .fill(fieldDateTime(renewedExpiry));
  const renewalReason = "SYNTHETIC candidate replied by email to renew consent";
  await dialog
    .getByLabel("Ứng viên đã đồng ý lại bằng cách nào", { exact: true })
    .fill(renewalReason);
  await confirmBox.check();
  const renewed = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname ===
        `/staff/v1/candidates/${person.id}/consent-renewal`,
  );
  await dialog
    .getByRole("button", { name: "Gia hạn đồng ý", exact: true })
    .click();
  expect((await renewed).status()).toBe(200);
  await expect(page.getByText(/Đã gia hạn đồng ý đến/u)).toBeVisible();
  await page
    .getByRole("button", { name: "Thông tin phiên bản", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên" }),
  ).toContainText("Phiên bản hồ sơ 2");
  const historyRegion = page.getByRole("region", {
    name: "Lịch sử nguồn và hiệu chỉnh",
  });
  await expect(historyRegion).toContainText("Phiên bản 2: Gia hạn đồng ý");
  await expect(historyRegion).toContainText(renewalReason);
  expect((await read(person.id)).revision).toBe(2);
  await persisted(person.id, 2, email);
  expect(page.url()).not.toContain(email);
  if (person.phone) expect(page.url()).not.toContain(person.phone);
  if (fixture.create.phone)
    expect(page.url()).not.toContain(fixture.create.phone);
});

test("expired consent renewal refuses a mismatched contact and succeeds with the saved email", async ({
  page,
}) => {
  const email = `renew-expired-${randomUUID()}@synthetic.example.invalid`;
  const person = await create(
    `SYNTHETIC renew expired ${randomUUID()}`,
    email,
    new Date(Date.now() + fixture.request_timeout_ms).toISOString(),
  );
  await expired(person);
  await login(page, person.id);
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên" }),
  ).toContainText("Đồng ý đã hết hạn");
  await page
    .getByRole("button", { name: "Gia hạn đồng ý", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  const contactInput = dialog.getByLabel(
    "Email hoặc số điện thoại của ứng viên đã đồng ý",
    { exact: true },
  );
  await contactInput.fill(`wrong-${randomUUID()}@synthetic.example.invalid`);
  await dialog
    .getByLabel("Đồng ý mới có hiệu lực đến", { exact: true })
    .fill(fieldDateTime(fixture.create.consent_expires_at));
  const renewalReason = "SYNTHETIC candidate replied by email after expiry";
  await dialog
    .getByLabel("Ứng viên đã đồng ý lại bằng cách nào", { exact: true })
    .fill(renewalReason);
  await dialog
    .getByRole("checkbox", {
      name: "Tôi xác nhận ứng viên đã đồng ý cho lưu và dùng hồ sơ để tuyển dụng đến thời điểm trên.",
      exact: true,
    })
    .check();
  const mismatch = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname ===
        `/staff/v1/candidates/${person.id}/consent-renewal`,
  );
  await dialog
    .getByRole("button", { name: "Gia hạn đồng ý", exact: true })
    .click();
  expect((await mismatch).status()).toBe(422);
  await expect(dialog).toContainText(
    "Email hoặc số điện thoại không khớp với hồ sơ này.",
  );
  await contactInput.fill(email);
  const renewed = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname ===
        `/staff/v1/candidates/${person.id}/consent-renewal`,
  );
  await dialog
    .getByRole("button", { name: "Gia hạn đồng ý", exact: true })
    .click();
  expect((await renewed).status()).toBe(200);
  await expect(page.getByText(/Đã gia hạn đồng ý đến/u)).toBeVisible();
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên" }),
  ).toContainText(email);
  await page
    .getByRole("button", { name: "Thông tin phiên bản", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên" }),
  ).toContainText("Phiên bản hồ sơ 2");
  const latest = await read(person.id);
  expect(latest.revision).toBe(2);
  expect(latest.consent_status).toBe("active");
  await persisted(person.id, 2, email);
  expect(page.url()).not.toContain(email);
});
