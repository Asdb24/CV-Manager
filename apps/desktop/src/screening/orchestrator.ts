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
export type CandidateRef = Readonly<{ id: string; revision: number }>;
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
  documentId: string | null;
}>;

export type IntakeState = "waiting" | "running" | "failed" | "done";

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
  createApplication(candidateId: string, key: string): Promise<string>;
  /** The candidate's application for the run's position, if one exists. */
  findApplication(candidateId: string): Promise<string | null>;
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
  sleep(ms: number): Promise<void>;
  newKey(): string;
}

export const intakeTiming = {
  busyRetryMs: 3000,
  busyTries: 40,
  extractionPollMs: 2000,
  extractionPolls: 200,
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
    documentId: null,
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
    (row.failure === null || row.failure.refused)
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

async function untilFree<T>(
  ports: IntakePorts,
  code: string,
  call: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      if (
        !(error instanceof IntakeError) ||
        error.code !== code ||
        attempt >= intakeTiming.busyTries
      )
        throw error;
      await ports.sleep(intakeTiming.busyRetryMs);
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
      let applicationId: string | null;
      try {
        applicationId = await ports.createApplication(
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
        applicationId = await ports.findApplication(candidate.id);
        if (applicationId === null) throw error;
      }
      return { ...row, applicationId, step: "item" };
    }
    case "item":
      await ports.addItem(required(row.applicationId, row.step), row.keys.item);
      return { ...row, step: "upload" };
    case "upload": {
      const documentId = await ports.upload(
        required(row.candidate, row.step),
        row.file,
        row.keys.upload,
      );
      return { ...row, documentId, step: "extract" };
    }
    case "extract": {
      const candidate = required(row.candidate, row.step);
      const documentId = required(row.documentId, row.step);
      let state = await untilFree(ports, "PDF_EXTRACTION_BUSY", () =>
        ports.startExtraction(candidate, documentId),
      );
      for (
        let polls = 0;
        (state === "pending" || state === "running") &&
        polls < intakeTiming.extractionPolls;
        polls += 1
      ) {
        await ports.sleep(intakeTiming.extractionPollMs);
        state = await ports.extractionState(candidate, documentId);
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
    case "ai": {
      try {
        await ports.requestAi(
          required(row.applicationId, row.step),
          row.keys.ai,
        );
      } catch (error) {
        // A job for this application is already queued or running: nothing to add.
        if (!(error instanceof IntakeError) || error.code !== "AI_BUSY")
          throw error;
      }
      return { ...row, step: "done" };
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
  let current: IntakeRow = { ...row, running: true, failure: null };
  update(current);
  while (current.step !== "done") {
    if (stopped()) {
      current = { ...current, running: false, failure: stoppedFailure };
      update(current);
      return current;
    }
    try {
      current = { ...(await advance(current, ports)), running: true };
    } catch (error) {
      current = { ...current, running: false, failure: intakeFailure(error) };
      update(current);
      return current;
    }
    update(current);
  }
  current = { ...current, running: false };
  update(current);
  return current;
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

  /** Process every waiting row in order; failed rows wait for `retry`. */
  async run(): Promise<void> {
    if (this.#snapshot.active) return;
    this.#stopped = false;
    this.#set({ active: true });
    try {
      for (;;) {
        const next = this.#snapshot.rows.find(
          (row) => rowState(row) === "waiting",
        );
        if (!next || this.stopping()) break;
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

  /** Put a failed row back in line, from the step that failed, and run. */
  retry(id: string): Promise<void> {
    const row = this.#snapshot.rows.find((item) => item.id === id);
    if (row && rowState(row) === "failed")
      this.#replace({ ...row, failure: null });
    return this.run();
  }

  /** Put every row stopped by a sign-out or "stop" back in line, and run. */
  resume(): Promise<void> {
    for (const row of this.#snapshot.rows)
      if (rowState(row) === "failed" && row.failure?.code === "INTAKE_STOPPED")
        this.#replace({ ...row, failure: null });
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
