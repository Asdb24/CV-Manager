import type { RefObject } from "react";
import type { MemorySessionState, SessionTicket } from "@cv/api-client/session";
import {
  positionRecord,
  rubricRecord,
  type Definition,
  type JD,
  type JobSource,
  type Position,
  type PositionRestoreCommand,
  type Quality,
  type Rubric,
} from "@cv/api-client/position";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { AssistantTurn } from "./assistant-status";
import {
  clearQuickPositionHandoff,
  saveQuickPositionHandoff,
} from "./quick-create-handoff";
import { QUICK_CREATE_SOURCE_INCOMPLETE_TITLE } from "./quick-create-validation";
import { DEFAULT_ENGINE, DEFAULT_POLICY, type Cutoffs } from "./rubric-policy";
import type { ReusedRubric } from "./rubric-reuse";
import type { PositionTab } from "./use-position-tab";
import type {
  QuickPositionCreated,
  QuickPositionProgress,
  QuickPositionProgressStore,
  QuickPositionSourceFailure,
} from "./quick-create-types";

export type { QuickPositionProgress, QuickPositionSourceFailure };

/** Scope key for the quick-create launcher opened from Overview. */
export const OVERVIEW_QUICK_CREATE_SCOPE = "overview";

/** One request to open a position, such as a quick-search result; each request is a new object. */
export type PositionOpenRequest = {
  companyId: string;
  positionId: string;
  tab?: PositionTab | undefined;
};

export interface PositionCompanyHeader {
  name: string;
  hint: string;
  readOnly: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onChangeCompany: () => void;
}

export interface DeferredQuickNotice {
  message: string;
  positionId: string;
}

export class RequestFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly quality?: Quality | undefined,
    readonly code?: string | undefined,
  ) {
    super(message);
  }
}

export async function read<T>(
  operation: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const result = await operation;
  if (result.data !== undefined && result.response.ok) return result.data;
  const error = result.error as
    { code?: unknown; message?: unknown; quality?: Quality } | undefined;
  const messages: Record<string, string> = {
    RUBRIC_NOT_FOUND: "Chưa tìm thấy bộ tiêu chí bạn được phép xem.",
    RUBRIC_INPUT_INVALID: "Kiểm tra các trường trong bộ tiêu chí.",
    RUBRIC_APPROVAL_INCOMPLETE:
      "Chưa duyệt được. Sửa các mục trong “Kết quả kiểm tra” rồi bấm duyệt lại.",
    RUBRIC_LINEAGE_CONFLICT:
      "Bộ tiêu chí đã có phiên bản mới. Chọn “Tải lại” rồi đối chiếu bản sửa.",
    RUBRIC_IDEMPOTENCY_CONFLICT:
      "Nội dung lưu không khớp lần gửi trước. Tải lại vị trí và kiểm tra bản đã lưu trước khi sửa tiếp.",
  };
  const issues = error?.quality?.issues;
  const onlyWarningsMissing =
    error?.code === "RUBRIC_APPROVAL_INCOMPLETE" &&
    Array.isArray(issues) &&
    issues.length > 0 &&
    issues.every((issue) => issue.severity === "warning");
  throw new RequestFailure(
    result.response.status,
    onlyWarningsMissing
      ? "Còn phải xác nhận đã kiểm tra nội dung tiêu chí, rồi bấm Duyệt lại."
      : ((typeof error?.code === "string" && Object.hasOwn(messages, error.code)
          ? messages[error.code]
          : undefined) ??
          (typeof error?.message === "string"
            ? error.message
            : "Chưa tải được dữ liệu. Kiểm tra quyền và kết nối.")),
    error?.quality ?? undefined,
    typeof error?.code === "string" ? error.code : undefined,
  );
}

export type CommandResult = {
  position?: Position;
  positionRevision?: number;
  jd?: JD | null;
  source?: JobSource;
  rubric?: Rubric;
  restore?: PositionRestoreCommand["restore"];
};

export type TransportResult = {
  position?: Parameters<typeof positionRecord>[0];
  positionRevision?: number;
  jd?: JD | null;
  source?: JobSource;
  rubric?: Parameters<typeof rubricRecord>[0];
  restore?: PositionRestoreCommand["restore"];
};

export type Completion =
  { ok: true; value: CommandResult } | { ok: false; error: unknown };

export type RubricCommandResult = {
  kind: "success" | "error";
  text: string;
};

export type Pending = {
  authority: string | null;
  key: string;
  position: string | null;
  ticket: SessionTicket;
  execute: () => Promise<TransportResult>;
  completion: Promise<Completion> | null;
  active: boolean;
  kind: "write" | "rename" | "restore" | "rubric";
  attachSource?: boolean | undefined;
};

// Memory-only commands stay bound to the exact session generation and company/record authority.
// Leaving this view cannot accidentally mint a new key after an uncertain response.
export const commands = new WeakMap<MemorySessionState, Map<string, Pending>>();

export function defaultRubricTitle(positionTitle: string): string {
  return positionTitle ? `Bộ tiêu chí ${positionTitle}` : "";
}

export function blankDefinition(jdId = "", title = ""): Definition {
  return {
    title,
    jd_id: jdId,
    calculation: "ordinal-1-5-unknown-v1",
    unknown:
      "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
    rounding: "half_up_once_two_decimal_places",
    criteria: [],
    policy: structuredClone(DEFAULT_POLICY),
    declared_engine: { ...DEFAULT_ENGINE },
  };
}

export const blankSource = {
  title: "",
  content: "",
  provenance: "",
  license: "",
};

export type SourceDraft = typeof blankSource;

export type DraftSnapshot = {
  authority: string | null;
  ticket: SessionTicket;
  selected: string | null;
  position: Position | null;
  dirty: boolean;
  title: string;
  jdContent: string;
  jdSource: string;
  referenceDate: string;
  sourceDraft: SourceDraft;
  sourceBase: string | null;
  definition: Definition;
  definitionBase: string | null;
  definitionStart: Definition | null;
  cutoffs: Cutoffs | null;
  copiedFromJd: string | null;
  rubricFormSerial: number;
  report: Quality | null;
  reviewed: string[];
  rubricEditor: boolean;
  aiDraft: Definition | null;
  reused: ReusedRubric | null;
  conflict: boolean;
};

// Rechecking current rights may unmount this view. Retain authored text only in
// this exact in-memory session/scope; logout/expiry removes all cached drafts.
const drafts = new WeakMap<MemorySessionState, Map<string, DraftSnapshot>>();

type KeptQuickPositionProgress = QuickPositionProgress & {
  authority: string;
  ticket: SessionTicket;
};

const quickProgress = new WeakMap<
  MemorySessionState,
  Map<string, KeptQuickPositionProgress>
>();

type QuickPositionRun = {
  authority: string;
  ticket: SessionTicket;
  settled: Promise<QuickPositionCreated | null>;
};

const quickRuns = new WeakMap<
  MemorySessionState,
  Map<string, QuickPositionRun>
>();

type QuickPositionFailure = {
  authority: string;
  ticket: SessionTicket;
  message: string;
};

const quickFailures = new WeakMap<
  MemorySessionState,
  Map<string, QuickPositionFailure>
>();

type KeptPendingSourceRetry = QuickPositionSourceFailure & {
  authority: string;
  ticket: SessionTicket;
};

const pendingSourceRetries = new WeakMap<
  MemorySessionState,
  Map<string, KeptPendingSourceRetry>
>();

export type AssistantConversation = {
  conversationJdId: string | null;
  turns: AssistantTurn[];
};

type KeptAssistantConversation = AssistantConversation & {
  authority: string;
  ticket: SessionTicket;
};

const assistantConversations = new WeakMap<
  MemorySessionState,
  Map<string, KeptAssistantConversation>
>();

export function equalContent(left: unknown, right: unknown): boolean {
  const stable = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, child]) => [key, stable(child)]),
      );
    }
    return value;
  };
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
}

function hasQuickPositionProgress(progress: QuickPositionProgress): boolean {
  return (
    progress.draft !== null ||
    progress.checkpoint.companyId !== null ||
    progress.checkpoint.positionId !== null
  );
}

/**
 * Keeps (or, with null or an untouched form, forgets) the quick position
 * progress of one company workspace, only while `authority` is still the
 * session's current account and tenant. Memory only, never browser storage.
 */
export function keepQuickPositionProgress(
  session: MemorySessionState,
  authority: string | null,
  companyId: string,
  progress: QuickPositionProgress | null,
): void {
  if (authority === null || staffAuthorityKey(session) !== authority) return;
  draftStore(session);
  let store = quickProgress.get(session);
  if (!store) {
    store = new Map();
    quickProgress.set(session, store);
  }
  const key = JSON.stringify([authority, companyId]);
  if (progress === null || !hasQuickPositionProgress(progress)) {
    store.delete(key);
    return;
  }
  store.set(key, {
    authority,
    ticket: session.ticket(),
    checkpoint: progress.checkpoint,
    draft: progress.draft,
  });
}

/** The progress kept for this company by the session's current account, if any. */
export function keptQuickPositionProgress(
  session: MemorySessionState,
  companyId: string,
): QuickPositionProgress | null {
  const authority = staffAuthorityKey(session);
  if (authority === null) return null;
  const store = quickProgress.get(session);
  const key = JSON.stringify([authority, companyId]);
  const kept = store?.get(key);
  if (!kept) return null;
  if (!session.isCurrent(kept.ticket) || kept.authority !== authority) {
    store?.delete(key);
    return null;
  }
  return { checkpoint: kept.checkpoint, draft: kept.draft };
}

/**
 * Marks a quick position run of this company workspace in flight until
 * `settled`, only while `authority` is still the session's current account.
 */
export function trackQuickPositionRun(
  session: MemorySessionState,
  authority: string | null,
  companyId: string,
  settled: Promise<QuickPositionCreated | null>,
): void {
  if (authority === null || staffAuthorityKey(session) !== authority) return;
  draftStore(session);
  let store = quickRuns.get(session);
  if (!store) {
    store = new Map();
    quickRuns.set(session, store);
  }
  const captured = store;
  const key = JSON.stringify([authority, companyId]);
  const run = { authority, ticket: session.ticket(), settled };
  captured.set(key, run);
  quickFailures.get(session)?.delete(key);
  const forget = () => {
    if (captured.get(key) === run) captured.delete(key);
  };
  settled.then(forget, forget);
}

/** The run still in flight for this company by the current account, if any. */
export function pendingQuickPositionRun(
  session: MemorySessionState,
  companyId: string,
): Promise<QuickPositionCreated | null> | null {
  const authority = staffAuthorityKey(session);
  if (authority === null) return null;
  const store = quickRuns.get(session);
  const key = JSON.stringify([authority, companyId]);
  const run = store?.get(key);
  if (!run) return null;
  if (!session.isCurrent(run.ticket) || run.authority !== authority) {
    store?.delete(key);
    return null;
  }
  return run.settled;
}

/**
 * Keeps (or, with null, forgets) why the last quick position run of this
 * company stopped after its dialog had left, only while `authority` is still
 * the session's current account.
 */
export function keepQuickPositionFailure(
  session: MemorySessionState,
  authority: string | null,
  companyId: string,
  message: string | null,
): void {
  if (authority === null || staffAuthorityKey(session) !== authority) return;
  draftStore(session);
  let store = quickFailures.get(session);
  if (!store) {
    store = new Map();
    quickFailures.set(session, store);
  }
  const key = JSON.stringify([authority, companyId]);
  if (message === null) {
    store.delete(key);
    return;
  }
  store.set(key, { authority, ticket: session.ticket(), message });
}

/** Why the last run of this company stopped away from its dialog, if it did. */
export function quickPositionFailure(
  session: MemorySessionState,
  companyId: string,
): string | null {
  const authority = staffAuthorityKey(session);
  if (authority === null) return null;
  const store = quickFailures.get(session);
  const key = JSON.stringify([authority, companyId]);
  const failure = store?.get(key);
  if (!failure) return null;
  if (!session.isCurrent(failure.ticket) || failure.authority !== authority) {
    store?.delete(key);
    return null;
  }
  return failure.message;
}

/**
 * Keeps (or, with null, forgets) a step-4 source retry for a position whose
 * creation and JD approval succeeded while writing the JD as a source failed.
 */
export function keepPendingSourceRetry(
  session: MemorySessionState,
  authority: string | null,
  companyId: string,
  positionId: string,
  retry: QuickPositionSourceFailure | null,
): void {
  if (authority === null || staffAuthorityKey(session) !== authority) return;
  draftStore(session);
  let store = pendingSourceRetries.get(session);
  if (!store) {
    store = new Map();
    pendingSourceRetries.set(session, store);
  }
  const key = JSON.stringify([authority, companyId, positionId]);
  if (retry === null) {
    store.delete(key);
    return;
  }
  store.set(key, {
    ...retry,
    authority,
    ticket: session.ticket(),
  });
}

/** Pending step-4 source retry for this position by the current account, if any. */
export function pendingSourceRetry(
  session: MemorySessionState,
  companyId: string,
  positionId: string | null,
): QuickPositionSourceFailure | null {
  const authority = staffAuthorityKey(session);
  if (authority === null || positionId === null) return null;
  const store = pendingSourceRetries.get(session);
  const key = JSON.stringify([authority, companyId, positionId]);
  const kept = store?.get(key);
  if (!kept) return null;
  if (!session.isCurrent(kept.ticket) || kept.authority !== authority) {
    store?.delete(key);
    return null;
  }
  return {
    message: kept.message,
    checkpoint: kept.checkpoint,
    input: kept.input,
  };
}

/**
 * Keeps (or, with null or empty conversation, forgets) the rubric assistant's
 * turns for one position while `authority` is still the current account.
 */
export function keepAssistantConversation(
  session: MemorySessionState,
  authority: string | null,
  companyId: string,
  positionId: string,
  conversation: AssistantConversation | null,
): void {
  if (authority === null || staffAuthorityKey(session) !== authority) return;
  draftStore(session);
  let store = assistantConversations.get(session);
  if (!store) {
    store = new Map();
    assistantConversations.set(session, store);
  }
  const key = JSON.stringify([authority, companyId, positionId]);
  if (
    conversation === null ||
    (conversation.turns.length === 0 && conversation.conversationJdId === null)
  ) {
    store.delete(key);
    return;
  }
  store.set(key, {
    authority,
    ticket: session.ticket(),
    conversationJdId: conversation.conversationJdId,
    turns: conversation.turns,
  });
}

/** The rubric assistant conversation kept for this position by the current account, if any. */
export function keptAssistantConversation(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
): AssistantConversation | null {
  const authority = staffAuthorityKey(session);
  if (authority === null) return null;
  const store = assistantConversations.get(session);
  const key = JSON.stringify([authority, companyId, positionId]);
  const kept = store?.get(key);
  if (!kept) return null;
  if (!session.isCurrent(kept.ticket) || kept.authority !== authority) {
    store?.delete(key);
    return null;
  }
  return {
    conversationJdId: kept.conversationJdId,
    turns: kept.turns,
  };
}

export function createdQuickPositionMessage(
  created: QuickPositionCreated,
): string {
  if (!created.hasJd) return "Đã tạo vị trí mới.";
  return created.sourceSaved
    ? "Đã tạo vị trí, duyệt mô tả công việc và ghi làm nguồn."
    : QUICK_CREATE_SOURCE_INCOMPLETE_TITLE;
}

export function quickPositionProgressStore(
  session: MemorySessionState,
  authority: string | null,
  companyId: string,
): QuickPositionProgressStore {
  return {
    keep(progress) {
      keepQuickPositionProgress(session, authority, companyId, progress);
    },
    track(settled) {
      trackQuickPositionRun(session, authority, companyId, settled);
    },
    createdAway(created) {
      if (authority === null || staffAuthorityKey(session) !== authority) {
        return;
      }
      if (created.sourceFailure) {
        keepPendingSourceRetry(
          session,
          authority,
          created.companyId,
          created.positionId,
          created.sourceFailure,
        );
      }
      saveQuickPositionHandoff({
        authority,
        companyId: created.companyId,
        positionId: created.positionId,
        message: createdQuickPositionMessage(created),
      });
    },
    failedAway(message) {
      keepQuickPositionFailure(session, authority, companyId, message);
    },
    leftRunning() {},
  };
}

export function draftStore(
  session: MemorySessionState,
): Map<string, DraftSnapshot> {
  let store = drafts.get(session);
  if (!store) {
    store = new Map();
    drafts.set(session, store);
    const captured = store;
    let lastAuthority = staffAuthorityKey(session);
    session.subscribe(() => {
      const currentAuthority = staffAuthorityKey(session);
      if (currentAuthority === null || currentAuthority !== lastAuthority) {
        clearQuickPositionHandoff();
        lastAuthority = currentAuthority;
      }
      for (const [key, draft] of captured) {
        if (
          !session.isCurrent(draft.ticket) ||
          draft.authority !== currentAuthority
        ) {
          captured.delete(key);
        }
      }
      const kept = quickProgress.get(session);
      if (kept) {
        for (const [key, progress] of kept) {
          if (
            !session.isCurrent(progress.ticket) ||
            progress.authority !== currentAuthority
          ) {
            kept.delete(key);
          }
        }
      }
      const runs = quickRuns.get(session);
      if (runs) {
        for (const [key, run] of runs) {
          if (
            !session.isCurrent(run.ticket) ||
            run.authority !== currentAuthority
          ) {
            runs.delete(key);
          }
        }
      }
      const failures = quickFailures.get(session);
      if (failures) {
        for (const [key, failure] of failures) {
          if (
            !session.isCurrent(failure.ticket) ||
            failure.authority !== currentAuthority
          ) {
            failures.delete(key);
          }
        }
      }
      const retries = pendingSourceRetries.get(session);
      if (retries) {
        for (const [key, retry] of retries) {
          if (
            !session.isCurrent(retry.ticket) ||
            retry.authority !== currentAuthority
          ) {
            retries.delete(key);
          }
        }
      }
      const conversations = assistantConversations.get(session);
      if (conversations) {
        for (const [key, conversation] of conversations) {
          if (
            !session.isCurrent(conversation.ticket) ||
            conversation.authority !== currentAuthority
          ) {
            conversations.delete(key);
          }
        }
      }
      const pending = commands.get(session);
      if (pending) {
        for (const [key, command] of pending) {
          if (
            !session.isCurrent(command.ticket) ||
            command.authority !== currentAuthority
          ) {
            pending.delete(key);
          }
        }
      }
    });
  }
  return store;
}
