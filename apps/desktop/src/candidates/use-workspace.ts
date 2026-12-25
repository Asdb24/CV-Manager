import { useCallback, useEffect, useRef, useState } from "react";
import {
  readStaffAccess,
  staffAccessMatches,
  staffAuthorityKey,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "../companies/access";
import {
  candidateFailure,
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
  executeCandidateCommand,
  inactiveEditorAction,
  isExpiredRenewalMismatch,
  isRetryableCandidateError,
  renewalContactRequiredFailure,
  type CandidateEditor,
} from "./command-helpers";
import { candidateDraft, renewalDraft, type CandidateDraft } from "./draft";
import type { CandidateListQuery } from "./list-view";
import { FIRST_PAGE, firstPage } from "../cursor-pages";
import { authorityLost, DATA_REFRESH_MS, SYNTHETIC_ONLY } from "../refresh";
import { useScreenMemory } from "../screen-memory";

export function useCandidateWorkspace({
  session,
  client,
  access,
  selectedId,
  onSelect,
  blocked,
}: {
  session: MemorySessionState;
  client: CandidateClient;
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  blocked: boolean;
}) {
  const [roleAccess, setRoleAccess] = useState<StaffAccess | null>(null);
  const [accessLoading, setAccessLoading] = useState(true);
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
  const [page, setPage] = useState<CandidatePage | null>(null);
  const [detail, setDetail] = useState<Candidate | null>(null);
  const [history, setHistory] = useState<CandidateHistory | null>(null);
  const [duplicates, setDuplicates] = useState<CandidateDuplicates | null>(
    null,
  );
  const [search, setSearch] = useScreenMemory(session, "candidates.search", "");
  const [query, setQuery] = useScreenMemory<CandidateListQuery>(
    session,
    "candidates.query",
    { ...FIRST_PAGE, text: "", archived: false },
  );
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
  // "id:revision" of the shown record once its CV list holds a PDF.
  const [pdfOwner, setPdfOwner] = useState<string | null>(null);
  const pdfKey = detail ? `${detail.id}:${String(detail.revision)}` : null;
  const onHasPdf = useCallback(
    (has: boolean) => {
      setPdfOwner((previous) =>
        has ? pdfKey : previous === pdfKey ? null : previous,
      );
    },
    [pdfKey],
  );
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
    setPage(null);
    setDetail(null);
    setHistory(null);
    setDuplicates(null);
  }, [clearReads]);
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
      const result = await slots.reads.run(session, async (signal) => {
        const [meta, list, person] = await Promise.all([
          client.metadata(null, signal),
          selectedId === null
            ? client.list(query.text, query.archived, query.after, signal)
            : null,
          selectedId !== null ? client.get(selectedId, signal) : null,
        ]);
        const [events, matches] =
          person?.consent_status === "active"
            ? await Promise.all([
                client.history(person.id, null, signal),
                client.duplicates(person.id, signal),
              ])
            : [null, null];
        return { meta, list, person, events, matches };
      });
      if (!result || !alive.current) return;
      setMetadata(result.meta);
      setPage(result.list);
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
    selectedId,
  ]);

  const loadAccess = useCallback(async () => {
    if (blocked) {
      setRoleAccess(null);
      setAccessLoading(false);
      return;
    }
    setAccessLoading(true);
    try {
      const result = await slots.metadata.run(session, (signal) =>
        readStaffAccess(session, signal),
      );
      if (!result || !alive.current) return;
      setRoleAccess(result);
      if (!result.permissions.includes("candidate.read")) {
        clearVisible();
        setMetadata(null);
      }
      if (!result.permissions.includes("candidate.write")) revokeWrite();
    } catch (error) {
      if (alive.current) {
        setRoleAccess(null);
        clearVisible();
        // Only a lost authority discards the draft; an outage keeps it for
        // when access is confirmed again.
        if (authorityLost(error)) {
          setMetadata(null);
          discardDraft();
        }
        setFailure(candidateFailure(error).record);
      }
    } finally {
      if (alive.current) setAccessLoading(false);
    }
  }, [blocked, slots, session, clearVisible, discardDraft, revokeWrite]);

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
    if (!canRead || leavingErased) {
      clearVisible();
      if (blocked) {
        // An unconfirmed session check is not a lost session. Keep the editor
        // and draft; the form stays disabled until the check succeeds.
        watched.current = null;
        setPending(false);
      }
      return;
    }
    let cancelled = false;
    const isCancelled = () => cancelled;
    let refreshing = false;
    const refresh = async () => {
      // Foreground loads clear private views and own their read lane. A later
      // foreground load cancels this lane before either result can publish.
      if (cancelled || refreshing || foregroundRead.current) return;
      refreshing = true;
      // The last authorized suggestions stay until this refresh answers, so a
      // routine refresh does not flicker. Any authority loss below clears them.
      try {
        const result = await slots.authority.run(session, async (signal) => {
          const verified = await readStaffAccess(session, signal);
          if (!verified.permissions.includes("candidate.read"))
            return { verified, readable: false as const };
          const { text, archived, after } = query;
          const list =
            selectedId === null
              ? await client.list(text, archived, after, signal)
              : null;
          const record =
            selectedId !== null ? await client.get(selectedId, signal) : null;
          let matches: CandidateDuplicates | null = null;
          let matchesFailure: CandidateFailure | null = null;
          if (record?.consent_status === "active") {
            try {
              matches = await client.duplicates(record.id, signal);
            } catch (error) {
              const failure = candidateFailure(error);
              if (failure.status === 401 || failure.status === 403) throw error;
              // A suggestion-only transport failure must not discard a draft.
              // The independently authorized list/detail can still be published.
              matchesFailure = failure.record;
            }
          }
          return {
            verified,
            readable: true as const,
            list,
            record,
            matches,
            matchesFailure,
          };
        });
        if (!result || isCancelled() || !alive.current) return;
        setStale(false);
        setRoleAccess(result.verified);
        if (!result.readable) {
          clearVisible();
          setMetadata(null);
          discardDraft();
          return;
        }
        if (!result.verified.permissions.includes("candidate.write"))
          revokeWrite();
        setPage(result.list);
        setDetail(result.record);
        setDuplicates(result.matches);
        if (result.matchesFailure) setFailure(result.matchesFailure);
        if (result.record) syncInactiveRecord(result.record);
      } catch (error) {
        if (isCancelled() || !alive.current) return;
        if (!authorityLost(error)) {
          // Offline, 429 or 5xx: keep the last authorized view and the draft.
          setStale(true);
          return;
        }
        clearVisible();
        setRoleAccess(null);
        setMetadata(null);
        discardDraft();
        setFailure(candidateFailure(error).record);
      } finally {
        refreshing = false;
      }
    };
    const trigger = () => {
      void refresh();
    };
    const timer = setInterval(trigger, DATA_REFRESH_MS);
    window.addEventListener("focus", trigger);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", trigger);
      slots.authority.clear();
    };
  }, [
    canRead,
    leavingErased,
    authority,
    blocked,
    selectedId,
    query,
    client,
    session,
    access,
    slots,
    clearVisible,
    discardDraft,
    revokeWrite,
    syncInactiveRecord,
  ]);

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
    if (!operation.active && operation.completion === null) {
      operation.active = true;
      operation.completion = executeCandidateCommand(client, operation)
        .then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        )
        .finally(() => {
          operation.active = false;
        });
    }
    const result = await operation.completion;
    if (!result) return;
    const owns = candidateCommands.current(session) === operation;
    if (staleObserve() || !owns) return;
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
      try {
        const record = await slots.renewal.run(session, (signal) =>
          client.get(operation.id, signal),
        );
        if (!record || staleObserve()) return;
        if (current.current.selectedId === record.id) setDetail(record);
        const action = syncInactiveRecord(record);
        if (action === "update_renew")
          setFormFailure(renewalContactRequiredFailure());
        else if (action !== "close") setFormFailure(error.record);
      } catch (readError) {
        if (staleObserve()) return;
        const readFailure = candidateFailure(readError);
        if (readFailure.status === 401 || readFailure.status === 403) {
          clearVisible();
          discardDraft();
        }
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
      else if (error.status === 401 || error.status === 403) {
        clearVisible();
        discardDraft();
      }
    }
  }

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
      setQuery((previous) => firstPage(previous));
      return;
    }
    setQuery((previous) => ({ ...firstPage(previous) }));
  }

  function refreshAfterKept() {
    setErasures((value) => value + 1);
    void load();
  }

  function open(kind: CandidateCommand["kind"]) {
    if (!metadata || blocked || !canWrite) return;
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

  function submit() {
    if (
      !editor ||
      !authority ||
      !canWrite ||
      !metadata ||
      pending ||
      conflict ||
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
      setMetadata((previous) =>
        previous
          ? {
              ...result,
              policies: [
                ...previous.policies.filter(
                  (item) =>
                    !result.policies.some((next) => next.id === item.id),
                ),
                ...result.policies,
              ],
            }
          : result,
      );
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
    setEditor,
    draft,
    setDraft,
    reason,
    setReason,
    formFailure,
    conflict,
    command,
    pending,
    policiesPending,
    pdfOwner,
    pdfKey,
    onHasPdf,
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
