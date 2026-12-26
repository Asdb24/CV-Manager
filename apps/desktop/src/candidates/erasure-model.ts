// Admin erasure of a candidate: the texts and rules of the dialog and the due list.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  DELETE_CONFIRMATION,
  DELETE_FAILED,
  outcomeOf,
  type DeleteOutcome,
  type DeleteTarget,
} from "../deletion/run";

export type ErasureDue = components["schemas"]["ErasureDue"];
export type ErasureDueItem = components["schemas"]["ErasureDueItem"];
export type ErasureReceipt = components["schemas"]["ErasureReceipt"];

/** What the admin types to unlock the erase button. */
export const ERASE_CONFIRMATION = DELETE_CONFIRMATION;

export const ERASE_WARNING =
  "Xóa vĩnh viễn mọi dữ liệu của ứng viên này: thông tin liên hệ, nguồn và đồng ý, mọi hồ sơ ứng tuyển, tệp CV, thông tin trong CV, phiếu chấm, đề xuất AI, kết quả sàng lọc và kiểm tra công bằng. Không thể hoàn tác. Các tệp CSV đã xuất ra máy trước đó không bị xóa.";

export function multiEraseWarning(count: number): string {
  return `Xóa vĩnh viễn mọi dữ liệu của ${String(count)} người đã chọn ở mọi công ty: thông tin liên hệ, tệp CV, hồ sơ ứng tuyển, điểm và kết quả AI. Không thể hoàn tác. Các tệp CSV đã xuất ra máy trước đó không bị xóa.`;
}

export const DUE_INTRO =
  "Các ứng viên đã hết hạn hoặc đã rút lại đồng ý, hoặc có chính sách đã hết hiệu lực: nội dung hồ sơ đang bị khóa. Hồ sơ chỉ hết hạn đồng ý mở lại được khi ứng viên đồng ý tiếp và nhân viên bấm Gia hạn đồng ý trong hồ sơ. Ứng dụng không tự xóa; quản trị viên xóa vĩnh viễn từng hồ sơ khi không còn cần giữ. Danh sách không hiện tên vì thông tin liên hệ đã bị khóa.";

/** The word with the tone mark in either usual place, or without marks. */
const ACCEPTED_CONFIRMATIONS = new Set([ERASE_CONFIRMATION, "XOÁ", "XOA"]);

export function confirmationMatches(typed: string): boolean {
  return ACCEPTED_CONFIRMATIONS.has(
    typed.trim().normalize("NFC").toLocaleUpperCase("vi-VN"),
  );
}

/** A short label for a candidate no longer shown by name. */
export function shortCandidateId(id: string): string {
  return `Hồ sơ #${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export function candidateTarget(item: {
  id: string;
  display_name?: string | null | undefined;
  revision: number;
}): DeleteTarget {
  return {
    id: item.id,
    label: item.display_name ?? shortCandidateId(item.id),
    revision: item.revision,
  };
}

export function dueStatusText(item: ErasureDueItem): string {
  if (item.consent_status === "withdrawn") return "Đã rút lại đồng ý";
  if (item.consent_status === "expired") return "Hết hạn đồng ý";
  if (item.consent_status === "policy_not_started")
    return "Chính sách của hồ sơ chưa bắt đầu: kiểm tra ngày giờ của máy trước khi xóa";
  return "Chính sách của hồ sơ đã hết hiệu lực";
}

export class ErasureRequestError extends Error {
  // Plain fields, not parameter properties: Node strips types but does not compile them.
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = "ErasureRequestError";
  }
}

function refusal(status: number, error: unknown): ErasureRequestError {
  if (
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  )
    return new ErasureRequestError(status, error.code, error.message);
  return new ErasureRequestError(
    status,
    "ERASURE_REQUEST_FAILED",
    DELETE_FAILED,
  );
}

export async function eraseCandidate(
  session: MemorySessionState,
  candidateId: string,
  expectedRevision: number,
  onlyInCompanies?: readonly string[],
): Promise<ErasureReceipt> {
  const result = await session
    .client()
    .POST("/staff/v1/candidates/{candidate_id}/erasure", {
      params: { path: { candidate_id: candidateId } },
      body: {
        expected_revision: expectedRevision,
        ...(onlyInCompanies && { only_in_companies: [...onlyInCompanies] }),
      },
    });
  if (result.data !== undefined && result.response.ok) return result.data;
  throw refusal(result.response.status, result.error);
}

/**
 * Erases one candidate. Given `onlyInCompanies`, the companies being deleted, the server keeps
 * the candidate when they applied to any other company.
 */
export async function removeCandidate(
  session: MemorySessionState,
  target: DeleteTarget,
  onlyInCompanies?: readonly string[],
  retried = false,
): Promise<DeleteOutcome> {
  if (target.revision === undefined)
    return { kind: "interrupted", reason: DELETE_FAILED };
  try {
    const receipt = await eraseCandidate(
      session,
      target.id,
      target.revision,
      onlyInCompanies,
    );
    return { kind: "deleted", filesPending: !receipt.complete };
  } catch (error) {
    if (error instanceof ErasureRequestError) {
      if (error.status === 404 && retried) {
        try {
          const due = await listErasureDue(session);
          return { kind: "deleted", filesPending: due.files_pending > 0 };
        } catch {
          return { kind: "deleted", filesPending: true };
        }
      }
      return outcomeOf(
        {
          status: error.status,
          code: error.code,
          message: error.message,
        },
        "candidate",
      );
    }
    return outcomeOf(
      {
        status: 0,
        code: "CONNECTION_LOST",
        message: DELETE_FAILED,
      },
      "candidate",
    );
  }
}

export async function listErasureDue(
  session: MemorySessionState,
  signal?: AbortSignal,
): Promise<ErasureDue> {
  const result = await session
    .client()
    .GET("/staff/v1/erasure/due", { signal: signal ?? null });
  if (result.data !== undefined && result.response.ok) return result.data;
  throw refusal(result.response.status, result.error);
}
