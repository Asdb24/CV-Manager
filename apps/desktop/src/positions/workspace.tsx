import { useId } from "react";
import { IconArrowLeft, IconEye } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import type { StaffAccess } from "@cv/api-client/company";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import { InfoHint } from "@cv/ui/components/ui/info-hint";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { PositionApplications } from "../reports/position-applications";
import { ScreeningEntry } from "../screening/entry";
import { PositionAuthoringView } from "./authoring-view";
import { JdComposerFieldset, JdHistoryDetails } from "./jd-editor";
import { QuickPositionDialog } from "./quick-create";
import { LivePositionDetails } from "./reference-details";
import { RubricAssistant } from "./rubric-assistant";
import { RubricStartActions } from "./rubric-clone-dialog";
import { RubricEditorBlock, RubricHistoryDetails } from "./rubric-panel";
import { SourcesDetails } from "./sources-panel";
import { usePositionWorkspace } from "./use-position-workspace";
import { PositionWorkspaceDialogs } from "./workspace-dialogs";
import {
  PositionArchivedApplicantsNotice,
  PositionConflictNotice,
  PositionDeferredQuickNotice,
  PositionQuickProgressNotice,
} from "./workspace-notices";
import type {
  PositionCompanyHeader,
  PositionOpenRequest,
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
  appearance = "authoring",
  companyHeader,
  openRequest = null,
  onOpenRequestTaken,
}: {
  session: MemorySessionState;
  access: StaffAccess;
  companyId: string;
  archived: boolean;
  appearance?: "authoring" | "reference";
  companyHeader?: PositionCompanyHeader | undefined;
  openRequest?: PositionOpenRequest | null | undefined;
  onOpenRequestTaken?: (() => void) | undefined;
}) {
  const idPrefix = useId();
  const ws = usePositionWorkspace({
    session,
    access,
    companyId,
    archived,
    appearance,
    openRequest,
    onOpenRequestTaken,
  });

  const companyHeaderRow =
    appearance === "reference" &&
    (companyHeader !== undefined || (ws.canRead && ws.canQuickCreate)) ? (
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
            <InfoHint label={`Thông tin mục ${companyHeader.name}`}>
              {companyHeader.hint}
            </InfoHint>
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
              Đổi công ty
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
                Tạo vị trí nhanh
              </Button>
            </div>
          )}
        </div>
      </section>
    ) : null;

  if (!ws.canRead) {
    return (
      <div data-cv-screen="" className="grid min-w-0 gap-4">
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

  if (appearance === "authoring") {
    return (
      <div
        ref={ws.workspaceRootRef}
        data-cv-screen=""
        className="grid min-w-0 gap-4"
      >
        <PositionAuthoringView
          session={session}
          companyId={companyId}
          archived={archived}
          canRead={ws.canRead}
          canQuickCreate={ws.canQuickCreate}
          canWrite={ws.canWrite}
          selected={ws.selected}
          page={ws.page}
          position={ws.position}
          jds={ws.jds}
          jdAfter={ws.jdAfter}
          sources={ws.sources}
          sourceAfter={ws.sourceAfter}
          rubrics={ws.rubrics}
          rubricAfter={ws.rubricAfter}
          bounds={ws.bounds}
          after={ws.after}
          search={ws.search}
          includeArchived={ws.includeArchived}
          loading={ws.loading}
          busy={ws.busy}
          uncertain={ws.uncertain}
          disabled={ws.disabled}
          dirty={ws.dirty}
          rubricDirty={ws.rubricDirty}
          defaultJdId={ws.defaultJdId}
          conflict={ws.conflict}
          restoreConflict={ws.restoreConflict}
          message={ws.message}
          successMessage={ws.successMessage}
          title={ws.title}
          jdContent={ws.jdContent}
          jdSource={ws.jdSource}
          referenceDate={ws.referenceDate}
          sourceDraft={ws.sourceDraft}
          sourceBase={ws.sourceBase}
          definition={ws.definition}
          report={ws.report}
          reviewed={ws.reviewed}
          rubricEditor={ws.rubricEditor}
          aiDraft={ws.aiDraft}
          archiveAsked={ws.archiveAsked}
          quickRunPending={ws.quickRunPending}
          deferredQuickNoticeView={deferredQuickNoticeView}
          quickProgressNotice={quickProgressNotice}
          quickTriggerRef={ws.quickTriggerRef}
          creationFormRef={ws.creationFormRef}
          authoringPositionHeadingRef={ws.authoringPositionHeadingRef}
          onOpenQuickCreate={ws.openQuickCreate}
          onRetryUncertain={ws.retryUncertain}
          onRefresh={ws.refresh}
          onReapplyConflict={ws.reapplyConflict}
          onTitleChange={ws.setTitle}
          onSubmitCreate={ws.submitCreate}
          onSearchChange={ws.setSearch}
          onSearchSubmit={() => {
            ws.setAfter(null);
            ws.setQuery(ws.search);
          }}
          onIncludeArchivedChange={(checked) => {
            ws.setIncludeArchived(checked);
            ws.setAfter(null);
          }}
          onChoose={(id) => {
            ws.choose(id);
          }}
          onFirstPage={() => {
            ws.setAfter(null);
          }}
          onNextPage={(nextAfter) => {
            ws.setAfter(nextAfter);
          }}
          onSubmitRename={ws.submitRename}
          onAskRestore={() => {
            ws.setRestoreAsked(true);
          }}
          onSetArchiveAsked={ws.setArchiveAsked}
          onSubmitArchive={ws.submitArchive}
          onUseJd={ws.useJd}
          onMore={(kind) => {
            void ws.more(kind);
          }}
          onJdContentChange={ws.setJdContent}
          onJdSourceChange={ws.setJdSource}
          onReferenceDateChange={ws.setReferenceDate}
          onRequestSaveJd={ws.requestSaveJd}
          onUseSource={ws.useSource}
          onSourceDraftChange={(patch) => {
            ws.setSourceDraft((old) => ({ ...old, ...patch }));
          }}
          onSubmitSource={ws.submitSource}
          onUseRubric={ws.useRubric}
          onStartBlankRubric={ws.startBlankRubric}
          onApplyAiDraft={ws.applyAiDraft}
          onApplyClonedRubric={ws.applyClonedRubric}
          onDefinitionChange={ws.updateDefinition}
          onToggleReviewed={ws.toggleReviewed}
          onSubmitRubric={ws.submitRubric}
        />
        {dialogs}
        {quickCreateDialog}
      </div>
    );
  }

  const manualCreatePanel =
    ws.page && ws.canWrite && !archived ? (
      <Card>
        <CardContent className="pt-4 pb-4">
          <form
            ref={ws.creationFormRef}
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              ws.submitCreate();
            }}
          >
            <div className="flex flex-[1_1_14rem] flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-manual-title`}>Tên vị trí mới</Label>
              <Input
                id={`${idPrefix}-manual-title`}
                required
                value={ws.title}
                disabled={ws.disabled}
                maxLength={ws.page.constraints.title_characters}
                placeholder="Nhập tên vị trí tuyển dụng..."
                onChange={(event) => {
                  ws.setTitle(event.target.value);
                }}
              />
            </div>
            <Button type="submit" disabled={ws.disabled}>
              Tạo vị trí
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={ws.busy}
              onClick={() => {
                ws.setManualCreateOpen(false);
              }}
            >
              Đóng
            </Button>
          </form>
          {ws.dirty && (
            <Badge variant="warning" className="mt-3">
              Có nội dung chưa lưu.
            </Badge>
          )}
        </CardContent>
      </Card>
    ) : null;

  const conflictBanner =
    ws.conflict && !ws.restoreConflict ? (
      <PositionConflictNotice
        restoreConflict={false}
        busy={ws.busy}
        loading={ws.loading}
        reapplyBlocked={ws.rubricEditor && ws.rubricAfter !== null}
        onRefresh={ws.refresh}
        onReapply={ws.reapplyConflict}
      />
    ) : null;

  const activePosition =
    ws.position && ws.position.id === ws.selected ? ws.position : null;

  return (
    <div
      ref={ws.workspaceRootRef}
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
          kind="success"
          className="my-0"
          title={ws.successMessage}
        />
      )}
      {deferredQuickNoticeView}
      {quickProgressNotice}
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
            Đọc lại và kiểm tra trạng thái trước khi xác nhận khôi phục.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={ws.busy || ws.loading}
              onClick={ws.refresh}
            >
              Đọc bản mới
            </Button>
            <Button
              type="button"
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
        companyArchived={archived}
        canCreate={ws.canWrite && !archived}
        manualCreateOpen={ws.manualCreateOpen}
        manualCreatePanel={manualCreatePanel}
        dirty={ws.dirty}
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
        onCreate={ws.openManualCreate}
        onRefresh={ws.refresh}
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
                disabled={ws.disabled}
                jdContent={ws.jdContent}
                jdSource={ws.jdSource}
                referenceDate={ws.referenceDate}
                constraints={ws.page?.constraints}
                onJdContentChange={ws.setJdContent}
                onJdSourceChange={ws.setJdSource}
                onReferenceDateChange={ws.setReferenceDate}
                onRequestSave={ws.requestSaveJd}
              />
              <JdHistoryDetails
                position={activePosition}
                jds={ws.jds}
                jdAfter={ws.jdAfter}
                disabled={ws.disabled}
                onUseJd={ws.useJd}
                onMore={() => {
                  void ws.more("jd");
                }}
              />
            </>
          ) : null
        }
        sourcesPanel={
          activePosition ? (
            <SourcesDetails
              collapsible={false}
              sources={ws.sources}
              sourceAfter={ws.sourceAfter}
              sourceDraft={ws.sourceDraft}
              sourceBase={ws.sourceBase}
              bounds={ws.bounds}
              disabled={ws.disabled}
              onUseSource={ws.useSource}
              onMore={() => {
                void ws.more("source");
              }}
              onDraftChange={(patch) => {
                ws.setSourceDraft((old) => ({ ...old, ...patch }));
              }}
              onSave={ws.submitSource}
            />
          ) : null
        }
        rubricPanel={
          activePosition ? (
            <>
              <RubricStartActions
                session={session}
                companyId={companyId}
                positionId={activePosition.id}
                targetJdId={ws.defaultJdId}
                maxTitleChars={ws.bounds?.text_characters}
                canClone={
                  ws.canWrite && !archived && !activePosition.archived_at
                }
                hasUnsavedRubric={ws.rubricDirty}
                disabled={ws.disabled || ws.rubricAfter !== null || !ws.bounds}
                onStartBlankRubric={ws.startBlankRubric}
                onApplyClone={ws.applyClonedRubric}
              />
              {ws.canWrite && !activePosition.archived_at && (
                <RubricAssistant
                  key={activePosition.id}
                  session={session}
                  companyId={companyId}
                  positionId={activePosition.id}
                  jds={ws.jds}
                  sources={ws.sources}
                  defaultJdId={ws.defaultJdId}
                  disabled={ws.disabled || ws.rubricAfter !== null}
                  onApply={ws.applyAiDraft}
                />
              )}
              {ws.rubricEditor && ws.bounds && (
                <RubricEditorBlock
                  aiDraft={ws.aiDraft}
                  definition={ws.definition}
                  jds={ws.jds}
                  sources={ws.sources}
                  currentJdId={activePosition.current_jd_id}
                  bounds={ws.bounds}
                  disabled={ws.disabled}
                  conflict={ws.conflict}
                  report={ws.report}
                  reviewed={ws.reviewed}
                  onDefinitionChange={ws.updateDefinition}
                  onToggleReviewed={ws.toggleReviewed}
                  onSave={ws.submitRubric}
                />
              )}
              <RubricHistoryDetails
                rubrics={ws.rubrics}
                rubricAfter={ws.rubricAfter}
                jds={ws.jds}
                sources={ws.sources}
                disabled={ws.disabled}
                onUseRubric={ws.useRubric}
                onMore={() => {
                  void ws.more("rubric");
                }}
              />
            </>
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
                />
                <PositionApplications
                  key={activePosition.id}
                  session={session}
                  positionId={activePosition.id}
                  positionTitle={activePosition.title}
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
