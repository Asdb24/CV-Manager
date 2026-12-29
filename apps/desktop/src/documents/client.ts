import type { components } from "../../../../packages/api-client/src/generated/staff";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import { PDF_READING_TIMEOUT_MS, pdfUploadTimeoutMs } from "./timeouts";

export type PdfRecord = components["schemas"]["PdfRecord"];
export type PdfTarget = { candidate_id: string; revision: number };

export function viewablePdf(record: PdfRecord): boolean {
  return (
    !record.removed_at &&
    !record.invalidated_at &&
    record.security_state === "not_required"
  );
}

type Result<T> = { data?: T; error?: unknown; response: Response };

export const PDF_FILE_UNREADABLE_MESSAGE =
  "Không đọc được tệp trên máy. Tệp có thể đã bị xóa hoặc đổi, hãy chọn lại.";

export class PdfFileUnreadableError extends Error {
  constructor(message = PDF_FILE_UNREADABLE_MESSAGE) {
    super(message);
    this.name = "PdfFileUnreadableError";
  }
}

export async function readPdfBytes(file: File): Promise<ArrayBuffer> {
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
    throw new PdfFileUnreadableError();
  }
  if (bytes.byteLength === 0) throw new PdfFileUnreadableError();
  return bytes;
}

export type LocalPdf = Readonly<{
  name: string;
  bytes: ArrayBuffer;
  digest: string;
}>;

export async function readLocalPdf(
  file: File,
  check: () => void,
): Promise<LocalPdf> {
  check();
  const bytes = await readPdfBytes(file);
  check();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  check();
  const digest = Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return { name: file.name, bytes, digest };
}

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const aborted = () =>
      signal.reason instanceof Error
        ? signal.reason
        : new DOMException("Aborted", "AbortError");
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class PdfRequestError extends Error {
  readonly code: string;
  readonly refused: boolean;
  readonly status: number;
  constructor(code: string, message: string, refused = false, status = 0) {
    super(message);
    this.code = code;
    this.refused = refused;
    this.status = status;
    this.name = "PdfRequestError";
  }
}

function received<T>(result: Result<T>): T {
  if (result.data !== undefined && result.response.ok) return result.data;
  const status = result.response.status;
  const refused = status >= 400 && !outcomeUnknown(status);
  const error = result.error;
  if (
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    throw new PdfRequestError(error.code, error.message, refused, status);
  }
  throw new PdfRequestError(
    "PDF_REQUEST_FAILED",
    "Chưa nhận được kết quả. Hãy thử lại.",
    refused,
    status,
  );
}

const base = "/staff/v1/candidates/{candidate_id}/pdfs" as const;
const params = ({ candidate_id, revision }: PdfTarget) => ({
  path: { candidate_id },
  query: { revision },
});

export async function pdfLimits(
  session: MemorySessionState,
  target: PdfTarget,
  signal: AbortSignal,
) {
  return received(
    await session
      .client()
      .GET(`${base}/limits`, { params: params(target), signal }),
  );
}

export async function listPdfs(
  session: MemorySessionState,
  target: PdfTarget,
  signal: AbortSignal,
  after?: number,
) {
  const request = params(target);
  return received(
    await session.client().GET(base, {
      params: { ...request, query: { ...request.query, after: after ?? null } },
      signal,
    }),
  );
}

export async function getPdf(
  session: MemorySessionState,
  target: PdfTarget,
  document: string,
  signal: AbortSignal,
) {
  const request = params(target);
  const result = await session.client().GET(`${base}/{document_id}/content`, {
    params: { ...request, path: { ...request.path, document_id: document } },
    parseAs: "arrayBuffer",
    signal,
  });
  if (
    result.response.headers.get("content-type") !== "application/pdf" &&
    result.response.ok
  ) {
    throw new PdfRequestError(
      "PDF_RESPONSE_INVALID",
      "Máy chủ không trả về tài liệu PDF.",
    );
  }
  return received(result);
}

export async function changePdf(
  session: MemorySessionState,
  target: PdfTarget,
  record: PdfRecord,
  action: "remove" | "restore",
  signal: AbortSignal,
) {
  const request = params(target);
  return received(
    await session.client().POST(`${base}/{document_id}/${action}`, {
      params: { ...request, path: { ...request.path, document_id: record.id } },
      body: { document_revision: record.revision },
      signal,
    }),
  );
}

export async function uploadPdf(
  session: MemorySessionState,
  target: PdfTarget,
  content: Readonly<{ name: string; bytes: ArrayBuffer }>,
  digest: string,
  operation: string,
  duplicate: boolean,
  signal: AbortSignal,
  progressIntervalMs: number,
  progress: (loaded: number) => void,
) {
  const request = params(target);
  const size = content.bytes.byteLength;
  received(
    await session.client().POST(`${base}/uploads`, {
      params: { ...request, header: { "Idempotency-Key": operation } },
      body: {
        file_name: content.name.normalize("NFC"),
        byte_count: size,
        content_digest: digest,
        allow_duplicate: duplicate,
      },
      signal,
    }),
  );
  const paramsWithOperation = {
    ...request,
    path: { ...request.path, operation },
  };
  const polling = new AbortController();
  const pollSignal = AbortSignal.any([signal, polling.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let observed = 0;
  const cancelled = () => pollSignal.aborted;
  const poll = async () => {
    if (cancelled()) return;
    try {
      const result = await session
        .client()
        .GET(`${base}/uploads/{operation}/progress`, {
          params: paramsWithOperation,
          signal: pollSignal,
        });
      const count = result.data?.received_bytes ?? 0;
      if (!cancelled() && count > observed && count <= size) {
        observed = count;
        progress(count);
      }
    } catch {
      // The byte request remains the source of success and failure.
    }
    if (!cancelled()) timer = setTimeout(() => void poll(), progressIntervalMs);
  };
  timer = setTimeout(() => void poll(), progressIntervalMs);
  try {
    return received(
      await session
        .client({
          timeoutMs: pdfUploadTimeoutMs(size, session.context.timeoutMs),
        })
        .PUT(`${base}/uploads/{operation}/bytes`, {
          params: paramsWithOperation,
          body: "",
          bodySerializer: () =>
            new Blob([content.bytes], { type: "application/pdf" }),
          headers: { "Content-Type": "application/pdf" },
          signal,
        }),
    );
  } finally {
    polling.abort();
    clearTimeout(timer);
  }
}

export type PdfReadingState =
  components["schemas"]["ExtractionStatus"]["state"];
export type FactList = components["schemas"]["FactList"];
export type FactView = components["schemas"]["FactView"];
export type FactReviewWrite = components["schemas"]["FactReviewWrite"];
export type CvLinksReport = components["schemas"]["CvLinksReport"];
export type CvLinkItem = components["schemas"]["CvLinkItem"];

const extraction = `${base}/{document_id}/extraction` as const;
const documentParams = (target: PdfTarget, document_id: string) => ({
  path: { candidate_id: target.candidate_id, document_id },
  query: { revision: target.revision },
});

/** Current parser reading state for one stored CV. */
export async function pdfReadingState(
  session: MemorySessionState,
  target: PdfTarget,
  documentId: string,
  signal?: AbortSignal,
): Promise<PdfReadingState> {
  const status = received(
    await session.client().GET(extraction, {
      params: documentParams(target, documentId),
      signal: signal ?? null,
    }),
  );
  return status.state;
}

/** Facts of the current extraction; FACT_EXTRACTION_REQUIRED until one ran. */
export async function pdfFacts(
  session: MemorySessionState,
  target: PdfTarget,
  documentId: string,
  signal?: AbortSignal,
): Promise<FactList> {
  return received(
    await session.client().GET(`${extraction}/facts`, {
      params: documentParams(target, documentId),
      signal: signal ?? null,
    }),
  );
}

/** Web links found in one stored CV (rule-based, never sent to AI). */
export async function pdfLinks(
  session: MemorySessionState,
  target: PdfTarget,
  documentId: string,
  signal?: AbortSignal,
): Promise<CvLinksReport> {
  return received(
    await session
      .client({ timeoutMs: PDF_READING_TIMEOUT_MS })
      .GET(`${base}/{document_id}/links`, {
        params: documentParams(target, documentId),
        signal: signal ?? null,
      }),
  );
}

export async function runPdfExtraction(
  session: MemorySessionState,
  target: PdfTarget,
  documentId: string,
  signal?: AbortSignal,
) {
  return received(
    await session
      .client({ timeoutMs: PDF_READING_TIMEOUT_MS })
      .POST(extraction, {
        params: documentParams(target, documentId),
        signal: signal ?? null,
      }),
  );
}

/** Reuse `key` only to resend a review whose outcome is unknown. */
export async function reviewPdfFact(
  session: MemorySessionState,
  target: PdfTarget,
  documentId: string,
  item: number,
  key: string,
  body: FactReviewWrite,
) {
  return received(
    await session.client().POST(`${extraction}/facts/{item}`, {
      params: {
        path: {
          candidate_id: target.candidate_id,
          document_id: documentId,
          item,
        },
        query: { revision: target.revision },
        header: { "Idempotency-Key": key },
      },
      body,
    }),
  );
}

export const CONFIRM_FACT_BODY: FactReviewWrite = {
  expected_revision: 0,
  decision: "confirmed",
  value: null,
  note: null,
};

/**
 * Sequentially confirms every unreviewed fact (`history.length === 0`) in `facts`,
 * leaving already-reviewed facts (confirmed, corrected, or rejected) untouched.
 */
export async function confirmUnreviewedFacts(
  session: MemorySessionState,
  target: PdfTarget,
  documentId: string,
  facts: readonly FactView[],
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  const pending = facts.filter((fact) => fact.history.length === 0);
  let done = 0;
  for (const fact of pending) {
    await reviewPdfFact(
      session,
      target,
      documentId,
      fact.item,
      crypto.randomUUID(),
      CONFIRM_FACT_BODY,
    );
    done += 1;
    onProgress?.(done, pending.length);
  }
  return done;
}
