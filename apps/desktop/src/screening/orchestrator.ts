/**
 * Batch intake, one CV at a time, the same steps as `scripts/demo_seed.py`:
 * candidate → application (attach when one exists) → run item → upload →
 * extraction → AI request. Each step has its own idempotency key that a retry
 * reuses, so resending after a lost reply converges on the same records.
 *
 * Pure: every server call goes through `IntakePorts`, so tests drive it with
 * fakes and the desktop binds it to the session.
 */

export type IntakeStep =
  "candidate" | "application" | "item" | "upload" | "extract" | "ai" | "done";

export const intakeSteps: readonly IntakeStep[] = [
  "candidate",
  "application",
  "item",
  "upload",
  "extract",
  "ai",
  "done",
];

export type IntakePerson = Readonly<{
  display_name: string;
  email: string;
  phone: string;
}>;
/** `scope`: the candidate's current privacy scope. A correction moves the
 * candidate to a new scope; archive and restore keep it. */
export type CandidateRef = Readonly<{
  id: string;
  revision: number;
  scope: string;
}>;
/** An application and the privacy scope it lives in (fixed at creation). */
export type ApplicationRef = Readonly<{ id: string; scope: string }>;
/** `refused`: the server answered and stored nothing (a 4xx), so the content
 * may change under a new key. Otherwise the outcome is unknown and only the
 * same request with the same key may be sent again. */
export type IntakeFailure = Readonly<{
  code: string;
  message: string;
  refused: boolean;
}>;
type KeyName = "candidate" | "application" | "item" | "upload" | "ai";

export type IntakeRow = Readonly<{
  id: string;
  file: File;
  person: IntakePerson;
  /** Set when staff chose "Dùng ứng viên có sẵn": no candidate is created. */
  existing: CandidateRef | null;
  step: IntakeStep;
  running: boolean;
  failure: IntakeFailure | null;
  keys: Readonly<Record<KeyName, string>>;
  candidate: CandidateRef | null;
  applicationId: string | null;
  /** The scope the row's application lives in; the row's CV must be stored there. */
  applicationScope: string | null;
  documentId: string | null;
  /** Set aside until this time (ports.now()) because an older AI job of the
   * application is still queued or running; the queue goes on with other rows. */
  parkedUntil: number | null;
  /** How often the AI step found an older job busy. */
  aiBusyCount: number;
  /** The upload key was issued after a revision conflict: another conflict
   * under it is a real one. */
  uploadKeyFresh: boolean;
}>;

export type IntakeState = "waiting" | "running" | "failed" | "done";

/** Refusals that retrying the same row cannot fix; staff must act outside the queue. */
const FINAL_CODES = new Set([
  "INTAKE_FILE_UNREADABLE",
  "PDF_EXTRACTION_UNREADABLE",
  "PDF_UPLOAD_MISMATCH",
  "SCREENING_CV_REPLACED",
  "SCREENING_CANDIDATE_CORRECTED",
  "SCREENING_PDF_LIST_TOO_LONG",
]);

/** Failed rows that can pass on a second try without editing the person or replacing the CV. */
export function retryable(row: IntakeRow): boolean {
  if (rowState(row) !== "failed" || row.failure === null) return false;
  const { code } = row.failure;
  if (refusesFile(code) || FINAL_CODES.has(code)) return false;
  return (
    !personEditable(row) || code === "AUTH_DENIED" || PASSING_CODES.has(code)
  );
}

/** Waiting for an older AI job of the same application to finish. */
export function parked(row: IntakeRow): boolean {
  return row.parkedUntil !== null && rowState(row) === "waiting";
}

export function rowState(row: IntakeRow): IntakeState {
  if (row.step === "done") return "done";
  if (row.running) return "running";
  return row.failure ? "failed" : "waiting";
}

/** A server or connection refusal; `code` is the API's error code. */
export class IntakeError extends Error {
  readonly code: string;
  readonly refused: boolean;
  constructor(code: string, message: string, refused = false) {
    super(message);
    this.code = code;
    this.refused = refused;
    this.name = "IntakeError";
  }
}

export type ExtractionState =
  "pending" | "running" | "complete" | "partial" | "unreadable" | "failed";

export interface IntakePorts {
  createCandidate(person: IntakePerson, key: string): Promise<CandidateRef>;
  createApplication(candidateId: string, key: string): Promise<ApplicationRef>;
  /** The candidate's application for the run's position, if one exists. */
  findApplication(candidateId: string): Promise<ApplicationRef | null>;
  addItem(applicationId: string, key: string): Promise<void>;
  /** Reuses a stored PDF with the same bytes, otherwise reserves and sends. */
  upload(candidate: CandidateRef, file: File, key: string): Promise<string>;
  startExtraction(
    candidate: CandidateRef,
    documentId: string,
  ): Promise<ExtractionState>;
  extractionState(
    candidate: CandidateRef,
    documentId: string,
  ): Promise<ExtractionState>;
  requestAi(applicationId: string, key: string): Promise<void>;
  /** Whether the application's newest AI job reads this CV. A job reads the
   * newest CV of its scope when it is queued, which may not be the row's. When
   * `afterBusy` is true, only an active or completed job counts so a prior
   * failed job does not mask another rubric's running job. */
  aiReads(
    applicationId: string,
    documentId: string,
    afterBusy?: boolean,
  ): Promise<boolean>;
  /** The candidate's current revision, after a storage step was refused as stale. */
  reloadCandidate(candidateId: string): Promise<CandidateRef>;
  /** Read the row's PDF once, before any record is made for it, and keep it for `upload`. */
  prepareFile(file: File): Promise<void>;
  /** Let go of the PDF kept by `prepareFile`. */
  releaseFile(): void;
  sleep(ms: number): Promise<void>;
  now(): number;
  newKey(): string;
}

export const intakeTiming = {
  busyRetryMs: 3000,
  busyTries: 40,
  // Uploads never queue for the shared PDF slot: previews and other batches can hold it
  // for minutes, so an upload keeps trying longer than an extraction.
  uploadBusyTries: 200,
  extractionPollMs: 2000,
  extractionPolls: 200,
  // A job already queued for the application read the CV it found then. The row is set
  // aside and tried again later, so a new job reads the CV this row uploaded, while the
  // queue goes on with the other rows (one local AI job takes minutes).
  aiBusyRetryMs: 15000,
  aiBusyTries: 240,
};

export function intakeRow(
  id: string,
  file: File,
  person: IntakePerson,
  existing: CandidateRef | null,
  newKey: () => string,
): IntakeRow {
  return {
    id,
    file,
    person,
    existing,
    step: existing ? "application" : "candidate",
    running: false,
    failure: null,
    keys: {
      candidate: newKey(),
      application: newKey(),
      item: newKey(),
      upload: newKey(),
      ai: newKey(),
    },
    candidate: existing,
    applicationId: null,
    applicationScope: null,
    documentId: null,
    parkedUntil: null,
    aiBusyCount: 0,
    uploadKeyFresh: false,
  };
}

function samePerson(a: IntakePerson, b: IntakePerson): boolean {
  return (
    a.display_name === b.display_name &&
    a.email === b.email &&
    a.phone === b.phone
  );
}

/** Whether the person may still change: the candidate does not exist and no
 * request with this content can have been stored. */
export function personEditable(row: IntakeRow): boolean {
  return (
    row.step === "candidate" &&
    !row.running &&
    (row.failure === null ||
      (row.failure.refused &&
        !refusesFile(row.failure.code) &&
        !FINAL_CODES.has(row.failure.code)))
  );
}

/** Change the person of a row whose candidate step was refused, under a new
 * key (the old one belongs to the refused content). An unchanged person keeps
 * its key, and after an unknown outcome the person cannot change at all: a
 * new key could create the candidate a second time. */
export function editPerson(
  row: IntakeRow,
  person: IntakePerson,
  newKey: () => string,
): IntakeRow {
  if (samePerson(row.person, person) || !personEditable(row)) return row;
  return {
    ...row,
    person,
    failure: null,
    keys: { ...row.keys, candidate: newKey() },
  };
}

const extractionFailures: Partial<Record<ExtractionState, IntakeFailure>> = {
  unreadable: {
    code: "PDF_EXTRACTION_UNREADABLE",
    message:
      "Không đọc được chữ trong CV này. Mở hồ sơ để chấm tay hoặc tải bản PDF có chữ.",
    refused: true,
  },
  failed: {
    code: "PDF_EXTRACTION_FAILED",
    message: "Trích xuất CV không thành công. Bấm Thử lại.",
    refused: true,
  },
};

const corrected = new IntakeError(
  "SCREENING_CANDIDATE_CORRECTED",
  "Thông tin ứng viên vừa được hiệu chỉnh nên hồ sơ ứng tuyển và CV cũ đã ẩn. Thêm lại CV và hồ sơ ứng tuyển từ trang ứng viên, hoặc nạp CV này trong một lô mới.",
  true,
);

const replaced = new IntakeError(
  "SCREENING_CV_REPLACED",
  "Một CV mới hơn của ứng viên này vừa được tải lên ở nơi khác, nên AI đọc CV đó chứ không phải CV của hàng này. Mở trang chấm điểm để xem AI đã đọc CV nào.",
  true,
);

const aiStillBusy: IntakeFailure = {
  code: "AI_BUSY",
  message:
    "AI vẫn đang chạy một lượt cũ cho hồ sơ này. Bấm Thử lại sau để AI đọc CV vừa nạp.",
  refused: false,
};

export const stoppedFailure: IntakeFailure = {
  code: "INTAKE_STOPPED",
  message: "Đã dừng. Bấm Thử lại để tiếp tục từ bước này.",
  refused: false,
};

export function intakeFailure(error: unknown): IntakeFailure {
  if (error instanceof IntakeError)
    return { code: error.code, message: error.message, refused: error.refused };
  if (error instanceof DOMException && error.name === "AbortError")
    return stoppedFailure;
  return {
    code: "INTAKE_CONNECTION_LOST",
    message: "Chưa nhận được kết quả. Kiểm tra kết nối rồi bấm Thử lại.",
    refused: false,
  };
}

export async function untilFree<T>(
  ports: Pick<IntakePorts, "sleep">,
  codes: readonly string[],
  call: () => Promise<T>,
  tries: number = intakeTiming.busyTries,
  waitMs: number = intakeTiming.busyRetryMs,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      if (
        !(error instanceof IntakeError) ||
        !codes.includes(error.code) ||
        attempt >= tries
      )
        throw error;
      await ports.sleep(waitMs);
    }
  }
}

function required<T>(value: T | null, step: IntakeStep): T {
  if (value === null)
    throw new IntakeError(
      "INTAKE_STATE_INVALID",
      `Thiếu dữ liệu trước bước ${step}. Bấm Thử lại.`,
    );
  return value;
}

/** A storage step refused with STORAGE_CONFLICT. When the candidate is no
 * longer in the scope the row's application lives in (a correction after the
 * application was made), the row fails: that application is hidden now. When
 * the application is in the candidate's current scope (an archive and restore,
 * or a correction before the application was made), the row goes back to the
 * upload step with the current revision and a fresh upload key, since a
 * reservation stays bound to the revision it was made under.
 * An unchanged revision at the upload step gets one fresh key (the old one may
 * belong to a reservation of another revision); any other conflict stays the
 * step's failure. */
async function onCurrentRevision(
  row: IntakeRow,
  ports: IntakePorts,
  step: (candidate: CandidateRef) => Promise<IntakeRow>,
): Promise<IntakeRow> {
  const candidate = required(row.candidate, row.step);
  try {
    return await step(candidate);
  } catch (error) {
    if (!(error instanceof IntakeError) || error.code !== "STORAGE_CONFLICT")
      throw error;
    const current = await ports.reloadCandidate(candidate.id);
    // A correction hides the candidate's earlier applications and CVs (the
    // candidate form warns about it). If the row's application is one of them,
    // the row cannot be finished, so it says how to go on instead.
    if (current.scope !== (row.applicationScope ?? candidate.scope))
      throw corrected;
    const moved = current.revision !== candidate.revision;
    if (!moved && (row.step !== "upload" || row.uploadKeyFresh)) throw error;
    return {
      ...row,
      candidate: current,
      step: "upload",
      documentId: null,
      keys: { ...row.keys, upload: ports.newKey() },
      uploadKeyFresh: true,
    };
  }
}

export const slotBusy = ["PDF_EXTRACTION_BUSY", "PDF_UPLOAD_BUSY"] as const;

async function extract(
  row: IntakeRow,
  candidate: CandidateRef,
  ports: IntakePorts,
): Promise<IntakeRow> {
  const documentId = required(row.documentId, row.step);
  // The extraction requests wait for the shared PDF slot and answer
  // PDF_UPLOAD_BUSY when it stays taken; wait and ask again like the upload.
  let state = await untilFree(ports, slotBusy, () =>
    ports.startExtraction(candidate, documentId),
  );
  for (
    let polls = 0;
    (state === "pending" || state === "running") &&
    polls < intakeTiming.extractionPolls;
    polls += 1
  ) {
    await ports.sleep(intakeTiming.extractionPollMs);
    state = await untilFree(ports, slotBusy, () =>
      ports.extractionState(candidate, documentId),
    );
  }
  const failure = extractionFailures[state];
  if (failure) throw new IntakeError(failure.code, failure.message, true);
  if (state !== "complete" && state !== "partial")
    throw new IntakeError(
      "PDF_EXTRACTION_TIMEOUT",
      "Trích xuất CV chưa xong. Bấm Thử lại sau ít phút.",
    );
  return { ...row, step: "ai" };
}

/** Perform the row's current step; the result is the row at the next step. */
export async function advance(
  row: IntakeRow,
  ports: IntakePorts,
): Promise<IntakeRow> {
  switch (row.step) {
    case "candidate": {
      const candidate = await ports.createCandidate(
        row.person,
        row.keys.candidate,
      );
      return { ...row, candidate, step: "application" };
    }
    case "application": {
      const candidate = required(row.candidate, row.step);
      let application: ApplicationRef | null;
      try {
        application = await ports.createApplication(
          candidate.id,
          row.keys.application,
        );
      } catch (error) {
        if (
          !(error instanceof IntakeError) ||
          error.code !== "APPLICATION_DUPLICATE"
        )
          throw error;
        // The candidate already applied to this position: screen that application.
        application = await ports.findApplication(candidate.id);
        if (application === null) throw error;
      }
      return {
        ...row,
        applicationId: application.id,
        applicationScope: application.scope,
        step: "item",
      };
    }
    case "item":
      await ports.addItem(required(row.applicationId, row.step), row.keys.item);
      return { ...row, step: "upload" };
    case "upload":
      return onCurrentRevision(row, ports, async (candidate) => {
        try {
          const documentId = await untilFree(
            ports,
            ["PDF_UPLOAD_BUSY"],
            () => ports.upload(candidate, row.file, row.keys.upload),
            intakeTiming.uploadBusyTries,
          );
          return { ...row, documentId, step: "extract", uploadKeyFresh: false };
        } catch (error) {
          if (
            error instanceof IntakeError &&
            error.code === "STORAGE_UNAVAILABLE" &&
            error.refused &&
            !row.uploadKeyFresh
          ) {
            return {
              ...row,
              step: "upload",
              documentId: null,
              keys: { ...row.keys, upload: ports.newKey() },
              uploadKeyFresh: true,
            };
          }
          throw error;
        }
      });
    case "extract":
      return onCurrentRevision(row, ports, (candidate) =>
        extract(row, candidate, ports),
      );
    case "ai": {
      const applicationId = required(row.applicationId, row.step);
      const documentId = required(row.documentId, row.step);
      let busy: IntakeError | null = null;
      try {
        await ports.requestAi(applicationId, row.keys.ai);
      } catch (error) {
        if (!(error instanceof IntakeError) || error.code !== "AI_BUSY")
          throw error;
        busy = error;
      }
      // The row is done only when the AI reads its CV. An older job busy on
      // another CV sets the row aside; one already reading this CV (a reused
      // upload) is the job the row asks for. A job queued now reads the newest
      // CV of the scope, which another run may have uploaded meanwhile: then
      // this row's CV is not the one the AI reads, and the row says so. The
      // same key replays the same job, so a retry gives the same answer.
      if (await ports.aiReads(applicationId, documentId, busy !== null))
        return { ...row, step: "done", parkedUntil: null };
      if (busy) throw busy;
      throw replaced;
    }
    case "done":
      return row;
  }
}

/** Run one row from its current step until it is done or a step fails. */
export async function runRow(
  row: IntakeRow,
  ports: IntakePorts,
  update: (row: IntakeRow) => void,
  stopped: () => boolean = () => false,
): Promise<IntakeRow> {
  let current: IntakeRow = {
    ...row,
    running: true,
    failure: null,
    parkedUntil: null,
  };
  update(current);
  let prepared = false;
  try {
    while (current.step !== "done") {
      if (stopped()) {
        current = {
          ...current,
          running: false,
          failure: stoppedFailure,
          uploadKeyFresh: false,
        };
        update(current);
        return current;
      }
      try {
        if (!prepared && current.documentId === null) {
          await ports.prepareFile(current.file);
          prepared = true;
        }
        current = { ...(await advance(current, ports)), running: true };
      } catch (error) {
        current =
          error instanceof IntakeError &&
          error.code === "AI_BUSY" &&
          current.aiBusyCount + 1 < intakeTiming.aiBusyTries
            ? {
                ...current,
                running: false,
                parkedUntil: ports.now() + intakeTiming.aiBusyRetryMs,
                aiBusyCount: current.aiBusyCount + 1,
                uploadKeyFresh: false,
              }
            : {
                ...current,
                running: false,
                failure:
                  error instanceof IntakeError && error.code === "AI_BUSY"
                    ? aiStillBusy
                    : intakeFailure(error),
                uploadKeyFresh: false,
              };
        update(current);
        return current;
      }
      update(current);
    }
    current = { ...current, running: false };
    update(current);
    return current;
  } finally {
    ports.releaseFile();
  }
}

export type QueueSnapshot = Readonly<{
  runId: string;
  rows: readonly IntakeRow[];
  active: boolean;
}>;

/**
 * Sequential queue for one screening run. It lives at module level in the
 * desktop, so leaving the board does not stop it; closing the app does.
 */
export class IntakeQueue {
  #snapshot: QueueSnapshot;
  #listeners = new Set<() => void>();
  #stopped = false;
  #ports: IntakePorts;

  constructor(runId: string, rows: readonly IntakeRow[], ports: IntakePorts) {
    this.#snapshot = { runId, rows, active: false };
    this.#ports = ports;
  }

  snapshot = (): QueueSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(next: Partial<QueueSnapshot>) {
    this.#snapshot = { ...this.#snapshot, ...next };
    for (const listener of this.#listeners) listener();
  }

  #replace(row: IntakeRow) {
    this.#set({
      rows: this.#snapshot.rows.map((item) =>
        item.id === row.id ? row : item,
      ),
    });
  }

  /** Rows not yet done, for the warning before the app closes. */
  unfinished(): number {
    return this.#snapshot.rows.filter((row) => row.step !== "done").length;
  }

  /** Process every waiting row in order; failed rows wait for `retry`. A row
   * set aside for a busy AI job comes back when its time is due, after the
   * rows that can go on now. */
  async run(): Promise<void> {
    if (this.#snapshot.active) return;
    this.#stopped = false;
    this.#set({ active: true });
    try {
      for (;;) {
        if (this.stopping()) break;
        const now = this.#ports.now();
        const waiting = this.#snapshot.rows.filter(
          (row) => rowState(row) === "waiting",
        );
        const next = waiting.find(
          (row) => row.parkedUntil === null || row.parkedUntil <= now,
        );
        if (!next) {
          const due = waiting.map((row) => row.parkedUntil ?? now);
          if (due.length === 0) break;
          try {
            await this.#ports.sleep(Math.max(Math.min(...due) - now, 0));
          } catch (error) {
            if (
              this.stopping() ||
              (error instanceof DOMException && error.name === "AbortError")
            )
              break;
            throw error;
          }
          continue;
        }
        await runRow(
          next,
          this.#ports,
          (row) => {
            this.#replace(row);
          },
          () => this.stopping(),
        );
      }
    } finally {
      this.#set({ active: false });
    }
  }

  #requeue(row: IntakeRow) {
    this.#replace({ ...row, failure: null, aiBusyCount: 0 });
  }

  /** Put a failed row back in line, from the step that failed, and run. */
  retry(id: string): Promise<void> {
    const row = this.#snapshot.rows.find((item) => item.id === id);
    if (row && rowState(row) === "failed") this.#requeue(row);
    return this.run();
  }

  /** Put every retryable row back in line, and run. */
  resume(): Promise<void> {
    for (const row of this.#snapshot.rows)
      if (retryable(row)) this.#requeue(row);
    return this.run();
  }

  edit(id: string, person: IntakePerson): void {
    const row = this.#snapshot.rows.find((item) => item.id === id);
    if (row) this.#replace(editPerson(row, person, () => this.#ports.newKey()));
  }

  /** Stop after the current step; that row and the rest stay retryable. */
  stop(): void {
    this.#stopped = true;
  }

  stopping(): boolean {
    return this.#stopped;
  }

  /** Bind later steps to new ports, e.g. after signing in again. */
  use(ports: IntakePorts): void {
    this.#ports = ports;
  }
}

// --- A rescore run's AI queue ---------------------------------------------------------

/** How long an application busy with another AI job waits before it is asked again. */
export const RUN_AI_BUSY_RETRY_MS = 60_000;
/** Waits after an answer that leaves the outcome unknown, growing with each in a row. */
export const RUN_AI_RETRY_MS = [5_000, 20_000, 60_000, 300_000] as const;

export type RunAiOutcome =
  /** The job is queued (or was already): the next board shows it. */
  | Readonly<{ kind: "queued" }>
  /** Ask this application again after `ms`, with the same key. */
  | Readonly<{ kind: "park"; ms: number }>
  /** Nothing more is sent until staff resume: the reason is not this application's. */
  | Readonly<{ kind: "pause"; message: string }>
  /** This application cannot be read now; the others go on. */
  | Readonly<{ kind: "fail"; message: string }>;

/**
 * What the queue does with one request's answer. `unknownInARow` counts the answers
 * before this one that left the outcome unknown (a timeout, a throttle, a 5xx, a
 * lost connection): they are retried later with the same key, never at once.
 * A refusal about the application itself fails that row only; any other refusal
 * (signed out, no permission, the run is gone, the AI is unavailable) pauses the
 * queue instead of failing every row after it.
 */
export function runAiOutcome(
  error: unknown,
  unknownInARow: number,
): RunAiOutcome {
  if (error === null || error === undefined) return { kind: "queued" };
  const retry =
    RUN_AI_RETRY_MS[Math.min(unknownInARow, RUN_AI_RETRY_MS.length - 1)] ??
    RUN_AI_BUSY_RETRY_MS;
  if (!(error instanceof IntakeError)) return { kind: "park", ms: retry };
  if (error.code === "AI_BUSY")
    return { kind: "park", ms: RUN_AI_BUSY_RETRY_MS };
  if (!error.refused) return { kind: "park", ms: retry };
  if (
    error.code.startsWith("APPLICATION_") ||
    error.code === "SCREENING_ITEM_NOT_FOUND"
  )
    return { kind: "fail", message: error.message };
  return { kind: "pause", message: error.message };
}

/** How long a CV waits when the PDF slots are taken before it is read again. */
export const READ_CV_BUSY_RETRY_MS = 15_000;

/** Refusals of the PDF bytes: the upload refuses the same file for the same
 * reason, so a row with one is never filed. */
const PDF_REFUSALS = new Set([
  "PDF_UPLOAD_LIMIT",
  "PDF_MEDIA_TYPE_INVALID",
  "PDF_CORRUPT",
  "PDF_ENCRYPTED",
  "PDF_UNSUPPORTED",
  "PDF_PAGE_LIMIT",
  "PDF_COMPLEXITY_LIMIT",
  "PDF_SIGNATURE_INVALID",
  "PDF_NO_TEXT",
]);

export function refusesFile(code: string): boolean {
  return PDF_REFUSALS.has(code);
}

/** Answers that pass by themselves: the PDF slots are taken, an upload dropped or timed
 * out, the candidate changed between reading its revision and the reading (the next try
 * reads it again), or the stored PDF was not ready to read for a moment. */
const PASSING_CODES = new Set([
  "PDF_EXTRACTION_BUSY",
  "PDF_UPLOAD_BUSY",
  "PDF_UPLOAD_INTERRUPTED",
  "PDF_UPLOAD_TIMEOUT",
  "STORAGE_CONFLICT",
  "STORAGE_UNAVAILABLE",
  "CANDIDATE_REVISION_CONFLICT",
]);

/**
 * What the rescore queue does with the answer to reading one CV. Answers that pass
 * by themselves and unknown outcomes are tried again later; another refusal about
 * this candidate or its PDF sets the row aside (staff retry it on the row);
 * anything else pauses the queue.
 */
export function readCvOutcome(
  error: unknown,
  unknownInARow: number,
): RunAiOutcome {
  if (error === null || error === undefined) return { kind: "queued" };
  if (error instanceof IntakeError && PASSING_CODES.has(error.code))
    return { kind: "park", ms: READ_CV_BUSY_RETRY_MS };
  if (
    error instanceof IntakeError &&
    error.refused &&
    /^(PDF_|CANDIDATE_|STORAGE_|DOCUMENT_|EXTRACTION_)/u.test(error.code)
  )
    return { kind: "fail", message: error.message };
  return runAiOutcome(error, unknownInARow);
}
