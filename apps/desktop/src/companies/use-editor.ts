import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  CompanyRequestScope,
  companyFailure,
  companyQueryKey,
  type Company,
  type CompanyCommand,
  type CompanyFailure,
  type CompanyPage,
  type CompanyRepository,
  type CompanyRestoreCommand,
} from "@cv/api-client/company";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  companyCommands,
  newCompanyCommand,
  pendingCompanyCommand,
  startCompanyCommand,
  type PendingCompanyCommand as Pending,
} from "./commands";
import type { CompanyActionKind } from "./detail-card";
import type { CompanyEditor } from "./editor-dialogs";
import { draftOf, type CompanyDraft } from "./form";

export function useCompanyEditor({
  session,
  repository,
  authority,
  selectedId,
  blocked,
  canWrite,
  canDelete,
  constraints,
  company,
  loading,
  presentation,
  onCompany,
  onFailure,
  onOpenStarted,
  onConfirmed,
}: {
  session: MemorySessionState;
  repository: CompanyRepository;
  authority: string | null;
  selectedId: string | null;
  blocked: boolean;
  canWrite: boolean;
  canDelete: boolean;
  constraints: CompanyPage["constraints"] | null;
  company: Company | null;
  loading: boolean;
  presentation: "companies" | "positions";
  onCompany: (company: Company) => void;
  onFailure: (failure: CompanyFailure) => void;
  onOpenStarted: () => void;
  onConfirmed: (
    result: CompanyCommand | CompanyRestoreCommand,
    kind: CompanyEditor["kind"],
  ) => void;
}) {
  const mutations = useRef(new CompanyRequestScope()).current;
  const [editor, setEditor] = useState<CompanyEditor | null>(null);
  const [draft, setDraft] = useState<CompanyDraft>(draftOf(null));
  const [formError, setFormError] = useState<CompanyFailure | null>(null);
  const [conflict, setConflict] = useState<Company | null>(null);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const command = useRef<Pending | null>(null);
  const remembered = companyCommands(session);
  const unresolved = remembered.values().next().value;
  const pendingNoticeId = useId();
  const showPendingNotice = !editor && canWrite && unresolved !== undefined;
  const currentAuthority = useRef(authority);
  currentAuthority.current = authority;
  const currentSelected = useRef(selectedId);
  currentSelected.current = selectedId;
  const writeAllowed = useRef(canWrite);
  writeAllowed.current = canWrite;
  const submitting = useRef(false);
  const activeMutation = useRef<symbol | null>(null);
  const alive = useRef(true);
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const handlersRef = useRef({
    onCompany,
    onFailure,
    onOpenStarted,
    onConfirmed,
  });
  handlersRef.current = {
    onCompany,
    onFailure,
    onOpenStarted,
    onConfirmed,
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      mutations.clear();
      command.current = null;
    };
  }, [mutations]);

  useEffect(() => {
    mutations.clear();
    command.current = null;
    submitting.current = false;
    activeMutation.current = null;
    setPending(false);
    setEditor(null);
    setConflict(null);
  }, [selectedId, authority, mutations]);

  const discardDraft = useCallback(() => {
    setEditor(null);
    setDraft(draftOf(null));
  }, []);

  const clearWrite = useCallback(() => {
    discardDraft();
    command.current = null;
  }, [discardDraft]);

  const effectivePending = pending || command.current?.completion != null;

  function closeEditor() {
    if (editor?.kind !== "restore" && (submitting.current || effectivePending))
      return;
    mutations.clear();
    command.current = null;
    submitting.current = false;
    activeMutation.current = null;
    setPending(false);
    setUncertain(false);
    setEditor(null);
    setFormError(null);
    setConflict(null);
  }

  function matchesAction(operation: Pending, kind: CompanyActionKind) {
    return (
      operation.kind === kind &&
      operation.id === (kind === "create" ? null : selectedId)
    );
  }

  function actionProps(kind: CompanyActionKind) {
    const waiting =
      unresolved !== undefined && !matchesAction(unresolved, kind);
    return {
      disabled:
        !(kind === "delete" ? canDelete : canWrite) ||
        !constraints ||
        loading ||
        waiting ||
        (kind !== "create" && company?.id !== selectedId),
      "aria-describedby":
        waiting && showPendingNotice ? pendingNoticeId : undefined,
    };
  }

  function open(kind: CompanyEditor["kind"]) {
    if (
      !canWrite ||
      !constraints ||
      loading ||
      (kind !== "create" && company?.id !== selectedId)
    )
      return;
    const previous = pendingCompanyCommand(session);
    if (previous && matchesAction(previous, kind)) {
      command.current = previous;
      setDraft(previous.draft);
      setEditor({ kind: previous.kind, base: previous.base });
      setFormError(null);
      setConflict(null);
      setUncertain(!previous.active);
      void submit(false, previous);
      return;
    }
    if (previous) {
      handlersRef.current.onFailure({
        code: "COMMAND_UNCONFIRMED",
        message:
          "Tiếp tục thao tác đang chờ xác nhận trước khi gửi yêu cầu khác.",
        field: null,
        action: "retry_same_key",
      });
      return;
    }
    command.current = null;
    setFormError(null);
    setConflict(null);
    setUncertain(false);
    handlersRef.current.onOpenStarted();
    setDraft(draftOf(kind === "create" ? null : company));
    setEditor({ kind, base: kind === "create" ? null : company });
  }

  async function submit(reapply = false, recovered?: Pending) {
    const editing = recovered
      ? { kind: recovered.kind, base: recovered.base }
      : editor;
    if (!editing || !constraints || submitting.current || !canWrite) return;
    if (
      !recovered &&
      editing.kind !== "archive" &&
      editing.kind !== "restore" &&
      !draft.name.trim()
    )
      return;
    if (conflict && !reapply) return;
    const choice =
      reapply && conflict ? { ...editing, base: conflict } : editing;
    if (reapply) {
      command.current = null;
      setEditor(choice);
      setConflict(null);
    }
    const operation: Pending =
      recovered ??
      command.current ??
      (choice.base
        ? remembered.get(choice.base.id)
        : [...remembered.values()].find(
            (operation) => operation.id === null,
          )) ??
      newCompanyCommand(session, choice.kind, choice.base, draft);
    const expectedSelected = selectedId;
    command.current = operation;
    remembered.set(operation.target, operation);
    submitting.current = true;
    const owner = Symbol();
    activeMutation.current = owner;
    setPending(true);
    setFormError(null);
    const ticket = operation.ticket;
    const isCurrent = () =>
      alive.current &&
      session.isCurrent(ticket) &&
      currentAuthority.current === operation.scope &&
      currentSelected.current === expectedSelected &&
      writeAllowed.current &&
      command.current === operation &&
      remembered.get(operation.target) === operation;
    try {
      const attempt = startCompanyCommand(repository, operation);
      const outcome = await attempt;
      if (!isCurrent() || operation.completion !== attempt) return;
      if (!outcome.ok) throw outcome.error;
      const result = outcome.value;
      remembered.delete(operation.target);
      command.current = null;
      setUncertain(false);
      setEditor(null);
      setConflict(null);
      handlersRef.current.onConfirmed(result, operation.kind);
    } catch (error) {
      if (!isCurrent()) return;
      const failure = companyFailure(error);
      setFormError(failure.record);
      const unknown = outcomeUnknown(failure.status);
      if (!unknown) setUncertain(false);
      if (failure.status === 409 && operation.id) {
        const companyId = operation.id;
        try {
          const current = await mutations.run(
            companyQueryKey(session, "conflict", { id: operation.id }),
            (signal) => repository.get(companyId, signal),
          );
          if (current && isCurrent()) {
            handlersRef.current.onCompany(current);
            if (
              operation.revision !== null &&
              current.revision !== operation.revision
            )
              setConflict(current);
          }
        } catch (refreshError) {
          if (isCurrent()) setFormError(companyFailure(refreshError).record);
        }
        // Keep this command current until its conflict read is applied. The 409
        // is definitive, so only this exact rejected operation can then be removed.
        if (command.current === operation) command.current = null;
        if (remembered.get(operation.target) === operation)
          remembered.delete(operation.target);
      } else if (unknown) {
        operation.completion = null;
        setUncertain(true);
      } else {
        command.current = null;
        remembered.delete(operation.target);
      }
    } finally {
      if (
        alive.current &&
        session.isCurrent(ticket) &&
        currentAuthority.current === operation.scope &&
        currentSelected.current === expectedSelected &&
        activeMutation.current === owner
      ) {
        activeMutation.current = null;
        submitting.current = false;
        setPending(false);
      }
    }
  }

  useEffect(() => {
    if (blocked || !canWrite || !constraints || submitting.current) return;
    const pendingCommand = command.current;
    if (
      pendingCommand?.completion != null &&
      pendingCommand.scope === authority &&
      session.isCurrent(pendingCommand.ticket) &&
      remembered.get(pendingCommand.target) === pendingCommand
    ) {
      void submit(false, pendingCommand);
    }
  }, [
    blocked,
    canWrite,
    constraints,
    pending,
    authority,
    selectedId,
    session,
    remembered,
  ]);

  function reloadConflict() {
    if (!editor || !conflict) return;
    setEditor({ ...editor, base: conflict });
    handlersRef.current.onCompany(conflict);
    setConflict(null);
    setFormError(null);
    command.current = null;
    setUncertain(false);
  }

  function reloadEditConflict() {
    if (!editor || !conflict) return;
    reloadConflict();
    setDraft(draftOf(conflict));
  }

  const resumeWaiting =
    presentation !== "positions" &&
    unresolved !== undefined &&
    (unresolved.id === null || unresolved.id === selectedId) &&
    (!constraints ||
      loading ||
      (unresolved.id !== null && company?.id !== selectedId));

  return {
    editor,
    draft,
    setDraft,
    formError,
    conflict,
    setConflict,
    pending: effectivePending,
    uncertain,
    pendingNoticeId,
    showPendingNotice,
    resumeWaiting,
    hasUnresolved: unresolved !== undefined,
    remembered,
    submittingRef: submitting,
    editorRef,
    commandRef: command,
    discardDraft,
    clearWrite,
    closeEditor,
    actionProps,
    open,
    submit,
    reloadConflict,
    reloadEditConflict,
  };
}
