import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  positionRecord,
  rubricRecord,
  type JD,
  type Position,
  type PositionRestoreCommand,
  type Quality,
  type Rubric,
} from "@cv/api-client/position";
import { staffAuthorityKey } from "@cv/api-client/company";
import { describeRestore } from "../restore-summary";
import { keepPresentWarnings, reportAfterEdit } from "./quality";
import { initialCutoffs } from "./rubric-policy";
import { attachSourceToDefinition } from "./use-position-draft";
import {
  RequestFailure,
  blankDefinition,
  commands,
  keepDetachedCommandOutcome,
  keepPendingSourceRetry,
  type CommandResult,
  type Completion,
  type DraftDirtyAreas,
  type DraftSnapshot,
  type Pending,
  type RubricCommandResult,
  type SourceDraft,
  type TransportResult,
} from "./workspace-store";

const EDIT_CONFLICT_CODES = new Set([
  "POSITION_REVISION_CONFLICT",
  "JD_LINEAGE_CONFLICT",
  "RUBRIC_LINEAGE_CONFLICT",
]);

function isEditConflict(error: RequestFailure): boolean {
  return (
    error.status === 409 &&
    error.code !== undefined &&
    EDIT_CONFLICT_CODES.has(error.code)
  );
}

function commandSuccessText(saved: CommandResult): string {
  if (saved.restore && saved.position) {
    return describeRestore(saved.restore, saved.position.archived_at !== null);
  }
  if (saved.rubric) {
    const version = String(saved.rubric.version);
    return saved.rubric.status === "approved"
      ? `Đã duyệt bộ tiêu chí bản ${version}.`
      : `Đã lưu nháp bộ tiêu chí bản ${version}. Bản nháp chưa dùng để chấm.`;
  }
  if (saved.source?.status === "approved") {
    return "Đã duyệt nguồn.";
  }
  return "Đã lưu thay đổi.";
}

function resolveSavedPosition(
  saved: CommandResult,
  snapshot: DraftSnapshot | undefined,
): Position | null {
  return (
    saved.position ??
    (snapshot?.position && saved.positionRevision !== undefined
      ? { ...snapshot.position, revision: saved.positionRevision }
      : (snapshot?.position ?? null))
  );
}

function resolveSavedSourceDraft(
  command: Pending,
  saved: CommandResult,
): SourceDraft | undefined {
  return saved.source && !command.attachSource
    ? {
        title: saved.source.title,
        content: saved.source.content,
        provenance: saved.source.provenance,
        license: saved.source.license,
      }
    : undefined;
}

function applyCommandToSnapshot(
  command: Pending,
  saved: CommandResult,
  snapshot: DraftSnapshot,
  savedPosition: Position | null,
  savedSourceDraft: SourceDraft | undefined,
): DraftSnapshot {
  const nextAreas: DraftDirtyAreas = { ...snapshot.dirtyAreas };
  const approvedSource = saved.source?.status === "approved";
  const clearJdSource =
    approvedSource ||
    (saved.jd != null && saved.jd.status !== "approved") ||
    (savedPosition !== null && savedPosition.archived_at !== null);
  const attachedDefinition =
    saved.source && command.attachSource
      ? attachSourceToDefinition(snapshot.definition, saved.source.id)
      : undefined;
  const attachedReport =
    attachedDefinition !== undefined
      ? reportAfterEdit(
          snapshot.report,
          snapshot.definition,
          attachedDefinition,
        )
      : snapshot.report;
  if (command.kind === "rename") nextAreas.title = false;
  if (saved.jd) nextAreas.jd = false;
  if (savedSourceDraft) nextAreas.source = false;
  if (clearJdSource) nextAreas.jdSource = false;
  if (saved.rubric) nextAreas.rubric = false;
  const dirty =
    nextAreas.title ||
    nextAreas.jd ||
    nextAreas.source ||
    nextAreas.jdSource ||
    nextAreas.rubric;
  return {
    ...snapshot,
    position: savedPosition,
    conflict: false,
    dirty,
    dirtyAreas: nextAreas,
    ...(command.kind === "rename" ? { title: "" } : {}),
    ...(saved.jd
      ? { jdContent: "", jdSource: "", referenceDate: "", jdStart: null }
      : {}),
    ...(saved.source && savedSourceDraft
      ? {
          sourceBase: saved.source.id,
          sourceDraft: savedSourceDraft,
          sourceStart: { base: saved.source.id, draft: savedSourceDraft },
        }
      : {}),
    ...(clearJdSource ? { jdSourceDraft: null } : {}),
    ...(attachedDefinition !== undefined
      ? {
          definition: attachedDefinition,
          report: attachedReport,
          reviewed: keepPresentWarnings(snapshot.reviewed, attachedReport),
        }
      : {}),
    ...(saved.rubric
      ? saved.rubric.status === "approved"
        ? {
            rubricEditor: false,
            aiDraft: null,
            reused: null,
            definition: blankDefinition(),
            definitionBase: null,
            definitionStart: null,
            cutoffs: null,
            copiedFromJd: null,
            report: null,
            reviewed: [],
          }
        : {
            aiDraft: null,
            definition: structuredClone(saved.rubric.definition),
            definitionBase: saved.rubric.id,
            definitionStart: structuredClone(saved.rubric.definition),
            cutoffs: initialCutoffs(saved.rubric.definition.policy),
            report: saved.rubric.quality,
            reviewed: [],
          }
      : {}),
  };
}

export function usePositionCommandRunner({
  session,
  authority,
  companyId,
  scopeKey,
  store,
  selected,
  canWrite,
  conflict,
  aliveRef,
  viewRef,
  currentSelectedRef,
  writeAllowedRef,
  restoredRef,
  onPositionSaved,
  onRenameSaved,
  onJdSaved,
  onSourceSaved,
  onAttachSource,
  onAttachSourceInvalid,
  onRubricSaved,
  onFocusRubricChecks,
  onClearCommandUi,
  onSetReport,
  onSetConflict,
  onRestoreConflict,
  onSetLoading,
  onSetMessage,
  onSetSuccess,
  onSetRubricResult,
  onSetRestoredResult,
  onRefresh,
}: {
  session: MemorySessionState;
  authority: string | null;
  companyId?: string | undefined;
  scopeKey: string;
  store: Map<string, DraftSnapshot>;
  selected: string | null;
  canWrite: boolean;
  conflict: boolean;
  aliveRef: RefObject<boolean>;
  viewRef: RefObject<number>;
  currentSelectedRef: RefObject<string | null>;
  writeAllowedRef: RefObject<boolean>;
  restoredRef: RefObject<DraftSnapshot | undefined>;
  onPositionSaved: (position: Position | null) => void;
  onRenameSaved?: (() => void) | undefined;
  onJdSaved?: ((jd: JD) => void) | undefined;
  onSourceSaved: (
    sourceBase: string,
    sourceDraft: SourceDraft,
    approved: boolean,
  ) => void;
  onAttachSource?: ((sourceId: string) => void) | undefined;
  onAttachSourceInvalid?: (() => void) | undefined;
  onRubricSaved: (rubric: Rubric) => void;
  onFocusRubricChecks?: (() => void) | undefined;
  onClearCommandUi: () => void;
  onSetReport: (quality: Quality | null) => void;
  onSetConflict: (isConflict: boolean) => void;
  onRestoreConflict: () => void;
  onSetLoading: (loading: boolean) => void;
  onSetMessage: (message: string) => void;
  onSetSuccess: (message: string) => void;
  onSetRubricResult?:
    ((result: RubricCommandResult | null) => void) | undefined;
  onSetRestoredResult: (
    result: { id: string; summary: PositionRestoreCommand["restore"] } | null,
  ) => void;
  onRefresh: () => void;
}) {
  const map = commands.get(session) ?? new Map<string, Pending>();
  commands.set(session, map);

  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(() => map.has(scopeKey));
  const operation = useRef<Pending | null>(null);

  const reconcile = useCallback(
    (command: Pending, outcome: Completion) => {
      if (
        !aliveRef.current ||
        !session.isCurrent(command.ticket) ||
        command.authority !== staffAuthorityKey(session) ||
        map.get(scopeKey) !== command ||
        !writeAllowedRef.current ||
        currentSelectedRef.current !== command.position
      ) {
        return;
      }
      setBusy(false);
      if (operation.current === command) operation.current = null;
      if (outcome.ok) {
        const saved = outcome.value;
        viewRef.current += 1;
        onSetLoading(false);
        map.delete(scopeKey);
        restoredRef.current = undefined;
        const snapshot = store.get(scopeKey);
        const savedPosition = resolveSavedPosition(saved, snapshot);
        const savedSourceDraft = resolveSavedSourceDraft(command, saved);
        if (snapshot && session.isCurrent(snapshot.ticket)) {
          store.set(
            scopeKey,
            applyCommandToSnapshot(
              command,
              saved,
              snapshot,
              savedPosition,
              savedSourceDraft,
            ),
          );
        }
        onPositionSaved(savedPosition);
        if (command.kind === "rename") {
          onRenameSaved?.();
        }
        if (saved.jd) {
          onJdSaved?.(saved.jd);
        }
        if (saved.source && command.attachSource) {
          onAttachSource?.(saved.source.id);
        } else if (saved.source && savedSourceDraft) {
          onSourceSaved(
            saved.source.id,
            savedSourceDraft,
            saved.source.status === "approved",
          );
        }
        if (saved.rubric) {
          onRubricSaved(saved.rubric);
          if (saved.rubric.status === "draft") {
            onFocusRubricChecks?.();
          }
        }
        onClearCommandUi();
        setUncertain(false);
        onSetMessage("");
        onSetRestoredResult(
          saved.restore && saved.position
            ? { id: saved.position.id, summary: saved.restore }
            : null,
        );
        const successText = commandSuccessText(saved);
        onSetSuccess(successText);
        onSetRubricResult?.(
          saved.rubric ? { kind: "success", text: successText } : null,
        );
        onRefresh();
      } else {
        const error = outcome.error;
        const unknown =
          !(error instanceof RequestFailure) || outcomeUnknown(error.status);
        if (!unknown) map.delete(scopeKey);
        setUncertain(unknown);
        const errorText =
          error instanceof RequestFailure
            ? error.message
            : "Chưa xác nhận đã lưu. Chọn “Kiểm tra lại thao tác” trước khi sửa tiếp.";
        onSetMessage(errorText);
        onSetRubricResult?.(
          command.kind === "rubric" ? { kind: "error", text: errorText } : null,
        );
        if (error instanceof RequestFailure) {
          if (command.attachSource && error.status === 422) {
            onAttachSourceInvalid?.();
          }
          if (error.quality != null) {
            onSetReport(error.quality);
            onFocusRubricChecks?.();
          }
          const editConflict = isEditConflict(error);
          onSetConflict(editConflict);
          if (command.kind === "restore" && error.status === 409) {
            if (editConflict) {
              onRestoreConflict();
              onRefresh();
            } else if (error.code === "POSITION_NOT_ARCHIVED") {
              onRefresh();
            }
          }
        }
      }
    },
    [
      aliveRef,
      currentSelectedRef,
      map,
      onClearCommandUi,
      onFocusRubricChecks,
      onJdSaved,
      onPositionSaved,
      onRefresh,
      onRenameSaved,
      onRestoreConflict,
      onRubricSaved,
      onSetConflict,
      onSetLoading,
      onSetMessage,
      onSetReport,
      onSetRestoredResult,
      onSetRubricResult,
      onSetSuccess,
      onAttachSource,
      onAttachSourceInvalid,
      onSourceSaved,
      restoredRef,
      scopeKey,
      session,
      store,
      viewRef,
      writeAllowedRef,
    ],
  );

  const settleDetached = useCallback(
    (command: Pending, outcome: Completion) => {
      if (
        !session.isCurrent(command.ticket) ||
        command.authority !== staffAuthorityKey(session) ||
        map.get(scopeKey) !== command
      ) {
        return;
      }
      if (outcome.ok) {
        const saved = outcome.value;
        map.delete(scopeKey);
        const snapshot = store.get(scopeKey);
        const savedPosition = resolveSavedPosition(saved, snapshot);
        const savedSourceDraft = resolveSavedSourceDraft(command, saved);
        if (snapshot && session.isCurrent(snapshot.ticket)) {
          store.set(
            scopeKey,
            applyCommandToSnapshot(
              command,
              saved,
              snapshot,
              savedPosition,
              savedSourceDraft,
            ),
          );
        }
        if (
          saved.source &&
          command.attachSource &&
          command.position !== null &&
          companyId !== undefined
        ) {
          keepPendingSourceRetry(
            session,
            command.authority,
            companyId,
            command.position,
            null,
          );
        }
        if (companyId !== undefined) {
          const successText = commandSuccessText(saved);
          keepDetachedCommandOutcome(
            session,
            command.authority,
            companyId,
            command.position,
            {
              kind: "success",
              message: successText,
              rubricResult: saved.rubric
                ? { kind: "success", text: successText }
                : null,
              restoredResult:
                saved.restore && saved.position
                  ? { id: saved.position.id, summary: saved.restore }
                  : null,
            },
          );
        }
        return;
      }
      const error = outcome.error;
      if (!(error instanceof RequestFailure) || outcomeUnknown(error.status)) {
        return;
      }
      map.delete(scopeKey);
      if (
        command.attachSource &&
        error.status === 422 &&
        command.position !== null &&
        companyId !== undefined
      ) {
        keepPendingSourceRetry(
          session,
          command.authority,
          companyId,
          command.position,
          null,
        );
      }
      if (companyId !== undefined) {
        const editConflict = isEditConflict(error);
        keepDetachedCommandOutcome(
          session,
          command.authority,
          companyId,
          command.position,
          {
            kind: "error",
            message: error.message,
            rubricResult:
              command.kind === "rubric"
                ? { kind: "error", text: error.message }
                : null,
            quality: error.quality ?? null,
            conflict: editConflict,
            restoreConflict:
              command.kind === "restore" &&
              error.status === 409 &&
              editConflict,
          },
        );
      }
    },
    [companyId, map, scopeKey, session, store],
  );

  const reconcileRef = useRef(reconcile);
  reconcileRef.current = reconcile;
  const observerRef = useRef<
    ((command: Pending, outcome: Completion) => void) | null
  >(null);

  useLayoutEffect(() => {
    const observer = (command: Pending, outcome: Completion) => {
      reconcileRef.current(command, outcome);
    };
    observerRef.current = observer;
    const command = map.get(scopeKey);
    if (command) {
      command.observer = observer;
    } else {
      setUncertain(false);
    }
    return () => {
      if (observerRef.current === observer) observerRef.current = null;
      const current = map.get(scopeKey);
      if (current && current.observer === observer) {
        current.observer = null;
      }
    };
  }, [map, scopeKey]);

  useEffect(() => {
    const command = map.get(scopeKey);
    if (!command || command.active) return;
    const attempt = command.completion;
    if (!attempt) return;
    void attempt.then((outcome) => {
      if (command.completion === attempt) {
        reconcileRef.current(command, outcome);
      }
    });
    // canWrite: an answer that came while writing was not allowed is delivered once it is.
  }, [map, scopeKey, canWrite]);

  async function send(
    execute?: (key: string) => Promise<TransportResult>,
    kind: Pending["kind"] = "write",
    options?: {
      attachSource?: boolean | undefined;
      key?: string | undefined;
    },
  ) {
    if (!canWrite) return;
    if (conflict && execute) {
      onSetMessage(
        "Tải lại và chọn áp dụng lại trước khi gửi nội dung đã giữ.",
      );
      return;
    }
    if (operation.current || busy) return;
    let command = map.get(scopeKey);
    if (command?.active) {
      onSetMessage(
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
      onSetMessage(
        "Phiên đã đổi. Đọc lại lịch sử bằng quyền hiện tại trước khi tạo thao tác mới.",
      );
      return;
    }
    if (!command) {
      if (!execute) {
        setUncertain(false);
        return;
      }
      const key = options?.key ?? crypto.randomUUID();
      command = {
        authority,
        key,
        position: selected,
        ticket: session.ticket(),
        execute: () => execute(key),
        completion: null,
        active: false,
        kind,
        ...(options?.attachSource ? { attachSource: true } : {}),
      };
      map.set(scopeKey, command);
    }
    operation.current = command;
    command.active = true;
    setBusy(true);
    onSetMessage("");
    onSetSuccess("");
    onSetRubricResult?.(null);
    onSetRestoredResult(null);
    onSetConflict(false);
    if (companyId !== undefined) {
      keepDetachedCommandOutcome(
        session,
        authority,
        companyId,
        command.position,
        null,
      );
    }
    const pending = command;
    pending.observer = observerRef.current;
    const settled: Promise<Completion> = Promise.resolve()
      .then(pending.execute)
      .then((saved): CommandResult => {
        const { position: savedPos, rubric: savedRubric, ...rest } = saved;
        if (!savedPos && !Number.isInteger(saved.positionRevision)) {
          throw new Error("POSITION_COMMAND_RESPONSE_INVALID");
        }
        return {
          ...rest,
          ...(savedPos ? { position: positionRecord(savedPos) } : {}),
          ...(savedRubric ? { rubric: rubricRecord(savedRubric) } : {}),
        };
      })
      .then(
        (value): Completion => {
          pending.active = false;
          return { ok: true, value };
        },
        (error: unknown): Completion => {
          pending.active = false;
          return { ok: false, error };
        },
      )
      .then((outcome) => {
        if (pending.completion === settled) {
          if (pending.observer) {
            pending.observer(pending, outcome);
          } else {
            settleDetached(pending, outcome);
          }
        }
        return outcome;
      });
    pending.completion = settled;
    await settled;
  }

  return {
    busy,
    uncertain,
    hasPendingCommand: map.has(scopeKey),
    send,
  };
}
