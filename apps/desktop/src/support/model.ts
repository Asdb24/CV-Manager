import type { components } from "../../../../packages/api-client/src/generated/staff";
import { reviewHash } from "../applications/review-route";

export type StaffAccess = components["schemas"]["StaffAccess"];
export type StaffRecord = components["schemas"]["StaffRecord"];
export type SupportThreadSummary =
  components["schemas"]["SupportThreadSummary"];
export type SupportThreadList = components["schemas"]["SupportThreadList"];
export type SupportMessageRecord =
  components["schemas"]["SupportMessageRecord"];
export type SupportMessagePage = components["schemas"]["SupportMessagePage"];
export type SupportMessageSent = components["schemas"]["SupportMessageSent"];
export type SupportReadState = components["schemas"]["SupportReadState"];
export type SupportDeletion = components["schemas"]["SupportDeletion"];
export type SupportUnread = components["schemas"]["SupportUnread"];
export type SupportMessageReference = SupportMessageRecord["reference"];
export type LoadStatus = "idle" | "loading" | "ready" | "error";
export type SupportThreadActivityStatus = "active" | "inactive" | "unknown";

export function resolveSupportThreadActivityStatus(
  args: Readonly<{
    canManage: boolean;
    activeThreadId: string | null;
    activeSummary: Pick<SupportThreadSummary, "active"> | null;
    threadsStatus: LoadStatus;
    messagesStatus: LoadStatus;
  }>,
): SupportThreadActivityStatus {
  if (!args.canManage) return "active";
  if (args.activeSummary) {
    return args.activeSummary.active ? "active" : "inactive";
  }
  if (
    args.activeThreadId !== null &&
    args.threadsStatus === "ready" &&
    args.messagesStatus === "ready"
  ) {
    return "active";
  }
  return "unknown";
}

export const SUPPORT_BODY_MAX_CHARS = 2000;
export const SUPPORT_DEFAULT_PAGE = 50;
const FORBIDDEN_UNICODE = /[\p{Cc}\p{Cf}\p{Cs}]/u;

export type TextValidationResult =
  | Readonly<{ ok: true; text: string; length: number }>
  | Readonly<{
      ok: false;
      reason: "empty" | "too_long" | "forbidden_char";
      length: number;
      message: string;
    }>;

/** Centralized display-name formatter (single swap point when PR-A4 adds display_name). */
export function senderDisplayName(loginName: string): string {
  const trimmed = loginName.trim();
  return trimmed.length > 0 ? trimmed : "Tài khoản chưa đặt tên";
}

export function codePointLength(value: string): number {
  let count = 0;
  for (const ch of value) if (ch.length > 0) count += 1;
  return count;
}

export function containsForbiddenUnicode(
  value: string,
  allowNewlineTab: boolean,
): boolean {
  for (const ch of value) {
    if (!FORBIDDEN_UNICODE.test(ch)) continue;
    if (allowNewlineTab && (ch === "\n" || ch === "\t")) continue;
    return true;
  }
  return false;
}

function validateNormalizedText(
  normalized: string,
  maxChars: number,
  allowNewlineTab: boolean,
  messages: Readonly<{ empty: string; tooLong: string; forbidden: string }>,
): TextValidationResult {
  const length = codePointLength(normalized);
  if (length === 0)
    return { ok: false, reason: "empty", length: 0, message: messages.empty };
  if (length > maxChars)
    return { ok: false, reason: "too_long", length, message: messages.tooLong };
  if (containsForbiddenUnicode(normalized, allowNewlineTab)) {
    return {
      ok: false,
      reason: "forbidden_char",
      length,
      message: messages.forbidden,
    };
  }
  return { ok: true, text: normalized, length };
}

const PYTHON_EDGE_WHITESPACE =
  /^[\s\u001C-\u001F\u0085]+|[\s\u001C-\u001F\u0085]+$/gu;

export function trimPythonWhitespace(value: string): string {
  return value.replace(PYTHON_EDGE_WHITESPACE, "");
}

export function validateMultilineText(
  raw: string,
  maxChars: number,
  messages: Readonly<{ empty: string; tooLong: string; forbidden: string }>,
): TextValidationResult {
  return validateNormalizedText(
    trimPythonWhitespace(raw.replace(/\r\n/gu, "\n").normalize("NFC")),
    maxChars,
    true,
    messages,
  );
}

export function validateSingleLineText(
  raw: string,
  maxChars: number,
  messages: Readonly<{ empty: string; tooLong: string; forbidden: string }>,
): TextValidationResult {
  return validateNormalizedText(
    trimPythonWhitespace(raw.normalize("NFC")),
    maxChars,
    false,
    messages,
  );
}

export function validateChatBody(raw: string): TextValidationResult {
  return validateMultilineText(raw, SUPPORT_BODY_MAX_CHARS, {
    empty: "Vui lòng nhập nội dung tin nhắn.",
    tooLong: "Tin nhắn không được vượt quá 2.000 ký tự.",
    forbidden:
      "Tin nhắn có ký tự không gửi được (một số emoji ghép hoặc ký tự ẩn).",
  });
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export type PendingSendOperation = Readonly<{
  key: string;
  staffUserId: string;
  normalizedBody: string;
}>;

/** Reuses Idempotency-Key for identical retries; allocates a new key if target or text changes. */
export function resolveSendOperation(
  current: PendingSendOperation | null,
  staffUserId: string,
  normalizedBody: string,
  makeKey: () => string = newIdempotencyKey,
): PendingSendOperation {
  if (
    current &&
    current.staffUserId === staffUserId &&
    current.normalizedBody === normalizedBody
  ) {
    return current;
  }
  return { key: makeKey(), staffUserId, normalizedBody };
}

export function sortAndDedupeMessages(
  messages: readonly SupportMessageRecord[],
): SupportMessageRecord[] {
  const byId = new Map<string, SupportMessageRecord>();
  for (const item of messages) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

export function mergeOlderMessages(
  current: readonly SupportMessageRecord[],
  older: readonly SupportMessageRecord[],
): SupportMessageRecord[] {
  return sortAndDedupeMessages([...older, ...current]);
}

/**
 * `historyMaxSeq` is the highest seq of the history read without a break. A
 * sent message appended past unloaded messages sits above that break, so
 * the caller passes the seq shown before the send instead of letting the
 * appended message stand for continuous history.
 */
export function hasNonContiguousLatestGap(
  current: readonly SupportMessageRecord[],
  latestSorted: readonly SupportMessageRecord[],
  hasMore: boolean,
  historyMaxSeq: number = highestSeq(current),
): boolean {
  const firstLatest = latestSorted[0];
  if (!hasMore || !firstLatest) return false;
  return firstLatest.seq > historyMaxSeq + 1;
}

export function reconcileLatestMessages(
  current: readonly SupportMessageRecord[],
  latestPage: Readonly<{
    items: readonly SupportMessageRecord[];
    has_more: boolean;
  }>,
  options?: Readonly<{
    trimOlderHead?: boolean;
    historyMaxSeq?: number | undefined;
  }>,
): SupportMessageRecord[] {
  const latestSorted = sortAndDedupeMessages(latestPage.items);
  const firstLatest = latestSorted[0];
  if (!latestPage.has_more || !firstLatest || options?.trimOlderHead) {
    return latestSorted;
  }
  if (
    hasNonContiguousLatestGap(
      current,
      latestSorted,
      latestPage.has_more,
      options?.historyMaxSeq,
    )
  ) {
    return latestSorted;
  }
  const olderHead = current.filter((m) => m.seq < firstLatest.seq);
  return sortAndDedupeMessages([...olderHead, ...latestSorted]);
}

export function highestSeq(messages: readonly SupportMessageRecord[]): number {
  let max = 0;
  for (const m of messages) if (m.seq > max) max = m.seq;
  return max;
}

export function shouldAutoScrollOnArrival(
  isNearBottom: boolean,
  visibilityState: string,
): boolean {
  return isNearBottom && visibilityState !== "hidden";
}

export function liveAnnouncementForArrival(
  previousMaxSeq: number,
  nextMessages: readonly SupportMessageRecord[],
  viewerUserId: string,
): string {
  const incoming = nextMessages.filter(
    (m) => m.seq > previousMaxSeq && m.author_id !== viewerUserId,
  );
  const newest = incoming[incoming.length - 1];
  if (!newest) return "";
  const sender = senderDisplayName(newest.author_login_name);
  return incoming.length === 1
    ? `Tin nhắn mới từ ${sender}`
    : `Có ${String(incoming.length)} tin nhắn mới, gần nhất từ ${sender}`;
}

export type DeleteFocusTarget =
  Readonly<{ kind: "message"; id: string }> | Readonly<{ kind: "composer" }>;

export function nextFocusTargetAfterDelete(
  beforeDelete: readonly SupportMessageRecord[],
  deletedId: string,
): DeleteFocusTarget {
  const index = beforeDelete.findIndex((m) => m.id === deletedId);
  const remaining = beforeDelete.filter((m) => m.id !== deletedId);
  if (index < 0 || remaining.length === 0) return { kind: "composer" };
  const next = remaining[index] ?? remaining[index - 1];
  return next ? { kind: "message", id: next.id } : { kind: "composer" };
}

export function classifyComposerKeyDown(event: {
  key: string;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}): "send" | "newline" | "ignore" {
  if (
    event.isComposing === true ||
    event.key === "Process" ||
    event.keyCode === 229
  ) {
    return "ignore";
  }
  if (event.key !== "Enter") return "ignore";
  return event.shiftKey ? "newline" : "send";
}

export type FormattedReference =
  | Readonly<{ state: "unavailable"; text: string }>
  | Readonly<{
      state: "visible";
      candidateName: string;
      positionTitle: string;
      href: string;
    }>;

export function formatReferenceDisplay(
  reference: SupportMessageReference,
  /** The name the screen shows for the candidate: an alias while blind scoring is on. */
  shownName: (
    reference: Extract<
      NonNullable<SupportMessageReference>,
      { state: "visible" }
    >,
  ) => string,
): FormattedReference | null {
  if (!reference) return null;
  if (reference.state === "unavailable") {
    return {
      state: "unavailable",
      text: "Hồ sơ không còn trong phạm vi của bạn",
    };
  }
  return {
    state: "visible",
    candidateName: shownName(reference),
    positionTitle: reference.position_title,
    href: `#${reviewHash(reference.application_id)}`,
  };
}

export function filterRecruitersForNewChat(
  users: readonly StaffRecord[],
  threads: readonly SupportThreadSummary[],
): Readonly<{
  withoutThread: StaffRecord[];
  withThread: Array<{ user: StaffRecord; thread: SupportThreadSummary }>;
}> {
  const byStaff = new Map(threads.map((t) => [t.staff_user_id, t]));
  const withoutThread: StaffRecord[] = [];
  const withThread: Array<{ user: StaffRecord; thread: SupportThreadSummary }> =
    [];
  for (const user of users) {
    if (!user.active || user.role !== "recruiter") continue;
    const thread = byStaff.get(user.user_id);
    if (thread) withThread.push({ user, thread });
    else withoutThread.push(user);
  }
  return { withoutThread, withThread };
}

export type ClassifiedSendError = Readonly<{
  kind:
    | "deleted_retry"
    | "session_lost"
    | "forbidden"
    | "conflict"
    | "validation"
    | "rate_limit"
    | "retryable";
  clearIdempotencyKey: boolean;
  keepDraft: boolean;
  message: string;
}>;

export type ArrivalTransition = Readonly<{
  items: SupportMessageRecord[];
  nextMaxSeq: number;
  announcement: string;
  shouldAutoScroll: boolean;
  hasNewBelow: boolean;
  resetCursor: boolean;
}>;

export function applyMessagePageArrival(args: {
  previousItems: readonly SupportMessageRecord[];
  previousMaxSeq: number | undefined;
  page: Readonly<{ items: readonly SupportMessageRecord[]; has_more: boolean }>;
  initial: boolean;
  viewerUserId: string;
  isNearBottom: boolean;
  visibilityState: string;
  prevHasNewBelow: boolean;
  /** Seq shown before a send that skipped unloaded messages, if any. */
  historyMaxSeq?: number | undefined;
}): ArrivalTransition {
  const items: SupportMessageRecord[] = args.initial
    ? sortAndDedupeMessages(args.page.items)
    : reconcileLatestMessages(args.previousItems, args.page, {
        trimOlderHead: args.isNearBottom,
        historyMaxSeq: args.historyMaxSeq,
      });
  const nextMaxSeq = highestSeq(items);
  if (args.initial || args.previousMaxSeq === undefined) {
    return {
      items,
      nextMaxSeq,
      announcement: "",
      shouldAutoScroll: true,
      hasNewBelow: false,
      resetCursor: true,
    };
  }
  const latestSorted = sortAndDedupeMessages(args.page.items);
  const resetCursor =
    !args.page.has_more ||
    args.isNearBottom ||
    hasNonContiguousLatestGap(
      args.previousItems,
      latestSorted,
      args.page.has_more,
      args.historyMaxSeq,
    );
  if (nextMaxSeq > args.previousMaxSeq) {
    const announcement = liveAnnouncementForArrival(
      args.previousMaxSeq,
      items,
      args.viewerUserId,
    );
    const shouldAutoScroll = shouldAutoScrollOnArrival(
      args.isNearBottom,
      args.visibilityState,
    );
    return {
      items,
      nextMaxSeq,
      announcement,
      shouldAutoScroll,
      hasNewBelow: !shouldAutoScroll,
      resetCursor,
    };
  }
  return {
    items,
    nextMaxSeq,
    announcement: "",
    shouldAutoScroll: false,
    hasNewBelow: args.prevHasNewBelow,
    resetCursor,
  };
}

export function classifySendError(
  status: number,
  code: string | null,
): ClassifiedSendError {
  if (status === 404 && code === "SUPPORT_MESSAGE_NOT_FOUND") {
    return {
      kind: "deleted_retry",
      clearIdempotencyKey: true,
      keepDraft: true,
      message: "Tin này đã bị xóa, bấm Gửi để gửi lại như tin mới.",
    };
  }
  if (status === 401) {
    return {
      kind: "session_lost",
      clearIdempotencyKey: false,
      keepDraft: true,
      message: "Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.",
    };
  }
  if (status === 403) {
    return {
      kind: "forbidden",
      clearIdempotencyKey: true,
      keepDraft: true,
      message: "Bạn không còn quyền gửi tin trong cuộc trò chuyện này.",
    };
  }
  if (status === 409) {
    return {
      kind: "conflict",
      clearIdempotencyKey: true,
      keepDraft: true,
      message:
        "Tin nhắn vừa được gửi với nội dung khác. Kiểm tra lại rồi bấm Gửi.",
    };
  }
  if (status === 404 || status === 422) {
    return {
      kind: "validation",
      clearIdempotencyKey: true,
      keepDraft: true,
      message:
        "Không gửi được tin nhắn (nội dung hoặc cuộc trò chuyện không hợp lệ).",
    };
  }
  if (status === 429) {
    return {
      kind: "rate_limit",
      clearIdempotencyKey: false,
      keepDraft: true,
      message: "Bạn gửi hơi nhanh. Vui lòng đợi một lát rồi bấm Gửi lại.",
    };
  }
  return {
    kind: "retryable",
    clearIdempotencyKey: false,
    keepDraft: true,
    message:
      "Chưa gửi được tin nhắn do mất kết nối tạm thời. Nội dung được giữ nguyên để bạn gửi lại.",
  };
}

// Where the stream scrolls after older messages are prepended: the offset
// the reader had just before the page merged, moved down by the height the
// page added, so the message they were reading stays where it was.
export function scrollTopAfterPrepend(
  beforeScrollTop: number | null,
  beforeScrollHeight: number,
  afterScrollHeight: number,
): number {
  return Math.max(
    0,
    (beforeScrollTop ?? 0) + afterScrollHeight - beforeScrollHeight,
  );
}
