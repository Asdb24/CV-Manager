// Admin erasure of a candidate: the texts and rules of the dialog and the due list. Type imports
// only, so Node can run this file in tests.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import type { MemorySessionState } from "@cv/api-client/session";

export type ErasureDue = components["schemas"]["ErasureDue"];
export type ErasureDueItem = components["schemas"]["ErasureDueItem"];
export type ErasureReceipt = components["schemas"]["ErasureReceipt"];

/** What the admin types to unlock the erase button. */
export const ERASE_CONFIRMATION = "XÓA";

export const ERASE_WARNING =
  "Xóa vĩnh viễn mọi dữ liệu của ứng viên này: thông tin liên hệ, nguồn và đồng ý, mọi hồ sơ ứng tuyển, tệp CV, dữ kiện, phiếu chấm, đề xuất AI, kết quả sàng lọc và kiểm tra công bằng. Không thể hoàn tác. Các tệp CSV đã xuất ra máy trước đó không bị xóa.";

export const DUE_INTRO =
  "Các ứng viên đã hết hạn hoặc đã rút lại đồng ý, hoặc có chính sách đã hết hiệu lực: nhân viên không còn mở được các hồ sơ này. Ứng dụng không tự xóa; quản trị viên xóa vĩnh viễn từng hồ sơ khi không còn cần giữ. Danh sách không hiện tên vì thông tin liên hệ đã bị khóa.";

/** XÓA in any case; XOA too, for a keyboard without Vietnamese input. */
export function confirmationMatches(typed: string): boolean {
  const word = typed.trim().normalize("NFC").toLocaleUpperCase("vi-VN");
  return word === ERASE_CONFIRMATION || word === "XOA";
}

/** A short label for a candidate no longer shown by name. */
export function shortCandidateId(id: string): string {
  return `Hồ sơ #${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export function dueStatusText(item: ErasureDueItem): string {
  if (item.consent_status === "withdrawn") return "Đã rút lại đồng ý";
  if (item.consent_status === "expired") return "Hết hạn đồng ý";
  if (item.consent_status === "policy_not_started")
    return "Chính sách của hồ sơ chưa bắt đầu: kiểm tra ngày giờ của máy trước khi xóa";
  return "Chính sách của hồ sơ đã hết hiệu lực";
}

/** Whether staff can still open the candidate's page, which shows the consent and its history. */
export function dueRecordOpens(item: ErasureDueItem): boolean {
  return (
    item.consent_status === "withdrawn" || item.consent_status === "expired"
  );
}

/** Shown when the server answers that the candidate's data is already gone. */
export const ERASED_BEFORE =
  "Dữ liệu của ứng viên này đã được xóa vĩnh viễn trước đó.";

export function receiptText(receipt: ErasureReceipt): string {
  if (receipt.complete)
    return "Đã xóa vĩnh viễn dữ liệu của ứng viên, kể cả tệp CV trên máy.";
  return "Đã xóa dữ liệu trong cơ sở dữ liệu. Một số tệp CV trên máy chưa xóa xong; ứng dụng sẽ xóa tiếp khi quản trị viên mở lại danh sách hết hạn đồng ý.";
}

export class ErasureRequestError extends Error {
  // A plain field, not a parameter property: Node strips types but does not compile them.
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "ErasureRequestError";
  }
}

export const ERASURE_FAILED =
  "Chưa xóa được dữ liệu. Kiểm tra kết nối rồi thử lại.";

function refusal(error: unknown): ErasureRequestError {
  if (
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  )
    return new ErasureRequestError(error.code, error.message);
  return new ErasureRequestError("ERASURE_REQUEST_FAILED", ERASURE_FAILED);
}

export async function eraseCandidate(
  session: MemorySessionState,
  candidateId: string,
): Promise<ErasureReceipt> {
  const result = await session
    .client()
    .POST("/staff/v1/candidates/{candidate_id}/erasure", {
      params: { path: { candidate_id: candidateId } },
    });
  if (result.data !== undefined && result.response.ok) return result.data;
  throw refusal(result.error);
}

export async function listErasureDue(
  session: MemorySessionState,
  signal?: AbortSignal,
): Promise<ErasureDue> {
  const result = await session
    .client()
    .GET("/staff/v1/erasure/due", { signal: signal ?? null });
  if (result.data !== undefined && result.response.ok) return result.data;
  throw refusal(result.error);
}
