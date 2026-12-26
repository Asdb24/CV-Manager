import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import type {
  QuickPositionMountOptions,
  QuickPositionProbe,
} from "./quick-position.fixture";
import type {
  Company,
  CompanyPage,
} from "../../packages/api-client/src/company";
import type {
  Bounds,
  JD,
  JobSource,
  Position,
  PositionPage,
} from "../../packages/api-client/src/position";

// Mounts the real PositionWorkspace + QuickPositionDialog (tests/ui/quick-position.fixture.tsx),
// bundled here via Vite, with all API responses answered by page.route. Zero server/DB/private.json.
const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, ".local/ui-quick-position/bundle");
const ORIGIN = "http://127.0.0.1:65531";

const COMPANY_CONSTRAINTS: CompanyPage["constraints"] = {
  duplicate_limit: 5,
  email_characters: 200,
  location_characters: 200,
  max_page_size: 100,
  name_characters: 200,
  page_size: 20,
  phone_characters: 50,
  search_characters: 100,
  version: "1",
};

const POSITION_CONSTRAINTS: PositionPage["constraints"] = {
  jd_content_characters: 20_000,
  jd_source_characters: 200,
  max_page_size: 100,
  page_size: 20,
  rubric_text_characters: 4000,
  search_characters: 100,
  title_characters: 200,
  version: "1",
};

const RUBRIC_BOUNDS: Bounds = {
  criteria_limit: 20,
  source_limit: 32,
  interval_limit: 12,
  text_characters: 4000,
  decimal_characters: 64,
  page_size: 20,
  max_page_size: 100,
};

function makeCompany(
  id: string,
  name: string,
  officeLocation: string | null = "Hà Nội",
): Company {
  return {
    id,
    name,
    office_location: officeLocation,
    contact_email: null,
    contact_phone: null,
    recruiter_owner_id: null,
    archived_at: null,
    revision: 1,
  };
}

function makePosition(
  id: string,
  companyId: string,
  title: string,
  currentJdId: string | null = null,
  revision = 1,
): Position {
  return {
    id,
    company_id: companyId,
    title,
    current_jd_id: currentJdId,
    archived_at: null,
    revision,
    readiness: {
      ai_execution: "unavailable",
      authored_requirements: currentJdId ? "approved" : "absent",
      rating_contract: "ordinal-1-5-unknown-v1",
      recommendation_policy_id: null,
      rubric_binding: "unbound",
      rubric_id: null,
      total_out_of_5: null,
    },
  };
}

type RecordedRequest = {
  method: string;
  pathname: string;
  search: string;
  idempotencyKey: string;
  body: unknown;
};

type BackendHooks = {
  seed?: {
    positions?: Record<string, Position[]>;
    jds?: Record<string, JD[]>;
    rubrics?: Record<string, unknown[]>;
  };
  onListCompanies?: (
    route: Route,
    request: RecordedRequest,
    proceed: () => Promise<void>,
  ) => Promise<void>;
  onGetCompany?: (
    route: Route,
    request: RecordedRequest,
    proceed: () => Promise<void>,
  ) => Promise<void>;
  onArchivePosition?: (
    route: Route,
    request: RecordedRequest,
    proceed: () => Promise<void>,
  ) => Promise<void>;
  onCreatePosition?: (
    route: Route,
    request: RecordedRequest,
    proceed: () => Promise<void>,
  ) => Promise<void>;
  onCreateJd?: (
    route: Route,
    request: RecordedRequest,
    proceed: () => Promise<void>,
  ) => Promise<void>;
  onCreateSource?: (
    route: Route,
    request: RecordedRequest,
    proceed: () => Promise<void>,
  ) => Promise<void>;
};

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

function createSyntheticBackend(hooks: BackendHooks = {}) {
  const page1Companies: Company[] = [
    makeCompany("comp-alpha", "Công ty Mẫu Alpha", "Hà Nội"),
    makeCompany("comp-beta", "Công ty Mẫu Beta", "TP.HCM"),
  ];
  const page2Companies: Company[] = [
    makeCompany("comp-gamma", "Công ty Gamma Phân Trang", "Đà Nẵng"),
  ];
  const createdCompanies: Company[] = [];

  const positions = new Map<string, Position[]>([
    [
      "comp-alpha",
      [makePosition("pos-alpha-1", "comp-alpha", "Vị trí hiện có Alpha")],
    ],
    [
      "comp-beta",
      [makePosition("pos-beta-1", "comp-beta", "Vị trí hiện có Công ty Beta")],
    ],
    ["comp-gamma", []],
  ]);
  const jds = new Map<string, JD[]>();
  const sources = new Map<string, JobSource[]>();
  const rubrics = new Map<string, unknown[]>();
  if (hooks.seed?.positions) {
    for (const [companyId, items] of Object.entries(hooks.seed.positions)) {
      positions.set(companyId, items);
    }
  }
  if (hooks.seed?.jds) {
    for (const [positionId, items] of Object.entries(hooks.seed.jds)) {
      jds.set(positionId, items);
    }
  }
  if (hooks.seed?.rubrics) {
    for (const [positionId, items] of Object.entries(hooks.seed.rubrics)) {
      rubrics.set(positionId, items);
    }
  }
  const seen: RecordedRequest[] = [];
  let companySeq = 0;
  let positionSeq = 0;
  let jdSeq = 0;
  let sourceSeq = 0;

  function allCompanies(): Company[] {
    return [...page1Companies, ...page2Companies, ...createdCompanies];
  }

  // GET /staff/v1/companies (supports q search and after=page-2 pagination)
  async function listCompanies(route: Route) {
    const url = new URL(route.request().url());
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const after = url.searchParams.get("after");
    if (q !== "") {
      const matched = allCompanies().filter((item) =>
        item.name.toLowerCase().includes(q),
      );
      await json(route, 200, {
        items: matched,
        limit: 20,
        next_after: null,
        constraints: COMPANY_CONSTRAINTS,
      });
      return;
    }
    if (after === "page-2") {
      await json(route, 200, {
        items: [...page2Companies, ...createdCompanies],
        limit: 20,
        next_after: null,
        constraints: COMPANY_CONSTRAINTS,
      });
      return;
    }
    await json(route, 200, {
      items: page1Companies,
      limit: 20,
      next_after: "page-2",
      constraints: COMPANY_CONSTRAINTS,
    });
  }

  async function handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) {
      await route.abort();
      return;
    }
    if (url.pathname === "/") {
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="vi"><body><div id="root"></div></body></html>',
      });
      return;
    }

    const rawBody = request.postData();
    const entry: RecordedRequest = {
      method: request.method(),
      pathname: url.pathname,
      search: url.search,
      idempotencyKey: request.headers()["idempotency-key"] ?? "",
      body: rawBody ? (JSON.parse(rawBody) as unknown) : null,
    };
    seen.push(entry);

    // GET /staff/v1/companies (supports q search and after=page-2 pagination)
    if (entry.method === "GET" && entry.pathname === "/staff/v1/companies") {
      if (hooks.onListCompanies) {
        await hooks.onListCompanies(route, entry, () => listCompanies(route));
        return;
      }
      await listCompanies(route);
      return;
    }

    // POST /staff/v1/companies
    if (entry.method === "POST" && entry.pathname === "/staff/v1/companies") {
      companySeq += 1;
      const body = entry.body as {
        name: string;
        office_location?: string | null;
      };
      const company = makeCompany(
        `comp-new-${String(companySeq)}`,
        body.name,
        body.office_location ?? null,
      );
      createdCompanies.push(company);
      positions.set(company.id, []);
      await json(route, 201, { company, replayed: false });
      return;
    }

    // GET /staff/v1/companies/:companyId
    const companyDetailMatch = /^\/staff\/v1\/companies\/([^/]+)$/u.exec(
      entry.pathname,
    );
    if (entry.method === "GET" && companyDetailMatch?.[1]) {
      const proceed = async () => {
        const target = allCompanies().find(
          (item) => item.id === companyDetailMatch[1],
        );
        if (target) {
          await json(route, 200, target);
          return;
        }
        await json(route, 404, {
          code: "NOT_FOUND",
          message: "Không tìm thấy.",
        });
      };
      if (hooks.onGetCompany) {
        await hooks.onGetCompany(route, entry, proceed);
        return;
      }
      await proceed();
      return;
    }

    // GET /staff/v1/companies/:companyId/positions
    const positionsListMatch =
      /^\/staff\/v1\/companies\/([^/]+)\/positions$/u.exec(entry.pathname);
    if (entry.method === "GET" && positionsListMatch?.[1]) {
      const items = positions.get(positionsListMatch[1]) ?? [];
      await json(route, 200, {
        items,
        limit: 20,
        next_after: null,
        constraints: POSITION_CONSTRAINTS,
      });
      return;
    }

    // POST /staff/v1/companies/:companyId/positions
    if (entry.method === "POST" && positionsListMatch?.[1]) {
      const companyId = positionsListMatch[1];
      const proceed = async () => {
        positionSeq += 1;
        const body = entry.body as { title: string };
        const created = makePosition(
          `pos-new-${String(positionSeq)}`,
          companyId,
          body.title,
          null,
          1,
        );
        const existing = positions.get(companyId) ?? [];
        positions.set(companyId, [created, ...existing]);
        await json(route, 201, { position: created, replayed: false });
      };
      if (hooks.onCreatePosition) {
        await hooks.onCreatePosition(route, entry, proceed);
        return;
      }
      await proceed();
      return;
    }

    // GET / POST /staff/v1/companies/:companyId/positions/:positionId
    const positionDetailMatch =
      /^\/staff\/v1\/companies\/([^/]+)\/positions\/([^/]+)$/u.exec(
        entry.pathname,
      );
    if (positionDetailMatch?.[1] && positionDetailMatch[2]) {
      const companyId = positionDetailMatch[1];
      const positionId = positionDetailMatch[2];
      const list = positions.get(companyId) ?? [];
      const found = list.find((item) => item.id === positionId);
      if (entry.method === "GET") {
        if (found) {
          await json(route, 200, found);
          return;
        }
        await json(route, 404, {
          code: "NOT_FOUND",
          message: "Không tìm thấy.",
        });
        return;
      }
      if (entry.method === "POST") {
        if (!found) {
          await json(route, 404, {
            code: "NOT_FOUND",
            message: "Không tìm thấy.",
          });
          return;
        }
        const body = entry.body as {
          expected_revision: number;
          title: string;
        };
        if (body.expected_revision !== found.revision) {
          await json(route, 409, {
            code: "POSITION_REVISION_CONFLICT",
            message: "Vị trí đã thay đổi.",
          });
          return;
        }
        const renamed: Position = {
          ...found,
          title: body.title,
          revision: found.revision + 1,
        };
        positions.set(
          companyId,
          list.map((item) => (item.id === positionId ? renamed : item)),
        );
        await json(route, 200, { position: renamed, replayed: false });
        return;
      }
    }

    // POST /staff/v1/companies/:companyId/positions/:positionId/archive
    const archiveMatch =
      /^\/staff\/v1\/companies\/([^/]+)\/positions\/([^/]+)\/archive$/u.exec(
        entry.pathname,
      );
    if (entry.method === "POST" && archiveMatch?.[1] && archiveMatch[2]) {
      const companyId = archiveMatch[1];
      const positionId = archiveMatch[2];
      const proceed = async () => {
        const list = positions.get(companyId) ?? [];
        const found = list.find((item) => item.id === positionId);
        if (!found) {
          await json(route, 404, {
            code: "NOT_FOUND",
            message: "Không tìm thấy.",
          });
          return;
        }
        const archivedPosition: Position = {
          ...found,
          archived_at: "2026-12-16T00:00:00Z",
          revision: found.revision + 1,
        };
        positions.set(
          companyId,
          list.map((item) =>
            item.id === positionId ? archivedPosition : item,
          ),
        );
        await json(route, 200, { position: archivedPosition, replayed: false });
      };
      if (hooks.onArchivePosition) {
        await hooks.onArchivePosition(route, entry, proceed);
        return;
      }
      await proceed();
      return;
    }

    // GET / POST /staff/v1/companies/:companyId/positions/:positionId/jd-versions
    const jdMatch =
      /^\/staff\/v1\/companies\/([^/]+)\/positions\/([^/]+)\/jd-versions$/u.exec(
        entry.pathname,
      );
    if (jdMatch?.[1] && jdMatch[2]) {
      const companyId = jdMatch[1];
      const positionId = jdMatch[2];
      if (entry.method === "GET") {
        await json(route, 200, {
          items: jds.get(positionId) ?? [],
          next_after_version: null,
        });
        return;
      }
      if (entry.method === "POST") {
        const proceed = async () => {
          jdSeq += 1;
          const body = entry.body as {
            content: string;
            source: string;
            reference_date: string | null;
            status: "approved" | "draft";
          };
          const history = jds.get(positionId) ?? [];
          const nextVersion = history.length + 1;
          const savedJd: JD = {
            id: `jd-new-${String(jdSeq)}`,
            position_id: positionId,
            version: nextVersion,
            content: body.content,
            content_digest: "0".repeat(64),
            definition_digest: null,
            author_id: "00000000-0000-4000-8000-000000000003",
            created_at: "2026-12-16T00:00:00Z",
            source: body.source,
            status: body.status,
            approved_by:
              body.status === "approved"
                ? "00000000-0000-4000-8000-000000000003"
                : null,
            reference_date: body.reference_date,
            previous_jd_id: history[0]?.id ?? null,
          };
          jds.set(positionId, [savedJd, ...history]);

          const companyPositions = positions.get(companyId) ?? [];
          const existingPos = companyPositions.find(
            (item) => item.id === positionId,
          );
          const updatedPos: Position = existingPos
            ? {
                ...existingPos,
                current_jd_id: savedJd.id,
                revision: existingPos.revision + 1,
                readiness: {
                  ...existingPos.readiness,
                  authored_requirements: body.status,
                },
              }
            : makePosition(positionId, companyId, "Vị trí", savedJd.id, 2);
          positions.set(
            companyId,
            companyPositions.map((item) =>
              item.id === positionId ? updatedPos : item,
            ),
          );

          await json(route, 201, {
            jd: savedJd,
            position: updatedPos,
            replayed: false,
          });
        };
        if (hooks.onCreateJd) {
          await hooks.onCreateJd(route, entry, proceed);
          return;
        }
        await proceed();
        return;
      }
    }

    // GET / POST /staff/v1/companies/:companyId/positions/:positionId/job-source-versions
    const sourceMatch =
      /^\/staff\/v1\/companies\/([^/]+)\/positions\/([^/]+)\/job-source-versions$/u.exec(
        entry.pathname,
      );
    if (sourceMatch?.[1] && sourceMatch[2]) {
      const companyId = sourceMatch[1];
      const positionId = sourceMatch[2];
      if (entry.method === "GET") {
        await json(route, 200, {
          items: sources.get(positionId) ?? [],
          next_after_version: null,
        });
        return;
      }
      if (entry.method === "POST") {
        const proceed = async () => {
          const body = entry.body as {
            expected_revision?: number;
            previous_id: string | null;
            title: string;
            content: string;
            provenance: string;
            license: string;
            status: "approved" | "draft";
          };
          const companyPositions = positions.get(companyId) ?? [];
          const existingPos = companyPositions.find(
            (item) => item.id === positionId,
          );
          if (
            existingPos &&
            body.expected_revision !== undefined &&
            body.expected_revision !== existingPos.revision
          ) {
            await json(route, 409, {
              code: "POSITION_REVISION_CONFLICT",
              message: "Vị trí đã thay đổi.",
            });
            return;
          }
          sourceSeq += 1;
          const history = sources.get(positionId) ?? [];
          const nextVersion = history.length + 1;
          const savedSource: JobSource = {
            id: `src-new-${String(sourceSeq)}`,
            position_id: positionId,
            version: nextVersion,
            previous_id: body.previous_id,
            title: body.title,
            content: body.content,
            provenance: body.provenance,
            license: body.license,
            status: body.status,
            author_id: "00000000-0000-4000-8000-000000000003",
            approved_by:
              body.status === "approved"
                ? "00000000-0000-4000-8000-000000000003"
                : null,
            created_at: "2026-12-16T00:00:00Z",
            definition_digest: "0".repeat(64),
          };
          sources.set(positionId, [savedSource, ...history]);

          const nextRevision = (existingPos?.revision ?? 1) + 1;
          if (existingPos) {
            positions.set(
              companyId,
              companyPositions.map((item) =>
                item.id === positionId
                  ? { ...item, revision: nextRevision }
                  : item,
              ),
            );
          }

          await json(route, 201, {
            source: savedSource,
            position_revision: nextRevision,
            replayed: false,
          });
        };
        if (hooks.onCreateSource) {
          await hooks.onCreateSource(route, entry, proceed);
          return;
        }
        await proceed();
        return;
      }
    }

    // Rubric definitions
    const rubricMatch =
      /^\/staff\/v1\/companies\/([^/]+)\/positions\/([^/]+)\/rubric-definitions$/u.exec(
        entry.pathname,
      );
    if (entry.method === "GET" && rubricMatch?.[2]) {
      await json(route, 200, {
        items: rubrics.get(rubricMatch[2]) ?? [],
        next_after_version: null,
        bounds: RUBRIC_BOUNDS,
      });
      return;
    }

    // Applications / screening / reports endpoints (reference detail tabs)
    if (
      entry.method === "GET" &&
      entry.pathname === "/staff/v1/reports/applications"
    ) {
      await json(route, 200, {
        items: [],
        limit: 20,
        sort: "total_desc",
        as_of: "2026-12-16T00:00:00Z",
        next_after: null,
        constraints: { page_size: 20, max_page_size: 200 },
      });
      return;
    }
    if (
      entry.method === "GET" &&
      (/\/applications$/u.test(entry.pathname) ||
        entry.pathname.startsWith("/staff/v1/screening-runs"))
    ) {
      await json(route, 200, { items: [], next_after: null });
      return;
    }

    await json(route, 404, { code: "NOT_FOUND", message: "SYNTHETIC" });
  }

  return { seen, handle };
}

test.beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: "warn",
    root,
    plugins: [react()],
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      __CLIENT_CONFIGURATION__: JSON.stringify({
        api_origin: ORIGIN,
        desktop_origin: ORIGIN,
        web_origin: ORIGIN,
        request_timeout_ms: 5_000,
        profile: "test",
        company_ui: { session_recheck_ms: 1_000 },
        instance_id: "00000000-0000-4000-8000-000000000001",
      }),
    },
    build: {
      outDir: out,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: path.join(root, "tests/ui/quick-position.fixture.tsx"),
        formats: ["iife"],
        name: "quickPositionFixture",
        fileName: () => "fixture.js",
      },
    },
  });
});

async function mountWorkspace(
  page: Page,
  options: QuickPositionMountOptions,
  hooks: BackendHooks = {},
) {
  const backend = createSyntheticBackend(hooks);
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  await page.route("**/*", (route) => backend.handle(route));
  await page.goto(`${ORIGIN}/`);
  await page.addScriptTag({ path: path.join(out, "fixture.js") });
  for (const css of readdirSync(out).filter((name) => name.endsWith(".css"))) {
    await page.addStyleTag({ path: path.join(out, css) });
  }
  await page.evaluate((mountOpts) => {
    const probe: QuickPositionProbe = window.quickPositionProbe;
    probe.mount(mountOpts);
  }, options);
  return { backend, errors };
}

// Case 1: Permissions + company search (empty disables submit) + pagination + selection preserved on clear
const COMPANY_NAMES: Record<string, string> = {
  "comp-alpha": "Công ty Mẫu Alpha",
  "comp-beta": "Công ty Mẫu Beta",
  "comp-gamma": "Công ty Gamma Phân Trang",
};

/** The company the merged combobox shows; "" means nothing chosen. */
async function expectCompany(select: Locator, id: string) {
  await expect(select).toHaveValue(id === "" ? "" : (COMPANY_NAMES[id] ?? id));
}

async function pickCompany(select: Locator, id: string) {
  await select.click();
  const list = select.page().getByRole("listbox");
  await expect(list).toBeVisible();
  await list
    .getByRole("option", { name: COMPANY_NAMES[id] ?? id, exact: true })
    .click();
}

/** Whether the open list offers a company; the list is closed again. */
async function expectOffered(select: Locator, id: string, count: number) {
  await select.click();
  const list = select.page().getByRole("listbox");
  await expect(list).toBeVisible();
  await expect(
    list.getByRole("option", { name: COMPANY_NAMES[id] ?? id, exact: true }),
  ).toHaveCount(count);
  await select.page().keyboard.press("Escape");
  await expect(list).toHaveCount(0);
}

/** The text of the position's current JD. */
function currentJd(page: Page) {
  return page
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Mô tả công việc hiện tại" }),
    })
    .locator("p")
    .first();
}

/** A position just created opens at its next step: the assistant's box, button in view. */
async function expectAssistantFocused(page: Page): Promise<void> {
  await expect(
    page
      .getByRole("region", { name: "Trợ lý soạn bộ tiêu chí", exact: true })
      .getByRole("textbox"),
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Để AI soạn", exact: true }),
  ).toBeInViewport({ ratio: 1 });
}

test("case 1: permissions gating, merged company combobox search, pagination, and clearing search preserves selection", async ({
  page,
}) => {
  const { errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write"],
    role: "recruiter",
  });
  expect(existsSync(path.join(out, "fixture.js"))).toBe(true);

  // Non-admin recruiter with position.write ONLY opens dialog and does NOT see "+ Thêm công ty mới"
  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "+ Thêm công ty mới", exact: true }),
  ).toHaveCount(0);

  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expectCompany(companySelect, "comp-alpha");

  // Search with zero matches disables submit and announces result count
  await companySelect.fill("Không tồn tại");
  await expect(
    dialog.getByText("Không tìm thấy công ty phù hợp", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("status")).toHaveText(
    "Không tìm thấy công ty nào.",
  );
  const submitButton = dialog.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  await expect(submitButton).toHaveAttribute("aria-disabled", "true");

  // Clear search -> page 1 opens with "Tải thêm" (next_after)
  await dialog
    .getByRole("button", { name: "Xóa từ khóa", exact: true })
    .click();
  await expect(companySelect).toBeVisible();
  const loadMoreButton = dialog.getByRole("button", {
    name: "Tải thêm",
    exact: true,
  });
  await expect(loadMoreButton).toBeVisible();
  await loadMoreButton.click();
  await expect(loadMoreButton).toHaveCount(0);
  await expectOffered(companySelect, "comp-gamma", 1);

  // Search for Gamma, then pick comp-gamma -> clears search and keeps comp-gamma selected
  await companySelect.fill("Gamma");
  await expect(dialog.getByRole("status")).toHaveText("Tìm thấy 1 công ty.");
  await pickCompany(companySelect, "comp-gamma");
  await expectCompany(companySelect, "comp-gamma");

  // Granting company.write reveals "+ Thêm công ty mới"
  await page.evaluate(() => {
    window.quickPositionProbe.setPermissions([
      "position.read",
      "position.write",
      "company.write",
    ]);
  });
  await expect(
    dialog.getByRole("button", { name: "+ Thêm công ty mới", exact: true }),
  ).toBeVisible();

  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Read-only user (position.read only) does NOT see "Tạo vị trí"
  await page.evaluate(() => {
    window.quickPositionProbe.setPermissions(["position.read"]);
  });
  await expect(trigger).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Tạo vị trí", exact: true }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Case 2: 4-step create company + position + approved JD + approved source in one flow
test("case 2: 4-step create company + position + approved JD + approved source opens Tiêu chí with AI assistant prefilled", async ({
  page,
}) => {
  const { backend, errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write", "company.write"],
    role: "recruiter",
  });

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expect(dialog).toBeVisible();

  await dialog
    .getByRole("button", { name: "+ Thêm công ty mới", exact: true })
    .click();
  await dialog
    .getByRole("textbox", { name: "Tên công ty", exact: true })
    .fill("Công ty Toàn Trình");
  await dialog
    .getByRole("textbox", { name: "Văn phòng / địa điểm", exact: true })
    .fill("Hà Nội");
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Kỹ sư Backend Cao Cấp");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("Thiết kế API Python và tối ưu PostgreSQL.");
  await expect(
    dialog.getByRole("textbox", { name: "Quyền sử dụng JD", exact: true }),
  ).toHaveValue(
    "Khách hàng cung cấp mô tả công việc này để tuyển dụng; dùng nội bộ để soạn tiêu chí và chấm hồ sơ.",
  );

  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Hash switched to the newly created company and opened the new position on Tiêu chí
  await expect(page).toHaveURL(/#positions\/comp-new-1$/u);
  const heading = page
    .getByRole("article")
    .getByRole("heading", { name: "Kỹ sư Backend Cao Cấp", exact: true });
  await expect(heading).toBeVisible();
  await expectAssistantFocused(page);
  await expect(
    page.getByRole("tab", { name: "Tiêu chí", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  const assistant = page.getByRole("region", {
    name: "Trợ lý soạn bộ tiêu chí",
  });
  await expect(assistant).toBeVisible();
  await expect(assistant.getByRole("textbox")).toHaveValue(
    "Soạn bộ tiêu chí theo mô tả công việc.",
  );
  await expect(
    assistant.getByRole("button", { name: "Để AI soạn", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Đã tạo vị trí, duyệt mô tả công việc và ghi làm nguồn.", {
      exact: true,
    }),
  ).toBeVisible();

  await page.getByRole("tab", { name: "Mô tả", exact: true }).click();
  await expect(currentJd(page)).toHaveText(
    "Thiết kế API Python và tối ưu PostgreSQL.",
  );

  // Verify exact 4 POST payloads and 4 distinct Idempotency-Keys
  const posts = backend.seen.filter((req) => req.method === "POST");
  expect(posts).toHaveLength(4);
  expect(posts[0]?.pathname).toBe("/staff/v1/companies");
  expect(posts[0]?.body).toEqual({
    name: "Công ty Toàn Trình",
    office_location: "Hà Nội",
  });
  expect(posts[1]?.pathname).toBe("/staff/v1/companies/comp-new-1/positions");
  expect(posts[1]?.body).toEqual({ title: "Kỹ sư Backend Cao Cấp" });
  expect(posts[2]?.pathname).toBe(
    "/staff/v1/companies/comp-new-1/positions/pos-new-1/jd-versions",
  );
  expect(posts[2]?.body).toEqual({
    expected_revision: 1,
    previous_jd_id: null,
    content: "Thiết kế API Python và tối ưu PostgreSQL.",
    source: "Nhân viên nhập trực tiếp",
    reference_date: null,
    status: "approved",
  });
  expect(posts[3]?.pathname).toBe(
    "/staff/v1/companies/comp-new-1/positions/pos-new-1/job-source-versions",
  );
  expect(posts[3]?.body).toEqual({
    expected_revision: 2,
    previous_id: null,
    title: "JD bản 1",
    content:
      "Yêu cầu tuyển dụng trong mô tả công việc (JD) bản 1 đã duyệt của vị trí này. Toàn văn xem ở thẻ Mô tả.",
    provenance: "Nhân viên nhập trực tiếp",
    license:
      "Khách hàng cung cấp mô tả công việc này để tuyển dụng; dùng nội bộ để soạn tiêu chí và chấm hồ sơ.",
    status: "approved",
  });
  const postKeys = posts.map((req) => req.idempotencyKey);
  expect(postKeys.every((k) => k.length > 0)).toBe(true);
  expect(new Set(postKeys).size).toBe(4);
  expect(errors).toEqual([]);
});

// Case 3: JD 503 failure -> exact retry reuses identical Idempotency-Key -> editing JD rotates ONLY step 3 key
test("case 3: JD 503 retry reuses identical Idempotency-Key without duplicate company/position and editing JD rotates only step 3 key", async ({
  page,
}) => {
  let jdAttempts = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write", "company.write"],
      role: "recruiter",
    },
    {
      onCreateJd: async (route, _request, proceed) => {
        jdAttempts += 1;
        if (jdAttempts <= 2) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm thời quá tải khi lưu JD.",
          });
          return;
        }
        await proceed();
      },
    },
  );

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("button", { name: "+ Thêm công ty mới", exact: true })
    .click();
  await dialog
    .getByRole("textbox", { name: "Tên công ty", exact: true })
    .fill("Công ty Khôi Phục JD");
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Kỹ sư QA Tự Động");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("Nội dung JD ban đầu.");

  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();

  // Attempt 1 failed at JD step; company and position are locked
  await expect(
    dialog.getByText("Đã tạo vị trí, nhưng chưa lưu được mô tả công việc", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true }),
  ).toBeDisabled();
  const retryButton = dialog.getByRole("button", {
    name: "Thử lại lưu JD",
    exact: true,
  });
  await expect(retryButton).toBeVisible();

  // Attempt 2: exact retry without changing JD -> MUST reuse identical Idempotency-Key
  await retryButton.click();
  await expect(
    dialog.getByText("Máy chủ tạm thời quá tải khi lưu JD.", { exact: true }),
  ).toBeVisible();

  const companyPostsAfterRetry = backend.seen.filter(
    (req) => req.method === "POST" && req.pathname === "/staff/v1/companies",
  );
  const positionPostsAfterRetry = backend.seen.filter(
    (req) =>
      req.method === "POST" &&
      /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
  );
  const jdPostsAfterRetry = backend.seen.filter(
    (req) => req.method === "POST" && /\/jd-versions$/u.test(req.pathname),
  );
  expect(companyPostsAfterRetry).toHaveLength(1);
  expect(positionPostsAfterRetry).toHaveLength(1);
  expect(jdPostsAfterRetry).toHaveLength(2);
  expect(jdPostsAfterRetry[0]?.idempotencyKey).not.toBe("");
  expect(jdPostsAfterRetry[1]?.idempotencyKey).toBe(
    jdPostsAfterRetry[0]?.idempotencyKey,
  );

  // Attempt 3: edit JD content before retry -> rotates ONLY step 3 Idempotency-Key (still 1 company, 1 position)
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("Nội dung JD đã chỉnh sửa để thử lại.");
  await retryButton.click();
  await expect(dialog).toHaveCount(0);

  const companyPostsFinal = backend.seen.filter(
    (req) => req.method === "POST" && req.pathname === "/staff/v1/companies",
  );
  const positionPostsFinal = backend.seen.filter(
    (req) =>
      req.method === "POST" &&
      /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
  );
  const jdPostsFinal = backend.seen.filter(
    (req) => req.method === "POST" && /\/jd-versions$/u.test(req.pathname),
  );
  expect(companyPostsFinal).toHaveLength(1);
  expect(positionPostsFinal).toHaveLength(1);
  expect(jdPostsFinal).toHaveLength(3);
  expect(jdPostsFinal[2]?.idempotencyKey).not.toBe(
    jdPostsFinal[0]?.idempotencyKey,
  );

  await page.getByRole("tab", { name: "Mô tả", exact: true }).click();
  await expect(currentJd(page)).toHaveText(
    "Nội dung JD đã chỉnh sửa để thử lại.",
  );
  expect(errors).toEqual([]);
});

// Case 5 + #8 + #10: Focus management (Escape restores trigger, Enter submit keeps focus on submit during pending,
// and <details> reliably re-opens and focuses date input on 2nd invalid referenceDate attempt)
test("case 5 + #8 + #10: Escape restores focus, Enter submit retains focus on submit during pending, and <details> re-opens on 2nd invalid date", async ({
  page,
}) => {
  const gate = {
    release: () => {
      /* populated when POST /positions starts */
    },
  };
  let positionPostStarted: (() => void) | null = null;
  const positionInFlight = new Promise<void>((resolve) => {
    positionPostStarted = resolve;
  });

  const { errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreatePosition: async (_route, _request, proceed) => {
        positionPostStarted?.();
        await new Promise<void>((resolve) => {
          gate.release = resolve;
        });
        await proceed();
      },
    },
  );

  // Part A: First Escape closes the company dropdown, second Escape closes the dialog and restores focus to trigger
  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  await expect(trigger).toBeVisible();
  await trigger.focus();
  await trigger.click();

  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expect(dialog).toBeVisible();
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await companySelect.click();
  await expect(dialog.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("listbox")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Part B: Nâng cao opens native date input with plain hint
  await trigger.click();
  await expect(dialog).toBeVisible();
  const titleInput = dialog.getByRole("textbox", {
    name: "Tên vị trí tuyển dụng",
    exact: true,
  });
  await titleInput.fill("Vị trí kiểm tra Focus và Details");

  const details = dialog
    .locator("details")
    .filter({ has: page.locator("summary", { hasText: "Nâng cao" }) });
  const summary = details.locator("summary");
  const refDateInput = dialog.getByLabel("Tính số năm kinh nghiệm đến ngày", {
    exact: true,
  });

  await summary.click();
  await expect(details).toHaveAttribute("open", "");
  await expect(refDateInput).toHaveAttribute("type", "date");
  await expect(
    dialog.getByText("Để trống nếu không cần.", { exact: true }),
  ).toBeVisible();
  await refDateInput.fill("2026-12-13");
  await expect(refDateInput).toHaveValue("2026-12-13");

  // Part C (#8 + Case 5): Clear date, press Enter in title input -> focus stays on submit button (NOT BODY) during pending
  await refDateInput.fill("");
  await titleInput.focus();
  await titleInput.press("Enter");
  await positionInFlight;

  const pendingSubmit = dialog.locator('button[type="submit"]');
  await expect(pendingSubmit).toHaveAttribute("aria-disabled", "true");
  await expect(pendingSubmit).toBeFocused();
  const activeTagWhilePending = await page.evaluate(
    () => document.activeElement?.tagName ?? "",
  );
  expect(activeTagWhilePending).toBe("BUTTON");

  // Release POST -> dialog closes and focus moves cleanly to selected position heading
  gate.release();
  await expect(dialog).toHaveCount(0);

  const heading = page.getByRole("article").getByRole("heading", {
    name: "Vị trí kiểm tra Focus và Details",
    exact: true,
  });
  await expect(heading).toBeVisible();
  // Without a JD the next step is the description, so its box has the focus.
  await expect(
    page.getByRole("tab", { name: "Mô tả", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("textbox", { name: "Nội dung JD", exact: true }),
  ).toBeFocused();
  const activeTagAfterCreate = await page.evaluate(
    () => document.activeElement?.tagName ?? "",
  );
  expect(activeTagAfterCreate).not.toBe("BODY");
  expect(errors).toEqual([]);
});

// New #1 [LỚN]: Same-company dirty draft protection
test("new #1: declining confirm on same-company quick-create preserves dirty draft and shows 'Mở vị trí vừa tạo'", async ({
  page,
}) => {
  const { errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write"],
    role: "recruiter",
  });

  // Make the workspace dirty by typing an unsaved JD draft on a selected position
  await page.getByRole("button", { name: /Vị trí hiện có Alpha/u }).click();
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Vị trí hiện có Alpha", exact: true }),
  ).toBeVisible();
  const draftJdInput = page.getByRole("textbox", {
    name: "Nội dung JD",
    exact: true,
  });
  await draftJdInput.fill("Bản nháp JD chưa lưu");

  const confirmMessages: string[] = [];
  let acceptConfirm = false;
  page.on("dialog", async (browserDialog) => {
    confirmMessages.push(browserDialog.message());
    if (acceptConfirm) {
      await browserDialog.accept();
    } else {
      await browserDialog.dismiss();
    }
  });

  // Create a new position in the SAME company (comp-alpha)
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí mới cùng công ty");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // User declined window.confirm -> unsaved draft stays intact and "Mở vị trí vừa tạo" appears
  expect(confirmMessages).toHaveLength(1);
  expect(confirmMessages[0]).toContain("chưa lưu");
  await expect(draftJdInput).toHaveValue("Bản nháp JD chưa lưu");
  const openCreatedButton = page.getByRole("button", {
    name: "Mở vị trí vừa tạo",
    exact: true,
  });
  await expect(openCreatedButton).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Vị trí mới cùng công ty/u }),
  ).toBeVisible();

  // When user is ready and accepts confirm, clicking "Mở vị trí vừa tạo" switches cleanly
  acceptConfirm = true;
  await openCreatedButton.click();
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Vị trí mới cùng công ty", exact: true }),
  ).toBeVisible();
  await expect(openCreatedButton).toHaveCount(0);
  expect(errors).toEqual([]);
});

// New #3 [LỚN]: Cross-company handoff dirty draft protection
test("new #3: cross-company handoff preserves restored dirty draft in target company and shows 'Mở vị trí vừa tạo'", async ({
  page,
}) => {
  const { errors } = await mountWorkspace(page, {
    companyId: "comp-beta",
    permissions: ["position.read", "position.write"],
    role: "recruiter",
  });

  // Seed a genuine dirty draft in draftStore for comp-beta by selecting pos-beta-1 and editing JD content
  await page
    .getByRole("button", { name: /Vị trí hiện có Công ty Beta/u })
    .click();
  await expect(
    page.getByRole("article").getByRole("heading", {
      name: "Vị trí hiện có Công ty Beta",
      exact: true,
    }),
  ).toBeVisible();
  const workspaceJdTextarea = page.getByRole("textbox", {
    name: "Nội dung JD",
    exact: true,
  });
  await workspaceJdTextarea.fill("Bản nháp JD chưa lưu riêng của Công ty Beta");

  // Navigate away to comp-alpha (unmounting comp-beta while draftStore retains comp-beta's dirty draft)
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  await expect(page).toHaveURL(/#positions\/comp-alpha$/u);
  await expect(
    page.getByRole("button", { name: /Vị trí hiện có Alpha/u }),
  ).toBeVisible();

  // From comp-alpha, create a position targeting comp-beta
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expect(dialog).toBeVisible();
  await pickCompany(
    dialog.getByRole("combobox", { name: "Công ty khách hàng", exact: true }),
    "comp-beta",
  );
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí mới gửi sang Beta");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD mới gửi sang Công ty Beta.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Remounted comp-beta preserves pos-beta-1 selection & dirty JD draft instead of overwriting or attaching to new position
  await expect(page).toHaveURL(/#positions\/comp-beta$/u);
  await expect(
    page.getByRole("article").getByRole("heading", {
      name: "Vị trí hiện có Công ty Beta",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Nội dung JD", exact: true }),
  ).toHaveValue("Bản nháp JD chưa lưu riêng của Công ty Beta");

  const openCreatedButton = page.getByRole("button", {
    name: "Mở vị trí vừa tạo",
    exact: true,
  });
  await expect(openCreatedButton).toBeVisible();

  // Accepting confirm on "Mở vị trí vừa tạo" switches cleanly to the newly created position
  page.on("dialog", async (browserDialog) => {
    await browserDialog.accept();
  });
  await openCreatedButton.click();
  await expect(
    page.getByRole("article").getByRole("heading", {
      name: "Vị trí mới gửi sang Beta",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Mô tả", exact: true }).click();
  await expect(currentJd(page)).toHaveText("JD mới gửi sang Công ty Beta.");
  await page.getByRole("button", { name: "Sửa JD", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Nội dung JD", exact: true }),
  ).toHaveValue("JD mới gửi sang Công ty Beta.");
  await page.getByText("JD đã lưu và lịch sử", { exact: true }).click();
  await expect(
    page.getByText("JD mới gửi sang Công ty Beta.", { exact: true }).first(),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

// The handoff obeys choose(): an unconfirmed archive on the selected position keeps that
// selection, and the created position waits behind a focusable "Mở vị trí vừa tạo".
test("handoff waits while an archive on the selected position is unconfirmed", async ({
  page,
}) => {
  let archiveAttempts = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-beta",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onArchivePosition: async (route, _request, proceed) => {
        archiveAttempts += 1;
        if (archiveAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ chưa xác nhận lưu trữ vị trí.",
          });
          return;
        }
        await proceed();
      },
    },
  );

  // Archive pos-beta-1; the 503 leaves the command unconfirmed (uncertain).
  await page
    .getByRole("button", { name: /Vị trí hiện có Công ty Beta/u })
    .click();
  const currentHeading = page.getByRole("article").getByRole("heading", {
    name: "Vị trí hiện có Công ty Beta",
    exact: true,
  });
  await expect(currentHeading).toBeVisible();
  await page
    .getByRole("button", { name: "Lưu trữ vị trí", exact: true })
    .click();
  const archiveDialog = page.getByRole("dialog", {
    name: "Lưu trữ vị trí",
    exact: true,
  });
  await archiveDialog
    .getByRole("button", { name: "Xác nhận lưu trữ vị trí", exact: true })
    .click();
  await expect(
    archiveDialog.getByText("Máy chủ chưa xác nhận lưu trữ vị trí.", {
      exact: true,
    }),
  ).toBeVisible();
  await archiveDialog
    .getByRole("button", { name: "Giữ vị trí hoạt động", exact: true })
    .click();
  await expect(archiveDialog).toHaveCount(0);
  const recheck = page.getByRole("button", {
    name: "Kiểm tra lại thao tác",
    exact: true,
  });
  await expect(recheck).toBeVisible();

  // Leave for comp-alpha and create a position in comp-beta from there.
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  await expect(
    page.getByRole("button", { name: /Vị trí hiện có Alpha/u }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await pickCompany(
    dialog.getByRole("combobox", { name: "Công ty khách hàng", exact: true }),
    "comp-beta",
  );
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí chờ thao tác Beta");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Back in comp-beta the pending archive still owns the selection.
  await expect(page).toHaveURL(/#positions\/comp-beta$/u);
  await expect(currentHeading).toBeVisible();
  await expect(recheck).toBeVisible();
  const openCreated = page.getByRole("button", {
    name: "Mở vị trí vừa tạo",
    exact: true,
  });
  await expect(openCreated).toHaveAttribute("aria-disabled", "true");
  await expect(openCreated).not.toHaveAttribute("disabled");
  const pendingHint = page.getByText(
    "Mở được vị trí này sau khi thao tác đang chờ đã được xác nhận.",
    { exact: true },
  );
  await expect(pendingHint).toBeVisible();
  await openCreated.focus();
  await expect(openCreated).toBeFocused();
  await openCreated.click({ force: true });
  await expect(currentHeading).toBeVisible();

  // Confirming the archive releases the selection; the created position then opens.
  await recheck.click();
  await expect(recheck).toHaveCount(0);
  await expect(pendingHint).toHaveCount(0);
  await expect(openCreated).not.toHaveAttribute("aria-disabled", "true");
  await openCreated.click();
  await expect(
    page.getByRole("article").getByRole("heading", {
      name: "Vị trí chờ thao tác Beta",
      exact: true,
    }),
  ).toBeVisible();

  const archivePosts = backend.seen.filter(
    (req) => req.method === "POST" && /\/archive$/u.test(req.pathname),
  );
  expect(archivePosts).toHaveLength(2);
  expect(archivePosts[1]?.idempotencyKey).toBe(archivePosts[0]?.idempotencyKey);
  expect(archivePosts[0]?.pathname).toContain("/positions/pos-beta-1/archive");
  expect(errors).toEqual([]);
});

// Once the company step is locked the dialog neither reloads the company list nor
// waits on it: a failing list does not hold back the remaining JD step.
test("locked company step skips the company list and keeps submit available", async ({
  page,
}) => {
  let failCompanyList = false;
  let jdAttempts = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onListCompanies: async (route, _request, proceed) => {
        if (failCompanyList) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Danh sách công ty tạm thời không tải được.",
          });
          return;
        }
        await proceed();
      },
      onCreateJd: async (route, _request, proceed) => {
        jdAttempts += 1;
        if (jdAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm thời quá tải khi lưu JD.",
          });
          return;
        }
        await proceed();
      },
    },
  );
  const companyListReads = () =>
    backend.seen.filter(
      (req) => req.method === "GET" && req.pathname === "/staff/v1/companies",
    ).length;

  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expectCompany(
    dialog.getByRole("combobox", { name: "Công ty khách hàng", exact: true }),
    "comp-alpha",
  );
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí giữ công ty Alpha");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD cho vị trí giữ công ty Alpha.");
  const readsBeforeLock = companyListReads();
  failCompanyList = true;
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(
    dialog.getByText("Đã tạo vị trí, nhưng chưa lưu được mô tả công việc", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(dialog.getByText("Đã xác nhận", { exact: true })).toBeVisible();

  // Close keeping progress, then reopen on the locked checkpoint.
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Vẫn đóng và giữ tiến trình", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await trigger.click();
  await expect(dialog).toBeVisible();
  const resume = dialog.getByRole("button", {
    name: "Tiếp tục lưu JD",
    exact: true,
  });
  await expect(resume).toBeVisible();
  await expect(resume).not.toHaveAttribute("aria-disabled", "true");
  await expect(
    dialog.getByText("Danh sách công ty tạm thời không tải được.", {
      exact: true,
    }),
  ).toHaveCount(0);
  expect(companyListReads()).toBe(readsBeforeLock);

  await resume.click();
  await expect(dialog).toHaveCount(0);
  expect(companyListReads()).toBe(readsBeforeLock);
  expect(jdAttempts).toBe(2);
  expect(errors).toEqual([]);
});

// A save in flight locks the selection too, but it is not an unconfirmed command: the
// deferred notice (a live region) must not announce the "waiting for confirmation" hint.
test("a save in flight disables the deferred open without the confirmation hint", async ({
  page,
}) => {
  let jdPosts = 0;
  const gate = {
    release: () => {
      /* populated when the held POST /jd-versions starts */
    },
  };
  let heldPostStarted: (() => void) | null = null;
  const heldPostInFlight = new Promise<void>((resolve) => {
    heldPostStarted = resolve;
  });
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateJd: async (_route, _request, proceed) => {
        jdPosts += 1;
        heldPostStarted?.();
        await new Promise<void>((resolve) => {
          gate.release = resolve;
        });
        await proceed();
      },
    },
  );
  page.on("dialog", async (browserDialog) => {
    await browserDialog.dismiss();
  });

  await page.getByRole("button", { name: /Vị trí hiện có Alpha/u }).click();
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Vị trí hiện có Alpha", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Nội dung JD", exact: true })
    .fill("Bản nháp JD đang lưu");
  await page.locator('[data-fold="jd-advanced"]').click();
  await page
    .getByRole("textbox", { name: "Nguồn JD", exact: true })
    .fill("Nhân viên nhập");
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí chờ bản nháp lưu");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const openCreated = page.getByRole("button", {
    name: "Mở vị trí vừa tạo",
    exact: true,
  });
  const pendingHint = page.getByText(
    "Mở được vị trí này sau khi thao tác đang chờ đã được xác nhận.",
    { exact: true },
  );
  await expect(openCreated).not.toHaveAttribute("aria-disabled", "true");
  await expect(pendingHint).toHaveCount(0);

  // Save the JD draft; while its POST is held the workspace is busy.
  await page.getByRole("button", { name: "Lưu nháp JD", exact: true }).click();
  await heldPostInFlight;
  await expect(openCreated).toHaveAttribute("aria-disabled", "true");
  await expect(pendingHint).toHaveCount(0);

  // Once the save is acknowledged the created position can be opened again.
  gate.release();
  await expect(openCreated).not.toHaveAttribute("aria-disabled", "true");
  await expect(pendingHint).toHaveCount(0);
  expect(jdPosts).toBe(1);
  expect(
    backend.seen.filter(
      (req) =>
        req.method === "POST" &&
        /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
    ),
  ).toHaveLength(1);
  expect(errors).toEqual([]);
});

// "Bắt đầu lại từ đầu" on a reopened, locked checkpoint reopens the company step: the
// list is read once, the default company is picked again, submit is available, and
// focus stays in the dialog on its heading instead of falling to the page.
test("starting over from a locked checkpoint reloads the company list once and keeps focus", async ({
  page,
}) => {
  let jdAttempts = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateJd: async (route, _request, proceed) => {
        jdAttempts += 1;
        if (jdAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm thời quá tải khi lưu JD.",
          });
          return;
        }
        await proceed();
      },
    },
  );
  const companyListReads = () =>
    backend.seen.filter(
      (req) => req.method === "GET" && req.pathname === "/staff/v1/companies",
    ).length;

  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expectCompany(companySelect, "comp-alpha");
  const positionTitle = dialog.getByRole("textbox", {
    name: "Tên vị trí tuyển dụng",
    exact: true,
  });
  await positionTitle.fill("Vị trí bắt đầu lại");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD cho vị trí bắt đầu lại.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(
    dialog.getByText("Đã tạo vị trí, nhưng chưa lưu được mô tả công việc", {
      exact: true,
    }),
  ).toBeVisible();

  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Vẫn đóng và giữ tiến trình", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await trigger.click();
  await expect(
    dialog.getByRole("button", { name: "Tiếp tục lưu JD", exact: true }),
  ).toBeVisible();
  const readsBeforeReset = companyListReads();

  const startOver = dialog.getByRole("button", {
    name: "Bắt đầu lại từ đầu",
    exact: true,
  });
  await startOver.focus();
  await page.keyboard.press("Enter");

  await expect(
    dialog.getByRole("heading", { name: "Tạo vị trí", exact: true }),
  ).toBeFocused();
  await expect(startOver).toHaveCount(0);
  await expectCompany(companySelect, "comp-alpha");
  await expect(positionTitle).toHaveValue("");
  const submit = dialog.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  await expect(submit).toBeVisible();
  await expect(submit).not.toHaveAttribute("aria-disabled", "true");
  await expect(dialog.getByText("Đã xác nhận", { exact: true })).toHaveCount(0);
  expect(companyListReads()).toBe(readsBeforeReset + 1);
  expect(errors).toEqual([]);
});

// "Vẫn đóng và giữ tiến trình" must survive leaving the company: the workspace
// unmounts, and coming back resumes with the same step keys and the typed JD.
test("kept progress survives leaving the company and resumes with the same keys and JD", async ({
  page,
}) => {
  let jdAttempts = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateJd: async (route, _request, proceed) => {
        jdAttempts += 1;
        if (jdAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm thời quá tải khi lưu JD.",
          });
          return;
        }
        await proceed();
      },
    },
  );
  const jdText = "JD giữ lại khi rời sang công ty khác.";
  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expectCompany(
    dialog.getByRole("combobox", { name: "Công ty khách hàng", exact: true }),
    "comp-alpha",
  );
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí giữ tiến trình");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill(jdText);
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(
    dialog.getByText("Đã tạo vị trí, nhưng chưa lưu được mô tả công việc", {
      exact: true,
    }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Vẫn đóng và giữ tiến trình", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const keptNotice = page.getByText("Đang giữ tiến trình tạo vị trí", {
    exact: true,
  });
  await expect(keptNotice).toBeVisible();

  // Leave for another company (the workspace unmounts), then come back.
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-beta");
  });
  await expect(
    page.getByText("Vị trí hiện có Công ty Beta").first(),
  ).toBeVisible();
  await expect(keptNotice).toHaveCount(0);
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  await expect(keptNotice).toBeVisible();

  await page
    .getByRole("button", { name: "Tiếp tục tạo vị trí", exact: true })
    .click();
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    }),
  ).toHaveValue(jdText);
  await expect(
    dialog.getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true }),
  ).toHaveValue("Vị trí giữ tiến trình");
  await expect(dialog.getByText("Đã xác nhận", { exact: true })).toBeVisible();
  await dialog
    .getByRole("button", { name: "Tiếp tục lưu JD", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(keptNotice).toHaveCount(0);

  const positionPosts = backend.seen.filter(
    (req) =>
      req.method === "POST" &&
      /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
  );
  const jdPosts = backend.seen.filter(
    (req) => req.method === "POST" && /\/jd-versions$/u.test(req.pathname),
  );
  expect(positionPosts).toHaveLength(1);
  expect(jdPosts).toHaveLength(2);
  expect(jdPosts[0]?.idempotencyKey).not.toBe("");
  expect(jdPosts[1]?.idempotencyKey).toBe(jdPosts[0]?.idempotencyKey);
  expect(jdPosts[1]?.pathname).toBe(jdPosts[0]?.pathname);
  expect((jdPosts[1]?.body as { content?: string } | null)?.content).toBe(
    jdText,
  );
  await page.getByRole("tab", { name: "Mô tả", exact: true }).click();
  await expect(currentJd(page)).toHaveText(jdText);
  expect(errors).toEqual([]);
});

// A new company does not need the company list: reopening a new-company draft
// while the list fails keeps submit available and offers the retry.
test("a failed company list blocks only choosing an existing company, with a retry in both modes", async ({
  page,
}) => {
  let failCompanyList = false;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write", "company.write"],
      role: "recruiter",
    },
    {
      onListCompanies: async (route, _request, proceed) => {
        if (failCompanyList) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Danh sách công ty tạm thời không tải được.",
          });
          return;
        }
        await proceed();
      },
    },
  );
  const companyListReads = () =>
    backend.seen.filter(
      (req) => req.method === "GET" && req.pathname === "/staff/v1/companies",
    ).length;
  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const companyName = dialog.getByRole("textbox", {
    name: "Tên công ty",
    exact: true,
  });
  const retry = dialog.getByRole("button", {
    name: "Thử lại tải công ty",
    exact: true,
  });
  const submit = dialog.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  const newModeNotice = dialog.getByText(
    "Chưa tải được danh sách công ty có sẵn",
    { exact: true },
  );

  const status = dialog.locator('.sr-only[role="status"]');

  // Existing company mode: the failure disables submit and offers its retry.
  failCompanyList = true;
  await trigger.click();
  await expect(retry).toBeVisible();
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await expect(status).not.toHaveText("");

  // A retry that fails again keeps focus on the retry and reads the failure again.
  const readsBeforeFirstRetry = companyListReads();
  await retry.click();
  await expect.poll(companyListReads).toBe(readsBeforeFirstRetry + 1);
  await expect(status).not.toHaveText("Đang tải danh sách công ty...");
  await expect(status).not.toHaveText("");
  await expect(retry).toBeFocused();

  // Switching to a new company keeps the failure reported, with the retry, and submit open.
  await dialog
    .getByRole("button", { name: "+ Thêm công ty mới", exact: true })
    .click();
  await expect(companyName).toBeVisible();
  await expect(newModeNotice).toBeVisible();
  await expect(retry).toBeVisible();
  await expect(submit).not.toHaveAttribute("aria-disabled", "true");
  await companyName.fill("Công ty Danh Sách Lỗi");
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí công ty mới");

  // Close the draft and reopen it: still new-company mode while the list fails.
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const readsBeforeReopen = companyListReads();
  await trigger.click();
  await expect(companyName).toHaveValue("Công ty Danh Sách Lỗi");
  await expect(newModeNotice).toBeVisible();
  expect(companyListReads()).toBeGreaterThan(readsBeforeReopen);
  await expect(submit).not.toHaveAttribute("aria-disabled", "true");
  const readsBeforeRetry = companyListReads();
  await retry.click();
  await expect.poll(companyListReads).toBe(readsBeforeRetry + 1);
  await expect(newModeNotice).toBeVisible();
  await expect(retry).toBeFocused();
  await expect(status).not.toHaveText("");

  // Once the list loads again, existing companies can be chosen as before; the
  // notice leaves and focus moves to the company name, not to the page.
  failCompanyList = false;
  await retry.click();
  await expect(newModeNotice).toHaveCount(0);
  await expect(companyName).toBeFocused();
  await dialog
    .getByRole("button", { name: "Chọn công ty có sẵn", exact: true })
    .click();
  await expect(
    dialog.getByRole("combobox", { name: "Công ty khách hàng", exact: true }),
  ).toBeVisible();
  await expect(submit).not.toHaveAttribute("aria-disabled", "true");
  await dialog
    .getByRole("button", { name: "+ Thêm công ty mới", exact: true })
    .click();
  await expect(companyName).toHaveValue("Công ty Danh Sách Lỗi");

  // Creating the new company works while the list is failing again: reopening
  // reads the list, which fails, before submitting.
  failCompanyList = true;
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const readsBeforeFailingReopen = companyListReads();
  await trigger.click();
  await expect.poll(companyListReads).toBeGreaterThan(readsBeforeFailingReopen);
  await expect(newModeNotice).toBeVisible();
  await expect(companyName).toHaveValue("Công ty Danh Sách Lỗi");
  await expect(submit).not.toHaveAttribute("aria-disabled", "true");
  await submit.click();
  await expect(dialog).toHaveCount(0);
  const companyPosts = backend.seen.filter(
    (req) => req.method === "POST" && req.pathname === "/staff/v1/companies",
  );
  expect(companyPosts).toHaveLength(1);
  expect((companyPosts[0]?.body as { name?: string } | null)?.name).toBe(
    "Công ty Danh Sách Lỗi",
  );
  expect(errors).toEqual([]);
});

// The dialog opened from the kept-progress notice gives focus back to a control:
// the notice's button while progress is kept, the main trigger after a reset.
// A JD step that can no longer succeed offers only opening the position or
// starting over.
test("resuming from the kept-progress notice returns focus, and a stale JD step offers starting over", async ({
  page,
}) => {
  let jdAttempts = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateJd: async (route) => {
        jdAttempts += 1;
        if (jdAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm thời quá tải khi lưu JD.",
          });
          return;
        }
        await json(route, 409, {
          code: "POSITION_ARCHIVED",
          message:
            "Vị trí hoặc công ty đã được lưu trữ; không thể tạo việc mới.",
        });
      },
    },
  );
  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  const resume = page.getByRole("button", {
    name: "Tiếp tục tạo vị trí",
    exact: true,
  });
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const keepAndClose = async () => {
    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
    await dialog
      .getByRole("button", { name: "Vẫn đóng và giữ tiến trình", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
  };

  await trigger.click();
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí sẽ bị lưu trữ");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD cho vị trí sẽ bị lưu trữ.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(
    dialog.getByText("Đã tạo vị trí, nhưng chưa lưu được mô tả công việc", {
      exact: true,
    }),
  ).toBeVisible();
  await keepAndClose();
  await expect(trigger).toBeFocused();

  // Opened from the notice and closed again with progress kept: back on its button.
  await resume.click();
  await expect(dialog).toBeVisible();
  await keepAndClose();
  await expect(resume).toBeFocused();

  // The position was archived meanwhile: the JD step says so and blocks its retry.
  await resume.click();
  await dialog
    .getByRole("button", { name: "Tiếp tục lưu JD", exact: true })
    .click();
  await expect(
    dialog.getByText(
      "Vị trí hoặc công ty đã được lưu trữ; không thể tạo việc mới.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(/Vị trí đã đổi hoặc bị lưu trữ, không thử lại được\./u),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Thử lại lưu JD", exact: true }),
  ).toHaveAttribute("aria-disabled", "true");
  await expect(
    dialog.getByRole("button", { name: "Mở vị trí vừa tạo", exact: true }),
  ).toBeVisible();

  // Starting over drops the kept progress; closing then lands on the main trigger.
  await dialog
    .getByRole("button", { name: "Bắt đầu lại từ đầu", exact: true })
    .click();
  await expect(
    dialog.getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true }),
  ).toHaveValue("");
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(resume).toHaveCount(0);
  await expect(trigger).toBeFocused();

  const jdPosts = backend.seen.filter(
    (req) => req.method === "POST" && /\/jd-versions$/u.test(req.pathname),
  );
  expect(jdPosts).toHaveLength(2);
  expect(jdPosts[1]?.idempotencyKey).toBe(jdPosts[0]?.idempotencyKey);
  expect(errors).toEqual([]);
});

// Kept progress goes stale when its position is archived in the workspace: it
// is dropped (also from the session store), with the reason shown.
test("kept progress is dropped once its position is archived in the workspace", async ({
  page,
}) => {
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateJd: async (route) => {
        await json(route, 503, {
          code: "TEMPORARY_FAILURE",
          message: "Máy chủ tạm thời quá tải khi lưu JD.",
        });
      },
    },
  );
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const keptNotice = page.getByText("Đang giữ tiến trình tạo vị trí", {
    exact: true,
  });
  const droppedNotice = page.getByText("Đã bỏ tiến trình tạo vị trí", {
    exact: true,
  });

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí lưu trữ ngay");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD chưa lưu được.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(
    dialog.getByText("Đã tạo vị trí, nhưng chưa lưu được mô tả công việc", {
      exact: true,
    }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Vẫn đóng và giữ tiến trình", exact: true })
    .click();
  await expect(keptNotice).toBeVisible();

  // Archive the created position from the list.
  await page.getByRole("button", { name: /Vị trí lưu trữ ngay/u }).click();
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Vị trí lưu trữ ngay", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Lưu trữ vị trí", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Lưu trữ vị trí", exact: true })
    .getByRole("button", { name: "Xác nhận lưu trữ vị trí", exact: true })
    .click();
  await expect(keptNotice).toHaveCount(0);
  await expect(droppedNotice).toBeVisible();
  await expect(
    page.getByText("Vị trí vừa tạo đã được lưu trữ.", { exact: true }),
  ).toBeVisible();

  // Leaving and coming back does not bring it back.
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-beta");
  });
  await expect(
    page.getByRole("button", { name: /Vị trí hiện có Công ty Beta/u }),
  ).toBeVisible();
  const alphaListReads = () =>
    backend.seen.filter(
      (req) =>
        req.method === "GET" &&
        req.pathname === "/staff/v1/companies/comp-alpha/positions",
    ).length;
  const readsBeforeReturn = alphaListReads();
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  await expect.poll(alphaListReads).toBeGreaterThan(readsBeforeReturn);
  await expect(keptNotice).toHaveCount(0);
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true }),
  ).toHaveValue("");
  await expect(dialog.getByText("Đã xác nhận", { exact: true })).toHaveCount(0);

  const jdPosts = backend.seen.filter(
    (req) => req.method === "POST" && /\/jd-versions$/u.test(req.pathname),
  );
  expect(jdPosts).toHaveLength(1);
  expect(errors).toEqual([]);
});

// A company created before the position step failed is kept across leaving the
// workspace: resuming creates no second company and reuses the position key.
test("kept progress after only the company step resumes without a second company", async ({
  page,
}) => {
  let positionAttempts = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write", "company.write"],
      role: "recruiter",
    },
    {
      onCreatePosition: async (route, _request, proceed) => {
        positionAttempts += 1;
        if (positionAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm thời quá tải khi tạo vị trí.",
          });
          return;
        }
        await proceed();
      },
    },
  );
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const keptNotice = page.getByText("Đang giữ tiến trình tạo vị trí", {
    exact: true,
  });

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await dialog
    .getByRole("button", { name: "+ Thêm công ty mới", exact: true })
    .click();
  await dialog
    .getByRole("textbox", { name: "Tên công ty", exact: true })
    .fill("Công ty Giữ Bước Đầu");
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí sau công ty mới");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(
    dialog.getByText("Đã tạo công ty, nhưng chưa tạo được vị trí", {
      exact: true,
    }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Vẫn đóng và giữ tiến trình", exact: true })
    .click();
  await expect(keptNotice).toBeVisible();
  await expect(
    page.getByText("Công ty đã tạo nhưng chưa tạo vị trí.", {
      exact: false,
    }),
  ).toBeVisible();

  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-beta");
  });
  await expect(
    page.getByText("Vị trí hiện có Công ty Beta").first(),
  ).toBeVisible();
  await expect(keptNotice).toHaveCount(0);
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  await expect(keptNotice).toBeVisible();

  await page
    .getByRole("button", { name: "Tiếp tục tạo vị trí", exact: true })
    .click();
  await expect(dialog.getByText("Công ty Giữ Bước Đầu").first()).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true }),
  ).toHaveValue("Vị trí sau công ty mới");
  await dialog
    .getByRole("button", { name: "Tiếp tục tạo vị trí", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);

  const companyPosts = backend.seen.filter(
    (req) => req.method === "POST" && req.pathname === "/staff/v1/companies",
  );
  const positionPosts = backend.seen.filter(
    (req) =>
      req.method === "POST" &&
      /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
  );
  expect(companyPosts).toHaveLength(1);
  expect(positionPosts).toHaveLength(2);
  expect(positionPosts[0]?.idempotencyKey).not.toBe("");
  expect(positionPosts[1]?.idempotencyKey).toBe(
    positionPosts[0]?.idempotencyKey,
  );
  expect(positionPosts[1]?.pathname).toBe(positionPosts[0]?.pathname);
  expect(errors).toEqual([]);
});

// Reopening with a kept draft starts the company list from page one: a company
// chosen through search stays chosen, or is reported gone, never swapped.
async function chooseGammaAndClose(
  page: Page,
  beforeClose?: (dialog: Locator) => Promise<void>,
) {
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expect(dialog).toBeVisible();
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expectCompany(companySelect, "comp-alpha");
  await expectOffered(companySelect, "comp-gamma", 0);
  await companySelect.fill("Gamma");
  await pickCompany(companySelect, "comp-gamma");
  await expectCompany(companySelect, "comp-gamma");
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Kế toán Gamma");
  await beforeClose?.(dialog);
  await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  return dialog;
}

test("a reopened draft keeps the company chosen through search beyond page one", async ({
  page,
}) => {
  const { backend, errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write"],
    role: "recruiter",
  });
  const dialog = await chooseGammaAndClose(page);
  const gammaReads = () =>
    backend.seen.filter(
      (req) =>
        req.method === "GET" &&
        req.pathname === "/staff/v1/companies/comp-gamma",
    ).length;
  const readsBefore = gammaReads();

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toBeVisible();
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expectCompany(companySelect, "comp-gamma");
  await expect(
    dialog.getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true }),
  ).toHaveValue("Kế toán Gamma");
  expect(gammaReads() - readsBefore).toBe(1);
  await expect(
    dialog.getByText("Công ty đã chọn trước đó không còn khả dụng"),
  ).toHaveCount(0);

  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const posts = backend.seen.filter(
    (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
  );
  expect(posts).toHaveLength(1);
  expect(posts[0]?.pathname).toBe("/staff/v1/companies/comp-gamma/positions");
  expect(posts[0]?.body).toEqual({ title: "Kế toán Gamma" });
  expect(gammaReads() - readsBefore).toBe(1);
  expect(errors).toEqual([]);
});

for (const gone of ["not-found", "archived"] as const) {
  test(`a reopened draft whose company is ${gone} asks to choose again instead of switching`, async ({
    page,
  }) => {
    let gammaGone = false;
    const { backend, errors } = await mountWorkspace(
      page,
      {
        companyId: "comp-alpha",
        permissions: ["position.read", "position.write"],
        role: "recruiter",
      },
      {
        onGetCompany: async (route, request, proceed) => {
          if (
            !gammaGone ||
            request.pathname !== "/staff/v1/companies/comp-gamma"
          ) {
            await proceed();
            return;
          }
          if (gone === "not-found") {
            await json(route, 404, {
              code: "NOT_FOUND",
              message: "Không tìm thấy.",
            });
            return;
          }
          await json(route, 200, {
            ...makeCompany("comp-gamma", "Công ty Gamma Phân Trang", "Đà Nẵng"),
            archived_at: "2026-12-16T00:00:00Z",
            revision: 2,
          });
        },
      },
    );
    const dialog = await chooseGammaAndClose(page);
    gammaGone = true;

    await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
    await expect(dialog).toBeVisible();
    const companySelect = dialog.getByRole("combobox", {
      name: "Công ty khách hàng",
      exact: true,
    });
    await expect(
      dialog.getByText("Công ty đã chọn trước đó không còn khả dụng", {
        exact: true,
      }),
    ).toBeVisible();
    await expectCompany(companySelect, "");
    await expect(
      dialog.getByRole("textbox", {
        name: "Tên vị trí tuyển dụng",
        exact: true,
      }),
    ).toHaveValue("Kế toán Gamma");
    await expect(dialog.getByRole("status")).toHaveText(
      "Công ty đã chọn trước đó không còn khả dụng. Hãy chọn lại công ty khách hàng.",
    );
    const submit = dialog.getByRole("button", {
      name: "Tạo vị trí",
      exact: true,
    });
    await expect(submit).toHaveAttribute("aria-disabled", "true");
    await submit.click({ force: true });
    await expect(dialog).toBeVisible();
    expect(
      backend.seen.filter(
        (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
      ),
    ).toHaveLength(0);
    // Focus stays in the dialog; nothing was moved for the user.
    expect(
      await dialog.evaluate((node) => node.contains(document.activeElement)),
    ).toBe(true);

    // A search does not pick a company in its place either.
    await companySelect.fill("Beta");
    await expectOffered(companySelect, "comp-beta", 1);
    // The status line announces the search result count instead of repeating the gone-company message.
    await expect(dialog.getByRole("status")).toHaveText("Tìm thấy 1 công ty.");
    await companySelect.click();
    await dialog
      .getByRole("button", { name: "Xóa từ khóa", exact: true })
      .click();
    await expectOffered(companySelect, "comp-alpha", 1);
    await expectCompany(companySelect, "");
    await expect(submit).toHaveAttribute("aria-disabled", "true");

    // Choosing again clears the notice and creates under that company.
    await pickCompany(companySelect, "comp-beta");
    await expect(
      dialog.getByText("Công ty đã chọn trước đó không còn khả dụng", {
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(submit).not.toHaveAttribute("aria-disabled", "true");
    await submit.click();
    await expect(dialog).toHaveCount(0);
    const posts = backend.seen.filter(
      (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
    );
    expect(posts).toHaveLength(1);
    expect(posts[0]?.pathname).toBe("/staff/v1/companies/comp-beta/positions");
    expect(errors).toEqual([]);
  });
}

const GAMMA_PATH = "/staff/v1/companies/comp-gamma";
const GONE_TITLE = "Công ty đã chọn trước đó không còn khả dụng";

test("a gone company stays to be chosen again on every later reopen", async ({
  page,
}) => {
  let gammaGone = false;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onGetCompany: async (route, request, proceed) => {
        if (gammaGone && request.pathname === GAMMA_PATH) {
          await json(route, 404, {
            code: "NOT_FOUND",
            message: "Không tìm thấy.",
          });
          return;
        }
        await proceed();
      },
    },
  );
  const dialog = await chooseGammaAndClose(page);
  gammaGone = true;
  const gammaReads = () =>
    backend.seen.filter(
      (req) => req.method === "GET" && req.pathname === GAMMA_PATH,
    ).length;
  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  const submit = dialog.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });

  // Closing with the notice up keeps the gone company in the draft, so each
  // reopen reads it again and says so again; none picks a company in its place.
  for (let round = 0; round < 3; round += 1) {
    const readsBefore = gammaReads();
    await trigger.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(GONE_TITLE, { exact: true })).toBeVisible();
    await expectCompany(companySelect, "");
    await expect(
      dialog.getByRole("textbox", {
        name: "Tên vị trí tuyển dụng",
        exact: true,
      }),
    ).toHaveValue("Kế toán Gamma");
    await expect(submit).toHaveAttribute("aria-disabled", "true");
    expect(gammaReads() - readsBefore).toBe(1);
    await submit.click({ force: true });
    await expect(dialog).toBeVisible();
    expect(
      backend.seen.filter(
        (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
      ),
    ).toHaveLength(0);
    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("a saved company that fails to load offers a retry, then is kept", async ({
  page,
}) => {
  let gammaFailures = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onGetCompany: async (route, request, proceed) => {
        if (gammaFailures > 0 && request.pathname === GAMMA_PATH) {
          gammaFailures -= 1;
          await json(route, 500, {
            code: "INTERNAL_ERROR",
            message: "Máy chủ tạm thời lỗi.",
          });
          return;
        }
        await proceed();
      },
    },
  );
  const dialog = await chooseGammaAndClose(page);
  gammaFailures = 1;

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toBeVisible();
  const retry = dialog.getByRole("button", {
    name: "Thử lại tải công ty",
    exact: true,
  });
  const submit = dialog.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expect(retry).toBeVisible();
  await expect(dialog.getByText(GONE_TITLE, { exact: true })).toHaveCount(0);
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await expect(companySelect).toHaveCount(0);

  await retry.click();
  await expectCompany(companySelect, "comp-gamma");
  await expect(dialog.getByText(GONE_TITLE, { exact: true })).toHaveCount(0);
  await expect(submit).not.toHaveAttribute("aria-disabled", "true");
  await submit.click();
  await expect(dialog).toHaveCount(0);
  const posts = backend.seen.filter(
    (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
  );
  expect(posts).toHaveLength(1);
  expect(posts[0]?.pathname).toBe("/staff/v1/companies/comp-gamma/positions");
  expect(errors).toEqual([]);
});

for (const outcome of ["found", "gone"] as const) {
  test(`a company chosen while the saved one is read again is not overridden (${outcome})`, async ({
    page,
  }) => {
    let gammaStep: "pass" | "fail" | "hold" = "pass";
    const gate: { release: (() => void) | null } = { release: null };
    const { backend, errors } = await mountWorkspace(
      page,
      {
        companyId: "comp-alpha",
        permissions: ["position.read", "position.write"],
        role: "recruiter",
      },
      {
        onGetCompany: async (route, request, proceed) => {
          if (request.pathname !== GAMMA_PATH || gammaStep === "pass") {
            await proceed();
            return;
          }
          if (gammaStep === "fail") {
            gammaStep = "hold";
            await json(route, 500, {
              code: "INTERNAL_ERROR",
              message: "Máy chủ tạm thời lỗi.",
            });
            return;
          }
          await new Promise<void>((resolve) => {
            gate.release = resolve;
          });
          if (outcome === "gone") {
            await json(route, 404, {
              code: "NOT_FOUND",
              message: "Không tìm thấy.",
            });
            return;
          }
          await proceed();
        },
      },
    );
    const dialog = await chooseGammaAndClose(page);
    gammaStep = "fail";

    await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
    const retry = dialog.getByRole("button", {
      name: "Thử lại tải công ty",
      exact: true,
    });
    await expect(retry).toBeVisible();
    await retry.click();
    await expect.poll(() => gate.release !== null).toBe(true);

    // While the saved company is still being read, the user takes the
    // current company; the late answer must not undo that choice.
    await dialog
      .getByRole("button", { name: "Dùng công ty hiện tại", exact: true })
      .click();
    gate.release?.();

    const companySelect = dialog.getByRole("combobox", {
      name: "Công ty khách hàng",
      exact: true,
    });
    await expectCompany(companySelect, "comp-alpha");
    await expect(dialog.getByText(GONE_TITLE, { exact: true })).toHaveCount(0);
    const submit = dialog.getByRole("button", {
      name: "Tạo vị trí",
      exact: true,
    });
    await expect(submit).not.toHaveAttribute("aria-disabled", "true");
    await submit.click();
    await expect(dialog).toHaveCount(0);
    const posts = backend.seen.filter(
      (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
    );
    expect(posts).toHaveLength(1);
    expect(posts[0]?.pathname).toBe("/staff/v1/companies/comp-alpha/positions");
    expect(errors).toEqual([]);
  });
}

test("a draft left on a new company still returns to the company chosen through search", async ({
  page,
}) => {
  const { backend, errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write", "company.write"],
    role: "recruiter",
  });
  const dialog = await chooseGammaAndClose(page, async (open) => {
    await open
      .getByRole("button", { name: "+ Thêm công ty mới", exact: true })
      .click();
    await expect(
      open.getByRole("textbox", { name: "Tên công ty", exact: true }),
    ).toBeVisible();
  });
  const gammaReads = () =>
    backend.seen.filter(
      (req) => req.method === "GET" && req.pathname === GAMMA_PATH,
    ).length;
  const readsBefore = gammaReads();

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Tên công ty", exact: true }),
  ).toBeVisible();
  await expect.poll(() => gammaReads() - readsBefore).toBe(1);
  await dialog
    .getByRole("button", { name: "Chọn công ty có sẵn", exact: true })
    .click();
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expectCompany(companySelect, "comp-gamma");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const posts = backend.seen.filter(
    (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
  );
  expect(posts).toHaveLength(1);
  expect(posts[0]?.pathname).toBe("/staff/v1/companies/comp-gamma/positions");
  expect(errors).toEqual([]);
});

// Answers a step's POST once released, and like the real API refuses a key sent
// again with another payload (409 IDEMPOTENCY_CONFLICT).
function heldIdempotentStep() {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const payloads = new Map<string, string>();
  async function guard(
    route: Route,
    request: RecordedRequest,
    proceed: () => Promise<void>,
  ): Promise<boolean> {
    const payload = JSON.stringify(request.body);
    const earlier = payloads.get(request.idempotencyKey);
    if (earlier !== undefined && earlier !== payload) {
      await json(route, 409, {
        code: "IDEMPOTENCY_CONFLICT",
        message: "Khóa đã dùng cho nội dung khác.",
      });
      return false;
    }
    payloads.set(request.idempotencyKey, payload);
    await proceed();
    return true;
  }
  return { release, released, guard };
}

// The workspace starts at comp-alpha with comp-beta behind it in the history,
// so the browser's Back leaves comp-alpha while the dialog waits.
async function openAlphaAfterBeta(page: Page) {
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-beta");
  });
  await expect(
    page.getByText("Vị trí hiện có Công ty Beta").first(),
  ).toBeVisible();
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expectCompany(
    dialog.getByRole("combobox", { name: "Công ty khách hàng", exact: true }),
    "comp-alpha",
  );
  return dialog;
}

test("leaving by Back while the position is sent keeps the finished step, and coming back sends only the rest with the same keys", async ({
  page,
}) => {
  const position = heldIdempotentStep();
  const jd = heldIdempotentStep();
  jd.release();
  let jdAttempts = 0;
  const statuses: number[] = [];
  page.on("response", (response) => {
    if (response.request().method() === "POST")
      statuses.push(response.status());
  });
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreatePosition: async (route, request, proceed) => {
        await position.released;
        await position.guard(route, request, proceed);
      },
      onCreateJd: async (route, request, proceed) => {
        jdAttempts += 1;
        if (jdAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm thời quá tải khi lưu JD.",
          });
          return;
        }
        await jd.guard(route, request, proceed);
      },
    },
  );
  const positionPosts = () =>
    backend.seen.filter(
      (req) =>
        req.method === "POST" &&
        /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
    );
  const jdPosts = () =>
    backend.seen.filter(
      (req) => req.method === "POST" && /\/jd-versions$/u.test(req.pathname),
    );
  const jdText = "JD gửi khi đã rời màn hình.";
  const dialog = await openAlphaAfterBeta(page);
  const title = dialog.getByRole("textbox", {
    name: "Tên vị trí tuyển dụng",
    exact: true,
  });
  await title.fill("Vị trí gửi khi rời đi");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill(jdText);
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect.poll(() => positionPosts().length).toBe(1);

  // The Close button waits, but the browser's Back still leaves.
  await page.evaluate(() => {
    window.history.back();
  });
  await expect(
    page.getByText("Vị trí hiện có Công ty Beta").first(),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  position.release();
  await expect.poll(() => jdPosts().length).toBe(1);
  await expect.poll(() => statuses.includes(503)).toBe(true);

  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  // The JD step failed while away: the reason is shown with what was kept.
  await expect(
    page.getByText("Lần tạo vị trí trước chưa xong", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Máy chủ tạm thời quá tải khi lưu JD.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Vị trí đã tạo nhưng chưa lưu JD.", {
      exact: false,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Thử lại tạo vị trí", exact: true })
    .click();
  await expect(dialog).toBeVisible();
  // The created position is locked: its title cannot be edited and resent.
  await expect(title).toHaveValue("Vị trí gửi khi rời đi");
  await expect(title).toBeDisabled();
  await expect(
    dialog.getByText("Đã tạo vị trí thành công.", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    }),
  ).toHaveValue(jdText);
  await dialog
    .getByRole("button", { name: "Tiếp tục lưu JD", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Đang giữ tiến trình tạo vị trí", { exact: true }),
  ).toHaveCount(0);

  expect(positionPosts()).toHaveLength(1);
  const jds = jdPosts();
  expect(jds).toHaveLength(2);
  expect(jds[0]?.pathname).toBe(
    "/staff/v1/companies/comp-alpha/positions/pos-new-1/jd-versions",
  );
  expect(jds[1]?.idempotencyKey).toBe(jds[0]?.idempotencyKey);
  expect(jds[1]?.body).toEqual(jds[0]?.body);
  expect(statuses).not.toContain(409);
  expect(errors).toEqual([]);
});

test("coming back while the run still waits shows it in flight, then the created position without a second request", async ({
  page,
}) => {
  const position = heldIdempotentStep();
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreatePosition: async (route, request, proceed) => {
        await position.released;
        await position.guard(route, request, proceed);
      },
    },
  );
  const positionPosts = () =>
    backend.seen.filter(
      (req) =>
        req.method === "POST" &&
        /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
    );
  const dialog = await openAlphaAfterBeta(page);
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí chờ khi quay lại");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect.poll(() => positionPosts().length).toBe(1);
  await page.evaluate(() => {
    window.history.back();
  });
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Vị trí hiện có Công ty Beta").first(),
  ).toBeVisible();

  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  const inFlight = page.getByText(
    "Lần tạo vị trí trước vẫn đang chờ máy chủ trả lời",
    { exact: true },
  );
  await expect(inFlight).toBeVisible();
  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  await expect(trigger).toHaveAttribute("aria-disabled", "true");
  await trigger.click({ force: true });
  await expect(dialog).toHaveCount(0);

  position.release();
  await expect(inFlight).toHaveCount(0);
  await expect(
    page.getByText("Đã tạo vị trí mới.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Vị trí chờ khi quay lại", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Đang giữ tiến trình tạo vị trí", { exact: true }),
  ).toHaveCount(0);
  await expect(trigger).not.toHaveAttribute("aria-disabled", "true");
  expect(await page.evaluate(() => window.location.hash)).toBe(
    "#positions/comp-alpha",
  );
  expect(positionPosts()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("a run that fails after Back is shown on return, and retrying the same text reuses the step's key", async ({
  page,
}) => {
  const position = heldIdempotentStep();
  let positionAttempts = 0;
  const statuses: number[] = [];
  page.on("response", (response) => {
    if (response.request().method() === "POST")
      statuses.push(response.status());
  });
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreatePosition: async (route, request, proceed) => {
        positionAttempts += 1;
        if (positionAttempts === 1) {
          await position.released;
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm thời quá tải khi tạo vị trí.",
          });
          return;
        }
        await position.guard(route, request, proceed);
      },
    },
  );
  const positionPosts = () =>
    backend.seen.filter(
      (req) =>
        req.method === "POST" &&
        /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
    );
  const dialog = await openAlphaAfterBeta(page);
  const title = dialog.getByRole("textbox", {
    name: "Tên vị trí tuyển dụng",
    exact: true,
  });
  await title.fill("Vị trí lỗi khi rời đi");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect.poll(() => positionPosts().length).toBe(1);
  await page.evaluate(() => {
    window.history.back();
  });
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Vị trí hiện có Công ty Beta").first(),
  ).toBeVisible();
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  await expect(
    page.getByText("Lần tạo vị trí trước vẫn đang chờ máy chủ trả lời", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Nút Tạo vị trí tạm khóa cho đến khi có kết quả.", {
      exact: true,
    }),
  ).toBeVisible();

  position.release();
  await expect(
    page.getByText("Lần tạo vị trí trước chưa xong", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Máy chủ tạm thời quá tải khi tạo vị trí.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Mở Tạo vị trí và gửi lại đúng nội dung cũ để tránh tạo trùng.",
      { exact: false },
    ),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Thử lại tạo vị trí", exact: true })
    .click();
  await expect(dialog).toBeVisible();
  await expect(title).toHaveValue("Vị trí lỗi khi rời đi");
  await expect(
    page.getByText("Lần tạo vị trí trước chưa xong", { exact: true }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Đã tạo vị trí mới.", { exact: true }),
  ).toBeVisible();

  const posts = positionPosts();
  expect(posts).toHaveLength(2);
  expect(posts[1]?.idempotencyKey).toBe(posts[0]?.idempotencyKey);
  expect(posts[1]?.body).toEqual(posts[0]?.body);
  expect(statuses).not.toContain(409);
  expect(errors).toEqual([]);
});

test("a dialog removed mid-run while the workspace stays (rights rechecked) is followed by the workspace, never resent with its older keys", async ({
  page,
}) => {
  // The server took the first request but its answer was lost (503): the same
  // key with another title would be refused.
  const position = heldIdempotentStep();
  let positionAttempts = 0;
  const statuses: number[] = [];
  page.on("response", (response) => {
    if (response.request().method() === "POST")
      statuses.push(response.status());
  });
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreatePosition: async (route, request, proceed) => {
        positionAttempts += 1;
        if (positionAttempts === 1) {
          await position.released;
          await position.guard(route, request, () =>
            json(route, 503, {
              code: "TEMPORARY_FAILURE",
              message: "Máy chủ không trả lời kịp.",
            }),
          );
          return;
        }
        await position.guard(route, request, proceed);
      },
    },
  );
  const positionPosts = () =>
    backend.seen.filter(
      (req) =>
        req.method === "POST" &&
        /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
    );
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const title = dialog.getByRole("textbox", {
    name: "Tên vị trí tuyển dụng",
    exact: true,
  });
  await title.fill("Vị trí khi quyền đổi");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect.poll(() => positionPosts().length).toBe(1);

  await page.evaluate(() => {
    window.quickPositionProbe.setPermissions(["position.read"]);
  });
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => {
    window.quickPositionProbe.setPermissions([
      "position.read",
      "position.write",
    ]);
  });
  const trigger = page.getByRole("button", {
    name: "Tạo vị trí",
    exact: true,
  });
  await expect(
    page.getByText("Lần tạo vị trí trước vẫn đang chờ máy chủ trả lời", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-disabled", "true");
  await expect(dialog).toHaveCount(0);

  position.release();
  await expect(
    page.getByText("Lần tạo vị trí trước chưa xong", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Máy chủ không trả lời kịp.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Thử lại tạo vị trí", exact: true })
    .click();
  await expect(title).toHaveValue("Vị trí khi quyền đổi");
  // Another title is another request: a new key, never the used one.
  await title.fill("Vị trí khi quyền đổi (sửa)");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Đã tạo vị trí mới.", { exact: true }),
  ).toBeVisible();

  const posts = positionPosts();
  expect(posts).toHaveLength(2);
  expect(posts[1]?.idempotencyKey).not.toBe(posts[0]?.idempotencyKey);
  expect(statuses).not.toContain(409);
  expect(errors).toEqual([]);
});

test("a dialog removed mid-run while the workspace stays shows the created position when the run ends", async ({
  page,
}) => {
  const position = heldIdempotentStep();
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreatePosition: async (route, request, proceed) => {
        await position.released;
        await position.guard(route, request, proceed);
      },
    },
  );
  const positionPosts = () =>
    backend.seen.filter(
      (req) =>
        req.method === "POST" &&
        /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
    );
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí tạo khi quyền đổi");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect.poll(() => positionPosts().length).toBe(1);
  await page.evaluate(() => {
    window.quickPositionProbe.setPermissions(["position.read"]);
  });
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => {
    window.quickPositionProbe.setPermissions([
      "position.read",
      "position.write",
    ]);
  });
  position.release();
  await expect(
    page.getByText("Đã tạo vị trí mới.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Vị trí tạo khi quyền đổi",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Đang giữ tiến trình tạo vị trí", { exact: true }),
  ).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  expect(positionPosts()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("a quick-search result opens its position, in this company or another, and asks before dropping a draft", async ({
  page,
}) => {
  const { errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write"],
    role: "recruiter",
  });
  const open = (companyId: string, positionId: string) =>
    page.evaluate(
      ([company, position]) => {
        window.quickPositionProbe.openPosition(company, position);
      },
      [companyId, positionId] as const,
    );
  const heading = (name: string) =>
    page.getByRole("article").getByRole("heading", { name, exact: true });

  await open("comp-alpha", "pos-alpha-1");
  await expect(heading("Vị trí hiện có Alpha")).toBeFocused();

  // Another company: the workspace opens on that position, not on its list.
  await open("comp-beta", "pos-beta-1");
  await expect(heading("Vị trí hiện có Công ty Beta")).toBeFocused();

  // Coming back restores the unsaved draft; keeping it keeps its position too.
  const jd = page.getByRole("textbox", { name: "Nội dung JD", exact: true });
  await jd.fill("JD đang soạn dở.");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await open("comp-beta", "pos-other");
  await expect(jd).toHaveValue("JD đang soạn dở.");
  await expect(heading("Vị trí hiện có Công ty Beta")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a quick-search result refused by an unconfirmed command says so when the screen opens", async ({
  page,
}) => {
  const { errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-beta",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onArchivePosition: async (route) => {
        await json(route, 503, {
          code: "TEMPORARY_FAILURE",
          message: "Máy chủ chưa xác nhận lưu trữ vị trí.",
        });
      },
    },
  );
  await page
    .getByRole("button", { name: /Vị trí hiện có Công ty Beta/u })
    .click();
  await page
    .getByRole("button", { name: "Lưu trữ vị trí", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Xác nhận lưu trữ vị trí", exact: true })
    .click();
  await expect(
    page.getByText("Máy chủ chưa xác nhận lưu trữ vị trí.").first(),
  ).toBeVisible();

  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  await expect(
    page.getByRole("button", { name: /Vị trí hiện có Alpha/u }),
  ).toBeVisible();
  await page.evaluate(() => {
    window.quickPositionProbe.openPosition("comp-beta", "pos-other");
  });
  await expect(
    page.getByText("Chưa mở được vị trí vừa chọn vì thao tác trước chưa xong", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Vị trí hiện có Công ty Beta" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

// C3: Creating a position directly from the Overview launcher navigates once via openPosition
// to #positions/<companyId>, opens on Tiêu chí, and sends strictly one position POST.
test("C3: overview launcher creates a position and opens #positions/comp-alpha on Tiêu chí with one position POST", async ({
  page,
}) => {
  const { backend, errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write", "company.write"],
    role: "recruiter",
    startView: "overview",
  });

  await expect(page).toHaveURL(/#overview$/u);
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/#overview$/u);

  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expectCompany(companySelect, "comp-alpha");
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Kỹ sư Dữ liệu Tổng Quan");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("Xây dựng kho dữ liệu phân tích.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page).toHaveURL(/#positions\/comp-alpha$/u);
  const heading = page
    .getByRole("article")
    .getByRole("heading", { name: "Kỹ sư Dữ liệu Tổng Quan", exact: true });
  await expect(heading).toBeVisible();
  await expectAssistantFocused(page);
  await expect(
    page.getByRole("tab", { name: "Tiêu chí", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("button", { name: "Để AI soạn", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Đã tạo vị trí, duyệt mô tả công việc và ghi làm nguồn.", {
      exact: true,
    }),
  ).toBeVisible();

  const positionPosts = backend.seen.filter(
    (req) =>
      req.method === "POST" &&
      req.pathname === "/staff/v1/companies/comp-alpha/positions",
  );
  const jdPosts = backend.seen.filter(
    (req) => req.method === "POST" && /\/jd-versions$/u.test(req.pathname),
  );
  const sourcePosts = backend.seen.filter(
    (req) =>
      req.method === "POST" && /\/job-source-versions$/u.test(req.pathname),
  );
  expect(positionPosts).toHaveLength(1);
  expect(jdPosts).toHaveLength(1);
  expect(sourcePosts).toHaveLength(1);
  expect(errors).toEqual([]);
});

// Step 4 failure: dialog closes with the created position opened on Tiêu chí and a dedicated
// "Thử lại ghi nguồn" notice that retries ONLY step 4 with the identical Idempotency-Key.
test("step 4 source failure opens created position on Tiêu chí with retry notice and reuses step 4 key", async ({
  page,
}) => {
  let sourceAttempts = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateSource: async (route, _request, proceed) => {
        sourceAttempts += 1;
        if (sourceAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm bận khi ghi nguồn.",
          });
          return;
        }
        await proceed();
      },
    },
  );

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Kỹ sư Bước 4 Thử Lại");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("Kinh nghiệm TypeScript và React.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const heading = page
    .getByRole("article")
    .getByRole("heading", { name: "Kỹ sư Bước 4 Thử Lại", exact: true });
  await expect(heading).toBeVisible();
  await expectAssistantFocused(page);
  await expect(
    page.getByRole("tab", { name: "Tiêu chí", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByText(
      "Đã tạo vị trí và duyệt mô tả công việc, nhưng chưa ghi được nguồn",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Máy chủ tạm bận khi ghi nguồn.", { exact: true }),
  ).toBeVisible();

  const retryButton = page.getByRole("button", {
    name: "Thử lại ghi nguồn",
    exact: true,
  });
  await expect(retryButton).toBeVisible();
  await retryButton.click();

  await expect(retryButton).toHaveCount(0);
  await expect(
    page.getByText("Đã duyệt nguồn.", { exact: true }),
  ).toBeVisible();

  const positionPosts = backend.seen.filter(
    (req) =>
      req.method === "POST" &&
      /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(req.pathname),
  );
  const jdPosts = backend.seen.filter(
    (req) => req.method === "POST" && /\/jd-versions$/u.test(req.pathname),
  );
  const sourcePosts = backend.seen.filter(
    (req) =>
      req.method === "POST" && /\/job-source-versions$/u.test(req.pathname),
  );
  expect(positionPosts).toHaveLength(1);
  expect(jdPosts).toHaveLength(1);
  expect(sourcePosts).toHaveLength(2);
  expect(sourcePosts[0]?.idempotencyKey).not.toBe("");
  expect(sourcePosts[1]?.idempotencyKey).toBe(sourcePosts[0]?.idempotencyKey);
  expect(
    (sourcePosts[1]?.body as { expected_revision?: number } | null)
      ?.expected_revision,
  ).toBe(2);
  expect(errors).toEqual([]);
});

function makeSeedJd(
  id: string,
  positionId: string,
  content: string,
  status: "draft" | "approved",
): JD {
  return {
    id,
    position_id: positionId,
    version: 1,
    content,
    content_digest: "0".repeat(64),
    definition_digest: null,
    author_id: "00000000-0000-4000-8000-000000000003",
    created_at: "2026-12-16T00:00:00Z",
    source: "Nhân viên nhập trực tiếp",
    status,
    approved_by:
      status === "approved" ? "00000000-0000-4000-8000-000000000003" : null,
    reference_date: null,
    previous_jd_id: null,
  };
}

function makeSeedRubric(
  id: string,
  positionId: string,
  jdId: string,
  title: string,
  status: "draft" | "approved",
) {
  return {
    id,
    position_id: positionId,
    version: 1,
    previous_id: null,
    status,
    author_id: "00000000-0000-4000-8000-000000000003",
    approved_by:
      status === "approved" ? "00000000-0000-4000-8000-000000000003" : null,
    created_at: "2026-12-16T00:00:00Z",
    definition_digest: "0".repeat(64),
    policy_id: "pol-1",
    execution_state: "unqualified",
    engine_binding_id: null,
    reviewed_warnings: [],
    definition: {
      title,
      jd_id: jdId,
      calculation: "ordinal-1-5-unknown-v1",
      unknown:
        "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
      rounding: "half_up_once_two_decimal_places",
      criteria: [],
      policy: {
        intervals: [
          {
            lower: "1",
            upper: "2.5",
            lower_closed: true,
            upper_closed: false,
            recommendation: "loai",
          },
          {
            lower: "2.5",
            upper: "3.75",
            lower_closed: true,
            upper_closed: false,
            recommendation: "xem_xet",
          },
          {
            lower: "3.75",
            upper: "5",
            lower_closed: true,
            upper_closed: true,
            recommendation: "tot",
          },
        ],
        mandatory_fail: "xem_xet",
        mandatory_unknown: "pending",
        weighted_unknown: "pending",
        missing_policy: "pending",
        precedence:
          "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
      },
      declared_engine: {
        profile_reference: "Nhân viên chấm; AI chỉ đề xuất, chưa kiểm định",
        rating_contract: "ordinal-1-5-unknown-v1",
        execution_state: "unqualified",
      },
    },
    quality: {
      weight_total: "0",
      approval_ready: false,
      execution_ready: false,
      issues: [],
    },
  };
}

test("draft current JD shows Bản nháp badge, opens prefilled composer with approve button immediately, and saving moves focus to Sửa JD", async ({
  page,
}) => {
  const posNoJd = makePosition("pos-no-jd", "comp-alpha", "Vị trí chưa có JD");
  const posDraftJd: Position = {
    ...makePosition(
      "pos-draft-jd",
      "comp-alpha",
      "Vị trí JD nháp",
      "jd-draft-1",
      2,
    ),
    readiness: {
      ...posNoJd.readiness,
      authored_requirements: "draft",
    },
  };
  const posWithRubric: Position = {
    ...makePosition(
      "pos-with-rubric",
      "comp-alpha",
      "Vị trí đã có tiêu chí",
      "jd-approved-1",
      3,
    ),
    readiness: {
      ...posNoJd.readiness,
      authored_requirements: "approved",
      rubric_id: "rub-approved-1",
      recommendation_policy_id: "pol-1",
      rubric_binding: "defined_unqualified",
    },
  };

  const { errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      seed: {
        positions: {
          "comp-alpha": [posNoJd, posDraftJd, posWithRubric],
        },
        jds: {
          "pos-draft-jd": [
            makeSeedJd(
              "jd-draft-1",
              "pos-draft-jd",
              "Nội dung JD nháp cần duyệt ngay.",
              "draft",
            ),
          ],
          "pos-with-rubric": [
            makeSeedJd(
              "jd-approved-1",
              "pos-with-rubric",
              "JD hiện hành đã duyệt.",
              "approved",
            ),
          ],
        },
        rubrics: {
          "pos-with-rubric": [
            makeSeedRubric(
              "rub-approved-1",
              "pos-with-rubric",
              "jd-approved-1",
              "Bộ tiêu chí đã duyệt",
              "approved",
            ),
          ],
        },
      },
    },
  );

  const detail = page.getByRole("article");

  // Draft current JD: badge next to heading, composer open with prefilled draft, approve button visible.
  await page.getByRole("button", { name: /Vị trí JD nháp/u }).click();
  await expect(
    detail.getByRole("heading", { name: "Vị trí JD nháp", exact: true }),
  ).toBeVisible();
  const jdSection = detail.locator("section").filter({
    has: page.getByRole("heading", {
      name: "Mô tả công việc hiện tại",
      exact: true,
    }),
  });
  await expect(jdSection.getByText("Bản nháp", { exact: true })).toBeVisible();
  await expect(
    detail.getByRole("textbox", { name: "Nội dung JD", exact: true }),
  ).toHaveValue("Nội dung JD nháp cần duyệt ngay.");
  const approveJdBtn = detail.getByRole("button", {
    name: "Duyệt JD mới",
    exact: true,
  });
  await expect(approveJdBtn).toBeVisible();
  await approveJdBtn.click();
  await expect(
    detail.getByRole("button", { name: "Sửa JD", exact: true }),
  ).toBeFocused();

  // Saving the very first JD also folds and focuses 'Sửa JD'.
  await page.getByRole("button", { name: /Vị trí chưa có JD/u }).click();
  await detail
    .getByRole("textbox", { name: "Nội dung JD", exact: true })
    .fill("JD đầu tiên của vị trí.");
  await detail.locator('[data-fold="jd-advanced"]').click();
  await detail
    .getByRole("textbox", { name: "Nguồn JD", exact: true })
    .fill("Khách hàng");
  await detail
    .getByRole("button", { name: "Duyệt JD mới", exact: true })
    .click();
  await expect(
    detail.getByRole("button", { name: "Sửa JD", exact: true }),
  ).toBeFocused();

  // Saving JD through the rubric invalidation confirmation dialog also focuses 'Sửa JD'.
  await page.getByRole("button", { name: /Vị trí đã có tiêu chí/u }).click();
  await detail.getByRole("tab", { name: "Mô tả", exact: true }).click();
  await detail.getByRole("button", { name: "Sửa JD", exact: true }).click();
  const jdBox = detail.getByRole("textbox", {
    name: "Nội dung JD",
    exact: true,
  });
  await expect(jdBox).toHaveValue("JD hiện hành đã duyệt.");
  await jdBox.fill("JD hiện hành đã duyệt — bổ sung một dòng.");
  await detail
    .getByRole("button", { name: "Duyệt JD mới", exact: true })
    .click();
  const confirmDialog = page.getByRole("dialog", {
    name: "Duyệt JD mới",
    exact: true,
  });
  await expect(confirmDialog).toBeVisible();
  await confirmDialog
    .getByRole("button", { name: "Vẫn duyệt JD mới", exact: true })
    .click();
  await expect(confirmDialog).toHaveCount(0);
  await expect(
    detail.getByRole("button", { name: "Sửa JD", exact: true }),
  ).toBeFocused();
  expect(errors).toEqual([]);
});

test("header next-step button goes straight to the step from each default opening tab", async ({
  page,
}) => {
  const posNoJd = makePosition("pos-step-jd", "comp-alpha", "Bước 1 chưa JD");
  const posDraftJd: Position = {
    ...makePosition(
      "pos-step-draft-jd",
      "comp-alpha",
      "Bước 1 JD nháp",
      "jd-step-draft",
      2,
    ),
    readiness: { ...posNoJd.readiness, authored_requirements: "draft" },
  };
  const posNoRubric: Position = {
    ...makePosition(
      "pos-step-rubric",
      "comp-alpha",
      "Bước 2 chưa tiêu chí",
      "jd-step-2",
      2,
    ),
    readiness: { ...posNoJd.readiness, authored_requirements: "approved" },
  };
  const posDraftRubric: Position = {
    ...makePosition(
      "pos-step-draft-rubric",
      "comp-alpha",
      "Bước 2 có bản nháp",
      "jd-step-3",
      2,
    ),
    readiness: { ...posNoJd.readiness, authored_requirements: "approved" },
  };
  const posReady: Position = {
    ...makePosition(
      "pos-step-ready",
      "comp-alpha",
      "Bước 3 sẵn sàng",
      "jd-step-4",
      3,
    ),
    readiness: {
      ...posNoJd.readiness,
      authored_requirements: "approved",
      rubric_id: "rub-step-ready",
      recommendation_policy_id: "pol-1",
      rubric_binding: "defined_unqualified",
    },
  };

  const { errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: [
        "position.read",
        "position.write",
        "candidate.read",
        "candidate.write",
      ],
      role: "recruiter",
    },
    {
      seed: {
        positions: {
          "comp-alpha": [
            posNoJd,
            posDraftJd,
            posNoRubric,
            posDraftRubric,
            posReady,
          ],
        },
        jds: {
          "pos-step-draft-jd": [
            makeSeedJd(
              "jd-step-draft",
              "pos-step-draft-jd",
              "JD nháp chờ duyệt.",
              "draft",
            ),
          ],
          "pos-step-rubric": [
            makeSeedJd(
              "jd-step-2",
              "pos-step-rubric",
              "JD đã duyệt bước 2.",
              "approved",
            ),
          ],
          "pos-step-draft-rubric": [
            makeSeedJd(
              "jd-step-3",
              "pos-step-draft-rubric",
              "JD đã duyệt có nháp tiêu chí.",
              "approved",
            ),
          ],
          "pos-step-ready": [
            makeSeedJd(
              "jd-step-4",
              "pos-step-ready",
              "JD sẵn sàng nạp CV.",
              "approved",
            ),
          ],
        },
        rubrics: {
          "pos-step-draft-rubric": [
            makeSeedRubric(
              "rub-step-draft",
              "pos-step-draft-rubric",
              "jd-step-3",
              "Bộ tiêu chí nháp v1",
              "draft",
            ),
          ],
          "pos-step-ready": [
            makeSeedRubric(
              "rub-step-ready",
              "pos-step-ready",
              "jd-step-4",
              "Bộ tiêu chí sẵn sàng",
              "approved",
            ),
          ],
        },
      },
    },
  );

  const detail = page.getByRole("article");

  // 1. No JD (opens on Mô tả): pressing 'Duyệt mô tả công việc' focuses 'Nội dung JD'.
  await page.getByRole("button", { name: /Bước 1 chưa JD/u }).click();
  await expect(
    detail.getByRole("tab", { name: "Mô tả", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await detail
    .getByRole("button", { name: "Duyệt mô tả công việc", exact: true })
    .click();
  await expect(
    detail.getByRole("textbox", { name: "Nội dung JD", exact: true }),
  ).toBeFocused();

  // 2. Draft JD folded on Mô tả: pressing 'Duyệt mô tả công việc' opens 'Sửa JD' and focuses 'Nội dung JD'.
  await page.getByRole("button", { name: /Bước 1 JD nháp/u }).click();
  await expect(
    detail.getByRole("textbox", { name: "Nội dung JD", exact: true }),
  ).toHaveValue("JD nháp chờ duyệt.");
  await detail.getByRole("button", { name: "Sửa JD", exact: true }).click();
  await expect(
    detail.getByRole("textbox", { name: "Nội dung JD", exact: true }),
  ).toHaveCount(0);
  await detail
    .getByRole("button", { name: "Duyệt mô tả công việc", exact: true })
    .click();
  await expect(
    detail.getByRole("textbox", { name: "Nội dung JD", exact: true }),
  ).toBeFocused();

  // 3. Approved JD, no rubric (opens on Tiêu chí): pressing 'Soạn bộ tiêu chí' focuses assistant textbox.
  await page.getByRole("button", { name: /Bước 2 chưa tiêu chí/u }).click();
  await expect(
    detail.getByRole("tab", { name: "Tiêu chí", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await detail
    .getByRole("button", { name: "Soạn bộ tiêu chí", exact: true })
    .click();
  await expect(
    detail
      .getByRole("region", { name: "Trợ lý soạn bộ tiêu chí", exact: true })
      .getByRole("textbox"),
  ).toBeFocused();

  // 4. Saved draft rubric (opens on Tiêu chí): pressing 'Soạn bộ tiêu chí' focuses 'Tiếp tục bản nháp 1'.
  await page.getByRole("button", { name: /Bước 2 có bản nháp/u }).click();
  await expect(
    detail.getByRole("tab", { name: "Tiêu chí", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  const resumeDraftBtn = detail.getByRole("button", {
    name: "Tiếp tục bản nháp 1",
    exact: true,
  });
  await expect(resumeDraftBtn).toBeVisible();
  await detail
    .getByRole("button", { name: "Soạn bộ tiêu chí", exact: true })
    .click();
  await expect(resumeDraftBtn).toBeFocused();
  await resumeDraftBtn.click();
  await expect(
    detail.getByLabel("Tên bộ tiêu chí", { exact: true }),
  ).toHaveValue("Bộ tiêu chí nháp v1");

  // 5. Ready position (opens on Hồ sơ): one press of the header 'Nạp CV' opens the load dialog.
  await page.getByRole("button", { name: /Bước 3 sẵn sàng/u }).click();
  await expect(
    detail.getByRole("tab", { name: "Hồ sơ", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    detail.getByText("Chưa có hồ sơ nào. Bấm Nạp CV ở trên.", { exact: true }),
  ).toBeVisible();
  const entryIntakeBtn = detail
    .getByRole("tabpanel", { name: "Hồ sơ" })
    .getByRole("button", { name: "Nạp CV", exact: true });
  await expect(entryIntakeBtn).toBeVisible();
  await detail
    .getByRole("button", { name: "Nạp CV", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("dialog", { name: "Nạp CV · Bước 3 sẵn sàng", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("Lỗi 1: typing into company combobox and pressing Tab never silently picks a match; blocks submit until chosen", async ({
  page,
}) => {
  const { backend, errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write"],
    role: "recruiter",
    startView: "overview",
  });

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expectCompany(companySelect, "comp-alpha");

  await companySelect.fill("Beta");
  await expect(dialog.getByRole("status")).toHaveText("Tìm thấy 1 công ty.");
  await companySelect.press("Tab");

  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí chưa chọn công ty");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();

  await expect(
    dialog.getByText("Vui lòng chọn công ty.", { exact: true }),
  ).toBeVisible();
  await expect(companySelect).toBeFocused();
  expect(backend.seen.filter((req) => req.method === "POST")).toHaveLength(0);

  // Explicitly choose Beta -> POST targets comp-beta.
  await pickCompany(companySelect, "comp-beta");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const posts = backend.seen.filter(
    (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
  );
  expect(posts).toHaveLength(1);
  expect(posts[0]?.pathname).toBe("/staff/v1/companies/comp-beta/positions");
  expect(errors).toEqual([]);
});

test("Lỗi 4: pressing Enter while company search is debouncing or in flight neither picks the old company nor submits", async ({
  page,
}) => {
  const searchGate: { release: (() => void) | null } = { release: null };
  const searchHeld = new Promise<void>((resolve) => {
    searchGate.release = resolve;
  });
  let searchStarted = false;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onListCompanies: async (_route, request, proceed) => {
        if (request.search.includes("q=Beta")) {
          searchStarted = true;
          await searchHeld;
        }
        await proceed();
      },
    },
  );

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expectCompany(companySelect, "comp-alpha");
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí Enter khi chờ");

  // Type 'Beta' and press Enter immediately during debounce.
  await companySelect.fill("Beta");
  await companySelect.press("Enter");
  await expect(companySelect).toHaveValue("Beta");
  expect(backend.seen.filter((req) => req.method === "POST")).toHaveLength(0);

  // Wait until the search request is in flight (held), then press Enter again.
  await expect.poll(() => searchStarted).toBe(true);
  await companySelect.press("Enter");
  await expect(companySelect).toHaveValue("Beta");
  expect(backend.seen.filter((req) => req.method === "POST")).toHaveLength(0);

  // Release search -> Beta arrives -> Enter now picks Beta (activeIndex reset to 0).
  searchGate.release?.();
  await expect(
    dialog.getByRole("option", { name: "Công ty Mẫu Beta", exact: true }),
  ).toBeVisible();
  await companySelect.press("Enter");
  await expectCompany(companySelect, "comp-beta");
  expect(backend.seen.filter((req) => req.method === "POST")).toHaveLength(0);
  expect(errors).toEqual([]);
});

test("Lỗi 5: clicking the preselected company combobox and typing replaces the old name so q=Beta", async ({
  page,
}) => {
  const { backend, errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write"],
    role: "recruiter",
    startView: "overview",
  });

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const companySelect = dialog.getByRole("combobox", {
    name: "Công ty khách hàng",
    exact: true,
  });
  await expectCompany(companySelect, "comp-alpha");

  await companySelect.click();
  await page.keyboard.type("Beta");
  await expect(companySelect).toHaveValue("Beta");
  await expect(
    dialog.getByRole("option", { name: "Công ty Mẫu Beta", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      backend.seen.some(
        (req) =>
          req.method === "GET" &&
          req.pathname === "/staff/v1/companies" &&
          new URLSearchParams(req.search).get("q") === "Beta",
      ),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});

test("Lỗi 6: renaming the position after a step-4 source failure still lets Thử lại ghi nguồn succeed with the new revision", async ({
  page,
}) => {
  let sourceAttempts = 0;
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateSource: async (route, _request, proceed) => {
        sourceAttempts += 1;
        if (sourceAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm bận khi ghi nguồn.",
          });
          return;
        }
        await proceed();
      },
    },
  );

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí Trước Đổi Tên");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD cho bài thử Lỗi 6.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const retryBtn = page.getByRole("button", {
    name: "Thử lại ghi nguồn",
    exact: true,
  });
  await expect(retryBtn).toBeVisible();

  // Rename position first (bumps revision from 2 to 3).
  await page.getByRole("button", { name: "Sửa tên", exact: true }).click();
  const renameDialog = page.getByRole("dialog", {
    name: "Đổi tên vị trí",
    exact: true,
  });
  await renameDialog
    .getByLabel("Tên vị trí để sửa", { exact: true })
    .fill("Vị trí Đã Đổi Tên");
  await renameDialog
    .getByRole("button", { name: "Lưu tên", exact: true })
    .click();
  await expect(renameDialog).toHaveCount(0);
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Vị trí Đã Đổi Tên", exact: true }),
  ).toBeVisible();

  // Retry source -> succeeds with revision 3 and a fresh key.
  await retryBtn.click();
  await expect(retryBtn).toHaveCount(0);
  await expect(
    page.getByText("Đã duyệt nguồn.", { exact: true }),
  ).toBeVisible();

  const sourcePosts = backend.seen.filter(
    (req) =>
      req.method === "POST" && /\/job-source-versions$/u.test(req.pathname),
  );
  expect(sourcePosts).toHaveLength(2);
  expect(
    (sourcePosts[1]?.body as { expected_revision?: number } | null)
      ?.expected_revision,
  ).toBe(3);
  expect(sourcePosts[1]?.idempotencyKey).not.toBe(
    sourcePosts[0]?.idempotencyKey,
  );
  expect(errors).toEqual([]);
});

test("Lỗi 7: while step-4 source retry is in flight, switching to another position is locked and no notice leaks onto it", async ({
  page,
}) => {
  let sourceAttempts = 0;
  const retryHandle: { release: (() => void) | null } = { release: null };
  let retryStarted = false;
  const retryGate = new Promise<void>((resolve) => {
    retryHandle.release = resolve;
  });
  const { errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateSource: async (route, _request, proceed) => {
        sourceAttempts += 1;
        if (sourceAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm bận khi ghi nguồn.",
          });
          return;
        }
        retryStarted = true;
        await retryGate;
        await proceed();
      },
    },
  );

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí Khóa Khi Thử Lại");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD bài thử Lỗi 7.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const retryBtn = page.getByRole("button", {
    name: "Thử lại ghi nguồn",
    exact: true,
  });
  await retryBtn.click();
  await expect.poll(() => retryStarted).toBe(true);

  // Clicking another position in the list while retry is running is blocked.
  const otherPosBtn = page.getByRole("button", {
    name: /Vị trí hiện có Alpha/u,
  });
  await expect(otherPosBtn).toBeDisabled();
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Vị trí Khóa Khi Thử Lại", exact: true }),
  ).toBeVisible();

  retryHandle.release?.();
  await expect(retryBtn).toHaveCount(0);
  await expect(
    page.getByText("Đã duyệt nguồn.", { exact: true }),
  ).toBeVisible();
  await otherPosBtn.click();
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Vị trí hiện có Alpha", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Đã tạo vị trí và duyệt mô tả công việc, nhưng chưa ghi được nguồn",
    ),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Lỗi 8: step-4 source failure deferred behind an unsaved draft shows the incomplete-source title", async ({
  page,
}) => {
  const { errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-beta",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateSource: async (route) => {
        await json(route, 503, {
          code: "TEMPORARY_FAILURE",
          message: "Máy chủ tạm bận khi ghi nguồn.",
        });
      },
    },
  );

  // Leave an unsaved draft on comp-beta.
  await page
    .getByRole("button", { name: /Vị trí hiện có Công ty Beta/u })
    .click();
  await page
    .getByRole("textbox", { name: "Nội dung JD", exact: true })
    .fill("Nháp JD chưa lưu ở Beta");

  // Go to Overview and create a position in comp-beta with JD (step 4 fails).
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#overview");
  });
  await expect(page).toHaveURL(/#overview$/u);
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await pickCompany(
    dialog.getByRole("combobox", { name: "Công ty khách hàng", exact: true }),
    "comp-beta",
  );
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí Bước 4 Hoãn Mở");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD bước 4 hoãn mở.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page).toHaveURL(/#positions\/comp-beta$/u);
  await expect(
    page.getByText(
      "Đã tạo vị trí và duyệt mô tả công việc, nhưng chưa ghi được nguồn",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Mở vị trí vừa tạo", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("Lỗi 9: Overview launcher surfaces a background run on return and offers Mở vị trí vừa tạo once it finishes", async ({
  page,
}) => {
  const position = heldIdempotentStep();
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
      startView: "overview",
    },
    {
      onCreatePosition: async (route, request, proceed) => {
        await position.released;
        await position.guard(route, request, proceed);
      },
    },
  );

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí Tổng Quan Chạy Nền");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect
    .poll(
      () =>
        backend.seen.filter(
          (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
        ).length,
    )
    .toBe(1);

  // Leave Overview while POST is in flight, then return.
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-beta");
  });
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#overview");
  });
  await expect(
    page.getByText("Lần tạo vị trí trước vẫn đang chờ máy chủ trả lời", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Tạo vị trí", exact: true }),
  ).toHaveAttribute("aria-disabled", "true");

  // Release POST -> Overview displays Mở vị trí vừa tạo.
  position.release();
  const openBtn = page.getByRole("button", {
    name: "Mở vị trí vừa tạo",
    exact: true,
  });
  await expect(openBtn).toBeVisible();
  await openBtn.click();
  await expect(page).toHaveURL(/#positions\/comp-alpha$/u);
  await expect(
    page.getByRole("article").getByRole("heading", {
      name: "Vị trí Tổng Quan Chạy Nền",
      exact: true,
    }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("Lỗi 10: Overview dialog loads field limits and blocks an over-length JD before any POST", async ({
  page,
}) => {
  const { backend, errors } = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write", "company.write"],
    role: "recruiter",
    startView: "overview",
  });

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  const jdBox = dialog.getByRole("textbox", {
    name: "Nội dung mô tả công việc (JD)",
    exact: true,
  });

  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí JD Quá Dài");
  await jdBox.fill("x".repeat(20_001));
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();

  await expect(
    dialog.getByText(/^Mô tả công việc tối đa 20000 ký tự, hiện có 20001\./u),
  ).toBeVisible();
  await expect(jdBox).toHaveAttribute("aria-invalid", "true");
  expect(backend.seen.filter((req) => req.method === "POST")).toHaveLength(0);
  expect(errors).toEqual([]);
});

test("Lỗi 11: step-4 failure with custom usage right hides C5 and Thử lại ghi nguồn sends the custom license", async ({
  page,
}) => {
  let sourceAttempts = 0;
  const customRight = "Chỉ dùng đến 31/12, không chia sẻ";
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreateSource: async (route, _request, proceed) => {
        sourceAttempts += 1;
        if (sourceAttempts === 1) {
          await json(route, 503, {
            code: "TEMPORARY_FAILURE",
            message: "Máy chủ tạm bận khi ghi nguồn.",
          });
          return;
        }
        await proceed();
      },
    },
  );

  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí Quyền Riêng");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD có điều kiện sử dụng riêng.");
  await dialog
    .getByRole("textbox", { name: "Quyền sử dụng JD", exact: true })
    .fill(customRight);
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const retryBtn = page.getByRole("button", {
    name: "Thử lại ghi nguồn",
    exact: true,
  });
  await expect(retryBtn).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Dùng JD đã duyệt làm nguồn",
      exact: true,
    }),
  ).toHaveCount(0);

  await retryBtn.click();
  await expect(retryBtn).toHaveCount(0);
  const sourcePosts = backend.seen.filter(
    (req) =>
      req.method === "POST" && /\/job-source-versions$/u.test(req.pathname),
  );
  expect(sourcePosts).toHaveLength(2);
  expect((sourcePosts[1]?.body as { license?: string } | null)?.license).toBe(
    customRight,
  );
  expect(errors).toEqual([]);
});

test("Lỗi 12: quick-create opens Tiêu chí when JD is filled and Mô tả when JD is left blank, from Overview and PositionWorkspace", async ({
  page,
}) => {
  // 1. From Overview without JD -> opens Mô tả.
  const run1 = await mountWorkspace(page, {
    companyId: "comp-alpha",
    permissions: ["position.read", "position.write"],
    role: "recruiter",
    startView: "overview",
  });
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Tổng Quan Không JD");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Tổng Quan Không JD", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Mô tả", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  // 2. From PositionWorkspace without JD -> opens Mô tả.
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Màn Vị Trí Không JD");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Màn Vị Trí Không JD", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Mô tả", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  // 3. From PositionWorkspace WITH JD -> opens Tiêu chí.
  await page.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Tạo vị trí", exact: true });
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Màn Vị Trí Có JD");
  await dialog
    .getByRole("textbox", {
      name: "Nội dung mô tả công việc (JD)",
      exact: true,
    })
    .fill("JD đầy đủ.");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Màn Vị Trí Có JD", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Tiêu chí", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  expect(run1.errors).toEqual([]);
});

test("Lỗi 14: a background-created position opened by handoff does not swallow a later openPosition request for it", async ({
  page,
}) => {
  const position = heldIdempotentStep();
  const { backend, errors } = await mountWorkspace(
    page,
    {
      companyId: "comp-alpha",
      permissions: ["position.read", "position.write"],
      role: "recruiter",
    },
    {
      onCreatePosition: async (route, request, proceed) => {
        await position.released;
        await position.guard(route, request, proceed);
      },
    },
  );
  const dialog = await openAlphaAfterBeta(page);
  await dialog
    .getByRole("textbox", { name: "Tên vị trí tuyển dụng", exact: true })
    .fill("Vị trí Handoff Mở Lại");
  await dialog.getByRole("button", { name: "Tạo vị trí", exact: true }).click();
  await expect
    .poll(
      () =>
        backend.seen.filter(
          (req) => req.method === "POST" && req.pathname.endsWith("/positions"),
        ).length,
    )
    .toBe(1);

  // Leave comp-alpha while POST is held; finish as createdAway so handoff opens P without openRequest.
  await page.evaluate(() => {
    window.history.back();
  });
  await expect(
    page.getByText("Vị trí hiện có Công ty Beta").first(),
  ).toBeVisible();
  position.release();
  await page.waitForTimeout(100);

  await page.evaluate(() => {
    window.quickPositionProbe.navigate("#positions/comp-alpha");
  });
  const headingP = page
    .getByRole("article")
    .getByRole("heading", { name: "Vị trí Handoff Mở Lại", exact: true });
  await expect(headingP).toBeVisible();

  // Select Q, then request opening P once via openPosition -> P opens on the first try.
  await page.getByRole("button", { name: /Vị trí hiện có Alpha/u }).click();
  await expect(
    page
      .getByRole("article")
      .getByRole("heading", { name: "Vị trí hiện có Alpha", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    window.quickPositionProbe.openPosition("comp-alpha", "pos-new-1");
  });
  await expect(headingP).toBeVisible();
  expect(errors).toEqual([]);
});
