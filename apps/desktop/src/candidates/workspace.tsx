import { useCallback, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "../companies/access";
import type { DeleteTarget } from "../deletion/run";
import { SYNTHETIC_ONLY } from "../refresh";
import { IntakeDialog } from "../screening/intake-dialog";
import {
  IntakePositionDialog,
  intakeProgressIntervalMs,
} from "../screening/intake-position-dialog";
import type { ReadPage } from "../selection/selection";
import { useSelection } from "../selection/use-selection";
import type { CandidateClient } from "./client";
import { DeleteCandidatesDialog } from "./delete-dialog";
import { CandidateDetail } from "./detail";
import { CandidateEditorDialog } from "./editor-dialog";
import { EraseCandidate, ErasureDuePanel } from "./erasure";
import { shortCandidateId } from "./erasure-model";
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
  onOpenPositions?: (() => void) | undefined;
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

  const intakeTriggerRef = useRef<HTMLButtonElement>(null);
  const [intakeState, setIntakeState] = useState<{
    authority: string | null;
    step: IntakeStep;
  } | null>(null);
  const intake =
    intakeState && intakeState.authority === authority
      ? intakeState.step
      : null;
  const canIntake =
    canWrite &&
    !blocked &&
    (roleAccess?.permissions.includes("position.read") ?? false);

  function openDelete(targets: readonly DeleteTarget[]) {
    if (!targets.length || !authority) return;
    setDeletingState({ authority, targets });
  }

  const maxPageSize =
    page?.constraints.max_page_size ?? metadata?.constraints.max_page_size;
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
        items: result.items.map((item) => ({
          id: item.id,
          label: item.display_name ?? shortCandidateId(item.id),
          revision: item.revision,
        })),
        next_after: result.next_after,
      };
    },
    [client, query.text, query.archived, maxPageSize],
  );
  const listSelection = useSelection(
    JSON.stringify([authority, query.text, query.archived]),
    readAllCandidates,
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
        canIntake={canIntake}
        hasMetadata={!!metadata}
        busy={busy}
        accessLoading={accessLoading}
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
                  disabled={busy || blocked}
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
              disabled={busy || blocked}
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
          onClose={(ids) => {
            setDeletingState(null);
            listSelection.remove(ids);
            erased(ids);
          }}
          onKept={refreshAfterKept}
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
      {intake?.kind === "pick" && canIntake && (
        <IntakePositionDialog
          session={session}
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
            if (onOpenPositions) onOpenPositions();
            else window.location.hash = "positions";
          }}
        />
      )}
      {intake?.kind === "intake" && (blocked || canIntake) && (
        <IntakeDialog
          session={session}
          positionId={intake.positionId}
          positionTitle={intake.positionTitle}
          progressIntervalMs={intakeProgressIntervalMs(
            access.configuration.company_ui.session_recheck_ms,
          )}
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
