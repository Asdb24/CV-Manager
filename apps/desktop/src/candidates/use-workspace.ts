import { useCallback, useEffect, useRef, useState } from "react";
import {
  readStaffAccess,
  staffAccessMatches,
  staffAuthorityKey,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  candidateFailure,
  readCandidateView,
  type Candidate,
  type CandidateClient,
  type CandidateDuplicates,
  type CandidateFailure,
  type CandidateHistory,
  type CandidateMetadata,
  type CandidatePage,
} from "./client";
import { CandidateReadSlot } from "./lifecycle";
import { candidateCommands, type CandidateCommand } from "./commands";
import {
  buildCandidateCommand,
  describeCandidateSuccess,
  expiredRenewalFailure,
  expiredRenewalRecoveryFailure,
  inactiveEditorAction,
  isExpiredRenewalMismatch,
  isRetryableCandidateError,
  mergeCandidateMetadata,
  startCandidateCommand,
  type CandidateEditor,
} from "./command-helpers";
import { candidateDraft, renewalDraft, type CandidateDraft } from "./draft";
import type { CandidateListQuery } from "./list-view";
import { editPdfCheckState, usePdfPresence } from "./use-pdf-presence";
import { useCandidateRefresh } from "./use-refresh";
import {
  CANDIDATES_QUERY_MEMORY_KEY,
  CANDIDATES_SEARCH_MEMORY_KEY,
  INITIAL_CANDIDATES_QUERY,
} from "./list-memory";
import { firstPage } from "../cursor-pages";
import { authorityLost, SYNTHETIC_ONLY } from "../refresh";
import { useScreenMemory } from "../screen-memory";

export function useCandidateWorkspace({
  session,
  client,
  selectedId,
  onSelect,
  blocked,
}: {
  session: MemorySessionState;
  client: CandidateClient;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  blocked: boolean;
}) {
  const [accessState, setAccessState] = useState<{
    access: StaffAccess | null;
    status: "checking" | "ready" | "failed" | "refused";
  }>({ access: null, status: "checking" });
  const roleAccess = accessState.access;
  const accessLoading = !blocked && accessState.status === "checking";
  const accessFailed = !blocked && accessState.status === "failed";
  const authority = staffAuthorityKey(session);
  const canRead =
    !blocked &&
    !!roleAccess &&
    staffAccessMatches(session, roleAccess) &&
    roleAccess.permissions.includes("candidate.read");
  const canWrite =
    canRead && roleAccess.permissions.includes("candidate.write");
  // Erasure is an admin power (staff.manage), checked again by the server.
  const canErase = canRead && roleAccess.permissions.includes("staff.manage");
  const [erasures, setErasures] = useState(0);
  const [erasedId, setErasedId] = useState<string | null>(null);
  const leavingErased = selectedId !== null && selectedId === erasedId;
  const [metadata, setMetadata] = useState<CandidateMetadata | null>(null);
  const [loadedPage, setLoadedPage] = useState<{
    key: string;
    data: CandidatePage;
  } | null>(null);
  const [detail, setDetail] = useState<Candidate | null>(null);
  const [history, setHistory] = useState<CandidateHistory | null>(null);
  const [duplicates, setDuplicates] = useState<CandidateDuplicates | null>(
    null,
  );
  const [search, setSearch] = useScreenMemory(
    session,
    CANDIDATES_SEARCH_MEMORY_KEY,
    "",
  );
  const [query, setQueryState] = useScreenMemory(
    session,
    CANDIDATES_QUERY_MEMORY_KEY,
    INITIAL_CANDIDATES_QUERY,
  );
  const queryRef = useRef(query);
  queryRef.current = query;
  const pageKey = JSON.stringify([
    authority,
    query.text,
    query.archived,
    query.after,
  ]);
  const page = loadedPage?.key === pageKey ? loadedPage.data : null;
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<CandidateFailure | null>(null);
  const [success, setSuccess] = useState("");
  const [stale, setStale] = useState(false);
  const syntheticAttestation = SYNTHETIC_ONLY;
  const [editor, setEditor] = useState<CandidateEditor | null>(null);
  const [draft, setDraft] = useState<CandidateDraft>(() =>
    candidateDraft(null),
  );
  const [reason, setReason] = useState("");
  const [formFailure, setFormFailure] = useState<CandidateFailure | null>(null);
  const [conflict, setConflict] = useState(false);
  const [command, setCommand] = useState<CandidateCommand | null>(() =>
    candidateCommands.current(session),
  );
  const [pending, setPending] = useState(false);
  const [policiesPending, setPoliciesPending] = useState(false);
  const { pdfPresence, onPdfPresence } = usePdfPresence(detail);
  const slots = useRef({
    reads: new CandidateReadSlot(),
    metadata: new CandidateReadSlot(),
    history: new CandidateReadSlot(),
    authority: new CandidateReadSlot(),
    policy: new CandidateReadSlot(),
    renewal: new CandidateReadSlot(),
  }).current;
  const foregroundRead = useRef<object | null>(null);
  const alive = useRef(true);
  const view = useRef(0);
  const current = useRef({ authority, selectedId, blocked, canWrite });
  current.current = { authority, selectedId, blocked, canWrite };
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const watched = useRef<CandidateCommand | null>(null);
  const successTarget = useRef<string | null>(null);

  const discardDraft = useCallback(() => {
    setEditor(null);
    setDraft(candidateDraft(null));
  }, []);
  const clearEditor = useCallback(() => {
    discardDraft();
    setReason("");
    setFormFailure(null);
    setConflict(false);
  }, [discardDraft]);
  const revokeWrite = useCallback(() => {
    candidateCommands.purge(session);
    setCommand(null);
    discardDraft();
  }, [session, discardDraft]);
  const clearReads = useCallback(() => {
    slots.reads.clear();
    slots.history.clear();
    slots.authority.clear();
    slots.policy.clear();
    slots.renewal.clear();
  }, [slots]);
  const clearVisible = useCallback(() => {
    clearReads();
    setLoadedPage(null);
    setDetail(null);
    setHistory(null);
    setDuplicates(null);
  }, [clearReads]);
  const setQuery = useCallback(
    (
      next:
        | CandidateListQuery
        | ((previous: CandidateListQuery) => CandidateListQuery),
    ) => {
      const resolved =
        typeof next === "function" ? next(queryRef.current) : next;
      if (!Object.is(resolved, queryRef.current)) {
        queryRef.current = resolved;
        if (canRead && !leavingErased) setLoading(true);
        setQueryState(resolved);
      }
    },
    [canRead, leavingErased, setQueryState],
  );
  const syncInactiveRecord = useCallback(
    (record: Candidate) => {
      if (record.consent_status === "active") return "keep" as const;
      slots.reads.clear();
      slots.history.clear();
      setHistory(null);
      setDuplicates(null);
      const action = inactiveEditorAction(editorRef.current, record);
      if (action === "update_renew") setEditor({ kind: "renew", base: record });
      else if (action === "close") clearEditor();
      return action;
    },
    [slots, clearEditor],
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      view.current += 1;
      clearReads();
      slots.metadata.clear();
      // A write can already be committed. Keep its exact key/body in session memory.
    };
  }, [clearReads, slots]);

  const load = useCallback(async () => {
    clearVisible();
    if (!canRead || leavingErased) return;
    const operation = {};
    foregroundRead.current = operation;
    setLoading(true);
    setFailure(null);
    try {
      const result = await slots.reads.run(session, (signal) =>
        readCandidateView(client, selectedId, query, signal),
      );
      if (!result || !alive.current) return;
      setMetadata(result.meta);
      setLoadedPage(result.list ? { key: pageKey, data: result.list } : null);
      setDetail(result.person);
      setHistory(result.events);
      setDuplicates(result.matches);
      setStale(false);
      setLoading(false);
    } catch (error) {
      if (!alive.current) return;
      setFailure(candidateFailure(error).record);
      setLoading(false);
    } finally {
      if (foregroundRead.current === operation) foregroundRead.current = null;
    }
  }, [
    clearVisible,
    canRead,
    leavingErased,
    authority,
    blocked,
    slots,
    session,
    client,
    query,
    pageKey,
    selectedId,
  ]);

  const loadAccess = useCallback(async () => {
    if (blocked || !authority) {
      setAccessState({
        access: null,
        status: blocked ? "checking" : "refused",
      });
      return;
    }
    setAccessState((prev) => ({ ...prev, status: "checking" }));
    setFailure(null);
    try {
      const result = await slots.metadata.run(session, (signal) =>
        readStaffAccess(session, signal),
      );
      if (!result || !alive.current) return;
      setAccessState({ access: result, status: "ready" });
      setFailure(null);
      if (!result.permissions.includes("candidate.read")) {
        clearVisible();
        setMetadata(null);
      }
      if (!result.permissions.includes("candidate.write")) revokeWrite();
    } catch (error) {
      if (!alive.current) return;
      const lost = authorityLost(error);
      setAccessState({ access: null, status: lost ? "refused" : "failed" });
      clearVisible();
      // Only a lost authority discards the draft; an outage keeps it for
      // when access is confirmed again.
      if (lost) {
        setMetadata(null);
        discardDraft();
      }
      setFailure(candidateFailure(error).record);
    }
  }, [
    blocked,
    authority,
    slots,
    session,
    clearVisible,
    discardDraft,
    revokeWrite,
  ]);

  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    view.current += 1;
    clearEditor();
    if (selectedId === null || selectedId !== successTarget.current) {
      successTarget.current = null;
      setSuccess("");
    }
    setPending(false);
    watched.current = null;
    const remembered = candidateCommands.activate(session);
    setCommand(remembered);
  }, [authority, selectedId, session, clearEditor]);

  useEffect(() => {
    setErasedId(null);
  }, [authority, session]);

  useEffect(() => {
    if (erasedId === null) return;
    if (selectedId === erasedId) {
      onSelectRef.current(null);
      return;
    }
    setErasedId(null);
  }, [erasedId, selectedId]);

  useEffect(() => {
    if (!canWrite) {
      view.current += 1;
      watched.current = null;
      setPending(false);
    }
  }, [canWrite]);

  useEffect(() => {
    if (
      editor?.kind === "edit" &&
      !blocked &&
      detail !== null &&
      (pdfPresence === "present" ||
        detail.archived_at !== null ||
        detail.consent_status !== "active") &&
      !pending &&
      !command
    )
      clearEditor();
  }, [editor, blocked, detail, pdfPresence, pending, command, clearEditor]);

  useCandidateRefresh({
    enabled: canRead && !leavingErased,
    authority,
    blocked,
    selectedId,
    query,
    pageKey,
    client,
    session,
    authoritySlot: slots.authority,
    foregroundReadRef: foregroundRead,
    aliveRef: alive,
    onClearVisible: clearVisible,
    onRoleAccess: (access) => {
      setAccessState({ access, status: "ready" });
    },
    onReadRevoked: () => {
      clearVisible();
      setMetadata(null);
      discardDraft();
    },
    onWriteRevoked: revokeWrite,
    onRecordDenied: (record) => {
      clearVisible();
      discardDraft();
      setFailure(record);
    },
    onPage: setLoadedPage,
    onDetail: setDetail,
    onDuplicates: setDuplicates,
    onFailure: setFailure,
    onStale: setStale,
    onSyncInactive: syncInactiveRecord,
    onAuthorityLost: (record) => {
      clearVisible();
      setAccessState({ access: null, status: "refused" });
      setMetadata(null);
      discardDraft();
      setFailure(record);
    },
  });

  /** Nothing of the candidate stays on screen once the server refuses this person. */
  function hideWhenRefused(status: number) {
    if (status !== 401 && status !== 403) return;
    clearVisible();
    discardDraft();
  }

  async function observe(operation: CandidateCommand) {
    if (
      watched.current === operation ||
      !session.isCurrent(operation.ticket) ||
      !canWrite ||
      operation.authority !== authority
    )
      return;
    watched.current = operation;
    const expectedView = view.current;
    const expectedAuthority = authority;
    const expectedTarget = operation.target;
    const staleObserve = () =>
      !alive.current ||
      view.current !== expectedView ||
      current.current.authority !== expectedAuthority ||
      !current.current.canWrite ||
      current.current.blocked ||
      !session.isCurrent(operation.ticket);
    setPending(true);
    setFormFailure(null);
    const result = await startCandidateCommand(client, operation);
    if (!result) {
      if (watched.current === operation) watched.current = null;
      if (alive.current && view.current === expectedView) setPending(false);
      return;
    }
    const owns = candidateCommands.current(session) === operation;
    if (staleObserve() || !owns) {
      if (watched.current === operation) watched.current = null;
      if (alive.current && view.current === expectedView) setPending(false);
      return;
    }
    if (watched.current === operation) watched.current = null;
    if (result.ok) {
      setPending(false);
      candidateCommands.complete(session, expectedTarget, operation);
      setCommand(null);
      clearEditor();
      if (operation.kind === "renew" || operation.kind === "withdraw") {
        setErasures((value) => value + 1);
      }
      // A correction arriving after selection/navigation cannot revive the old person.
      if (
        operation.kind !== "create" &&
        current.current.selectedId !== operation.id
      ) {
        void load();
        return;
      }
      successTarget.current = result.value.candidate.id;
      setSuccess(describeCandidateSuccess(operation.kind, result.value));
      if (operation.kind === "create") onSelect(result.value.candidate.id);
      else void load();
      return;
    }
    const error = candidateFailure(result.error);
    if (isExpiredRenewalMismatch(operation, error)) {
      candidateCommands.complete(session, expectedTarget, operation);
      setCommand(null);
      if (current.current.selectedId !== operation.id) {
        setPending(false);
        setFormFailure(expiredRenewalFailure("other"));
        return;
      }
      try {
        const record = await slots.renewal.run(session, (signal) =>
          client.get(operation.id, signal),
        );
        if (!record || staleObserve()) return;
        if (current.current.selectedId === record.id) {
          setDetail(record);
          const next = expiredRenewalRecoveryFailure(
            syncInactiveRecord(record),
            record,
          );
          if (next) setFormFailure(next);
        } else {
          setFormFailure(expiredRenewalFailure("other"));
        }
      } catch (readError) {
        if (staleObserve()) return;
        const readFailure = candidateFailure(readError);
        hideWhenRefused(readFailure.status);
        setFormFailure(readFailure.record);
      } finally {
        if (alive.current && view.current === expectedView) setPending(false);
      }
      return;
    }
    setPending(false);
    setFormFailure(error.record);
    if (isRetryableCandidateError(error)) {
      operation.completion = null;
      setCommand(operation);
    } else {
      candidateCommands.complete(session, expectedTarget, operation);
      setCommand(null);
      if (error.record.action === "reload_current_revision") setConflict(true);
      else hideWhenRefused(error.status);
    }
  }

  useEffect(() => {
    if (
      command !== null &&
      command.completion !== null &&
      !blocked &&
      canWrite &&
      watched.current !== command &&
      command.authority === authority &&
      session.isCurrent(command.ticket)
    ) {
      void observe(command);
    }
  }, [command, blocked, canWrite, authority, selectedId, session]);

  function erased(ids: readonly string[]) {
    if (ids.length === 0) return;
    setErasures((value) => value + 1);
    if (selectedId !== null && ids.includes(selectedId)) {
      view.current += 1;
      clearVisible();
      discardDraft();
      setSuccess("");
      successTarget.current = null;
      setErasedId(selectedId);
      setQueryState((previous) => firstPage(previous));
      return;
    }
    setQueryState((previous) => ({ ...firstPage(previous) }));
  }

  function closeEditor() {
    if (!pending) clearEditor();
  }

  function refreshAfterKept() {
    setErasures((value) => value + 1);
    void load();
  }

  function open(kind: CandidateCommand["kind"]) {
    if (!metadata || blocked || !canWrite) return;
    if (kind === "edit" && pdfPresence !== "empty") return;
    const previous = candidateCommands.current(session);
    if (previous) {
      setCommand(previous);
      return;
    }
    const base = kind === "create" ? null : detail;
    if (kind !== "create" && !base) return;
    setEditor({ kind, base });
    setDraft(
      kind === "renew" && base
        ? renewalDraft(base, metadata)
        : candidateDraft(base, metadata),
    );
    setReason("");
    setFormFailure(null);
    setConflict(false);
  }

  const editPdfCheck = editPdfCheckState(
    editor?.kind === "edit",
    pdfPresence,
    detail !== null,
    loading,
    failure !== null,
  );

  function submit() {
    if (
      !editor ||
      !authority ||
      !canWrite ||
      !metadata ||
      pending ||
      conflict ||
      editPdfCheck !== "ready" ||
      candidateCommands.current(session)
    )
      return;
    const built = buildCandidateCommand({
      editor,
      draft,
      reason,
      session,
      authority,
      syntheticAttestation,
      constraints: metadata.constraints,
    });
    if (!built.ok) {
      if (built.failure) setFormFailure(built.failure);
      return;
    }
    const { operation } = built;
    if (!candidateCommands.begin(session, operation.target, operation)) return;
    setCommand(operation);
    void observe(operation);
  }

  function resume() {
    const operation = candidateCommands.current(session);
    if (!operation) return;
    setCommand(operation);
    void observe(operation);
  }

  async function moreHistory() {
    if (!detail || !canRead || !history?.next_after_revision) return;
    try {
      const result = await slots.history.run(session, (signal) =>
        client.history(detail.id, history.next_after_revision, signal),
      );
      if (result && alive.current)
        setHistory({ ...result, items: [...history.items, ...result.items] });
    } catch (error) {
      if (alive.current) setFailure(candidateFailure(error).record);
    }
  }

  async function morePolicies() {
    if (!canRead || !metadata?.next_after || policiesPending) return;
    setPoliciesPending(true);
    try {
      const result = await slots.policy.run(session, (signal) =>
        client.metadata(metadata.next_after, signal),
      );
      if (!result || !alive.current) return;
      setMetadata((previous) => mergeCandidateMetadata(previous, result));
    } catch (error) {
      if (alive.current) setFormFailure(candidateFailure(error).record);
    } finally {
      if (alive.current && current.current.authority === authority)
        setPoliciesPending(false);
    }
  }

  const busy = pending || !!command || blocked || !canWrite;

  return {
    roleAccess,
    accessLoading,
    accessFailed,
    authority,
    canRead,
    canWrite,
    canErase,
    erasures,
    metadata,
    page,
    detail,
    history,
    duplicates,
    search,
    setSearch,
    query,
    setQuery,
    loading,
    failure,
    success,
    stale,
    syntheticAttestation,
    editor,
    closeEditor,
    draft,
    setDraft,
    reason,
    setReason,
    formFailure,
    conflict,
    command,
    pending,
    policiesPending,
    pdfPresence,
    editPdfCheck,
    onPdfPresence,
    busy,
    load,
    loadAccess,
    select: onSelect,
    erased,
    refreshAfterKept,
    open,
    submit,
    resume,
    moreHistory,
    morePolicies,
  };
}
