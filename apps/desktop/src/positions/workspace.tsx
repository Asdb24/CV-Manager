import { IconArrowLeft, IconEye } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import type { Definition } from "@cv/api-client/position";
import type { StaffAccess } from "@cv/api-client/company";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { InfoHint } from "@cv/ui/components/ui/info-hint";
import { PositionApplications } from "../reports/position-applications";
import { ScreeningEntry, type IntakeTarget } from "../screening/entry";
import { withoutRenamedKeys } from "./criterion-key";
import { JdComposerFieldset, JdHistoryDetails } from "./jd-editor";
import { canUseJdAsSource } from "./jd-source";
import { reportAfterEdit } from "./quality";
import { QuickPositionDialog } from "./quick-create";
import { readyForApplications } from "./readiness";
import { LivePositionDetails } from "./reference-details";
import { rubricSourceBlocksApproval } from "./rubric-panel";
import { RubricTab } from "./rubric-tab";
import { SourcesDetails } from "./sources-panel";
import { usePositionWorkspace } from "./use-position-workspace";
import { PositionWorkspaceDialogs } from "./workspace-dialogs";
import {
  PositionArchivedApplicantsNotice,
  PositionConflictNotice,
  PositionDeferredQuickNotice,
  PositionQuickProgressNotice,
  PositionSourceRetryNotice,
  statusNoticeKind,
} from "./workspace-notices";
import {
  equalContent,
  type PositionCompanyHeader,
  type PositionOpenRequest,
} from "./workspace-store";

export {
  keepQuickPositionFailure,
  keepQuickPositionProgress,
  keptQuickPositionProgress,
  pendingQuickPositionRun,
  quickPositionFailure,
  trackQuickPositionRun,
  type PositionCompanyHeader,
  type PositionOpenRequest,
  type QuickPositionProgress,
} from "./workspace-store";

export function PositionWorkspace({
  session,
  access,
  companyId,
  archived,
  companyHeader,
  openRequest = null,
  onOpenRequestTaken,
  onOpenPosition,
  onOpenCompany,
  onOpenIntake,
}: {
  session: MemorySessionState;
  access: StaffAccess;
  companyId: string;
  archived: boolean;
  companyHeader?: PositionCompanyHeader | undefined;
  openRequest?: PositionOpenRequest | null | undefined;
  onOpenRequestTaken?: (() => void) | undefined;
  onOpenPosition?:
    ((companyId: string, positionId: string) => void) | undefined;
  onOpenCompany?: ((companyId: string) => void) | undefined;
  onOpenIntake: (target: IntakeTarget) => void;
}) {
  const ws = usePositionWorkspace({
    session,
    access,
    companyId,
    archived,
    openRequest,
    onOpenRequestTaken,
    onOpenPosition,
    onOpenCompany,
  });

  const companyHeaderRow =
    companyHeader !== undefined || (ws.canRead && ws.canQuickCreate) ? (
      <section className="flex flex-wrap items-center justify-between gap-3">
        {companyHeader ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2
              ref={companyHeader.headingRef}
              tabIndex={-1}
              className="m-0 text-2xl font-bold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              {companyHeader.name}
            </h2>
            {companyHeader.hint && (
              <InfoHint label={`Thông tin mục ${companyHeader.name}`}>
                {companyHeader.hint}
              </InfoHint>
            )}
            {companyHeader.readOnly && (
              <Badge variant="secondary" size="sm">
                <IconEye className="size-3.5" aria-hidden="true" />
                Chỉ đọc
              </Badge>
            )}
          </div>
        ) : (
          <div />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {companyHeader && (
            <Button
              type="button"
              variant="outline"
              onClick={companyHeader.onChangeCompany}
            >
              <IconArrowLeft className="size-4" aria-hidden="true" />
              Tất cả vị trí
            </Button>
          )}
          {ws.canRead && ws.canQuickCreate && (
            <div ref={ws.quickTriggerRef}>
              <Button
                type="button"
                variant="default"
                aria-disabled={
                  ws.busy || ws.uncertain || ws.quickRunPending || undefined
                }
                onClick={ws.openQuickCreate}
              >
                Tạo vị trí
              </Button>
            </div>
          )}
        </div>
      </section>
    ) : null;

  if (!ws.canRead) {
    return (
      <div
        role="region"
        aria-label="Vị trí và tiêu chí đánh giá"
        data-cv-screen=""
        className="grid min-w-0 gap-4"
      >
        {companyHeaderRow}
        <UiStateNotice
          kind="denied"
          className="my-0"
          title="Chưa có quyền xem vị trí tuyển dụng"
        />
      </div>
    );
  }

  const deferredQuickNoticeView = (
    <PositionDeferredQuickNotice
      notice={ws.deferredQuickNotice}
      uncertain={ws.uncertain}
      selectionLocked={ws.selectionLocked}
      onOpen={ws.handleOpenDeferredPosition}
    />
  );

  const quickProgressNotice = (
    <PositionQuickProgressNotice
      canQuickCreate={ws.canQuickCreate}
      quickRunPending={ws.quickRunPending}
      quickRunFailure={ws.quickRunFailure}
      checkpoint={ws.quickCreateCheckpoint}
      droppedQuickProgress={ws.droppedQuickProgress}
      busy={ws.busy}
      uncertain={ws.uncertain}
      onOpenQuickCreate={ws.openQuickCreate}
    />
  );

  const quickCreateDialog = ws.canQuickCreate ? (
    <QuickPositionDialog
      open={ws.quickCreateOpen && !ws.quickRunPending}
      session={session}
      permissions={access.permissions}
      defaultCompanyId={archived ? null : companyId}
      constraints={ws.page?.constraints ?? null}
      checkpoint={ws.quickCreateCheckpoint}
      onCheckpointChange={ws.setQuickCreateCheckpoint}
      draft={ws.quickCreateDraft}
      onDraftChange={ws.setQuickCreateDraft}
      onOpenChange={ws.setQuickCreateOpen}
      onPartialClose={ws.handleQuickPartialClose}
      onOpenCreatedCompany={ws.handleQuickOpenCreatedCompany}
      onCreated={ws.handleQuickCreated}
      progressStore={ws.quickProgressStore}
      returnFocusFallback={() =>
        ws.quickTriggerRef.current?.querySelector("button") ?? null
      }
    />
  ) : null;

  const dialogs = (
    <PositionWorkspaceDialogs
      position={ws.position}
      canWrite={ws.canWrite}
      archived={archived}
      busy={ws.busy}
      uncertain={ws.uncertain}
      loading={ws.loading}
      conflict={ws.conflict}
      disabled={ws.disabled}
      message={ws.message}
      hasPendingCommand={ws.hasPendingCommand}
      restoreAsked={ws.restoreAsked}
      jdAsked={ws.jdAsked}
      renameOpen={ws.renameOpen}
      archiveDialogOpen={ws.archiveDialogOpen}
      title={ws.title}
      titleMaxLength={ws.page?.constraints.title_characters}
      onTitleChange={ws.setTitle}
      onCloseRestore={() => {
        ws.setRestoreAsked(false);
      }}
      onConfirmRestore={ws.submitRestore}
      onCloseJdAsked={() => {
        ws.setJdAsked(null);
      }}
      onConfirmJdAsked={(status) => {
        ws.setJdAsked(null);
        ws.saveJd(status);
      }}
      onCloseRename={() => {
        ws.setRenameOpen(false);
        // Untouched: leave no draft that a later rename elsewhere would turn into one.
        if (ws.title === ws.position?.title) ws.setTitle("");
      }}
      onSubmitRename={ws.submitRename}
      onCloseArchiveDialog={() => {
        ws.setArchiveDialogOpen(false);
      }}
      onConfirmArchive={ws.submitArchive}
    />
  );

  const approvedKeys = new Set(
    ws.rubrics
      .filter((rubric) => rubric.status === "approved")
      .flatMap((rubric) => rubric.definition.criteria.map(({ key }) => key)),
  );
  const handleDefinitionChange = (next: Definition) => {
    const before = ws.definition;
    // Criteria reused within the same client keep the keys they are compared by.
    const criteria =
      ws.reused?.companyName === null
        ? next.criteria
        : withoutRenamedKeys(before.criteria, next.criteria, approvedKeys);
    const updated: Definition = { ...next, criteria };
    ws.setDefinition(updated);
    const nextReport = reportAfterEdit(ws.report, before, updated);
    if (nextReport !== ws.report) {
      ws.setReport(nextReport);
    }
    if (!equalContent(before.criteria, criteria)) {
      ws.setReviewed([]);
    }
  };
  const handleToggleReviewed = (
    issueIds: readonly string[],
    checked: boolean,
  ) => {
    ws.setReviewed((old) => {
      if (checked) {
        const next = new Set(old);
        for (const id of issueIds) next.add(id);
        return [...next];
      }
      const remove = new Set(issueIds);
      return old.filter((id) => !remove.has(id));
    });
  };

  const conflictBanner =
    ws.conflict && !ws.restoreConflict ? (
      <PositionConflictNotice
        restoreConflict={false}
        busy={ws.busy}
        loading={ws.loading}
        onRefresh={ws.refresh}
        onReapply={ws.reapplyConflict}
      />
    ) : null;

  const activePosition =
    ws.position && ws.position.id === ws.selected ? ws.position : null;
  const currentJd = activePosition?.current_jd_id
    ? (ws.jds.find(
        (jd) =>
          jd.id === activePosition.current_jd_id &&
          jd.position_id === activePosition.id,
      ) ?? null)
    : null;
  const jdSourceAvailable = canUseJdAsSource({
    currentJd,
    sources: ws.sources,
    hasSourceRetry: ws.sourceRetry !== null,
  });
  const sourceBlocksApproval =
    ws.rubricEditor &&
    !jdSourceAvailable &&
    rubricSourceBlocksApproval(ws.definition, ws.sources, ws.report);

  return (
    <div
      ref={ws.workspaceRootRef}
      role="region"
      aria-label="Vị trí và tiêu chí đánh giá"
      data-cv-screen=""
      className="grid min-w-0 gap-4"
    >
      {companyHeaderRow}
      {ws.openRequestRefused && (
        <UiStateNotice
          kind="info"
          className="my-0"
          title="Chưa mở được vị trí vừa chọn vì thao tác trước chưa xong"
        >
          <p className="m-0 text-sm text-muted-foreground">
            Hãy mở vị trí đó từ danh sách sau khi thao tác xong.
          </p>
        </UiStateNotice>
      )}
      {ws.message && (
        <UiStateNotice kind="error" className="my-0" title={ws.message} />
      )}
      {ws.successMessage && (
        <UiStateNotice
          kind={statusNoticeKind(ws.successMessage)}
          className="my-0"
          title={ws.successMessage}
        />
      )}
      {deferredQuickNoticeView}
      {quickProgressNotice}
      <PositionSourceRetryNotice
        retry={ws.sourceRetry}
        busy={ws.busy}
        disabled={ws.disabled || !ws.detailLoaded || activePosition === null}
        onRetry={ws.retryQuickSource}
      />
      {ws.uncertain && (
        <UiStateNotice
          kind="info"
          className="my-0"
          title="Thao tác đang chờ xác nhận"
        >
          <p className="m-0 text-sm text-muted-foreground">
            Kiểm tra lại bằng đúng nội dung và khóa đã gửi.
          </p>
          <div className="mt-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={ws.busy}
              onClick={ws.retryUncertain}
            >
              Kiểm tra lại thao tác
            </Button>
          </div>
        </UiStateNotice>
      )}
      {ws.restoreConflict && (
        <UiStateNotice
          kind="conflict"
          className="my-0"
          title="Vị trí đã thay đổi"
        >
          <p className="m-0 text-sm text-muted-foreground">
            Tải lại và kiểm tra trạng thái trước khi xác nhận khôi phục.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={ws.busy || ws.loading}
              onClick={ws.refresh}
            >
              Tải lại
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                ws.busy ||
                ws.loading ||
                ws.readFailed ||
                ws.position?.id !== ws.selected
              }
              onClick={() => {
                ws.setConflict(false);
                ws.setRestoreConflict(false);
                ws.setMessage("");
              }}
            >
              Dùng phiên bản đang hiển thị
            </Button>
          </div>
        </UiStateNotice>
      )}

      {conflictBanner}

      <LivePositionDetails
        page={ws.page}
        position={ws.position}
        jds={ws.jds}
        rubrics={ws.rubrics}
        selected={ws.selected}
        search={ws.search}
        loading={ws.loading}
        unavailable={ws.readFailed}
        disabled={ws.busy || ws.uncertain}
        canWrite={ws.canWrite}
        canIntake={ws.canIntake}
        onIntake={() => {
          if (activePosition) {
            onOpenIntake({
              positionId: activePosition.id,
              positionTitle: activePosition.title,
            });
          }
        }}
        companyArchived={archived}
        dirty={ws.dirty}
        requestedTab={ws.requestedTab}
        sourceBlocksApproval={sourceBlocksApproval}
        onSearch={(value) => {
          ws.setSearch(value);
          ws.setAfter(null);
          ws.setQuery(value);
        }}
        onSelect={(id) => {
          ws.choose(id);
        }}
        onNextPage={() => {
          ws.setAfter(ws.page?.next_after ?? null);
        }}
        onFirstPage={() => {
          ws.setAfter(null);
        }}
        hasPreviousPage={ws.after !== null}
        includeArchived={ws.includeArchived}
        onArchived={(value) => {
          ws.setIncludeArchived(value);
          ws.setAfter(null);
        }}
        onRefresh={ws.refresh}
        onOpenJd={() => {
          if (!ws.jdContent && !ws.jdSource && !ws.referenceDate && currentJd) {
            ws.useJd(currentJd);
          } else {
            ws.openJdEditor();
          }
        }}
        onRename={() => {
          if (!activePosition) return;
          // A name typed before a conflict or a closed dialog is still the draft.
          if (!ws.title) ws.setTitle(activePosition.title);
          ws.setRenameOpen(true);
        }}
        onArchive={() => {
          ws.setArchiveDialogOpen(true);
        }}
        onRestore={() => {
          ws.setRestoreAsked(true);
        }}
        jdPanel={
          activePosition ? (
            <>
              <JdComposerFieldset
                key={activePosition.id}
                disabled={ws.disabled}
                jdContent={ws.jdContent}
                jdSource={ws.jdSource}
                referenceDate={ws.referenceDate}
                constraints={ws.page?.constraints}
                currentJd={currentJd}
                currentJdUnapproved={
                  activePosition.current_jd_id !== null &&
                  activePosition.readiness.authored_requirements !== "approved"
                }
                hasCurrentJd={activePosition.current_jd_id !== null}
                hasUnsaved={ws.jdDirty}
                saveSerial={ws.jdSaveSerial}
                openSerial={ws.jdOpenSerial}
                onUseCurrentJd={ws.loadJd}
                onClearJdDraft={ws.clearJdDraft}
                onJdContentChange={ws.setJdContent}
                onJdSourceChange={ws.setJdSource}
                onReferenceDateChange={ws.setReferenceDate}
                onRequestSave={ws.requestSaveJd}
              />
              <JdHistoryDetails
                position={activePosition}
                jds={ws.jds}
                disabled={ws.disabled}
                onUseJd={ws.useJd}
              />
            </>
          ) : null
        }
        sourcesPanel={
          activePosition ? (
            <SourcesDetails
              sources={ws.sources}
              sourceDraft={ws.sourceDraft}
              sourceBase={ws.sourceBase}
              bounds={ws.bounds}
              disabled={ws.disabled}
              onUseSource={ws.useSource}
              onDraftChange={(patch) => {
                ws.setSourceDraft((old) => ({ ...old, ...patch }));
              }}
              onSave={ws.submitSource}
            />
          ) : null
        }
        currentRubricHeadingRef={ws.currentRubricHeadingRef}
        rubricPanel={
          activePosition ? (
            <RubricTab
              key={activePosition.id}
              session={session}
              companyId={companyId}
              position={activePosition}
              canWrite={ws.canWrite}
              archived={archived || activePosition.archived_at !== null}
              currentJdId={activePosition.current_jd_id}
              jds={ws.jds}
              sources={ws.sources}
              sourceRetry={ws.sourceRetry}
              rubrics={ws.rubrics}
              bounds={ws.bounds}
              detailLoaded={ws.detailLoaded}
              disabled={ws.disabled}
              conflict={ws.conflict}
              rubricEditor={ws.rubricEditor}
              rubricFormSerial={ws.rubricFormSerial}
              rubricDirty={ws.rubricDirty}
              aiDraft={ws.aiDraft}
              reused={ws.reused}
              definition={ws.definition}
              cutoffs={ws.cutoffs}
              copiedFromJd={ws.copiedFromJd}
              report={ws.report}
              reviewed={ws.reviewed}
              lastResult={ws.rubricResult}
              checksHeadingRef={ws.rubricChecksHeadingRef}
              onStartBlank={ws.startBlankRubric}
              onApplyAiDraft={ws.applyAiDraft}
              onReuseRubric={ws.reuseRubric}
              onDefinitionChange={handleDefinitionChange}
              onCutoffsChange={ws.setCutoffs}
              onToggleReviewed={handleToggleReviewed}
              onSaveRubric={ws.submitRubric}
              onUseRubric={ws.useRubric}
              jdSourceDraft={ws.jdSourceDraft}
              onJdSourceDraftChange={ws.setJdSourceDraft}
              onSubmitJdSource={ws.submitJdSource}
            />
          ) : null
        }
        applicants={
          activePosition ? (
            activePosition.archived_at || archived ? (
              <PositionArchivedApplicantsNotice
                positionArchived={!!activePosition.archived_at}
                companyArchived={archived}
              />
            ) : (
              <>
                <ScreeningEntry
                  key={`screening-${activePosition.id}`}
                  session={session}
                  positionId={activePosition.id}
                  positionTitle={activePosition.title}
                  canIntake={ws.canIntake}
                  readiness={activePosition.readiness}
                  onOpenIntake={onOpenIntake}
                />
                <PositionApplications
                  key={activePosition.id}
                  session={session}
                  positionId={activePosition.id}
                  positionTitle={activePosition.title}
                  canIntake={
                    ws.canIntake && readyForApplications(activePosition)
                  }
                />
              </>
            )
          ) : null
        }
      />

      {dialogs}
      {quickCreateDialog}
    </div>
  );
}
