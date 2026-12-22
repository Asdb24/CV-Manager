import { IconArrowLeft } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "./access";
import {
  PositionWorkspace,
  type PositionOpenRequest,
} from "../positions/workspace";
import { pendingCompanyCommand } from "./commands";
import { CompanyDetailCard } from "./detail-card";
import { CompanyEditorDialogs } from "./editor-dialogs";
import { CompanyListView } from "./list-view";
import {
  CompanyBlockedNotice,
  CompanyLoadingNotice,
  CompanyWorkspaceBanners,
} from "./status-banners";
import { useCompanyWorkspace } from "./use-workspace";

export function CompanyWorkspace({
  session,
  access,
  selectedId,
  onSelect,
  blocked,
  presentation = "companies",
  onCreatePosition,
  positionRequest,
  onPositionRequestTaken,
}: {
  session: MemorySessionState;
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  blocked: boolean;
  presentation?: "companies" | "positions";
  onCreatePosition?: ((companyId: string) => void) | undefined;
  positionRequest?: PositionOpenRequest | null | undefined;
  onPositionRequestTaken?: (() => void) | undefined;
}) {
  const {
    roleAccess,
    accessLoading,
    authority,
    canRead,
    canWrite,
    owners,
    ownerAfter,
    search,
    setSearch,
    query,
    setQuery,
    page,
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
    open,
    submit,
    moreOwners,
    reloadRestoreConflict,
    reloadEditConflict,
  } = useCompanyWorkspace({
    session,
    access,
    selectedId,
    onSelect,
    blocked,
  });

  if (blocked)
    return (
      <CompanyBlockedNotice
        onRecheck={() => {
          void access.recheck();
        }}
      />
    );

  const mergePositionHeader =
    presentation === "positions" &&
    selectedId !== null &&
    canRead &&
    roleAccess !== null &&
    company !== null;

  return (
    <div data-cv-screen="" className="company-workspace min-w-0 space-y-5">
      <CompanyWorkspaceBanners
        presentation={presentation}
        selectedId={selectedId}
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
                    {presentation === "positions"
                      ? "Đổi công ty"
                      : "Về danh sách"}
                  </Button>
                </div>
              )}
              {company && presentation === "companies" && (
                <CompanyDetailCard
                  company={company}
                  owners={owners}
                  canWrite={canWrite}
                  actionProps={actionProps}
                  onOpen={open}
                  onCreatePosition={canWrite ? onCreatePosition : undefined}
                />
              )}
              {company && (
                <PositionWorkspace
                  key={JSON.stringify([authority, company.id])}
                  session={session}
                  access={roleAccess}
                  companyId={company.id}
                  archived={company.archived_at !== null}
                  openRequest={positionRequest}
                  onOpenRequestTaken={onPositionRequestTaken}
                  appearance={
                    presentation === "positions" ? "reference" : "authoring"
                  }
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
              )}
            </div>
          ) : (
            <CompanyListView
              search={search}
              onSearchChange={setSearch}
              query={query}
              onSearchSubmit={() => {
                setSuccess("");
                setQuery((previous) => ({
                  ...previous,
                  q: search,
                  after: null,
                  serial: previous.serial + 1,
                }));
              }}
              onToggleArchived={(archived) => {
                setSuccess("");
                setQuery((previous) => ({
                  ...previous,
                  archived,
                  after: null,
                }));
              }}
              onPageChange={(after) => {
                setQuery((previous) => ({ ...previous, after }));
              }}
              page={page}
              owners={owners}
              canWrite={canWrite}
              onSelect={onSelect}
            />
          )}
          {loading && <CompanyLoadingNotice />}
        </>
      )}
      {editor && page && canWrite && (
        <CompanyEditorDialogs
          editor={editor}
          page={page}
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
          onReloadRestoreConflict={reloadRestoreConflict}
          onReloadEditConflict={reloadEditConflict}
          onMoreOwners={() => {
            void moreOwners();
          }}
        />
      )}
    </div>
  );
}
