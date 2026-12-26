import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const h = HarnessReact.createElement;

const hadWindow = "window" in globalThis;
if (!hadWindow) {
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
}
const { MemorySessionState } = loadTsxModule(
  "packages/api-client/src/session.ts",
);
const { CandidateDialog } = loadTsxModule(
  "apps/desktop/src/candidates/dialog.tsx",
);
const { CandidateWorkspace } = loadTsxModule(
  "apps/desktop/src/candidates/workspace.tsx",
);
const { CandidateRequestError } = loadTsxModule(
  "apps/desktop/src/candidates/client.ts",
);
const { candidateCommands } = loadTsxModule(
  "apps/desktop/src/candidates/commands.ts",
);
const { PdfUploads, usePdfUploads } = loadTsxModule(
  "apps/desktop/src/documents/uploads.tsx",
);
const { RescoreAction } = loadTsxModule(
  "apps/desktop/src/screening/rescore.tsx",
);
const { IntakeDialog } = loadTsxModule(
  "apps/desktop/src/screening/intake-dialog.tsx",
);
const { intakePorts, previewDraftRow } = loadTsxModule(
  "apps/desktop/src/screening/client.ts",
);
const { IntakeError } = loadTsxModule(
  "apps/desktop/src/screening/orchestrator.ts",
);
const { ScreeningBoardPage } = loadTsxModule(
  "apps/desktop/src/screening/board.tsx",
);
const { setBlindScoring } = loadTsxModule(
  "apps/desktop/src/applications/blind.ts",
);
const { BlindNameProvider } = loadTsxModule(
  "apps/desktop/src/applications/review/blind-pane.tsx",
);
const { FactChips } = loadTsxModule(
  "apps/desktop/src/applications/review/fact-chips.tsx",
);
const { ApplicationsWorkspace } = loadTsxModule(
  "apps/desktop/src/applications/workspace.tsx",
);
const { StageControl } = loadTsxModule(
  "apps/desktop/src/applications/review/stage-control.tsx",
);
const { applicationCommands } = loadTsxModule(
  "apps/desktop/src/applications/commands.ts",
);
const { useShellAccess } = loadTsxModule(
  "apps/desktop/src/use-shell-access.ts",
);
const { PdfFacts } = loadTsxModule("apps/desktop/src/documents/facts.tsx");
const { useAssessmentDraft } = loadTsxModule(
  "apps/desktop/src/applications/review/use-assessment-draft.ts",
);
const { usePositionCommandRunner } = loadTsxModule(
  "apps/desktop/src/positions/use-position-command-runner.ts",
);
const { RequestFailure, read } = loadTsxModule(
  "apps/desktop/src/positions/workspace-store.ts",
);
const { useCompanyWorkspace } = loadTsxModule(
  "apps/desktop/src/companies/use-workspace.ts",
);
const { staffAuthorityKey } = loadTsxModule(
  "packages/api-client/src/company.ts",
);
const { draftOf } = loadTsxModule("apps/desktop/src/companies/form.tsx");
const { RubricAssistant } = loadTsxModule(
  "apps/desktop/src/positions/rubric-assistant.tsx",
);
const { BackupPanel } = loadTsxModule(
  "apps/desktop/src/settings/backup-panel.tsx",
);
if (!hadWindow) {
  delete globalThis.window;
}

function readJson(request) {
  return new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      resolve(text ? JSON.parse(text) : null);
    });
  });
}

async function withHttpServer(handler, run) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    await run(origin);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

function makeSession(origin, overrides = {}) {
  const { token = "synthetic-token", ...identityOverrides } = overrides;
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-staff",
    role: "recruiter",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    ...identityOverrides,
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-hard-test-r1",
    mode: "standalone",
    origin,
    timeoutMs: 2000,
  });
  const ticket = session.ticket();
  const accepted = session.accept(ticket, { token, identity });
  assert.equal(accepted, true);
  return { session, identity, ticket };
}

function createDeferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test("a dialog stays open while its command is being sent, and an empty batch is not sent", async () => {
  let closed = 0;
  const dialogView = mount(CandidateDialog, {
    title: "Kiểm tra",
    pending: true,
    onClose: () => {
      closed += 1;
    },
    children: h("p", null, "Nội dung"),
  });
  try {
    window.dispatchEvent({
      type: "keydown",
      key: "Escape",
      preventDefault() {},
    });
    await dialogView.flush();
    assert.equal(closed, 0);
    let prevented = false;
    const dialogNode = dialogView.find((n) => n.props.role === "dialog");
    assert.ok(dialogNode);
    dialogNode.props.onEscapeKeyDown({
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(prevented, true);

    dialogView.rerender({
      title: "Kiểm tra",
      pending: false,
      onClose: () => {
        closed += 1;
      },
      children: h("p", null, "Nội dung"),
    });
    window.dispatchEvent({
      type: "keydown",
      key: "Escape",
      preventDefault() {},
    });
    await dialogView.flush();
    assert.equal(closed, 1);
  } finally {
    dialogView.unmount();
  }

  const rescoreKeys = [];
  const firstArrived = createDeferred();
  const firstRelease = createDeferred();
  let intakeRunPosts = 0;

  await withHttpServer(
    (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/staff/v1/screening-runs/run-1/rescore") {
        rescoreKeys.push(req.headers["idempotency-key"]);
        if (rescoreKeys.length === 1) {
          firstArrived.resolve();
          void firstRelease.promise.then(() => {
            res.statusCode = 503;
            res.end(JSON.stringify({ code: "DATABASE_UNAVAILABLE" }));
          });
          return;
        }
        res.statusCode = 503;
        res.end(JSON.stringify({ code: "DATABASE_UNAVAILABLE" }));
        return;
      }
      if (req.url === "/staff/v1/candidates/metadata") {
        const kinds = ["source", "consent", "retention", "erasure", "resource"];
        res.end(
          JSON.stringify({
            next_after: null,
            source_kinds: ["staff_entry"],
            constraints: {
              name_characters: 120,
              email_characters: 160,
              phone_characters: 40,
              source_characters: 500,
              reason_characters: 500,
              search_characters: 120,
            },
            policies: kinds.map((kind) => ({
              id: `pol-${kind}`,
              kind,
              version: "v1",
              description: `Chính sách ${kind}`,
              owner_role: "admin",
              expires_at: "2099-01-01T00:00:00Z",
              source_kinds: ["staff_entry"],
            })),
          }),
        );
        return;
      }
      if (req.url === "/staff/v1/screening-runs") {
        intakeRunPosts += 1;
        res.statusCode = 500;
        res.end("{}");
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session } = makeSession(origin);
      const board = {
        run: {
          id: "run-1",
          company_id: "comp-1",
          position_id: "pos-1",
          position_title: "Kỹ sư Backend",
          title: "Lô 1",
          rubric_version: 1,
          created_at: "2026-12-10T08:00:00Z",
          source: null,
        },
        items: [],
        partial_rule: { min_weight_percent: 60, min_known: 2 },
        ai_ms_per_cv: null,
        newer_rubric: { rubric_version: 2, rescore_run_id: null },
      };

      const rescoreView = mount(RescoreAction, {
        session,
        board,
        canWrite: true,
        blocked: false,
      });
      try {
        const trigger = rescoreView.find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Xem thứ tự theo tiêu chí mới"),
        );
        assert.ok(trigger);
        trigger.props.onClick();
        await rescoreView.flush();

        const form = rescoreView.find((n) => n.type === "form");
        assert.ok(form);
        form.props.onSubmit({ preventDefault() {} });
        await firstArrived.promise;
        await rescoreView.flush();

        const closeBtn = rescoreView.find(
          (n) => n.type === "button" && n.text() === "Đóng",
        );
        assert.equal(closeBtn?.props.disabled, true);

        // Escape and duplicate submit must both be ignored while pending.
        window.dispatchEvent({
          type: "keydown",
          key: "Escape",
          preventDefault() {},
        });
        form.props.onSubmit({ preventDefault() {} });
        await rescoreView.flush();
        assert.ok(rescoreView.find((n) => n.props.role === "dialog"));
        assert.equal(rescoreKeys.length, 1);

        firstRelease.resolve();
        await rescoreView.waitFor(() => {
          const btn = rescoreView.find(
            (n) => n.type === "button" && n.text() === "Đóng",
          );
          return btn !== null && !btn.props.disabled;
        });

        const retryForm = rescoreView.find((n) => n.type === "form");
        assert.ok(retryForm);
        retryForm.props.onSubmit({ preventDefault() {} });
        await rescoreView.waitFor(() => rescoreKeys.length === 2);
        assert.equal(rescoreKeys[1], rescoreKeys[0]);
      } finally {
        rescoreView.unmount();
      }

      const intakeView = mount(IntakeDialog, {
        session,
        positionId: "pos-1",
        positionTitle: "Kỹ sư Backend",
        progressIntervalMs: 5000,
        syntheticAttestation: false,
        onClose() {},
        onStarted() {},
      });
      try {
        await intakeView.waitFor(
          () => !intakeView.text().includes("Đang tải chính sách ứng viên"),
        );
        const form = intakeView.find((n) => n.type === "form");
        assert.ok(form);
        form.props.onSubmit({ preventDefault() {} });
        await intakeView.flush();
        assert.equal(intakeRunPosts, 0);
        assert.equal(
          intakeView.text().includes("Chọn loại nguồn, ghi nhận nguồn"),
          false,
        );
      } finally {
        intakeView.unmount();
        session.clear();
      }
    },
  );
});

test("the board regains write access after an outage and resends an AI run under its key", async () => {
  let accessCalls = 0;
  let boardCalls = 0;
  let activeIdentity = null;
  const rerunKeys = [];
  const rerunStatuses = [503, 409, 200];
  const aiPath =
    "/staff/v1/screening-runs/run-1/items/app-failed/ai-assessments";

  await withHttpServer(
    (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/staff/v1/access") {
        accessCalls += 1;
        if (accessCalls === 1) {
          res.statusCode = 503;
          res.end("{}");
          return;
        }
        res.end(
          JSON.stringify({
            identity: activeIdentity,
            permissions: ["candidate.read", "candidate.write"],
          }),
        );
        return;
      }
      if (req.url === "/staff/v1/screening-runs/run-1/board") {
        boardCalls += 1;
        if (boardCalls === 1) {
          res.statusCode = 503;
          res.end("{}");
          return;
        }
        res.end(
          JSON.stringify({
            run: {
              id: "run-1",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lô kiểm thử",
              rubric_version: 1,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: [
              {
                application_id: "app-failed",
                candidate_id: "cand-1",
                candidate_name: "Nguyễn Văn Mẫu",
                stage: "received",
                integrity: { count: 0, codes: [] },
                rubric_version: 1,
                rubric_matches_run: true,
                document: {
                  upload: "ready",
                  document_id: "doc-1",
                  extraction: "complete",
                },
                confirmed: null,
                confirmed_elsewhere: null,
                ai_job: {
                  id: "job-1",
                  state: "failed",
                  created_at: "2026-12-10T08:00:00Z",
                  started_at: "2026-12-10T08:00:00Z",
                  finished_at: "2026-12-10T08:01:00Z",
                  step: null,
                  step_started_at: null,
                  error_code: "AI_TIMEOUT",
                  error_message: "Hết thời gian.",
                },
                pinned_job: null,
                ai_proposal: null,
                ai_estimate: null,
                ai_partial_estimate: null,
                ai_coverage: null,
              },
            ],
            partial_rule: { min_weight_percent: 60, min_known: 2 },
            ai_ms_per_cv: null,
            newer_rubric: null,
          }),
        );
        return;
      }
      if (req.url === aiPath) {
        rerunKeys.push(req.headers["idempotency-key"]);
        const status = rerunStatuses.shift() ?? 200;
        res.statusCode = status;
        res.end(
          JSON.stringify(
            status === 200
              ? { job: { id: "job-2" } }
              : { code: "CONFLICT", message: "Chưa xếp hàng được." },
          ),
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session, identity } = makeSession(origin);
      activeIdentity = identity;
      const prevDocument = globalThis.document;
      globalThis.document = {
        hidden: false,
        activeElement: null,
        querySelector: () => null,
        getElementById: () => null,
        addEventListener() {},
        removeEventListener() {},
        documentElement: {
          dataset: {},
          style: { colorScheme: "" },
          classList: {
            add() {},
            remove() {},
            contains: () => false,
            toggle: () => false,
          },
        },
      };
      const baseProps = {
        session,
        runId: "run-1",
        blocked: true,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
      };
      const view = mount(ScreeningBoardPage, baseProps);
      const findBtn = (label) =>
        view.find((n) => n.type === "button" && n.text() === label);
      try {
        await view.flush();
        assert.equal(accessCalls, 0);

        view.rerender({ ...baseProps, blocked: false });
        await view.waitFor(() => findBtn("Thử lại") !== null);
        assert.equal(accessCalls, 1);

        const retryBtn = findBtn("Thử lại");
        assert.ok(retryBtn);
        retryBtn.props.onClick();

        await view.waitFor(() => findBtn("Chạy lại AI") !== null);
        assert.equal(accessCalls, 2);

        const clickRerun = async (expectedCount) => {
          const btn = findBtn("Chạy lại AI");
          assert.ok(btn);
          btn.props.onClick();
          await view.waitFor(() => {
            const current = findBtn("Chạy lại AI");
            return (
              rerunKeys.length === expectedCount &&
              current !== null &&
              !current.props.disabled
            );
          });
        };

        await clickRerun(1);
        await clickRerun(2);
        assert.equal(
          rerunKeys[1],
          rerunKeys[0],
          "503 unknown outcome must reuse Idempotency-Key on retry",
        );
        await clickRerun(3);
        assert.notEqual(
          rerunKeys[2],
          rerunKeys[1],
          "409 refusal must rotate Idempotency-Key on next attempt",
        );
      } finally {
        view.unmount();
        session.clear();
        if (prevDocument === undefined) delete globalThis.document;
        else globalThis.document = prevDocument;
      }
    },
  );
});

test("the fact search under blind scoring sees only the redacted text, in any Unicode form", async () => {
  const realName = "Nguyễn Minh Anh";
  const context = {
    application_id: "app-1",
    archived: false,
    ai: "idle",
    ai_reason: null,
    criteria: [],
    current_revision: 0,
    evidence_policy: {
      levels_by_citations: [3, 4, 5],
      experience_kinds: ["work_period"],
      skill_only_max_level: 2,
    },
    facts: [
      {
        review_id: "f-1",
        document_id: "doc-1",
        kind: "skill",
        alias: null,
        value: null,
        quote: `${realName.normalize("NFD")} dùng Python`,
        page: 1,
      },
    ],
    history: [],
    job: null,
    proposal: null,
    reason_characters: 500,
    reviewable_facts: 0,
    rubric_id: "rub-1",
    rubric_version: 1,
    unavailable_reason: null,
  };

  setBlindScoring(true);
  const view = mount(
    () =>
      h(
        BlindNameProvider,
        { value: realName },
        h(FactChips, {
          context,
          title: "Python",
          cited: [],
          disabled: false,
          onChange() {},
        }),
      ),
    {},
  );
  try {
    const searchInput = view.find(
      (n) => n.type === "input" && n.props.type === "search",
    );
    assert.ok(searchInput);

    // Typing the real name must NOT match any fact in blind mode.
    searchInput.props.onChange({ target: { value: "Nguyễn Minh Anh" } });
    await view.flush();
    assert.ok(view.text().includes("Không có thông tin khớp bộ lọc."));

    // Searching the visible redacted marker finds the fact.
    searchInput.props.onChange({ target: { value: "[đã ẩn]" } });
    await view.flush();
    assert.ok(view.text().includes("[đã ẩn] dùng Python"));

    // Searching with NFD Vietnamese diacritics matches NFC kind label.
    searchInput.props.onChange({
      target: { value: "Kỹ năng".normalize("NFD") },
    });
    await view.flush();
    assert.ok(view.text().includes("[đã ẩn] dùng Python"));
  } finally {
    view.unmount();
    setBlindScoring(false);
  }
});

test("the applications screen is usable again when the record changes during a request", async () => {
  const postArrived = createDeferred();
  const postRelease = createDeferred();

  await withHttpServer(
    (req, res) => {
      res.setHeader("Content-Type", "application/json");
      const isApps = req.url.startsWith("/staff/v1/applications");
      if (req.method === "GET" && isApps) {
        res.end(
          JSON.stringify({
            items: [],
            next_after: null,
            constraints: { reason_characters: 500 },
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url === "/staff/v1/applications") {
        postArrived.resolve();
        void postRelease.promise.then(() => {
          res.end(
            JSON.stringify({
              application: {
                id: "app-new",
                candidate_id: "cand-1",
                company_id: "comp-1",
                company_name: "Công ty A",
                position_id: "pos-1",
                position_title: "Backend",
                stage: "received",
                stage_label: "Đã tiếp nhận",
                revision: 1,
                score: null,
                archived_at: null,
                created_at: "2026-12-20T09:00:00Z",
                updated_at: "2026-12-20T09:00:00Z",
              },
            }),
          );
        });
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session, identity, ticket } = makeSession(origin);
      const authority = staffAuthorityKey(session);
      assert.ok(authority);
      const candidate = {
        id: "cand-1",
        display_name: "Nguyễn Văn A",
        consent_status: "active",
        archived_at: null,
        scope_id: "scope-1",
        privacy_epoch: "epoch-1",
        revision: 1,
      };
      const access = {
        identity,
        permissions: [
          "candidate.read",
          "candidate.write",
          "company.read",
          "position.read",
        ],
      };
      const op = {
        kind: "create",
        ticket,
        key: randomUUID(),
        authority,
        candidateId: candidate.id,
        scopeId: candidate.scope_id,
        privacyEpoch: candidate.privacy_epoch,
        selectionAtStart: null,
        body: { candidate_id: candidate.id, position_id: "pos-1" },
        active: false,
        completion: null,
      };
      assert.equal(applicationCommands.begin(session, candidate.id, op), true);

      const baseProps = {
        session,
        candidate,
        access,
        blocked: false,
        onOpenCandidate() {},
      };
      const view = mount(ApplicationsWorkspace, baseProps);
      try {
        await view.waitFor(() =>
          view.text().includes("Ứng viên chưa được đưa vào vị trí nào"),
        );
        const retryBtn = view.find(
          (n) => n.type === "button" && n.text() === "Kiểm tra lại",
        );
        assert.ok(retryBtn);
        retryBtn.props.onClick();
        await postArrived.promise;
        await view.flush();
        assert.ok(view.text().includes("Đang chờ kết quả lưu."));

        // Candidate privacy_epoch changes while POST is still in flight.
        view.rerender({
          ...baseProps,
          candidate: { ...candidate, privacy_epoch: "epoch-2" },
        });
        await view.flush();
        postRelease.resolve();
        await view.waitFor(() => {
          const btn = view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Đưa vào vị trí tuyển dụng"),
          );
          return btn !== null && !btn.props.disabled;
        });
      } finally {
        applicationCommands.purge(session);
        view.unmount();
        session.clear();
      }
    },
  );
});

test("a late access answer for the previous account is ignored", async () => {
  const focusArrived = createDeferred();
  const focusRelease = createDeferred();
  let callsA = 0;
  let idA = null;
  let idB = null;

  await withHttpServer(
    (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/staff/v1/access") {
        if (req.headers.authorization === "Bearer tok-a") {
          callsA += 1;
          if (callsA === 1) {
            res.end(
              JSON.stringify({ identity: idA, permissions: ["support.read"] }),
            );
            return;
          }
          focusArrived.resolve();
          void focusRelease.promise.then(() => {
            if (!res.destroyed && !res.writableEnded) {
              res.statusCode = 503;
              res.end("{}");
            }
          });
          return;
        }
        res.end(
          JSON.stringify({
            identity: idB,
            permissions: ["support.read", "announcement.read"],
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const a = makeSession(origin, { login_name: "user-a", token: "tok-a" });
      const b = makeSession(origin, { login_name: "user-b", token: "tok-b" });
      idA = a.identity;
      idB = b.identity;

      const access = { session: a.session, recheck: async () => true };
      let latest = null;
      function Probe({ snapshot }) {
        latest = useShellAccess(access, snapshot, false);
        return null;
      }

      const snapA = {
        state: "active",
        message: "",
        pending: false,
        identity: a.identity,
      };
      const snapB = {
        state: "active",
        message: "",
        pending: false,
        identity: b.identity,
      };

      const view = mount(Probe, { snapshot: snapA });
      try {
        await view.waitFor(
          () =>
            latest?.activeShellAccess.state === "ready" &&
            latest.activeShellAccess.value?.identity.user_id ===
              a.identity.user_id,
        );

        // Trigger a manual refresh (no AbortSignal) for Account A, then switch to B.
        const stalePromise = latest.refreshShellAccess();
        await focusArrived.promise;

        access.session = b.session;
        view.rerender({ snapshot: snapB });
        await view.waitFor(
          () =>
            latest?.activeShellAccess.state === "ready" &&
            latest.activeShellAccess.value?.identity.user_id ===
              b.identity.user_id,
        );

        // Account A's stale request now fails with 503: Account B must stay ready.
        focusRelease.resolve();
        await stalePromise;
        await view.flush();
        assert.equal(latest.activeShellAccess.state, "ready");
        assert.equal(
          latest.activeShellAccess.value?.identity.user_id,
          b.identity.user_id,
        );
      } finally {
        view.unmount();
        a.session.clear();
        b.session.clear();
      }
    },
  );
});

test("a fact review is resent under its key only when it is unchanged", async () => {
  const posts = [];
  const factsBase = "/staff/v1/candidates/cand-1/pdfs/doc-1/extraction";

  await withHttpServer(
    async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "GET" && req.url.startsWith(`${factsBase}/facts`)) {
        res.end(
          JSON.stringify({
            facts: [
              {
                item: 1,
                assertion: {
                  kind: "skill",
                  alias: "Python",
                  quote: "5 năm Python",
                  polarity: "asserted",
                  locator: { page: 1 },
                  quantity: null,
                },
                history: [],
              },
            ],
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url.startsWith(`${factsBase}/facts/1`)) {
        const body = await readJson(req);
        posts.push({ key: req.headers["idempotency-key"], body });
        if (posts.length <= 2) {
          res.statusCode = 503;
          res.end(
            JSON.stringify({
              code: "DATABASE_UNAVAILABLE",
              message: "Tạm bận.",
            }),
          );
          return;
        }
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session } = makeSession(origin);
      const view = mount(PdfFacts, {
        session,
        target: { candidate_id: "cand-1", revision: 1 },
        documentId: "doc-1",
        canWrite: true,
        goTo() {},
      });
      try {
        await view.waitFor(
          () =>
            view.find(
              (n) =>
                n.type === "button" &&
                n.props["aria-label"] === "Đúng: Kỹ năng Python",
            ) !== null,
        );

        const confirmBtn = () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.props["aria-label"] === "Đúng: Kỹ năng Python",
          );
        const rejectBtn = () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.props["aria-label"] === "Bỏ: Kỹ năng Python",
          );

        confirmBtn().props.onClick();
        await view.waitFor(
          () => posts.length === 1 && !confirmBtn().props["aria-disabled"],
        );

        confirmBtn().props.onClick();
        await view.waitFor(
          () => posts.length === 2 && !confirmBtn().props["aria-disabled"],
        );
        assert.equal(posts[1].key, posts[0].key);
        assert.equal(posts[1].body.decision, "confirmed");

        rejectBtn().props.onClick();
        await view.waitFor(() => posts.length === 3);
        assert.equal(posts[2].body.decision, "rejected");
        assert.notEqual(
          posts[2].key,
          posts[1].key,
          "changing decision after 503 must mint a fresh Idempotency-Key",
        );
      } finally {
        view.unmount();
        session.clear();
      }
    },
  );
});

test("an assessment is resent under its key only when it is unchanged", async () => {
  const posts = [];

  await withHttpServer(
    async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (
        req.method === "GET" &&
        req.url === "/staff/v1/applications/app-1/assessments"
      ) {
        res.end(
          JSON.stringify({
            application_id: "app-1",
            archived: false,
            ai: "idle",
            ai_reason: null,
            criteria: [
              {
                key: "python",
                title: "Python",
                description: "Python",
                weight: "100",
                mandatory: null,
                levels: [1, 2, 3, 4, 5].map((level) => ({
                  level,
                  description: `Mức ${String(level)}`,
                })),
              },
            ],
            current_revision: 0,
            evidence_policy: {
              levels_by_citations: [3, 4, 5],
              experience_kinds: ["work_period"],
              skill_only_max_level: 2,
            },
            facts: [],
            history: [],
            job: null,
            proposal: null,
            reason_characters: 500,
            reviewable_facts: 0,
            rubric_id: "rub-1",
            rubric_version: 1,
            unavailable_reason: null,
          }),
        );
        return;
      }
      if (
        req.method === "POST" &&
        req.url === "/staff/v1/applications/app-1/assessments"
      ) {
        const body = await readJson(req);
        posts.push({ key: req.headers["idempotency-key"], body });
        if (posts.length <= 2) {
          res.statusCode = 503;
          res.end(
            JSON.stringify({
              code: "DATABASE_UNAVAILABLE",
              message: "Tạm bận.",
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            assessment: {
              id: "rev-1",
              application_id: "app-1",
              revision: 1,
              previous_id: null,
              rubric_definition_id: "rub-1",
              actor_id: "u1",
              actor_login_name: "staff",
              created_at: "2026-12-20T10:00:00+07:00",
              total: "4.00",
              exact_total: "4",
              recommendation: "tot",
              mandatory: {},
              reasons: [],
              reason: body.reason ?? null,
              ai_proposal_id: body.ai_proposal_id ?? null,
              ratings: body.ratings.map((r) => ({
                criterion_key: r.criterion_key,
                level: r.level,
                source: "staff",
                evidence_confirmed: r.evidence_confirmed,
                override_reason: r.override_reason ?? null,
                evidence: [],
              })),
            },
            replayed: false,
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session } = makeSession(origin);
      let latest = null;
      function Probe() {
        latest = useAssessmentDraft(session, "app-1", 0);
        return null;
      }

      const view = mount(Probe, {});
      try {
        await view.waitFor(() => latest?.context !== null);
        latest.setAllEvidence(true);
        latest.setLevel("python", 3);
        await view.flush();

        await latest.save();
        await view.flush();
        await latest.save();
        await view.flush();
        assert.equal(posts.length, 2);
        assert.equal(posts[1].key, posts[0].key);
        assert.equal(posts[0].body.ratings[0].level, 3);

        latest.setLevel("python", 4);
        await view.flush();
        await latest.save();
        await view.flush();
        assert.equal(posts.length, 3);
        assert.equal(posts[2].body.ratings[0].level, 4);
        assert.notEqual(
          posts[2].key,
          posts[1].key,
          "editing ratings after 503 must mint a fresh Idempotency-Key",
        );
      } finally {
        view.unmount();
        session.clear();
      }
    },
  );
});

test("position and company commands keep their key after a timeout or throttle", async () => {
  // Part A: usePositionCommandRunner
  const posSession = makeSession("http://127.0.0.1:1").session;
  const posAuthority = staffAuthorityKey(posSession);
  assert.ok(posAuthority);
  const posKeys = [];
  const statuses = [408, 429, 400];
  let posRunner = null;
  function PositionProbe() {
    posRunner = usePositionCommandRunner({
      session: posSession,
      authority: posAuthority,
      scopeKey: "scope-pos-1",
      store: new Map(),
      selected: "pos-1",
      canWrite: true,
      conflict: false,
      aliveRef: { current: true },
      viewRef: { current: 1 },
      currentSelectedRef: { current: "pos-1" },
      writeAllowedRef: { current: true },
      restoredRef: { current: undefined },
      onPositionSaved() {},
      onSourceSaved() {},
      onRubricSaved() {},
      onClearCommandUi() {},
      onSetReport() {},
      onSetConflict() {},
      onRestoreConflict() {},
      onSetLoading() {},
      onSetMessage() {},
      onSetSuccess() {},
      onSetRestoredResult() {},
      onRefresh() {},
    });
    return null;
  }

  const posView = mount(PositionProbe, {});
  try {
    await posRunner.send(async (key) => {
      posKeys.push(key);
      const status = statuses.shift() ?? 400;
      throw new RequestFailure(status, "Thử lại.");
    });
    await posView.flush();
    assert.equal(posRunner.uncertain, true);
    assert.equal(posRunner.hasPendingCommand, true);

    await posRunner.send();
    await posView.flush();
    assert.equal(posRunner.uncertain, true);
    assert.equal(posRunner.hasPendingCommand, true);
    assert.equal(posKeys[1], posKeys[0]);

    await posRunner.send();
    await posView.flush();
    assert.equal(posRunner.uncertain, false);
    assert.equal(posRunner.hasPendingCommand, false);
    assert.equal(posKeys[2], posKeys[0]);
  } finally {
    posView.unmount();
    posSession.clear();
  }

  // Part B: useCompanyWorkspace
  const compKeys = [];
  const compStatuses = [408, 429, 422, 200];
  let compIdentity = null;

  await withHttpServer(
    (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/staff/v1/access") {
        res.end(
          JSON.stringify({
            identity: compIdentity,
            permissions: ["company.read", "company.write"],
          }),
        );
        return;
      }
      if (req.method === "GET" && req.url.startsWith("/staff/v1/companies")) {
        res.end(
          JSON.stringify({
            items: [],
            next_after: null,
            constraints: {
              name_characters: 200,
              location_characters: 200,
              email_characters: 160,
              phone_characters: 40,
              search_characters: 120,
              max_page_size: 50,
            },
          }),
        );
        return;
      }
      if (req.url.startsWith("/staff/v1/company-owners")) {
        res.end(JSON.stringify({ items: [], next_after: null }));
        return;
      }
      if (req.method === "POST" && req.url === "/staff/v1/companies") {
        compKeys.push(req.headers["idempotency-key"]);
        const status = compStatuses.shift() ?? 200;
        res.statusCode = status;
        res.end(
          JSON.stringify(
            status === 200
              ? {
                  company: {
                    id: "comp-1",
                    name: "Công ty Thử",
                    office_location: null,
                    contact_email: null,
                    contact_phone: null,
                    recruiter_owner_id: null,
                    revision: 1,
                    archived_at: null,
                  },
                  duplicate_suggestions: [],
                }
              : {
                  code: "COMPANY_TEMP_ERROR",
                  message: "Chưa lưu được.",
                  field: null,
                  action: null,
                },
          ),
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session, identity } = makeSession(origin);
      compIdentity = identity;
      let workspace = null;
      function CompanyProbe() {
        workspace = useCompanyWorkspace({
          session,
          selectedId: null,
          onSelect() {},
          blocked: false,
        });
        return null;
      }

      const view = mount(CompanyProbe, {});
      try {
        await view.waitFor(
          () => workspace?.canWrite === true && workspace.page !== null,
        );
        workspace.open("create");
        await view.flush();
        workspace.setDraft({ ...draftOf(null), name: "Công ty Thử" });
        await view.flush();

        await workspace.submit();
        await view.flush();
        assert.equal(workspace.uncertain, true);

        await workspace.submit();
        await view.flush();
        assert.equal(workspace.uncertain, true);
        assert.equal(compKeys[1], compKeys[0]);

        await workspace.submit();
        await view.flush();
        assert.equal(workspace.uncertain, false);
        assert.equal(compKeys[2], compKeys[0]);

        await workspace.submit();
        await view.flush();
        assert.equal(compKeys.length, 4);
        assert.notEqual(
          compKeys[3],
          compKeys[0],
          "definitive 422 refusal must rotate Idempotency-Key on next attempt",
        );
      } finally {
        view.unmount();
        session.clear();
      }
    },
  );
});

test("a citation gone since the panel opened is dropped, and the assessment can be saved again", async () => {
  let removed = false;
  const posts = [];

  await withHttpServer(
    async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (
        req.method === "GET" &&
        req.url === "/staff/v1/applications/app-ev/assessments"
      ) {
        res.end(
          JSON.stringify({
            application_id: "app-ev",
            archived: false,
            ai: "idle",
            ai_reason: null,
            criteria: [
              {
                key: "python",
                title: "Python",
                description: "Python",
                weight: "100",
                mandatory: null,
                levels: [1, 2, 3, 4, 5].map((level) => ({
                  level,
                  description: `Mức ${String(level)}`,
                })),
              },
            ],
            current_revision: 0,
            evidence_policy: {
              levels_by_citations: [3, 4, 5],
              experience_kinds: ["work_period", "job_text"],
              skill_only_max_level: 2,
            },
            facts: removed
              ? [
                  {
                    review_id: "f-kept",
                    document_id: "doc-2",
                    kind: "work_period",
                    alias: null,
                    value: null,
                    quote: "3 năm Python",
                    page: 1,
                  },
                ]
              : [
                  {
                    review_id: "f-removed",
                    document_id: "doc-1",
                    kind: "job_text",
                    alias: null,
                    value: null,
                    quote: "Xây dựng API",
                    page: 1,
                  },
                  {
                    review_id: "f-kept",
                    document_id: "doc-2",
                    kind: "work_period",
                    alias: null,
                    value: null,
                    quote: "3 năm Python",
                    page: 1,
                  },
                ],
            history: [],
            job: null,
            proposal: null,
            reason_characters: 500,
            reviewable_facts: 0,
            rubric_id: "rub-1",
            rubric_version: 1,
            unavailable_reason: null,
          }),
        );
        return;
      }
      if (
        req.method === "POST" &&
        req.url === "/staff/v1/applications/app-ev/assessments"
      ) {
        const body = await readJson(req);
        posts.push({ key: req.headers["idempotency-key"], body });
        if (posts.length === 1) {
          removed = true;
          res.statusCode = 409;
          res.end(
            JSON.stringify({
              code: "ASSESSMENT_EVIDENCE_INVALID",
              message: "Dữ kiện không còn dùng được.",
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            assessment: {
              id: "rev-1",
              application_id: "app-ev",
              revision: 1,
              previous_id: null,
              rubric_definition_id: "rub-1",
              actor_id: "u1",
              actor_login_name: "staff",
              created_at: "2026-12-20T10:00:00+07:00",
              total: "3.00",
              exact_total: "3",
              recommendation: "xem_xet",
              mandatory: {},
              reasons: [],
              reason: body.reason ?? null,
              ai_proposal_id: body.ai_proposal_id ?? null,
              ratings: body.ratings.map((r) => ({
                criterion_key: r.criterion_key,
                level: r.level,
                source: "staff",
                evidence_confirmed: r.evidence_confirmed,
                override_reason: r.override_reason ?? null,
                evidence: r.evidence.map((review_id) => ({
                  review_id,
                  document_id: "doc-2",
                  kind: "work_period",
                  alias: null,
                  value: null,
                  quote: "3 năm Python",
                  page: 1,
                })),
              })),
            },
            replayed: false,
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session } = makeSession(origin);
      let latest = null;
      function Probe() {
        latest = useAssessmentDraft(session, "app-ev", 0);
        return null;
      }
      const view = mount(Probe, {});
      try {
        await view.waitFor(() => latest?.context?.facts.length === 2);
        latest.setFacts("python", ["f-removed", "f-kept"]);
        latest.setLevel("python", 4);
        await view.flush();

        await latest.save();
        await view.flush();

        assert.deepEqual(latest.draft.python.facts, ["f-kept"]);
        assert.equal(latest.draft.python.level, 3);
        assert.equal(latest.message, "Dữ kiện không còn dùng được.");

        await latest.save();
        await view.flush();
        assert.equal(posts.length, 2);
        assert.notEqual(posts[1].key, posts[0].key);
        assert.deepEqual(posts[1].body.ratings[0].evidence, ["f-kept"]);
        assert.equal(posts[1].body.ratings[0].level, 3);
        assert.equal(latest.savedHere, true);
        assert.equal(latest.message, null);
      } finally {
        view.unmount();
        session.clear();
      }
    },
  );
});

test("staff have a CV that nothing has read yet read from an ordinary board, then ask the AI", async () => {
  let extracted = false;
  let signedIn = null;
  let extractCalls = 0;
  let asked = 0;

  await withHttpServer(
    (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/staff/v1/access") {
        res.end(
          JSON.stringify({
            identity: signedIn,
            permissions: ["candidate.read", "candidate.write"],
          }),
        );
        return;
      }
      if (req.url === "/staff/v1/screening-runs/run-old/board") {
        res.end(
          JSON.stringify({
            run: {
              id: "run-old",
              company_id: "comp-1",
              position_id: "pos-1",
              position_title: "Kỹ sư Backend",
              title: "Lô bộ đọc cũ",
              rubric_version: 1,
              created_at: "2026-12-10T08:00:00Z",
              source: null,
            },
            items: [
              {
                application_id: "app-old",
                candidate_id: "cand-old",
                candidate_name: "Trần Minh Cũ",
                stage: "received",
                integrity: { count: 0, codes: [] },
                rubric_version: 1,
                rubric_matches_run: true,
                document: {
                  upload: "ready",
                  document_id: "doc-old",
                  extraction: extracted ? "complete" : "pending",
                },
                confirmed: null,
                confirmed_elsewhere: null,
                ai_job: extracted
                  ? null
                  : {
                      id: "job-old",
                      state: "failed",
                      created_at: "2026-12-10T08:00:00Z",
                      started_at: "2026-12-10T08:00:00Z",
                      finished_at: "2026-12-10T08:01:00Z",
                      step: null,
                      step_started_at: null,
                      error_code: "AI_CV_TEXT_MISSING",
                      error_message: "Chưa đọc được CV.",
                    },
                pinned_job: null,
                ai_proposal: null,
                ai_estimate: null,
                ai_partial_estimate: null,
                ai_coverage: null,
              },
            ],
            partial_rule: { min_weight_percent: 60, min_known: 2 },
            ai_ms_per_cv: null,
            newer_rubric: null,
          }),
        );
        return;
      }
      if (req.method === "GET" && req.url === "/staff/v1/candidates/cand-old") {
        res.end(
          JSON.stringify({
            id: "cand-old",
            revision: 2,
            scope_id: "scope-old",
          }),
        );
        return;
      }
      if (
        req.method === "POST" &&
        req.url ===
          "/staff/v1/candidates/cand-old/pdfs/doc-old/extraction?revision=2"
      ) {
        extractCalls += 1;
        extracted = true;
        res.end(JSON.stringify({ state: "complete" }));
        return;
      }
      if (
        req.method === "POST" &&
        req.url ===
          "/staff/v1/screening-runs/run-old/items/app-old/ai-assessments"
      ) {
        asked += 1;
        res.end(JSON.stringify({ job: null }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session, identity } = makeSession(origin);
      signedIn = identity;
      const prevDocument = globalThis.document;
      globalThis.document = {
        hidden: false,
        activeElement: null,
        querySelector: () => null,
        getElementById: () => null,
        addEventListener() {},
        removeEventListener() {},
        documentElement: {
          dataset: {},
          style: { colorScheme: "" },
          classList: {
            add() {},
            remove() {},
            contains: () => false,
            toggle: () => false,
          },
        },
      };
      const view = mount(ScreeningBoardPage, {
        session,
        runId: "run-old",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
      });
      const findBtn = (label) =>
        view.find((n) => n.type === "button" && n.text() === label);
      try {
        await view.waitFor(() => findBtn("Đọc lại CV") !== null);
        assert.equal(
          findBtn("Chạy lại AI"),
          null,
          "the AI has no text to read",
        );
        findBtn("Đọc lại CV").props.onClick();
        await view.waitFor(() => findBtn("Chạy AI"));
        assert.equal(extractCalls, 1);
        assert.equal(findBtn("Đọc lại CV"), null);
        findBtn("Chạy AI").props.onClick();
        await view.waitFor(() => asked === 1);
      } finally {
        view.unmount();
        globalThis.document = prevDocument;
        session.clear();
      }
    },
  );
});

test("the rubric assistant takes a job description written after it opened and polls past a timeout", async () => {
  let postCount = 0;
  let pollCount = 0;
  const basePath = "/staff/v1/companies/comp-1/positions/pos-1/rubric-drafts";

  await withHttpServer(
    (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST" && req.url === basePath) {
        postCount += 1;
        res.end(JSON.stringify({ draft_id: "draft-1" }));
        return;
      }
      if (req.method === "GET" && req.url === `${basePath}/draft-1`) {
        pollCount += 1;
        if (pollCount === 1) {
          res.statusCode = 408;
          res.end(
            JSON.stringify({
              code: "REQUEST_TIMEOUT",
              message: "Hết thời gian chờ.",
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            draft_id: "draft-1",
            state: "completed",
            queue_ahead: 0,
            message: null,
            result: {
              turn: 1,
              notes_vi: "Bản nháp thử",
              definition: {
                title: "Bộ tiêu chí thử",
                jd_id: "jd-1",
                criteria: [
                  {
                    key: "python",
                    title: "Python",
                    weight: "100",
                    mandatory: true,
                  },
                ],
              },
              quality: { weight_total: "100", issues: [] },
            },
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session } = makeSession(origin);
      const jd1 = { id: "jd-1", version: 1, status: "draft" };
      let appliedCount = 0;
      const baseProps = {
        session,
        companyId: "comp-1",
        positionId: "pos-1",
        jds: [],
        sources: [],
        defaultJdId: "",
        disabled: false,
        onApply() {
          appliedCount += 1;
          return true;
        },
      };
      const view = mount(RubricAssistant, baseProps);
      const origSetTimeout = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) =>
        origSetTimeout(fn, ms === 3000 ? 10 : ms, ...args);
      const sendBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().includes("Để AI soạn"),
        );
      try {
        const box = view.find((n) => n.type === "textarea");
        assert.ok(box);
        assert.equal(box.props.value, "Soạn bộ tiêu chí theo mô tả công việc.");
        box.props.onChange({ target: { value: "Cần 3 năm Python" } });
        await view.flush();
        assert.equal(sendBtn().props.disabled, true);

        view.rerender({ ...baseProps, jds: [jd1], defaultJdId: "jd-1" });
        await view.flush();
        assert.equal(sendBtn().props.disabled, false);

        sendBtn().props.onClick();
        await view.waitFor(
          () =>
            view.find(
              (n) => n.type === "button" && n.text() === "Đưa lại vào biểu mẫu",
            ) !== null,
        );
        assert.equal(pollCount, 2);
        assert.equal(postCount, 1);
        assert.equal(appliedCount, 1);
      } finally {
        window.setTimeout = origSetTimeout;
        view.unmount();
        session.clear();
      }
    },
  );
});

test("the check made on an earlier visit is shown although a backup ends while the screen opens", async () => {
  const statusOneArrived = createDeferred();
  const statusOneRelease = createDeferred();
  let statusCalls = 0;
  let onBackupDone = null;
  const inspectionRecord = {
    folder: "E:\\Sao lưu",
    result: {
      backups: [
        {
          folder: "E:\\Sao lưu\\cv-backup-20261210-080000",
          created: "2026-12-10T08:00:00Z",
          documents: 2,
          bytes: 1_000_000,
          compatible: "same",
          changes_after: {
            erasure: 0,
            withdrawal: 0,
            policy_revocation: 0,
            message_deletion: 0,
            announcement_deletion: 0,
          },
        },
      ],
    },
  };

  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "backup_status") {
          statusCalls += 1;
          if (statusCalls === 1) {
            statusOneArrived.resolve();
            await statusOneRelease.promise;
            return {
              backups: [],
              busy: true,
              progress: null,
              last: null,
              checking: null,
              inspection: null,
            };
          }
          return {
            backups: [],
            busy: false,
            progress: null,
            last: null,
            checking: null,
            inspection: inspectionRecord,
          };
        }
        return null;
      },
    },
    event: {
      listen: async (name, handler) => {
        if (name === "backup-done") onBackupDone = handler;
        return () => {};
      },
    },
  };

  const view = mount(BackupPanel, {});
  const findBtn = (label) =>
    view.find((n) => n.type === "button" && n.text() === label);
  try {
    await statusOneArrived.promise;
    assert.ok(onBackupDone);
    // backup-done fires before the first backup_status resolves.
    onBackupDone({
      payload: {
        ok: true,
        code: null,
        result: {
          backup: {
            folder: "E:\\Sao lưu\\cv-backup-20261210-080000",
            created: "2026-12-10T08:00:00Z",
            schema: "0065",
            documents: 2,
            bytes: 1_000_000,
            protected: true,
            encrypted: false,
            notice: "",
          },
        },
      },
    });
    statusOneRelease.resolve();

    await view.waitFor(() => findBtn("Khôi phục…") !== null);
    assert.ok(view.text().includes("Khôi phục được"));
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }
});

test("a consent renewal keeps its Idempotency-Key and body when retried after 503", async () => {
  const { session, identity } = makeSession("http://127.0.0.1:1");
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity,
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10_000_000, queue_size: 10 },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      if (apiPath === "/staff/v1/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [],
            next_after: null,
            limit: 25,
            constraints: {
              max_page_size: 100,
              page_size: 25,
              reason_characters: 500,
            },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const metadata = {
    next_after: null,
    source_kinds: ["candidate_provided"],
    constraints: {
      version: "v1",
      name_characters: 120,
      email_characters: 160,
      phone_characters: 40,
      source_characters: 500,
      reason_characters: 500,
      search_characters: 120,
      page_size: 20,
      max_page_size: 50,
      duplicate_limit: 10,
    },
    policies: [],
    limit: 10,
    actual_erasure: "later_owner_required",
  };
  let current = {
    id: "cand-renew-503",
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 2,
    display_name: "Trần Thị Gia Hạn",
    email: "giahan@example.com",
    phone: "0901234567",
    source_kind: "candidate_provided",
    source_description: "Ứng viên tự gửi CV.",
    consent_status: "active",
    consent_expires_at: new Date(
      Date.now() + 2 * 24 * 60 * 60 * 1000,
    ).toISOString(),
    consent_max_seconds: 604800,
    archived_at: null,
    policy_pins: [
      {
        id: "pol-source",
        kind: "source",
        version: "v1",
        owner_role: "agency-admin",
        expires_at: "2099-01-01T00:00:00+07:00",
      },
    ],
    eligibility: {
      can_edit: true,
      can_archive: true,
      can_restore: false,
      can_withdraw: true,
      can_renew: true,
      can_request_erasure: false,
    },
    score: null,
  };
  const renewCalls = [];
  const client = {
    metadata: async () => metadata,
    list: async () => ({
      constraints: metadata.constraints,
      items: [current],
      next_after: null,
      limit: 10,
    }),
    get: async () => current,
    history: async () => ({ items: [], next_after_revision: null, limit: 10 }),
    duplicates: async () => ({
      items: [],
      limit: 10,
      automatic_merge: false,
    }),
    create: async () => {
      throw new Error("unexpected");
    },
    edit: async () => {
      throw new Error("unexpected");
    },
    archive: async () => {
      throw new Error("unexpected");
    },
    restore: async () => {
      throw new Error("unexpected");
    },
    withdraw: async () => {
      throw new Error("unexpected");
    },
    renew: async (id, body, key) => {
      renewCalls.push({ id, body: structuredClone(body), key });
      if (renewCalls.length === 1) {
        throw new CandidateRequestError(503, {
          code: "DATABASE_UNAVAILABLE",
          message:
            "Chưa biết đã lưu được chưa. Hãy gửi lại; ứng dụng không lưu trùng.",
          field: null,
          action: "retry_same_command",
          errors: [],
        });
      }
      current = {
        ...current,
        revision: 3,
        consent_expires_at: body.consent_expires_at,
      };
      return { candidate: current, replayed: false };
    },
  };
  const access = {
    session,
    recheck: async () => true,
    snapshot: () =>
      Object.freeze({
        state: "active",
        message: "",
        pending: false,
        identity,
      }),
    subscribe: () => () => {},
  };

  const view = mount(
    () =>
      h(
        PdfUploads,
        { session, progressIntervalMs: 1000 },
        h(CandidateWorkspace, {
          session,
          client,
          access,
          selectedId: current.id,
          onSelect() {},
          blocked: false,
        }),
      ),
    {},
  );
  const dialog = () => view.find((n) => n.props?.role === "dialog");
  const findIn = (node, pred) => {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const hit = findIn(child, pred);
      if (hit) return hit;
    }
    return null;
  };
  const renewalForm = () =>
    findIn(
      dialog(),
      (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
    );

  try {
    await view.waitFor(() => {
      const btn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
      );
      return btn !== null && !btn.props.disabled;
    });

    view
      .find((n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý")
      .props.onClick();
    await view.waitFor(() => dialog() !== null);

    findIn(
      dialog(),
      (n) =>
        n.type === "textarea" &&
        n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
    ).props.onChange({
      target: { value: "Ứng viên trả lời email đồng ý tiếp" },
    });
    await view.flush();

    findIn(
      dialog(),
      (n) => n.props?.["data-field"] === "consent_confirmed",
    ).props.onClick();
    await view.flush();

    // First submit returns 503 retry_same_command -> dialog stays open with "Kiểm tra lại".
    renewalForm().props.onSubmit({ preventDefault() {} });
    await view.waitFor(() =>
      (dialog()?.text() ?? "").includes(
        "Chưa biết đã lưu được chưa. Hãy gửi lại; ứng dụng không lưu trùng.",
      ),
    );
    assert.equal(renewCalls.length, 1);

    const retrySubmit = findIn(
      dialog(),
      (n) => n.type === "button" && n.props.type === "submit",
    );
    assert.ok(retrySubmit);
    assert.equal(retrySubmit.props.disabled, false);
    assert.equal(retrySubmit.text().trim(), "Kiểm tra lại");

    // Resend through "Kiểm tra lại" -> exact same id, Idempotency-Key and body.
    renewalForm().props.onSubmit({ preventDefault() {} });
    await view.waitFor(
      () => dialog() === null && view.text().includes("Đã gia hạn đồng ý đến"),
    );

    assert.equal(renewCalls.length, 2);
    assert.equal(renewCalls[1].id, renewCalls[0].id);
    assert.equal(typeof renewCalls[0].key, "string");
    assert.ok(renewCalls[0].key.length > 0);
    assert.equal(renewCalls[1].key, renewCalls[0].key);
    assert.deepEqual(renewCalls[1].body, renewCalls[0].body);
  } finally {
    candidateCommands.purge(session);
    view.unmount();
    session.clear();
  }
});

test("CandidateWorkspace resumes observing an in-flight or settled renewal after remount or temporary blocked state", async () => {
  function setupRenewScenario(renewImpl) {
    const { session, identity } = makeSession("http://127.0.0.1:1");
    session.client = () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity,
              permissions: ["candidate.read", "candidate.write"],
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
          return {
            response: { ok: true, status: 200 },
            data: { max_bytes: 10_000_000, queue_size: 10 },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        if (apiPath === "/staff/v1/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after: null,
              limit: 25,
              constraints: {
                max_page_size: 100,
                page_size: 25,
                reason_characters: 500,
              },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const metadata = {
      next_after: null,
      source_kinds: ["candidate_provided"],
      constraints: {
        version: "v1",
        name_characters: 120,
        email_characters: 160,
        phone_characters: 40,
        source_characters: 500,
        reason_characters: 500,
        search_characters: 120,
        page_size: 20,
        max_page_size: 50,
        duplicate_limit: 10,
      },
      policies: [],
      limit: 10,
      actual_erasure: "later_owner_required",
    };
    const state = {
      current: {
        id: "cand-reattach",
        scope_id: "scope-1",
        privacy_epoch: "epoch-1",
        revision: 2,
        display_name: "Trần Thị Quay Lại",
        email: "quaylai@example.com",
        phone: "0901234567",
        source_kind: "candidate_provided",
        source_description: "Ứng viên tự gửi CV.",
        consent_status: "active",
        consent_expires_at: new Date(
          Date.now() + 2 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        consent_max_seconds: 604800,
        archived_at: null,
        policy_pins: [
          {
            id: "pol-source",
            kind: "source",
            version: "v1",
            owner_role: "agency-admin",
            expires_at: "2099-01-01T00:00:00+07:00",
          },
        ],
        eligibility: {
          can_edit: true,
          can_archive: true,
          can_restore: false,
          can_withdraw: true,
          can_renew: true,
          can_request_erasure: false,
        },
        score: null,
      },
    };
    const renewCalls = [];
    const client = {
      metadata: async () => metadata,
      list: async () => ({
        constraints: metadata.constraints,
        items: [state.current],
        next_after: null,
        limit: 10,
      }),
      get: async () => state.current,
      history: async () => ({
        items: [],
        next_after_revision: null,
        limit: 10,
      }),
      duplicates: async () => ({
        items: [],
        limit: 10,
        automatic_merge: false,
      }),
      create: async () => {
        throw new Error("unexpected");
      },
      edit: async () => {
        throw new Error("unexpected");
      },
      archive: async () => {
        throw new Error("unexpected");
      },
      restore: async () => {
        throw new Error("unexpected");
      },
      withdraw: async () => {
        throw new Error("unexpected");
      },
      renew: async (id, body, key) => {
        renewCalls.push({ id, body: structuredClone(body), key });
        return renewImpl(state, renewCalls.length, body);
      },
    };
    const access = {
      session,
      recheck: async () => true,
      snapshot: () =>
        Object.freeze({
          state: "active",
          message: "",
          pending: false,
          identity,
        }),
      subscribe: () => () => {},
    };
    return { session, client, access, state, renewCalls };
  }

  function findIn(node, pred) {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const hit = findIn(child, pred);
      if (hit) return hit;
    }
    return null;
  }

  async function submitRenewalForm(view) {
    await view.waitFor(() => {
      const btn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
      );
      return btn !== null && !btn.props.disabled;
    });
    view
      .find((n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý")
      .props.onClick();
    await view.flush();
    await view.waitFor(() => view.find((n) => n.props?.role === "dialog"));
    const dialog = view.find((n) => n.props?.role === "dialog");
    findIn(
      dialog,
      (n) =>
        n.type === "textarea" &&
        n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
    ).props.onChange({
      target: { value: "Ứng viên đồng ý qua email" },
    });
    await view.flush();
    findIn(
      dialog,
      (n) => n.props?.["data-field"] === "consent_confirmed",
    ).props.onClick();
    await view.flush();
    findIn(
      dialog,
      (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
    ).props.onSubmit({ preventDefault() {} });
    await view.flush();
  }

  // (1) Unmount + remount while renew POST is in-flight -> resolving 200 OK clears banner and unlocks buttons.
  {
    const deferred = createDeferred();
    const { session, client, access, state, renewCalls } = setupRenewScenario(
      async (s, _attempt, body) => {
        await deferred.promise;
        s.current = {
          ...s.current,
          revision: 3,
          consent_expires_at: body.consent_expires_at,
        };
        return { candidate: s.current, replayed: false };
      },
    );
    const renderWorkspace = (blocked) =>
      h(
        PdfUploads,
        { session, progressIntervalMs: 1000 },
        h(CandidateWorkspace, {
          session,
          client,
          access,
          selectedId: state.current.id,
          onSelect() {},
          blocked,
        }),
      );

    const firstView = mount(({ blocked }) => renderWorkspace(blocked), {
      blocked: false,
    });
    let secondView = null;
    try {
      await submitRenewalForm(firstView);
      assert.equal(renewCalls.length, 1);

      // Leave screen and return while POST is still pending.
      firstView.unmount();
      secondView = mount(({ blocked }) => renderWorkspace(blocked), {
        blocked: false,
      });
      await secondView.waitFor(() =>
        secondView.text().includes("Đang chờ kết quả lưu"),
      );

      deferred.resolve();
      await secondView.flush();
      await secondView.waitFor(
        () =>
          !secondView.text().includes("Chưa biết đã lưu được chưa") &&
          secondView.text().includes("Đã gia hạn đồng ý đến"),
      );
      await secondView.waitFor(
        () =>
          secondView.find(
            (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
          )?.props.disabled === false,
      );
      assert.equal(renewCalls.length, 1);
    } finally {
      deferred.resolve();
      candidateCommands.purge(session);
      firstView.unmount();
      secondView?.unmount();
      session.clear();
    }
  }

  // (1b) Temporary blocked=true -> false while POST resolves 200 OK clears banner and unlocks buttons.
  {
    const deferred = createDeferred();
    const { session, client, access, state, renewCalls } = setupRenewScenario(
      async (s, _attempt, body) => {
        await deferred.promise;
        s.current = {
          ...s.current,
          revision: 3,
          consent_expires_at: body.consent_expires_at,
        };
        return { candidate: s.current, replayed: false };
      },
    );
    const view = mount(
      ({ blocked }) =>
        h(
          PdfUploads,
          { session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session,
            client,
            access,
            selectedId: state.current.id,
            onSelect() {},
            blocked,
          }),
        ),
      { blocked: false },
    );
    try {
      await submitRenewalForm(view);
      assert.equal(renewCalls.length, 1);

      view.rerender({ blocked: true });
      await view.flush();
      deferred.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(
        () =>
          !view.text().includes("Chưa biết đã lưu được chưa") &&
          view.text().includes("Đã gia hạn đồng ý đến"),
      );
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
          )?.props.disabled === false,
      );
      assert.equal(renewCalls.length, 1);
    } finally {
      deferred.resolve();
      candidateCommands.purge(session);
      view.unmount();
      session.clear();
    }
  }

  // (2) 503 arrives while unmounted, and also while blocked -> on return, 1 click on "Kiểm tra lại" sends 2nd POST with same key.
  for (const mode of ["unmount", "blocked"]) {
    const firstReply = createDeferred();
    const { session, client, access, state, renewCalls } = setupRenewScenario(
      async (s, attempt, body) => {
        if (attempt === 1) {
          await firstReply.promise;
          throw new CandidateRequestError(503, {
            code: "DATABASE_UNAVAILABLE",
            message:
              "Chưa biết đã lưu được chưa. Hãy gửi lại; ứng dụng không lưu trùng.",
            field: null,
            action: "retry_same_command",
            errors: [],
          });
        }
        s.current = {
          ...s.current,
          revision: 3,
          consent_expires_at: body.consent_expires_at,
        };
        return { candidate: s.current, replayed: false };
      },
    );
    const renderWorkspace = ({ blocked }) =>
      h(
        PdfUploads,
        { session, progressIntervalMs: 1000 },
        h(CandidateWorkspace, {
          session,
          client,
          access,
          selectedId: state.current.id,
          onSelect() {},
          blocked,
        }),
      );

    let view = mount(renderWorkspace, { blocked: false });
    try {
      await submitRenewalForm(view);
      assert.equal(renewCalls.length, 1);

      if (mode === "unmount") {
        view.unmount();
      } else {
        view.rerender({ blocked: true });
        await view.flush();
      }

      // 503 settles while away/blocked.
      firstReply.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(candidateCommands.current(session)?.active, false, mode);

      if (mode === "unmount") {
        view = mount(renderWorkspace, { blocked: false });
      } else {
        view.rerender({ blocked: false });
      }
      await view.flush();

      await view.waitFor(() => {
        const btn = view.find(
          (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
        );
        return (
          btn !== null &&
          !btn.props.disabled &&
          view
            .text()
            .includes(
              "Chưa biết đã lưu được chưa. Hãy gửi lại; ứng dụng không lưu trùng.",
            )
        );
      });
      assert.equal(renewCalls.length, 1);

      // Single click on "Kiểm tra lại" immediately issues the 2nd renew request with the same Idempotency-Key.
      view
        .find((n) => n.type === "button" && n.text().trim() === "Kiểm tra lại")
        .props.onClick();
      await view.flush();

      await view.waitFor(
        () =>
          !view.text().includes("Chưa biết đã lưu được chưa") &&
          view.text().includes("Đã gia hạn đồng ý đến"),
      );
      assert.equal(renewCalls.length, 2, mode);
      assert.equal(renewCalls[1].key, renewCalls[0].key, mode);
      assert.deepEqual(renewCalls[1].body, renewCalls[0].body, mode);
    } finally {
      firstReply.resolve();
      candidateCommands.purge(session);
      view.unmount();
      session.clear();
    }
  }
});

test("D5: an uncertain stage move started in StageControl resumes in ApplicationsWorkspace with the same Idempotency-Key", async () => {
  const stagePosts = [];
  let appRecord = {
    id: "app-d5",
    candidate_id: "cand-d5",
    company_id: "comp-1",
    company_name: "Công ty A",
    position_id: "pos-1",
    position_title: "Backend",
    stage: "received",
    stage_label: "Đã nhận",
    revision: 1,
    jd_version: 1,
    rubric_version: 1,
    score: null,
    archived_at: null,
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-20T09:00:00Z",
  };

  await withHttpServer(
    async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (
        req.method === "GET" &&
        req.url.startsWith("/staff/v1/applications")
      ) {
        res.end(
          JSON.stringify({
            items: [appRecord],
            next_after: null,
            constraints: {
              page_size: 25,
              max_page_size: 100,
              reason_characters: 500,
            },
          }),
        );
        return;
      }
      if (
        req.method === "POST" &&
        req.url === "/staff/v1/applications/app-d5/stage"
      ) {
        const body = await readJson(req);
        stagePosts.push({ key: req.headers["idempotency-key"], body });
        if (stagePosts.length === 1) {
          res.statusCode = 503;
          res.end(
            JSON.stringify({
              code: "DATABASE_UNAVAILABLE",
              message: "Chưa biết đã chuyển giai đoạn chưa.",
            }),
          );
          return;
        }
        appRecord = {
          ...appRecord,
          stage: "evaluating",
          stage_label: "Đang đánh giá",
          revision: 2,
        };
        res.end(JSON.stringify({ application: appRecord }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session, identity } = makeSession(origin);
      const candidate = {
        id: "cand-d5",
        display_name: "Nguyễn Văn D5",
        consent_status: "active",
        archived_at: null,
        scope_id: "scope-d5",
        privacy_epoch: "epoch-d5",
        revision: 1,
      };
      const access = {
        identity,
        permissions: [
          "candidate.read",
          "candidate.write",
          "company.read",
          "position.read",
        ],
      };

      const stageView = mount(StageControl, {
        session,
        application: appRecord,
        candidate,
        access,
        blocked: false,
        onMoved() {},
        onAccessLost() {},
      });
      let wsView = null;
      try {
        const openBtn = stageView.find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Đã nhận · Chuyển giai đoạn"),
        );
        assert.ok(openBtn);
        openBtn.props.onClick();
        await stageView.waitFor(
          () => stageView.find((n) => n.props.role === "dialog") !== null,
        );

        const evalRadio = stageView.find(
          (n) =>
            n.props.role === "radio" && n.text().trim() === "Đang đánh giá",
        );
        assert.ok(evalRadio);
        evalRadio.props.onClick();
        await stageView.flush();

        const form = stageView.find((n) => n.type === "form");
        assert.ok(form);
        form.props.onSubmit({ preventDefault() {} });
        await stageView.waitFor(
          () =>
            stagePosts.length === 1 &&
            stageView.text().includes("Kết quả lần gửi trước chưa rõ"),
        );
        const firstKey = stagePosts[0].key;
        assert.ok(firstKey);
        assert.deepEqual(stagePosts[0].body, {
          expected_revision: 1,
          target_stage: "evaluating",
          reason: null,
        });

        // Leave review screen and open the candidate profile's ApplicationsWorkspace.
        stageView.unmount();
        wsView = mount(ApplicationsWorkspace, {
          session,
          candidate,
          access,
          blocked: false,
          onOpenCandidate() {},
        });
        await wsView.waitFor(
          () =>
            wsView.find(
              (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
            ) !== null,
        );

        wsView
          .find(
            (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
          )
          .props.onClick();
        await wsView.waitFor(
          () =>
            stagePosts.length === 2 &&
            wsView.text().includes("Đã chuyển sang giai đoạn Đang đánh giá."),
        );
        assert.equal(stagePosts[1].key, firstKey);
        assert.deepEqual(stagePosts[1].body, stagePosts[0].body);
        assert.equal(
          wsView.find(
            (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại",
          ),
          null,
        );
      } finally {
        applicationCommands.purge(session);
        stageView.unmount();
        wsView?.unmount();
        session.clear();
      }
    },
  );
});

test("UploadQueue rotates expired reservation key once on 409 STORAGE_UNAVAILABLE, reuses saved PDF, and avoids looping", async () => {
  const bytes = new TextEncoder().encode("%PDF-1.4\n%upload-retry\n");
  const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
  const digest = Array.from(new Uint8Array(hashBuf), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const makePdfRecord = (id) => ({
    id,
    document_id: id,
    revision: 1,
    state: "finalized",
    byte_count: bytes.byteLength,
    content_digest: digest,
    integrity_verified_at: "2026-12-20T09:00:00Z",
    security_state: "not_required",
    parser_state: "pending",
    removed_at: null,
    invalidated_at: null,
    file_name: "retry.pdf",
    page_count: 1,
    version_number: 1,
  });

  async function runScenario(mode) {
    const uploadKeys = [];
    let putCalls = 0;
    await withHttpServer(
      async (req, res) => {
        res.setHeader("Content-Type", "application/json");
        if (req.method === "POST" && req.url.includes("/pdfs/uploads")) {
          const key = req.headers["idempotency-key"];
          await readJson(req);
          uploadKeys.push(key);
          if (uploadKeys.length === 1) {
            res.end("{}");
            return;
          }
          if (mode === "loop" || key === uploadKeys[0]) {
            res.statusCode = 409;
            res.end(
              JSON.stringify({
                code: "STORAGE_UNAVAILABLE",
                message: "Đặt chỗ tải lên đã hết hạn.",
              }),
            );
            return;
          }
          res.end("{}");
          return;
        }
        if (req.method === "PUT" && req.url.includes("/bytes")) {
          for await (const _chunk of req) {
            // Drain upload bytes before answering.
          }
          putCalls += 1;
          if (putCalls === 1) {
            res.statusCode = 503;
            res.end(
              JSON.stringify({
                code: "PDF_UPLOAD_INTERRUPTED",
                message: "Gián đoạn khi gửi tệp.",
              }),
            );
            return;
          }
          res.end(JSON.stringify(makePdfRecord("doc-rotated")));
          return;
        }
        if (req.method === "GET" && req.url.includes("/progress")) {
          res.end(JSON.stringify({ received_bytes: 0 }));
          return;
        }
        if (req.method === "GET" && req.url.includes("/pdfs?")) {
          res.end(
            JSON.stringify({
              items: mode === "reuse" ? [makePdfRecord("doc-saved")] : [],
              next_after: null,
            }),
          );
          return;
        }
        if (req.method === "GET" && req.url === "/staff/v1/candidates/cand-1") {
          res.end(
            JSON.stringify({
              id: "cand-1",
              revision: 1,
              scope_id: "scope-1",
            }),
          );
          return;
        }
        if (req.method === "POST" && req.url.includes("/extraction")) {
          res.end(JSON.stringify({ state: "complete" }));
          return;
        }
        res.statusCode = 404;
        res.end("{}");
      },
      async (origin) => {
        const { session } = makeSession(origin);
        let queueRef = null;
        function Probe() {
          queueRef = usePdfUploads();
          const items = HarnessReact.useSyncExternalStore(
            queueRef.subscribe,
            queueRef.snapshot,
            queueRef.snapshot,
          );
          return h("div", null, items.map((item) => item.phase).join(","));
        }
        const view = mount(
          () => h(PdfUploads, { session, progressIntervalMs: 5000 }, h(Probe)),
          {},
        );
        try {
          const pdf = new File([bytes], "retry.pdf", {
            type: "application/pdf",
          });
          queueRef.add({ candidate_id: "cand-1", revision: 1 }, [pdf], 1e6, 5);
          await view.waitFor(
            () => queueRef.snapshot()[0]?.phase === "failed",
            5000,
          );
          const id = queueRef.snapshot()[0].id;
          queueRef.retry(id);
          await view.flush();
          if (mode === "loop") {
            await view.waitFor(
              () =>
                uploadKeys.length === 3 &&
                queueRef.snapshot()[0]?.phase === "failed",
              5000,
            );
          } else {
            await view.waitFor(
              () => queueRef.snapshot()[0]?.phase === "complete",
              5000,
            );
          }
          if (mode === "rotate") {
            assert.equal(uploadKeys.length, 3);
            assert.equal(uploadKeys[0], uploadKeys[1]);
            assert.notEqual(uploadKeys[2], uploadKeys[1]);
            assert.equal(putCalls, 2);
          } else if (mode === "loop") {
            assert.equal(uploadKeys.length, 3);
            assert.notEqual(uploadKeys[2], uploadKeys[1]);
            assert.equal(putCalls, 1);
          } else if (mode === "reuse") {
            assert.equal(uploadKeys.length, 2);
            assert.equal(putCalls, 1);
            assert.equal(queueRef.snapshot()[0]?.record?.id, "doc-saved");
          }
        } finally {
          view.unmount();
          session.clear();
        }
      },
    );
  }

  await runScenario("rotate");
  await runScenario("loop");
  await runScenario("reuse");
});

test("unreadable local PDFs fail with INTAKE_FILE_UNREADABLE and uploadPdf reads bytes once matching byte_count", async () => {
  // 1. Unreadable file blocks previewDraftRow, rejects intakePorts with INTAKE_FILE_UNREADABLE, and drops Retry in UploadQueue.
  const unreadable = new File(["%PDF-1.4"], "gone.pdf", {
    type: "application/pdf",
  });
  unreadable.arrayBuffer = async () => {
    throw new DOMException("Not readable", "NotReadableError");
  };

  let previewCalls = 0;
  const { session: offlineSession } = makeSession("http://127.0.0.1:1");
  offlineSession.client = () => ({
    POST: async (apiPath) => {
      if (apiPath === "/staff/v1/intake/preview") previewCalls += 1;
      return { response: { ok: true, status: 200 }, data: {} };
    },
  });
  const drafted = await previewDraftRow(
    offlineSession,
    unreadable,
    10_000_000,
    new AbortController().signal,
  );
  assert.ok(drafted);
  assert.ok(drafted.blocked !== null);
  assert.ok(drafted.blocked.includes("Không đọc được tệp trên máy"));
  assert.equal(previewCalls, 0);

  const ports = intakePorts(offlineSession, {
    runId: "run-unreadable",
    positionId: "pos-1",
    candidate: {
      source_kind: "staff_entry",
      source_description: "Nạp thử.",
      source_policy_id: "pol-source",
      consent_policy_id: "pol-consent",
      retention_policy_id: "pol-retention",
      erasure_policy_id: "pol-erasure",
      resource_policy_id: "pol-resource",
      consent_confirmed: true,
      consent_expires_at: "2099-01-01T00:00:00Z",
      synthetic: true,
    },
    progressIntervalMs: 5000,
  });
  await assert.rejects(
    () => ports.prepareFile(unreadable),
    (err) =>
      err instanceof IntakeError &&
      err.code === "INTAKE_FILE_UNREADABLE" &&
      err.refused === true,
  );
  await assert.rejects(
    () => ports.upload({ id: "c1", revision: 1, scope: "s1" }, unreadable, "k"),
    (err) =>
      err instanceof IntakeError &&
      err.code === "INTAKE_FILE_UNREADABLE" &&
      err.refused === true,
  );

  let uploadQueueRef = null;
  function QueueProbe() {
    uploadQueueRef = usePdfUploads();
    const items = HarnessReact.useSyncExternalStore(
      uploadQueueRef.subscribe,
      uploadQueueRef.snapshot,
      uploadQueueRef.snapshot,
    );
    return h("div", null, items.map((item) => item.phase).join(","));
  }
  const queueView = mount(
    () =>
      h(
        PdfUploads,
        { session: offlineSession, progressIntervalMs: 5000 },
        h(QueueProbe),
      ),
    {},
  );
  try {
    uploadQueueRef.add(
      { candidate_id: "cand-1", revision: 1 },
      [unreadable],
      1e6,
      5,
    );
    await queueView.waitFor(
      () => uploadQueueRef.snapshot()[0]?.phase === "failed",
    );
    const failedItem = uploadQueueRef.snapshot()[0];
    assert.equal(failedItem.file, undefined);
    assert.ok(failedItem.message?.includes("Không đọc được tệp trên máy"));
  } finally {
    queueView.unmount();
    offlineSession.clear();
  }

  // 2. File whose bytes differ in length from file.size is read once and PUT matches byte_count.
  const actualBytes = new TextEncoder().encode("%PDF-1.4\n%longer-payload\n");
  const changed = new File(["%PDF-1.4"], "changed.pdf", {
    type: "application/pdf",
  });
  assert.notEqual(changed.size, actualBytes.byteLength);
  let arrayBufferCalls = 0;
  changed.arrayBuffer = async () => {
    arrayBufferCalls += 1;
    return actualBytes.buffer.slice(0);
  };

  let reservedByteCount = null;
  let receivedPutBytes = 0;
  await withHttpServer(
    async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "GET" && req.url.includes("/pdfs?")) {
        res.end(JSON.stringify({ items: [], next_after: null }));
        return;
      }
      if (req.method === "POST" && req.url.includes("/pdfs/uploads")) {
        const body = await readJson(req);
        reservedByteCount = body.byte_count;
        res.end("{}");
        return;
      }
      if (req.method === "GET" && req.url.includes("/progress")) {
        res.end(JSON.stringify({ received_bytes: 0 }));
        return;
      }
      if (req.method === "PUT" && req.url.includes("/bytes")) {
        for await (const chunk of req) {
          receivedPutBytes += chunk.length;
        }
        res.end(
          JSON.stringify({
            id: "doc-once",
            document_id: "doc-once",
            revision: 1,
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session } = makeSession(origin);
      try {
        const livePorts = intakePorts(session, {
          runId: "run-once",
          positionId: "pos-1",
          candidate: {
            source_kind: "staff_entry",
            source_description: "Nạp thử.",
            source_policy_id: "pol-source",
            consent_policy_id: "pol-consent",
            retention_policy_id: "pol-retention",
            erasure_policy_id: "pol-erasure",
            resource_policy_id: "pol-resource",
            consent_confirmed: true,
            consent_expires_at: "2099-01-01T00:00:00Z",
            synthetic: true,
          },
          progressIntervalMs: 5000,
        });
        await livePorts.prepareFile(changed);
        const docId = await livePorts.upload(
          { id: "cand-1", revision: 1, scope: "s1" },
          changed,
          "k-once",
        );
        livePorts.releaseFile();
        assert.equal(docId, "doc-once");
        assert.equal(arrayBufferCalls, 1);
        assert.equal(reservedByteCount, actualBytes.byteLength);
        assert.equal(receivedPutBytes, actualBytes.byteLength);
      } finally {
        session.clear();
      }
    },
  );
});

test("2/cham-12: UploadQueue.add ignores stopped phases from other candidates and returns rejected count while still capping active uploads", async () => {
  const bytes = new TextEncoder().encode("%PDF-1.4\n%queue-capacity\n");
  const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
  const digest = Array.from(new Uint8Array(hashBuf), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const validPdf = (name) =>
    new File([bytes], name, { type: "application/pdf" });

  let docSeq = 0;
  let extractionState = "complete";
  let holdUpload = null;
  const uploadPosts = [];

  await withHttpServer(
    async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      const uploadMatch =
        /^\/staff\/v1\/candidates\/([^/?]+)\/pdfs\/uploads(?:\?.*)?$/u.exec(
          req.url,
        );
      if (req.method === "POST" && uploadMatch) {
        await readJson(req);
        uploadPosts.push(uploadMatch[1]);
        if (holdUpload) await holdUpload.promise;
        res.end("{}");
        return;
      }
      if (req.method === "GET" && req.url.includes("/progress")) {
        res.end(JSON.stringify({ received_bytes: 0 }));
        return;
      }
      if (req.method === "PUT" && req.url.includes("/bytes")) {
        for await (const _chunk of req) {
          // Drain upload bytes before answering.
        }
        docSeq += 1;
        res.end(
          JSON.stringify({
            id: `doc-${String(docSeq)}`,
            document_id: `doc-${String(docSeq)}`,
            revision: 1,
            state: "finalized",
            byte_count: bytes.byteLength,
            content_digest: digest,
            integrity_verified_at: "2026-12-20T09:00:00Z",
            security_state: "not_required",
            parser_state: "pending",
            removed_at: null,
            invalidated_at: null,
            file_name: "cv.pdf",
            page_count: 1,
            version_number: docSeq,
          }),
        );
        return;
      }
      const candMatch = /^\/staff\/v1\/candidates\/([^/?]+)(?:\?.*)?$/u.exec(
        req.url,
      );
      if (req.method === "GET" && candMatch) {
        res.end(
          JSON.stringify({
            id: candMatch[1],
            revision: 1,
            scope_id: "scope-1",
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url.includes("/extraction")) {
        res.end(JSON.stringify({ state: extractionState }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    },
    async (origin) => {
      const { session } = makeSession(origin);
      let queueRef = null;
      function Probe() {
        queueRef = usePdfUploads();
        const items = HarnessReact.useSyncExternalStore(
          queueRef.subscribe,
          queueRef.snapshot,
          queueRef.snapshot,
        );
        return h("div", null, items.map((item) => item.phase).join(","));
      }
      const view = mount(
        () => h(PdfUploads, { session, progressIntervalMs: 5000 }, h(Probe)),
        {},
      );
      const hasPhase = (name, phase) => {
        const list = queueRef.snapshot();
        return list.some((item) => item.name === name && item.phase === phase);
      };
      const isCand1Failed = (item) =>
        item.target.candidate_id === "cand-1" && item.phase === "failed";
      try {
        // 1. Two failed items on cand-1 (queueSize = 2) must not block a valid upload for cand-2.
        assert.equal(
          queueRef.add(
            { candidate_id: "cand-1", revision: 1 },
            [new File([], "e1.pdf"), new File([], "e2.pdf")],
            1_000_000,
            2,
          ),
          0,
        );
        await view.flush();
        assert.equal(queueRef.snapshot().filter(isCand1Failed).length, 2);

        assert.equal(
          queueRef.add(
            { candidate_id: "cand-2", revision: 1 },
            [validPdf("cand2-a.pdf")],
            1_000_000,
            2,
          ),
          0,
        );
        await view.waitFor(() => hasPhase("cand2-a.pdf", "complete"));
        assert.ok(uploadPosts.includes("cand-2"));
        assert.equal(
          queueRef.snapshot().filter(isCand1Failed).length,
          2,
          "stopped failures of cand-1 must stay visible when cand-2 uploads",
        );

        // 2. Two stopped items in unreadable + cancelled phases on cand-1 must not block cand-2.
        queueRef.clear();
        await view.flush();
        extractionState = "unreadable";
        assert.equal(
          queueRef.add(
            { candidate_id: "cand-1", revision: 1 },
            [validPdf("scan.pdf")],
            1_000_000,
            2,
          ),
          0,
        );
        await view.waitFor(() => hasPhase("scan.pdf", "unreadable"));

        holdUpload = createDeferred();
        assert.equal(
          queueRef.add(
            { candidate_id: "cand-1", revision: 1 },
            [validPdf("cancel-me.pdf")],
            1_000_000,
            2,
          ),
          0,
        );
        await view.waitFor(() => hasPhase("cancel-me.pdf", "sending"));
        const list = queueRef.snapshot();
        const sending = list.find((item) => item.name === "cancel-me.pdf");
        queueRef.cancel(sending.id);
        holdUpload.resolve();
        holdUpload = null;
        await view.waitFor(() => hasPhase("cancel-me.pdf", "cancelled"));

        extractionState = "complete";
        assert.equal(
          queueRef.add(
            { candidate_id: "cand-2", revision: 1 },
            [validPdf("cand2-b.pdf")],
            1_000_000,
            2,
          ),
          0,
        );
        await view.waitFor(() => hasPhase("cand2-b.pdf", "complete"));

        // 3. Two genuinely active items (sending + waiting) still fill queueSize = 2 and reject a 3rd file.
        queueRef.clear();
        await view.flush();
        holdUpload = createDeferred();
        assert.equal(
          queueRef.add(
            { candidate_id: "cand-1", revision: 1 },
            [validPdf("active-1.pdf"), validPdf("active-2.pdf")],
            1_000_000,
            2,
          ),
          0,
        );
        await view.waitFor(
          () =>
            hasPhase("active-1.pdf", "sending") &&
            hasPhase("active-2.pdf", "waiting"),
        );

        assert.equal(
          queueRef.add(
            { candidate_id: "cand-2", revision: 1 },
            [validPdf("blocked.pdf")],
            1_000_000,
            2,
          ),
          1,
        );
        await view.flush();
        const afterBlocked = queueRef.snapshot();
        assert.equal(afterBlocked.length, 2);
        assert.equal(
          afterBlocked.some((item) => item.target.candidate_id === "cand-2"),
          false,
        );
      } finally {
        if (holdUpload) {
          holdUpload.resolve();
          holdUpload = null;
        }
        view.unmount();
        session.clear();
      }
    },
  );
});

test("positions read() preserves server error codes on RequestFailure", async () => {
  await assert.rejects(
    read(
      Promise.resolve({
        response: { ok: false, status: 409 },
        error: {
          code: "POSITION_ARCHIVED",
          message: "Vị trí đã lưu trữ.",
        },
      }),
    ),
    (error) => {
      assert.ok(error instanceof RequestFailure);
      assert.equal(error.status, 409);
      assert.equal(error.code, "POSITION_ARCHIVED");
      assert.equal(error.message, "Vị trí đã lưu trữ.");
      return true;
    },
  );

  await assert.rejects(
    read(
      Promise.resolve({
        response: { ok: false, status: 409 },
        error: {
          code: "POSITION_REVISION_CONFLICT",
          message: "Vị trí vừa thay đổi.",
        },
      }),
    ),
    (error) => {
      assert.ok(error instanceof RequestFailure);
      assert.equal(error.status, 409);
      assert.equal(error.code, "POSITION_REVISION_CONFLICT");
      return true;
    },
  );

  await assert.rejects(
    read(
      Promise.resolve({
        response: { ok: false, status: 503 },
        error: { message: "Tạm lỗi." },
      }),
    ),
    (error) => {
      assert.ok(error instanceof RequestFailure);
      assert.equal(error.status, 503);
      assert.equal(error.code, undefined);
      return true;
    },
  );
});
