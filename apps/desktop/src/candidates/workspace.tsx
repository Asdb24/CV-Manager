import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "../companies/access";
import type { CandidateClient } from "./client";
import { CandidateDetail } from "./detail";
import { CandidateEditorDialog } from "./editor-dialog";
import { EraseCandidate, ErasureDuePanel } from "./erasure";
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
                  session={session}
                  candidateId={visibleDetail.id}
                  expectedRevision={visibleDetail.revision}
                  disabled={busy || blocked}
                  onErased={() => {
                    erased(visibleDetail.id);
                  }}
                  onStale={() => {
                    void load();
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
              disabled={busy || blocked}
              onOpen={select}
              onErased={erased}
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
