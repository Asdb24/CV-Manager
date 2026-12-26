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
import type { JdDraftFields } from "./jd-source";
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
  hint?: string | undefined;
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
  observer?:
    ((command: Pending, outcome: Completion) => void) | null | undefined;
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

export type JdStart = {
  jdId: string;
  fields: JdDraftFields;
};

export type SourceStart = {
  base: string;
  draft: SourceDraft;
};

export type DraftDirtyAreas = {
  title: boolean;
  jd: boolean;
  source: boolean;
  jdSource: boolean;
  rubric: boolean;
};

export type DetachedCommandOutcome =
  | {
      kind: "success";
      message: string;
      rubricResult: RubricCommandResult | null;
      restoredResult: {
        id: string;
        summary: PositionRestoreCommand["restore"];
      } | null;
    }
  | {
      kind: "error";
      message: string;
      rubricResult: RubricCommandResult | null;
      quality: Quality | null;
      conflict: boolean;
      restoreConflict: boolean;
    };

export type DraftSnapshot = {
  authority: string | null;
  ticket: SessionTicket;
  selected: string | null;
  position: Position | null;
  dirty: boolean;
  dirtyAreas: DraftDirtyAreas;
  title: string;
  jdContent: string;
  jdSource: string;
  referenceDate: string;
  jdStart: JdStart | null;
  sourceDraft: SourceDraft;
  sourceBase: string | null;
  sourceStart: SourceStart | null;
  jdSourceDraft: Partial<SourceDraft> | null;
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

type SessionEntry<T> = {
  authority: string;
  ticket: SessionTicket;
  value: T;
};

const quickProgress = new WeakMap<
  MemorySessionState,
  Map<string, SessionEntry<QuickPositionProgress>>
>();

const quickRuns = new WeakMap<
  MemorySessionState,
  Map<string, SessionEntry<Promise<QuickPositionCreated | null>>>
>();

const quickFailures = new WeakMap<
  MemorySessionState,
  Map<string, SessionEntry<string>>
>();

const pendingSourceRetries = new WeakMap<
  MemorySessionState,
  Map<string, SessionEntry<QuickPositionSourceFailure>>
>();

const detachedCommandOutcomes = new WeakMap<
  MemorySessionState,
  Map<string, SessionEntry<DetachedCommandOutcome>>
>();

export type AssistantConversation = {
  conversationJdId: string | null;
  turns: AssistantTurn[];
  draftText?: string | undefined;
  pickedSources?: Record<string, boolean> | undefined;
};

const assistantConversations = new WeakMap<
  MemorySessionState,
  Map<string, SessionEntry<AssistantConversation>>
>();

function writeSessionEntry<T>(
  maps: WeakMap<MemorySessionState, Map<string, SessionEntry<T>>>,
  session: MemorySessionState,
  authority: string | null,
  key: string,
  value: T | null,
): SessionEntry<T> | null {
  if (authority === null || staffAuthorityKey(session) !== authority) {
    return null;
  }
  draftStore(session);
  let store = maps.get(session);
  if (!store) {
    store = new Map();
    maps.set(session, store);
  }
  if (value === null) {
    store.delete(key);
    return null;
  }
  const entry: SessionEntry<T> = { authority, ticket: session.ticket(), value };
  store.set(key, entry);
  return entry;
}

function readSessionEntry<T>(
  maps: WeakMap<MemorySessionState, Map<string, SessionEntry<T>>>,
  session: MemorySessionState,
  keyFor: (authority: string) => string,
  consume = false,
): T | null {
  const authority = staffAuthorityKey(session);
  if (authority === null) return null;
  const store = maps.get(session);
  if (!store) return null;
  const key = keyFor(authority);
  const kept = store.get(key);
  if (!kept) return null;
  if (!session.isCurrent(kept.ticket) || kept.authority !== authority) {
    store.delete(key);
    return null;
  }
  if (consume) store.delete(key);
  return kept.value;
}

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
  writeSessionEntry(
    quickProgress,
    session,
    authority,
    JSON.stringify([authority, companyId]),
    progress === null || !hasQuickPositionProgress(progress)
      ? null
      : { checkpoint: progress.checkpoint, draft: progress.draft },
  );
}

/** The progress kept for this company by the session's current account, if any. */
export function keptQuickPositionProgress(
  session: MemorySessionState,
  companyId: string,
): QuickPositionProgress | null {
  const kept = readSessionEntry(quickProgress, session, (authority) =>
    JSON.stringify([authority, companyId]),
  );
  return kept ? { checkpoint: kept.checkpoint, draft: kept.draft } : null;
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
  const key = JSON.stringify([authority, companyId]);
  const entry = writeSessionEntry(quickRuns, session, authority, key, settled);
  if (entry === null) return;
  const captured = quickRuns.get(session);
  quickFailures.get(session)?.delete(key);
  const forget = () => {
    if (captured?.get(key) === entry) captured.delete(key);
  };
  settled.then(forget, forget);
}

/** The run still in flight for this company by the current account, if any. */
export function pendingQuickPositionRun(
  session: MemorySessionState,
  companyId: string,
): Promise<QuickPositionCreated | null> | null {
  return readSessionEntry(quickRuns, session, (authority) =>
    JSON.stringify([authority, companyId]),
  );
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
  writeSessionEntry(
    quickFailures,
    session,
    authority,
    JSON.stringify([authority, companyId]),
    message,
  );
}

/** Why the last run of this company stopped away from its dialog, if it did. */
export function quickPositionFailure(
  session: MemorySessionState,
  companyId: string,
): string | null {
  return readSessionEntry(quickFailures, session, (authority) =>
    JSON.stringify([authority, companyId]),
  );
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
  writeSessionEntry(
    pendingSourceRetries,
    session,
    authority,
    JSON.stringify([authority, companyId, positionId]),
    retry === null ? null : { ...retry },
  );
}

/** Pending step-4 source retry for this position by the current account, if any. */
export function pendingSourceRetry(
  session: MemorySessionState,
  companyId: string,
  positionId: string | null,
): QuickPositionSourceFailure | null {
  if (positionId === null) return null;
  const kept = readSessionEntry(pendingSourceRetries, session, (authority) =>
    JSON.stringify([authority, companyId, positionId]),
  );
  return kept ? { ...kept } : null;
}

/**
 * Keeps (or, with null, forgets) the settled outcome of a command that finished
 * while its workspace was unmounted, so returning to that position shows it once.
 */
export function keepDetachedCommandOutcome(
  session: MemorySessionState,
  authority: string | null,
  companyId: string,
  positionId: string | null,
  outcome: DetachedCommandOutcome | null,
): void {
  if (positionId === null) return;
  writeSessionEntry(
    detachedCommandOutcomes,
    session,
    authority,
    JSON.stringify([authority, companyId, positionId]),
    outcome,
  );
}

/** Consumes and returns a detached command outcome for this position, if any. */
export function takeDetachedCommandOutcome(
  session: MemorySessionState,
  companyId: string,
  positionId: string | null,
): DetachedCommandOutcome | null {
  if (positionId === null) return null;
  return readSessionEntry(
    detachedCommandOutcomes,
    session,
    (authority) => JSON.stringify([authority, companyId, positionId]),
    true,
  );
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
  const hasDraftText = conversation?.draftText !== undefined;
  const hasPickedSources =
    conversation?.pickedSources !== undefined &&
    Object.keys(conversation.pickedSources).length > 0;
  const empty =
    conversation === null ||
    (conversation.turns.length === 0 &&
      conversation.conversationJdId === null &&
      !hasDraftText &&
      !hasPickedSources);
  writeSessionEntry(
    assistantConversations,
    session,
    authority,
    JSON.stringify([authority, companyId, positionId]),
    empty
      ? null
      : {
          conversationJdId: conversation.conversationJdId,
          turns: conversation.turns,
          ...(hasDraftText ? { draftText: conversation.draftText } : {}),
          ...(hasPickedSources
            ? { pickedSources: { ...conversation.pickedSources } }
            : {}),
        },
  );
}

/** The rubric assistant conversation kept for this position by the current account, if any. */
export function keptAssistantConversation(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
): AssistantConversation | null {
  const kept = readSessionEntry(assistantConversations, session, (authority) =>
    JSON.stringify([authority, companyId, positionId]),
  );
  if (!kept) return null;
  return {
    conversationJdId: kept.conversationJdId,
    turns: kept.turns,
    ...(kept.draftText !== undefined ? { draftText: kept.draftText } : {}),
    ...(kept.pickedSources !== undefined
      ? { pickedSources: { ...kept.pickedSources } }
      : {}),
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

type PrunableSessionMap = Iterable<
  [string, { authority: string | null; ticket: SessionTicket }]
> & { delete(key: string): boolean };

function pruneSessionMap(
  session: MemorySessionState,
  map: PrunableSessionMap | undefined,
  currentAuthority: string | null,
): void {
  if (!map) return;
  for (const [key, item] of map) {
    if (
      !session.isCurrent(item.ticket) ||
      item.authority !== currentAuthority
    ) {
      map.delete(key);
    }
  }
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
      const maps: (PrunableSessionMap | undefined)[] = [
        captured,
        quickProgress.get(session),
        quickRuns.get(session),
        quickFailures.get(session),
        pendingSourceRetries.get(session),
        detachedCommandOutcomes.get(session),
        assistantConversations.get(session),
        commands.get(session),
      ];
      for (const map of maps) {
        pruneSessionMap(session, map, currentAuthority);
      }
    });
  }
  return store;
}
