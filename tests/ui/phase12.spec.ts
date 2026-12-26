import { test, expect, type Page, type Locator } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { components } from "../../packages/api-client/src/generated/staff";

type Candidate = { id: string; display_name: string; revision: number };
type Position = {
  position_id: string;
  company_id: string;
  title: string;
  company_name: string;
  jd_id: string;
  rubric_definition_id: string;
};
type Application = {
  id: string;
  candidate_id: string;
  position_id: string;
  jd_id: string;
  rubric_definition_id: string;
  revision: number;
  stage: string;
  score: null;
};
type Event = {
  application_id: string;
  revision: number;
  actor_id: string;
  to_stage: string;
};
type Readback = {
  applications: Application[];
  events: Event[];
  receipts: [string, string, string][];
  lifecycle: {
    company: [string, ...unknown[]][];
    position: [string, ...unknown[]][];
    candidate_profile_v2: [string, ...unknown[]][];
  };
  audits: [string, string, string, string | null][];
  candidate_changes: [string, number, string, string][];
};
type Fixture = {
  api_origin: string;
  ui_origin: string;
  web_origin: string;
  request_timeout_ms: number;
  login: string;
  password: string;
  recruiter_token: string;
  recruiter_user_id: string;
  candidate_create: Record<string, unknown>;
  candidate: Candidate;
  positions: [Position, Position];
  unbound_position: Position;
  operator_directory: string;
  archived_company: { id: string; revision: number; name: string };
  archived_position: {
    id: string;
    revision: number;
    title: string;
    company_id: string;
  };
  archived_candidate: Candidate;
};
const fixtureName = process.env["PHASE12_UI_FIXTURE"];
const output = process.env["PHASE12_UI_OUTPUT"];
if (!fixtureName || !output)
  throw new Error("EXPLICIT_PHASE12_UI_FIXTURE_REQUIRED");
const fixture = JSON.parse(readFileSync(fixtureName, "utf8")) as Fixture;
type PublicBinding = {
  web_origin: string;
  public_api_origin: string;
  workspace_id: string;
  server_status: number;
  observed_host: string;
  observed_port: number;
  owned_listener_count: number;
};
const publicBindingFile = process.env["PHASE12_PUBLIC_WEB_BINDING"];
const publicBinding =
  process.env["PHASE12_PUBLIC_WEB"] === "1"
    ? publicBindingFile
      ? (JSON.parse(readFileSync(publicBindingFile, "utf8")) as PublicBinding)
      : (() => {
          throw new Error("ADMITTED_PUBLIC_WORKSPACE_BINDING_REQUIRED");
        })()
    : null;
const privateOutput = output;
const sessions = new WeakMap<
  Page,
  { token: string; id: string; userId: string }
>();

async function api<T>(
  endpoint: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(fixture.api_origin + endpoint, {
    method,
    headers: {
      Authorization: `Bearer ${fixture.recruiter_token}`,
      "Idempotency-Key": randomUUID(),
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(fixture.request_timeout_ms),
  });
  expect(response.status, "actual authenticated API setup or readback").toBe(
    method === "GET" ? 200 : 201,
  );
  return (await response.json()) as T;
}

async function operator<T>(
  action: string,
  values: Record<string, unknown> = {},
): Promise<T> {
  const id = randomUUID();
  const pending = path.join(fixture.operator_directory, `${id}.pending.json`);
  const request = path.join(fixture.operator_directory, `${id}.request.json`);
  const response = path.join(fixture.operator_directory, `${id}.response.json`);
  writeFileSync(pending, JSON.stringify({ id, action, ...values }), {
    flag: "wx",
  });
  renameSync(pending, request);
  await expect.poll(() => existsSync(response)).toBe(true);
  const result = JSON.parse(readFileSync(response, "utf8")) as {
    ok: boolean;
    result: T;
  };
  expect(result.ok, "owned operator executed its actual bounded action").toBe(
    true,
  );
  return result.result;
}

function report(name: string, value: unknown): void {
  privateRecord(`browser-readback-${name}.json`, value);
}

function privateRecord(name: string, value: unknown): void {
  writeFileSync(
    path.join(privateOutput, name),
    JSON.stringify(value, null, 2),
    { flag: "wx" },
  );
}

async function candidate(): Promise<Candidate> {
  const created = await api<{ candidate: Candidate }>(
    "/staff/v1/candidates",
    "POST",
    {
      ...fixture.candidate_create,
      display_name: `SYNTHETIC UI ${randomUUID()}`,
      email: `${randomUUID()}@synthetic.example.invalid`,
    },
  );
  return created.candidate;
}

async function navigate(page: Page, route: string): Promise<void> {
  await page.evaluate((next) => {
    location.hash = next;
  }, route);
}

async function login(page: Page, id = fixture.candidate.id): Promise<void> {
  const account = await operator<{ login: string; user_id: string }>(
    "browser-user",
  );
  await page.goto(`${fixture.ui_origin}/#candidates/${id}`);
  await page.getByLabel("Tên đăng nhập", { exact: true }).fill(account.login);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(fixture.password);
  const authenticated = page.waitForResponse(
    (response) =>
      response.url() === `${fixture.api_origin}/auth/v1/login` &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  const response = await authenticated;
  expect(response.status()).toBe(200);
  const session = (await response.json()) as {
    token: string;
    identity: { session_id: string; user_id: string };
  };
  expect(session.identity.user_id).toBe(account.user_id);
  sessions.set(page, {
    token: session.token,
    id: session.identity.session_id,
    userId: account.user_id,
  });
  // Tokens remain in the private fixture and are used only to close actual test sessions.
  writeFileSync(
    path.join(privateOutput, `browser-session-${randomUUID()}.json`),
    JSON.stringify(session),
    { flag: "wx" },
  );
  await navigate(page, `candidates/${id}`);
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên", exact: true }),
  ).toBeVisible();
}

test.afterEach(async ({ page }) => {
  const session = sessions.get(page);
  if (session) {
    await fetch(fixture.api_origin + "/auth/v1/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${session.token}` },
      signal: AbortSignal.timeout(fixture.request_timeout_ms),
    });
    sessions.delete(page);
  }
});

const area = (page: Page) =>
  page.getByRole("region", { name: "Ứng tuyển của ứng viên", exact: true });
const detail = (page: Page) =>
  area(page).getByRole("region", { name: "Chi tiết ứng tuyển", exact: true });

async function choose(
  page: Page,
  dialog: Locator,
  label: string,
  option: string,
): Promise<void> {
  await dialog.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(page.getByRole("listbox", { includeHidden: true })).toHaveCount(
    0,
  );
  await expect(
    dialog.getByRole("combobox", { name: label, exact: true }),
  ).toBeFocused();
}

async function createDialog(page: Page, position: Position): Promise<Locator> {
  await area(page)
    .getByRole("button", { name: "Đưa vào vị trí tuyển dụng", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Đưa ứng viên vào vị trí",
    exact: true,
  });
  await choose(page, dialog, "Công ty", position.company_name);
  await choose(page, dialog, "Vị trí tuyển dụng", position.title);
  return dialog;
}

async function applicationFocusReturned(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.textContent.trim()))
    .toMatch(
      /^(Vị trí đang ứng tuyển|Đưa vào vị trí tuyển dụng|Chuyển giai đoạn)$/,
    );
}

async function createApplication(
  page: Page,
  position: Position,
): Promise<Application> {
  const dialog = await createDialog(page, position);
  const saved = page.waitForResponse(
    (response) =>
      response.url() === fixture.api_origin + "/staff/v1/applications" &&
      response.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Đưa vào vị trí", exact: true })
    .click();
  const response = await saved;
  expect(response.status()).toBe(201);
  const value = (await response.json()) as { application: Application };
  expect(value.application.score).toBeNull();
  expect(value.application.jd_id).toBe(position.jd_id);
  expect(value.application.rubric_definition_id).toBe(
    position.rubric_definition_id,
  );
  await expect(dialog).toHaveCount(0);
  await applicationFocusReturned(page);
  return value.application;
}

async function selectApplication(
  page: Page,
  position: Position,
): Promise<void> {
  const button = area(page).getByRole("button", {
    name: `Chi tiết và lịch sử — ${position.title}`,
    exact: true,
  });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(
    detail(page).getByRole("heading", { name: position.title, exact: true }),
  ).toBeVisible();
}

async function stageDialog(page: Page, target: string): Promise<Locator> {
  await detail(page)
    .getByRole("button", { name: "Chuyển giai đoạn", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Chuyển giai đoạn",
    exact: true,
  });
  const choice = dialog.getByRole("radio", { name: target, exact: true });
  await choice.click();
  await expect(choice).toHaveAttribute("aria-checked", "true");
  return dialog;
}

async function move(
  page: Page,
  app: Application,
  target: string,
  reason?: string,
): Promise<Application> {
  const dialog = await stageDialog(page, target);
  if (reason) await dialog.getByLabel(/^Lý do/).fill(reason);
  const saved = page.waitForResponse(
    (response) =>
      response.url() ===
        `${fixture.api_origin}/staff/v1/applications/${app.id}/stage` &&
      response.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Xác nhận chuyển giai đoạn", exact: true })
    .click();
  const response = await saved;
  expect(response.status()).toBe(200);
  const result = (await response.json()) as { application: Application };
  await expect(dialog).toHaveCount(0);
  await applicationFocusReturned(page);
  return result.application;
}

test("fixture readiness uses real current backend and UI login", async ({
  page,
}) => {
  await login(page);
  const result = await api<{ items: Application[] }>(
    `/staff/v1/applications?candidate_id=${fixture.candidate.id}`,
  );
  expect(result.items).toEqual([]);
  expect(fixture.positions).toHaveLength(2);
  await expect(area(page)).toBeVisible();
  await expect(
    area(page).getByText(
      "Ứng viên chưa được đưa vào vị trí nào nên chưa chấm điểm được.",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  const before = await operator<Readback>("readback");
  expect(before.applications).toEqual([]);
  report("phase12-ui-fixture-readback", {
    application_count: 0,
    approved_position_count: fixture.positions.length,
  });
});

test("two applications keep independent pins histories and required stage reasons", async ({
  page,
}) => {
  const person = await candidate();
  await login(page, person.id);
  const [a, b] = fixture.positions;
  const dialog = await createDialog(page, a);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await applicationFocusReturned(page);
  expect(
    (await operator<Readback>("readback")).applications.filter(
      (item) => item.candidate_id === person.id,
    ),
  ).toEqual([]);
  const first = await createApplication(page, a);
  // Creation selects this row already. Reselecting must still show real detail/history.
  await selectApplication(page, a);
  await expect(
    detail(page).getByRole("heading", {
      name: "Lịch sử giai đoạn",
      exact: true,
    }),
  ).toBeVisible();
  const second = await createApplication(page, b);
  await selectApplication(page, a);
  const evaluating = await move(page, first, "Đang đánh giá");
  const reverse = await stageDialog(page, "Đã nhận");
  const confirm = reverse.getByRole("button", {
    name: "Xác nhận chuyển giai đoạn",
    exact: true,
  });
  await expect(confirm).toBeDisabled();
  await reverse.getByLabel(/^Lý do/).fill("   ");
  await expect(confirm).toBeDisabled();
  await reverse.getByLabel(/^Lý do/).fill("SYNTHETIC xác nhận lại nguồn");
  await confirm.click();
  await expect(reverse).toHaveCount(0);
  await selectApplication(page, b);
  const interview = await move(page, second, "Đang đánh giá");
  expect(interview.revision).toBe(2);
  const stored = await operator<Readback>("readback");
  const records = stored.applications.filter(
    (item) => item.candidate_id === person.id,
  );
  expect(records).toHaveLength(2);
  expect(records.find((item) => item.id === first.id)).toMatchObject({
    stage: "received",
    revision: 3,
  });
  expect(records.find((item) => item.id === second.id)).toMatchObject({
    stage: "evaluating",
    revision: 2,
  });
  const events = stored.events.filter((item) =>
    records.some((record) => record.id === item.application_id),
  );
  expect(
    events.filter((item) => item.application_id === first.id),
  ).toHaveLength(3);
  expect(
    events.filter((item) => item.application_id === second.id),
  ).toHaveLength(2);
  expect(
    events.every((item) => item.actor_id === sessions.get(page)?.userId),
  ).toBe(true);
  expect(evaluating.score).toBeNull();
  expect(interview.score).toBeNull();
  report("phase12-ui-independent-applications", {
    records: records.map(
      ({
        id,
        candidate_id,
        position_id,
        jd_id,
        rubric_definition_id,
        revision,
        stage,
      }) => ({
        id,
        candidate_id,
        position_id,
        jd_id,
        rubric_definition_id,
        revision,
        stage,
      }),
    ),
    events: events.map(({ application_id, revision, actor_id, to_stage }) => ({
      application_id,
      revision,
      actor_id,
      to_stage,
    })),
    api_scores_null: true,
    current_row_reselection_preserved_detail_and_history: true,
  });
});

test("response-only loss retries original key body once and blocks duplicate click and pending Esc", async ({
  page,
}) => {
  const person = await candidate();
  await login(page, person.id);
  let release!: () => void;
  let reached!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const committed = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const calls: { key: string | undefined; body: string | null }[] = [];
  await page.route(
    fixture.api_origin + "/staff/v1/applications",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      calls.push({
        key: route.request().headers()["idempotency-key"],
        body: route.request().postData(),
      });
      if (calls.length === 1) {
        const response = await route.fetch();
        expect(response.status()).toBe(201);
        reached();
        await barrier;
        await route.abort("failed");
      } else await route.continue();
    },
  );
  const dialog = await createDialog(page, fixture.positions[0]);
  await dialog
    .getByRole("button", { name: "Đưa vào vị trí", exact: true })
    .dblclick();
  await committed;
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  expect(calls).toHaveLength(1);
  const stored = await operator<Readback>("readback");
  expect(
    stored.applications.filter((item) => item.candidate_id === person.id),
  ).toHaveLength(1);
  release();
  const retry = dialog.getByRole("button", {
    name: "Thử lại thao tác",
    exact: true,
  });
  await expect(retry).toBeEnabled();
  await dialog
    .locator("form")
    .getByRole("button", { name: "Đóng", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await applicationFocusReturned(page);
  await navigate(page, `candidates/${fixture.candidate.id}`);
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên", exact: true }),
  ).toContainText(fixture.candidate.display_name);
  await navigate(page, `candidates/${person.id}`);
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên", exact: true }),
  ).toContainText(person.display_name);
  await area(page)
    .getByRole("button", { name: "Kiểm tra lại", exact: true })
    .click();
  await expect(
    area(page).getByRole("button", { name: "Kiểm tra lại", exact: true }),
  ).toHaveCount(0);
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
  expect(calls[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
  const final = await operator<Readback>("readback");
  const records = final.applications.filter(
    (item) => item.candidate_id === person.id,
  );
  expect(records).toHaveLength(1);
  const record = records[0];
  if (!record) throw new Error("COMMITTED_APPLICATION_REQUIRED");
  expect(
    final.events.filter((item) => item.application_id === record.id),
  ).toHaveLength(1);
  report("phase12-ui-response-loss", {
    calls,
    application_id: record.id,
    event_count: 1,
    closed_and_remounted: true,
    original_command_retained: true,
  });
});

test("real competing stage command produces conflict and explicit reload", async ({
  page,
}) => {
  const person = await candidate();
  await login(page, person.id);
  const app = await createApplication(page, fixture.positions[0]);
  await selectApplication(page, fixture.positions[0]);
  const dialog = await stageDialog(page, "Đang đánh giá");
  await operator("stage", {
    application_id: app.id,
    expected_revision: 1,
    target_stage: "evaluating",
  });
  const conflict = page.waitForResponse((response) =>
    response.url().endsWith(`/applications/${app.id}/stage`),
  );
  await dialog
    .getByRole("button", { name: "Xác nhận chuyển giai đoạn", exact: true })
    .click();
  expect((await conflict).status()).toBe(409);
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Tải lại", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const readback = await operator<Readback>("readback");
  expect(
    readback.applications.find((item) => item.id === app.id),
  ).toMatchObject({ revision: 2, stage: "evaluating" });
  expect(
    readback.events.filter((item) => item.application_id === app.id),
  ).toHaveLength(2);
  report("phase12-ui-real-conflict", {
    application_id: app.id,
    persisted_revision: 2,
    rejected_extra_events: 0,
  });
});

test("late real GET and mutation responses preserve newer selection", async ({
  page,
}) => {
  const person = await candidate();
  await login(page, person.id);
  const a = await createApplication(page, fixture.positions[0]);
  const b = await createApplication(page, fixture.positions[1]);
  await selectApplication(page, fixture.positions[1]);
  let release!: () => void;
  let reached!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const read = new Promise<void>((resolve) => {
    reached = resolve;
  });
  await page.route(
    `${fixture.api_origin}/staff/v1/applications/${a.id}`,
    async (route) => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      reached();
      await barrier;
      await route.fulfill({ response }).catch(() => undefined);
    },
  );
  await area(page)
    .getByRole("button", {
      name: `Chi tiết và lịch sử — ${fixture.positions[0].title}`,
      exact: true,
    })
    .click();
  await read;
  await selectApplication(page, fixture.positions[1]);
  release();
  await expect(
    detail(page).getByRole("heading", {
      name: fixture.positions[1].title,
      exact: true,
    }),
  ).toBeVisible();
  await page.unroute(`${fixture.api_origin}/staff/v1/applications/${a.id}`);
  await selectApplication(page, fixture.positions[0]);
  let releaseMutation!: () => void;
  let mutationReached!: () => void;
  const mutationGate = new Promise<void>((resolve) => {
    releaseMutation = resolve;
  });
  const mutationReady = new Promise<void>((resolve) => {
    mutationReached = resolve;
  });
  await page.route(
    `${fixture.api_origin}/staff/v1/applications/${a.id}/stage`,
    async (route) => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      mutationReached();
      await mutationGate;
      await route.fulfill({ response }).catch(() => undefined);
    },
  );
  const dialog = await stageDialog(page, "Đang đánh giá");
  await dialog
    .getByRole("button", { name: "Xác nhận chuyển giai đoạn", exact: true })
    .click();
  await mutationReady;
  await navigate(page, `candidates/${fixture.candidate.id}`);
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên", exact: true }),
  ).toContainText(fixture.candidate.display_name);
  releaseMutation();
  await expect(
    area(page).getByRole("button", {
      name: `Chi tiết và lịch sử — ${fixture.positions[0].title}`,
      exact: true,
    }),
  ).toHaveCount(0);
  const stored = await operator<Readback>("readback");
  expect(stored.applications.find((item) => item.id === a.id)).toMatchObject({
    stage: "evaluating",
    revision: 2,
  });
  expect(stored.applications.find((item) => item.id === b.id)).toMatchObject({
    stage: "received",
    revision: 1,
  });
  report("phase12-ui-late-responses", {
    old_application_id: a.id,
    sibling_revision: 1,
    old_committed_revision: 2,
  });
});

test("actual session revocation clears protected candidate and application data", async ({
  page,
}) => {
  const person = await candidate();
  await login(page, person.id);
  await createApplication(page, fixture.positions[0]);
  const session = sessions.get(page);
  if (!session) throw new Error("ACTUAL_BROWSER_SESSION_REQUIRED");
  await operator("revoke", { session_id: session.id });
  // The normal session recheck may clear the page before another click is possible.
  await expect(page.getByLabel("Tên đăng nhập", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("article", { name: "Chi tiết ứng viên", exact: true }),
  ).toHaveCount(0);
  await expect(area(page)).toHaveCount(0);
  await expect(page.getByLabel("Tên đăng nhập", { exact: true })).toBeVisible();
  await expect(
    page.getByText(person.display_name, { exact: true }),
  ).toHaveCount(0);
  report("phase12-ui-revocation", {
    protected_candidate_cleared: true,
    protected_applications_cleared: true,
  });
});

test("real binding refusal is safe and owned API outage recovers without writes", async ({
  page,
}) => {
  const person = await candidate();
  await login(page, person.id);
  const position = fixture.positions[0];
  const saved = await createApplication(page, position);
  const success = area(page).getByText(
    `Đã đưa vào vị trí ${position.title}. Bấm Chấm điểm để bắt đầu.`,
    {
      exact: true,
    },
  );
  await expect(success).toBeVisible();
  const before = await operator<Readback>("readback");
  const applications = before.applications.filter(
    (record) => record.candidate_id === person.id,
  );
  const events = before.events.filter(
    (event) => event.application_id === saved.id,
  );
  const receipts = before.receipts.filter((receipt) => receipt[2] === saved.id);
  expect(applications).toMatchObject([
    {
      id: saved.id,
      position_id: position.position_id,
      jd_id: position.jd_id,
      rubric_definition_id: position.rubric_definition_id,
      revision: 1,
      stage: "received",
    },
  ]);
  expect(events).toMatchObject([{ revision: 1, to_stage: "received" }]);
  expect(receipts).toHaveLength(1);
  // A position without an approved rubric cannot be chosen, so nothing is sent.
  await area(page)
    .getByRole("button", { name: "Đưa vào vị trí tuyển dụng", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Đưa ứng viên vào vị trí",
    exact: true,
  });
  await choose(page, dialog, "Công ty", fixture.unbound_position.company_name);
  await dialog
    .getByRole("combobox", { name: "Vị trí tuyển dụng", exact: true })
    .click();
  await expect(
    page.getByRole("option", {
      name: `${fixture.unbound_position.title} (chưa có bộ tiêu chí đã duyệt)`,
      exact: true,
    }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(
    dialog.getByRole("button", { name: "Đưa vào vị trí", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await applicationFocusReturned(page);
  // Nothing was sent, so the earlier success line may still show; the outage below clears it.
  expect(await operator<Readback>("readback")).toEqual(before);
  await operator("pause-api");
  try {
    await expect(
      page.getByText("Chưa xác nhận được quyền hiện tại", { exact: true }),
    ).toBeVisible();
    await expect(area(page)).toHaveCount(0);
    expect(await operator<Readback>("readback")).toEqual(before);
  } finally {
    await operator("resume-api");
  }
  // The normal access recheck reloads the protected workspace after recovery.
  await expect(
    area(page).getByRole("button", {
      name: `Chi tiết và lịch sử — ${position.title}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(success).toHaveCount(0);
  const after = await operator<Readback>("readback");
  expect(after).toEqual(before);
  report("phase12-ui-refusal-outage", {
    unready_position_disabled: true,
    application_count: after.applications.filter(
      (record) => record.candidate_id === person.id,
    ).length,
    preserved_application_id: saved.id,
    preserved_revision: saved.revision,
    preserved_history_count: events.length,
    preserved_receipt_count: receipts.length,
    stale_success_cleared: true,
    side_effects: 0,
  });
});

test("company position and candidate restore use actual persisted lifecycle and history", async ({
  page,
}) => {
  await login(page);
  await navigate(page, `companies/${fixture.archived_company.id}`);
  await page
    .getByRole("button", { name: "Khôi phục công ty", exact: true })
    .click();
  const companyDialog = page.getByRole("dialog", {
    name: "Khôi phục công ty",
    exact: true,
  });
  await companyDialog
    .getByRole("button", { name: "Xác nhận khôi phục công ty", exact: true })
    .click();
  await expect(companyDialog).toHaveCount(0);
  const afterCompany = await operator<Readback>("readback");
  expect(
    afterCompany.lifecycle.company.find(
      (row) => row[0] === fixture.archived_company.id,
    ),
  ).toEqual([
    fixture.archived_company.id,
    fixture.archived_company.revision + 1,
    null,
  ]);
  expect(
    afterCompany.lifecycle.position.find(
      (row) => row[0] === fixture.archived_position.id,
    )?.[3],
  ).not.toBeNull();
  await expect(
    page.getByText(/vị trí.*lưu trữ|lưu trữ.*vị trí/i).first(),
  ).toBeVisible();
  await navigate(page, `positions/${fixture.archived_company.id}`);
  await page
    .getByRole("checkbox", { name: "Gồm vị trí đã lưu trữ", exact: true })
    .check();
  await page
    .getByRole("button")
    .filter({
      has: page.getByText(fixture.archived_position.title, { exact: true }),
    })
    .click();
  await page
    .getByRole("button", { name: "Khôi phục vị trí", exact: true })
    .click();
  const positionDialog = page.getByRole("dialog", {
    name: "Khôi phục vị trí",
    exact: true,
  });
  await positionDialog
    .getByRole("button", { name: "Xác nhận khôi phục vị trí", exact: true })
    .click();
  await expect(positionDialog).toHaveCount(0);
  await navigate(page, `candidates/${fixture.archived_candidate.id}`);
  await page
    .getByRole("button", { name: "Đưa lại vào danh sách", exact: true })
    .click();
  await page
    .getByLabel("Lý do (không bắt buộc)", { exact: true })
    .fill("SYNTHETIC khôi phục được xác nhận");
  const candidateBefore = await operator<Readback>("readback");
  privateRecord("candidate-restore-before.json", candidateBefore);
  const candidateSaved = page.waitForResponse(
    (response) =>
      response.url() ===
        `${fixture.api_origin}/staff/v1/candidates/${fixture.archived_candidate.id}/restore` &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Đưa lại vào danh sách", exact: true })
    .click();
  const candidateHttp = await candidateSaved;
  expect(candidateHttp.status()).toBe(200);
  const candidateResponse =
    (await candidateHttp.json()) as components["schemas"]["CandidateRestoreResult"];
  privateRecord("candidate-restore-response.json", candidateResponse);
  expect(candidateResponse.candidate.id).toBe(fixture.archived_candidate.id);
  expect(candidateResponse.candidate.revision).toBe(3);
  expect(candidateResponse.candidate.archived_at).toBeNull();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText(/Đã đưa lại vào danh sách\./).first(),
  ).toBeVisible();
  const final = await operator<Readback>("readback");
  privateRecord("candidate-restore-after.json", final);
  expect(
    final.lifecycle.position.find(
      (row) => row[0] === fixture.archived_position.id,
    ),
  ).toEqual([
    fixture.archived_position.id,
    fixture.archived_company.id,
    fixture.archived_position.revision + 1,
    null,
  ]);
  expect(
    final.lifecycle.candidate_profile_v2.find(
      (row) => row[0] === fixture.archived_candidate.id,
    ),
  ).toEqual([
    fixture.archived_candidate.id,
    fixture.archived_candidate.revision + 1,
    null,
  ]);
  for (const [action, id] of [
    ["company.restore", fixture.archived_company.id],
    ["position.restore", fixture.archived_position.id],
  ]) {
    expect(
      final.audits.filter((row) => row[1] === action && row[2] === id),
    ).toHaveLength(1);
  }
  const candidateHistory = final.candidate_changes.filter(
    (row) => row[0] === fixture.archived_candidate.id,
  );
  expect(candidateHistory.map((row) => row[1])).toEqual([1, 2, 3]);
  expect(candidateHistory[2]).toEqual([
    fixture.archived_candidate.id,
    3,
    "restore",
    sessions.get(page)?.userId,
  ]);
  report("phase12-ui-candidate-restore", {
    http_status: candidateHttp.status(),
    candidate_id: candidateResponse.candidate.id,
    response_revision: candidateResponse.candidate.revision,
    response_archived_at: candidateResponse.candidate.archived_at,
    response_summary: candidateResponse.restore,
    before: candidateBefore.lifecycle.candidate_profile_v2.find(
      (row) => row[0] === fixture.archived_candidate.id,
    ),
    after: final.lifecycle.candidate_profile_v2.find(
      (row) => row[0] === fixture.archived_candidate.id,
    ),
    history: candidateHistory,
    actor_user_id: sessions.get(page)?.userId,
    actor_role: "recruiter",
  });
  report("phase12-ui-restores", {
    lifecycle: final.lifecycle,
    audit: final.audits,
    candidate_history: candidateHistory,
  });
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
]) {
  test(`actual public unavailable shell remains readable at ${String(viewport.width)}x${String(viewport.height)}`, async ({
    page,
  }) => {
    test.skip(
      process.env["PHASE12_PUBLIC_WEB"] !== "1",
      "Development run omitted the owned Next workspace",
    );
    if (!publicBinding)
      throw new Error("ADMITTED_PUBLIC_WORKSPACE_BINDING_REQUIRED");
    expect(publicBinding.server_status).toBe(200);
    expect(publicBinding.owned_listener_count).toBeGreaterThan(0);
    expect(new URL(publicBinding.web_origin).origin).toBe(
      publicBinding.web_origin,
    );
    const apiRequests: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (
        url.origin === publicBinding.public_api_origin ||
        url.origin === fixture.api_origin ||
        /^\/(api\/status|staff\/|auth\/|public\/)/.test(url.pathname)
      )
        apiRequests.push(url.origin + url.pathname);
    });
    await page.setViewportSize(viewport);
    await page.goto(publicBinding.web_origin);
    expect(new URL(page.url()).origin).toBe(publicBinding.web_origin);
    await expect(
      page.getByText("Chưa tiếp nhận hồ sơ", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Danh sách vị trí và biểu mẫu ứng tuyển chưa khả dụng.", {
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: "Đến nội dung chính", exact: true }),
    ).toBeFocused();
    expect(apiRequests).toEqual([]);
    report(`phase12-public-${String(viewport.width)}`, {
      viewport,
      observed_public_origin: publicBinding.web_origin,
      workspace_id: publicBinding.workspace_id,
      api_request_count: apiRequests.length,
      public_intake: "unavailable",
      synthetic_successes: 0,
    });
  });
}
