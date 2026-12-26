import type { RefObject } from "react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import {
  QUICK_CREATE_JD_ERROR,
  QUICK_CREATE_POSITION_ERROR,
  QUICK_CREATE_SOURCE_ERROR,
  QUICK_CREATE_SOURCE_INCOMPLETE_TITLE,
  type QuickCreateCheckpoint,
} from "./quick-create-validation";
import type { QuickPositionError } from "./quick-create-types";

export function QuickPositionFeedbackNotices({
  pending,
  checkpoint,
  error,
  companySelectError,
  newCompanyNameError,
  newCompanyLocationError,
  positionFieldError,
  jdFieldError,
  jdUsageRightError = false,
  closeConfirmVisible,
  errorSummaryRef,
  closeConfirmRef,
  onCancelPartialClose,
  onConfirmPartialClose,
}: {
  pending: boolean;
  checkpoint: QuickCreateCheckpoint;
  error: QuickPositionError | null;
  companySelectError: boolean;
  newCompanyNameError: boolean;
  newCompanyLocationError: boolean;
  positionFieldError: boolean;
  jdFieldError: boolean;
  jdUsageRightError?: boolean | undefined;
  closeConfirmVisible: boolean;
  errorSummaryRef?: RefObject<HTMLDivElement | null> | undefined;
  closeConfirmRef?: RefObject<HTMLDivElement | null> | undefined;
  onCancelPartialClose?: (() => void) | undefined;
  onConfirmPartialClose?: (() => void) | undefined;
}) {
  const companyLocked = checkpoint.companyId !== null;
  const positionLocked = checkpoint.positionId !== null;
  const jdLocked = checkpoint.jdSaved;
  const sourceLocked = checkpoint.sourceSaved;
  const hasPartialCreation = companyLocked || positionLocked;
  const positionPartialFailure =
    companyLocked && !positionLocked && error?.step === "position";
  const jdPartialFailure = positionLocked && !jdLocked && error?.step === "jd";
  const sourcePartialFailure =
    positionLocked && jdLocked && !sourceLocked && error?.step === "source";
  const jdStale = jdPartialFailure && error.stale === true;

  return (
    <>
      {pending && (
        <p className="m-0 text-sm text-muted-foreground">
          Đang lưu thông tin vị trí…
        </p>
      )}

      {positionPartialFailure && (
        <div
          ref={errorSummaryRef}
          tabIndex={-1}
          className="focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <UiStateNotice
            kind="error"
            live={!positionFieldError}
            className="my-0"
            title="Đã tạo công ty, nhưng chưa tạo được vị trí"
          >
            <p className="m-0 text-sm text-muted-foreground">
              Bấm “Thử lại tạo vị trí” để tiếp tục với cùng công ty mà không tạo
              trùng công ty.
            </p>
            {!positionFieldError &&
              error.message !== QUICK_CREATE_POSITION_ERROR && (
                <p className="mt-1 mb-0 text-sm text-muted-foreground">
                  {error.message}
                </p>
              )}
          </UiStateNotice>
        </div>
      )}

      {companyLocked && !positionLocked && !positionPartialFailure && (
        <UiStateNotice
          kind="info"
          live={false}
          className="my-0"
          title="Đang giữ tiến trình công ty đã tạo"
        >
          <p className="m-0 text-sm text-muted-foreground">
            Công ty đã được lưu. Bạn có thể tiếp tục tạo vị trí, mở công ty vừa
            tạo hoặc bắt đầu lại từ đầu.
          </p>
        </UiStateNotice>
      )}

      {jdPartialFailure && (
        <div
          ref={errorSummaryRef}
          tabIndex={-1}
          className="focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <UiStateNotice
            kind="error"
            live={!jdFieldError}
            className="my-0"
            title="Đã tạo vị trí, nhưng chưa lưu được mô tả công việc"
          >
            <p className="m-0 text-sm text-muted-foreground">
              {jdStale
                ? "Vị trí vừa tạo đã được lưu trữ, đã thay đổi hoặc không còn, nên thử lại cũng không lưu được mô tả công việc này. Chọn “Mở vị trí vừa tạo” để kiểm tra, hoặc “Bắt đầu lại từ đầu” để tạo vị trí mới."
                : "Bấm “Thử lại lưu JD” để lưu tiếp mô tả công việc mà không tạo trùng vị trí."}
            </p>
            {!jdFieldError && error.message !== QUICK_CREATE_JD_ERROR && (
              <p className="mt-1 mb-0 text-sm text-muted-foreground">
                {error.message}
              </p>
            )}
          </UiStateNotice>
        </div>
      )}

      {positionLocked && !jdLocked && !jdPartialFailure && (
        <UiStateNotice
          kind="info"
          live={false}
          className="my-0"
          title="Đang giữ tiến trình vị trí đã tạo"
        >
          <p className="m-0 text-sm text-muted-foreground">
            Vị trí đã được lưu. Bạn có thể tiếp tục lưu mô tả công việc, mở vị
            trí vừa tạo hoặc bắt đầu lại từ đầu.
          </p>
        </UiStateNotice>
      )}

      {sourcePartialFailure && (
        <div
          ref={errorSummaryRef}
          tabIndex={-1}
          className="focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <UiStateNotice
            kind="error"
            live={!jdUsageRightError}
            className="my-0"
            title={QUICK_CREATE_SOURCE_INCOMPLETE_TITLE}
          >
            <p className="m-0 text-sm text-muted-foreground">
              Kiểm tra lại quyền sử dụng JD rồi bấm “Thử lại ghi nguồn” để tiếp
              tục mà không tạo trùng vị trí hay mô tả công việc.
            </p>
            {!jdUsageRightError &&
              error.message !== QUICK_CREATE_SOURCE_ERROR && (
                <p className="mt-1 mb-0 text-sm text-muted-foreground">
                  {error.message}
                </p>
              )}
          </UiStateNotice>
        </div>
      )}

      {positionLocked && jdLocked && !sourceLocked && !sourcePartialFailure && (
        <UiStateNotice
          kind="info"
          live={false}
          className="my-0"
          title="Đang giữ tiến trình ghi nguồn cho vị trí đã tạo"
        >
          <p className="m-0 text-sm text-muted-foreground">
            Vị trí và mô tả công việc đã được lưu. Bạn có thể tiếp tục ghi
            nguồn, mở vị trí vừa tạo hoặc bắt đầu lại từ đầu.
          </p>
        </UiStateNotice>
      )}

      {error?.step === "company" &&
        !companySelectError &&
        !newCompanyNameError &&
        !newCompanyLocationError && (
          <div
            ref={errorSummaryRef}
            tabIndex={-1}
            className="focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <UiStateNotice
              kind="error"
              className="my-0"
              title={error.message}
            />
          </div>
        )}

      {error?.step === "position" &&
        !positionPartialFailure &&
        !positionFieldError && (
          <div
            ref={errorSummaryRef}
            tabIndex={-1}
            className="focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <UiStateNotice
              kind="error"
              className="my-0"
              title={error.message}
            />
          </div>
        )}

      {error?.step === "jd" && !jdPartialFailure && !jdFieldError && (
        <div
          ref={errorSummaryRef}
          tabIndex={-1}
          className="focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <UiStateNotice kind="error" className="my-0" title={error.message} />
        </div>
      )}

      {closeConfirmVisible && hasPartialCreation && (
        <div
          ref={closeConfirmRef}
          tabIndex={-1}
          className="focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <UiStateNotice
            kind="conflict"
            className="my-0"
            title="Có dữ liệu đã tạo chưa hoàn tất toàn bộ bước"
          >
            <p className="m-0 text-sm text-muted-foreground">
              {positionLocked && jdLocked
                ? "Vị trí và mô tả công việc đã được lưu nhưng chưa ghi được nguồn. Nếu đóng ngay, tiến trình sẽ được giữ lại để tiếp tục sau và danh sách vị trí sẽ được tải lại."
                : positionLocked
                  ? "Vị trí đã được tạo nhưng mô tả công việc chưa lưu. Nếu đóng ngay, tiến trình sẽ được giữ lại để tiếp tục sau và danh sách vị trí sẽ được tải lại."
                  : "Công ty đã được tạo nhưng vị trí chưa được tạo. Nếu đóng ngay, tiến trình sẽ được giữ lại để tiếp tục sau và danh sách sẽ được tải lại."}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                aria-disabled={pending || undefined}
                onClick={() => {
                  if (pending) return;
                  onCancelPartialClose?.();
                }}
              >
                Tiếp tục hoàn tất
              </Button>
              <Button
                type="button"
                variant="outline"
                aria-disabled={pending || undefined}
                onClick={() => {
                  if (pending) return;
                  onConfirmPartialClose?.();
                }}
              >
                Vẫn đóng và giữ tiến trình
              </Button>
            </div>
          </UiStateNotice>
        </div>
      )}
    </>
  );
}
