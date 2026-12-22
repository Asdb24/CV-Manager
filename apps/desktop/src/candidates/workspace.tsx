import { useCallback, useEffect, useRef, useState } from "react";
import {
  readStaffAccess,
  staffAuthorityKey,
  staffAccessMatches,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "../companies/access";
import {
  candidateFailure,
  type Candidate,
  type CandidateClient,
  type CandidateFailure,
  type CandidateMetadata,
  type CandidatePage,
  type CandidateHistory,
  type CandidateDuplicates,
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
import { candidateDraft, type CandidateDraft } from "./form";
import { CandidateDetail } from "./detail";
import { CandidateEditorDialog } from "./editor-dialog";
import { EraseCandidate, ErasureDuePanel } from "./erasure";
import { CandidateListView, type CandidateListQuery } from "./list-view";
import { CandidateWorkspaceBanners } from "./status-banners";
import { ApplicationsWorkspace } from "../applications/workspace";
import { CandidatePdfs } from "../documents/workspace";
import { authorityLost, dataRefreshMs, SYNTHETIC_ONLY } from "../refresh";

export function CandidateWorkspace({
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
  const [metadata, setMetadata] = useState<CandidateMetadata | null>(null);
  const [page, setPage] = useState<CandidatePage | null>(null);
  const [detail, setDetail] = useState<Candidate | null>(null);
  const [history, setHistory] = useState<CandidateHistory | null>(null);
  const [duplicates, setDuplicates] = useState<CandidateDuplicates | null>(
    null,
  );
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState<CandidateListQuery>({
    text: "",
    archived: false,
    after: null,
  });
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
    if (!canRead) return;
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
    if (selectedId !== successTarget.current) setSuccess("");
    setConflict(false);
    setPending(false);
    watched.current = null;
    const remembered = candidateCommands.activate(session);
    setCommand(remembered);
  }, [authority, selectedId, session]);

  useEffect(() => {
    if (!canRead) {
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
            setEditor(null);
            setDraft(candidateDraft(null));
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
    }, dataRefreshMs(access.configuration));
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
      // A correction arriving after selection/navigation cannot revive the old person.
      if (current.current.selectedId !== operation.id) {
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
    view.current += 1;
    current.current.selectedId = id;
    clearVisible();
    setEditor(null);
    setDraft(candidateDraft(null));
    setSuccess("");
    onSelect(id);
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
    setDraft(candidateDraft(base, metadata));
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

  return (
    <section
      className="candidate-workspace min-w-0 space-y-5"
      aria-label="Không gian ứng viên"
    >
      <CandidateWorkspaceBanners
        selectedId={selectedId}
        pending={pending}
        command={command}
        blocked={blocked}
        canWrite={canWrite}
        canRead={canRead}
        hasMetadata={!!metadata}
        busy={busy}
        accessLoading={accessLoading}
        failure={failure}
        success={success}
        stale={stale}
        formFailure={formFailure}
        hasEditor={!!editor}
        conflict={conflict}
        onSelectList={() => {
          select(null);
        }}
        onCreate={() => {
          open("create");
        }}
        onReloadAll={() => {
          void loadAccess();
          void load();
        }}
        onResume={resume}
        onReloadAccess={() => {
          void loadAccess();
        }}
      />
      {canRead && (
        <>
          {detail && (
            <CandidateDetail
              record={detail}
              history={history}
              duplicates={duplicates}
              disabled={busy}
              editLocked={pdfOwner !== null && pdfOwner === pdfKey}
              onEdit={() => {
                open("edit");
              }}
              onAction={open}
              onSelect={select}
              onHistoryMore={() => {
                void moreHistory();
              }}
            >
              {canErase && detail.eligibility.can_request_erasure && (
                <EraseCandidate
                  session={session}
                  candidateId={detail.id}
                  disabled={busy || blocked}
                  onErased={() => {
                    select(null);
                    setErasures((value) => value + 1);
                    setQuery({ ...query, after: null });
                  }}
                />
              )}
              <CandidatePdfs
                key={[
                  authority ?? "",
                  detail.id,
                  String(detail.revision),
                  detail.privacy_epoch,
                ].join(":")}
                session={session}
                candidate={detail}
                canWrite={canWrite}
                onHasPdf={onHasPdf}
              />
              <ApplicationsWorkspace
                key={
                  detail.id + ":" + detail.scope_id + ":" + detail.privacy_epoch
                }
                session={session}
                candidate={detail}
                access={roleAccess}
                blocked={blocked}
                onOpenCandidate={select}
              />
            </CandidateDetail>
          )}
          {canErase && (
            <ErasureDuePanel
              session={session}
              refreshKey={[
                String(erasures),
                detail?.id ?? "",
                detail?.consent_status ?? "",
              ].join(":")}
              disabled={busy || blocked}
              onOpen={select}
              onErased={(candidateId) => {
                if (detail?.id === candidateId) select(null);
                setErasures((value) => value + 1);
                setQuery({ ...query, after: null });
              }}
            />
          )}
          <CandidateListView
            search={search}
            onSearchChange={setSearch}
            query={query}
            onQueryChange={setQuery}
            metadata={metadata}
            loading={loading}
            page={page}
            selectedId={selectedId}
            syntheticAttestation={syntheticAttestation}
            onSelect={select}
          />
        </>
      )}
      {editor && metadata && (blocked || canWrite) && (
        <CandidateEditorDialog
          editor={editor}
          metadata={metadata}
          blocked={blocked}
          stale={stale}
          conflict={conflict}
          draft={draft}
          onDraftChange={setDraft}
          reason={reason}
          onReasonChange={setReason}
          syntheticAttestation={syntheticAttestation}
          formBusy={pending || !!command || conflict || blocked}
          pending={pending}
          formFailure={formFailure}
          policiesPending={policiesPending}
          onSubmit={submit}
          onPoliciesMore={() => {
            void morePolicies();
          }}
          onReloadConflict={() => {
            setEditor(null);
            void load();
          }}
          onClose={() => {
            setEditor(null);
          }}
        />
      )}
    </section>
  );
}
