import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "../companies/access";
import type { DeleteTarget } from "../deletion/run";
import { focusScreenHeading } from "../focus";
import { SYNTHETIC_ONLY } from "../refresh";
import { IntakeDialog } from "../screening/intake-dialog";
import { IntakePositionDialog } from "../screening/intake-position-dialog";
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

type IntakeStep =
  | { kind: "pick" }
  | { kind: "intake"; positionId: string; positionTitle: string };

export function CandidateWorkspace({
  session,
  client,
  access,
  selectedId,
  onSelect,
  onOpenPositions,
  blocked,
}: {
  session: MemorySessionState;
  client: CandidateClient;
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenPositions: () => void;
  blocked: boolean;
}) {
  const {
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

  const intakeTriggerRef = useRef<HTMLButtonElement>(null);
  const [intakeState, setIntakeState] = useState<{
    authority: string | null;
    step: IntakeStep;
  } | null>(null);
  const intake =
    intakeState && intakeState.authority === authority
      ? intakeState.step
      : null;
  const [pdfRetry, setPdfRetry] = useState(0);
  const canIntake =
    canWrite &&
    !blocked &&
    (roleAccess?.permissions.includes("position.read") ?? false);
  const accessPaused = blocked || accessLoading || accessFailed;
  const keepEditorOpen = accessPaused || canWrite;
  const keepIntakeState = accessPaused || canIntake;

  useEffect(() => {
    if (intake !== null && !keepIntakeState) setIntakeState(null);
  }, [intake, keepIntakeState]);

  const reloadConflict = () => {
    closeEditor();
    void load();
  };
  const retryPdfCheck = () => {
    if (detail === null || detail.id !== selectedId) {
      void load();
      return;
    }
    onPdfPresence("loading");
    setPdfRetry((value) => value + 1);
  };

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
    query.after,
  );
  const eraseDisabled = !canErase || loading || pending || !!command || blocked;

  const sectionRef = useRef<HTMLElement>(null);
  const previousSelectedRef = useRef<string | null>(selectedId);
  const returnFocusIdRef = useRef<string | null>(null);
  const stalePageRef = useRef<typeof page>(null);

  useEffect(() => {
    const previous = previousSelectedRef.current;
    previousSelectedRef.current = selectedId;
    if (previous !== null && selectedId === null) {
      returnFocusIdRef.current = previous;
      stalePageRef.current = page;
    } else if (selectedId !== null) {
      returnFocusIdRef.current = null;
      stalePageRef.current = null;
    }

    if (selectedId !== null || returnFocusIdRef.current === null) return;
    if (!page) {
      stalePageRef.current = null;
      return;
    }
    if (page === stalePageRef.current) return;

    const targetId = returnFocusIdRef.current;
    returnFocusIdRef.current = null;
    stalePageRef.current = null;
    const buttons = sectionRef.current?.querySelectorAll("button");
    if (buttons) {
      for (const button of buttons) {
        if (button.getAttribute("data-candidate-id") === targetId) {
          button.focus();
          return;
        }
      }
    }
    focusScreenHeading();
  }, [selectedId, page]);

  const visibleDetail = detail && detail.id === selectedId ? detail : null;
  const applicationKey = visibleDetail
    ? `${visibleDetail.id}:${visibleDetail.scope_id}:${visibleDetail.privacy_epoch}`
    : "";

  return (
    <section
      ref={sectionRef}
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
        canIntake={canIntake}
        hasMetadata={!!metadata}
        busy={busy}
        accessLoading={accessLoading}
        accessFailed={accessFailed}
        failure={failure}
        success={success}
        stale={stale}
        formFailure={formFailure}
        hasEditor={!!editor}
        conflict={conflict}
        intakeButtonRef={intakeTriggerRef}
        onSelectList={() => {
          select(null);
        }}
        onIntake={() => {
          if (canIntake && authority)
            setIntakeState({ authority, step: { kind: "pick" } });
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
        onReloadConflict={reloadConflict}
      />
      {canRead && roleAccess && (
        <>
          {visibleDetail && (
            <CandidateDetail
              record={visibleDetail}
              history={history}
              duplicates={duplicates}
              disabled={busy}
              pdfPresence={pdfPresence}
              onRetryPdfCheck={retryPdfCheck}
              onEdit={() => {
                open("edit");
              }}
              onAction={open}
              onSelect={select}
              onHistoryMore={() => {
                void moreHistory();
              }}
              documents={
                <CandidatePdfs
                  key={[
                    authority ?? "",
                    visibleDetail.id,
                    String(visibleDetail.revision),
                    visibleDetail.privacy_epoch,
                    String(pdfRetry),
                  ].join(":")}
                  session={session}
                  candidate={visibleDetail}
                  canWrite={canWrite}
                  onPdfPresence={onPdfPresence}
                />
              }
              applications={
                <ApplicationsWorkspace
                  key={applicationKey}
                  session={session}
                  candidate={visibleDetail}
                  access={roleAccess}
                  blocked={blocked}
                  onOpenCandidate={select}
                  onOpenPositions={onOpenPositions}
                />
              }
              erasure={
                canErase && visibleDetail.eligibility.can_request_erasure ? (
                  <EraseCandidate
                    candidateId={visibleDetail.id}
                    expectedRevision={visibleDetail.revision}
                    name={visibleDetail.display_name}
                    disabled={eraseDisabled}
                    onDelete={(target) => {
                      openDelete([target]);
                    }}
                  />
                ) : null
              }
            />
          )}
          {selectedId === null && (
            <CandidateListView
              search={search}
              onSearchChange={setSearch}
              query={query}
              onQueryChange={setQuery}
              metadata={metadata}
              loading={loading}
              page={page}
              selectedId={selectedId}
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
          )}
          {canErase && selectedId === null && (
            <ErasureDuePanel
              session={session}
              refreshKey={String(erasures)}
              disabled={eraseDisabled}
              onOpen={select}
              onDelete={(target) => {
                openDelete([target]);
              }}
            />
          )}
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
      {editor && metadata && keepEditorOpen && (
        <CandidateEditorDialog
          editor={editor}
          metadata={metadata}
          blocked={blocked || accessLoading}
          accessFailed={accessFailed}
          onRetryAccess={() => {
            void loadAccess();
          }}
          stale={stale}
          conflict={conflict}
          editPdfCheck={editPdfCheck}
          onRetryPdfCheck={retryPdfCheck}
          draft={draft}
          onDraftChange={setDraft}
          reason={reason}
          onReasonChange={setReason}
          syntheticAttestation={syntheticAttestation}
          formBusy={pending || !!command || conflict || accessPaused}
          pending={pending}
          resuming={!!command}
          formFailure={formFailure}
          policiesPending={policiesPending}
          onSubmit={submit}
          onResume={resume}
          onPoliciesMore={() => {
            void morePolicies();
          }}
          onReloadConflict={reloadConflict}
          onClose={closeEditor}
        />
      )}
      {intake?.kind === "pick" && keepIntakeState && (
        <IntakePositionDialog
          session={session}
          blocked={blocked || accessLoading}
          accessFailed={accessFailed}
          onRetryAccess={() => {
            void loadAccess();
          }}
          onClose={() => {
            setIntakeState(null);
          }}
          onSelect={(position) => {
            if (!authority) return;
            setIntakeState({
              authority,
              step: {
                kind: "intake",
                positionId: position.id,
                positionTitle: position.title,
              },
            });
          }}
          onOpenPositions={() => {
            setIntakeState(null);
            onOpenPositions();
          }}
        />
      )}
      {intake?.kind === "intake" && keepIntakeState && (
        <IntakeDialog
          session={session}
          positionId={intake.positionId}
          positionTitle={intake.positionTitle}
          progressIntervalMs={
            access.configuration.company_ui.session_recheck_ms
          }
          syntheticAttestation={SYNTHETIC_ONLY}
          onClose={() => {
            setIntakeState(null);
            queueMicrotask(() => {
              intakeTriggerRef.current?.focus();
            });
          }}
          onStarted={(runId) => {
            setIntakeState(null);
            window.location.hash = `screening/${encodeURIComponent(runId)}`;
          }}
        />
      )}
    </section>
  );
}
