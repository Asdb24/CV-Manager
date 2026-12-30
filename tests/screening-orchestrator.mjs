import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IntakeError,
  IntakeQueue,
  editPerson,
  intakeRow,
  parked,
  personEditable,
  intakeTiming,
  refusesFile,
  retryable,
  rowState,
  runRow,
  runAiOutcome,
  readCvOutcome,
  READ_CV_BUSY_RETRY_MS,
  RUN_AI_BUSY_RETRY_MS,
  RUN_AI_RETRY_MS,
} from "../apps/desktop/src/screening/orchestrator.ts";
import {
  DraftRows,
  aiBatchProgress,
  aiBatchProgressText,
  fileProblem,
  progressText,
  searchTerms,
} from "../apps/desktop/src/screening/matching.ts";
import {
  allPages,
  exactContacts,
  pdfChoice,
} from "../apps/desktop/src/screening/matching.ts";
import {
  batchConflicts,
  draftRow,
  regroup,
  reusableRows,
  rowChecking,
  rowProblem,
  startNote,
  withPerson,
  withReused,
  byExactTotalDesc,
  confirmedRows,
  exactValue,
  pendingRows,
  needsRereadOnly,
  needsRunAi,
  queueAsks,
  queueReads,
  awaitsReading,
  rowActions,
  needsStaff,
  openBands,
  shownRows,
  nextShownLimit,
  GROUP_PAGE_SIZE,
  queueFailureSettled,
  readableNow,
  readStepSettled,
  intakeJob,
  rankChanges,
  rankChangeText,
  rankDetailText,
  rescoreTitle,
  estimateBand,
  compareEstimated,
  nextPollMs,
  queueWorking,
  IDLE_POLL_MAX_MS,
} from "../apps/desktop/src/screening/matching.ts";
import {
  PARTIAL_LABEL,
  bandTitle,
  coverageText,
  mandatoryNotes,
  partialShare,
  unknownText,
} from "../apps/desktop/src/screening/estimate.ts";
import { focusLost, neighbourAfterRemoval } from "../apps/desktop/src/focus.ts";
import {
  AI_QUEUE_NOTE,
  aiQueueNote,
  rescoreQueueNote,
} from "../apps/desktop/src/screening/queue-note.ts";
import { readFileSync } from "node:fs";

// Synthetic fakes of the server ports: order, keys and recovery only.
function fakePorts(overrides = {}) {
  const calls = [];
  let counter = 0;
  const ports = {
    calls,
    clock: 0,
    newKey: () => `key-${String((counter += 1))}`,
    now: () => ports.clock,
    sleep: async (ms) => {
      calls.push(["sleep", ms]);
      ports.clock += ms;
    },
    // Whether the application's newest AI job reads the row's CV: by default
    // the job the row queued does.
    aiReads: async (applicationId, documentId) => {
      calls.push(["ai-reads", applicationId, documentId]);
      return true;
    },
    prepareFile: async () => {},
    releaseFile: () => {},
    createCandidate: async (person, key) => {
      calls.push(["candidate", person.display_name, key]);
      return { id: `cand-${person.display_name}`, revision: 1, scope: "s1" };
    },
    createApplication: async (candidateId, key) => {
      calls.push(["application", candidateId, key]);
      return { id: `app-${candidateId}`, scope: "s1" };
    },
    findApplication: async (candidateId) => {
      calls.push(["find", candidateId]);
      return { id: `old-app-${candidateId}`, scope: "s1" };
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
      return { id: candidateId, revision: 1, scope: "s1" };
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
    ["candidate", "application", "item", "upload", "extract", "ai", "ai-reads"],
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
    { id: "cand-old", revision: 4, scope: "s1" },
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
      return { id: "cand-An", revision: 1, scope: "s1" };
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
      if (fail)
        throw new IntakeError("SCREENING_NOT_FOUND", "Không thấy lượt.");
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
    return { id: `cand-${p.display_name}`, revision: 1, scope: "s1" };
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
      return { id: `cand-${p.display_name}`, revision: 1, scope: "s1" };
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

test("IntakeQueue.run exits cleanly without rejecting when sleep aborts while waiting on parkedUntil", async () => {
  let sleepCalls = 0;
  const ports = fakePorts({
    requestAi: async () => {
      throw new IntakeError("AI_BUSY", "AI đang chạy lượt cũ.", true);
    },
    aiReads: async () => false,
    sleep: async () => {
      sleepCalls += 1;
      throw new DOMException("SCREENING_SESSION_CHANGED", "AbortError");
    },
  });
  const rows = ["A", "B"].map((name) =>
    intakeRow(name, file(`${name}.pdf`), person(name), null, ports.newKey),
  );
  const queue = new IntakeQueue("run-parked-abort", rows, ports);
  await queue.run();
  assert.equal(sleepCalls, 1);
  assert.equal(queue.snapshot().active, false);
  for (const row of queue.snapshot().rows) {
    assert.equal(rowState(row), "waiting");
    assert.equal(row.failure, null);
    assert.equal(parked(row), true);
  }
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

test("retry covers what can pass on a second try", () => {
  const base = intakeRow("r1", file("an.pdf"), person("An"), null, () => "k");
  const fail = (code, refused = true, step = "upload") => ({
    ...base,
    step,
    failure: { code, message: "x", refused },
  });
  for (const [label, row] of [
    ["PDF_UPLOAD_TIMEOUT", fail("PDF_UPLOAD_TIMEOUT", true)],
    ["PDF_UPLOAD_INTERRUPTED", fail("PDF_UPLOAD_INTERRUPTED", true)],
    ["PDF_EXTRACTION_BUSY", fail("PDF_EXTRACTION_BUSY", true)],
    ["PDF_UPLOAD_BUSY", fail("PDF_UPLOAD_BUSY", true)],
    ["STORAGE_CONFLICT", fail("STORAGE_CONFLICT", true)],
    ["STORAGE_UNAVAILABLE", fail("STORAGE_UNAVAILABLE", true)],
    ["CANDIDATE_REVISION_CONFLICT", fail("CANDIDATE_REVISION_CONFLICT", true)],
    ["PDF_EXTRACTION_FAILED", fail("PDF_EXTRACTION_FAILED", true)],
    ["AI_UNAVAILABLE", fail("AI_UNAVAILABLE", true)],
    ["INTAKE_STOPPED", fail("INTAKE_STOPPED", false)],
    ["AUTH_DENIED", fail("AUTH_DENIED", true)],
    ["AUTH_DENIED at candidate", fail("AUTH_DENIED", true, "candidate")],
    ["ACCESS_DENIED", fail("ACCESS_DENIED", true)],
    [
      "APPLICATION_LIFECYCLE_CONFLICT",
      fail("APPLICATION_LIFECYCLE_CONFLICT", true, "application"),
    ],
    [
      "APPLICATION_BINDING_INVALID",
      fail("APPLICATION_BINDING_INVALID", true, "application"),
    ],
    ["SCREENING_NOT_FOUND", fail("SCREENING_NOT_FOUND", true, "item")],
    [
      "APPLICATION_ACCESS_DENIED",
      fail("APPLICATION_ACCESS_DENIED", true, "item"),
    ],
    [
      "STORAGE_SECURITY_CHECK_REQUIRED",
      fail("STORAGE_SECURITY_CHECK_REQUIRED", true),
    ],
    ["not refused", fail("INTAKE_CONNECTION_LOST", false)],
    ["AI_BUSY not refused", fail("AI_BUSY", false)],
  ])
    assert.equal(retryable(row), true, `${label} must be retryable`);

  for (const [label, row] of [
    [
      "INTAKE_FILE_UNREADABLE at candidate",
      fail("INTAKE_FILE_UNREADABLE", true, "candidate"),
    ],
    [
      "INTAKE_FILE_UNREADABLE at upload",
      fail("INTAKE_FILE_UNREADABLE", true, "upload"),
    ],
    ["PDF_UPLOAD_MISMATCH", fail("PDF_UPLOAD_MISMATCH", true, "upload")],
    ["PDF_EXTRACTION_UNREADABLE", fail("PDF_EXTRACTION_UNREADABLE", true)],
    ["SCREENING_CV_REPLACED", fail("SCREENING_CV_REPLACED", true)],
    [
      "SCREENING_CANDIDATE_CORRECTED",
      fail("SCREENING_CANDIDATE_CORRECTED", true),
    ],
    ["SCREENING_PDF_LIST_TOO_LONG", fail("SCREENING_PDF_LIST_TOO_LONG", true)],
    ["refused file (limit)", fail("PDF_UPLOAD_LIMIT", true)],
    ["refused file (encrypted)", fail("PDF_ENCRYPTED", true)],
    ["refused file (flag false)", fail("PDF_CORRUPT", false)],
    ["refused person", fail("CANDIDATE_INVALID", true, "candidate")],
    ["done row", { ...fail("INTAKE_STOPPED", false), step: "done" }],
    ["running row", { ...fail("INTAKE_STOPPED", false), running: true }],
    ["waiting row", base],
  ])
    assert.equal(retryable(row), false, `${label} must not be retryable`);

  assert.equal(
    personEditable(fail("INTAKE_FILE_UNREADABLE", true, "candidate")),
    false,
  );
  assert.equal(
    personEditable(fail("INTAKE_FILE_UNREADABLE", true, "upload")),
    false,
  );
  assert.equal(
    personEditable(fail("PDF_UPLOAD_MISMATCH", true, "upload")),
    false,
  );
});

test("prepareFile failure stops before createCandidate and createApplication", async () => {
  let released = 0;
  const ports = fakePorts({
    prepareFile: async () => {
      throw new IntakeError(
        "INTAKE_FILE_UNREADABLE",
        "Không đọc được tệp trên máy.",
        true,
      );
    },
    releaseFile: () => {
      released += 1;
    },
  });
  const queue = new IntakeQueue(
    "run-unreadable",
    [intakeRow("u1", file("missing.pdf"), person("An"), null, ports.newKey)],
    ports,
  );
  await queue.run();
  const [row] = queue.snapshot().rows;
  assert.equal(rowState(row), "failed");
  assert.equal(row.step, "candidate");
  assert.equal(row.failure?.code, "INTAKE_FILE_UNREADABLE");
  assert.equal(retryable(row), false);
  assert.equal(personEditable(row), false);
  assert.equal(released, 1);
  assert.deepEqual(
    ports.calls.filter(
      (call) => call[0] === "candidate" || call[0] === "application",
    ),
    [],
  );
});

test("resume while run is active requeues a failed row once", async () => {
  let failA = true;
  let aUploads = 0;
  let resolveB;
  const bStarted = new Promise((resolve) => {
    resolveB = resolve;
  });
  let releaseB;
  const bGate = new Promise((resolve) => {
    releaseB = resolve;
  });
  const ports = fakePorts({
    upload: async (candidate) => {
      if (candidate.id === "cand-A") {
        aUploads += 1;
        if (failA) throw new TypeError("network");
        return "doc-cand-A";
      }
      resolveB();
      await bGate;
      return "doc-cand-B";
    },
  });
  const queue = new IntakeQueue(
    "run-active-resume",
    ["A", "B"].map((name) =>
      intakeRow(name, file(`${name}.pdf`), person(name), null, ports.newKey),
    ),
    ports,
  );
  const running = queue.run();
  await bStarted;
  assert.equal(queue.snapshot().active, true);
  assert.equal(rowState(queue.snapshot().rows[0]), "failed");
  failA = false;
  void queue.resume();
  releaseB();
  await running;
  assert.deepEqual(queue.snapshot().rows.map(rowState), ["done", "done"]);
  assert.equal(aUploads, 2, "failed row runs exactly once more after resume");
});

test("resume requeues each retryable row once", async () => {
  const attempts = [];
  const ports = fakePorts({
    upload: async (candidate, f) => {
      attempts.push(["upload", candidate.id, f.name]);
      if (candidate.id === "cand-B")
        throw new IntakeError("PDF_UPLOAD_TIMEOUT", "Quá thời gian.", true);
      return `doc-${candidate.id}`;
    },
    startExtraction: async (candidate, documentId) => {
      attempts.push(["extract", candidate.id, documentId]);
      return "complete";
    },
    requestAi: async (applicationId) => {
      attempts.push(["ai", applicationId]);
    },
  });
  const make = (id, step, failure, extra = {}) => ({
    ...intakeRow(id, file(`${id}.pdf`), person(id), null, ports.newKey),
    step,
    candidate: { id: `cand-${id}`, revision: 1, scope: "s1" },
    applicationId: `app-cand-${id}`,
    applicationScope: "s1",
    documentId: step === "ai" || step === "extract" ? `doc-cand-${id}` : null,
    failure,
    ...extra,
  });
  const queue = new IntakeQueue(
    "run-retry",
    [
      make(
        "A",
        "ai",
        { code: "AI_UNAVAILABLE", message: "AI tắt.", refused: true },
        { aiBusyCount: 5 },
      ),
      make("B", "upload", {
        code: "PDF_UPLOAD_INTERRUPTED",
        message: "Ngắt tải.",
        refused: true,
      }),
      make("C", "extract", {
        code: "PDF_EXTRACTION_UNREADABLE",
        message: "Không đọc được.",
        refused: true,
      }),
    ],
    ports,
  );
  await queue.resume();
  const [a, b, c] = queue.snapshot().rows;
  assert.equal(rowState(a), "done");
  assert.equal(a.aiBusyCount, 0);
  assert.equal(rowState(b), "failed");
  assert.equal(b.failure?.code, "PDF_UPLOAD_TIMEOUT");
  assert.equal(
    attempts.filter((call) => call[0] === "upload" && call[1] === "cand-B")
      .length,
    1,
    "retryable row runs once on resume, even if it fails again",
  );
  assert.equal(rowState(c), "failed");
  assert.equal(c.failure?.code, "PDF_EXTRACTION_UNREADABLE");
  assert.equal(
    attempts.some((call) => call[1] === "cand-C"),
    false,
    "refused row is left untouched",
  );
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
  // Filing waits for a check of the new email: stale is checking, not a blocking problem.
  assert.equal(rowProblem(moved, null), null);
  assert.equal(rowChecking(moved), true);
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
      ["en", { file: "vi.pdf", kind: "contact" }],
      ["again", { file: "other.pdf", kind: "contact" }],
    ],
  );
  // A contact clash is cleared by editing the contact, not by a choice.
  const problem = rowProblem(rows[1], conflicts.get("en"));
  assert.equal(problem?.at, "email");
  assert.match(problem?.text ?? "", /vi\.pdf/u);
  assert.match(problem?.text ?? "", /sửa email, số điện thoại/u);
  assert.doesNotMatch(problem?.text ?? "", /chọn ứng viên khác/u);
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
  const blockedProblem = rowProblem(blocked, null);
  assert.equal(blockedProblem?.at, "remove");
  assert.match(blockedProblem?.text ?? "", /Bỏ tệp này khỏi lô/u);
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
  ai_partial_estimate: null,
  ai_coverage: null,
  integrity: null,
  ...extra,
});
const confirmedAt = (exact) => ({
  confirmed: { total: "3.00", exact_total: exact },
});
const estimatedAt = (exact) => ({
  ai_estimate: { total: "3.00", exact_total: exact },
});
// A coverage as the server writes it (screening_contracts.AiCoverage).
const coverage = (known, weighted, percent, share, changes = {}) => ({
  known,
  weighted,
  known_weight_percent: percent,
  exact_share: share,
  unknown: [],
  mandatory_unknown: [],
  mandatory_below: [],
  ...changes,
});
const partialAt = (exact, known, percent, share) => ({
  ai_partial_estimate: {
    kind: "ai_partial_estimate",
    value: "0.00",
    exact_value: exact,
  },
  ai_coverage: coverage(known, 4, percent, share),
});
const thinAt = (known, percent, share) => ({
  ai_coverage: coverage(known, 4, percent, share),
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

test("pending rows: estimates on known criteria rank with full ones, thin readings after", () => {
  const rows = [
    boardRow("none-late", 9, {}),
    boardRow("full-4", 1, { ...estimatedAt("4"), ai_coverage: null }),
    boardRow("thin-5", 2, thinAt(1, 30, "0.3")),
    boardRow("partial-4.4", 3, partialAt("4.4", 3, 70, "0.7")),
    boardRow("partial-4-75", 4, partialAt("4", 3, 75, "0.75")),
    boardRow("partial-5-55", 5, partialAt("5", 2, 55, "0.55")),
    boardRow("thin-zero", 6, thinAt(0, 0, "0")),
    boardRow("thin-45", 7, thinAt(2, 45, "0.45")),
    boardRow("none-early", 8, {}),
    boardRow("done", 10, confirmedAt("5")),
  ];
  assert.deepEqual(
    pendingRows(rows).map((row) => row.application_id),
    [
      "partial-5-55",
      "partial-4.4",
      // A tie on the number: the full estimate (all of the weight) first.
      "full-4",
      "partial-4-75",
      // No number: by the known share, so 1 criterion at level 5 never passes a number.
      "thin-45",
      "thin-5",
      "thin-zero",
      "none-early",
      "none-late",
    ],
  );
  assert.deepEqual(
    pendingRows(rows).map(estimateBand),
    [0, 0, 0, 0, 1, 1, 1, 2, 2],
  );
});

test("a tie on the number and the share falls back to intake order", () => {
  const rows = [
    boardRow("later", 3, partialAt("7/2", 3, 70, "0.7")),
    boardRow("earlier", 1, partialAt("3.5", 3, 70, "7/10")),
  ];
  assert.deepEqual(
    pendingRows(rows).map((row) => row.application_id),
    ["earlier", "later"],
  );
  const [a, b] = rows;
  // Antisymmetric, so the sort is well defined.
  assert.equal(
    Math.sign(compareEstimated(a, b)),
    -Math.sign(compareEstimated(b, a)),
  );
});

test("a review hint never changes a row's rank", () => {
  const hint = {
    integrity: {
      version: "ig-v1",
      document_id: "doc",
      count: 3,
      codes: ["INSTRUCTION_LINE"],
    },
  };
  const plain = [
    boardRow("late", 4, {}),
    boardRow("low", 1, estimatedAt("3001/1001")),
    boardRow("early", 2, {}),
    boardRow("high", 3, estimatedAt("3002/1001")),
    boardRow("first", 1, confirmedAt("3001/1001")),
    boardRow("second", 3, confirmedAt("3002/1001")),
  ];
  const hinted = plain.map((row, index) =>
    index % 2 === 0 ? { ...row, ...hint } : row,
  );
  const ids = (rows) => rows.map((row) => row.application_id);
  assert.deepEqual(ids(pendingRows(hinted)), ids(pendingRows(plain)));
  assert.deepEqual(ids(confirmedRows(hinted)), ids(confirmedRows(plain)));
});

// --- Revision changes ---------------------------------------------------------------

const atStep = (ports, step, extra = {}) => ({
  ...intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey),
  step,
  candidate: { id: "cand-An", revision: 1, scope: "s1" },
  applicationId: "app-1",
  applicationScope: "s1",
  documentId: step === "extract" ? "doc-old-scope" : null,
  ...extra,
});

test("a correction fails the row: its application stays hidden in the old scope", async () => {
  // The server as a correction leaves it: a new scope for the candidate,
  // while the row's application stays in the old, revoked scope.
  const server = { revision: 1, scope: "s1" };
  const applicationScope = { "app-1": "s1" };
  const ports = fakePorts({
    reloadCandidate: async (id) => ({ id, ...server }),
    upload: async (candidate, f, key) => {
      ports.calls.push(["upload", candidate.revision, key]);
      return "doc-new-scope";
    },
    startExtraction: async (candidate) => {
      if (candidate.revision !== server.revision)
        throw new IntakeError("STORAGE_CONFLICT", "Đã thay đổi.", true);
      return "complete";
    },
    requestAi: async (applicationId) => {
      if (applicationScope[applicationId] !== server.scope)
        throw new IntakeError("ACCESS_DENIED", "Không có quyền.", true);
    },
  });
  const row = atStep(ports, "extract");
  Object.assign(server, { revision: 2, scope: "s2" }); // staff corrected the name
  const failed = await runRow(row, ports, () => {});
  assert.equal(rowState(failed), "failed");
  assert.equal(failed.failure.code, "SCREENING_CANDIDATE_CORRECTED");
  assert.match(failed.failure.message, /hiệu chỉnh/u);
  // No second CV is stored in the new scope for an application that cannot use it.
  assert.equal(ports.calls.filter((call) => call[0] === "upload").length, 0);
});

test("a correction before the application step still finishes the row", async () => {
  // Row of an existing candidate picked at the confirm table (revision 3, s1).
  // Before the row runs, staff correct the candidate: revision 4, scope s2. The
  // application is then created in s2, where it is visible; only the upload,
  // sent under revision 3, meets the conflict.
  const server = { revision: 4, scope: "s2" };
  const ports = fakePorts({
    reloadCandidate: async (id) => ({ id, ...server }),
    createApplication: async (candidateId, key) => {
      ports.calls.push(["application", candidateId, key]);
      return { id: "app-new", scope: server.scope };
    },
    upload: async (candidate, f, key) => {
      ports.calls.push(["upload", candidate.revision, key]);
      if (candidate.revision !== server.revision)
        throw new IntakeError("STORAGE_CONFLICT", "Đã thay đổi.", true);
      return "doc-s2";
    },
  });
  const row = intakeRow(
    "r5",
    file("x.pdf"),
    person("X"),
    { id: "cand-X", revision: 3, scope: "s1" },
    ports.newKey,
  );
  const done = await runRow(row, ports, () => {});
  assert.equal(rowState(done), "done");
  assert.equal(done.applicationScope, "s2");
  assert.deepEqual(done.candidate, { id: "cand-X", revision: 4, scope: "s2" });
  const uploads = ports.calls.filter((call) => call[0] === "upload");
  assert.deepEqual(
    uploads.map((call) => call[1]),
    [3, 4],
  );
  assert.notEqual(uploads[0][2], uploads[1][2], "a fresh upload key");
});

test("after an archive and restore the CV is uploaded again under a fresh key", async () => {
  // The server binds a reservation to the revision and scope it was made under,
  // and a correction moves the candidate to a new scope.
  let revision = 1;
  const ports = fakePorts({
    reloadCandidate: async (id) => ({ id, revision, scope: "s1" }),
    upload: async (candidate, f, key) => {
      ports.calls.push(["upload", candidate.revision, key]);
      if (candidate.revision !== revision)
        throw new IntakeError("STORAGE_CONFLICT", "Đã thay đổi.", true);
      return `doc-rev-${String(candidate.revision)}`;
    },
    startExtraction: async (candidate, documentId) => {
      ports.calls.push(["extract", candidate.revision, documentId]);
      if (candidate.revision !== revision)
        throw new IntakeError("STORAGE_CONFLICT", "Đã thay đổi.", true);
      return "complete";
    },
  });
  const row = atStep(ports, "extract");
  revision = 2; // staff corrected the candidate while the row waited at extract
  const done = await runRow(row, ports, () => {});
  assert.equal(rowState(done), "done");
  assert.deepEqual(done.candidate, { id: "cand-An", revision: 2, scope: "s1" });
  const uploads = ports.calls.filter((call) => call[0] === "upload");
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0][1], 2);
  assert.notEqual(uploads[0][2], row.keys.upload, "a fresh upload key");
  assert.deepEqual(
    ports.calls
      .filter((call) => call[0] === "extract")
      .map((call) => call.slice(1)),
    [
      [1, "doc-old-scope"],
      [2, "doc-rev-2"],
    ],
  );
});

test("a reservation conflict at the upload step gets one fresh key, not a loop", async () => {
  const keys = [];
  const ports = fakePorts({
    upload: async (candidate, f, key) => {
      keys.push(key);
      throw new IntakeError("STORAGE_CONFLICT", "Đã thay đổi.", true);
    },
  });
  const row = atStep(ports, "upload");
  const failed = await runRow(row, ports, () => {});
  assert.equal(failed.failure.code, "STORAGE_CONFLICT");
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
  // A revision that moved again later still gets its own fresh key.
  let revision = 1;
  const moving = fakePorts({
    reloadCandidate: async (id) => ({ id, revision, scope: "s1" }),
    upload: async (candidate, f, key) => {
      moving.calls.push(["upload", candidate.revision, key]);
      if (candidate.revision !== revision)
        throw new IntakeError("STORAGE_CONFLICT", "Đã thay đổi.", true);
      return "doc-1";
    },
  });
  revision = 3;
  const done = await runRow(
    { ...atStep(moving, "upload"), uploadKeyFresh: true },
    moving,
    () => {},
  );
  assert.equal(rowState(done), "done");
});

test("expired upload reservation (409 STORAGE_UNAVAILABLE) rotates key once per run without looping", async () => {
  // 1. Interrupted upload -> resume hits 409 STORAGE_UNAVAILABLE on old key -> rotates once and completes.
  const seenKeys = [];
  let initialKey = "";
  let firstRun = true;
  const ports = fakePorts({
    upload: async (_candidate, _f, key) => {
      seenKeys.push(key);
      if (firstRun) {
        initialKey = key;
        firstRun = false;
        throw new IntakeError("PDF_UPLOAD_INTERRUPTED", "Mất kết nối.", true);
      }
      if (key === initialKey) {
        throw new IntakeError("STORAGE_UNAVAILABLE", "Hết hạn đặt chỗ.", true);
      }
      return "doc-rotated";
    },
  });
  const queue = new IntakeQueue(
    "run-storage-ttl",
    [intakeRow("r1", file("a.pdf"), person("An"), null, ports.newKey)],
    ports,
  );
  await queue.run();
  assert.equal(rowState(queue.snapshot().rows[0]), "failed");
  await queue.resume();
  assert.equal(rowState(queue.snapshot().rows[0]), "done");
  assert.equal(seenKeys.length, 3);
  assert.equal(seenKeys[0], seenKeys[1]);
  assert.notEqual(seenKeys[2], seenKeys[1]);

  // 2. Edge (a): fresh key also returns 409 STORAGE_UNAVAILABLE -> stops with failure, no infinite loop.
  const loopKeys = [];
  const stuckPorts = fakePorts({
    upload: async (_candidate, _f, key) => {
      loopKeys.push(key);
      throw new IntakeError("STORAGE_UNAVAILABLE", "Hết hạn đặt chỗ.", true);
    },
  });
  const stuckRow = await runRow(
    atStep(stuckPorts, "upload"),
    stuckPorts,
    () => {},
  );
  assert.equal(rowState(stuckRow), "failed");
  assert.equal(stuckRow.failure?.code, "STORAGE_UNAVAILABLE");
  assert.equal(stuckRow.uploadKeyFresh, false);
  assert.equal(loopKeys.length, 2);
  assert.notEqual(loopKeys[0], loopKeys[1]);

  // 3. Edge (b): rotated after STORAGE_CONFLICT then failed with PDF_UPLOAD_TIMEOUT ->
  // resume hitting 409 STORAGE_UNAVAILABLE still rotates a fresh key and succeeds.
  const edgeKeys = [];
  let stage = "conflict";
  const edgePorts = fakePorts({
    upload: async (_candidate, _f, key) => {
      edgeKeys.push(key);
      if (stage === "conflict") {
        stage = "timeout";
        throw new IntakeError("STORAGE_CONFLICT", "Đã thay đổi.", true);
      }
      if (stage === "timeout") {
        stage = "expired";
        throw new IntakeError("PDF_UPLOAD_TIMEOUT", "Quá thời gian.", true);
      }
      if (stage === "expired") {
        stage = "ok";
        throw new IntakeError("STORAGE_UNAVAILABLE", "Hết hạn đặt chỗ.", true);
      }
      return "doc-after-edge";
    },
  });
  const edgeQueue = new IntakeQueue(
    "run-edge-b",
    [intakeRow("r2", file("b.pdf"), person("Bình"), null, edgePorts.newKey)],
    edgePorts,
  );
  await edgeQueue.run();
  assert.equal(
    edgeQueue.snapshot().rows[0].failure?.code,
    "PDF_UPLOAD_TIMEOUT",
  );
  assert.equal(edgeQueue.snapshot().rows[0].uploadKeyFresh, false);
  await edgeQueue.resume();
  assert.equal(rowState(edgeQueue.snapshot().rows[0]), "done");
  assert.equal(edgeKeys.length, 4);
  assert.notEqual(edgeKeys[0], edgeKeys[1]);
  assert.equal(edgeKeys[1], edgeKeys[2]);
  assert.notEqual(edgeKeys[2], edgeKeys[3]);
});

// --- Busy shared resources -----------------------------------------------------------

test("an extraction that finds the PDF slot busy waits and asks again", async () => {
  let busyStart = 1;
  let busyPoll = 1;
  const ports = fakePorts({
    startExtraction: async () => {
      if (busyStart-- > 0) throw new IntakeError("PDF_UPLOAD_BUSY", "Bận.");
      return "pending";
    },
    extractionState: async () => {
      if (busyPoll-- > 0) throw new IntakeError("PDF_UPLOAD_BUSY", "Bận.");
      return "complete";
    },
  });
  const done = await runRow(atStep(ports, "extract"), ports, () => {});
  assert.equal(rowState(done), "done");
});

test("AI busy sets the row aside and the queue goes on with the others", async () => {
  let busy = 2;
  const ports = fakePorts({
    requestAi: async (applicationId, key) => {
      ports.calls.push(["ai", applicationId, key]);
      if (applicationId === "app-cand-A" && busy-- > 0)
        throw new IntakeError("AI_BUSY", "Đang chạy.", true);
    },
    // While A's older job is busy it reads an older CV.
    aiReads: async (applicationId) =>
      !(applicationId === "app-cand-A" && busy >= 0),
  });
  const rows = ["A", "B", "C"].map((name) =>
    intakeRow(name, file(`${name}.pdf`), person(name), null, ports.newKey),
  );
  const queue = new IntakeQueue("run-busy", rows, ports);
  const seen = [];
  queue.subscribe(() => {
    const a = queue.snapshot().rows[0];
    if (parked(a)) seen.push("A parked");
  });
  await queue.run();
  assert.deepEqual(queue.snapshot().rows.map(rowState), [
    "done",
    "done",
    "done",
  ]);
  assert.ok(seen.length > 0, "A was parked, not failed");
  // B and C were filed while A waited; A asked again later under the same key.
  const ai = ports.calls.filter((call) => call[0] === "ai");
  assert.deepEqual(
    ai.map((call) => call[1]),
    ["app-cand-A", "app-cand-B", "app-cand-C", "app-cand-A", "app-cand-A"],
  );
  assert.equal(
    new Set(ai.filter((c) => c[1] === "app-cand-A").map((c) => c[2])).size,
    1,
  );
});

test("an AI job already reading the row's CV is the job the row asks for", async () => {
  const ports = fakePorts({
    requestAi: async (applicationId, key) => {
      ports.calls.push(["ai", applicationId, key]);
      throw new IntakeError("AI_BUSY", "Đang chạy.", true);
    },
    aiReads: async (applicationId, documentId) => documentId === "doc-cand-An",
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const done = await runRow(row, ports, () => {});
  assert.equal(rowState(done), "done");
  assert.equal(ports.calls.filter((call) => call[0] === "ai").length, 1);
});

test("AI busy past the limit fails the row; retry starts the count again", async () => {
  const tries = intakeTiming.aiBusyTries;
  intakeTiming.aiBusyTries = 2;
  try {
    let busy = Infinity;
    const ports = fakePorts({
      requestAi: async () => {
        if (busy-- > 0) throw new IntakeError("AI_BUSY", "Đang chạy.", true);
      },
      // The busy older job reads another CV; the row's own job reads its CV.
      aiReads: async () => busy < 0,
    });
    const queue = new IntakeQueue(
      "run-x",
      [intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey)],
      ports,
    );
    await queue.run();
    let [row] = queue.snapshot().rows;
    assert.equal(rowState(row), "failed");
    assert.equal(row.failure.code, "AI_BUSY");
    assert.equal(row.failure.refused, false);
    assert.equal(row.aiBusyCount, 1);
    // Thử lại: the older job is still busy once more, then free. The row is set
    // aside again (its count starts over) instead of failing at once.
    busy = 1;
    let parkedAgain = false;
    queue.subscribe(() => {
      const [current] = queue.snapshot().rows;
      if (parked(current) && current.aiBusyCount === 1) parkedAgain = true;
    });
    await queue.retry("r1");
    [row] = queue.snapshot().rows;
    assert.ok(parkedAgain, "parked again after the retry");
    assert.equal(rowState(row), "done");
  } finally {
    intakeTiming.aiBusyTries = tries;
  }
});

// --- Files the upload refuses ------------------------------------------------------

test("files the upload would refuse are blocked before anything is stored", () => {
  const named = (name, size = 10) => ({ name, size });
  const limit = 1024;
  assert.equal(fileProblem(named("CV Nguyễn Văn A.pdf"), limit), null);
  assert.match(fileProblem(named("cv.pdf", 0), limit), /rỗng/u);
  assert.match(fileProblem(named("cv.pdf", 2048), limit), /giới hạn/u);
  for (const name of [
    " CV.pdf",
    "CV.pdf ",
    "a\u200e.pdf",
    "a\ufeff.pdf",
    "a\u0007.pdf",
    "a/b.pdf",
    "a\\b.pdf",
    `${"x".repeat(252)}.pdf`,
  ])
    assert.match(fileProblem(named(name), limit), /Đổi tên tệp/u, name);
});

// --- Board status text -------------------------------------------------------------

const statusRow = (changes = {}) => ({
  document: {
    upload: "ready",
    document_id: "d",
    version_number: 1,
    extraction: "complete",
    extraction_error: null,
  },
  confirmed: null,
  ai_job: {
    id: "j",
    state: "completed",
    error_code: null,
    source_document_id: "d",
  },
  ai_proposal: {
    id: "p",
    job_id: "j",
    source_state: "current",
    from_latest_job: true,
  },
  ai_estimate: { total: "3.00", exact_total: "3" },
  rubric_matches_run: true,
  ...changes,
});

test("a running job tells its AI step and how long it has run", () => {
  const now = Date.parse("2026-12-18T10:05:30Z");
  const job = (changes) => ({
    id: "j",
    state: "running",
    error_code: null,
    created_at: "2026-12-18T10:00:00Z",
    started_at: "2026-12-18T10:01:00Z",
    finished_at: null,
    ...changes,
  });
  const running = (changes) =>
    statusRow({ ai_job: job(changes), ai_proposal: null, ai_estimate: null });
  const at = (step, since) => running({ step, step_started_at: since });
  assert.equal(progressText(running({}), now), "AI đang đọc");
  assert.equal(
    progressText(at(null, null), now),
    "AI đang đọc",
    "with no step (before its first turn, or after one that failed) it only reads as running",
  );
  assert.equal(
    progressText(at("quotes", "2026-12-18T10:05:00Z"), now),
    "AI bước 1/2: tìm câu trích trong CV · chưa đến 1 phút",
  );
  assert.equal(
    progressText(at("quotes_done", "2026-12-18T10:01:00Z"), now),
    "AI xong bước 1/2, chờ bước 2",
    "a step with no model turn running has no elapsed time",
  );
  assert.equal(
    progressText(at("levels", "2026-12-18T10:02:10Z"), now),
    "AI bước 2/2: đề xuất mức cho từng tiêu chí · đã 3 phút",
  );
  assert.equal(
    progressText(at("levels_done", "2026-12-18T10:02:10Z"), now),
    "AI xong bước 2/2, đang chờ lưu kết quả",
  );
  assert.equal(
    progressText(at("levels", "2026-12-18T10:02:10Z")),
    "AI bước 2/2: đề xuất mức cho từng tiêu chí",
    "without a read time no elapsed time is guessed",
  );
  // An application of an earlier rubric: its job on that rubric tells its step too.
  const pinned = (changes) =>
    statusRow({
      ai_job: null,
      ai_proposal: null,
      ai_estimate: null,
      rubric_matches_run: false,
      pinned_job: job(changes),
    });
  assert.equal(
    progressText(
      pinned({ step: "quotes", step_started_at: "2026-12-18T10:03:00Z" }),
      now,
    ),
    "AI bước 1/2: tìm câu trích trong CV (theo bộ tiêu chí của hồ sơ) · đã 2 phút",
  );
  assert.equal(
    progressText(pinned({}), now),
    "AI đang đọc theo bộ tiêu chí của hồ sơ",
  );
  assert.equal(
    progressText(pinned({ state: "queued" }), now),
    "AI đang đọc theo bộ tiêu chí của hồ sơ",
  );
});

test("batch progress counts the jobs of the current wave only", () => {
  const job = (id, state, created_at, finished_at = null) =>
    statusRow({
      application_id: id,
      ai_job: { id, state, error_code: null, created_at, finished_at },
    });
  assert.equal(
    aiBatchProgress([
      job("a", "completed", "2026-12-17T09:00:00Z", "2026-12-17T09:02:00Z"),
    ]),
    null,
    "nothing waiting: no progress bar",
  );
  const rows = [
    // Finished yesterday, before this wave: not counted.
    job("old", "completed", "2026-12-17T09:00:00Z", "2026-12-17T09:02:00Z"),
    job("a", "completed", "2026-12-18T10:00:00Z", "2026-12-18T10:02:00Z"),
    job("b", "failed", "2026-12-18T10:00:01Z", "2026-12-18T10:03:00Z"),
    job("c", "running", "2026-12-18T10:00:02Z"),
    job("d", "queued", "2026-12-18T10:00:03Z"),
    job("e", "queued", "2026-12-18T10:00:04Z"),
    statusRow({ application_id: "none", ai_job: null }),
  ];
  const progress = aiBatchProgress(rows);
  assert.deepEqual(progress, { done: 2, total: 5, percent: 40 });
  assert.equal(aiBatchProgressText(progress), "AI đã xong 2/5 hồ sơ (40%)");
  assert.equal(
    aiBatchProgress([
      job("x", "completed", "2026-12-18T10:00:00Z", "2026-12-18T10:02:00Z"),
      job("y", "completed", "2026-12-18T10:00:00Z", "2026-12-18T10:03:00Z"),
      job("z", "queued", "2026-12-18T10:00:00Z"),
    ]).percent,
    66,
    "the percent is rounded down, never shown done early",
  );
});

test("a job queued mid-wave never makes the done count go down", () => {
  const job = (id, state, created_at, finished_at = null) =>
    statusRow({
      application_id: id,
      ai_job: { id, state, error_code: null, created_at, finished_at },
    });
  const A = (s, f) => job("a", s, "2026-12-18T10:00:00Z", f);
  const B = (s, f) => job("b", s, "2026-12-18T10:00:00Z", f);
  const C = (s, f) => job("c", s, "2026-12-18T10:00:00Z", f);
  // D is uploaded and queued at 10:03, after A finished.
  const D = (s, f) => job("d", s, "2026-12-18T10:03:00Z", f);
  const steps = [
    [
      A("completed", "2026-12-18T10:02:00Z"),
      B("running"),
      C("queued"),
      D("queued"),
    ],
    [
      A("completed", "2026-12-18T10:02:00Z"),
      B("completed", "2026-12-18T10:04:00Z"),
      C("running"),
      D("queued"),
    ],
    [
      A("completed", "2026-12-18T10:02:00Z"),
      B("completed", "2026-12-18T10:04:00Z"),
      C("completed", "2026-12-18T10:06:00Z"),
      D("running"),
    ],
  ];
  assert.deepEqual(
    steps.map((rows) => {
      const { done, total } = aiBatchProgress(rows);
      return `${String(done)}/${String(total)}`;
    }),
    ["1/4", "2/4", "3/4"],
  );
  // A job that finished before the wave's earliest job was queued is not in it.
  assert.deepEqual(
    aiBatchProgress([
      job("old", "completed", "2026-12-18T09:00:00Z", "2026-12-18T09:30:00Z"),
      job("new", "queued", "2026-12-18T10:00:00Z"),
    ]),
    { done: 0, total: 1, percent: 0 },
  );
});

test("the board says why a row has no estimate", () => {
  assert.equal(progressText(statusRow()), "Có đề xuất AI");
  assert.match(
    progressText(
      statusRow({
        document: {
          ...statusRow().document,
          upload: "held",
          document_id: null,
          extraction: null,
        },
      }),
    ),
    /kiểm tra an toàn/u,
  );
  const replaced = statusRow({
    ai_proposal: { ...statusRow().ai_proposal, source_state: "replaced" },
    ai_estimate: null,
  });
  assert.equal(progressText(replaced), "Đề xuất AI theo CV cũ, không ước tính");
  const unavailable = statusRow({
    ai_proposal: { ...statusRow().ai_proposal, source_state: "unavailable" },
    ai_estimate: null,
  });
  assert.equal(
    progressText(unavailable),
    "CV AI đã đọc không còn mở được, không ước tính",
  );
  assert.equal(
    progressText(
      statusRow({
        ai_estimate: null,
        ai_partial_estimate: { value: "4.40", exact_value: "4.4" },
        ai_coverage: coverage(3, 4, 70, "0.7"),
      }),
    ),
    "AI đã đọc",
  );
  assert.equal(
    progressText(
      statusRow({ ai_estimate: null, ai_coverage: coverage(1, 4, 30, "0.3") }),
    ),
    "AI đã đọc",
  );
  assert.equal(
    progressText(
      statusRow({ ai_estimate: null, ai_coverage: coverage(0, 4, 0, "0") }),
    ),
    "AI đã đọc",
  );
  // A fresh proposal whose levels the server could not read on this rubric.
  assert.equal(
    progressText(statusRow({ ai_estimate: null, ai_coverage: null })),
    "Đề xuất AI không dùng được để ước tính",
  );
  assert.equal(
    progressText(
      statusRow({ ai_job: { id: "j2", state: "queued", error_code: null } }),
    ),
    "Chờ AI đọc",
  );
});

test("a row pinned to an older rubric is read like any other on the run's rubric", () => {
  // A rescore run: the estimate on the run's rubric is shown; the note is the board's.
  assert.equal(
    progressText(statusRow({ rubric_matches_run: false })),
    "Có đề xuất AI",
  );
  assert.equal(
    progressText(statusRow({ rubric_matches_run: false, ai_job: null })),
    "Chưa yêu cầu AI",
  );
});

// --- Rescoring ---------------------------------------------------------------------

test("a rescore asks the AI only for a readable CV with no job on the run's rubric", () => {
  assert.equal(needsRunAi(statusRow({ ai_job: null })), true);
  const partial = { ...statusRow().document, extraction: "partial" };
  assert.equal(
    needsRunAi(statusRow({ ai_job: null, document: partial })),
    true,
  );
  assert.equal(needsRunAi(statusRow()), false);
  // A failed job waits for staff to run it again.
  const failed = { id: "j", state: "failed", error_code: "AI_TIMEOUT" };
  assert.equal(needsRunAi(statusRow({ ai_job: failed })), false);
  for (const extraction of [
    "pending",
    "running",
    "unreadable",
    "failed",
    null,
  ]) {
    const document = { ...statusRow().document, extraction };
    assert.equal(needsRunAi(statusRow({ ai_job: null, document })), false);
  }
  for (const upload of ["none", "receiving", "held"]) {
    const document = { ...statusRow().document, upload };
    assert.equal(needsRunAi(statusRow({ ai_job: null, document })), false);
  }
  // A completed job from an earlier CV re-opens AI for pending rows, never for confirmed ones.
  const wholeRun = { all: true, asked: new Map() };
  const replaced = statusRow({
    document: { ...statusRow().document, document_id: "doc-2" },
    ai_job: { ...statusRow().ai_job, source_document_id: "doc-1" },
  });
  assert.equal(needsRunAi(replaced), true);
  assert.equal(queueAsks(replaced, wholeRun), true);
  const confirmedReplaced = {
    ...replaced,
    confirmed: {
      total: "4.00",
      recommendation: "tot",
      assessed_at: "2026-12-18T10:00:00Z",
      ai_assisted: false,
    },
  };
  assert.equal(needsRunAi(confirmedReplaced), false);
  assert.equal(queueAsks(confirmedReplaced, wholeRun), false);
  assert.equal(
    queueReads(
      {
        ...confirmedReplaced,
        document: { ...confirmedReplaced.document, extraction: "pending" },
      },
      wholeRun,
      false,
    ),
    false,
  );
  // Staleness relies solely on source_document_id !== document_id (never null or ai_proposal fallback).
  assert.equal(
    needsRunAi(
      statusRow({
        ai_job: { ...statusRow().ai_job, source_document_id: null },
        ai_proposal: { ...statusRow().ai_proposal, source_state: "replaced" },
      }),
    ),
    false,
  );
});

test("the rank change compares AI orders of the applications both runs estimate", () => {
  const before = [
    boardRow("a", 1, estimatedAt("4")),
    boardRow("b", 2, estimatedAt("3")),
    boardRow("c", 3, estimatedAt("2")),
    // Confirmed in the source run: never compared with an estimate.
    boardRow("scored", 4, confirmedAt("5")),
    boardRow("gone", 5, estimatedAt("5")),
  ];
  const after = [
    boardRow("a", 1, estimatedAt("2")),
    boardRow("b", 2, estimatedAt("3")),
    boardRow("c", 3, estimatedAt("5")),
    boardRow("scored", 4, estimatedAt("4.5")),
    boardRow("new", 6, estimatedAt("1")),
    boardRow("waiting", 7, {}),
  ];
  // An estimate on the known criteria is compared like a full one.
  before.push(boardRow("partly", 8, partialAt("2.5", 3, 75, "0.75")));
  after.push(boardRow("partly", 8, partialAt("4.5", 3, 75, "0.75")));
  before.push(boardRow("thin", 9, thinAt(1, 30, "0.3")));
  after.push(boardRow("thin", 9, thinAt(1, 30, "0.3")));
  const changes = rankChanges(after, before);
  assert.deepEqual(Object.fromEntries(changes), {
    a: { before: 1, after: 4 },
    b: { before: 2, after: 3 },
    c: { before: 4, after: 1 },
    partly: { before: 3, after: 2 },
  });
  assert.equal(rankChangeText(changes.get("c")), "Lên 3 bậc");
  assert.equal(rankChangeText(changes.get("a")), "Xuống 3 bậc");
  assert.equal(rankChangeText(changes.get("b")), "Xuống 1 bậc");
  assert.equal(rankChangeText(changes.get("partly")), "Lên 1 bậc");
  for (const id of ["scored", "new", "waiting", "gone", "thin"]) {
    assert.equal(rankChangeText(changes.get(id)), "Chưa so được");
    assert.equal(rankDetailText(changes.get(id)), null);
  }
  // Both ranks are in the cell itself, not only in a hover title.
  assert.equal(rankDetailText(changes.get("c")), "Trước thứ 4, nay thứ 1");
  assert.equal(rankDetailText(changes.get("b")), "Trước thứ 2, nay thứ 3");
  // A review hint never moves a row.
  const hinted = after.map((row) => ({
    ...row,
    integrity: {
      version: "ig-v1",
      document_id: "d",
      count: 1,
      codes: ["INSTRUCTION_LINE"],
    },
  }));
  assert.deepEqual(rankChanges(hinted, before), changes);
});

test("a rescore title keeps the version and fits the server's limit", () => {
  assert.equal(
    rescoreTitle("  Lô tháng 12 (hư cấu) ", 3),
    "Lô tháng 12 (hư cấu) · xếp lại theo phiên bản 3",
  );
  const long = rescoreTitle("Đ".repeat(200), 12);
  assert.equal(Array.from(long).length, 120);
  assert.ok(long.endsWith(" · xếp lại theo phiên bản 12"));
  // A cut never splits a character made of two code units.
  const wide = rescoreTitle("\u{1F600}".repeat(200), 2);
  assert.equal(Array.from(wide).length, 120);
  assert.ok(wide.isWellFormed());
});

test("the intake reads an application of an earlier rubric on that rubric", () => {
  const runJob = { id: "run-job", source_document_id: "d" };
  const pinJob = { id: "pin-job", source_document_id: "d-old" };
  const same = statusRow({ ai_job: runJob, pinned_job: null });
  assert.equal(intakeJob(same), runJob);
  const older = statusRow({
    rubric_matches_run: false,
    ai_job: runJob,
    pinned_job: pinJob,
  });
  assert.equal(intakeJob(older), pinJob);
  assert.equal(intakeJob(undefined), undefined);
  // The item route's answer (ScreeningItemJobs) is read the same way as a board row.
  const item = {
    application_id: "a",
    rubric_matches_run: false,
    ai_job: runJob,
    pinned_job: pinJob,
  };
  assert.equal(intakeJob(item), pinJob);
  assert.equal(intakeJob({ ...item, rubric_matches_run: true }), runJob);
  // The board says the AI read it for scoring, and that the run has no estimate yet.
  const waiting = statusRow({
    rubric_matches_run: false,
    ai_job: null,
    pinned_job: { id: "p", state: "running", error_code: null },
  });
  assert.equal(progressText(waiting), "AI đang đọc theo bộ tiêu chí của hồ sơ");
  const read = statusRow({
    rubric_matches_run: false,
    ai_job: null,
    pinned_job: { id: "p", state: "completed", error_code: null },
  });
  assert.match(
    progressText(read),
    /theo bộ tiêu chí của hồ sơ, chưa ước tính/u,
  );
  // A job on the run's rubric is what the row shows once there is one.
  assert.equal(progressText(older), "Có đề xuất AI");
});

test("the rescore queue waits after a busy or unknown answer and never resends at once", () => {
  assert.deepEqual(runAiOutcome(null, 3), { kind: "queued" });
  const busy = new IntakeError("AI_BUSY", "AI đang chạy", true);
  assert.deepEqual(runAiOutcome(busy, 0), {
    kind: "park",
    ms: RUN_AI_BUSY_RETRY_MS,
  });
  // A timeout, a throttle, a 5xx or a lost connection: later, with a growing wait.
  const lost = new IntakeError("INTAKE_CONNECTION_LOST", "mất kết nối");
  const waits = [0, 1, 2, 3, 9].map((n) => runAiOutcome(lost, n));
  assert.ok(waits.every((outcome) => outcome.kind === "park"));
  assert.deepEqual(
    waits.map((outcome) => outcome.ms),
    [...RUN_AI_RETRY_MS, RUN_AI_RETRY_MS.at(-1)],
  );
  assert.ok(
    RUN_AI_RETRY_MS.every((ms, at, all) => ms > 0 && ms >= (all[at - 1] ?? 0)),
  );
  // Anything that is not an API answer is retried later too, never dropped.
  assert.equal(runAiOutcome(new Error("x"), 0).kind, "park");
});

test("the rescore queue sets one application aside but pauses for everything else", () => {
  for (const code of [
    "APPLICATION_LIFECYCLE_CONFLICT",
    "APPLICATION_ACCESS_DENIED",
    "APPLICATION_NOT_FOUND",
    "SCREENING_ITEM_NOT_FOUND",
  ])
    assert.deepEqual(runAiOutcome(new IntakeError(code, "lý do", true), 0), {
      kind: "fail",
      message: "lý do",
    });
  // Signed out, no permission, the run is gone, the AI is off: not this row's fault.
  for (const code of [
    "AUTH_DENIED",
    "ACCESS_DENIED",
    "SCREENING_NOT_FOUND",
    "AI_UNAVAILABLE",
    "ASSESSMENT_RUBRIC_REQUIRED",
    "IDEMPOTENCY_CONFLICT",
  ])
    assert.deepEqual(runAiOutcome(new IntakeError(code, "dừng", true), 0), {
      kind: "pause",
      message: "dừng",
    });
});

test("a CV nothing has read yet waits, and a rescore says so instead of asking the AI", () => {
  const unread = { ...statusRow().document, extraction: "pending" };
  const row = statusRow({ ai_job: null, ai_proposal: null, document: unread });
  assert.equal(progressText(row), "Chờ đọc CV");
  assert.equal(awaitsReading(row), true);
  assert.equal(needsRunAi(row), false);
  const running = { ...statusRow().document, extraction: "running" };
  assert.equal(
    progressText(statusRow({ ai_job: null, document: running })),
    "Đang đọc CV",
  );
  assert.equal(awaitsReading(statusRow({ document: running })), false);
  assert.equal(awaitsReading(statusRow()), false);
  const none = {
    ...statusRow().document,
    upload: "none",
    extraction: "pending",
  };
  assert.equal(awaitsReading(statusRow({ document: none })), false);
});

test("reading a CV for a rescore waits when the PDF slots are busy and sets a bad PDF aside", () => {
  assert.deepEqual(readCvOutcome(null, 2), { kind: "queued" });
  for (const code of ["PDF_EXTRACTION_BUSY", "PDF_UPLOAD_BUSY"])
    // 503s: not refused, but busy, so a short wait rather than the growing one.
    assert.deepEqual(readCvOutcome(new IntakeError(code, "bận"), 3), {
      kind: "park",
      ms: READ_CV_BUSY_RETRY_MS,
    });
  // The candidate changed between the two requests, or the PDF was not ready for a
  // moment: refused, but it passes, so the row waits instead of being set aside.
  for (const code of [
    "STORAGE_CONFLICT",
    "STORAGE_UNAVAILABLE",
    "CANDIDATE_REVISION_CONFLICT",
  ])
    assert.deepEqual(readCvOutcome(new IntakeError(code, "đổi", true), 4), {
      kind: "park",
      ms: READ_CV_BUSY_RETRY_MS,
    });
  for (const code of [
    "PDF_NOT_FOUND",
    "STORAGE_SECURITY_CHECK_REQUIRED",
    "APPLICATION_ACCESS_DENIED",
  ])
    assert.deepEqual(readCvOutcome(new IntakeError(code, "lý do", true), 0), {
      kind: "fail",
      message: "lý do",
    });
  // Signed out or no permission: the queue stops instead of failing every row.
  for (const code of ["AUTH_DENIED", "ACCESS_DENIED"])
    assert.equal(
      readCvOutcome(new IntakeError(code, "dừng", true), 0).kind,
      "pause",
    );
  // A lost answer is tried again later, with the growing wait.
  const lost = new IntakeError("INTAKE_CONNECTION_LOST", "mất kết nối");
  assert.deepEqual(readCvOutcome(lost, 1), {
    kind: "park",
    ms: RUN_AI_RETRY_MS[1],
  });
});

test("a CV whose reading failed for a moment stays readable for the rescore queue", () => {
  const failed = { ...statusRow().document, extraction: "failed" };
  const row = statusRow({ ai_job: null, document: failed });
  // The API recorded the attempt as failed: only a reading the queue retries goes on.
  assert.equal(readableNow(row, false), false);
  assert.equal(readableNow(row, true), true);
  const pending = { ...statusRow().document, extraction: "pending" };
  assert.equal(readableNow(statusRow({ document: pending }), false), true);
  // Never a CV that is not stored and admitted, retried or not.
  for (const upload of ["none", "receiving", "held"]) {
    const document = { ...failed, upload, document_id: null };
    assert.equal(readableNow(statusRow({ document }), true), false);
  }
});

// --- Duplicate checks in the confirm table -------------------------------------------

test("a check reads the row as it is now, and an older check never overwrites", async () => {
  let shown = [];
  const drafts = new DraftRows((rows) => {
    shown = rows;
  });
  drafts.update(() => [
    draftRow(
      "r7",
      file("r7.pdf"),
      { display_name: "Bảy", email: "typo@example.test", phone: "" },
      null,
      null,
    ),
  ]);
  // The first loop's check starts with the prefilled email.
  const loop = drafts.beginChecks(["r7"])[0];
  assert.equal(loop.person.email, "typo@example.test");
  // Staff correct the email: the row waits for a new check.
  drafts.update((rows) =>
    rows.map((row) =>
      withPerson(row, { ...row.person, email: "co.san@example.test" }),
    ),
  );
  assert.equal(shown[0].check, "stale");
  // The loop's old check finishes: it must not mark the new email as checked.
  drafts.endCheck("r7", loop.token, []);
  assert.equal(shown[0].check, "stale");
  // The blur check reads the corrected email and its result is kept.
  const blur = drafts.beginChecks(["r7"])[0];
  assert.equal(blur.person.email, "co.san@example.test");
  drafts.endCheck("r7", blur.token, [
    { id: "c1", email: "co.san@example.test", phone: null },
  ]);
  assert.equal(shown[0].check, "done");
  assert.equal(shown[0].matches.length, 1);
  assert.equal(rowProblem(shown[0], null)?.at, "choice");
  assert.match(
    rowProblem(shown[0], null)?.text ?? "",
    /Chọn dùng ứng viên có sẵn/u,
  );
  // A later check that started before this one cannot win either.
  const a = drafts.beginChecks(["r7"])[0];
  const b = drafts.beginChecks(["r7"])[0];
  drafts.endCheck("r7", b.token, []);
  drafts.endCheck("r7", a.token, null);
  assert.equal(shown[0].check, "done");
  assert.deepEqual(shown[0].matches, []);
});

test("a contact longer than the search limit is searched by its start, matched in full", () => {
  const email = `${"a".repeat(130)}@example.test`;
  const [term] = searchTerms({ email, phone: "" }, 120);
  assert.equal(term.length, 120);
  assert.ok(email.startsWith(term));
  // The cut search finds the candidate; only the full email counts as a match.
  const found = exactContacts(
    [
      { id: "same", email, phone: null },
      { id: "prefix", email: `${term}x@example.test`, phone: null },
    ],
    { email, phone: "" },
  );
  assert.deepEqual(
    found.map((item) => item.id),
    ["same"],
  );
  assert.deepEqual(searchTerms({ email: "", phone: "09" }, 120), []);
});

test("two rows choosing the same existing candidate block each other", () => {
  const rows = [
    draft(
      "by-email",
      { email: "x@example.test", phone: "" },
      { choice: "cand-X" },
    ),
    draft(
      "by-phone",
      { email: "", phone: "0901 111 222" },
      { choice: "cand-X" },
    ),
    draft("other", { email: "", phone: "0901 333 444" }, { choice: "cand-Y" }),
    draft("new", { email: "n@example.test", phone: "" }, { choice: "new" }),
  ];
  const conflicts = batchConflicts(rows);
  assert.deepEqual(
    [...conflicts],
    [["by-phone", { file: "by-email.pdf", kind: "candidate" }]],
  );
  // A shared chosen candidate is cleared by another choice, not by the contact.
  const problem = rowProblem(rows[1], conflicts.get("by-phone"));
  assert.equal(problem?.at, "choice");
  assert.match(problem?.text ?? "", /by-email\.pdf/u);
  assert.match(problem?.text ?? "", /chọn ứng viên khác hay Tạo mới/u);
  assert.doesNotMatch(problem?.text ?? "", /sửa email/u);
});

test("a queued AI job that reads another, newer CV never counts as done", async () => {
  // Another run uploaded a newer CV for the same candidate while this row was
  // extracting: the job the row queued reads that one, not the row's CV.
  const ports = fakePorts({
    aiReads: async (applicationId, documentId) => {
      ports.calls.push(["ai-reads", applicationId, documentId]);
      return documentId === "doc-from-another-run";
    },
  });
  const row = intakeRow("r1", file("an.pdf"), person("An"), null, ports.newKey);
  const failed = await runRow(row, ports, () => {});
  assert.equal(rowState(failed), "failed");
  assert.equal(failed.step, "ai");
  assert.equal(failed.failure.code, "SCREENING_CV_REPLACED");
  assert.equal(failed.failure.refused, true);
  assert.deepEqual(ports.calls.at(-1), [
    "ai-reads",
    "app-cand-An",
    "doc-cand-An",
  ]);
  // Thử lại replays the same key, gets the same job and the same answer.
  const again = await runRow(failed, ports, () => {});
  assert.equal(again.failure.code, "SCREENING_CV_REPLACED");
  const keys = ports.calls.filter((call) => call[0] === "ai").map((c) => c[2]);
  assert.equal(new Set(keys).size, 1);
});

// --- Partial estimate words -----------------------------------------------------------

test("a partial estimate in one line", () => {
  const seen = coverage(3, 4, 70, "0.7", {
    unknown: [{ key: "python", title: "Kinh nghiệm Python" }],
  });
  const share = partialShare(seen);
  assert.equal(share.visible, "Đã rõ 70% trọng số (3/4 tiêu chí) — chưa đủ");
  // "3/4" may be read as a date: it is spoken "3 trên 4".
  assert.equal(share.spoken, "Đã rõ 70% trọng số, 3 trên 4 tiêu chí, chưa đủ");
  assert.doesNotMatch(share.spoken, /3\/4/u);
  assert.equal(unknownText(seen), "Chưa rõ: Kinh nghiệm Python");
  assert.equal(unknownText(coverage(4, 4, 100, "1")), null);
  assert.notEqual(PARTIAL_LABEL, "AI ước tính · chưa xác nhận");
  assert.match(PARTIAL_LABEL, /chưa đủ tiêu chí/u);
});

test("a reading too thin to estimate says why", () => {
  assert.deepEqual(coverageText(coverage(1, 4, 30, "0.3")), {
    visible: "AI mới rõ 1/4 tiêu chí",
    spoken: "AI mới rõ 1 trên 4 tiêu chí",
  });
  assert.deepEqual(coverageText(coverage(0, 4, 0, "0")), {
    visible: "AI chưa rõ tiêu chí nào, chưa ước tính",
    spoken: "AI chưa rõ tiêu chí nào, chưa ước tính",
  });
});

test("mandatory criteria are notes for staff, never a verdict", () => {
  assert.deepEqual(mandatoryNotes(coverage(4, 4, 100, "1")), []);
  const notes = mandatoryNotes(
    coverage(2, 4, 50, "0.5", {
      mandatory_unknown: [
        { key: "sql", title: "SQL" },
        { key: "docker", title: "Docker" },
      ],
      mandatory_below: [
        { key: "python", title: "Kinh nghiệm Python", level: 2, minimum: 3 },
      ],
    }),
  );
  assert.deepEqual(notes, [
    "Tiêu chí bắt buộc chưa rõ: SQL, Docker",
    "Bắt buộc “Kinh nghiệm Python”: AI gợi ý mức 2, yêu cầu từ mức 3, cần kiểm tra",
  ]);
  for (const note of notes) assert.doesNotMatch(note, /loại|không đạt|trượt/u);
});

test("each group of the pending table has a heading with its count", () => {
  assert.equal(bandTitle(0, 54), "Có ước tính AI (54)");
  assert.equal(bandTitle(1, 46), "AI chưa rõ đủ tiêu chí để ước tính (46)");
  assert.equal(bandTitle(2, 3), "Chưa có gợi ý của AI (3)");
});

test("a group opens once and then stays as the person left it", () => {
  const groups = [
    { band: 2, waiting: 0 },
    { band: 1, waiting: 0 },
  ];
  const initial = openBands(new Map(), groups);
  assert.equal(initial.get(2), true);
  assert.equal(initial.has(1), false);
  // Unchanged input returns the same map reference.
  assert.equal(openBands(initial, groups), initial);
  // A CV fails later in the auto-closed group -> waiting rises above 0 -> group opens.
  const afterFailure = openBands(initial, [
    { band: 2, waiting: 0 },
    { band: 1, waiting: 1 },
  ]);
  assert.equal(afterFailure.get(1), true);
  // A group the person explicitly closed stays closed even when waiting increases.
  const closedByStaff = new Map([
    [2, true],
    [1, false],
  ]);
  const stillClosed = openBands(closedByStaff, [
    { band: 2, waiting: 0 },
    { band: 1, waiting: 1 },
  ]);
  assert.equal(stillClosed, closedByStaff);
  assert.equal(stillClosed.get(1), false);
  // Band 0 always opens once when not yet recorded.
  const withBand0 = openBands(initial, [
    { band: 2, waiting: 0 },
    { band: 0, waiting: 0 },
  ]);
  assert.equal(withBand0.get(0), true);
});

test("shownRows reveals actionable rows past limit in order and caps extra rows at GROUP_PAGE_SIZE", () => {
  const sparse = Array.from({ length: 250 }, (_, index) => ({
    id: index + 1,
    needsStaff: index === 119 || index === 159 || index === 209,
  }));
  const sparseShown = shownRows(sparse, GROUP_PAGE_SIZE);
  assert.equal(sparseShown.length, GROUP_PAGE_SIZE + 3);
  assert.deepEqual(
    sparseShown.slice(GROUP_PAGE_SIZE).map((item) => item.id),
    [120, 160, 210],
  );

  const allActionable = Array.from({ length: 300 }, (_, index) => ({
    id: index + 1,
    needsStaff: true,
  }));
  assert.equal(shownRows(allActionable, GROUP_PAGE_SIZE).length, 100);
  assert.equal(nextShownLimit(allActionable, GROUP_PAGE_SIZE), 100);
  assert.equal(shownRows(allActionable, 100).length, 150);

  // When 50 actionable rows sit right after `limit`, nextShownLimit advances past them
  // so clicking "Hiện thêm" reveals the non-actionable rows after index 99.
  const packed = Array.from({ length: 120 }, (_, index) => ({
    id: index + 1,
    needsStaff: index < 100,
  }));
  assert.equal(shownRows(packed, GROUP_PAGE_SIZE).length, 100);
  const expanded = nextShownLimit(packed, GROUP_PAGE_SIZE);
  assert.equal(shownRows(packed, expanded).length, 120);

  // 51 needsStaff rows right after limit (50..100): clicking "Hiện thêm" reveals 50 rows, not 1.
  const staff51 = Array.from({ length: 200 }, (_, index) => ({
    id: index + 1,
    needsStaff: index >= 50 && index <= 100,
  }));
  const before51 = shownRows(staff51, GROUP_PAGE_SIZE).length;
  const next51 = nextShownLimit(staff51, GROUP_PAGE_SIZE);
  assert.equal(shownRows(staff51, next51).length - before51, GROUP_PAGE_SIZE);

  // 49 needsStaff rows right after limit (50..98): clicking "Hiện thêm" reveals 50 rows, not 1.
  const staff49 = Array.from({ length: 200 }, (_, index) => ({
    id: index + 1,
    needsStaff: index >= 50 && index <= 98,
  }));
  const before49 = shownRows(staff49, GROUP_PAGE_SIZE).length;
  const next49 = nextShownLimit(staff49, GROUP_PAGE_SIZE);
  assert.equal(shownRows(staff49, next49).length - before49, GROUP_PAGE_SIZE);

  // Alternating blocks of 50+ actionable and non-actionable rows: each click reveals exactly 50.
  const alternating = Array.from({ length: 250 }, (_, index) => ({
    id: index + 1,
    needsStaff: index < 100 || (index >= 150 && index < 200),
  }));
  let limit = GROUP_PAGE_SIZE;
  let visibleCount = shownRows(alternating, limit).length;
  assert.equal(visibleCount, 100);
  while (visibleCount < alternating.length) {
    const remaining = alternating.length - visibleCount;
    limit = nextShownLimit(alternating, limit);
    const nextVisibleCount = shownRows(alternating, limit).length;
    assert.equal(
      nextVisibleCount - visibleCount,
      Math.min(remaining, GROUP_PAGE_SIZE),
    );
    visibleCount = nextVisibleCount;
  }
});

test("row actions", () => {
  const readOnly = {
    canWrite: false,
    autoQueue: false,
    intakeActive: false,
    failure: null,
  };
  const manual = { ...readOnly, canWrite: true };
  const failedJob = statusRow({
    ai_job: { id: "j", state: "failed", error_code: "AI_TIMEOUT" },
    ai_proposal: null,
    ai_estimate: null,
  });
  const needsAi = statusRow({
    ai_job: null,
    ai_proposal: null,
    ai_estimate: null,
  });
  const unreadable = statusRow({
    document: { ...statusRow().document, extraction: "unreadable" },
    ai_job: null,
    ai_proposal: null,
    ai_estimate: null,
  });
  const pendingRead = statusRow({
    document: { ...statusRow().document, extraction: "pending" },
    ai_job: null,
    ai_proposal: null,
    ai_estimate: null,
  });
  const failedRead = statusRow({
    document: { ...statusRow().document, extraction: "failed" },
    ai_job: null,
    ai_proposal: null,
    ai_estimate: null,
  });

  // Without canWrite all actions are false; unreadable CV still needs staff.
  for (const row of [failedJob, needsAi, pendingRead, failedRead]) {
    assert.deepEqual(rowActions(row, readOnly), {
      rerun: false,
      ask: false,
      read: false,
    });
  }
  const unreadableActions = rowActions(unreadable, readOnly);
  assert.deepEqual(unreadableActions, {
    rerun: false,
    ask: false,
    read: false,
  });
  assert.equal(needsStaff(unreadable, unreadableActions), true);

  // With canWrite, each actionable row exposes its action and needsStaff is true.
  const rerunAct = rowActions(failedJob, manual);
  assert.deepEqual(rerunAct, { rerun: true, ask: false, read: false });
  assert.equal(needsStaff(failedJob, rerunAct), true);

  const askAct = rowActions(needsAi, manual);
  assert.deepEqual(askAct, { rerun: false, ask: true, read: false });
  assert.equal(needsStaff(needsAi, askAct), true);

  // Auto queue suppresses manual ask unless the row failed in the queue.
  assert.deepEqual(rowActions(needsAi, { ...manual, autoQueue: true }), {
    rerun: false,
    ask: false,
    read: false,
  });
  assert.deepEqual(
    rowActions(needsAi, { ...manual, autoQueue: true, failure: "Lỗi" }),
    { rerun: false, ask: true, read: false },
  );

  // Pending extraction and failed extraction expose read.
  const pendingAct = rowActions(pendingRead, manual);
  assert.deepEqual(pendingAct, { rerun: false, ask: false, read: true });
  assert.equal(needsStaff(pendingRead, pendingAct), true);

  const failedReadAuto = rowActions(failedRead, { ...manual, autoQueue: true });
  assert.deepEqual(failedReadAuto, { rerun: false, ask: false, read: true });
  assert.equal(needsStaff(failedRead, failedReadAuto), true);

  // Complete row with estimate needs no staff action.
  const complete = statusRow();
  const completeAct = rowActions(complete, manual);
  assert.deepEqual(completeAct, { rerun: false, ask: false, read: false });
  assert.equal(needsStaff(complete, completeAct), false);
});

test("nextPollMs waits at least four times a slow board load, capped at IDLE_POLL_MAX_MS, and keeps pollMs on a fast load", () => {
  const quiet = { intakeActive: false, queueBusy: false };
  const busyBoard = {
    items: [
      statusRow({ ai_job: { id: "j", state: "running", error_code: null } }),
    ],
  };
  const idleBoard = { items: [statusRow()] };
  // Load took 3 s -> wait at least 12 s even while busy.
  assert.equal(nextPollMs(busyBoard, quiet, 5000, 3000), 12_000);
  assert.equal(
    nextPollMs(idleBoard, { intakeActive: true, queueBusy: false }, 5000, 3000),
    12_000,
  );
  // Fast load -> keeps board_poll_ms.
  assert.equal(nextPollMs(busyBoard, quiet, 5000, 200), 5000);
  // Idle board with moderate load keeps idle interval; huge load or sleep caps at 60 s.
  assert.equal(nextPollMs(idleBoard, quiet, 5000, 3000), 30_000);
  assert.equal(nextPollMs(idleBoard, quiet, 5000, 20_000), IDLE_POLL_MAX_MS);
  assert.equal(
    nextPollMs(busyBoard, quiet, 5000, 8 * 3_600_000),
    IDLE_POLL_MAX_MS,
  );
  assert.equal(
    nextPollMs(idleBoard, quiet, 5000, 8 * 3_600_000),
    IDLE_POLL_MAX_MS,
  );
});

test("the board reads often while something runs and rarely while nothing does", () => {
  const quiet = { intakeActive: false, queueBusy: false };
  const idleBoard = { items: [statusRow()] };
  // Idle: six times the interval, at least 30 s and at most a minute.
  assert.equal(nextPollMs(idleBoard, quiet, 5000), 30_000);
  assert.equal(nextPollMs(idleBoard, quiet, 2000), 30_000);
  assert.equal(nextPollMs(idleBoard, quiet, 8000), 48_000);
  assert.equal(nextPollMs(idleBoard, quiet, 20_000), IDLE_POLL_MAX_MS);
  assert.equal(nextPollMs({ items: [] }, quiet, 5000), 30_000);
  // Busy: an AI job queued or running, on the run's rubric or the pinned one.
  for (const state of ["queued", "running"]) {
    const job = { id: "j", state, error_code: null };
    assert.equal(
      nextPollMs({ items: [statusRow({ ai_job: job })] }, quiet, 5000),
      5000,
    );
    assert.equal(
      nextPollMs(
        { items: [statusRow({ ai_job: null, pinned_job: job })] },
        quiet,
        5000,
      ),
      5000,
    );
  }
  // A CV still arriving or being read is busy; one nobody has read yet is not.
  const document = statusRow().document;
  const withDocument = (changes) => ({
    items: [statusRow({ document: { ...document, ...changes } })],
  });
  assert.equal(
    nextPollMs(withDocument({ upload: "receiving" }), quiet, 5000),
    5000,
  );
  assert.equal(
    nextPollMs(withDocument({ extraction: "running" }), quiet, 5000),
    5000,
  );
  assert.equal(
    nextPollMs(withDocument({ extraction: "pending" }), quiet, 5000),
    30_000,
  );
  // Work in this window: the intake or the rescore queue.
  assert.equal(
    nextPollMs(idleBoard, { intakeActive: true, queueBusy: false }, 5000),
    5000,
  );
  assert.equal(
    nextPollMs(idleBoard, { intakeActive: false, queueBusy: true }, 5000),
    5000,
  );
  // Nothing read yet (or the last read failed before any board): the usual interval.
  assert.equal(nextPollMs(null, quiet, 5000), 5000);
});

test("rows the rescore queue only counts never keep the board reading often", () => {
  // A normal run: an application pinned to an older rubric has its AI job there, none
  // on the run's rubric, and a stored CV nothing has read yet waits for staff.
  const pinned = statusRow({
    rubric_matches_run: false,
    ai_job: null,
    pinned_job: { id: "p", state: "completed", error_code: null },
    ai_proposal: null,
    ai_estimate: null,
  });
  const unread = statusRow({
    document: { ...statusRow().document, extraction: "pending" },
    ai_job: null,
    ai_proposal: null,
    ai_estimate: null,
  });
  const board = { items: [pinned, unread] };
  const counts = {
    waiting: board.items.filter(needsRunAi).length,
    reading: board.items.filter(awaitsReading).length,
  };
  assert.deepEqual(counts, { waiting: 1, reading: 1 });
  const wait = (queue) =>
    nextPollMs(
      board,
      { intakeActive: false, queueBusy: queueWorking(queue) },
      5000,
    );
  // Not a rescore run, or a staff member who may only read: the queue does not run.
  assert.equal(wait({ ...counts, active: false, paused: null }), 30_000);
  // A rescore queue paused until staff resume it does nothing either.
  assert.equal(wait({ ...counts, active: true, paused: "lỗi" }), 30_000);
  // A running queue with rows left reads often; one with nothing left does not.
  assert.equal(wait({ ...counts, active: true, paused: null }), 5000);
  assert.equal(
    wait({ waiting: 0, reading: 0, active: true, paused: null }),
    30_000,
  );
});

test("a removed row hands focus to the row after it, else the one before", () => {
  const ids = ["a", "b", "c"];
  assert.equal(neighbourAfterRemoval(ids, "a"), "b");
  assert.equal(neighbourAfterRemoval(ids, "b"), "c");
  assert.equal(neighbourAfterRemoval(ids, "c"), "b");
  assert.equal(neighbourAfterRemoval(["a"], "a"), null);
  assert.equal(neighbourAfterRemoval(ids, "gone"), null);
  // Focus is lost when nothing, the body or a detached control holds it.
  const body = { isConnected: true };
  assert.equal(focusLost(null, body), true);
  assert.equal(focusLost(body, body), true);
  assert.equal(focusLost({ isConnected: false }, body), true);
  assert.equal(focusLost({ isConnected: true }, body), false);
});

test("the AI queue note shows only in keyword order, beside the queues, never in a row", () => {
  assert.equal(aiQueueNote("arrival"), null);
  assert.equal(aiQueueNote("keyword"), AI_QUEUE_NOTE);
  // It says every CV is read and the board keeps its order; it names no score or rank,
  // and not the rule: told it, the rows with an AI proposal mid-run read as a keyword rank.
  assert.match(AI_QUEUE_NOTE, /^AI có thể đọc khác thứ tự nạp, /u);
  assert.match(AI_QUEUE_NOTE, /mọi hồ sơ đều được đọc\.$/u);
  assert.doesNotMatch(
    AI_QUEUE_NOTE,
    /điểm|hạng|từ khóa|tiêu chí|trước|thiếu|xem tay/u,
  );
  // On a rescore run: while CVs are still to send or the run's AI jobs still wait or run
  // on the server (the sends end long before the server has read them all).
  const queue = { active: true, waiting: 0, serverJobs: 0 };
  assert.equal(rescoreQueueNote("keyword", queue), null);
  assert.equal(
    rescoreQueueNote("keyword", { ...queue, serverJobs: 7 }),
    AI_QUEUE_NOTE,
  );
  assert.equal(
    rescoreQueueNote("keyword", { ...queue, waiting: 3 }),
    AI_QUEUE_NOTE,
  );
  assert.equal(rescoreQueueNote("arrival", { ...queue, serverJobs: 7 }), null);
  assert.equal(
    rescoreQueueNote("keyword", { ...queue, active: false, serverJobs: 7 }),
    null,
  );
  const source = (file) =>
    readFileSync(
      new URL(`../apps/desktop/src/screening/${file}`, import.meta.url),
      "utf8",
    );
  const board = source("board.tsx");
  assert.match(board, /note=\{aiQueueNote\(/u);
  assert.match(source("ai-status.tsx"), /rescoreQueueNote\(order,/u);
  const progress = source("progress.tsx");
  const line = progress.indexOf("{note && ");
  assert.ok(line > 0 && line < progress.indexOf("<Table "));
  for (const text of [board, progress])
    for (const rows of text.matchAll(/<TableBody[\s\S]*?<\/TableBody>/gu))
      assert.doesNotMatch(rows[0], /QueueNote|rescoreNote|\{note\}/u);
});

test("a row problem names the control that fixes it", () => {
  const refused = draft(
    "refused",
    { email: "r@example.test", phone: "" },
    { blocked: "Tệp bị khóa mật khẩu." },
  );
  assert.deepEqual(rowProblem(refused, null), {
    text: "Tệp bị khóa mật khẩu. Bỏ tệp này khỏi lô.",
    at: "remove",
  });

  const contactClash = draft("c2", { email: "a@example.test", phone: "" });
  assert.deepEqual(
    rowProblem(contactClash, { file: "c1.pdf", kind: "contact" }),
    {
      text: "Trùng liên hệ với c1.pdf. Bỏ một dòng hoặc sửa email, số điện thoại.",
      at: "email",
    },
  );

  const candClash = draft(
    "k2",
    { email: "k2@example.test", phone: "" },
    { choice: "cand-1" },
  );
  assert.deepEqual(
    rowProblem(candClash, { file: "k1.pdf", kind: "candidate" }),
    {
      text: "Trùng ứng viên với k1.pdf. Bỏ một dòng, chọn ứng viên khác hay Tạo mới.",
      at: "choice",
    },
  );

  const noName = draft(
    "noname",
    { email: "n@example.test", phone: "" },
    { person: { display_name: "   ", email: "n@example.test", phone: "" } },
  );
  assert.deepEqual(rowProblem(noName, null), {
    text: "Nhập họ và tên.",
    at: "display_name",
  });

  const noContact = draft("nocontact", { email: " ", phone: "" });
  assert.deepEqual(rowProblem(noContact, null), {
    text: "Nhập email hoặc số điện thoại.",
    at: "email",
  });

  const failed = draft(
    "failed",
    { email: "f@example.test", phone: "" },
    { check: "failed", matches: null },
  );
  assert.deepEqual(rowProblem(failed, null), {
    text: "Chưa kiểm tra được ứng viên trùng. Bấm Kiểm tra lại.",
    at: "check",
  });

  const failedWithReason = draft(
    "failed-reason",
    { email: "f@example.test", phone: "" },
    {
      check: "failed",
      checkError: "Nhập email hoặc số điện thoại đầy đủ hơn.",
      matches: null,
    },
  );
  assert.deepEqual(rowProblem(failedWithReason, null), {
    text: "Nhập email hoặc số điện thoại đầy đủ hơn.",
    at: "check",
  });

  const unchosen = draft(
    "match",
    { email: "m@example.test", phone: "" },
    { matches: [{ id: "cand-1", email: "m@example.test", phone: null }] },
  );
  assert.deepEqual(rowProblem(unchosen, null), {
    text: "Chọn dùng ứng viên có sẵn hay tạo mới.",
    at: "choice",
  });
});

test("a check still running is not a problem", () => {
  const running = draft(
    "run",
    { email: "a@example.test", phone: "" },
    { check: "running", matches: null },
  );
  assert.equal(rowProblem(running, null), null);
  assert.equal(rowChecking(running), true);

  const stale = draft(
    "stale",
    { email: "a@example.test", phone: "" },
    { check: "stale", matches: null },
  );
  assert.equal(rowProblem(stale, null), null);
  assert.equal(rowChecking(stale), true);

  const refusedRunning = draftRow(
    "bad",
    file("bad.pdf"),
    { display_name: "", email: "", phone: "" },
    null,
    "Tệp lỗi.",
  );
  assert.equal(refusedRunning.check, "running");
  assert.equal(rowProblem(refusedRunning, null)?.at, "remove");
  assert.equal(rowChecking(refusedRunning), false);
});

test("rows keep their group while they are edited", () => {
  let shown = [];
  const drafts = new DraftRows((rows) => {
    shown = rows;
  });
  drafts.update(() => [
    draft("r1", { email: "same@example.test", phone: "" }),
    draft("r2", { email: "same@example.test", phone: "" }),
  ]);
  assert.deepEqual(
    shown.map((row) => row.group),
    ["ready", "fix"],
  );

  // Held ready row losing its name stays "ready" until hold is released.
  drafts.hold("r1");
  drafts.update((rows) =>
    rows.map((row) =>
      row.id === "r1"
        ? withPerson(row, { ...row.person, display_name: "" })
        : row,
    ),
  );
  assert.equal(shown[0].group, "ready");
  drafts.hold(null);
  assert.equal(shown[0].group, "fix");

  // Fixing one of two rows with the same email regroups the other immediately.
  drafts.hold("r1");
  drafts.update((rows) =>
    rows.map((row) =>
      row.id === "r1"
        ? {
            ...withPerson(row, {
              display_name: "An",
              email: "other@example.test",
              phone: "",
            }),
            check: "done",
            matches: [],
          }
        : row,
    ),
  );
  assert.equal(shown[0].group, "fix", "held r1 stays in fix");
  assert.equal(shown[1].group, "ready", "unheld r2 regroups to ready");

  // Unchanged input returns the exact same array reference.
  assert.equal(regroup(shown, "r1"), shown);
});

test("one choice covers only the rows with one clear match", () => {
  const cand = (id) => ({
    id,
    display_name: `Ứng viên ${id}`,
    email: `${id}@example.test`,
    phone: null,
  });
  const rows = [
    draft(
      "clear",
      { email: "c1@example.test", phone: "" },
      { matches: [cand("c1")] },
    ),
    draft(
      "multi",
      { email: "m@example.test", phone: "" },
      { matches: [cand("c2"), cand("c3")] },
    ),
    draft(
      "shared-a",
      { email: "sa@example.test", phone: "" },
      { matches: [cand("c4")] },
    ),
    draft(
      "shared-b",
      { email: "", phone: "0901234567" },
      { matches: [cand("c4")] },
    ),
    draft(
      "already",
      { email: "al@example.test", phone: "" },
      { matches: [cand("c5")], choice: "c5" },
    ),
    draft(
      "same-as-already",
      { email: "", phone: "0909888777" },
      { matches: [cand("c5")] },
    ),
    draft(
      "stale",
      { email: "st@example.test", phone: "" },
      { check: "stale", matches: [cand("c6")] },
    ),
  ];

  const found = reusableRows(rows);
  assert.deepEqual(
    found.map((item) => [item.id, item.candidate.id]),
    [["clear", "c1"]],
  );

  const reused = withReused(rows);
  assert.equal(reused[0].choice, "c1");
  for (let i = 1; i < rows.length; i += 1) {
    assert.equal(reused[i], rows[i]);
  }
});

test("the start note", () => {
  assert.equal(
    startNote({ fix: 2, checking: 1 }),
    "Còn 2 CV cần xử lý · Đang kiểm tra trùng 1 CV",
  );
  assert.equal(startNote({ fix: 1, checking: 0 }), "Còn 1 CV cần xử lý");
  assert.equal(startNote({ fix: 0, checking: 2 }), "Đang kiểm tra trùng 2 CV");
  assert.equal(startNote({ fix: 0, checking: 0 }), "");
});

test("DraftRows.freeze defers regrouping on endCheck and hold until unfrozen", () => {
  let shown = [];
  let notifications = 0;
  const drafts = new DraftRows((rows) => {
    shown = rows;
    notifications += 1;
  });
  drafts.update(() => [
    draftRow(
      "r1",
      file("r1.pdf"),
      { display_name: "An", email: "an@example.test", phone: "" },
      null,
      null,
    ),
    draftRow(
      "r2",
      file("r2.pdf"),
      { display_name: "", email: "binh@example.test", phone: "" },
      null,
      null,
    ),
  ]);
  const [check1] = drafts.beginChecks(["r1"]);
  assert.deepEqual(
    shown.map((row) => row.group),
    ["ready", "fix"],
  );

  // Freeze while pointer is down: endCheck finds a match, hold changes, groups stay put.
  drafts.freeze(true);
  drafts.hold("r2");
  drafts.endCheck("r1", check1.token, [
    {
      id: "cand-1",
      display_name: "Trùng",
      email: "an@example.test",
      phone: null,
    },
  ]);
  assert.equal(shown[0].check, "done");
  assert.equal(shown[0].matches.length, 1);
  assert.deepEqual(
    shown.map((row) => row.group),
    ["ready", "fix"],
  );

  // Unfreezing regroups once with the latest held id and notifies listener.
  const beforeUnfreeze = notifications;
  drafts.freeze(false);
  assert.equal(notifications, beforeUnfreeze + 1);
  assert.deepEqual(
    shown.map((row) => row.group),
    ["fix", "fix"],
  );
});

test("confirmed rows stop asked queue reads/AI and settle recorded queue failures", () => {
  const confirmed = {
    total: "4.00",
    exact_total: "4.00",
    recommendation: "tot",
    assessed_at: "2026-12-10T09:00:00Z",
    ai_assisted: false,
  };
  const basePending = statusRow({
    application_id: "app-c",
    document: { upload: "ready", document_id: "d1", extraction: "pending" },
    ai_job: null,
    ai_proposal: null,
    ai_estimate: null,
  });
  const baseComplete = statusRow({
    application_id: "app-c",
    document: { upload: "ready", document_id: "d1", extraction: "complete" },
    ai_job: null,
    ai_proposal: null,
    ai_estimate: null,
  });
  const askedScope = { all: false, asked: new Map([["app-c", null]]) };

  assert.equal(queueReads(basePending, askedScope, false), true);
  assert.equal(queueAsks(baseComplete, askedScope), true);
  assert.equal(readStepSettled(basePending, "d1"), false);
  assert.equal(
    queueFailureSettled(basePending, { step: "read", documentId: "d1" }),
    false,
  );
  assert.equal(
    queueFailureSettled(baseComplete, { step: "ai", jobId: null }),
    false,
  );

  const confirmedPending = { ...basePending, confirmed };
  const confirmedComplete = { ...baseComplete, confirmed };
  assert.equal(queueReads(confirmedPending, askedScope, false), false);
  assert.equal(queueAsks(confirmedComplete, askedScope), false);
  assert.equal(readStepSettled(confirmedPending, "d1"), true);
  assert.equal(
    queueFailureSettled(confirmedPending, { step: "read", documentId: "d1" }),
    true,
  );
  assert.equal(
    queueFailureSettled(confirmedComplete, { step: "ai", jobId: null }),
    true,
  );
});

test("Y4-01: needsRereadOnly and readOnly queueReads include failed upgraded CVs", () => {
  const failedDoc = { ...statusRow().document, extraction: "failed" };
  const failedRow = statusRow({
    application_id: "app-fail",
    document: failedDoc,
  });
  const readScope = {
    all: false,
    asked: new Map(),
    readOnly: new Set(["app-fail"]),
  };
  assert.equal(needsRereadOnly(failedRow), true);
  assert.equal(queueReads(failedRow, readScope, false), true);

  const unreadableRow = statusRow({
    application_id: "app-fail",
    document: { ...failedDoc, extraction: "unreadable" },
  });
  const noProposalRow = statusRow({
    application_id: "app-fail",
    document: failedDoc,
    ai_job: null,
    ai_proposal: null,
    ai_estimate: null,
  });
  const confirmedRow = statusRow({
    application_id: "app-fail",
    document: failedDoc,
    confirmed: { total: "4.00", recommendation: "tot" },
  });
  const confirmedElsewhere = statusRow({
    application_id: "app-fail",
    document: failedDoc,
    confirmed_elsewhere: { rubric_version: 1 },
  });
  const heldRow = statusRow({
    application_id: "app-fail",
    document: { ...failedDoc, upload: "held" },
  });
  for (const row of [
    unreadableRow,
    noProposalRow,
    confirmedRow,
    confirmedElsewhere,
    heldRow,
  ]) {
    assert.equal(needsRereadOnly(row), false);
    assert.equal(queueReads(row, readScope, false), false);
  }
});
