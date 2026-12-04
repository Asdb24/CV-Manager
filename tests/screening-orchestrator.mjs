import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IntakeError,
  IntakeQueue,
  editPerson,
  intakeRow,
  personEditable,
  intakeTiming,
  resumable,
  rowState,
  runRow,
} from "../apps/desktop/src/screening/orchestrator.ts";
import {
  allPages,
  exactContacts,
  pdfChoice,
} from "../apps/desktop/src/screening/matching.ts";
import {
  batchConflicts,
  draftRow,
  refusesFile,
  rowProblem,
  withPerson,
  byExactTotalDesc,
  confirmedRows,
  exactValue,
  pendingRows,
} from "../apps/desktop/src/screening/matching.ts";

// Synthetic fakes of the server ports: order, keys and recovery only.
function fakePorts(overrides = {}) {
  const calls = [];
  let counter = 0;
  const ports = {
    calls,
    newKey: () => `key-${String((counter += 1))}`,
    sleep: async (ms) => {
      calls.push(["sleep", ms]);
    },
    createCandidate: async (person, key) => {
      calls.push(["candidate", person.display_name, key]);
      return { id: `cand-${person.display_name}`, revision: 1 };
    },
    createApplication: async (candidateId, key) => {
      calls.push(["application", candidateId, key]);
      return `app-${candidateId}`;
    },
    findApplication: async (candidateId) => {
      calls.push(["find", candidateId]);
      return `old-app-${candidateId}`;
    },
    addItem: async (applicationId, key) => {
      calls.push(["item", applicationId, key]);
    },
    upload: async (candidate, file, key) => {
      calls.push(["upload", candidate.id, file.name, key]);
      return `doc-${candidate.id}`;
    },
    startExtraction: async (candidate, documentId) => {
      calls.push(["extract", documentId]);
      return "complete";
    },
    extractionState: async (candidate, documentId) => {
      calls.push(["extraction-state", documentId]);
      return "complete";
    },
    reloadCandidate: async (candidateId) => {
      calls.push(["reload", candidateId]);
      return { id: candidateId, revision: 1 };
    },
    requestAi: async (applicationId, key) => {
      calls.push(["ai", applicationId, key]);
    },
    ...overrides,
  };
  return ports;
}

const file = (name) =>
  new File(["%PDF-1.7"], name, { type: "application/pdf" });
const person = (name) => ({
  display_name: name,
  email: `${name}@example.test`,
  phone: "",
});

test("one CV goes through every step in demo-seed order", async () => {
  const ports = fakePorts();
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const seen = [];
  const done = await runRow(row, ports, (next) => seen.push(next.step));
  assert.equal(rowState(done), "done");
  assert.deepEqual(
    ports.calls.map((call) => call[0]),
    ["candidate", "application", "item", "upload", "extract", "ai"],
  );
  assert.equal(done.applicationId, "app-cand-An");
  assert.equal(done.documentId, "doc-cand-An");
  assert.deepEqual(seen, [
    "candidate",
    "application",
    "item",
    "upload",
    "extract",
    "ai",
    "done",
    "done",
  ]);
});

test("an existing candidate skips creation", async () => {
  const ports = fakePorts();
  const row = intakeRow(
    "r1",
    file("an.pdf"),
    person("An"),
    { id: "cand-old", revision: 4 },
    ports.newKey,
  );
  const done = await runRow(row, ports, () => {});
  assert.equal(rowState(done), "done");
  assert.equal(ports.calls[0][0], "application");
  assert.equal(ports.calls[0][1], "cand-old");
});

test("a duplicate application is attached, not refused", async () => {
  const ports = fakePorts({
    createApplication: async () => {
      throw new IntakeError("APPLICATION_DUPLICATE", "Đã có hồ sơ.");
    },
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const done = await runRow(row, ports, () => {});
  assert.equal(done.applicationId, "old-app-cand-An");
  assert.equal(rowState(done), "done");
});

test("a failed step keeps its key and the retry resumes there", async () => {
  let failUpload = true;
  const ports = fakePorts({
    upload: async (candidate, file, key) => {
      ports.calls.push(["upload", candidate.id, file.name, key]);
      if (failUpload) throw new TypeError("network");
      return "doc-1";
    },
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const failed = await runRow(row, ports, () => {});
  assert.equal(rowState(failed), "failed");
  assert.equal(failed.step, "upload");
  assert.equal(failed.failure.code, "INTAKE_CONNECTION_LOST");
  failUpload = false;
  const done = await runRow(failed, ports, () => {});
  assert.equal(rowState(done), "done");
  const uploads = ports.calls.filter((call) => call[0] === "upload");
  assert.equal(uploads.length, 2);
  assert.equal(uploads[0][3], uploads[1][3], "the same upload key is resent");
  assert.equal(
    ports.calls.filter((call) => call[0] === "candidate").length,
    1,
    "the candidate is not created twice",
  );
});

test("a busy extraction waits, then polls until it finishes", async () => {
  let busy = 2;
  let polls = 2;
  const ports = fakePorts({
    startExtraction: async () => {
      if (busy-- > 0) throw new IntakeError("PDF_EXTRACTION_BUSY", "Bận.");
      return "pending";
    },
    extractionState: async () => (polls-- > 0 ? "running" : "partial"),
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const done = await runRow(row, ports, () => {});
  assert.equal(rowState(done), "done");
  const sleeps = ports.calls.filter((call) => call[0] === "sleep");
  assert.deepEqual(
    sleeps.map((call) => call[1]),
    [
      intakeTiming.busyRetryMs,
      intakeTiming.busyRetryMs,
      intakeTiming.extractionPollMs,
      intakeTiming.extractionPollMs,
      intakeTiming.extractionPollMs,
    ],
  );
});

test("an unreadable CV stops before AI", async () => {
  const ports = fakePorts({ startExtraction: async () => "unreadable" });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const failed = await runRow(row, ports, () => {});
  assert.equal(failed.step, "extract");
  assert.equal(failed.failure.code, "PDF_EXTRACTION_UNREADABLE");
  assert.ok(!ports.calls.some((call) => call[0] === "ai"));
});

test("AI busy on an older job waits, then queues a job for the new CV", async () => {
  let busy = 3;
  const ports = fakePorts({
    requestAi: async (applicationId, key) => {
      ports.calls.push(["ai", applicationId, key]);
      if (busy-- > 0) throw new IntakeError("AI_BUSY", "Đang chạy.", true);
    },
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const done = await runRow(row, ports, () => {});
  assert.equal(rowState(done), "done");
  const ai = ports.calls.filter((call) => call[0] === "ai");
  // The row is done only once a job of its own was queued, under one key.
  assert.equal(ai.length, 4);
  assert.equal(new Set(ai.map((call) => call[2])).size, 1);
  assert.equal(
    ports.calls.filter(
      (call) => call[0] === "sleep" && call[1] === intakeTiming.aiBusyRetryMs,
    ).length,
    3,
  );
});

test("AI busy for too long leaves the row retryable at the AI step", async () => {
  const tries = intakeTiming.aiBusyTries;
  intakeTiming.aiBusyTries = 2;
  try {
    const ports = fakePorts({
      requestAi: async () => {
        throw new IntakeError("AI_BUSY", "Đang chạy.", true);
      },
    });
    const row = intakeRow(
      "r1",
      file("an.pdf"),
      person("An"),
      null,
      ports.newKey,
    );
    const failed = await runRow(row, ports, () => {});
    assert.equal(failed.step, "ai");
    assert.equal(failed.failure.code, "AI_BUSY");
    assert.equal(failed.failure.refused, false);
  } finally {
    intakeTiming.aiBusyTries = tries;
  }
});

test("a busy upload slot waits and resends the same upload", async () => {
  let busy = 2;
  const ports = fakePorts({
    upload: async (candidate, f, key) => {
      ports.calls.push(["upload", candidate.id, f.name, key]);
      if (busy-- > 0) throw new IntakeError("PDF_UPLOAD_BUSY", "Bận.");
      return "doc-1";
    },
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const done = await runRow(row, ports, () => {});
  assert.equal(rowState(done), "done");
  const uploads = ports.calls.filter((call) => call[0] === "upload");
  assert.equal(uploads.length, 3);
  assert.equal(new Set(uploads.map((call) => call[3])).size, 1);
});

test("a stale candidate revision is read again and the step runs with it", async () => {
  let revision = 1;
  const ports = fakePorts({
    startExtraction: async (candidate) => {
      ports.calls.push(["extract", candidate.revision]);
      if (candidate.revision !== revision)
        throw new IntakeError("STORAGE_CONFLICT", "Đã thay đổi.", true);
      return "complete";
    },
    reloadCandidate: async (id) => {
      ports.calls.push(["reload", id]);
      return { id, revision };
    },
  });
  const row = {
    ...intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey),
    step: "extract",
    candidate: { id: "cand-An", revision: 1 },
    applicationId: "app-1",
    documentId: "doc-1",
  };
  revision = 2; // staff corrected the candidate while the row waited
  const done = await runRow(row, ports, () => {});
  assert.equal(rowState(done), "done");
  assert.deepEqual(done.candidate, { id: "cand-An", revision: 2 });
  assert.deepEqual(
    ports.calls.filter((call) => call[0] === "extract").map((call) => call[1]),
    [1, 2],
  );
  // An unchanged revision is a real conflict: the row fails instead of looping.
  const stuck = fakePorts({
    startExtraction: async () => {
      throw new IntakeError("STORAGE_CONFLICT", "Đã thay đổi.", true);
    },
  });
  const again = await runRow(row, stuck, () => {});
  assert.equal(again.failure.code, "STORAGE_CONFLICT");
  assert.equal(stuck.calls.filter((call) => call[0] === "reload").length, 1);
});

test("AI unavailable leaves the row failed at the AI step", async () => {
  const ports = fakePorts({
    requestAi: async () => {
      throw new IntakeError("AI_UNAVAILABLE", "AI chưa khả dụng.");
    },
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const failed = await runRow(row, ports, () => {});
  assert.equal(failed.step, "ai");
  assert.equal(failed.failure.code, "AI_UNAVAILABLE");
});

test("editing a refused person spends a new candidate key", async () => {
  const ports = fakePorts({
    createCandidate: async () => {
      throw new IntakeError("CANDIDATE_INVALID", "Email chưa đúng.", true);
    },
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const failed = await runRow(row, ports, () => {});
  assert.equal(failed.failure.refused, true);
  assert.ok(personEditable(failed));
  const edited = editPerson(failed, person("Bình"), ports.newKey);
  assert.notEqual(edited.keys.candidate, failed.keys.candidate);
  assert.equal(edited.failure, null);
  assert.equal(rowState(edited), "waiting");
  // The same person keeps its key.
  assert.equal(editPerson(failed, person("An"), ports.newKey), failed);
  // Past the candidate step the person can no longer change.
  const later = { ...failed, step: "upload" };
  assert.equal(editPerson(later, person("Bình"), ports.newKey), later);
});

test("after a lost reply the candidate is resent with the same key, unchanged", async () => {
  let lost = true;
  const ports = fakePorts({
    createCandidate: async (p, key) => {
      ports.calls.push(["candidate", p.display_name, key]);
      if (lost) throw new TypeError("network");
      return { id: "cand-An", revision: 1 };
    },
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const failed = await runRow(row, ports, () => {});
  assert.equal(failed.failure.refused, false);
  assert.equal(personEditable(failed), false);
  // An edit cannot spend a new key: the first request may have been stored.
  assert.equal(editPerson(failed, person("Bình"), ports.newKey), failed);
  lost = false;
  const done = await runRow(failed, ports, () => {});
  assert.equal(rowState(done), "done");
  const sent = ports.calls.filter((call) => call[0] === "candidate");
  assert.equal(sent.length, 2);
  assert.equal(sent[0][2], sent[1][2]);
  assert.equal(sent[1][1], "An");
});

test("the queue runs rows one after another and keeps going past a failure", async () => {
  let active = 0;
  let overlap = false;
  const ports = fakePorts({
    upload: async (candidate) => {
      active += 1;
      if (active > 1) overlap = true;
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      if (candidate.id === "cand-B")
        throw new IntakeError("PDF_UPLOAD_LIMIT", "Quá lớn.");
      return `doc-${candidate.id}`;
    },
  });
  const rows = ["A", "B", "C"].map((name) =>
    intakeRow(name, file(`${name}.pdf`), person(name), null, ports.newKey),
  );
  const queue = new IntakeQueue("run-1", rows, ports);
  let notified = 0;
  queue.subscribe(() => (notified += 1));
  await queue.run();
  const states = queue.snapshot().rows.map(rowState);
  assert.deepEqual(states, ["done", "failed", "done"]);
  assert.equal(overlap, false);
  assert.equal(queue.unfinished(), 1);
  assert.ok(notified > 0);
  assert.equal(queue.snapshot().active, false);
  const order = ports.calls
    .filter((call) => call[0] === "candidate")
    .map((call) => call[1]);
  assert.deepEqual(order, ["A", "B", "C"]);
});

test("retry resumes a failed row and stop halts before the next step", async () => {
  let fail = true;
  const ports = fakePorts({
    addItem: async () => {
      if (fail) throw new IntakeError("SCREENING_RUN_FULL", "Đã đủ.");
    },
  });
  const rows = ["A", "B"].map((name) =>
    intakeRow(name, file(`${name}.pdf`), person(name), null, ports.newKey),
  );
  const queue = new IntakeQueue("run-1", rows, ports);
  await queue.run();
  assert.deepEqual(queue.snapshot().rows.map(rowState), ["failed", "failed"]);
  fail = false;
  await queue.retry("A");
  assert.deepEqual(queue.snapshot().rows.map(rowState), ["done", "failed"]);

  const stopping = fakePorts();
  const second = new IntakeQueue(
    "run-2",
    ["C", "D"].map((name) =>
      intakeRow(name, file(`${name}.pdf`), person(name), null, stopping.newKey),
    ),
    stopping,
  );
  stopping.createCandidate = async (p) => {
    second.stop();
    return { id: `cand-${p.display_name}`, revision: 1 };
  };
  await second.run();
  const [c, d] = second.snapshot().rows;
  assert.equal(c.step, "application");
  assert.equal(c.failure.code, "INTAKE_STOPPED");
  assert.equal(rowState(d), "waiting");
});

test("resume puts rows stopped by a sign-out back in line", async () => {
  let signedOut = true;
  const ports = fakePorts({
    createCandidate: async (p) => {
      if (signedOut)
        throw new DOMException("SCREENING_SESSION_CHANGED", "AbortError");
      return { id: `cand-${p.display_name}`, revision: 1 };
    },
  });
  const queue = new IntakeQueue(
    "run-3",
    ["E", "F"].map((name) =>
      intakeRow(name, file(`${name}.pdf`), person(name), null, ports.newKey),
    ),
    ports,
  );
  await queue.run();
  assert.deepEqual(
    queue.snapshot().rows.map((row) => row.failure?.code),
    ["INTAKE_STOPPED", "INTAKE_STOPPED"],
  );
  signedOut = false;
  await queue.resume();
  assert.deepEqual(queue.snapshot().rows.map(rowState), ["done", "done"]);
});

const stored = (version, digest, extra = {}) => ({
  document_id: `doc-${String(version)}`,
  content_digest: digest,
  version_number: version,
  removed_at: null,
  invalidated_at: null,
  ...extra,
});

test("a stored PDF is reused only when it is the newest version", () => {
  // Same bytes as the newest open version: reuse it.
  assert.deepEqual(pdfChoice([stored(1, "old"), stored(2, "same")], "same"), {
    kind: "reuse",
    documentId: "doc-2",
  });
  // Same bytes as an older version: upload again so it becomes the newest,
  // the one the AI job reads, confirming the duplicate content.
  assert.deepEqual(pdfChoice([stored(1, "same"), stored(2, "other")], "same"), {
    kind: "upload",
    duplicate: true,
  });
  // A removed newer version does not count; the open newest one is reused.
  assert.deepEqual(
    pdfChoice(
      [stored(1, "same"), stored(2, "other", { removed_at: "2026-12-04" })],
      "same",
    ),
    { kind: "reuse", documentId: "doc-1" },
  );
  assert.deepEqual(pdfChoice([], "same"), { kind: "upload", duplicate: false });
});

test("the duplicate check reads every page and matches contacts exactly", async () => {
  const pages = {
    first: {
      items: [{ id: "c1", email: "an.nguyen@example.test", phone: null }],
      next_after: "p2",
    },
    p2: {
      items: [
        { id: "c2", email: "AN@example.test ", phone: null },
        { id: "c3", email: null, phone: "0901 234 567" },
      ],
      next_after: null,
    },
  };
  const seen = [];
  const items = await allPages(async (after) => {
    seen.push(after);
    return after === null ? pages.first : pages[after];
  }, 20);
  assert.deepEqual(seen, [null, "p2"]);
  const matches = exactContacts(items, {
    email: "an@example.test",
    phone: "0901234567",
  });
  // c1 only contains the email; the exact matches are on page 2.
  assert.deepEqual(
    matches.map((item) => item.id),
    ["c2", "c3"],
  );
  // A list longer than the cap is never read as "no duplicate".
  const endless = await allPages(
    async (after) => ({ items: [], next_after: (after ?? 0) + 1 }),
    3,
  );
  assert.equal(endless, null);
});

test("a CV kept only as a removed upload is still a duplicate for the server", () => {
  assert.deepEqual(
    pdfChoice(
      [stored(1, "same", { removed_at: "2026-12-04" }), stored(2, "other")],
      "same",
    ),
    { kind: "upload", duplicate: true },
  );
  // A quarantined copy is not counted, as on the server.
  assert.deepEqual(
    pdfChoice([stored(1, "same", { invalidated_at: "2026-12-04" })], "same"),
    { kind: "upload", duplicate: false },
  );
});

test("a row refused by the server mid-batch resumes with the stopped ones", () => {
  const base = intakeRow("r1", file("an.pdf"), person("An"), null, () => "k");
  const fail = (code) => ({
    ...base,
    step: "ai",
    failure: { code, message: "x", refused: true },
  });
  assert.equal(resumable(fail("AUTH_DENIED")), true);
  assert.equal(resumable(fail("INTAKE_STOPPED")), true);
  assert.equal(resumable(fail("AI_UNAVAILABLE")), false);
});

const draft = (id, contact, extra = {}) => ({
  ...draftRow(
    id,
    file(`${id}.pdf`),
    { display_name: id, ...contact },
    null,
    null,
  ),
  check: "done",
  matches: [],
  ...extra,
});

test("editing an email or phone voids the duplicate check and the choice", () => {
  const row = draft(
    "a",
    { email: "a@example.test", phone: "" },
    {
      matches: [{ id: "c1", email: "a@example.test", phone: null }],
      choice: "c1",
    },
  );
  const renamed = withPerson(row, { ...row.person, display_name: "An" });
  assert.equal(renamed.check, "done");
  assert.equal(renamed.choice, "c1");
  const moved = withPerson(row, { ...row.person, email: "b@example.test" });
  assert.equal(moved.check, "stale");
  assert.equal(moved.choice, "");
  assert.equal(moved.matches, null);
  // Filing waits for a check of the new email, even when Enter skips the blur.
  assert.match(rowProblem(moved, null), /Kiểm tra lại/u);
  // Only letter case or spacing changed: the check still holds.
  assert.equal(
    withPerson(row, { ...row.person, email: " A@Example.test" }).check,
    "done",
  );
});

test("rows of one batch with the same email or phone block each other", () => {
  const rows = [
    draft("vi", { email: "a@example.test", phone: "" }),
    draft("en", { email: "A@example.test", phone: "" }),
    draft("other", { email: "", phone: "0901 234 567" }),
    draft("again", { email: "c@example.test", phone: "0901234567" }),
  ];
  const conflicts = batchConflicts(rows);
  assert.deepEqual(
    [...conflicts],
    [
      ["en", "vi.pdf"],
      ["again", "other.pdf"],
    ],
  );
  assert.match(rowProblem(rows[1], conflicts.get("en")), /vi\.pdf/u);
  assert.equal(rowProblem(rows[0], conflicts.get("vi") ?? null), null);
});

test("a file the server refuses blocks its row; a failed prefill does not", () => {
  assert.equal(refusesFile("PDF_UPLOAD_LIMIT"), true);
  assert.equal(refusesFile("PDF_ENCRYPTED"), true);
  assert.equal(refusesFile("SCREENING_PREVIEW_UNAVAILABLE"), false);
  assert.equal(refusesFile("INTAKE_CONNECTION_LOST"), false);
  const blocked = draft(
    "big",
    { email: "x@example.test", phone: "" },
    {
      blocked: "Tệp vượt giới hạn.",
    },
  );
  assert.match(rowProblem(blocked, null), /Bỏ tệp này khỏi lô/u);
});

test("exact totals compare as fractions, never by the rounded total", () => {
  assert.deepEqual(exactValue("3.5"), { numerator: 35n, denominator: 10n });
  assert.deepEqual(exactValue("10/3"), { numerator: 10n, denominator: 3n });
  assert.equal(exactValue("abc"), null);
  assert.equal(exactValue("1/0"), null);
  // Weights 1000/1 with levels (3,1) and (3,2): both show 3.00.
  assert.equal(byExactTotalDesc("3002/1001", "3001/1001"), -1);
  assert.equal(byExactTotalDesc("3001/1001", "3002/1001"), 1);
  assert.equal(byExactTotalDesc("3.5", "7/2"), 0);
  assert.equal(byExactTotalDesc(null, "1"), 1);
  assert.equal(byExactTotalDesc("1", null), -1);
});

const boardRow = (id, added, extra) => ({
  application_id: id,
  added_at: `2026-12-04T03:0${String(added)}:00+00:00`,
  confirmed: null,
  ai_estimate: null,
  ...extra,
});
const confirmedAt = (exact) => ({
  confirmed: { total: "3.00", exact_total: exact },
});
const estimatedAt = (exact) => ({
  ai_estimate: { total: "3.00", exact_total: exact },
});

test("confirmed rows rank by the exact staff total", () => {
  const rows = [
    boardRow("first", 1, confirmedAt("3001/1001")),
    boardRow("none", 2, { confirmed: { total: null, exact_total: null } }),
    boardRow("second", 3, confirmedAt("3002/1001")),
    boardRow("pending", 4, {}),
  ];
  assert.deepEqual(
    confirmedRows(rows).map((row) => row.application_id),
    ["second", "first", "none"],
  );
});

test("pending rows rank by the exact AI estimate, then by intake order", () => {
  const rows = [
    boardRow("late", 4, {}),
    boardRow("low", 1, estimatedAt("3001/1001")),
    boardRow("early", 2, {}),
    boardRow("high", 3, estimatedAt("3002/1001")),
    boardRow("done", 5, confirmedAt("5")),
  ];
  assert.deepEqual(
    pendingRows(rows).map((row) => row.application_id),
    ["high", "low", "early", "late"],
  );
});
