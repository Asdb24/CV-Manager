import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Field, Input, StateNotice, Textarea } from "@cv/ui";
import { Button as RestoreButton } from "@cv/ui/reference/components/ui/button";
import { DialogFooter } from "@cv/ui/reference/components/ui/dialog";
import type { MemorySessionState, SessionTicket } from "@cv/api-client/session";
import type {
  Bounds,
  Definition,
  JD,
  JobSource,
  Position,
  PositionPage,
  PositionRestore,
  PositionRestoreCommand,
  Quality,
  Rubric,
  RubricWrite,
  SourceWrite,
} from "@cv/api-client/position";
import { RubricForm } from "./rubric-form";
import { RubricAssistant } from "./rubric-assistant";
import { positionRecord, rubricRecord } from "@cv/api-client/position";
import {
  staffAuthorityKey,
  staffAccessMatches,
  type StaffAccess,
} from "@cv/api-client/company";
import "./style.css";
import { LivePositionDetails } from "./reference-details";
import { PositionApplications } from "../reports/position-applications";
import { ScreeningEntry } from "../screening/entry";
import { formatDate, formatTimestamp, recommendationLabel } from "../format";
import { describeRestore } from "../restore-summary";
import { RestoreDialog } from "../companies/dialog";
import {
  canOpenQuickPosition,
  clearQuickPositionHandoff,
  consumeQuickPositionHandoff,
  createQuickCreateCheckpoint,
  saveQuickPositionHandoff,
  type QuickCreateCheckpoint,
} from "./quick-create-flow";
import {
  QuickPositionDialog,
  type QuickPositionCreated,
  type QuickPositionDraft,
  type QuickPositionProgress,
  type QuickPositionProgressStore,
} from "./quick-create";

class RequestFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly quality?: Quality,
  ) {
    super(message);
  }
}

async function read<T>(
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
      "Bộ tiêu chí chưa đủ điều kiện duyệt. Kiểm tra các mục được báo bên dưới.",
    RUBRIC_LINEAGE_CONFLICT:
      "Bộ tiêu chí đã có phiên bản mới. Chọn “Đọc bản mới” rồi đối chiếu bản sửa.",
    RUBRIC_IDEMPOTENCY_CONFLICT:
      "Nội dung lưu không khớp lần gửi trước. Tải lại vị trí và kiểm tra bản đã lưu trước khi sửa tiếp.",
  };
  throw new RequestFailure(
    result.response.status,
    (typeof error?.code === "string" && Object.hasOwn(messages, error.code)
      ? messages[error.code]
      : undefined) ??
      (typeof error?.message === "string"
        ? error.message
        : "Chưa tải được dữ liệu. Kiểm tra quyền và kết nối."),
    error?.quality ?? undefined,
  );
}

function qualityMessage(issue: Quality["issues"][number]): string {
  if (issue.code === "ENGINE_REFERENCE_MISSING")
    return "Nhập mã cấu hình chấm điểm dự kiến. Việc khai báo chưa cho phép chấm điểm.";
  if (issue.code === "POLICY_PRECEDENCE_MISSING")
    return "Khai báo thứ tự xử lý khi thiếu chính sách, kết quả chưa xác định, điều kiện bắt buộc và khoảng điểm.";
  return issue.message;
}

type CommandResult = {
  position?: Position;
  positionRevision?: number;
  created?: true;
  source?: JobSource;
  rubric?: Rubric;
  restore?: PositionRestoreCommand["restore"];
};
type TransportResult = {
  position?: Parameters<typeof positionRecord>[0];
  positionRevision?: number;
  created?: true;
  source?: JobSource;
  rubric?: Parameters<typeof rubricRecord>[0];
  restore?: PositionRestoreCommand["restore"];
};
type Completion =
  { ok: true; value: CommandResult } | { ok: false; error: unknown };
type Pending = {
  authority: string | null;
  key: string;
  position: string | null;
  ticket: SessionTicket;
  execute: () => Promise<TransportResult>;
  completion: Promise<Completion> | null;
  active: boolean;
  kind: "write" | "restore";
};
// Memory-only commands stay bound to the exact session generation and company/record authority.
// Leaving this view cannot accidentally mint a new key after an uncertain response.
const commands = new WeakMap<MemorySessionState, Map<string, Pending>>();

function blankDefinition(): Definition {
  return {
    title: "",
    jd_id: "",
    calculation: "ordinal-1-5-unknown-v1",
    unknown:
      "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
    rounding: "half_up_once_two_decimal_places",
    criteria: [],
    policy: null,
    declared_engine: null,
  };
}

const blankSource = { title: "", content: "", provenance: "", license: "" };

type DraftSnapshot = {
  authority: string | null;
  ticket: SessionTicket;
  selected: string | null;
  position: Position | null;
  dirty: boolean;
  title: string;
  jdContent: string;
  jdSource: string;
  referenceDate: string;
  sourceDraft: typeof blankSource;
  sourceBase: string | null;
  definition: Definition;
  definitionBase: string | null;
  report: Quality | null;
  reviewed: string[];
  rubricEditor: boolean;
  conflict: boolean;
};
// Rechecking current rights may unmount this view. Retain authored text only in
// this exact in-memory session/scope; logout/expiry removes all cached drafts.
const drafts = new WeakMap<MemorySessionState, Map<string, DraftSnapshot>>();

export type { QuickPositionProgress };
type KeptQuickPositionProgress = QuickPositionProgress & {
  authority: string;
  ticket: SessionTicket;
};
// The quick position dialog's progress (step keys, created ids, typed text)
// outlives the workspace like the drafts above: leaving the company keeps it for
// "Vẫn đóng và giữ tiến trình", and the same session cleanup drops it.
const quickProgress = new WeakMap<
  MemorySessionState,
  Map<string, KeptQuickPositionProgress>
>();

type QuickPositionRun = {
  authority: string;
  ticket: SessionTicket;
  settled: Promise<QuickPositionCreated | null>;
};
// A run whose dialog left while it waited (the browser's Back, a link). Until
// it settles, the workspace coming back waits for it instead of offering
// progress the run is still changing.
const quickRuns = new WeakMap<
  MemorySessionState,
  Map<string, QuickPositionRun>
>();

type QuickPositionFailure = {
  authority: string;
  ticket: SessionTicket;
  message: string;
};
// Why a run stopped after its dialog had left: the dialog could not show it,
// so the workspace does, now or when it shows again.
const quickFailures = new WeakMap<
  MemorySessionState,
  Map<string, QuickPositionFailure>
>();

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
  // A new run replaces what the last one left unfinished.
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

function createdQuickPositionMessage(created: QuickPositionCreated): string {
  return created.hasJd
    ? created.jdStatus === "approved"
      ? "Đã tạo vị trí và duyệt mô tả công việc."
      : "Đã tạo vị trí và lưu nháp mô tả công việc."
    : "Đã tạo vị trí mới.";
}

/**
 * The dialog's progress store for one company workspace. Bound to the session,
 * account and company only, never to the workspace's state, so a run that ends
 * after the workspace has left still writes where the next one reads.
 */
function quickPositionProgressStore(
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
      // As when the dialog stays: the created position opens in its company's
      // workspace the next time that workspace shows, within the handoff's time.
      if (authority === null || staffAuthorityKey(session) !== authority)
        return;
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
    // Only a workspace still showing can follow the run; it adds this itself.
    leftRunning() {},
  };
}

function draftStore(session: MemorySessionState): Map<string, DraftSnapshot> {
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
      for (const [key, draft] of captured)
        if (
          !session.isCurrent(draft.ticket) ||
          draft.authority !== currentAuthority
        )
          captured.delete(key);
      const kept = quickProgress.get(session);
      if (kept)
        for (const [key, progress] of kept)
          if (
            !session.isCurrent(progress.ticket) ||
            progress.authority !== currentAuthority
          )
            kept.delete(key);
      const runs = quickRuns.get(session);
      if (runs)
        for (const [key, run] of runs)
          if (
            !session.isCurrent(run.ticket) ||
            run.authority !== currentAuthority
          )
            runs.delete(key);
      const failures = quickFailures.get(session);
      if (failures)
        for (const [key, failure] of failures)
          if (
            !session.isCurrent(failure.ticket) ||
            failure.authority !== currentAuthority
          )
            failures.delete(key);
      const pending = commands.get(session);
      if (pending)
        for (const [key, command] of pending)
          if (
            !session.isCurrent(command.ticket) ||
            command.authority !== currentAuthority
          )
            pending.delete(key);
    });
  }
  return store;
}

export function PositionWorkspace({
  session,
  access,
  companyId,
  archived,
  appearance = "authoring",
}: {
  session: MemorySessionState;
  access: StaffAccess;
  companyId: string;
  archived: boolean;
  appearance?: "authoring" | "reference";
}) {
  const authority = staffAuthorityKey(session);
  const authorityMatches = staffAccessMatches(session, access);
  const canRead =
    authorityMatches && access.permissions.includes("position.read");
  const canQuickCreate =
    authorityMatches && canOpenQuickPosition(access.permissions);
  const canWrite = canRead && canQuickCreate;
  const scopeKey = JSON.stringify([authority, companyId]);
  const map = commands.get(session) ?? new Map<string, Pending>();
  commands.set(session, map);
  const store = draftStore(session);
  const restored = useRef(store.get(scopeKey));
  const initial = restored.current;
  const [selected, setSelected] = useState<string | null>(
    () => map.get(scopeKey)?.position ?? initial?.selected ?? null,
  );
  const [after, setAfter] = useState<string | null>(null);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<PositionPage | null>(null);
  const [position, setPosition] = useState<Position | null>(
    initial?.position ?? null,
  );
  const [jds, setJds] = useState<JD[]>([]);
  const [jdAfter, setJdAfter] = useState<number | null>(null);
  const [sources, setSources] = useState<JobSource[]>([]);
  const [sourceAfter, setSourceAfter] = useState<number | null>(null);
  const [rubrics, setRubrics] = useState<Rubric[]>([]);
  const [rubricAfter, setRubricAfter] = useState<number | null>(null);
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const [serial, setSerial] = useState(0);
  const [loading, setLoading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(() => map.has(scopeKey));
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState("");
  const [restoredResult, setRestoredResult] = useState<{
    id: string;
    summary: PositionRestoreCommand["restore"];
  } | null>(null);
  const successMessage =
    restoredResult && position?.id === restoredResult.id
      ? describeRestore(restoredResult.summary, position.archived_at !== null)
      : success;
  const [conflict, setConflict] = useState(initial?.conflict ?? false);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [jdContent, setJdContent] = useState(initial?.jdContent ?? "");
  const [jdSource, setJdSource] = useState(initial?.jdSource ?? "");
  const [referenceDate, setReferenceDate] = useState(
    initial?.referenceDate ?? "",
  );
  const [sourceDraft, setSourceDraft] = useState(
    initial?.sourceDraft ?? blankSource,
  );
  const [sourceBase, setSourceBase] = useState<string | null>(
    initial?.sourceBase ?? null,
  );
  const [definition, setDefinition] = useState<Definition>(
    initial?.definition ?? blankDefinition,
  );
  const [definitionBase, setDefinitionBase] = useState<string | null>(
    initial?.definitionBase ?? null,
  );
  const [report, setReport] = useState<Quality | null>(initial?.report ?? null);
  const [reviewed, setReviewed] = useState<string[]>(initial?.reviewed ?? []);
  const [rubricEditor, setRubricEditor] = useState(
    initial?.rubricEditor ?? false,
  );
  // The rubric assistant's draft that prefilled the editor, until staff start another one.
  const [aiDraft, setAiDraft] = useState<Definition | null>(null);
  const [archiveAsked, setArchiveAsked] = useState(false);
  const [restoreAsked, setRestoreAsked] = useState(false);
  const [jdAsked, setJdAsked] = useState<"draft" | "approved" | null>(null);
  const [restoreConflict, setRestoreConflict] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  // Progress kept when this company's workspace was left with the dialog's
  // work unfinished: same step keys, created ids and typed text.
  const [keptQuick] = useState(() =>
    keptQuickPositionProgress(session, companyId),
  );
  const [quickCreateCheckpoint, setQuickCreateCheckpoint] =
    useState<QuickCreateCheckpoint>(
      () => keptQuick?.checkpoint ?? createQuickCreateCheckpoint(),
    );
  const [quickCreateDraft, setQuickCreateDraft] =
    useState<QuickPositionDraft | null>(() => keptQuick?.draft ?? null);
  // A run that outlived an earlier workspace of this company: what was kept
  // may still change, so the dialog stays closed until the run settles.
  const [quickRun, setQuickRun] = useState(() =>
    pendingQuickPositionRun(session, companyId),
  );
  const quickRunPending = quickRun !== null;
  // Why the last run stopped after its dialog had left (shown until the dialog
  // opens again, which shows the same kept text).
  const [quickRunFailure, setQuickRunFailure] = useState(() =>
    quickPositionFailure(session, companyId),
  );
  const quickProgressStore = useMemo<QuickPositionProgressStore>(
    () => ({
      ...quickPositionProgressStore(session, authority, companyId),
      // The dialog left while its run waited but this workspace stays (rights
      // rechecked): it follows the run as a workspace coming back would, so
      // its older copy of the progress is neither written nor reopened.
      leftRunning() {
        const run = pendingQuickPositionRun(session, companyId);
        if (run === null) return;
        setQuickCreateOpen(false);
        setQuickRun(run);
      },
    }),
    [session, authority, companyId],
  );
  // Why kept progress was dropped: its position was archived or got a JD.
  const [droppedQuickProgress, setDroppedQuickProgress] = useState<
    string | null
  >(null);
  const [deferredQuickNotice, setDeferredQuickNotice] = useState<{
    message: string;
    positionId: string;
  } | null>(null);
  // Holds the "Tạo vị trí nhanh" trigger: the dialog's focus fallback.
  const quickTriggerRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const operation = useRef<Pending | null>(null);
  const currentSelected = useRef(selected);
  currentSelected.current = selected;
  const writeAllowed = useRef(canWrite);
  writeAllowed.current = canWrite;
  const creationFormRef = useRef<HTMLFormElement>(null);
  const focusCreation = useRef(false);
  const workspaceRootRef = useRef<HTMLDivElement>(null);
  const authoringPositionHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusSelectedHeadingRef = useRef(false);
  const view = useRef(0);
  const detailParams = { company_id: companyId, position_id: selected ?? "" };
  const equalContent = (left: unknown, right: unknown): boolean => {
    const stable = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(stable);
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, child]) => [key, stable(child)]),
        );
      return value;
    };
    return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
  };
  const jdEntered = !!(jdContent || jdSource || referenceDate);
  const jdSaved = jds.some(
    (jd) =>
      jd.content === jdContent &&
      jd.source === jdSource &&
      (jd.reference_date ?? "") === referenceDate,
  );
  const sourceEntered = Object.values(sourceDraft).some(
    (value) => value !== "",
  );
  const sourceSaved =
    sourceBase !== null &&
    sources.some(
      (source) =>
        source.id === sourceBase &&
        source.title === sourceDraft.title &&
        source.content === sourceDraft.content &&
        source.provenance === sourceDraft.provenance &&
        source.license === sourceDraft.license,
    );
  const rubricSaved = rubrics.some(
    (rubric) =>
      rubric.id === definitionBase &&
      equalContent(rubric.definition, definition),
  );
  const dirty =
    (!!title && title !== position?.title) ||
    (jdEntered && !jdSaved) ||
    (sourceEntered && !sourceSaved) ||
    (rubricEditor && (!rubricSaved || reviewed.length > 0));
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // A command in flight or awaiting confirmation stays bound to the selected
  // position: nothing may move the selection until it is acknowledged.
  const selectionLocked = !canRead || busy || uncertain;
  const selectionLockedRef = useRef(selectionLocked);
  selectionLockedRef.current = selectionLocked;
  const aiDraftRef = useRef(aiDraft);
  aiDraftRef.current = aiDraft;

  const resetEditorState = useCallback(() => {
    setPosition(null);
    setTitle("");
    setRubricEditor(false);
    setAiDraft(null);
    setDefinition(blankDefinition());
    setDefinitionBase(null);
    setReport(null);
    setReviewed([]);
    setSourceDraft(blankSource);
    setSourceBase(null);
    setJdContent("");
    setJdSource("");
    setReferenceDate("");
    setRestoredResult(null);
    setConflict(false);
    setArchiveAsked(false);
    setRestoreAsked(false);
    setJdAsked(null);
    setRestoreConflict(false);
    restored.current = undefined;
  }, []);

  useEffect(() => {
    store.set(scopeKey, {
      authority,
      ticket: session.ticket(),
      selected,
      position,
      dirty,
      title,
      jdContent,
      jdSource,
      referenceDate,
      sourceDraft,
      sourceBase,
      definition,
      definitionBase,
      report,
      reviewed,
      rubricEditor,
      conflict,
    });
  }, [
    store,
    scopeKey,
    authority,
    session,
    selected,
    position,
    dirty,
    title,
    jdContent,
    jdSource,
    referenceDate,
    sourceDraft,
    sourceBase,
    definition,
    definitionBase,
    report,
    reviewed,
    rubricEditor,
    conflict,
  ]);

  useEffect(() => {
    // A run in flight writes its own steps; this copy may be older.
    if (pendingQuickPositionRun(session, companyId) !== null) return;
    keepQuickPositionProgress(session, authority, companyId, {
      checkpoint: quickCreateCheckpoint,
      draft: quickCreateDraft,
    });
  }, [session, authority, companyId, quickCreateCheckpoint, quickCreateDraft]);

  // Kept progress goes stale once its position is archived or gets a JD (here,
  // through the editor, or anywhere else as the list or detail now shows):
  // resuming could only fail, so it is dropped and the reason is shown.
  useEffect(() => {
    const positionId = quickCreateCheckpoint.positionId;
    if (
      quickCreateOpen ||
      quickRunPending ||
      positionId === null ||
      quickCreateCheckpoint.jdSaved
    )
      return;
    const records = [
      ...(position?.id === positionId ? [position] : []),
      ...(page?.items.filter((item) => item.id === positionId) ?? []),
    ];
    const reason = records.some((item) => item.archived_at !== null)
      ? "Vị trí vừa tạo đã được lưu trữ."
      : records.some((item) => item.current_jd_id !== null)
        ? "Vị trí vừa tạo đã có mô tả công việc."
        : null;
    if (reason === null) return;
    keepQuickPositionProgress(session, authority, companyId, null);
    setQuickCreateCheckpoint(createQuickCreateCheckpoint());
    setQuickCreateDraft(null);
    setDroppedQuickProgress(reason);
  }, [
    session,
    authority,
    companyId,
    quickCreateOpen,
    quickRunPending,
    quickCreateCheckpoint,
    position,
    page,
  ]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      view.current += 1;
    };
  }, []);

  const load = useCallback(async () => {
    if (!canRead) {
      setPage(null);
      setPosition(null);
      setJds([]);
      setSources([]);
      setRubrics([]);
      setLoading(false);
      return;
    }
    const epoch = ++view.current;
    const ticket = session.ticket();
    // Re-read the refs after every await. TypeScript's earlier narrowing does
    // not describe unmounts or session changes while a request is pending.
    const current = () =>
      alive.current &&
      epoch === view.current &&
      session.isCurrent(ticket) &&
      authority === staffAuthorityKey(session);
    setLoading(true);
    setReadFailed(false);
    setMessage("");
    try {
      const client = session.client();
      const list = await read(
        client.GET("/staff/v1/companies/{company_id}/positions", {
          params: {
            path: { company_id: companyId },
            query: {
              after,
              q: query,
              include_archived: includeArchived,
            },
          },
        }),
      );
      if (!current()) return;
      setPage({ ...list, items: list.items.map(positionRecord) });
      if (selected) {
        const path = { company_id: companyId, position_id: selected };
        const [p, history, sourcePage, rubricPage] = await Promise.all([
          read(
            client.GET(
              "/staff/v1/companies/{company_id}/positions/{position_id}",
              { params: { path } },
            ),
          ),
          read(
            client.GET(
              "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions",
              { params: { path } },
            ),
          ),
          read(
            client.GET(
              "/staff/v1/companies/{company_id}/positions/{position_id}/job-source-versions",
              { params: { path } },
            ),
          ),
          read(
            client.GET(
              "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions",
              { params: { path } },
            ),
          ),
        ]);
        if (!current()) return;
        setPosition(positionRecord(p));
        if (
          restored.current?.dirty &&
          restored.current.position &&
          restored.current.position.revision !== p.revision
        ) {
          setConflict(true);
          setReviewed([]);
        }
        restored.current = undefined;
        setJds(history.items);
        setJdAfter(history.next_after_version);
        setSources(sourcePage.items);
        setSourceAfter(sourcePage.next_after_version);
        setRubrics(rubricPage.items.map(rubricRecord));
        setRubricAfter(rubricPage.next_after_version);
        setBounds(rubricPage.bounds);
      } else {
        setPosition(null);
        setJds([]);
        setSources([]);
        setRubrics([]);
      }
    } catch (error) {
      if (
        alive.current &&
        epoch === view.current &&
        session.isCurrent(ticket)
      ) {
        setReadFailed(true);
        setMessage(
          error instanceof RequestFailure
            ? error.message
            : "Không kết nối được dịch vụ. Tải lại để kiểm tra dữ liệu đã lưu.",
        );
      }
    } finally {
      if (alive.current && epoch === view.current) setLoading(false);
    }
  }, [
    session,
    canRead,
    authority,
    companyId,
    selected,
    after,
    query,
    includeArchived,
  ]);
  useEffect(() => {
    void load();
    return () => {
      view.current += 1;
    };
  }, [load, serial]);

  const reconcile = useCallback(
    (command: Pending, outcome: Completion) => {
      // A response belongs to the current session/scope, not the component which
      // sent it. Retain the completion until a mounted owner acknowledges it.
      if (
        !alive.current ||
        !session.isCurrent(command.ticket) ||
        command.authority !== staffAuthorityKey(session) ||
        map.get(scopeKey) !== command ||
        !writeAllowed.current ||
        currentSelected.current !== command.position
      )
        return;
      setBusy(false);
      if (operation.current === command) operation.current = null;
      if (outcome.ok) {
        const saved = outcome.value;
        view.current += 1;
        setLoading(false);
        map.delete(scopeKey);
        restored.current = undefined;
        const snapshot = store.get(scopeKey);
        const savedPosition =
          saved.position ??
          (snapshot?.position && saved.positionRevision !== undefined
            ? { ...snapshot.position, revision: saved.positionRevision }
            : (snapshot?.position ?? null));
        const patch = {
          position: saved.created ? null : savedPosition,
          conflict: false,
          ...(saved.created ? { title: "" } : {}),
          ...(saved.source
            ? {
                sourceBase: saved.source.id,
                sourceDraft: {
                  title: saved.source.title,
                  content: saved.source.content,
                  provenance: saved.source.provenance,
                  license: saved.source.license,
                },
              }
            : {}),
          ...(saved.rubric
            ? {
                definitionBase: saved.rubric.id,
                report: saved.rubric.quality,
                reviewed: [],
              }
            : {}),
        };
        // Persist the acknowledgement before React commits: immediate navigation
        // must not restore a pre-save draft or offer CREATE a second time.
        if (snapshot && session.isCurrent(snapshot.ticket))
          store.set(scopeKey, { ...snapshot, ...patch });
        setPosition(patch.position);
        if (saved.created) setTitle("");
        if (patch.sourceBase !== undefined && patch.sourceDraft) {
          setSourceBase(patch.sourceBase);
          setSourceDraft(patch.sourceDraft);
        }
        if (saved.rubric) {
          // Saved by staff: the form now holds their rubric, no longer the AI's draft.
          setAiDraft(null);
          setDefinitionBase(saved.rubric.id);
          setReport(saved.rubric.quality);
          setReviewed([]);
        }
        setConflict(false);
        setRestoreConflict(false);
        setRestoreAsked(false);
        setUncertain(false);
        setMessage("");
        setRestoredResult(
          saved.restore && saved.position
            ? { id: saved.position.id, summary: saved.restore }
            : null,
        );
        setSuccess(
          saved.restore && saved.position
            ? describeRestore(
                saved.restore,
                saved.position.archived_at !== null,
              )
            : "Đã lưu thay đổi.",
        );
        setSerial((value) => value + 1);
      } else {
        const error = outcome.error;
        const unknown =
          !(error instanceof RequestFailure) || error.status >= 500;
        if (!unknown) map.delete(scopeKey);
        setUncertain(unknown);
        setMessage(
          error instanceof RequestFailure
            ? error.message
            : "Chưa xác nhận đã lưu. Chọn “Kiểm tra lại thao tác” trước khi sửa tiếp.",
        );
        if (error instanceof RequestFailure) {
          setReport(error.quality ?? null);
          setConflict(error.status === 409);
          if (command.kind === "restore" && error.status === 409) {
            setRestoreConflict(true);
            setRestoreAsked(false);
            setSerial((value) => value + 1);
          }
        }
      }
    },
    [map, scopeKey, session, store, canWrite],
  );

  useEffect(() => {
    const command = map.get(scopeKey);
    const attempt = command?.completion;
    if (command && attempt)
      void attempt.then((outcome) => {
        if (command.completion === attempt) reconcile(command, outcome);
      });
  }, [map, scopeKey, reconcile]);

  async function send(
    execute?: (key: string) => Promise<TransportResult>,
    kind: Pending["kind"] = "write",
  ) {
    if (!canWrite) return;
    if (conflict && execute) {
      setMessage(
        "Đọc bản mới và chọn áp dụng lại trước khi gửi nội dung đã giữ.",
      );
      return;
    }
    if (operation.current || busy) return;
    let command = map.get(scopeKey);
    if (command?.active) {
      setMessage(
        "Thao tác trước vẫn đang chờ phản hồi; chưa gửi thêm yêu cầu.",
      );
      return;
    }
    if (
      command &&
      (!session.isCurrent(command.ticket) ||
        command.authority !== staffAuthorityKey(session))
    ) {
      map.delete(scopeKey);
      setUncertain(false);
      setMessage(
        "Phiên đã đổi. Đọc lại lịch sử bằng quyền hiện tại trước khi tạo thao tác mới.",
      );
      return;
    }
    if (!command) {
      if (!execute) return;
      const key = crypto.randomUUID();
      command = {
        authority,
        key,
        position: selected,
        ticket: session.ticket(),
        execute: () => execute(key),
        completion: null,
        active: false,
        kind,
      };
      map.set(scopeKey, command);
    }
    operation.current = command;
    command.active = true;
    setBusy(true);
    setMessage("");
    setSuccess("");
    setRestoredResult(null);
    setConflict(false);
    const pending = command;
    const completion: Promise<Completion> = Promise.resolve()
      .then(pending.execute)
      .then((saved): CommandResult => {
        const { position, rubric, ...rest } = saved;
        if (!position && !Number.isInteger(saved.positionRevision))
          throw new Error("POSITION_COMMAND_RESPONSE_INVALID");
        return {
          ...rest,
          ...(position ? { position: positionRecord(position) } : {}),
          ...(rubric ? { rubric: rubricRecord(rubric) } : {}),
        };
      })
      .then(
        (value) => {
          pending.active = false;
          return { ok: true, value };
        },
        (error: unknown) => {
          pending.active = false;
          return { ok: false, error };
        },
      );
    pending.completion = completion;
    const outcome = await completion;
    if (pending.completion === completion) reconcile(pending, outcome);
  }

  function choose(id: string | null) {
    if (selectionLocked) return false;
    if (id === selected) {
      // Re-selecting is not leaving a draft. Retry only an unavailable read;
      // an in-flight load or current detail must retain its state unchanged.
      if (
        !loading &&
        (readFailed || (id === null ? !page : position?.id !== id))
      )
        setSerial((value) => value + 1);
      return true;
    }
    if (
      dirty &&
      !window.confirm("Nội dung chưa lưu. Bạn muốn rời phần đang sửa?")
    )
      return false;
    setSelected(id);
    resetEditorState();
    setSuccess("");
    setDeferredQuickNotice(null);
    return true;
  }

  function handleOpenDeferredPosition() {
    if (!deferredQuickNotice) return;
    const { positionId, message: noticeMessage } = deferredQuickNotice;
    if (choose(positionId)) {
      setDeferredQuickNotice(null);
      setSuccess(noticeMessage);
      focusSelectedHeadingRef.current = true;
    }
  }

  // Opens a position created for this company while its workspace was away,
  // or holds it in a notice while a draft or a command keeps the selection.
  // On mount the restored draft decides; later, the draft on screen.
  const takeQuickHandoff = useCallback(
    (onMount: boolean): boolean => {
      const handoff = consumeQuickPositionHandoff(authority, companyId);
      if (!handoff) return false;
      const restoredSnapshot = onMount ? restored.current : undefined;
      const hasRestoredDirty = restoredSnapshot
        ? restoredSnapshot.dirty
        : dirtyRef.current || aiDraftRef.current !== null;
      if (selectionLockedRef.current || hasRestoredDirty) {
        setMessage("");
        setRestoredResult(null);
        setSuccess("");
        setDeferredQuickNotice({
          message: handoff.message,
          positionId: handoff.positionId,
        });
        return true;
      }
      resetEditorState();
      setDeferredQuickNotice(null);
      setSelected(handoff.positionId);
      setMessage("");
      setSuccess(handoff.message);
      focusSelectedHeadingRef.current = true;
      return true;
    },
    [authority, companyId, resetEditorState],
  );

  useEffect(() => {
    takeQuickHandoff(true);
  }, [takeQuickHandoff]);

  // A run that outlived its dialog settles: what it kept is read afresh, a
  // position it created is shown as the dialog would have, and an error it
  // stopped on is shown since the dialog could not.
  useEffect(() => {
    if (quickRun === null) return;
    let active = true;
    void quickRun.then((created) => {
      if (!active) return;
      const kept = keptQuickPositionProgress(session, companyId);
      setQuickCreateCheckpoint(
        kept?.checkpoint ?? createQuickCreateCheckpoint(),
      );
      setQuickCreateDraft(kept?.draft ?? null);
      setQuickRunFailure(quickPositionFailure(session, companyId));
      setQuickRun(null);
      setSerial((value) => value + 1);
      if (created === null || staffAuthorityKey(session) !== authority) return;
      if (!takeQuickHandoff(false)) {
        setMessage("");
        setRestoredResult(null);
        setSuccess(
          created.companyId !== companyId && created.companyName !== ""
            ? `${createdQuickPositionMessage(created)} Vị trí thuộc công ty ${created.companyName}.`
            : createdQuickPositionMessage(created),
        );
      }
    });
    return () => {
      active = false;
    };
  }, [quickRun, session, authority, companyId, takeQuickHandoff]);

  useEffect(() => {
    return () => {
      if (!authority || staffAuthorityKey(session) !== authority) {
        clearQuickPositionHandoff();
      }
    };
  }, [session, authority]);

  useEffect(() => {
    if (!focusSelectedHeadingRef.current || selected === null) return;
    if (appearance === "reference") {
      const frame = requestAnimationFrame(() => {
        const root = workspaceRootRef.current;
        if (!root) return;
        if (!loading && position?.id === selected) {
          const heading = root.querySelector<HTMLElement>(
            ".staff-position-detail .staff-position-header h2, .staff-position-detail h2",
          );
          if (heading) {
            heading.tabIndex = -1;
            heading.focus();
            focusSelectedHeadingRef.current = false;
          }
          return;
        }
        const loadingHeading = root.querySelector<HTMLElement>(
          ".staff-position-detail h2",
        );
        if (loadingHeading) {
          loadingHeading.tabIndex = -1;
          loadingHeading.focus();
        }
      });
      return () => {
        cancelAnimationFrame(frame);
      };
    }
    if (loading || position?.id !== selected) return;
    const frame = requestAnimationFrame(() => {
      if (authoringPositionHeadingRef.current) {
        authoringPositionHeadingRef.current.focus();
        focusSelectedHeadingRef.current = false;
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [appearance, selected, position, loading]);

  useEffect(() => {
    if (selected || loading || !focusCreation.current) return;
    const frame = requestAnimationFrame(() => {
      const input = creationFormRef.current?.querySelector("input");
      if (input && !input.disabled) {
        input.focus();
        focusCreation.current = false;
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [selected, loading]);

  async function more(kind: "jd" | "source" | "rubric") {
    if (!selected || loading || busy || uncertain) return;
    const epoch = view.current;
    const ticket = session.ticket();
    setLoading(true);
    try {
      const client = session.client();
      const path = { company_id: companyId, position_id: selected };
      if (kind === "jd") {
        const result = await read(
          client.GET(
            "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions",
            {
              params: {
                path,
                query: { after_version: jdAfter },
              },
            },
          ),
        );
        if (
          alive.current &&
          view.current === epoch &&
          session.isCurrent(ticket) &&
          authority === staffAuthorityKey(session)
        ) {
          setJds((old) => [...old, ...result.items]);
          setJdAfter(result.next_after_version);
        }
      } else if (kind === "source") {
        const result = await read(
          client.GET(
            "/staff/v1/companies/{company_id}/positions/{position_id}/job-source-versions",
            {
              params: {
                path,
                query: { after_version: sourceAfter },
              },
            },
          ),
        );
        if (
          alive.current &&
          view.current === epoch &&
          session.isCurrent(ticket) &&
          authority === staffAuthorityKey(session)
        ) {
          setSources((old) => [...old, ...result.items]);
          setSourceAfter(result.next_after_version);
        }
      } else {
        const result = await read(
          client.GET(
            "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions",
            {
              params: {
                path,
                query: { after_version: rubricAfter },
              },
            },
          ),
        );
        if (
          alive.current &&
          view.current === epoch &&
          session.isCurrent(ticket) &&
          authority === staffAuthorityKey(session)
        ) {
          setRubrics((old) => [...old, ...result.items.map(rubricRecord)]);
          setRubricAfter(result.next_after_version);
        }
      }
    } catch (error) {
      if (alive.current && view.current === epoch)
        setMessage(
          error instanceof RequestFailure
            ? error.message
            : "Chưa tải được lịch sử.",
        );
    } finally {
      if (alive.current && view.current === epoch) setLoading(false);
    }
  }

  // Each end of the dialog writes the kept progress before React commits, so a
  // navigation that follows at once neither loses it nor restores a stale one.
  function handleQuickPartialClose(nextCheckpoint: QuickCreateCheckpoint) {
    keepQuickPositionProgress(session, authority, companyId, {
      checkpoint: nextCheckpoint,
      draft: quickCreateDraft,
    });
    setQuickCreateCheckpoint(nextCheckpoint);
    setQuickCreateOpen(false);
    if (
      nextCheckpoint.companyId !== null ||
      nextCheckpoint.positionId !== null
    ) {
      setSerial((value) => value + 1);
    }
  }

  function handleQuickOpenCreatedCompany(targetCompanyId: string) {
    keepQuickPositionProgress(session, authority, companyId, null);
    setQuickCreateOpen(false);
    setQuickCreateCheckpoint(createQuickCreateCheckpoint());
    setQuickCreateDraft(null);
    if (targetCompanyId === companyId) {
      setSerial((value) => value + 1);
      return;
    }
    if (typeof window !== "undefined") {
      const section = appearance === "reference" ? "positions" : "companies";
      window.location.hash = `#${section}/${encodeURIComponent(targetCompanyId)}`;
    }
  }

  // Opens the dialog on the kept progress; a failure notice it replaces goes.
  function openQuickCreate() {
    if (busy || uncertain || quickRunPending) return;
    keepQuickPositionFailure(session, authority, companyId, null);
    setQuickRunFailure(null);
    setDroppedQuickProgress(null);
    setQuickCreateOpen(true);
  }

  function handleQuickCreated(created: QuickPositionCreated) {
    keepQuickPositionProgress(session, authority, companyId, null);
    setQuickCreateOpen(false);
    setQuickCreateCheckpoint(createQuickCreateCheckpoint());
    setQuickCreateDraft(null);
    const createdMessage = createdQuickPositionMessage(created);
    if (created.companyId === companyId) {
      if (
        selectionLocked ||
        ((dirty || aiDraft !== null) &&
          (typeof window === "undefined" ||
            !window.confirm(
              "Nội dung đang soạn chưa lưu sẽ bị bỏ qua nếu mở vị trí vừa tạo. Bạn có muốn tiếp tục?",
            )))
      ) {
        setMessage("");
        setRestoredResult(null);
        setSuccess("");
        setDeferredQuickNotice({
          message: createdMessage,
          positionId: created.positionId,
        });
        setSerial((value) => value + 1);
        return;
      }
      resetEditorState();
      setDeferredQuickNotice(null);
      setMessage("");
      setSuccess(createdMessage);
      setSelected(created.positionId);
      focusSelectedHeadingRef.current = true;
      setSerial((value) => value + 1);
      return;
    }
    if (authority) {
      saveQuickPositionHandoff({
        authority,
        companyId: created.companyId,
        positionId: created.positionId,
        message: createdMessage,
      });
    }
    if (typeof window !== "undefined") {
      const section = appearance === "reference" ? "positions" : "companies";
      window.location.hash = `#${section}/${encodeURIComponent(created.companyId)}`;
    }
  }

  function saveJd(status: "draft" | "approved") {
    if (!position) return;
    const payload = {
      expected_revision: position.revision,
      previous_jd_id: position.current_jd_id,
      content: jdContent,
      source: jdSource,
      reference_date: referenceDate || null,
      status,
    };
    void send((key) =>
      read(
        session
          .client()
          .POST(
            "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions",
            {
              params: {
                path: detailParams,
                header: { "Idempotency-Key": key },
              },
              body: payload,
            },
          ),
      ),
    );
  }

  const disabled =
    !canWrite ||
    busy ||
    uncertain ||
    loading ||
    conflict ||
    archived ||
    !!position?.archived_at;
  const creationForm = page && (
    <form
      ref={creationFormRef}
      className="position-create"
      onSubmit={(event) => {
        event.preventDefault();
        const payload = { title };
        void send(async (key) => {
          const saved = await read(
            session
              .client()
              .POST("/staff/v1/companies/{company_id}/positions", {
                params: {
                  path: { company_id: companyId },
                  header: { "Idempotency-Key": key },
                },
                body: payload,
              }),
          );
          return { position: saved.position, created: true };
        });
      }}
    >
      <Field label="Tên vị trí mới">
        <Input
          required
          value={title}
          disabled={disabled}
          maxLength={page.constraints.title_characters}
          onChange={(_, d) => {
            setTitle(d.value);
          }}
        />
      </Field>
      <Button type="submit" disabled={disabled}>
        Tạo vị trí
      </Button>
    </form>
  );
  // The created position waits here while a draft or an unconfirmed command
  // keeps the current selection; the button opens it once choose() allows.
  // The notice is a live region: the hint names only an unconfirmed command,
  // not the brief busy state of every save.
  const deferredQuickNoticeView = deferredQuickNotice ? (
    <StateNotice kind="success" title={deferredQuickNotice.message}>
      {uncertain && (
        <p>Mở được vị trí này sau khi thao tác đang chờ đã được xác nhận.</p>
      )}
      <div className="quick-position-inline-actions">
        <Button
          type="button"
          disabledFocusable={selectionLocked}
          onClick={() => {
            if (selectionLocked) return;
            handleOpenDeferredPosition();
          }}
        >
          Mở vị trí vừa tạo
        </Button>
      </div>
    </StateNotice>
  ) : null;
  // Stays mounted while the dialog is open (the modal makes it inert), so the
  // dialog can give focus back to its button when it was opened from here.
  const quickProgressNotice =
    canRead && canQuickCreate && quickRunPending ? (
      <StateNotice
        kind="info"
        title="Lần tạo vị trí nhanh trước vẫn đang chờ máy chủ trả lời"
      >
        <p>
          Kết quả sẽ hiện ở đây khi có. Nút Tạo vị trí nhanh tạm khóa đến lúc đó
          để không tạo trùng.
        </p>
      </StateNotice>
    ) : canRead && canQuickCreate && quickRunFailure !== null ? (
      <StateNotice kind="error" title="Lần tạo vị trí nhanh trước chưa xong">
        <p>{quickRunFailure}</p>
        <p>
          {quickCreateCheckpoint.positionId !== null
            ? "Vị trí đã được tạo nhưng mô tả công việc chưa lưu. "
            : quickCreateCheckpoint.companyId !== null
              ? "Công ty đã được tạo nhưng vị trí chưa được tạo. "
              : ""}
          Nội dung đã gửi vẫn được giữ. Để thử lại, mở Tạo vị trí nhanh và gửi
          đúng nội dung đó: máy chủ có thể đã nhận lần trước, sửa nội dung có
          thể tạo trùng.
        </p>
        <div className="quick-position-inline-actions">
          <Button
            type="button"
            disabledFocusable={busy || uncertain}
            onClick={openQuickCreate}
          >
            Thử lại tạo vị trí nhanh
          </Button>
        </div>
      </StateNotice>
    ) : canRead &&
      canQuickCreate &&
      (quickCreateCheckpoint.companyId !== null ||
        quickCreateCheckpoint.positionId !== null) ? (
      <StateNotice
        kind="info"
        live={false}
        title="Đang giữ tiến trình tạo vị trí nhanh"
      >
        <p>
          {quickCreateCheckpoint.positionId !== null
            ? "Vị trí đã được tạo nhưng mô tả công việc chưa lưu."
            : "Công ty đã được tạo nhưng vị trí chưa được tạo."}{" "}
          Tiếp tục để hoàn tất mà không tạo trùng.
        </p>
        <div className="quick-position-inline-actions">
          <Button
            type="button"
            disabledFocusable={busy || uncertain}
            onClick={openQuickCreate}
          >
            Tiếp tục tạo vị trí nhanh
          </Button>
        </div>
      </StateNotice>
    ) : droppedQuickProgress !== null && canRead && canQuickCreate ? (
      <StateNotice kind="info" title="Đã bỏ tiến trình tạo vị trí nhanh">
        <p>{droppedQuickProgress}</p>
      </StateNotice>
    ) : null;
  const authoring = (
    <section
      className="position-workspace"
      aria-label="Vị trí và tiêu chí đánh giá"
    >
      {canRead &&
      canQuickCreate &&
      (appearance === "authoring" || !selected) ? (
        <div ref={quickTriggerRef} className="quick-position-heading">
          <h2>
            {appearance === "reference" && !selected
              ? "Tạo vị trí mới"
              : "Vị trí và tiêu chí đánh giá"}
          </h2>
          <Button
            type="button"
            appearance="primary"
            disabledFocusable={busy || uncertain || quickRunPending}
            onClick={openQuickCreate}
          >
            Tạo vị trí nhanh
          </Button>
        </div>
      ) : (
        <h2>
          {appearance === "reference" && !selected
            ? "Tạo vị trí mới"
            : "Vị trí và tiêu chí đánh giá"}
        </h2>
      )}
      {message && appearance === "authoring" && (
        <StateNotice kind="error" title={message} />
      )}
      {successMessage && appearance === "authoring" && (
        <StateNotice kind="success" title={successMessage} />
      )}
      {appearance === "authoring" && deferredQuickNoticeView}
      {appearance === "authoring" && quickProgressNotice}
      {uncertain && appearance === "authoring" && (
        <Button
          disabled={busy}
          onClick={() => {
            void send();
          }}
        >
          Kiểm tra lại thao tác
        </Button>
      )}
      {conflict && !(appearance === "reference" && restoreConflict) && (
        <StateNotice kind="info" title="Dữ liệu đã thay đổi">
          <p>
            {restoreConflict
              ? "Vị trí đã thay đổi. Đọc bản mới và kiểm tra trạng thái trước khi xác nhận khôi phục."
              : "Nội dung đang sửa được giữ lại. Chọn “Đọc bản mới”, đối chiếu thay đổi rồi chọn “Áp dụng lại” nếu muốn lưu bản sửa của bạn."}
          </p>
          <Button
            disabled={busy}
            onClick={() => {
              setSerial((value) => value + 1);
            }}
          >
            Đọc bản mới
          </Button>
          <Button
            disabled={busy || loading || (rubricEditor && rubricAfter !== null)}
            onClick={() => {
              if (rubricEditor) setDefinitionBase(rubrics.at(-1)?.id ?? null);
              setReviewed([]);
              setConflict(false);
              setRestoreConflict(false);
              setMessage(
                "Đã chọn áp dụng lại trên phiên bản đang hiển thị. Kiểm tra nội dung rồi bấm lưu.",
              );
            }}
          >
            Áp dụng lại
          </Button>
        </StateNotice>
      )}
      {loading && appearance === "authoring" && (
        <StateNotice kind="loading" title="Đang tải thông tin vị trí…" />
      )}
      {dirty && <p>Có nội dung chưa lưu.</p>}
      {!selected ? (
        <>
          {creationForm}
          {appearance === "authoring" && (
            <>
              <form
                className="position-actions"
                onSubmit={(event) => {
                  event.preventDefault();
                  setAfter(null);
                  setQuery(search);
                }}
              >
                <Field label="Tìm vị trí">
                  <Input
                    value={search}
                    disabled={busy || uncertain}
                    onChange={(_, d) => {
                      setSearch(d.value);
                    }}
                  />
                </Field>
                <Button type="submit" disabled={busy || uncertain}>
                  Tìm
                </Button>
                <Checkbox
                  checked={includeArchived}
                  label="Gồm vị trí đã lưu trữ"
                  onChange={(_, d) => {
                    setIncludeArchived(d.checked === true);
                    setAfter(null);
                  }}
                />
              </form>
              {page?.items.length === 0 && (
                <StateNotice kind="empty" title="Chưa có vị trí phù hợp" />
              )}
              <table className="position-list">
                <thead>
                  <tr>
                    <th scope="col">Vị trí</th>
                    <th scope="col">Mô tả công việc</th>
                    <th scope="col">Bộ tiêu chí</th>
                  </tr>
                </thead>
                <tbody>
                  {page?.items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <Button
                          disabled={busy || uncertain}
                          onClick={() => {
                            choose(item.id);
                          }}
                        >
                          {item.title}
                        </Button>
                      </td>
                      <td>
                        {item.readiness.authored_requirements === "approved"
                          ? "Đã duyệt"
                          : "Chưa duyệt"}
                      </td>
                      <td>
                        {item.readiness.rubric_id
                          ? "Đã duyệt bộ tiêu chí"
                          : "Chưa có bộ tiêu chí hiện hành"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="position-actions">
                {after && (
                  <Button
                    onClick={() => {
                      setAfter(null);
                    }}
                  >
                    Trang đầu
                  </Button>
                )}
                {page?.next_after && (
                  <Button
                    onClick={() => {
                      setAfter(page.next_after);
                    }}
                  >
                    Trang tiếp
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <Button
            disabled={busy || uncertain}
            onClick={() => {
              choose(null);
            }}
          >
            Về danh sách vị trí
          </Button>
          {position && (
            <>
              <h3
                ref={authoringPositionHeadingRef}
                tabIndex={-1}
                className="quick-position-focus-heading"
              >
                {position.title}
              </h3>
              <p>
                Phiên bản {position.revision}.{" "}
                {position.readiness.rubric_id
                  ? "Đã có mô tả công việc và bộ tiêu chí được duyệt."
                  : "Chưa có bộ tiêu chí gắn với mô tả công việc hiện tại."}
              </p>
              <form
                className="position-actions"
                onSubmit={(event) => {
                  event.preventDefault();
                  const payload = {
                    expected_revision: position.revision,
                    title,
                  };
                  void send((key) =>
                    read(
                      session
                        .client()
                        .POST(
                          "/staff/v1/companies/{company_id}/positions/{position_id}",
                          {
                            params: {
                              path: detailParams,
                              header: { "Idempotency-Key": key },
                            },
                            body: payload,
                          },
                        ),
                    ),
                  );
                }}
              >
                <Field label="Tên vị trí để sửa">
                  <Input
                    value={title}
                    disabled={disabled}
                    onChange={(_, d) => {
                      setTitle(d.value);
                    }}
                  />
                </Field>
                <Button disabled={disabled || !title} type="submit">
                  Lưu tên
                </Button>
                <Button
                  disabled={disabled}
                  onClick={() => {
                    setTitle(position.title);
                  }}
                >
                  Dùng tên đã lưu
                </Button>
              </form>
              {position.archived_at && (
                <StateNotice kind="info" title="Vị trí đã lưu trữ">
                  <p>
                    Lịch sử được giữ theo quyền hiện tại. Hồ sơ ứng tuyển liên
                    quan giữ trạng thái riêng.
                  </p>
                  {archived && (
                    <p>Cần khôi phục công ty trước khi khôi phục vị trí.</p>
                  )}
                  {appearance === "authoring" && (
                    <RestoreButton
                      disabled={
                        !canWrite ||
                        busy ||
                        uncertain ||
                        loading ||
                        conflict ||
                        archived
                      }
                      onClick={() => {
                        setRestoreAsked(true);
                      }}
                    >
                      Khôi phục vị trí
                    </RestoreButton>
                  )}
                </StateNotice>
              )}
              {restoreAsked && (
                <RestoreDialog
                  title="Khôi phục vị trí"
                  description={`Xác nhận khôi phục ${position.title} ở phiên bản ${String(position.revision)}. Hồ sơ ứng tuyển liên quan giữ trạng thái riêng.`}
                  onClose={() => {
                    setRestoreAsked(false);
                  }}
                >
                  {busy && (
                    <p role="status">
                      Đang chờ máy chủ xác nhận. Có thể đóng hộp thoại và tiếp
                      tục thao tác sau.
                    </p>
                  )}
                  {uncertain && (
                    <p role="status">
                      Chưa xác nhận kết quả. Thử lại dùng đúng nội dung và khóa
                      của lần gửi trước.
                    </p>
                  )}
                  {message && <p role="alert">{message}</p>}
                  <DialogFooter>
                    <RestoreButton
                      variant="outline"
                      onClick={() => {
                        setRestoreAsked(false);
                      }}
                    >
                      Đóng
                    </RestoreButton>
                    <RestoreButton
                      disabled={
                        !canWrite ||
                        busy ||
                        loading ||
                        conflict ||
                        archived ||
                        !position.archived_at
                      }
                      onClick={() => {
                        if (map.has(scopeKey)) {
                          void send();
                          return;
                        }
                        const path = {
                          company_id: companyId,
                          position_id: position.id,
                        };
                        const body: PositionRestore = {
                          expected_revision: position.revision,
                        };
                        void send(
                          (key) =>
                            read(
                              session
                                .client()
                                .POST(
                                  "/staff/v1/companies/{company_id}/positions/{position_id}/restore",
                                  {
                                    params: {
                                      path,
                                      header: { "Idempotency-Key": key },
                                    },
                                    body,
                                  },
                                ),
                            ),
                          "restore",
                        );
                      }}
                    >
                      {busy
                        ? "Đang khôi phục…"
                        : uncertain
                          ? "Thử lại cùng thao tác"
                          : "Xác nhận khôi phục vị trí"}
                    </RestoreButton>
                  </DialogFooter>
                </RestoreDialog>
              )}
              {!position.archived_at && (
                <div className="position-actions">
                  <Button
                    disabled={disabled}
                    onClick={() => {
                      setArchiveAsked(true);
                    }}
                  >
                    Lưu trữ vị trí
                  </Button>
                  {archiveAsked && (
                    <>
                      <span>
                        Vị trí sẽ ngừng nhận chỉnh sửa; lịch sử được giữ lại.
                      </span>
                      <Button
                        disabled={disabled}
                        onClick={() => {
                          const payload = {
                            expected_revision: position.revision,
                          };
                          void send((key) =>
                            read(
                              session
                                .client()
                                .POST(
                                  "/staff/v1/companies/{company_id}/positions/{position_id}/archive",
                                  {
                                    params: {
                                      path: detailParams,
                                      header: { "Idempotency-Key": key },
                                    },
                                    body: payload,
                                  },
                                ),
                            ),
                          );
                        }}
                      >
                        Xác nhận lưu trữ vị trí
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() => {
                          setArchiveAsked(false);
                        }}
                      >
                        Giữ vị trí hoạt động
                      </Button>
                    </>
                  )}
                </div>
              )}
              <details>
                <summary>JD đã lưu và lịch sử</summary>
                {jds.map((jd) => (
                  <article key={jd.id} className="position-saved">
                    <h4>
                      JD {jd.version}:{" "}
                      {jd.status === "approved" ? "đã duyệt" : "nháp"}
                      {position.current_jd_id === jd.id ? " (đang dùng)" : ""}
                    </h4>
                    <pre>{jd.content}</pre>
                    <p>
                      Nguồn: {jd.source ?? "Chưa có thuộc tính nguồn lịch sử"}.
                      Ngày tham chiếu:{" "}
                      {jd.reference_date
                        ? formatDate(jd.reference_date)
                        : "Không dùng ngày"}
                      .
                    </p>
                    <Button
                      disabled={disabled}
                      onClick={() => {
                        setJdContent(jd.content);
                        setJdSource(jd.source ?? "");
                        setReferenceDate(jd.reference_date ?? "");
                      }}
                    >
                      Soạn bản mới từ JD {jd.version}
                    </Button>
                  </article>
                ))}
                {jdAfter && (
                  <Button
                    onClick={() => {
                      void more("jd");
                    }}
                  >
                    Thêm lịch sử JD
                  </Button>
                )}
              </details>
              <fieldset disabled={disabled}>
                <legend>Soạn phiên bản JD mới</legend>
                <Field label="Nội dung JD">
                  <Textarea
                    value={jdContent}
                    maxLength={page?.constraints.jd_content_characters}
                    onChange={(_, d) => {
                      setJdContent(d.value);
                    }}
                  />
                </Field>
                <Field label="Nguồn JD">
                  <Input
                    value={jdSource}
                    maxLength={page?.constraints.jd_source_characters}
                    onChange={(_, d) => {
                      setJdSource(d.value);
                    }}
                  />
                </Field>
                <Field
                  label="Ngày tham chiếu cố định"
                  hint="YYYY-MM-DD hoặc để trống nếu không dùng ngày."
                >
                  <Input
                    value={referenceDate}
                    onChange={(_, d) => {
                      setReferenceDate(d.value);
                    }}
                  />
                </Field>
                <div className="position-actions">
                  {(["draft", "approved"] as const).map((status) => (
                    <Button
                      key={status}
                      onClick={() => {
                        if (position.readiness.rubric_id) {
                          setJdAsked(status);
                          return;
                        }
                        saveJd(status);
                      }}
                    >
                      {status === "draft" ? "Lưu nháp JD" : "Duyệt JD mới"}
                    </Button>
                  ))}
                </div>
              </fieldset>
              {jdAsked && (
                <RestoreDialog
                  title={jdAsked === "draft" ? "Lưu nháp JD" : "Duyệt JD mới"}
                  description="Bộ tiêu chí đang dùng được duyệt theo JD hiện tại. Sau khi lưu JD mới, vị trí sẽ không còn bộ tiêu chí hiện hành và không nhận hồ sơ ứng tuyển mới cho tới khi bạn duyệt một bộ tiêu chí theo JD mới."
                  onClose={() => {
                    setJdAsked(null);
                  }}
                >
                  <DialogFooter>
                    <RestoreButton
                      variant="outline"
                      onClick={() => {
                        setJdAsked(null);
                      }}
                    >
                      Giữ JD hiện tại
                    </RestoreButton>
                    <RestoreButton
                      disabled={disabled}
                      onClick={() => {
                        const status = jdAsked;
                        setJdAsked(null);
                        saveJd(status);
                      }}
                    >
                      {jdAsked === "draft"
                        ? "Vẫn lưu nháp JD"
                        : "Vẫn duyệt JD mới"}
                    </RestoreButton>
                  </DialogFooter>
                </RestoreDialog>
              )}
              <details>
                <summary>Nguồn năng lực và kiến thức của vị trí</summary>
                {sources.map((source) => (
                  <article className="position-saved" key={source.id}>
                    <h4>
                      {source.title}, bản {source.version} (
                      {source.status === "approved" ? "đã duyệt" : "nháp"})
                    </h4>
                    <pre>{source.content}</pre>
                    <p>
                      Xuất xứ: {source.provenance}. Giấy phép: {source.license}.
                    </p>
                    <details>
                      <summary>
                        Thông tin phiên bản nguồn {source.version}
                      </summary>
                      <p>
                        Mã phiên bản: {source.id}. Bản trước:{" "}
                        {source.previous_id ?? "không có"}.
                      </p>
                      <p>
                        Mã người soạn: {source.author_id}. Mã người duyệt:{" "}
                        {source.approved_by ?? "chưa có"}.
                      </p>
                      <p>
                        Thời điểm ghi nhận: {formatTimestamp(source.created_at)}
                        . Dấu nội dung: {source.definition_digest}.
                      </p>
                    </details>
                    <Button
                      disabled={disabled}
                      onClick={() => {
                        setSourceBase(source.id);
                        setSourceDraft({
                          title: source.title,
                          content: source.content,
                          provenance: source.provenance,
                          license: source.license,
                        });
                      }}
                    >
                      Soạn bản nguồn mới
                    </Button>
                  </article>
                ))}
                {sourceAfter && (
                  <Button
                    onClick={() => {
                      void more("source");
                    }}
                  >
                    Thêm lịch sử nguồn
                  </Button>
                )}
                <fieldset disabled={disabled}>
                  <legend>
                    {sourceBase ? "Phiên bản nguồn mới" : "Nguồn mới"}
                  </legend>
                  {(
                    [
                      { key: "title", label: "Tên nguồn" },
                      { key: "content", label: "Nội dung nguồn" },
                      { key: "provenance", label: "Xuất xứ nguồn" },
                      { key: "license", label: "Giấy phép / quyền sử dụng" },
                    ] as const
                  ).map((field) => (
                    <Field key={field.key} label={field.label}>
                      <Textarea
                        value={sourceDraft[field.key]}
                        maxLength={bounds?.text_characters}
                        onChange={(_, d) => {
                          setSourceDraft((old) => ({
                            ...old,
                            [field.key]: d.value,
                          }));
                        }}
                      />
                    </Field>
                  ))}
                  <div className="position-actions">
                    {(["draft", "approved"] as const).map((status) => (
                      <Button
                        key={status}
                        onClick={() => {
                          const payload: SourceWrite = {
                            ...sourceDraft,
                            expected_revision: position.revision,
                            previous_id: sourceBase,
                            status,
                          };
                          void send(async (key) => {
                            const saved = await read(
                              session
                                .client()
                                .POST(
                                  "/staff/v1/companies/{company_id}/positions/{position_id}/job-source-versions",
                                  {
                                    params: {
                                      path: detailParams,
                                      header: { "Idempotency-Key": key },
                                    },
                                    body: payload,
                                  },
                                ),
                            );
                            if (!saved.source)
                              throw new Error(
                                "SOURCE_COMMAND_RESPONSE_INVALID",
                              );
                            return {
                              positionRevision: saved.position_revision,
                              source: saved.source,
                            };
                          });
                        }}
                      >
                        {status === "draft"
                          ? "Lưu nháp nguồn"
                          : "Duyệt nguồn mới"}
                      </Button>
                    ))}
                  </div>
                </fieldset>
              </details>
              <details>
                <summary>Bộ tiêu chí đã lưu và lịch sử</summary>
                {rubrics.map((rubric) => (
                  <article key={rubric.id} className="position-saved">
                    <h4>
                      {rubric.definition.title}, bản {rubric.version} (
                      {rubric.status === "approved" ? "đã duyệt" : "nháp"})
                    </h4>
                    <p>Tổng trọng số đã lưu: {rubric.quality.weight_total}.</p>
                    <p>
                      JD tham chiếu:{" "}
                      {jds.find((jd) => jd.id === rubric.definition.jd_id)
                        ?.version ?? "bản lịch sử chưa tải"}
                      . Người duyệt:{" "}
                      {rubric.approved_by ? "đã ghi nhận" : "chưa có"}.
                    </p>
                    <details>
                      <summary>
                        Thông tin phiên bản bộ tiêu chí {rubric.version}
                      </summary>
                      <p>
                        Mã phiên bản: {rubric.id}. Bản trước:{" "}
                        {rubric.previous_id ?? "không có"}.
                      </p>
                      <p>
                        Mã người soạn: {rubric.author_id}. Mã người duyệt:{" "}
                        {rubric.approved_by ?? "chưa có"}.
                      </p>
                      <p>
                        Thời điểm ghi nhận: {formatTimestamp(rubric.created_at)}
                        . Dấu nội dung: {rubric.definition_digest}.
                      </p>
                      <p>
                        Chính sách gắn với phiên bản này:{" "}
                        {rubric.policy_id ?? "chưa có"}.
                      </p>
                      <p>
                        Mã cấu hình chấm điểm dự kiến:{" "}
                        {rubric.definition.declared_engine?.profile_reference ??
                          "chưa khai báo"}
                        .
                      </p>
                    </details>
                    <ul>
                      {rubric.definition.criteria.map((criterion) => (
                        <li key={criterion.key}>
                          {criterion.title}, trọng số {criterion.weight}
                          <p>{criterion.description}</p>
                          <p>
                            Bằng chứng yêu cầu: {criterion.evidence_requirement}
                          </p>
                          <p>
                            Điều kiện bắt buộc:{" "}
                            {criterion.mandatory?.kind === "minimum_level"
                              ? `ít nhất mức ${String(criterion.mandatory.level)}`
                              : criterion.mandatory?.kind === "evidence_present"
                                ? "phải có bằng chứng"
                                : "không có"}
                            .
                          </p>
                          <ul aria-label={`Nguồn đã gắn: ${criterion.title}`}>
                            {criterion.source_ids.map((id) => {
                              const source = sources.find(
                                (item) => item.id === id,
                              );
                              return (
                                <li key={id}>
                                  {source
                                    ? `${source.title}, bản ${String(source.version)}`
                                    : "Nguồn lịch sử chưa tải"}{" "}
                                  <details>
                                    <summary>Mã nguồn để tra cứu</summary>
                                    <p>{id}</p>
                                  </details>
                                </li>
                              );
                            })}
                          </ul>
                          <ol>
                            {criterion.levels.map((level) => (
                              <li key={level.level}>
                                Mức {level.level}: {level.description}
                                {level.duration && (
                                  <p>
                                    Khoảng tháng đã khai báo:{" "}
                                    {level.duration.lower_closed ? "[" : "("}
                                    {level.duration.lower};{" "}
                                    {level.duration.upper ?? "không giới hạn"}
                                    {level.duration.upper_closed ? "]" : ")"}.
                                  </p>
                                )}
                              </li>
                            ))}
                          </ol>
                        </li>
                      ))}
                    </ul>
                    {rubric.definition.policy ? (
                      <section
                        aria-label={`Chính sách đã lưu của bộ tiêu chí ${String(rubric.version)}`}
                      >
                        <h5>Chính sách khuyến nghị đã lưu</h5>
                        <ol>
                          {rubric.definition.policy.intervals.map(
                            (interval) => (
                              <li
                                key={`${interval.lower_closed ? "[" : "("}${interval.lower};${interval.upper}${interval.upper_closed ? "]" : ")"}`}
                              >
                                {interval.lower_closed ? "[" : "("}
                                {interval.lower}; {interval.upper}
                                {interval.upper_closed ? "]" : ")"}:{" "}
                                {recommendationLabel(interval.recommendation)}.
                              </li>
                            ),
                          )}
                        </ol>
                        <p>
                          Khi không đạt điều kiện bắt buộc:{" "}
                          {rubric.definition.policy.mandatory_fail === "loai"
                            ? "loại"
                            : "xem xét"}
                          .
                        </p>
                        <p>
                          Thiếu chính sách hoặc chưa rõ bằng chứng có trọng số /
                          điều kiện bắt buộc: chờ xác minh.
                        </p>
                        <p>
                          {rubric.definition.policy.precedence
                            ? "Thứ tự đã khai báo: thiếu chính sách → chưa rõ bằng chứng → không đạt điều kiện bắt buộc → khoảng điểm chính xác."
                            : "Phiên bản phát triển này chưa khai báo thứ tự xử lý; cần soạn phiên bản mới trước khi duyệt lại."}
                        </p>
                      </section>
                    ) : (
                      <p>Chưa có chính sách khuyến nghị.</p>
                    )}
                    <Button
                      disabled={disabled || rubricAfter !== null}
                      onClick={() => {
                        setDefinition(structuredClone(rubric.definition));
                        setAiDraft(null);
                        setDefinitionBase(rubrics.at(-1)?.id ?? null);
                        setReport(rubric.quality);
                        setReviewed([]);
                        setRubricEditor(true);
                      }}
                    >
                      Soạn bản mới từ bộ tiêu chí {rubric.version}
                    </Button>
                  </article>
                ))}
                {rubricAfter && (
                  <Button
                    onClick={() => {
                      void more("rubric");
                    }}
                  >
                    Thêm lịch sử bộ tiêu chí
                  </Button>
                )}
              </details>
              <Button
                disabled={disabled || rubricAfter !== null}
                onClick={() => {
                  setDefinition(blankDefinition());
                  setAiDraft(null);
                  setDefinitionBase(rubrics.at(-1)?.id ?? null);
                  setReport(null);
                  setReviewed([]);
                  setRubricEditor(true);
                }}
              >
                Soạn bộ tiêu chí mới
              </Button>
              {canWrite && !position.archived_at && (
                <RubricAssistant
                  key={position.id}
                  session={session}
                  companyId={companyId}
                  positionId={position.id}
                  jds={jds}
                  sources={sources}
                  defaultJdId={position.current_jd_id ?? jds.at(-1)?.id ?? ""}
                  disabled={disabled || rubricAfter !== null}
                  onApply={(next, result) => {
                    setAiDraft(next);
                    setDefinitionBase(rubrics.at(-1)?.id ?? null);
                    setReport(result.quality);
                    setReviewed([]);
                    setRubricEditor(true);
                  }}
                />
              )}
              {rubricEditor && bounds && (
                <>
                  <RubricForm
                    initialDefinition={aiDraft}
                    value={definition}
                    change={(next) => {
                      setDefinition(next);
                      setReviewed([]);
                    }}
                    jds={jds}
                    sources={sources}
                    bounds={bounds}
                    disabled={disabled}
                  />
                  {report && (
                    <section aria-label="Kiểm tra chất lượng">
                      <h4>Kết quả kiểm tra từ máy chủ</h4>
                      <p>
                        Tổng trọng số của nội dung được kiểm tra:{" "}
                        {report.weight_total}. Kết quả không xác nhận chất lượng
                        AI.
                      </p>
                      {report.issues.map((issue) => (
                        <div key={issue.id}>
                          {issue.severity === "warning" ? (
                            <Checkbox
                              disabled={disabled}
                              checked={reviewed.includes(issue.id)}
                              label={
                                qualityMessage(issue) +
                                (issue.criterion_key
                                  ? ` (${issue.criterion_key})`
                                  : "")
                              }
                              onChange={(_, d) => {
                                setReviewed((old) =>
                                  d.checked === true
                                    ? [...old, issue.id]
                                    : old.filter((id) => id !== issue.id),
                                );
                              }}
                            />
                          ) : (
                            <p role="alert">
                              {qualityMessage(issue)}
                              {issue.criterion_key
                                ? ` (${issue.criterion_key})`
                                : ""}
                            </p>
                          )}
                        </div>
                      ))}
                    </section>
                  )}
                  <div className="position-actions">
                    {(["draft", "approved"] as const).map((status) => (
                      <Button
                        disabled={disabled || conflict}
                        key={status}
                        onClick={() => {
                          const payload: RubricWrite = {
                            expected_revision: position.revision,
                            previous_id: definitionBase,
                            status,
                            definition: structuredClone(definition),
                            reviewed_warnings: [...reviewed],
                          };
                          void send(async (key) => {
                            const saved = await read(
                              session
                                .client()
                                .POST(
                                  "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions",
                                  {
                                    params: {
                                      path: detailParams,
                                      header: { "Idempotency-Key": key },
                                    },
                                    body: payload,
                                  },
                                ),
                            );
                            if (!saved.rubric)
                              throw new Error(
                                "RUBRIC_COMMAND_RESPONSE_INVALID",
                              );
                            return {
                              positionRevision: saved.position_revision,
                              rubric: saved.rubric,
                            };
                          });
                        }}
                      >
                        {status === "draft"
                          ? "Lưu nháp bộ tiêu chí"
                          : "Duyệt bộ tiêu chí mới"}
                      </Button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
      {appearance === "authoring" && (
        <Button
          disabled={busy || uncertain}
          onClick={() => {
            setSerial((value) => value + 1);
          }}
        >
          Tải lại vị trí
        </Button>
      )}
    </section>
  );
  const quickCreateDialog =
    canRead && canQuickCreate ? (
      <QuickPositionDialog
        open={quickCreateOpen && !quickRunPending}
        session={session}
        permissions={access.permissions}
        defaultCompanyId={archived ? null : companyId}
        constraints={page?.constraints ?? null}
        checkpoint={quickCreateCheckpoint}
        onCheckpointChange={setQuickCreateCheckpoint}
        draft={quickCreateDraft}
        onDraftChange={setQuickCreateDraft}
        onOpenChange={setQuickCreateOpen}
        onPartialClose={handleQuickPartialClose}
        onOpenCreatedCompany={handleQuickOpenCreatedCompany}
        onCreated={handleQuickCreated}
        progressStore={quickProgressStore}
        returnFocusFallback={() =>
          quickTriggerRef.current?.querySelector("button") ?? null
        }
      />
    ) : null;
  if (!canRead)
    return (
      <StateNotice kind="denied" title="Chưa có quyền xem vị trí tuyển dụng" />
    );
  return appearance === "reference" ? (
    <div ref={workspaceRootRef} className="quick-position-contents">
      {canQuickCreate && selected !== null && (
        <div ref={quickTriggerRef} className="quick-position-trigger-bar">
          <Button
            type="button"
            appearance="primary"
            disabledFocusable={busy || uncertain || quickRunPending}
            onClick={openQuickCreate}
          >
            Tạo vị trí nhanh
          </Button>
        </div>
      )}
      {message && <StateNotice kind="error" title={message} />}
      {successMessage && <StateNotice kind="success" title={successMessage} />}
      {deferredQuickNoticeView}
      {quickProgressNotice}
      {uncertain && (
        <StateNotice kind="info" title="Thao tác đang chờ xác nhận">
          <p>Kiểm tra lại bằng đúng nội dung và khóa đã gửi.</p>
          <RestoreButton
            disabled={busy}
            onClick={() => {
              void send();
            }}
          >
            Kiểm tra lại thao tác
          </RestoreButton>
        </StateNotice>
      )}
      {restoreConflict && (
        <StateNotice kind="info" title="Vị trí đã thay đổi">
          <p>Đọc lại và kiểm tra trạng thái trước khi xác nhận khôi phục.</p>
          <div className="position-actions">
            <RestoreButton
              variant="outline"
              disabled={busy || loading}
              onClick={() => {
                setSerial((value) => value + 1);
              }}
            >
              Đọc bản mới
            </RestoreButton>
            <RestoreButton
              disabled={
                busy || loading || readFailed || position?.id !== selected
              }
              onClick={() => {
                setConflict(false);
                setRestoreConflict(false);
                setMessage("");
              }}
            >
              Dùng phiên bản đang hiển thị
            </RestoreButton>
          </div>
        </StateNotice>
      )}
      {!loading &&
        !readFailed &&
        position?.id === selected &&
        position.archived_at && (
          <div className="position-actions">
            {archived && (
              <p>Cần khôi phục công ty trước khi khôi phục vị trí.</p>
            )}
            <RestoreButton
              disabled={!canWrite || busy || uncertain || conflict || archived}
              onClick={() => {
                setRestoreAsked(true);
              }}
            >
              Khôi phục vị trí
            </RestoreButton>
          </div>
        )}
      <LivePositionDetails
        page={page}
        position={position}
        jds={jds}
        rubrics={rubrics}
        selected={selected}
        search={search}
        loading={loading}
        unavailable={readFailed}
        disabled={busy || uncertain}
        onSearch={(value) => {
          setSearch(value);
          setAfter(null);
          setQuery(value);
        }}
        onSelect={choose}
        onNextPage={() => {
          setAfter(page?.next_after ?? null);
        }}
        onFirstPage={() => {
          setAfter(null);
        }}
        hasPreviousPage={after !== null}
        includeArchived={includeArchived}
        onArchived={(value) => {
          setIncludeArchived(value);
          setAfter(null);
        }}
        authoring={authoring}
        applicants={
          position && position.id === selected ? (
            <>
              <ScreeningEntry
                key={`screening-${position.id}`}
                session={session}
                positionId={position.id}
                positionTitle={position.title}
                canIntake={
                  !archived &&
                  staffAccessMatches(session, access) &&
                  access.permissions.includes("candidate.write")
                }
              />
              <PositionApplications
                key={position.id}
                session={session}
                positionId={position.id}
                positionTitle={position.title}
              />
            </>
          ) : null
        }
        canCreate={canWrite && !archived}
        onCreate={() => {
          focusCreation.current = choose(null);
        }}
        onRefresh={() => {
          setSerial((value) => value + 1);
        }}
      />
      {quickCreateDialog}
    </div>
  ) : (
    <>
      {authoring}
      {quickCreateDialog}
    </>
  );
}
