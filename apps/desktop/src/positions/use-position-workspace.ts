import { useCallback, useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Bounds,
  JD,
  JobSource,
  Position,
  PositionPage,
  PositionRestoreCommand,
  Quality,
  Rubric,
} from "@cv/api-client/position";
import {
  staffAccessMatches,
  staffAuthorityKey,
  type StaffAccess,
} from "@cv/api-client/company";
import { describeRestore } from "../restore-summary";
import { canOpenQuickPosition } from "./quick-create-flow";
import { usePositionCommandRunner } from "./use-position-command-runner";
import { usePositionDraft } from "./use-position-draft";
import { usePositionQuickHandoff } from "./use-position-quick-handoff";
import {
  archivePositionCommand,
  createPositionCommand,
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
  type SourceDraft,
} from "./workspace-store";

export function usePositionWorkspace({
  session,
  access,
  companyId,
  archived,
  appearance,
}: {
  session: MemorySessionState;
  access: StaffAccess;
  companyId: string;
  archived: boolean;
  appearance: "authoring" | "reference";
}) {
  const authority = staffAuthorityKey(session);
  const authorityMatches = staffAccessMatches(session, access);
  const canRead =
    authorityMatches && access.permissions.includes("position.read");
  const canQuickCreate =
    authorityMatches && canOpenQuickPosition(access.permissions);
  const canWrite = canRead && canQuickCreate;
  const canIntake =
    !archived &&
    authorityMatches &&
    access.permissions.includes("candidate.write");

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
  const [restoredResult, setRestoredResult] = useState<{
    id: string;
    summary: PositionRestoreCommand["restore"];
  } | null>(null);
  const successMessage =
    restoredResult && position?.id === restoredResult.id
      ? describeRestore(restoredResult.summary, position.archived_at !== null)
      : success;

  const [archiveAsked, setArchiveAsked] = useState(false);
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [restoreAsked, setRestoreAsked] = useState(false);
  const [jdAsked, setJdAsked] = useState<"draft" | "approved" | null>(null);
  const [manualCreateOpen, setManualCreateOpen] = useState(() =>
    Boolean(initial && !initial.selected && initial.title),
  );

  const quickTriggerRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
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

  const handleCreated = useCallback(() => {
    draft.setTitle("");
    setManualCreateOpen(false);
  }, [draft.setTitle]);

  const handleSourceSaved = useCallback(
    (sourceBase: string, sourceDraft: SourceDraft) => {
      draft.setSourceBase(sourceBase);
      draft.setSourceDraft(sourceDraft);
    },
    [draft.setSourceBase, draft.setSourceDraft],
  );

  const handleRubricSaved = useCallback(
    (rubricId: string, quality: Quality) => {
      draft.setAiDraft(null);
      draft.setDefinitionBase(rubricId);
      draft.setReport(quality);
      draft.setReviewed([]);
    },
    [
      draft.setAiDraft,
      draft.setDefinitionBase,
      draft.setReport,
      draft.setReviewed,
    ],
  );

  const handleClearCommandUi = useCallback(() => {
    draft.setConflict(false);
    draft.setRestoreConflict(false);
    setRestoreAsked(false);
    setRenameOpen(false);
    setArchiveDialogOpen(false);
    setArchiveAsked(false);
  }, [draft.setConflict, draft.setRestoreConflict]);

  const handleRestoreConflict = useCallback(() => {
    draft.setRestoreConflict(true);
    setRestoreAsked(false);
  }, [draft.setRestoreConflict]);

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
    onCreated: handleCreated,
    onSourceSaved: handleSourceSaved,
    onRubricSaved: handleRubricSaved,
    onClearCommandUi: handleClearCommandUi,
    onSetReport: draft.setReport,
    onSetConflict: draft.setConflict,
    onRestoreConflict: handleRestoreConflict,
    onSetLoading: setLoading,
    onSetMessage: setMessage,
    onSetSuccess: setSuccess,
    onSetRestoredResult: setRestoredResult,
    onRefresh: refresh,
  });

  const selectionLocked = !canRead || runner.busy || runner.uncertain;
  const selectionLockedRef = useRef(selectionLocked);
  selectionLockedRef.current = selectionLocked;

  const resetEditorState = useCallback(() => {
    setPosition(null);
    draft.resetDrafts();
    setRestoredResult(null);
    setArchiveAsked(false);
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

  const selectQuickPosition = useCallback((id: string) => {
    setManualCreateOpen(false);
    setSelected(id);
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
      if (id !== null) setManualCreateOpen(false);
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
    appearance,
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
    onSelectPosition: selectQuickPosition,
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

  useEffect(() => {
    if (!focusSelectedHeadingRef.current || selected === null) return;
    if (appearance === "reference") {
      const frame = requestAnimationFrame(() => {
        const root = workspaceRootRef.current;
        if (!root) return;
        const heading = root.querySelector<HTMLElement>(
          "[data-position-detail-heading]",
        );
        if (heading) {
          heading.tabIndex = -1;
          heading.focus();
          if (!loading && position?.id === selected) {
            focusSelectedHeadingRef.current = false;
          }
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
    if (
      selected ||
      loading ||
      !focusCreation.current ||
      (appearance === "reference" && !manualCreateOpen)
    ) {
      return;
    }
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
  }, [selected, loading, appearance, manualCreateOpen]);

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

  const disabled =
    !canWrite ||
    runner.busy ||
    runner.uncertain ||
    loading ||
    draft.conflict ||
    archived ||
    !!position?.archived_at;

  return {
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
    ...draft,
    archiveAsked,
    setArchiveAsked,
    archiveDialogOpen,
    setArchiveDialogOpen,
    renameOpen,
    setRenameOpen,
    restoreAsked,
    setRestoreAsked,
    jdAsked,
    setJdAsked,
    manualCreateOpen,
    setManualCreateOpen,
    ...quick,
    quickTriggerRef,
    creationFormRef,
    workspaceRootRef,
    authoringPositionHeadingRef,
    selectionLocked,
    disabled,
    refresh,
    retryUncertain: () => {
      void runner.send();
    },
    choose: chooseAndClearNotice,
    more,
    openManualCreate: () => {
      if (selected === null && manualCreateOpen) {
        creationFormRef.current?.querySelector("input")?.focus();
        return;
      }
      if (selected !== null && !chooseAndClearNotice(null)) return;
      setManualCreateOpen(true);
      focusCreation.current = true;
    },
    submitCreate: () => {
      void runner.send(createPositionCommand(session, companyId, draft.title));
    },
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
    saveJd: (status: "draft" | "approved") => {
      if (!position) return;
      void runner.send(
        saveJdCommand(session, companyId, position, {
          content: draft.jdContent,
          source: draft.jdSource,
          referenceDate: draft.referenceDate,
          status,
        }),
      );
    },
    requestSaveJd: (status: "draft" | "approved") => {
      if (!position) return;
      if (position.readiness.rubric_id) {
        setJdAsked(status);
        return;
      }
      void runner.send(
        saveJdCommand(session, companyId, position, {
          content: draft.jdContent,
          source: draft.jdSource,
          referenceDate: draft.referenceDate,
          status,
        }),
      );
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
      void runner.send(
        saveRubricCommand(session, companyId, position, {
          previousId: draft.definitionBase,
          status,
          definition: draft.definition,
          reviewedWarnings: draft.reviewed,
        }),
      );
    },
    reapplyConflict: () => {
      if (draft.rubricEditor) {
        draft.setDefinitionBase(rubrics.at(-1)?.id ?? null);
      }
      draft.setReviewed([]);
      draft.setConflict(false);
      draft.setRestoreConflict(false);
      setMessage(
        "Đã chọn áp dụng lại trên phiên bản đang hiển thị. Kiểm tra nội dung rồi bấm lưu.",
      );
    },
  };
}
