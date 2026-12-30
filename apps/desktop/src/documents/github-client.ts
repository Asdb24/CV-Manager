import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import type { PdfTarget } from "./client";
import * as gh from "./github-model";
import { PDF_READING_TIMEOUT_MS } from "./timeouts";

export type GithubDoc = { target: PdfTarget; documentId: string };
type Result<T> = { data?: T; error?: unknown; response: Response };

export class GithubRequestError extends Error {
  // Plain fields, not parameter properties: Node strips types in tests.
  readonly code: string;
  readonly refused: boolean;
  constructor(code: string, message: string, refused = false) {
    super(message);
    this.code = code;
    this.refused = refused;
    this.name = "GithubRequestError";
  }
}

function received<T>(result: Result<T>, code: string, fallback: string): T {
  if (result.data !== undefined && result.response.ok) return result.data;
  const { status } = result.response;
  const refused = status >= 400 && !outcomeUnknown(status);
  const err = result.error as { code?: unknown; message?: unknown } | undefined;
  if (
    typeof err?.code === "string" &&
    typeof err.message === "string" &&
    err.message.length > 0
  )
    throw new GithubRequestError(err.code, err.message, refused);
  throw new GithubRequestError(code, fallback, refused);
}

const BASE =
  "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/github" as const;
const docParams = ({ target, documentId }: GithubDoc) => ({
  path: { candidate_id: target.candidate_id, document_id: documentId },
  query: { revision: target.revision },
});

export async function readCandidateGithub(
  session: MemorySessionState,
  doc: GithubDoc,
  account: string,
  signal?: AbortSignal,
  applicationId?: string | null,
): Promise<gh.GithubReport> {
  const client = session.client({ timeoutMs: PDF_READING_TIMEOUT_MS });
  const body = applicationId
    ? { account, application_id: applicationId }
    : { account };
  const res = await client.POST(BASE, {
    params: docParams(doc),
    body,
    signal: signal ?? null,
  });
  return received(res, "GITHUB_REQUEST_FAILED", gh.TEXT.fetchFailed);
}

export async function getGithubSummary(
  session: MemorySessionState,
  doc: GithubDoc,
  summaryId: string,
  signal?: AbortSignal,
): Promise<gh.GithubSummaryState> {
  const base = docParams(doc);
  const res = await session.client().GET(`${BASE}/summaries/{summary_id}`, {
    params: { ...base, path: { ...base.path, summary_id: summaryId } },
    signal: signal ?? null,
  });
  return received(res, "GITHUB_SUMMARY_REQUEST_FAILED", gh.TEXT.summaryFailed);
}

export async function cancelGithubSummary(
  session: MemorySessionState,
  doc: GithubDoc,
  summaryId: string,
): Promise<void> {
  const base = docParams(doc);
  try {
    // Skip DELETE after logout/expiry so a stray 401 cannot clear a new login.
    if (!session.identity()) return;
    await session.client().DELETE(`${BASE}/summaries/{summary_id}`, {
      params: { ...base, path: { ...base.path, summary_id: summaryId } },
    });
  } catch {
    // Best-effort cleanup when a panel closes; ignore cancel errors silently.
  }
}
