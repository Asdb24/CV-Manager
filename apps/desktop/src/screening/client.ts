import type { components } from "../../../../packages/api-client/src/generated/staff";
import { RetryKey } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  LARGE_OPERATION_TIMEOUT_MS,
  staffAuthorityKey,
} from "@cv/api-client/company";
import type { CandidateMetadata } from "../candidates/client";
import {
  abortableSleep,
  PdfFileUnreadableError,
  readPdfBytes,
} from "../documents/client";
import { PDF_READING_TIMEOUT_MS } from "../documents/timeouts";
import {
  allPages,
  draftRow,
  exactContacts,
  fileProblem,
  searchTerms,
  type DraftRow,
} from "./matching";
import {
  IntakeError,
  refusesFile,
  type ExtractionState,
  type IntakePerson,
} from "./orchestrator";
import { call, getItemState, runAi, type ScreeningItemJobs } from "./request";

export { getItemState, runAi, type ScreeningItemJobs };
export { intakePorts } from "./intake-ports";

export type ScreeningRun = components["schemas"]["ScreeningRun"];
export type ScreeningBoard = components["schemas"]["ScreeningBoard"];
export type BoardRow = components["schemas"]["BoardRow"];
export type ScreeningItemState = components["schemas"]["ScreeningItemState"];
type IntakePreview = components["schemas"]["IntakePreview"];
export type ScreeningRescoreResult =
  components["schemas"]["ScreeningRescoreResult"];
type CandidateRecord = components["schemas"]["CandidateRecord"];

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

/** The candidate's current revision, which the PDF routes ask for. */
export async function candidateRevision(
  session: MemorySessionState,
  candidateId: string,
  signal?: AbortSignal,
): Promise<number> {
  const candidate = await call(() =>
    session.client().GET("/staff/v1/candidates/{candidate_id}", {
      params: { path: { candidate_id: candidateId } },
      signal: signal ?? null,
    }),
  );
  return candidate.revision;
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
  const revision = await candidateRevision(session, candidateId, signal);
  const status = await call(() =>
    session
      .client({ timeoutMs: PDF_READING_TIMEOUT_MS })
      .POST(
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction",
        {
          params: {
            path: { candidate_id: candidateId, document_id: documentId },
            query: { revision },
          },
          signal: signal ?? null,
        },
      ),
  );
  return status.state;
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
        session
          .client({ timeoutMs: PDF_READING_TIMEOUT_MS })
          .POST("/staff/v1/intake/preview", {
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
      await abortableSleep(PREVIEW_BUSY_WAIT_MS, signal);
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
      const bytes = await readPdfBytes(file);
      if (signal.aborted) return null;
      blocked = fileProblem(
        { name: file.name, size: bytes.byteLength },
        maxBytes,
      );
      if (blocked === null) {
        const snapshot = new File([bytes], file.name, {
          type: "application/pdf",
        });
        preview = await previewPdf(session, snapshot, signal);
      }
    } catch (error) {
      if (signal.aborted) return null;
      if (
        error instanceof PdfFileUnreadableError ||
        (error instanceof IntakeError && refusesFile(error.code))
      )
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
        "Quá nhiều ứng viên trùng gần đúng. Nhập đầy đủ email hoặc số điện thoại.",
      );
    for (const item of exactContacts(items as CandidateRecord[], person))
      found.set(item.id, item);
  }
  return [...found.values()];
}
