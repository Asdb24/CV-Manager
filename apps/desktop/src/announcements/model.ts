import type { components } from "../../../../packages/api-client/src/generated/staff";
import {
  newIdempotencyKey,
  validateMultilineText,
  validateSingleLineText,
  type TextValidationResult,
} from "../support/model";

export type AnnouncementRecord = components["schemas"]["AnnouncementRecord"];
export type AnnouncementList = components["schemas"]["AnnouncementList"];
export type AnnouncementCursor = components["schemas"]["AnnouncementCursor"];
export type AnnouncementResult = components["schemas"]["AnnouncementResult"];
export type AnnouncementDeletion =
  components["schemas"]["AnnouncementDeletion"];
export type AnnouncementReceipt = components["schemas"]["AnnouncementReceipt"];
export type AnnouncementReceipts =
  components["schemas"]["AnnouncementReceipts"];

export const ANNOUNCEMENT_TITLE_MAX_CHARS = 160;
export const ANNOUNCEMENT_BODY_MAX_CHARS = 4000;
export const ANNOUNCEMENT_DEFAULT_PAGE = 50;

export function validateAnnouncementTitle(raw: string): TextValidationResult {
  return validateSingleLineText(raw, ANNOUNCEMENT_TITLE_MAX_CHARS, {
    empty: "Vui lòng nhập tiêu đề thông báo.",
    tooLong: "Tiêu đề thông báo không được vượt quá 160 ký tự.",
    forbidden:
      "Tiêu đề thông báo phải trên một dòng và không chứa ký tự ẩn hoặc emoji ghép.",
  });
}

export function validateAnnouncementBody(raw: string): TextValidationResult {
  return validateMultilineText(raw, ANNOUNCEMENT_BODY_MAX_CHARS, {
    empty: "Vui lòng nhập nội dung thông báo.",
    tooLong: "Nội dung thông báo không được vượt quá 4.000 ký tự.",
    forbidden:
      "Nội dung thông báo có ký tự không gửi được (một số emoji ghép hoặc ký tự ẩn).",
  });
}

export type PendingPublish = Readonly<{
  key: string;
  title: string;
  body: string;
}>;

export function resolvePublishOperation(
  current: PendingPublish | null,
  title: string,
  body: string,
  makeKey: () => string = newIdempotencyKey,
): PendingPublish {
  if (current && current.title === title && current.body === body)
    return current;
  return { key: makeKey(), title, body };
}

export function mergeAnnouncements(
  current: readonly AnnouncementRecord[],
  incoming: readonly AnnouncementRecord[],
): AnnouncementRecord[] {
  const byId = new Map<string, AnnouncementRecord>();
  for (const item of current) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()];
}

export function prependFreshAnnouncements(
  fresh: readonly AnnouncementRecord[],
  existing: readonly AnnouncementRecord[],
): AnnouncementRecord[] {
  const byId = new Map<string, AnnouncementRecord>();
  for (const item of fresh) byId.set(item.id, item);
  for (const item of existing) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()];
}

// An ISO time split into whole seconds since the epoch and its fraction
// written to nanoseconds, so two times in the same millisecond still order
// by their microseconds as the server orders them. Null when unreadable.
function timeKey(value: string): readonly [number, string] | null {
  const match = /^(.*?:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/i.exec(value);
  const [, whole, fraction, zone] = match ?? [];
  if (whole === undefined || zone === undefined) return null;
  const seconds = Date.parse(whole + zone);
  if (!Number.isFinite(seconds)) return null;
  return [seconds, (fraction ?? "").padEnd(9, "0").slice(0, 9)];
}

export function isStrictlyOlderAnnouncement(
  item: AnnouncementRecord,
  cutoff: AnnouncementRecord,
): boolean {
  const itemKey = timeKey(item.created_at);
  const cutoffKey = timeKey(cutoff.created_at);
  if (itemKey && cutoffKey) {
    if (itemKey[0] !== cutoffKey[0]) return itemKey[0] < cutoffKey[0];
    if (itemKey[1] !== cutoffKey[1]) return itemKey[1] < cutoffKey[1];
  } else if (item.created_at !== cutoff.created_at) {
    return item.created_at < cutoff.created_at;
  }
  return item.id.toLowerCase() < cutoff.id.toLowerCase();
}

// True when the fresh first page shares an item with the list shown, so
// the items past it join on without a gap. A page that shares none may have
// left newer items unread between itself and the shown history.
export function announcementPageOverlaps(
  freshPage: readonly AnnouncementRecord[],
  existing: readonly AnnouncementRecord[],
): boolean {
  const shown = new Set(existing.map((item) => item.id));
  return freshPage.some((item) => shown.has(item.id));
}

export function reconcileFirstAnnouncementPage(
  freshPage: readonly AnnouncementRecord[],
  existing: readonly AnnouncementRecord[],
  hasMore: boolean,
): AnnouncementRecord[] {
  const tail = freshPage.at(-1);
  if (!hasMore || !tail) return [...freshPage];
  const seen = new Set<string>();
  const result: AnnouncementRecord[] = [];
  for (const item of freshPage) {
    seen.add(item.id);
    result.push(item);
  }
  for (const item of existing) {
    if (!seen.has(item.id) && isStrictlyOlderAnnouncement(item, tail)) {
      seen.add(item.id);
      result.push(item);
    }
  }
  return result;
}

export function classifyAnnouncementError(
  status: number,
  code: string | null,
): Readonly<{
  kind:
    | "deleted_retry"
    | "session_lost"
    | "forbidden"
    | "conflict"
    | "validation"
    | "rate_limit"
    | "retryable";
  clearIdempotencyKey: boolean;
  message: string;
}> {
  if (status === 404 && code === "ANNOUNCEMENT_NOT_FOUND") {
    return {
      kind: "deleted_retry",
      clearIdempotencyKey: true,
      message:
        "Thông báo này đã bị xóa, bấm Đăng thông báo để gửi lại như thông báo mới.",
    };
  }
  if (status === 401) {
    return {
      kind: "session_lost",
      clearIdempotencyKey: false,
      message: "Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.",
    };
  }
  if (status === 403) {
    return {
      kind: "forbidden",
      clearIdempotencyKey: true,
      message: "Bạn không còn quyền thực hiện thao tác này.",
    };
  }
  if (status === 409) {
    return {
      kind: "conflict",
      clearIdempotencyKey: true,
      message:
        "Thông báo vừa được đăng với nội dung khác. Kiểm tra lại rồi bấm Đăng thông báo.",
    };
  }
  if (status === 404 || status === 422) {
    return {
      kind: "validation",
      clearIdempotencyKey: true,
      message: "Thông báo không hợp lệ hoặc không còn tồn tại.",
    };
  }
  if (status === 429) {
    return {
      kind: "rate_limit",
      clearIdempotencyKey: false,
      message: "Bạn thao tác hơi nhanh. Vui lòng đợi một lát rồi thử lại.",
    };
  }
  return {
    kind: "retryable",
    clearIdempotencyKey: false,
    message:
      "Chưa thực hiện được do mất kết nối tạm thời. Nội dung được giữ nguyên để thử lại.",
  };
}

export type AnnouncementFocusTarget =
  | Readonly<{ kind: "announcement"; id: string }>
  | Readonly<{ kind: "heading" }>;

export function nextFocusTargetAfterAnnouncementRemoval(
  beforeItems: readonly AnnouncementRecord[],
  removedId: string,
): AnnouncementFocusTarget {
  const index = beforeItems.findIndex((item) => item.id === removedId);
  const remaining = beforeItems.filter((item) => item.id !== removedId);
  if (index < 0 || remaining.length === 0) return { kind: "heading" };
  const next = remaining[index] ?? remaining[index - 1];
  return next ? { kind: "announcement", id: next.id } : { kind: "heading" };
}
