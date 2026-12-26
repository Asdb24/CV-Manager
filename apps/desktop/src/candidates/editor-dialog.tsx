import { useId } from "react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { paragraphLength } from "../format";
import { ParagraphCount } from "../paragraph-count";
import { accessCheckFailedNotice, staleRefreshNotice } from "../refresh";
import type { CandidateFailure, CandidateMetadata } from "./client";
import type { CandidateEditor } from "./command-helpers";
import { actionLabels } from "./detail";
import { CandidateDialog } from "./dialog";
import { CandidateForm, type CandidateDraft } from "./form";
import { RenewalForm } from "./renewal-form";
import type { EditPdfCheck } from "./use-pdf-presence";

export function CandidateEditorDialog({
  editor,
  metadata,
  blocked,
  accessFailed = false,
  onRetryAccess,
  stale,
  conflict,
  editPdfCheck = "ready",
  onRetryPdfCheck,
  draft,
  onDraftChange,
  reason,
  onReasonChange,
  syntheticAttestation,
  formBusy,
  pending,
  resuming = false,
  formFailure,
  policiesPending,
  onSubmit,
  onResume,
  onPoliciesMore,
  onReloadConflict,
  onClose,
}: {
  editor: CandidateEditor;
  metadata: CandidateMetadata;
  blocked: boolean;
  accessFailed?: boolean | undefined;
  onRetryAccess?: (() => void) | undefined;
  stale: boolean;
  conflict: boolean;
  editPdfCheck?: EditPdfCheck | undefined;
  onRetryPdfCheck?: (() => void) | undefined;
  draft: CandidateDraft;
  onDraftChange: (next: CandidateDraft) => void;
  reason: string;
  onReasonChange: (value: string) => void;
  syntheticAttestation: boolean;
  formBusy: boolean;
  pending: boolean;
  resuming?: boolean | undefined;
  formFailure: CandidateFailure | null;
  policiesPending: boolean;
  onSubmit: () => void;
  onResume?: (() => void) | undefined;
  onPoliciesMore: () => void;
  onReloadConflict: () => void;
  onClose: () => void;
}) {
  const idPrefix = useId();
  const reasonTextareaId = `${idPrefix}-action-reason`;
  const reasonLimitId = `${idPrefix}-action-reason-limit`;
  const reasonRequired = editor.kind === "withdraw";
  const reasonLength = paragraphLength(reason);
  const reasonTooLong = reasonLength > metadata.constraints.reason_characters;
  const reasonValid = reasonRequired
    ? reasonLength > 0 && !reasonTooLong
    : !reasonTooLong;
  const paused = blocked || accessFailed;
  const canResume = resuming && !pending && !paused && !!onResume;
  const editBusy = formBusy || editPdfCheck !== "ready";

  return (
    <CandidateDialog
      title={
        editor.kind === "create"
          ? "Thêm ứng viên"
          : editor.kind === "edit"
            ? "Hiệu chỉnh ứng viên"
            : actionLabels[editor.kind]
      }
      pending={pending}
      onClose={onClose}
    >
      {blocked ? (
        <UiStateNotice kind="info" title="Chưa xác nhận được phiên">
          Bản nháp vẫn được giữ. Biểu mẫu mở lại để lưu khi kết nối ổn định.
        </UiStateNotice>
      ) : accessFailed ? (
        <UiStateNotice
          kind="error"
          title={accessCheckFailedNotice}
          action={
            onRetryAccess ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetryAccess}
              >
                Kiểm tra lại quyền
              </Button>
            ) : undefined
          }
        >
          Bản nháp vẫn được giữ. Kiểm tra kết nối rồi bấm Kiểm tra lại quyền.
        </UiStateNotice>
      ) : (
        stale && <UiStateNotice kind="info" title={staleRefreshNotice} />
      )}
      {conflict && (
        <UiStateNotice kind="conflict" title="Hồ sơ đã thay đổi">
          <p className="m-0">
            Bản nháp chưa được lưu. Đóng biểu mẫu, tải lại hồ sơ rồi mở hiệu
            chỉnh từ phiên bản mới.
          </p>
          <div className="mt-3">
            <Button variant="outline" onClick={onReloadConflict}>
              Tải lại
            </Button>
          </div>
        </UiStateNotice>
      )}
      {!paused && !conflict && !resuming && editPdfCheck === "loading" && (
        <UiStateNotice kind="loading" title="Đang kiểm tra danh sách CV">
          Bản nháp vẫn được giữ. Tạm khóa lưu cho tới khi xác nhận hồ sơ chưa có
          CV.
        </UiStateNotice>
      )}
      {!paused && !conflict && !resuming && editPdfCheck === "failed" && (
        <UiStateNotice kind="error" title="Chưa kiểm tra được danh sách CV">
          <p className="m-0">
            Bản nháp vẫn được giữ, nhưng tạm khóa lưu vì chưa xác nhận được hồ
            sơ có CV hay không.
          </p>
          {onRetryPdfCheck && (
            <div className="mt-3">
              <Button type="button" variant="outline" onClick={onRetryPdfCheck}>
                Thử lại
              </Button>
            </div>
          )}
        </UiStateNotice>
      )}
      {editor.kind === "create" || editor.kind === "edit" ? (
        <CandidateForm
          draft={draft}
          onChange={onDraftChange}
          metadata={metadata}
          editing={editor.kind === "edit"}
          syntheticAttestation={syntheticAttestation}
          busy={editBusy}
          pending={pending}
          resuming={resuming}
          resumeDisabled={!canResume}
          failure={formFailure}
          onSubmit={onSubmit}
          onResume={onResume}
          onPoliciesMore={onPoliciesMore}
          policiesPending={policiesPending}
          onClose={onClose}
        />
      ) : editor.kind === "renew" && editor.base ? (
        <RenewalForm
          base={editor.base}
          draft={draft}
          onDraftChange={onDraftChange}
          reason={reason}
          onReasonChange={onReasonChange}
          limit={metadata.constraints.reason_characters}
          busy={formBusy}
          pending={pending}
          resuming={resuming}
          resumeDisabled={!canResume}
          failure={formFailure}
          onSubmit={onSubmit}
          onResume={onResume}
          onClose={onClose}
        />
      ) : (
        <form
          className="grid min-w-0 max-w-full gap-5 [&_fieldset]:m-0 [&_fieldset]:grid [&_fieldset]:min-w-0 [&_fieldset]:gap-4 [&_fieldset]:border-0 [&_fieldset]:p-0 [&_fieldset+fieldset]:border-t [&_fieldset+fieldset]:border-border [&_fieldset+fieldset]:pt-4 [&_legend]:mb-3 [&_legend]:p-0 [&_legend]:text-base [&_legend]:font-semibold [&_legend]:leading-6 [&_legend]:text-foreground [&_p]:min-w-0 [&_p]:max-w-full [&_p]:whitespace-normal [&_p]:[overflow-wrap:anywhere] [&_label]:min-w-0 [&_label]:max-w-full [&_label]:whitespace-normal [&_label]:[overflow-wrap:anywhere]"
          aria-label="Thay đổi trạng thái ứng viên"
          onSubmit={(event) => {
            event.preventDefault();
            if (resuming) {
              if (canResume) onResume();
            } else if (!formBusy && reasonValid) {
              onSubmit();
            }
          }}
        >
          {editor.kind === "withdraw" ? (
            <UiStateNotice kind="conflict" title="Không thể hoàn tác">
              Sau khi rút lại đồng ý, liên hệ, CV, hồ sơ ứng tuyển, điểm chấm và
              đề xuất AI của ứng viên này bị khóa vĩnh viễn và không dùng được
              cho tuyển dụng nữa. Không thể sửa hồ sơ hay gia hạn đồng ý, và đưa
              lại vào danh sách cũng không khôi phục đồng ý đã rút.
            </UiStateNotice>
          ) : (
            <p className="m-0 text-sm text-foreground">
              {editor.kind === "archive"
                ? "Gỡ khỏi danh sách vẫn giữ lịch sử. Thao tác này không xóa dữ liệu riêng tư."
                : "Chỉ khôi phục khi đồng ý, chính sách và quyền hiện tại cho phép. Không khôi phục dữ liệu đã bị xóa."}
            </p>
          )}
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={reasonTextareaId} className="text-base">
              {reasonRequired ? (
                <>
                  Lý do thao tác
                  <span aria-hidden="true" className="text-destructive">
                    *
                  </span>
                </>
              ) : (
                "Lý do (không bắt buộc)"
              )}
            </Label>
            <Textarea
              id={reasonTextareaId}
              aria-label={
                reasonRequired ? "Lý do thao tác" : "Lý do (không bắt buộc)"
              }
              aria-required={reasonRequired ? "true" : undefined}
              aria-invalid={
                reasonTooLong || formFailure?.field === "reason"
                  ? true
                  : undefined
              }
              aria-describedby={reasonLimitId}
              value={reason}
              disabled={formBusy}
              onChange={(event) => {
                onReasonChange(event.target.value);
              }}
              className="resize-y text-base sm:text-base"
            />
            <ParagraphCount
              id={reasonLimitId}
              text={reason}
              limit={metadata.constraints.reason_characters}
            />
          </div>
          {formFailure && (
            <UiStateNotice kind="error" title={formFailure.message} />
          )}
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              Đóng
            </Button>
            {editor.kind === "withdraw" ? (
              <Button
                variant="destructive"
                size="lg"
                type="submit"
                disabled={resuming ? !canResume : formBusy || !reasonValid}
              >
                {pending
                  ? "Đang lưu…"
                  : resuming
                    ? "Kiểm tra lại"
                    : "Rút lại đồng ý vĩnh viễn"}
              </Button>
            ) : (
              <Button
                variant="default"
                type="submit"
                disabled={resuming ? !canResume : formBusy || !reasonValid}
              >
                {pending
                  ? "Đang lưu…"
                  : resuming
                    ? "Kiểm tra lại"
                    : editor.kind === "archive"
                      ? "Gỡ khỏi danh sách"
                      : "Đưa lại vào danh sách"}
              </Button>
            )}
          </div>
        </form>
      )}
    </CandidateDialog>
  );
}
