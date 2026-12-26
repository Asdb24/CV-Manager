import type { RefObject } from "react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import {
  QUICK_CREATE_JD_ERROR,
  QUICK_CREATE_POSITION_ERROR,
  QUICK_CREATE_SOURCE_ERROR,
  QUICK_CREATE_SOURCE_INCOMPLETE_TITLE,
  partialQuickCreateStatus,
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
  const showJdErrorDetail =
    jdPartialFailure &&
    !jdFieldError &&
    error.message !== QUICK_CREATE_JD_ERROR;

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
            {!positionFieldError &&
              error.message !== QUICK_CREATE_POSITION_ERROR && (
                <p className="m-0 text-sm text-muted-foreground">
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
        />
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
            {(jdStale || showJdErrorDetail) && (
              <>
                {jdStale && (
                  <p className="m-0 text-sm text-muted-foreground">
                    Vị trí đã đổi hoặc bị lưu trữ, không thử lại được. Mở vị trí
                    để kiểm tra hoặc bắt đầu lại.
                  </p>
                )}
                {showJdErrorDetail && (
                  <p
                    className={
                      jdStale
                        ? "mt-1 mb-0 text-sm text-muted-foreground"
                        : "m-0 text-sm text-muted-foreground"
                    }
                  >
                    {error.message}
                  </p>
                )}
              </>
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
        />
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
              Kiểm tra quyền sử dụng JD rồi bấm “Thử lại ghi nguồn”.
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
        />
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
              {partialQuickCreateStatus(checkpoint)}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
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
                size="sm"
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
