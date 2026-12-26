import { useCallback, useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Bounds,
  JD,
  JobSource,
  Position,
  PositionPage,
  PositionRestoreCommand,
  Rubric,
} from "@cv/api-client/position";
import {
  staffAccessMatches,
  staffAuthorityKey,
  type StaffAccess,
} from "@cv/api-client/company";
import { describeRestore } from "../restore-summary";
import type { JdDraftFields } from "./jd-source";
import { canOpenQuickPosition } from "./quick-create-handoff";
import { usePositionCommandRunner } from "./use-position-command-runner";
import { usePositionDraft } from "./use-position-draft";
import { usePositionFocus } from "./use-position-focus";
import { usePositionOpenRequest } from "./use-position-open-request";
import { usePositionQuickHandoff } from "./use-position-quick-handoff";
import type { PositionTab } from "./use-position-tab";
import {
  buildPositionSubmitActions,
  discardDetachedDraftOutcome,
  fetchPositionDetailBundle,
  fetchPositionPage,
} from "./workspace-commands";
import {
  RequestFailure,
  commands,
  draftStore,
  takeDetachedCommandOutcome,
  type PositionOpenRequest,
  type RubricCommandResult,
} from "./workspace-store";
import type { OpenedPositionFocus } from "./next-step-focus";

export function usePositionWorkspace({
  session,
  access,
  companyId,
  archived,
  openRequest,
  onOpenRequestTaken,
  onOpenPosition,
  onOpenCompany,
}: {
  session: MemorySessionState;
  access: StaffAccess;
  companyId: string;
  archived: boolean;
  openRequest: PositionOpenRequest | null;
  onOpenRequestTaken: (() => void) | undefined;
  onOpenPosition?:
    ((companyId: string, positionId: string) => void) | undefined;
  onOpenCompany?: ((companyId: string) => void) | undefined;
}) {
  const authority = staffAuthorityKey(session);
  const authorityMatches = staffAccessMatches(session, access);
  const canRead =
    authorityMatches && access.permissions.includes("position.read");
  const canQuickCreate =
    authorityMatches && canOpenQuickPosition(access.permissions);
  const canWrite = canRead && canQuickCreate;

  const scopeKey = JSON.stringify([authority, companyId]);
  const store = draftStore(session);
  const restored = useRef(store.get(scopeKey));
  const initial = restored.current;

  const [selected, setSelected] = useState<string | null>(
    () =>
      commands.get(session)?.get(scopeKey)?.position ??
      initial?.selected ??
      null,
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
  const [sources, setSources] = useState<JobSource[]>([]);
  const [rubrics, setRubrics] = useState<Rubric[]>([]);
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const [loadedDetailKey, setLoadedDetailKey] = useState<string | null>(null);
  const detailLoaded =
    selected !== null &&
    loadedDetailKey === JSON.stringify([scopeKey, selected]);
  const [serial, setSerial] = useState(0);
  const [loading, setLoading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState("");
  const [rubricResult, setRubricResult] = useState<RubricCommandResult | null>(
    null,
  );
  const [restoredResult, setRestoredResult] = useState<{
    id: string;
    summary: PositionRestoreCommand["restore"];
  } | null>(null);
  const successMessage =
    restoredResult && position?.id === restoredResult.id
      ? describeRestore(restoredResult.summary, position.archived_at !== null)
      : success;

  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [restoreAsked, setRestoreAsked] = useState(false);
  const [jdAsked, setJdAsked] = useState<"draft" | "approved" | null>(null);
  const [requestedTab, setRequestedTab] = useState<PositionTab | null>(null);
  const [jdSaveSerial, setJdSaveSerial] = useState(0);
  const [jdOpenSerial, setJdOpenSerial] = useState(0);
  const [checksFocusSerial, setChecksFocusSerial] = useState(0);

  const quickTriggerRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const currentSelected = useRef(selected);
  currentSelected.current = selected;
  const currentPosition = useRef(position);
  currentPosition.current = position;
  const writeAllowed = useRef(canWrite);
  writeAllowed.current = canWrite;
  const workspaceRootRef = useRef<HTMLDivElement>(null);
  const focusOpenedRef = useRef<OpenedPositionFocus | null>(null);
  const handoffHandledPositionRef = useRef<string | null>(null);
  const currentRubricHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusCurrentRubricRef = useRef(false);
  const rubricChecksHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusRubricChecksRef = useRef(false);
  const clearSourceRetryRef = useRef<(positionId: string | null) => void>(
    () => {},
  );
  const switchingAwayRef = useRef(false);
  switchingAwayRef.current = false;
  const view = useRef(0);

  const draft = usePositionDraft({
    session,
    authority,
    scopeKey,
    store,
    initial,
    selected,
    position,
    jds,
    sources,
    rubrics,
    bounds,
    companyArchived: archived,
    restoredRef: restored,
    onPositionSynced: setPosition,
  });
  const restoreConflictRef = useRef(draft.restoreConflict);
  restoreConflictRef.current = draft.restoreConflict;
  const jdFields: JdDraftFields = {
    content: draft.jdContent,
    source: draft.jdSource,
    referenceDate: draft.referenceDate,
  };
  const jdDraftRef = useRef(jdFields);
  jdDraftRef.current = jdFields;

  const refresh = useCallback(() => {
    setSerial((value) => value + 1);
  }, []);

  const handleRubricSaved = useCallback(
    (rubric: Rubric) => {
      if (rubric.status === "approved") {
        draft.clearRubricDraft();
        focusCurrentRubricRef.current = true;
        return;
      }
      draft.syncSavedRubric(rubric);
    },
    [draft.clearRubricDraft, draft.syncSavedRubric],
  );

  const handleClearCommandUi = useCallback(() => {
    draft.setConflict(false);
    draft.setRestoreConflict(false);
    setRestoreAsked(false);
    setRenameOpen(false);
    setArchiveDialogOpen(false);
  }, [draft.setConflict, draft.setRestoreConflict]);

  const handleRestoreConflict = useCallback(() => {
    restoreConflictRef.current = true;
    draft.setRestoreConflict(true);
    setRestoreAsked(false);
  }, [draft.setRestoreConflict]);

  const handleJdSaved = useCallback(
    (jd: JD) => {
      draft.clearJdDraft(jd.status !== "approved");
      setJdSaveSerial((value) => value + 1);
    },
    [draft.clearJdDraft],
  );

  const handleRenameSaved = useCallback(() => {
    draft.setTitle("");
  }, [draft.setTitle]);

  const handleFocusRubricChecks = useCallback(() => {
    focusRubricChecksRef.current = true;
    setChecksFocusSerial((value) => value + 1);
  }, []);

  const handleAttachSource = useCallback(
    (sourceId: string) => {
      draft.attachSource(sourceId);
      clearSourceRetryRef.current(currentSelected.current);
    },
    [draft.attachSource],
  );

  const handleAttachSourceInvalid = useCallback(() => {
    clearSourceRetryRef.current(currentSelected.current);
  }, []);

  const runner = usePositionCommandRunner({
    session,
    authority,
    companyId,
    scopeKey,
    store,
    selected,
    canWrite,
    conflict: draft.conflict,
    aliveRef: alive,
    viewRef: view,
    currentSelectedRef: currentSelected,
    writeAllowedRef: writeAllowed,
    restoredRef: restored,
    onPositionSaved: setPosition,
    onRenameSaved: handleRenameSaved,
    onJdSaved: handleJdSaved,
    onSourceSaved: draft.syncSavedSource,
    onAttachSource: handleAttachSource,
    onAttachSourceInvalid: handleAttachSourceInvalid,
    onRubricSaved: handleRubricSaved,
    onFocusRubricChecks: handleFocusRubricChecks,
    onClearCommandUi: handleClearCommandUi,
    onSetReport: draft.setReport,
    onSetConflict: draft.setConflict,
    onRestoreConflict: handleRestoreConflict,
    onSetLoading: setLoading,
    onSetMessage: setMessage,
    onSetSuccess: setSuccess,
    onSetRubricResult: setRubricResult,
    onSetRestoredResult: setRestoredResult,
    onRefresh: refresh,
  });

  const selectionLocked = !canRead || runner.busy || runner.uncertain;
  const selectionLockedRef = useRef(selectionLocked);
  selectionLockedRef.current = selectionLocked;

  const resetEditorState = useCallback(() => {
    setPosition(null);
    setJds([]);
    setSources([]);
    setRubrics([]);
    setBounds(null);
    setLoadedDetailKey(null);
    draft.resetDrafts();
    setRubricResult(null);
    focusCurrentRubricRef.current = false;
    focusRubricChecksRef.current = false;
    setRestoredResult(null);
    setArchiveDialogOpen(false);
    setRenameOpen(false);
    setRestoreAsked(false);
    setJdAsked(null);
    restored.current = undefined;
  }, [draft.resetDrafts]);

  const resetStatusBanners = useCallback(() => {
    setMessage("");
    setRestoredResult(null);
    setSuccess("");
  }, []);

  const choose = useCallback(
    (id: string | null) => {
      if (selectionLocked) return false;
      if (id === selected) {
        if (
          !loading &&
          (readFailed || (id === null ? !page : position?.id !== id))
        ) {
          setSerial((value) => value + 1);
        }
        return true;
      }
      if (
        draft.dirty &&
        !window.confirm("Nội dung chưa lưu. Bạn muốn rời phần đang sửa?")
      ) {
        return false;
      }
      setSelected(id);
      setRequestedTab(null);
      resetEditorState();
      setSuccess("");
      return true;
    },
    [
      selectionLocked,
      selected,
      loading,
      readFailed,
      page,
      position,
      draft.dirty,
      resetEditorState,
    ],
  );

  const submitActions = buildPositionSubmitActions({
    session,
    companyId,
    position,
    rubrics,
    draft,
    hasPendingCommand: runner.hasPendingCommand,
    send: runner.send,
    setJdAsked,
    setMessage,
    clearRubricResult: () => {
      setRubricResult(null);
    },
  });

  const quick = usePositionQuickHandoff({
    session,
    authority,
    companyId,
    selected,
    detailLoaded,
    busy: runner.busy,
    uncertain: runner.uncertain,
    dirty: draft.dirty,
    selectionLocked,
    aiDraft: draft.aiDraft,
    position,
    jds,
    sources,
    page,
    dirtyRef: draft.dirtyRef,
    selectionLockedRef,
    aiDraftRef: draft.aiDraftRef,
    focusOpenedRef,
    handoffHandledPositionRef,
    resetEditorState,
    onSelectPosition: (id) => {
      if (id !== currentSelected.current) switchingAwayRef.current = true;
      setSelected(id);
    },
    onSelectTab: setRequestedTab,
    onOpenPosition,
    onOpenCompany,
    onRefresh: refresh,
    onStatusReset: resetStatusBanners,
    onSuccess: setSuccess,
    onSubmitJdSource: submitActions.submitJdSource,
    choose,
  });
  clearSourceRetryRef.current = quick.clearSourceRetryFor;

  const { setDeferredQuickNotice } = quick;
  const chooseAndClearNotice = useCallback(
    (id: string | null) => {
      const ok = choose(id);
      if (ok && id !== selected) {
        setDeferredQuickNotice(null);
      }
      return ok;
    },
    [choose, selected, setDeferredQuickNotice],
  );

  useEffect(() => {
    setRubricResult(null);
  }, [draft.rubricFormSerial]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      view.current += 1;
    };
  }, []);

  const openRequestRefused = usePositionOpenRequest({
    openRequest,
    onOpenRequestTaken,
    companyId,
    selectionLocked,
    selected,
    loading,
    dirty: draft.dirty || draft.aiDraft !== null,
    focusOpenedRef,
    handoffHandledPositionRef,
    onOpen: (id, tab) => {
      switchingAwayRef.current = true;
      resetEditorState();
      resetStatusBanners();
      setDeferredQuickNotice(null);
      setRequestedTab(tab);
      setSelected(id);
    },
    onSelectTab: setRequestedTab,
    onRefresh: refresh,
  });

  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!canRead) {
        setPage(null);
        setPosition(null);
        setJds([]);
        setSources([]);
        setRubrics([]);
        setLoadedDetailKey(null);
        setLoading(false);
        return;
      }
      const epoch = ++view.current;
      const ticket = session.ticket();
      const current = () =>
        alive.current &&
        epoch === view.current &&
        session.isCurrent(ticket) &&
        authority === staffAuthorityKey(session);
      setLoading(true);
      setReadFailed(false);
      setMessage("");
      try {
        const nextPage = await fetchPositionPage(
          session,
          companyId,
          { after, query, includeArchived },
          signal,
        );
        if (!current()) return;
        setPage(nextPage);
        if (selected) {
          const detail = await fetchPositionDetailBundle(
            session,
            companyId,
            selected,
            nextPage.constraints.max_page_size,
            signal,
          );
          if (!current()) return;
          const basePosition =
            restored.current?.position ?? currentPosition.current;
          const hasUnsaved = draft.dirtyRef.current;
          setPosition(detail.position);
          if (detail.position.archived_at !== null) {
            if (!restoreConflictRef.current) {
              draft.setConflict(false);
            }
          } else {
            if (restoreConflictRef.current) {
              draft.setRestoreConflict(false);
              draft.setConflict(false);
            }
            if (
              hasUnsaved &&
              basePosition &&
              basePosition.id === detail.position.id &&
              basePosition.revision !== detail.position.revision
            ) {
              draft.setConflict(true);
              draft.setReviewed([]);
            }
          }
          if (
            basePosition &&
            basePosition.id === detail.position.id &&
            basePosition.current_jd_id !== detail.position.current_jd_id &&
            !draft.jdDirtyRef.current &&
            (jdDraftRef.current.content !== "" ||
              jdDraftRef.current.source !== "" ||
              jdDraftRef.current.referenceDate !== "")
          ) {
            const nextCurrentJd =
              detail.position.current_jd_id !== null
                ? detail.jds.find(
                    (jd) => jd.id === detail.position.current_jd_id,
                  )
                : undefined;
            if (nextCurrentJd) draft.useJd(nextCurrentJd, { asCurrent: true });
            else draft.clearJdDraft();
          }
          restored.current = undefined;
          setJds(detail.jds);
          setSources(detail.sources);
          setRubrics(detail.rubrics);
          setBounds(detail.bounds);
          setLoadedDetailKey(JSON.stringify([scopeKey, detail.position.id]));
        } else {
          setPosition(null);
          setJds([]);
          setSources([]);
          setRubrics([]);
          setLoadedDetailKey(null);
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
    },
    [
      session,
      canRead,
      authority,
      companyId,
      scopeKey,
      selected,
      after,
      query,
      includeArchived,
      draft.dirtyRef,
      draft.jdDirtyRef,
      draft.setConflict,
      draft.setRestoreConflict,
      draft.setReviewed,
      draft.useJd,
      draft.clearJdDraft,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      view.current += 1;
      controller.abort();
    };
  }, [load, serial]);

  useEffect(() => {
    if (switchingAwayRef.current) {
      switchingAwayRef.current = false;
      discardDetachedDraftOutcome(session, authority, companyId, selected);
      return;
    }
    if (!canRead || selected === null) return;
    const outcome = takeDetachedCommandOutcome(session, companyId, selected);
    if (!outcome) return;
    if (outcome.kind === "success") {
      setMessage("");
      setSuccess(outcome.message);
      setRubricResult(outcome.rubricResult);
      setRestoredResult(outcome.restoredResult);
      return;
    }
    setSuccess("");
    setMessage(outcome.message);
    setRubricResult(outcome.rubricResult);
    if (outcome.quality !== null) {
      draft.setReport(outcome.quality);
      handleFocusRubricChecks();
    }
    if (outcome.conflict) draft.setConflict(true);
    if (outcome.restoreConflict) handleRestoreConflict();
  }, [
    authority,
    canRead,
    session,
    companyId,
    selected,
    draft.setReport,
    draft.setConflict,
    handleFocusRubricChecks,
    handleRestoreConflict,
  ]);

  usePositionFocus({
    selected,
    position,
    loading,
    rubricEditor: draft.rubricEditor,
    report: draft.report,
    checksFocusSerial,
    workspaceRootRef,
    focusOpenedRef,
    currentRubricHeadingRef,
    focusCurrentRubricRef,
    rubricChecksHeadingRef,
    focusRubricChecksRef,
  });

  const canIntake =
    !archived &&
    !position?.archived_at &&
    authorityMatches &&
    access.permissions.includes("candidate.write");

  const disabled =
    !canWrite ||
    runner.busy ||
    runner.uncertain ||
    loading ||
    draft.conflict ||
    archived ||
    !!position?.archived_at;

  return {
    openRequestRefused,
    canRead,
    canQuickCreate,
    canWrite,
    canIntake,
    selected,
    after,
    setAfter,
    includeArchived,
    setIncludeArchived,
    setQuery,
    search,
    setSearch,
    page,
    position,
    jds,
    sources,
    rubrics,
    bounds,
    detailLoaded,
    loading,
    readFailed,
    busy: runner.busy,
    uncertain: runner.uncertain,
    hasPendingCommand: runner.hasPendingCommand,
    message,
    setMessage,
    successMessage,
    rubricResult:
      rubricResult && (rubricResult.kind === "error" || !draft.rubricDirty)
        ? rubricResult.text
        : null,
    ...draft,
    loadJd: draft.useJd,
    useJd: (jd: JD) => {
      draft.useJd(jd);
      setJdOpenSerial((value) => value + 1);
    },
    openJdEditor: () => {
      setJdOpenSerial((value) => value + 1);
    },
    requestedTab,
    jdSaveSerial,
    jdOpenSerial,
    rubricChecksHeadingRef,
    archiveDialogOpen,
    setArchiveDialogOpen,
    renameOpen,
    setRenameOpen,
    restoreAsked,
    setRestoreAsked,
    jdAsked,
    setJdAsked,
    ...quick,
    quickTriggerRef,
    workspaceRootRef,
    currentRubricHeadingRef,
    selectionLocked,
    disabled,
    refresh,
    choose: chooseAndClearNotice,
    ...submitActions,
  };
}
