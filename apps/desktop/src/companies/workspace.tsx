import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconArrowLeft } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import type { MemorySessionState } from "@cv/api-client/session";
import { clientConfiguration } from "../client-configuration";
import { firstPage } from "../cursor-pages";
import type { DeleteTarget } from "../deletion/run";
import { SYNTHETIC_ONLY } from "../refresh";
import type { IntakeTarget } from "../screening/entry";
import { IntakeDialog } from "../screening/intake-dialog";
import type { ReadPage } from "../selection/selection";
import { useSelection } from "../selection/use-selection";
import type { DesktopAccess } from "./access";
import {
  PositionWorkspace,
  type PositionOpenRequest,
} from "../positions/workspace";
import { pendingCompanyCommand } from "./commands";
import { CompanyPositions } from "./company-positions";
import { DeleteCompaniesDialog } from "./delete-company";
import { companyTarget } from "./delete-model";
import { CompanyDetailCard } from "./detail-card";
import { CompanyEditorDialogs } from "./editor-dialogs";
import { CompanyListView } from "./list-view";
import {
  CompanyBlockedNotice,
  CompanyLoadingNotice,
  CompanyWorkspaceBanners,
} from "./status-banners";
import { useCompanyReturnFocus } from "./use-return-focus";
import { useCompanyWorkspace } from "./use-workspace";

export type CompanyPresentationProps =
  | {
      presentation?: "companies" | undefined;
      selectedId: string | null;
    }
  | {
      presentation: "positions";
      selectedId: string;
      onOpenCompanyRoute: (id: string | null) => void;
    };

type CompanyWorkspaceProps = CompanyPresentationProps & {
  session: MemorySessionState;
  access: DesktopAccess;
  onSelect: (id: string | null) => void;
  blocked: boolean;
  positionRequest?: PositionOpenRequest | null | undefined;
  onPositionRequestTaken?: (() => void) | undefined;
  onOpenPosition: (companyId: string, positionId: string) => void;
};

export function CompanyWorkspace(props: CompanyWorkspaceProps) {
  const {
    session,
    access,
    selectedId,
    onSelect,
    blocked,
    positionRequest,
    onPositionRequestTaken,
    onOpenPosition,
  } = props;
  const isPositions = props.presentation === "positions";
  const {
    repository,
    roleAccess,
    accessLoading,
    authority,
    canRead,
    canWrite,
    canDelete,
    bulkDisabled,
    owners,
    ownerAfter,
    search,
    setSearch,
    query,
    setQuery,
    page,
    listStatus,
    constraints,
    company,
    loading,
    failure,
    setSuccess,
    stale,
    suggestions,
    successMessage,
    editor,
    draft,
    setDraft,
    formError,
    conflict,
    pending,
    uncertain,
    pendingNoticeId,
    showPendingNotice,
    resumeWaiting,
    header,
    loadAccess,
    load,
    closeEditor,
    actionProps,
    deleted,
    open,
    submit,
    moreOwners,
    reloadConflict,
    reloadEditConflict,
  } = useCompanyWorkspace({
    session,
    selectedId,
    onSelect,
    blocked,
    presentation: props.presentation,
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

  const [intakeState, setIntakeState] = useState<{
    authority: string | null;
    companyId: string;
    positionId: string;
    positionTitle: string;
  } | null>(null);
  const canIntakePosition =
    canRead &&
    !blocked &&
    roleAccess !== null &&
    roleAccess.permissions.includes("position.read") &&
    roleAccess.permissions.includes("candidate.write");
  const keepIntakeOpen =
    blocked ||
    roleAccess === null ||
    (canIntakePosition && (company === null || company.archived_at === null));
  const intake =
    isPositions &&
    authority !== null &&
    keepIntakeOpen &&
    intakeState !== null &&
    intakeState.authority === authority &&
    intakeState.companyId === selectedId
      ? intakeState
      : null;

  useEffect(() => {
    if (intakeState !== null && intake === null) {
      setIntakeState(null);
    }
  }, [intakeState, intake]);

  const openIntake = useCallback(
    (target: IntakeTarget) => {
      if (
        !isPositions ||
        !authority ||
        !selectedId ||
        !canIntakePosition ||
        !company ||
        company.archived_at !== null
      )
        return;
      setIntakeState({
        authority,
        companyId: selectedId,
        positionId: target.positionId,
        positionTitle: target.positionTitle,
      });
    },
    [isPositions, authority, selectedId, canIntakePosition, company],
  );

  const maxPageSize = constraints?.max_page_size;
  const pageTargets = useMemo(
    () => (page ? page.items.map(companyTarget) : null),
    [page],
  );
  const readAllCompanies: ReadPage = useCallback(
    async (after, signal) => {
      const result = await repository.list(
        query.q,
        query.archived,
        after,
        signal,
        maxPageSize,
      );
      return {
        items: result.items.map(companyTarget),
        next_after: result.next_after,
      };
    },
    [repository, query.q, query.archived, maxPageSize],
  );
  const listSelection = useSelection(
    JSON.stringify([authority, query.q, query.archived]),
    readAllCompanies,
    pageTargets,
    query.after,
  );

  const listRef = useRef<HTMLDivElement>(null);
  useCompanyReturnFocus({
    enabled: !isPositions,
    selectedId,
    canRead,
    listStatus,
    listRef,
    headerRef: header,
  });

  const deleteDialog = deleting && (
    <DeleteCompaniesDialog
      key={authority ?? "none"}
      session={session}
      targets={deleting}
      onClose={(ids, keptIds, missingIds) => {
        setDeletingState(null);
        listSelection.remove([...ids, ...keptIds, ...missingIds]);
        deleted(ids);
      }}
      onReload={() => {
        void load();
      }}
    />
  );

  const intakeDialog = intake && (
    <IntakeDialog
      key={JSON.stringify([
        intake.authority,
        intake.companyId,
        intake.positionId,
      ])}
      session={session}
      positionId={intake.positionId}
      positionTitle={intake.positionTitle}
      progressIntervalMs={clientConfiguration().company_ui.session_recheck_ms}
      syntheticAttestation={SYNTHETIC_ONLY}
      onClose={() => {
        setIntakeState(null);
      }}
      onStarted={(runId) => {
        setIntakeState(null);
        window.location.hash = `screening/${encodeURIComponent(runId)}`;
      }}
    />
  );

  if (blocked)
    return (
      <>
        <CompanyBlockedNotice
          onRecheck={() => {
            void access.recheck();
          }}
        />
        {deleteDialog}
        {intakeDialog}
      </>
    );

  const mergePositionHeader =
    isPositions && canRead && roleAccess !== null && company !== null;
  const bannerPresentation =
    props.presentation === "positions"
      ? { presentation: "positions" as const, selectedId: props.selectedId }
      : { presentation: "companies" as const, selectedId: props.selectedId };

  return (
    <>
      <div data-cv-screen="" className="company-workspace min-w-0 space-y-5">
        <CompanyWorkspaceBanners
          {...bannerPresentation}
          company={company}
          headerRef={header}
          hideHeading={mergePositionHeader}
          canRead={canRead}
          canWrite={canWrite}
          accessLoading={accessLoading}
          actionProps={actionProps}
          onOpenCreate={() => {
            open("create");
          }}
          showPendingNotice={showPendingNotice}
          pendingNoticeId={pendingNoticeId}
          resumeWaiting={resumeWaiting}
          onResumePending={() => {
            const previous = pendingCompanyCommand(session);
            if (!previous) return;
            if (props.presentation === "positions") {
              props.onOpenCompanyRoute(previous.id);
              return;
            }
            if (previous.id !== null && previous.id !== selectedId)
              onSelect(previous.id);
            else open(previous.kind);
          }}
          successMessage={successMessage}
          stale={stale}
          suggestions={suggestions}
          failure={failure}
          onReloadAll={() => {
            void loadAccess();
            void load();
          }}
          onReloadAccess={() => {
            void loadAccess();
          }}
        />
        {canRead && roleAccess && (
          <>
            {selectedId ? (
              <div className="space-y-5">
                {!mergePositionHeader && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Button
                      variant="outline"
                      onClick={() => {
                        onSelect(null);
                      }}
                    >
                      <IconArrowLeft className="size-4" aria-hidden="true" />
                      {isPositions ? "Tất cả vị trí" : "Về danh sách"}
                    </Button>
                  </div>
                )}
                {company && !isPositions && (
                  <CompanyDetailCard
                    company={company}
                    owners={owners}
                    canWrite={canWrite}
                    actionProps={actionProps}
                    onOpen={open}
                    onDelete={
                      canDelete
                        ? () => {
                            openDelete([companyTarget(company)]);
                          }
                        : undefined
                    }
                  />
                )}
                {company &&
                  (isPositions ? (
                    <PositionWorkspace
                      key={JSON.stringify([authority, company.id])}
                      session={session}
                      access={roleAccess}
                      companyId={company.id}
                      archived={company.archived_at !== null}
                      openRequest={positionRequest}
                      onOpenRequestTaken={onPositionRequestTaken}
                      onOpenPosition={onOpenPosition}
                      onOpenCompany={(targetCompanyId) => {
                        onSelect(targetCompanyId);
                      }}
                      onOpenIntake={openIntake}
                      companyHeader={
                        mergePositionHeader
                          ? {
                              name: company.name,
                              hint: canWrite
                                ? "Quản lý vị trí, mô tả công việc và bộ tiêu chí của công ty này."
                                : "Tra cứu vị trí, mô tả công việc và bộ tiêu chí đã duyệt của công ty này.",
                              readOnly: !canWrite,
                              headingRef: header,
                              onChangeCompany: () => {
                                onSelect(null);
                              },
                            }
                          : undefined
                      }
                    />
                  ) : (
                    <CompanyPositions
                      key={JSON.stringify([authority, company.id])}
                      session={session}
                      access={roleAccess}
                      companyId={company.id}
                      companyName={company.name}
                      archived={company.archived_at !== null}
                      onOpenPosition={onOpenPosition}
                      onOpenCompany={(targetCompanyId) => {
                        onSelect(targetCompanyId);
                      }}
                    />
                  ))}
              </div>
            ) : (
              <div ref={listRef} className="min-w-0">
                <CompanyListView
                  search={search}
                  onSearchChange={setSearch}
                  query={query}
                  onSearchSubmit={() => {
                    setSuccess("");
                    setQuery((previous) => ({
                      ...firstPage(previous),
                      q: search,
                      serial: previous.serial + 1,
                    }));
                  }}
                  onToggleArchived={(archived) => {
                    setSuccess("");
                    setQuery((previous) => ({
                      ...firstPage(previous),
                      archived,
                    }));
                  }}
                  onQueryChange={setQuery}
                  loading={loading}
                  page={page}
                  owners={owners}
                  canWrite={canWrite}
                  onSelect={onSelect}
                  selecting={
                    canDelete
                      ? {
                          list: listSelection,
                          disabled: bulkDisabled,
                          onDelete: openDelete,
                        }
                      : undefined
                  }
                />
              </div>
            )}
            {loading && <CompanyLoadingNotice />}
          </>
        )}
        {editor && constraints && canWrite && (
          <CompanyEditorDialogs
            editor={editor}
            constraints={constraints}
            owners={owners}
            ownerAfter={ownerAfter}
            draft={draft}
            setDraft={setDraft}
            pending={pending}
            uncertain={uncertain}
            formError={formError}
            conflict={conflict}
            onSubmit={() => {
              void submit();
            }}
            onReapply={() => {
              void submit(true);
            }}
            onClose={closeEditor}
            onReloadCompany={() => {
              closeEditor();
              void load();
            }}
            onReloadConflict={reloadConflict}
            onReloadEditConflict={reloadEditConflict}
            onMoreOwners={() => {
              void moreOwners();
            }}
          />
        )}
      </div>
      {deleteDialog}
      {intakeDialog}
    </>
  );
}
