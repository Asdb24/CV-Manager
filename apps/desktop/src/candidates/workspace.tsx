import { useCallback, useMemo, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "../companies/access";
import type { DeleteTarget } from "../deletion/run";
import type { ReadPage } from "../selection/selection";
import { useSelection } from "../selection/use-selection";
import type { CandidateClient } from "./client";
import { DeleteCandidatesDialog } from "./delete-dialog";
import { CandidateDetail } from "./detail";
import { CandidateEditorDialog } from "./editor-dialog";
import { EraseCandidate, ErasureDuePanel } from "./erasure";
import { candidateTarget } from "./erasure-model";
import { CandidateListView } from "./list-view";
import { CandidateWorkspaceBanners } from "./status-banners";
import { useCandidateWorkspace } from "./use-workspace";
import { ApplicationsWorkspace } from "../applications/workspace";
import { CandidatePdfs } from "../documents/workspace";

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
  const {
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
  } = useCandidateWorkspace({
    session,
    client,
    access,
    selectedId,
    onSelect,
    blocked,
  });

  const [deletingState, setDeletingState] = useState<{
    authority: string | null;
    targets: readonly DeleteTarget[];
  } | null>(null);
  const deleting =
    deletingState && deletingState.authority === authority
      ? deletingState.targets
      : null;

  function openDelete(targets: readonly DeleteTarget[]) {
    if (!targets.length || !authority) return;
    setDeletingState({ authority, targets });
  }

  const maxPageSize =
    page?.constraints.max_page_size ?? metadata?.constraints.max_page_size;
  const pageTargets = useMemo(
    () => (page ? page.items.map(candidateTarget) : null),
    [page],
  );
  const readAllCandidates: ReadPage = useCallback(
    async (after, signal) => {
      const result = await client.list(
        query.text,
        query.archived,
        after,
        signal,
        maxPageSize,
      );
      return {
        items: result.items.map(candidateTarget),
        next_after: result.next_after,
      };
    },
    [client, query.text, query.archived, maxPageSize],
  );
  const listSelection = useSelection(
    JSON.stringify([authority, query.text, query.archived]),
    readAllCandidates,
    pageTargets,
  );
  const eraseDisabled = !canErase || loading || pending || !!command || blocked;

  const visibleDetail = detail && detail.id === selectedId ? detail : null;
  const applicationKey = visibleDetail
    ? `${visibleDetail.id}:${visibleDetail.scope_id}:${visibleDetail.privacy_epoch}`
    : "";

  return (
    <section
      data-cv-screen=""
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
      {canRead && roleAccess && (
        <>
          {visibleDetail && (
            <CandidateDetail
              record={visibleDetail}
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
              {canErase && visibleDetail.eligibility.can_request_erasure && (
                <EraseCandidate
                  candidateId={visibleDetail.id}
                  expectedRevision={visibleDetail.revision}
                  name={visibleDetail.display_name}
                  disabled={eraseDisabled}
                  onDelete={(target) => {
                    openDelete([target]);
                  }}
                />
              )}
              <CandidatePdfs
                key={[
                  authority ?? "",
                  visibleDetail.id,
                  String(visibleDetail.revision),
                  visibleDetail.privacy_epoch,
                ].join(":")}
                session={session}
                candidate={visibleDetail}
                canWrite={canWrite}
                onHasPdf={onHasPdf}
              />
              <ApplicationsWorkspace
                key={applicationKey}
                session={session}
                candidate={visibleDetail}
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
                visibleDetail?.id ?? "",
                visibleDetail?.consent_status ?? "",
              ].join(":")}
              disabled={eraseDisabled}
              onOpen={select}
              onDelete={(target) => {
                openDelete([target]);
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
            onDelete={
              canErase
                ? (target) => {
                    openDelete([target]);
                  }
                : undefined
            }
            eraseDisabled={eraseDisabled}
            selecting={
              canErase
                ? {
                    list: listSelection,
                    disabled: eraseDisabled,
                    onDelete: openDelete,
                  }
                : undefined
            }
          />
        </>
      )}
      {deleting && (
        <DeleteCandidatesDialog
          key={authority ?? "none"}
          session={session}
          targets={deleting}
          onClose={(ids, keptIds) => {
            setDeletingState(null);
            listSelection.remove([...ids, ...keptIds]);
            erased(ids);
          }}
          onReload={refreshAfterKept}
        />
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
          resuming={!!command}
          formFailure={formFailure}
          policiesPending={policiesPending}
          onSubmit={submit}
          onResume={resume}
          onPoliciesMore={() => {
            void morePolicies();
          }}
          onReloadConflict={() => {
            setEditor(null);
            void load();
          }}
          onClose={() => {
            if (!pending) setEditor(null);
          }}
        />
      )}
    </section>
  );
}
