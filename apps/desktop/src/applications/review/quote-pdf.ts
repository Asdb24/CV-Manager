import type { AiProposalSource } from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  listPdfs,
  type PdfRecord,
  type PdfTarget,
} from "../../documents/client";

/** A CV upload opened in a dialog at a cited page. */
export type QuoteViewer = {
  target: PdfTarget;
  record: PdfRecord;
  page: number;
};

export function viewablePdf(record: PdfRecord): boolean {
  return (
    !record.removed_at &&
    !record.invalidated_at &&
    record.security_state === "not_required"
  );
}

export function missingSourceText(source: AiProposalSource): string {
  return `Không mở được phiên bản ${String(source.version_number)} của CV mà AI đã đọc: tệp đã bị gỡ hoặc không còn được phép mở. Hệ thống không mở phiên bản khác vì số trang của trích dẫn có thể không khớp.`;
}

export const MISSING_UPLOAD =
  "Không mở được bản CV của trích dẫn này: tệp đã bị gỡ hoặc không còn được phép mở.";

/**
 * Finds one upload (`PdfRecord.id`) of the application's candidate. Only that upload is
 * opened: quote pages and offsets belong to it, never to a newer one. Throws when the
 * connection fails or `signal` aborts.
 */
export async function findApplicationPdf(
  session: MemorySessionState,
  applicationId: string,
  documentId: string,
  missing: string,
  signal: AbortSignal,
): Promise<
  | { found: true; target: PdfTarget; record: PdfRecord }
  | { found: false; message: string }
> {
  const applicationResult = await session
    .client()
    .GET("/staff/v1/applications/{application_id}", {
      params: { path: { application_id: applicationId } },
      signal,
    });
  if (!applicationResult.response.ok || !applicationResult.data)
    return {
      found: false,
      message: "Không tìm thấy thông tin hồ sơ để mở tệp PDF.",
    };
  const candidateId = applicationResult.data.candidate_id;
  const candidateResult = await session
    .client()
    .GET("/staff/v1/candidates/{candidate_id}", {
      params: { path: { candidate_id: candidateId } },
      signal,
    });
  if (!candidateResult.response.ok || !candidateResult.data)
    return {
      found: false,
      message: "Không đọc được thông tin ứng viên để mở tệp PDF.",
    };
  const target: PdfTarget = {
    candidate_id: candidateId,
    revision: candidateResult.data.revision,
  };
  let record: PdfRecord | undefined;
  let after: number | undefined;
  do {
    const page = await listPdfs(session, target, signal, after);
    record = page.items.find((item) => item.id === documentId);
    after = page.next_after ?? undefined;
  } while (record === undefined && after !== undefined);
  return record !== undefined && viewablePdf(record)
    ? { found: true, target, record }
    : { found: false, message: missing };
}
