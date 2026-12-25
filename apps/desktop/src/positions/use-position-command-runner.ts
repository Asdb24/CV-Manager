import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  positionRecord,
  rubricRecord,
  type Position,
  type PositionRestoreCommand,
  type Quality,
  type Rubric,
} from "@cv/api-client/position";
import { staffAuthorityKey } from "@cv/api-client/company";
import { describeRestore } from "../restore-summary";
import { initialCutoffs } from "./rubric-policy";
import { attachSourceToDefinition } from "./use-position-draft";
import {
  RequestFailure,
  blankDefinition,
  commands,
  type CommandResult,
  type Completion,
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

export function usePositionCommandRunner({
  session,
  authority,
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
  onJdSaved?: (() => void) | undefined;
  onSourceSaved: (sourceBase: string, sourceDraft: SourceDraft) => void;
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
        const savedPosition =
          saved.position ??
          (snapshot?.position && saved.positionRevision !== undefined
            ? { ...snapshot.position, revision: saved.positionRevision }
            : (snapshot?.position ?? null));
        const patch = {
          position: savedPosition,
          conflict: false,
          ...(command.kind === "rename" ? { title: "" } : {}),
          ...(saved.jd
            ? { jdContent: "", jdSource: "", referenceDate: "" }
            : {}),
          ...(saved.source && !command.attachSource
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
          ...(saved.source && command.attachSource && snapshot
            ? {
                definition: attachSourceToDefinition(
                  snapshot.definition,
                  saved.source.id,
                ),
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
        if (snapshot && session.isCurrent(snapshot.ticket)) {
          store.set(scopeKey, { ...snapshot, ...patch });
        }
        onPositionSaved(patch.position);
        if (command.kind === "rename") {
          onRenameSaved?.();
        }
        if (saved.jd) {
          onJdSaved?.();
        }
        if (saved.source && command.attachSource) {
          onAttachSource?.(saved.source.id);
        } else if (patch.sourceBase !== undefined && patch.sourceDraft) {
          onSourceSaved(patch.sourceBase, patch.sourceDraft);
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

  useEffect(() => {
    const command = map.get(scopeKey);
    const attempt = command?.completion;
    if (command && attempt) {
      void attempt.then((outcome) => {
        if (command.completion === attempt) reconcile(command, outcome);
      });
    }
    // canWrite: an answer that came while writing was not allowed is delivered once it is.
  }, [map, scopeKey, reconcile, canWrite]);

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
      if (!execute) return;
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
    const pending = command;
    const completion: Promise<Completion> = Promise.resolve()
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

  return {
    busy,
    uncertain,
    hasPendingCommand: map.has(scopeKey),
    send,
  };
}
