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

export class PdfRequestError extends Error {
  readonly code: string;
  readonly refused: boolean;
  constructor(code: string, message: string, refused = false) {
    super(message);
    this.code = code;
    this.refused = refused;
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
    throw new PdfRequestError(error.code, error.message, refused);
  }
  throw new PdfRequestError(
    "PDF_REQUEST_FAILED",
    "Chưa nhận được kết quả. Hãy thử lại.",
    refused,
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
  file: File,
  digest: string,
  operation: string,
  duplicate: boolean,
  signal: AbortSignal,
  progressIntervalMs: number,
  progress: (loaded: number) => void,
) {
  const request = params(target);
  received(
    await session.client().POST(`${base}/uploads`, {
      params: { ...request, header: { "Idempotency-Key": operation } },
      body: {
        file_name: file.name.normalize("NFC"),
        byte_count: file.size,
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
      if (!cancelled() && count > observed && count <= file.size) {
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
          timeoutMs: pdfUploadTimeoutMs(file.size, session.context.timeoutMs),
        })
        .PUT(`${base}/uploads/{operation}/bytes`, {
          params: paramsWithOperation,
          body: "",
          bodySerializer: () => file,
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
