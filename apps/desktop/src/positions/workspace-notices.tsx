import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import {
  QUICK_CREATE_SOURCE_ERROR,
  QUICK_CREATE_SOURCE_INCOMPLETE_TITLE,
  partialQuickCreateStatus,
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
      {retry.message !== QUICK_CREATE_SOURCE_ERROR && (
        <p className="m-0 text-sm text-muted-foreground">{retry.message}</p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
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
          size="sm"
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
          Nút Tạo vị trí tạm khóa cho đến khi có kết quả.
        </p>
      </UiStateNotice>
    );
  }

  const awaitingSource =
    checkpoint.positionId !== null &&
    checkpoint.jdSaved &&
    !checkpoint.sourceSaved;
  const statusText = partialQuickCreateStatus(checkpoint);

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
            ? `${statusText} Mở lại để kiểm tra quyền sử dụng JD rồi thử lại.`
            : `${statusText ? `${statusText} ` : ""}Mở Tạo vị trí và gửi lại đúng nội dung cũ để tránh tạo trùng.`}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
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
          {statusText} Tiếp tục để hoàn tất.
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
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
          ? "Tải lại và kiểm tra trạng thái trước khi khôi phục."
          : "Bấm “Tải lại” để xem bản mới, rồi “Áp dụng lại” nếu muốn giữ phần đang sửa."}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={onRefresh}
        >
          Tải lại
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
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
  const action = companyArchived
    ? positionArchived
      ? "Khôi phục công ty trước rồi bấm “Khôi phục vị trí”."
      : "Khôi phục công ty trước để tiếp tục."
    : "Bấm “Khôi phục vị trí” để tiếp tục.";
  const body = `Không sàng lọc hay xem hồ sơ được. ${action}`;
  return (
    <UiStateNotice kind="info" live={false} className="my-0" title={title}>
      <p className="m-0 text-sm text-muted-foreground">{body}</p>
    </UiStateNotice>
  );
}
