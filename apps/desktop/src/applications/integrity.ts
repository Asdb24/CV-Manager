// CV integrity signals (ig-v1): neutral review hints, never a score. Type imports only, so
// Node can run this file in tests.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import type { MemorySessionState } from "@cv/api-client/session";

export type IntegrityReport = components["schemas"]["IntegrityReport"];
export type IntegritySignal = components["schemas"]["IntegritySignal"];
export type IntegritySummary = components["schemas"]["IntegritySummary"];
export type IntegrityCode = IntegritySignal["code"];

/** What each kind of hint asks staff to look at, in plain words. */
export const INTEGRITY_LABELS: Record<IntegrityCode, string> = {
  HIDDEN_TEXT_PAGE: "Trang chưa đọc được do cách trình bày",
  INSTRUCTION_LINE: "Dòng giống câu ra lệnh cho phần mềm",
  KEYWORD_STUFFING: "Kỹ năng liệt kê hoặc lặp nhiều",
};

export const INTEGRITY_BADGE = "Nên đọc kỹ CV";
export const INTEGRITY_TAB = "Kiểm tra CV";
export const INTEGRITY_NONE = "Không thấy dấu hiệu nào cần xem lại.";
export const INTEGRITY_UNAVAILABLE = "Chưa có kết quả đọc CV hiện tại.";
export const INTEGRITY_NO_EXCERPT =
  "Không hiện trích dẫn vì dòng này có thể chứa thông tin cá nhân.";
export const INTEGRITY_FAILED =
  "Chưa đọc được phần kiểm tra CV. Kiểm tra kết nối rồi bấm Thử lại.";

/** A refresh may keep only a report that shows something; "no result yet" is read again. */
export function keepOnRefresh(report: IntegrityReport): boolean {
  return report.state === "ready";
}

export function integrityLabel(code: IntegrityCode): string {
  return INTEGRITY_LABELS[code];
}

/** The distinct hint labels joined for display, title, or screen readers. */
export function integrityReasons(codes: readonly IntegrityCode[]): string {
  return codes.map(integrityLabel).join("; ");
}

/** "Nên đọc kỹ: {lý do}" for one kind, "Nên đọc kỹ CV ({n} chỗ)" for several. */
export function integrityBadgeText(
  count: number,
  codes: readonly IntegrityCode[],
): string {
  const single = codes.length === 1 ? codes[0] : undefined;
  if (single !== undefined) return `Nên đọc kỹ: ${integrityLabel(single)}`;
  return `${INTEGRITY_BADGE} (${String(count)} chỗ)`;
}

/** The kinds, for a badge's title and accessible name. */
export function integrityTitle(codes: readonly IntegrityCode[]): string {
  return `${INTEGRITY_BADGE}: ${integrityReasons(codes)}`;
}

/** A badge only when there is something to look at: never "0" and never "CV sạch". */
export function showIntegrityBadge(
  summary: Pick<IntegritySummary, "count"> | null | undefined,
): summary is Pick<IntegritySummary, "count"> {
  return !!summary && summary.count > 0;
}

/** Why staff must open this CV themselves before its proposal may be applied: it has hints
 * to look at, or it has not been read by the current reader yet. Null when neither. */
export function closeReadingReason(report: IntegrityReport): string | null {
  if (report.state !== "ready") return INTEGRITY_UNAVAILABLE;
  return report.items.length > 0
    ? `${INTEGRITY_BADGE}: ${integrityReasons(reportCodes(report))}. Hãy mở hồ sơ để chấm.`
    : null;
}

/** The kinds in a report, distinct and in a fixed order. */
export function reportCodes(report: IntegrityReport): IntegrityCode[] {
  return Array.from(new Set(report.items.map((item) => item.code))).sort();
}

/** The tab's note about which CV the hints belong to; null when it is the CV on view. */
export function documentNote(
  report: IntegrityReport,
  shownDocumentId: string | null,
): string | null {
  if (
    report.state !== "ready" ||
    report.document_id === null ||
    shownDocumentId === null ||
    report.document_id === shownDocumentId
  )
    return null;
  return `Kết quả này thuộc CV bản ${String(report.version_number ?? "?")}, khác bản đang xem.`;
}

export class IntegrityRequestError extends Error {
  // A plain field, not a parameter property: Node strips types but does not compile them.
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
    this.name = "IntegrityRequestError";
  }
}

/** The hints of the application's current CV, with excerpts. */
export async function getIntegrityReport(
  session: MemorySessionState,
  applicationId: string,
  signal?: AbortSignal,
): Promise<IntegrityReport> {
  const result = await session
    .client()
    .GET("/staff/v1/applications/{application_id}/integrity", {
      params: { path: { application_id: applicationId } },
      signal: signal ?? null,
    });
  if (result.data !== undefined && result.response.ok) return result.data;
  const error: unknown = result.error;
  if (
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  )
    throw new IntegrityRequestError(
      error.code,
      error.message,
      result.response.status,
    );
  throw new IntegrityRequestError(
    "INTEGRITY_REQUEST_FAILED",
    INTEGRITY_FAILED,
    result.response.status,
  );
}
