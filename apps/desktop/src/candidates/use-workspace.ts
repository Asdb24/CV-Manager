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
  isRetryableCandidateError,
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
  const reads = useRef(new CandidateReadSlot()).current;
  const metadataReads = useRef(new CandidateReadSlot()).current;
  const historyReads = useRef(new CandidateReadSlot()).current;
  const authorityReads = useRef(new CandidateReadSlot()).current;
  const policyReads = useRef(new CandidateReadSlot()).current;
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

  const clearVisible = useCallback(() => {
    reads.clear();
    historyReads.clear();
    authorityReads.clear();
    policyReads.clear();
    setPage(null);
    setDetail(null);
    setHistory(null);
    setDuplicates(null);
  }, [reads, historyReads, authorityReads, policyReads]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      view.current += 1;
      reads.clear();
      metadataReads.clear();
      historyReads.clear();
      authorityReads.clear();
      policyReads.clear();
      // A write can already be committed. Keep its exact key/body in session memory.
    };
  }, [reads, metadataReads, historyReads, authorityReads, policyReads]);

  const load = useCallback(async () => {
    clearVisible();
    if (!canRead || leavingErased) return;
    const operation = {};
    foregroundRead.current = operation;
    setLoading(true);
    setFailure(null);
    try {
      const result = await reads.run(session, async (signal) => {
        const [meta, list, person] = await Promise.all([
          client.metadata(null, signal),
          client.list(query.text, query.archived, query.after, signal),
          selectedId ? client.get(selectedId, signal) : Promise.resolve(null),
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
    reads,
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
      const result = await metadataReads.run(session, (signal) =>
        readStaffAccess(session, signal),
      );
      if (!result || !alive.current) return;
      setRoleAccess(result);
      if (!result.permissions.includes("candidate.read")) {
        clearVisible();
        setMetadata(null);
      }
      if (!result.permissions.includes("candidate.write")) {
        candidateCommands.purge(session);
        setCommand(null);
        setEditor(null);
        setDraft(candidateDraft(null));
      }
    } catch (error) {
      if (alive.current) {
        setRoleAccess(null);
        clearVisible();
        // Only a lost authority discards the draft; an outage keeps it for
        // when access is confirmed again.
        if (authorityLost(error)) {
          setMetadata(null);
          setEditor(null);
          setDraft(candidateDraft(null));
        }
        setFailure(candidateFailure(error).record);
      }
    } finally {
      if (alive.current) setAccessLoading(false);
    }
  }, [blocked, metadataReads, session, clearVisible]);

  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    view.current += 1;
    setEditor(null);
    setDraft(candidateDraft(null));
    setReason("");
    setFormFailure(null);
    if (selectedId === null || selectedId !== successTarget.current) {
      successTarget.current = null;
      setSuccess("");
    }
    setConflict(false);
    setPending(false);
    watched.current = null;
    const remembered = candidateCommands.activate(session);
    setCommand(remembered);
  }, [authority, selectedId, session]);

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
        const result = await authorityReads.run(session, async (signal) => {
          const verified = await readStaffAccess(session, signal);
          if (!verified.permissions.includes("candidate.read"))
            return {
              verified,
              list: null,
              record: null,
              matches: null,
              matchesFailure: null,
            };
          const [list, record] = await Promise.all([
            client.list(query.text, query.archived, query.after, signal),
            selectedId ? client.get(selectedId, signal) : Promise.resolve(null),
          ]);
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
          return { verified, list, record, matches, matchesFailure };
        });
        if (!result || isCancelled() || !alive.current) return;
        setStale(false);
        setRoleAccess(result.verified);
        if (!result.list) {
          clearVisible();
          setMetadata(null);
          setEditor(null);
          setDraft(candidateDraft(null));
          return;
        }
        if (!result.verified.permissions.includes("candidate.write")) {
          candidateCommands.purge(session);
          setCommand(null);
          setEditor(null);
          setDraft(candidateDraft(null));
        }
        setPage(result.list);
        setDetail(result.record);
        setDuplicates(result.matches);
        if (result.matchesFailure) setFailure(result.matchesFailure);
        if (result.record) {
          if (result.record.consent_status !== "active") {
            reads.clear();
            historyReads.clear();
            setHistory(null);
            setDuplicates(null);
            const currentEditor = editorRef.current;
            if (
              currentEditor?.kind === "renew" &&
              result.record.eligibility.can_renew
            ) {
              if (
                currentEditor.base &&
                result.record.id === currentEditor.base.id &&
                result.record.revision === currentEditor.base.revision
              ) {
                setEditor({ kind: "renew", base: result.record });
              }
            } else if (
              currentEditor &&
              currentEditor.kind !== "create" &&
              !(
                currentEditor.kind === "withdraw" &&
                result.record.eligibility.can_withdraw
              )
            ) {
              setEditor(null);
              setDraft(candidateDraft(null));
              setReason("");
              setFormFailure(null);
              setConflict(false);
            }
          }
        }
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
        setEditor(null);
        setDraft(candidateDraft(null));
        setFailure(candidateFailure(error).record);
      } finally {
        refreshing = false;
      }
    };
    const timer = setInterval(() => {
      void refresh();
    }, DATA_REFRESH_MS);
    const focused = () => {
      void refresh();
    };
    window.addEventListener("focus", focused);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", focused);
      authorityReads.clear();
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
    authorityReads,
    reads,
    historyReads,
    clearVisible,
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
    if (
      !alive.current ||
      view.current !== expectedView ||
      current.current.authority !== expectedAuthority ||
      !current.current.canWrite ||
      current.current.blocked ||
      !session.isCurrent(operation.ticket) ||
      !owns
    )
      return;
    if (watched.current === operation) watched.current = null;
    setPending(false);
    if (result.ok) {
      candidateCommands.complete(session, expectedTarget, operation);
      setCommand(null);
      setEditor(null);
      setDraft(candidateDraft(null));
      setReason("");
      setFormFailure(null);
      setConflict(false);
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
        setEditor(null);
        setDraft(candidateDraft(null));
      }
    }
  }

  function select(id: string | null) {
    onSelect(id);
  }

  function erased(ids: readonly string[]) {
    if (ids.length === 0) return;
    setErasures((value) => value + 1);
    if (selectedId !== null && ids.includes(selectedId)) {
      view.current += 1;
      clearVisible();
      setEditor(null);
      setDraft(candidateDraft(null));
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
      const result = await historyReads.run(session, (signal) =>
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
      const result = await policyReads.run(session, (signal) =>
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
    select,
    erased,
    refreshAfterKept,
    open,
    submit,
    resume,
    moreHistory,
    morePolicies,
  };
}
