import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import {
  QUICK_CREATE_SOURCE_ERROR,
  QUICK_CREATE_SOURCE_INCOMPLETE_TITLE,
  type QuickCreateCheckpoint,
} from "./quick-create-validation";
import type {
  DeferredQuickNotice,
  QuickPositionSourceFailure,
} from "./workspace-store";

export function statusNoticeKind(title: string): "info" | "success" {
  return title.startsWith(QUICK_CREATE_SOURCE_INCOMPLETE_TITLE)
    ? "info"
    : "success";
}

export function PositionSourceRetryNotice({
  retry,
  busy,
  disabled,
  onRetry,
}: {
  retry: QuickPositionSourceFailure | null;
  busy: boolean;
  disabled: boolean;
  onRetry: () => void;
}) {
  if (!retry) return null;
  return (
    <UiStateNotice
      kind="error"
      className="my-0"
      title={QUICK_CREATE_SOURCE_INCOMPLETE_TITLE}
    >
      <p className="m-0 text-sm text-muted-foreground">
        Vị trí và mô tả công việc đã được lưu. Bấm “Thử lại ghi nguồn” để ghi
        tiếp mô tả công việc làm nguồn đã duyệt.
      </p>
      {retry.message !== QUICK_CREATE_SOURCE_ERROR && (
        <p className="mt-1 mb-0 text-sm text-muted-foreground">
          {retry.message}
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={onRetry}
        >
          {busy ? "Đang thử lại…" : "Thử lại ghi nguồn"}
        </Button>
      </div>
    </UiStateNotice>
  );
}

export function PositionDeferredQuickNotice({
  notice,
  uncertain,
  selectionLocked,
  onOpen,
}: {
  notice: DeferredQuickNotice | null;
  uncertain: boolean;
  selectionLocked: boolean;
  onOpen: () => void;
}) {
  if (!notice) return null;
  return (
    <UiStateNotice
      kind={statusNoticeKind(notice.message)}
      className="my-0"
      title={notice.message}
    >
      {uncertain && (
        <p className="m-0 text-sm text-muted-foreground">
          Mở được vị trí này sau khi thao tác đang chờ đã được xác nhận.
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          aria-disabled={selectionLocked || undefined}
          onClick={() => {
            if (selectionLocked) return;
            onOpen();
          }}
        >
          Mở vị trí vừa tạo
        </Button>
      </div>
    </UiStateNotice>
  );
}

export function PositionQuickProgressNotice({
  canQuickCreate,
  quickRunPending,
  quickRunFailure,
  checkpoint,
  droppedQuickProgress,
  busy,
  uncertain,
  onOpenQuickCreate,
}: {
  canQuickCreate: boolean;
  quickRunPending: boolean;
  quickRunFailure: string | null;
  checkpoint: QuickCreateCheckpoint;
  droppedQuickProgress: string | null;
  busy: boolean;
  uncertain: boolean;
  onOpenQuickCreate: () => void;
}) {
  if (!canQuickCreate) return null;

  if (quickRunPending) {
    return (
      <UiStateNotice
        kind="info"
        className="my-0"
        title="Lần tạo vị trí trước vẫn đang chờ máy chủ trả lời"
      >
        <p className="m-0 text-sm text-muted-foreground">
          Kết quả sẽ hiện ở đây khi có. Nút Tạo vị trí tạm khóa đến lúc đó để
          không tạo trùng.
        </p>
      </UiStateNotice>
    );
  }

  const awaitingSource =
    checkpoint.positionId !== null &&
    checkpoint.jdSaved &&
    !checkpoint.sourceSaved;

  if (quickRunFailure !== null) {
    return (
      <UiStateNotice
        kind="error"
        className="my-0"
        title="Lần tạo vị trí trước chưa xong"
      >
        <p className="m-0 text-sm text-muted-foreground">{quickRunFailure}</p>
        <p className="mt-1 mb-0 text-sm text-muted-foreground">
          {awaitingSource
            ? "Vị trí và mô tả công việc đã được lưu nhưng chưa ghi được nguồn. Mở lại hộp thoại, kiểm tra hoặc sửa quyền sử dụng JD rồi bấm thử lại ghi nguồn mà không tạo trùng vị trí."
            : `${
                checkpoint.positionId !== null
                  ? "Vị trí đã được tạo nhưng mô tả công việc chưa lưu. "
                  : checkpoint.companyId !== null
                    ? "Công ty đã được tạo nhưng vị trí chưa được tạo. "
                    : ""
              }Nội dung đã gửi vẫn được giữ. Để thử lại, mở Tạo vị trí và gửi đúng nội dung đó: máy chủ có thể đã nhận lần trước, sửa nội dung có thể tạo trùng.`}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            aria-disabled={busy || uncertain || undefined}
            onClick={onOpenQuickCreate}
          >
            {awaitingSource ? "Thử lại ghi nguồn" : "Thử lại tạo vị trí"}
          </Button>
        </div>
      </UiStateNotice>
    );
  }

  if (checkpoint.companyId !== null || checkpoint.positionId !== null) {
    return (
      <UiStateNotice
        kind="info"
        live={false}
        className="my-0"
        title="Đang giữ tiến trình tạo vị trí"
      >
        <p className="m-0 text-sm text-muted-foreground">
          {awaitingSource
            ? "Vị trí và mô tả công việc đã được lưu nhưng chưa ghi được nguồn."
            : checkpoint.positionId !== null
              ? "Vị trí đã được tạo nhưng mô tả công việc chưa lưu."
              : "Công ty đã được tạo nhưng vị trí chưa được tạo."}{" "}
          Tiếp tục để hoàn tất mà không tạo trùng.
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            aria-disabled={busy || uncertain || undefined}
            onClick={onOpenQuickCreate}
          >
            {awaitingSource ? "Tiếp tục ghi nguồn" : "Tiếp tục tạo vị trí"}
          </Button>
        </div>
      </UiStateNotice>
    );
  }

  if (droppedQuickProgress !== null) {
    return (
      <UiStateNotice
        kind="info"
        className="my-0"
        title="Đã bỏ tiến trình tạo vị trí"
      >
        <p className="m-0 text-sm text-muted-foreground">
          {droppedQuickProgress}
        </p>
      </UiStateNotice>
    );
  }

  return null;
}

export function PositionConflictNotice({
  restoreConflict,
  busy,
  loading,
  onRefresh,
  onReapply,
}: {
  restoreConflict: boolean;
  busy: boolean;
  loading: boolean;
  onRefresh: () => void;
  onReapply: () => void;
}) {
  return (
    <UiStateNotice kind="conflict" className="my-0" title="Dữ liệu đã thay đổi">
      <p className="m-0 text-sm text-muted-foreground">
        {restoreConflict
          ? "Vị trí đã thay đổi. Tải lại và kiểm tra trạng thái trước khi xác nhận khôi phục."
          : "Nội dung đang sửa được giữ lại. Chọn “Tải lại”, đối chiếu thay đổi rồi chọn “Áp dụng lại” nếu muốn lưu bản sửa của bạn."}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onRefresh}
        >
          Tải lại
        </Button>
        <Button
          type="button"
          variant="default"
          disabled={busy || loading}
          onClick={onReapply}
        >
          Áp dụng lại
        </Button>
      </div>
    </UiStateNotice>
  );
}

export function PositionArchivedApplicantsNotice({
  positionArchived,
  companyArchived,
}: {
  positionArchived: boolean;
  companyArchived: boolean;
}) {
  const title =
    companyArchived && !positionArchived
      ? "Công ty đã lưu trữ"
      : "Vị trí đã lưu trữ";
  const body = companyArchived
    ? positionArchived
      ? "Vị trí đã lưu trữ nên không sàng lọc và không xem danh sách hồ sơ được. Khôi phục công ty trước, rồi bấm “Khôi phục vị trí” ở trên để tiếp tục."
      : "Công ty đã lưu trữ nên không sàng lọc và không xem danh sách hồ sơ được. Khôi phục công ty trước để tiếp tục."
    : "Vị trí đã lưu trữ nên không sàng lọc và không xem danh sách hồ sơ được. Bấm “Khôi phục vị trí” ở trên để tiếp tục.";
  return (
    <UiStateNotice kind="info" live={false} className="my-0" title={title}>
      <p className="m-0 text-sm text-muted-foreground">{body}</p>
    </UiStateNotice>
  );
}
