import { useId, type ReactNode, type RefObject } from "react";
import { IconArrowLeft, IconRefresh } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Bounds,
  Definition,
  JD,
  JobSource,
  Position,
  PositionPage,
  Quality,
  Rubric,
  RubricDraftResult,
} from "@cv/api-client/position";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import { JdComposerFieldset, JdHistoryDetails } from "./jd-editor";
import { RubricAssistant } from "./rubric-assistant";
import { RubricStartActions } from "./rubric-clone-dialog";
import { RubricEditorBlock, RubricHistoryDetails } from "./rubric-panel";
import { SourcesDetails } from "./sources-panel";
import { PositionConflictNotice } from "./workspace-notices";
import type { SourceDraft } from "./workspace-store";

export interface PositionAuthoringViewProps {
  session: MemorySessionState;
  companyId: string;
  archived: boolean;
  canRead: boolean;
  canQuickCreate: boolean;
  canWrite: boolean;
  selected: string | null;
  page: PositionPage | null;
  position: Position | null;
  jds: JD[];
  jdAfter: number | null;
  sources: JobSource[];
  sourceAfter: number | null;
  rubrics: Rubric[];
  rubricAfter: number | null;
  bounds: Bounds | null;
  after: string | null;
  search: string;
  includeArchived: boolean;
  loading: boolean;
  busy: boolean;
  uncertain: boolean;
  disabled: boolean;
  dirty: boolean;
  rubricDirty: boolean;
  defaultJdId: string;
  conflict: boolean;
  restoreConflict: boolean;
  message: string;
  successMessage: string;
  title: string;
  jdContent: string;
  jdSource: string;
  referenceDate: string;
  sourceDraft: SourceDraft;
  sourceBase: string | null;
  definition: Definition;
  report: Quality | null;
  reviewed: string[];
  rubricEditor: boolean;
  aiDraft: Definition | null;
  archiveAsked: boolean;
  quickRunPending: boolean;
  deferredQuickNoticeView: ReactNode;
  quickProgressNotice: ReactNode;
  quickTriggerRef: RefObject<HTMLDivElement | null>;
  creationFormRef: RefObject<HTMLFormElement | null>;
  authoringPositionHeadingRef: RefObject<HTMLHeadingElement | null>;
  onOpenQuickCreate: () => void;
  onRetryUncertain: () => void;
  onRefresh: () => void;
  onReapplyConflict: () => void;
  onTitleChange: (value: string) => void;
  onSubmitCreate: () => void;
  onSearchChange: (value: string) => void;
  onSearchSubmit: () => void;
  onIncludeArchivedChange: (checked: boolean) => void;
  onChoose: (id: string | null) => void;
  onFirstPage: () => void;
  onNextPage: (after: string) => void;
  onSubmitRename: () => void;
  onAskRestore: () => void;
  onSetArchiveAsked: (asked: boolean) => void;
  onSubmitArchive: () => void;
  onUseJd: (jd: JD) => void;
  onMore: (kind: "jd" | "source" | "rubric") => void;
  onJdContentChange: (value: string) => void;
  onJdSourceChange: (value: string) => void;
  onReferenceDateChange: (value: string) => void;
  onRequestSaveJd: (status: "draft" | "approved") => void;
  onUseSource: (source: JobSource) => void;
  onSourceDraftChange: (patch: Partial<SourceDraft>) => void;
  onSubmitSource: (status: "draft" | "approved") => void;
  onUseRubric: (rubric: Rubric) => void;
  onStartBlankRubric: () => void;
  onApplyAiDraft: (next: Definition, result: RubricDraftResult) => void;
  onApplyClonedRubric: (next: Definition) => void;
  onDefinitionChange: (next: Definition) => void;
  onToggleReviewed: (issueId: string, checked: boolean) => void;
  onSubmitRubric: (status: "draft" | "approved") => void;
}

export function PositionAuthoringView({
  session,
  companyId,
  archived,
  canRead,
  canQuickCreate,
  canWrite,
  selected,
  page,
  position,
  jds,
  jdAfter,
  sources,
  sourceAfter,
  rubrics,
  rubricAfter,
  bounds,
  after,
  search,
  includeArchived,
  loading,
  busy,
  uncertain,
  disabled,
  dirty,
  rubricDirty,
  defaultJdId,
  conflict,
  restoreConflict,
  message,
  successMessage,
  title,
  jdContent,
  jdSource,
  referenceDate,
  sourceDraft,
  sourceBase,
  definition,
  report,
  reviewed,
  rubricEditor,
  aiDraft,
  archiveAsked,
  quickRunPending,
  deferredQuickNoticeView,
  quickProgressNotice,
  quickTriggerRef,
  creationFormRef,
  authoringPositionHeadingRef,
  onOpenQuickCreate,
  onRetryUncertain,
  onRefresh,
  onReapplyConflict,
  onTitleChange,
  onSubmitCreate,
  onSearchChange,
  onSearchSubmit,
  onIncludeArchivedChange,
  onChoose,
  onFirstPage,
  onNextPage,
  onSubmitRename,
  onAskRestore,
  onSetArchiveAsked,
  onSubmitArchive,
  onUseJd,
  onMore,
  onJdContentChange,
  onJdSourceChange,
  onReferenceDateChange,
  onRequestSaveJd,
  onUseSource,
  onSourceDraftChange,
  onSubmitSource,
  onUseRubric,
  onStartBlankRubric,
  onApplyAiDraft,
  onApplyClonedRubric,
  onDefinitionChange,
  onToggleReviewed,
  onSubmitRubric,
}: PositionAuthoringViewProps) {
  const idPrefix = useId();

  return (
    <section
      aria-label="Vị trí và tiêu chí đánh giá"
      className="grid min-w-0 gap-4 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-5"
    >
      {canRead && canQuickCreate ? (
        <div
          ref={quickTriggerRef}
          className="quick-position-heading flex flex-wrap items-center justify-between gap-3"
        >
          <h2 className="m-0 text-lg font-semibold text-foreground">
            Vị trí và tiêu chí đánh giá
          </h2>
          <Button
            type="button"
            variant="default"
            aria-disabled={busy || uncertain || quickRunPending || undefined}
            onClick={onOpenQuickCreate}
          >
            Tạo vị trí nhanh
          </Button>
        </div>
      ) : (
        <h2 className="m-0 text-lg font-semibold text-foreground">
          Vị trí và tiêu chí đánh giá
        </h2>
      )}

      {message && (
        <UiStateNotice kind="error" className="my-0" title={message} />
      )}
      {successMessage && (
        <UiStateNotice kind="success" className="my-0" title={successMessage} />
      )}
      {deferredQuickNoticeView}
      {quickProgressNotice}

      {uncertain && (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onRetryUncertain}
          >
            Kiểm tra lại thao tác
          </Button>
        </div>
      )}

      {conflict && (
        <PositionConflictNotice
          restoreConflict={restoreConflict}
          busy={busy}
          loading={loading}
          reapplyBlocked={rubricEditor && rubricAfter !== null}
          onRefresh={onRefresh}
          onReapply={onReapplyConflict}
        />
      )}

      {loading && (
        <UiStateNotice
          kind="loading"
          className="my-0"
          title="Đang tải thông tin vị trí…"
        />
      )}

      {dirty && (
        <div>
          <Badge variant="warning">Có nội dung chưa lưu.</Badge>
        </div>
      )}

      {!selected ? (
        <div className="grid min-w-0 gap-4">
          {page && (
            <form
              ref={creationFormRef}
              className="flex flex-wrap items-end gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-3.5"
              onSubmit={(event) => {
                event.preventDefault();
                onSubmitCreate();
              }}
            >
              <div className="flex flex-[1_1_14rem] flex-col gap-1.5">
                <Label htmlFor={`${idPrefix}-new-title`}>Tên vị trí mới</Label>
                <Input
                  id={`${idPrefix}-new-title`}
                  required
                  value={title}
                  disabled={disabled}
                  maxLength={page.constraints.title_characters}
                  onChange={(event) => {
                    onTitleChange(event.target.value);
                  }}
                />
              </div>
              <Button type="submit" disabled={disabled}>
                Tạo vị trí
              </Button>
            </form>
          )}

          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              onSearchSubmit();
            }}
          >
            <div className="flex flex-[1_1_14rem] flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-search`}>Tìm vị trí</Label>
              <Input
                id={`${idPrefix}-search`}
                type="search"
                value={search}
                disabled={busy || uncertain}
                onChange={(event) => {
                  onSearchChange(event.target.value);
                }}
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              disabled={busy || uncertain}
            >
              Tìm
            </Button>
            <div className="flex min-h-11 items-center gap-2.5">
              <Checkbox
                id={`${idPrefix}-archived`}
                checked={includeArchived}
                onCheckedChange={(checked) => {
                  onIncludeArchivedChange(checked === true);
                }}
              />
              <Label
                htmlFor={`${idPrefix}-archived`}
                className="cursor-pointer font-medium"
              >
                Gồm vị trí đã lưu trữ
              </Label>
            </div>
          </form>

          {page?.items.length === 0 ? (
            <UiStateNotice
              kind="empty"
              className="my-0"
              title="Chưa có vị trí phù hợp"
            />
          ) : (
            <Table containerLabel="Danh sách vị trí">
              <TableHeader>
                <TableRow>
                  <TableHead>Vị trí</TableHead>
                  <TableHead>Mô tả công việc</TableHead>
                  <TableHead>Bộ tiêu chí</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page?.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy || uncertain}
                        onClick={() => {
                          onChoose(item.id);
                        }}
                      >
                        {item.title}
                      </Button>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.readiness.authored_requirements === "approved"
                            ? "success"
                            : "secondary"
                        }
                        size="sm"
                      >
                        {item.readiness.authored_requirements === "approved"
                          ? "Đã duyệt"
                          : "Chưa duyệt"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.readiness.rubric_id ? "success" : "secondary"
                        }
                        size="sm"
                      >
                        {item.readiness.rubric_id
                          ? "Đã duyệt bộ tiêu chí"
                          : "Chưa có bộ tiêu chí hiện hành"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {(after !== null || page?.next_after) && (
            <div className="flex flex-wrap items-center gap-2">
              {after !== null && (
                <Button type="button" variant="outline" onClick={onFirstPage}>
                  Trang đầu
                </Button>
              )}
              {page?.next_after && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (page.next_after) onNextPage(page.next_after);
                  }}
                >
                  Trang tiếp
                </Button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="grid min-w-0 gap-4">
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={busy || uncertain}
              onClick={() => {
                onChoose(null);
              }}
            >
              <IconArrowLeft className="size-4" aria-hidden="true" />
              Về danh sách vị trí
            </Button>
          </div>

          {position && (
            <div className="grid min-w-0 gap-4">
              <div className="grid gap-1">
                <h3
                  ref={authoringPositionHeadingRef}
                  tabIndex={-1}
                  className="m-0 text-base font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {position.title}
                </h3>
                <p className="m-0 text-sm text-muted-foreground">
                  Phiên bản {position.revision}.{" "}
                  {position.readiness.rubric_id
                    ? "Đã có mô tả công việc và bộ tiêu chí được duyệt."
                    : "Chưa có bộ tiêu chí gắn với mô tả công việc hiện tại."}
                </p>
              </div>

              <form
                className="flex flex-wrap items-end gap-2.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  onSubmitRename();
                }}
              >
                <div className="flex flex-[1_1_14rem] flex-col gap-1.5">
                  <Label htmlFor={`${idPrefix}-rename`}>
                    Tên vị trí để sửa
                  </Label>
                  <Input
                    id={`${idPrefix}-rename`}
                    value={title}
                    disabled={disabled}
                    onChange={(event) => {
                      onTitleChange(event.target.value);
                    }}
                  />
                </div>
                <Button type="submit" disabled={disabled || !title}>
                  Lưu tên
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => {
                    onTitleChange(position.title);
                  }}
                >
                  Dùng tên đã lưu
                </Button>
              </form>

              {position.archived_at ? (
                <UiStateNotice
                  kind="info"
                  className="my-0"
                  title="Vị trí đã lưu trữ"
                >
                  <p className="m-0 text-sm text-muted-foreground">
                    Lịch sử được giữ theo quyền hiện tại. Hồ sơ ứng tuyển liên
                    quan giữ trạng thái riêng.
                  </p>
                  {archived && (
                    <p className="mt-1 mb-0 text-sm text-muted-foreground">
                      Cần khôi phục công ty trước khi khôi phục vị trí.
                    </p>
                  )}
                  <div className="mt-2.5">
                    <Button
                      type="button"
                      disabled={
                        !canWrite ||
                        busy ||
                        uncertain ||
                        loading ||
                        conflict ||
                        archived
                      }
                      onClick={onAskRestore}
                    >
                      Khôi phục vị trí
                    </Button>
                  </div>
                </UiStateNotice>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => {
                      onSetArchiveAsked(true);
                    }}
                  >
                    Lưu trữ vị trí
                  </Button>
                  {archiveAsked && (
                    <>
                      <span className="text-sm text-muted-foreground">
                        Vị trí sẽ ngừng nhận chỉnh sửa; lịch sử được giữ lại.
                      </span>
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={disabled}
                        onClick={onSubmitArchive}
                      >
                        Xác nhận lưu trữ vị trí
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          onSetArchiveAsked(false);
                        }}
                      >
                        Giữ vị trí hoạt động
                      </Button>
                    </>
                  )}
                </div>
              )}

              <JdHistoryDetails
                position={position}
                jds={jds}
                jdAfter={jdAfter}
                disabled={disabled}
                onUseJd={onUseJd}
                onMore={() => {
                  onMore("jd");
                }}
              />

              <JdComposerFieldset
                disabled={disabled}
                jdContent={jdContent}
                jdSource={jdSource}
                referenceDate={referenceDate}
                constraints={page?.constraints}
                onJdContentChange={onJdContentChange}
                onJdSourceChange={onJdSourceChange}
                onReferenceDateChange={onReferenceDateChange}
                onRequestSave={onRequestSaveJd}
              />

              <SourcesDetails
                sources={sources}
                sourceAfter={sourceAfter}
                sourceDraft={sourceDraft}
                sourceBase={sourceBase}
                bounds={bounds}
                disabled={disabled}
                onUseSource={onUseSource}
                onMore={() => {
                  onMore("source");
                }}
                onDraftChange={onSourceDraftChange}
                onSave={onSubmitSource}
              />

              <RubricHistoryDetails
                rubrics={rubrics}
                rubricAfter={rubricAfter}
                jds={jds}
                sources={sources}
                disabled={disabled}
                onUseRubric={onUseRubric}
                onMore={() => {
                  onMore("rubric");
                }}
              />

              <RubricStartActions
                session={session}
                companyId={companyId}
                positionId={position.id}
                targetJdId={defaultJdId}
                maxTitleChars={bounds?.text_characters}
                canClone={canWrite && !archived && !position.archived_at}
                hasUnsavedRubric={rubricDirty}
                disabled={disabled || rubricAfter !== null || !bounds}
                onStartBlankRubric={onStartBlankRubric}
                onApplyClone={onApplyClonedRubric}
              />

              {canWrite && !position.archived_at && (
                <RubricAssistant
                  key={position.id}
                  session={session}
                  companyId={companyId}
                  positionId={position.id}
                  jds={jds}
                  sources={sources}
                  defaultJdId={defaultJdId}
                  disabled={disabled || rubricAfter !== null}
                  onApply={onApplyAiDraft}
                />
              )}

              {rubricEditor && bounds && (
                <RubricEditorBlock
                  aiDraft={aiDraft}
                  definition={definition}
                  jds={jds}
                  sources={sources}
                  currentJdId={position.current_jd_id}
                  bounds={bounds}
                  disabled={disabled}
                  conflict={conflict}
                  report={report}
                  reviewed={reviewed}
                  onDefinitionChange={onDefinitionChange}
                  onToggleReviewed={onToggleReviewed}
                  onSave={onSubmitRubric}
                />
              )}
            </div>
          )}
        </div>
      )}

      <div>
        <Button
          type="button"
          variant="outline"
          disabled={busy || uncertain}
          onClick={onRefresh}
        >
          <IconRefresh className="size-4" aria-hidden="true" />
          Tải lại vị trí
        </Button>
      </div>
    </section>
  );
}
