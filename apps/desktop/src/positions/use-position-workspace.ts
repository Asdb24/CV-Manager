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
import { withCriterionKeys } from "./criterion-key";
import { canOpenQuickPosition } from "./quick-create-flow";
import { usePositionCommandRunner } from "./use-position-command-runner";
import { usePositionDraft } from "./use-position-draft";
import { usePositionFocus } from "./use-position-focus";
import { usePositionOpenRequest } from "./use-position-open-request";
import { usePositionQuickHandoff } from "./use-position-quick-handoff";
import type { PositionTab } from "./use-position-tab";
import {
  archivePositionCommand,
  fetchMoreJdHistory,
  fetchMoreRubricHistory,
  fetchMoreSourceHistory,
  fetchPositionDetailBundle,
  fetchPositionPage,
  renamePositionCommand,
  restorePositionCommand,
  saveJdCommand,
  saveRubricCommand,
  saveSourceCommand,
} from "./workspace-commands";
import {
  RequestFailure,
  commands,
  draftStore,
  type PositionOpenRequest,
  type RubricCommandResult,
  type SourceDraft,
} from "./workspace-store";

export function usePositionWorkspace({
  session,
  access,
  companyId,
  archived,
  openRequest,
  onOpenRequestTaken,
}: {
  session: MemorySessionState;
  access: StaffAccess;
  companyId: string;
  archived: boolean;
  openRequest: PositionOpenRequest | null;
  onOpenRequestTaken: (() => void) | undefined;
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
  const [jdAfter, setJdAfter] = useState<number | null>(null);
  const [sources, setSources] = useState<JobSource[]>([]);
  const [sourceAfter, setSourceAfter] = useState<number | null>(null);
  const [rubrics, setRubrics] = useState<Rubric[]>([]);
  const [rubricAfter, setRubricAfter] = useState<number | null>(null);
  const [bounds, setBounds] = useState<Bounds | null>(null);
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
  const writeAllowed = useRef(canWrite);
  writeAllowed.current = canWrite;
  const workspaceRootRef = useRef<HTMLDivElement>(null);
  const focusSelectedHeadingRef = useRef(false);
  const currentRubricHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusCurrentRubricRef = useRef(false);
  const rubricChecksHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusRubricChecksRef = useRef(false);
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
  });

  const refresh = useCallback(() => {
    setSerial((value) => value + 1);
  }, []);

  const handleSourceSaved = useCallback(
    (sourceBase: string, sourceDraft: SourceDraft) => {
      draft.setSourceBase(sourceBase);
      draft.setSourceDraft(sourceDraft);
    },
    [draft.setSourceBase, draft.setSourceDraft],
  );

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
    draft.setRestoreConflict(true);
    setRestoreAsked(false);
  }, [draft.setRestoreConflict]);

  const handleJdSaved = useCallback(() => {
    setJdSaveSerial((value) => value + 1);
  }, []);

  const handleFocusRubricChecks = useCallback(() => {
    focusRubricChecksRef.current = true;
    setChecksFocusSerial((value) => value + 1);
  }, []);

  const runner = usePositionCommandRunner({
    session,
    authority,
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
    onJdSaved: handleJdSaved,
    onSourceSaved: handleSourceSaved,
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

  const quick = usePositionQuickHandoff({
    session,
    authority,
    companyId,
    busy: runner.busy,
    uncertain: runner.uncertain,
    dirty: draft.dirty,
    selectionLocked,
    aiDraft: draft.aiDraft,
    position,
    page,
    restoredRef: restored,
    dirtyRef: draft.dirtyRef,
    selectionLockedRef,
    aiDraftRef: draft.aiDraftRef,
    focusSelectedHeadingRef,
    resetEditorState,
    onSelectPosition: setSelected,
    onRefresh: refresh,
    onStatusReset: resetStatusBanners,
    onSuccess: setSuccess,
    choose,
  });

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
    restoredRef: restored,
    focusSelectedHeadingRef,
    onOpen: (id, tab) => {
      resetEditorState();
      resetStatusBanners();
      setDeferredQuickNotice(null);
      setRequestedTab(tab);
      setSelected(id);
    },
    onSelectTab: setRequestedTab,
    onRefresh: refresh,
  });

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
    const current = () =>
      alive.current &&
      epoch === view.current &&
      session.isCurrent(ticket) &&
      authority === staffAuthorityKey(session);
    setLoading(true);
    setReadFailed(false);
    setMessage("");
    try {
      const nextPage = await fetchPositionPage(session, companyId, {
        after,
        query,
        includeArchived,
      });
      if (!current()) return;
      setPage(nextPage);
      if (selected) {
        const detail = await fetchPositionDetailBundle(
          session,
          companyId,
          selected,
        );
        if (!current()) return;
        setPosition(detail.position);
        if (
          restored.current?.dirty &&
          restored.current.position &&
          restored.current.position.revision !== detail.position.revision
        ) {
          draft.setConflict(true);
          draft.setReviewed([]);
        }
        restored.current = undefined;
        setJds(detail.jds);
        setJdAfter(detail.jdAfter);
        setSources(detail.sources);
        setSourceAfter(detail.sourceAfter);
        setRubrics(detail.rubrics);
        setRubricAfter(detail.rubricAfter);
        setBounds(detail.bounds);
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
    draft.setConflict,
    draft.setReviewed,
  ]);

  useEffect(() => {
    void load();
    return () => {
      view.current += 1;
    };
  }, [load, serial]);

  usePositionFocus({
    selected,
    position,
    loading,
    rubricEditor: draft.rubricEditor,
    report: draft.report,
    checksFocusSerial,
    workspaceRootRef,
    focusSelectedHeadingRef,
    currentRubricHeadingRef,
    focusCurrentRubricRef,
    rubricChecksHeadingRef,
    focusRubricChecksRef,
  });

  async function more(kind: "jd" | "source" | "rubric") {
    if (!selected || loading || runner.busy || runner.uncertain) return;
    const epoch = view.current;
    const ticket = session.ticket();
    setLoading(true);
    try {
      const stillCurrent = () =>
        alive.current &&
        view.current === epoch &&
        session.isCurrent(ticket) &&
        authority === staffAuthorityKey(session);
      if (kind === "jd") {
        const result = await fetchMoreJdHistory(
          session,
          companyId,
          selected,
          jdAfter,
        );
        if (stillCurrent()) {
          setJds((old) => [...old, ...result.items]);
          setJdAfter(result.next_after_version);
        }
      } else if (kind === "source") {
        const result = await fetchMoreSourceHistory(
          session,
          companyId,
          selected,
          sourceAfter,
        );
        if (stillCurrent()) {
          setSources((old) => [...old, ...result.items]);
          setSourceAfter(result.next_after_version);
        }
      } else {
        const result = await fetchMoreRubricHistory(
          session,
          companyId,
          selected,
          rubricAfter,
        );
        if (stillCurrent()) {
          setRubrics((old) => [...old, ...result.items]);
          setRubricAfter(result.next_after_version);
        }
      }
    } catch (error) {
      if (alive.current && view.current === epoch) {
        setMessage(
          error instanceof RequestFailure
            ? error.message
            : "Chưa tải được lịch sử.",
        );
      }
    } finally {
      if (alive.current && view.current === epoch) setLoading(false);
    }
  }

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

  const saveJd = (status: "draft" | "approved") => {
    if (!position) return;
    void runner.send(
      saveJdCommand(session, companyId, position, {
        content: draft.jdContent,
        source: draft.jdSource,
        referenceDate: draft.referenceDate,
        status,
      }),
    );
  };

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
    jdAfter,
    sources,
    sourceAfter,
    rubrics,
    rubricAfter,
    bounds,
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
    retryUncertain: () => {
      void runner.send();
    },
    choose: chooseAndClearNotice,
    more,
    submitRename: () => {
      if (!position) return;
      void runner.send(
        renamePositionCommand(session, companyId, position, draft.title),
      );
    },
    submitArchive: () => {
      if (!position) return;
      void runner.send(archivePositionCommand(session, companyId, position));
    },
    submitRestore: () => {
      if (!position) return;
      if (runner.hasPendingCommand) {
        void runner.send();
        return;
      }
      void runner.send(
        restorePositionCommand(session, companyId, position),
        "restore",
      );
    },
    saveJd,
    requestSaveJd: (status: "draft" | "approved") => {
      if (!position) return;
      if (position.readiness.rubric_id) {
        setJdAsked(status);
        return;
      }
      saveJd(status);
    },
    submitSource: (status: "draft" | "approved") => {
      if (!position) return;
      void runner.send(
        saveSourceCommand(
          session,
          companyId,
          position,
          draft.sourceDraft,
          draft.sourceBase,
          status,
        ),
      );
    },
    submitRubric: (status: "draft" | "approved") => {
      if (!position) return;
      const keyed = withCriterionKeys(
        draft.definition,
        rubrics.flatMap((rubric) =>
          rubric.definition.criteria.map((criterion) => criterion.key),
        ),
      );
      if (keyed !== draft.definition) draft.setDefinition(keyed);
      void runner.send(
        saveRubricCommand(session, companyId, position, {
          previousId: draft.definitionBase,
          status,
          definition: keyed,
          reviewedWarnings: draft.reviewed,
        }),
        "rubric",
      );
    },
    reapplyConflict: () => {
      if (draft.rubricEditor) {
        draft.setDefinitionBase(rubrics.at(-1)?.id ?? null);
      }
      draft.setReviewed([]);
      draft.setConflict(false);
      draft.setRestoreConflict(false);
      setRubricResult(null);
      setMessage(
        "Đã chọn áp dụng lại trên phiên bản đang hiển thị. Kiểm tra nội dung rồi bấm lưu.",
      );
    },
  };
}
