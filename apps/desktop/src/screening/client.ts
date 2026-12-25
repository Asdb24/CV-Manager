import type { components } from "../../../../packages/api-client/src/generated/staff";
import { outcomeUnknown, RetryKey } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  LARGE_OPERATION_TIMEOUT_MS,
  staffAuthorityKey,
} from "@cv/api-client/company";
import type { CandidateCreate, CandidateMetadata } from "../candidates/client";
import {
  listPdfs,
  PdfRequestError,
  uploadPdf,
  type PdfRecord,
} from "../documents/client";
import { PDF_READING_TIMEOUT_MS } from "../documents/timeouts";
import { LOCAL_AI_UNAVAILABLE_REASONS } from "../local-ai-reasons";
import {
  allPages,
  draftRow,
  exactContacts,
  fileProblem,
  intakeJob,
  pdfChoice,
  searchTerms,
  type DraftRow,
} from "./matching";
import {
  IntakeError,
  refusesFile,
  type CandidateRef,
  type ExtractionState,
  type IntakePerson,
  type IntakePorts,
} from "./orchestrator";

export type ScreeningRun = components["schemas"]["ScreeningRun"];
export type ScreeningBoard = components["schemas"]["ScreeningBoard"];
export type BoardRow = components["schemas"]["BoardRow"];
export type ScreeningItemState = components["schemas"]["ScreeningItemState"];
export type ScreeningItemJobs = components["schemas"]["ScreeningItemJobs"];
type IntakePreview = components["schemas"]["IntakePreview"];
export type ScreeningRescoreResult =
  components["schemas"]["ScreeningRescoreResult"];
type CandidateRecord = components["schemas"]["CandidateRecord"];

type Result<T> = { data?: T; error?: unknown; response: Response };

const lost =
  "Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại cùng thao tác.";

/** Every refusal becomes an IntakeError with the API's code and message; a
 * candidate's first field message or local-AI reason is added so the row says what to fix. */
function received<T>(result: Result<T>): T {
  if (result.response.ok && result.data !== undefined) return result.data;
  const record = result.error as
    | {
        code?: unknown;
        message?: unknown;
        reason?: unknown;
        errors?: { message?: unknown }[] | null;
      }
    | undefined;
  const code =
    typeof record?.code === "string" ? record.code : "SCREENING_REQUEST_FAILED";
  const detail = record?.errors?.find(
    (item) => typeof item.message === "string",
  )?.message;
  const reason =
    typeof record?.reason === "string" &&
    Object.hasOwn(LOCAL_AI_UNAVAILABLE_REASONS, record.reason)
      ? LOCAL_AI_UNAVAILABLE_REASONS[record.reason]
      : undefined;
  const base =
    typeof record?.message === "string"
      ? typeof detail === "string" && detail !== record.message
        ? `${record.message} ${detail}`
        : record.message
      : lost;
  const message = reason && !base.includes(reason) ? `${base} ${reason}` : base;
  const status = result.response.status;
  const refused = status >= 400 && !outcomeUnknown(status);
  throw new IntakeError(code, message, refused);
}

async function call<T>(send: () => Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await send();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
    throw new IntakeError("INTAKE_CONNECTION_LOST", lost);
  }
  return received(result);
}

export async function createRun(
  session: MemorySessionState,
  positionId: string,
  title: string,
  key: string,
): Promise<ScreeningRun> {
  const result = await call(() =>
    session.client().POST("/staff/v1/screening-runs", {
      body: { position_id: positionId, title },
      params: { header: { "Idempotency-Key": key } },
    }),
  );
  return result.run;
}

export async function listRuns(
  session: MemorySessionState,
  positionId: string,
  signal: AbortSignal,
): Promise<ScreeningRun[]> {
  const result = await call(() =>
    session.client().GET("/staff/v1/screening-runs", {
      params: { query: { position_id: positionId } },
      signal,
    }),
  );
  return result.items;
}

export async function getBoard(
  session: MemorySessionState,
  runId: string,
  signal: AbortSignal,
): Promise<ScreeningBoard> {
  return call(() =>
    session
      .client({ timeoutMs: LARGE_OPERATION_TIMEOUT_MS })
      .GET("/staff/v1/screening-runs/{run_id}/board", {
        params: { path: { run_id: runId } },
        signal,
      }),
  );
}

/** One application of the run, for the intake: whether it is pinned to the run's
 * rubric and its AI jobs, without reading the whole board. Null when it is not in
 * the run or the staff member may not read it now (a row missing from the board). */
export async function getItemState(
  session: MemorySessionState,
  runId: string,
  applicationId: string,
  signal: AbortSignal,
): Promise<ScreeningItemJobs | null> {
  const result = await call(() =>
    session
      .client()
      .GET("/staff/v1/screening-runs/{run_id}/items/{application_id}", {
        params: { path: { run_id: runId, application_id: applicationId } },
        signal,
      }),
  );
  return result.item;
}

/** A run on the position's newer rubric with the run's applications; nothing is
 * scored. `created` is false when the run had already been rescored on it. */
export async function rescoreRun(
  session: MemorySessionState,
  runId: string,
  title: string,
  key: string,
): Promise<ScreeningRescoreResult> {
  return call(() =>
    session
      .client({ timeoutMs: LARGE_OPERATION_TIMEOUT_MS })
      .POST("/staff/v1/screening-runs/{run_id}/rescore", {
        body: { title },
        params: {
          path: { run_id: runId },
          header: { "Idempotency-Key": key },
        },
      }),
  );
}

/** Read a stored CV with the current parser, as "Đọc CV" does: the
 * candidate's current revision, then the extraction. The answer is the reading's
 * state; the API reads the PDF before it answers. */
export async function readCv(
  session: MemorySessionState,
  candidateId: string,
  documentId: string,
  signal?: AbortSignal,
): Promise<ExtractionState> {
  const candidate = await call(() =>
    session.client().GET("/staff/v1/candidates/{candidate_id}", {
      params: { path: { candidate_id: candidateId } },
      signal: signal ?? null,
    }),
  );
  const status = await call(() =>
    session
      .client({ timeoutMs: PDF_READING_TIMEOUT_MS })
      .POST(
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction",
        {
          params: {
            path: { candidate_id: candidateId, document_id: documentId },
            query: { revision: candidate.revision },
          },
          signal: signal ?? null,
        },
      ),
  );
  return status.state;
}

/** Queue the AI for an application of the run, on the run's rubric. */
export async function runAi(
  session: MemorySessionState,
  runId: string,
  applicationId: string,
  key: string,
  signal?: AbortSignal,
): Promise<void> {
  await call(() =>
    session
      .client()
      .POST(
        "/staff/v1/screening-runs/{run_id}/items/{application_id}/ai-assessments",
        {
          params: {
            path: { run_id: runId, application_id: applicationId },
            header: { "Idempotency-Key": key },
          },
          signal: signal ?? null,
        },
      ),
  );
}

type BoardRunScope = {
  authority: string;
  keys: Map<string, RetryKey>;
};

/**
 * Retry keys of AI requests from the board, by session authority, run and application.
 * Each key belongs to the job shown on the board when the request was sent.
 */
const boardRunKeys = new WeakMap<MemorySessionState, BoardRunScope>();
const boardKeySubscribers = new WeakSet<MemorySessionState>();

function boardKeyScope(session: MemorySessionState): BoardRunScope | null {
  const authority = staffAuthorityKey(session);
  if (!authority) {
    boardRunKeys.delete(session);
    return null;
  }
  const existing = boardRunKeys.get(session);
  if (existing?.authority === authority) return existing;
  const scope: BoardRunScope = { authority, keys: new Map() };
  boardRunKeys.set(session, scope);
  if (!boardKeySubscribers.has(session)) {
    boardKeySubscribers.add(session);
    session.subscribe(() => {
      const current = boardRunKeys.get(session);
      if (current && current.authority !== staffAuthorityKey(session)) {
        boardRunKeys.delete(session);
      }
    });
  }
  return scope;
}

/**
 * Ask the AI for one row of the board. The board's button and its queue both send this
 * request, so they share its retry key: after an unknown outcome it is resent under the
 * same key while the board still shows the same job (also after leaving the board and
 * coming back). If the board now shows a different job, the next request gets a new key.
 */
export async function runBoardAi(
  session: MemorySessionState,
  runId: string,
  row: Pick<BoardRow, "application_id" | "ai_job">,
  signal?: AbortSignal,
): Promise<void> {
  const scope = boardKeyScope(session);
  const id = JSON.stringify([runId, row.application_id]);
  const retry = scope?.keys.get(id) ?? new RetryKey();
  scope?.keys.set(id, retry);
  const key = retry.for(row.ai_job?.id ?? null);
  const settle = () => {
    retry.settle();
    if (scope && scope.keys.get(id) === retry) {
      scope.keys.delete(id);
      if (scope.keys.size === 0 && boardRunKeys.get(session) === scope) {
        boardRunKeys.delete(session);
      }
    }
  };
  try {
    await runAi(session, runId, row.application_id, key, signal);
    settle();
  } catch (error) {
    if (error instanceof IntakeError && error.refused) settle();
    throw error;
  }
}

/** The largest PDF an upload accepts. */
export async function intakeLimits(
  session: MemorySessionState,
  signal: AbortSignal,
): Promise<number> {
  const limits = await call(() =>
    session.client().GET("/staff/v1/intake/limits", { signal }),
  );
  return limits.max_bytes;
}

/** Read one page of candidate policies and merge it into `previous`. */
export async function candidateMetadata(
  session: MemorySessionState,
  previous: CandidateMetadata | null,
  signal: AbortSignal,
): Promise<CandidateMetadata | null> {
  const after = previous?.next_after ?? null;
  const result = await session.client().GET("/staff/v1/candidates/metadata", {
    params: { query: after === null ? {} : { after } },
    signal,
  });
  if (!result.data) return null;
  const page = result.data;
  if (!previous) return page;
  const incoming = new Set(page.policies.map((item) => item.id));
  return {
    ...page,
    policies: [
      ...previous.policies.filter((item) => !incoming.has(item.id)),
      ...page.policies,
    ],
  };
}

const PREVIEW_BUSY_TRIES = 40;
const PREVIEW_BUSY_WAIT_MS = 1500;

/** Read a dropped PDF in memory for the confirm table, waiting while the PDF slot is busy. */
async function previewPdf(
  session: MemorySessionState,
  file: File,
  signal: AbortSignal,
): Promise<IntakePreview> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await call(() =>
        session.client().POST("/staff/v1/intake/preview", {
          body: "",
          bodySerializer: () => file,
          headers: { "Content-Type": "application/pdf" },
          signal,
        }),
      );
    } catch (error) {
      if (
        !(error instanceof IntakeError) ||
        error.code !== "PDF_UPLOAD_BUSY" ||
        attempt >= PREVIEW_BUSY_TRIES ||
        signal.aborted
      ) {
        throw error;
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, PREVIEW_BUSY_WAIT_MS);
      });
    }
  }
}

function personOf(preview: IntakePreview | null): IntakePerson {
  const first = (kind: "email" | "phone") =>
    preview?.contacts.find((item) => item.kind === kind)?.value ?? "";
  return {
    display_name: preview?.display_name ?? "",
    email: first("email"),
    phone: first("phone"),
  };
}

/** Preview one PDF in memory and build its confirm-table row; null if aborted. */
export async function previewDraftRow(
  session: MemorySessionState,
  file: File,
  maxBytes: number,
  signal: AbortSignal,
): Promise<DraftRow | null> {
  let preview: IntakePreview | null = null;
  let note: string | null = null;
  let blocked = fileProblem(file, maxBytes);
  if (blocked === null) {
    try {
      preview = await previewPdf(session, file, signal);
    } catch (error) {
      if (signal.aborted) return null;
      if (error instanceof IntakeError && refusesFile(error.code))
        blocked = error.message;
      else
        note =
          error instanceof IntakeError
            ? error.message
            : "Chưa đọc được CV để điền sẵn. Hãy nhập thông tin bằng tay.";
    }
  }
  if (signal.aborted) return null;
  return draftRow(crypto.randomUUID(), file, personOf(preview), note, blocked);
}

/** Candidate list pages read per contact before the check gives up. */
const DUPLICATE_PAGES = 20;

/** Active candidates whose email or phone equals one of the row's values. The
 * list search is a substring match in pages, so every page is read and the
 * exact match is checked here; a check that cannot finish fails, never "none". */
export async function findDuplicates(
  session: MemorySessionState,
  person: IntakePerson,
  searchLimit: number,
  signal: AbortSignal,
): Promise<CandidateRecord[]> {
  const found = new Map<string, CandidateRecord>();
  for (const query of searchTerms(person, searchLimit)) {
    const items = await allPages(
      (after: string | null) =>
        call(() =>
          session.client().GET("/staff/v1/candidates", {
            params: {
              query: {
                q: query,
                include_archived: false,
                ...(after === null ? {} : { after }),
              },
            },
            signal,
          }),
        ),
      DUPLICATE_PAGES,
    );
    if (items === null)
      throw new IntakeError(
        "SCREENING_DUPLICATE_CHECK_TOO_BROAD",
        "Quá nhiều ứng viên khớp một phần với liên hệ này để kiểm tra trùng. Nhập email hoặc số điện thoại đầy đủ hơn.",
      );
    for (const item of exactContacts(items as CandidateRecord[], person))
      found.set(item.id, item);
  }
  return [...found.values()];
}

/** Pages of a candidate's stored PDFs read before the upload step gives up. */
const PDF_PAGES = 20;

async function sha256(file: File): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * The orchestrator's ports for one run, bound to the current session: after a
 * sign-out or account change every call stops with an AbortError.
 */
export function intakePorts(
  session: MemorySessionState,
  context: Readonly<{
    runId: string;
    positionId: string;
    /** Shared fields of the batch: source, policies and consent. */
    candidate: Omit<CandidateCreate, "display_name" | "email" | "phone">;
    progressIntervalMs: number;
  }>,
): IntakePorts {
  const ticket = session.ticket();
  const authority = staffAuthorityKey(session);
  const signal = () => {
    if (
      !authority ||
      !session.isCurrent(ticket) ||
      staffAuthorityKey(session) !== authority
    )
      throw new DOMException("SCREENING_SESSION_CHANGED", "AbortError");
    return new AbortController().signal;
  };
  const pdfError = (error: unknown) =>
    error instanceof PdfRequestError
      ? new IntakeError(error.code, error.message, error.refused)
      : error;
  const target = (candidate: CandidateRef) => ({
    candidate_id: candidate.id,
    revision: candidate.revision,
  });
  const extraction = (candidate: CandidateRef, documentId: string) => ({
    path: { candidate_id: candidate.id, document_id: documentId },
    query: { revision: candidate.revision },
  });
  // The intake needs one row's AI jobs only: read that row, not the board.
  const boardRow = async (applicationId: string) =>
    (await getItemState(session, context.runId, applicationId, signal())) ??
    undefined;
  return {
    newKey: () => crypto.randomUUID(),
    now: () => Date.now(),
    async aiReads(applicationId, documentId) {
      const row = await boardRow(applicationId);
      return intakeJob(row)?.source_document_id === documentId;
    },
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    async createCandidate(person, key) {
      const result = await call(() =>
        session.client().POST("/staff/v1/candidates", {
          body: {
            ...context.candidate,
            display_name: person.display_name.trim(),
            email: person.email.trim() || null,
            phone: person.phone.trim() || null,
          },
          params: { header: { "Idempotency-Key": key } },
          signal: signal(),
        }),
      );
      return {
        id: result.candidate.id,
        revision: result.candidate.revision,
        scope: result.candidate.scope_id,
      };
    },
    async createApplication(candidateId, key) {
      const result = await call(() =>
        session.client().POST("/staff/v1/applications", {
          body: { candidate_id: candidateId, position_id: context.positionId },
          params: { header: { "Idempotency-Key": key } },
          signal: signal(),
        }),
      );
      return {
        id: result.application.id,
        scope: result.application.scope_id,
      };
    },
    async reloadCandidate(candidateId) {
      const record = await call(() =>
        session.client().GET("/staff/v1/candidates/{candidate_id}", {
          params: { path: { candidate_id: candidateId } },
          signal: signal(),
        }),
      );
      return {
        id: record.id,
        revision: record.revision,
        scope: record.scope_id,
      };
    },
    async findApplication(candidateId) {
      const page = await call(() =>
        session.client().GET("/staff/v1/applications", {
          params: {
            query: {
              candidate_id: candidateId,
              position_id: context.positionId,
            },
          },
          signal: signal(),
        }),
      );
      const found = page.items[0];
      return found ? { id: found.id, scope: found.scope_id } : null;
    },
    async addItem(applicationId, key) {
      await call(() =>
        session.client().POST("/staff/v1/screening-runs/{run_id}/items", {
          body: { application_id: applicationId },
          params: {
            path: { run_id: context.runId },
            header: { "Idempotency-Key": key },
          },
          signal: signal(),
        }),
      );
    },
    async upload(candidate, file, key) {
      const digest = await sha256(file);
      try {
        const stored = await allPages<PdfRecord, number>(
          (after) =>
            listPdfs(session, target(candidate), signal(), after ?? undefined),
          PDF_PAGES,
        );
        if (stored === null)
          throw new IntakeError(
            "SCREENING_PDF_LIST_TOO_LONG",
            "Ứng viên có quá nhiều CV đã lưu để kiểm tra. Mở hồ sơ ứng viên để xử lý.",
            true,
          );
        const choice = pdfChoice(stored, digest);
        if (choice.kind === "reuse") return choice.documentId;
        const record = await uploadPdf(
          session,
          target(candidate),
          file,
          digest,
          key,
          choice.duplicate,
          signal(),
          context.progressIntervalMs,
          () => {},
        );
        if (!record.document_id)
          throw new IntakeError(
            "PDF_UPLOAD_PENDING",
            "CV chưa sẵn sàng để đọc. Bấm Thử lại sau ít phút.",
          );
        return record.document_id;
      } catch (error) {
        throw pdfError(error);
      }
    },
    async startExtraction(candidate, documentId) {
      const status = await call(() =>
        session
          .client({ timeoutMs: PDF_READING_TIMEOUT_MS })
          .POST(
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction",
            { params: extraction(candidate, documentId), signal: signal() },
          ),
      );
      return status.state;
    },
    async extractionState(candidate, documentId) {
      const status = await call(() =>
        session
          .client()
          .GET(
            "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction",
            { params: extraction(candidate, documentId), signal: signal() },
          ),
      );
      return status.state;
    },
    async requestAi(applicationId, key) {
      // An application of an earlier rubric (a candidate who applied before) is
      // read on its own rubric, as staff score it; every other one through the run.
      const row = await boardRow(applicationId);
      if (row && !row.rubric_matches_run)
        await call(() =>
          session
            .client()
            .POST("/staff/v1/applications/{application_id}/ai-assessments", {
              params: {
                path: { application_id: applicationId },
                header: { "Idempotency-Key": key },
              },
              signal: signal(),
            }),
        );
      else await runAi(session, context.runId, applicationId, key, signal());
    },
  };
}
