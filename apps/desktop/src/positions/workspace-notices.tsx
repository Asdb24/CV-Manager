import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import type { QuickCreateCheckpoint } from "./quick-create-flow";
import type { DeferredQuickNotice } from "./workspace-store";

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
    <UiStateNotice kind="success" className="my-0" title={notice.message}>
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
        title="Lần tạo vị trí nhanh trước vẫn đang chờ máy chủ trả lời"
      >
        <p className="m-0 text-sm text-muted-foreground">
          Kết quả sẽ hiện ở đây khi có. Nút Tạo vị trí nhanh tạm khóa đến lúc đó
          để không tạo trùng.
        </p>
      </UiStateNotice>
    );
  }

  if (quickRunFailure !== null) {
    return (
      <UiStateNotice
        kind="error"
        className="my-0"
        title="Lần tạo vị trí nhanh trước chưa xong"
      >
        <p className="m-0 text-sm text-muted-foreground">{quickRunFailure}</p>
        <p className="mt-1 mb-0 text-sm text-muted-foreground">
          {checkpoint.positionId !== null
            ? "Vị trí đã được tạo nhưng mô tả công việc chưa lưu. "
            : checkpoint.companyId !== null
              ? "Công ty đã được tạo nhưng vị trí chưa được tạo. "
              : ""}
          Nội dung đã gửi vẫn được giữ. Để thử lại, mở Tạo vị trí nhanh và gửi
          đúng nội dung đó: máy chủ có thể đã nhận lần trước, sửa nội dung có
          thể tạo trùng.
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            aria-disabled={busy || uncertain || undefined}
            onClick={onOpenQuickCreate}
          >
            Thử lại tạo vị trí nhanh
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
        title="Đang giữ tiến trình tạo vị trí nhanh"
      >
        <p className="m-0 text-sm text-muted-foreground">
          {checkpoint.positionId !== null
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
            Tiếp tục tạo vị trí nhanh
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
        title="Đã bỏ tiến trình tạo vị trí nhanh"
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
  reapplyBlocked,
  onRefresh,
  onReapply,
}: {
  restoreConflict: boolean;
  busy: boolean;
  loading: boolean;
  reapplyBlocked: boolean;
  onRefresh: () => void;
  onReapply: () => void;
}) {
  return (
    <UiStateNotice kind="conflict" className="my-0" title="Dữ liệu đã thay đổi">
      <p className="m-0 text-sm text-muted-foreground">
        {restoreConflict
          ? "Vị trí đã thay đổi. Đọc bản mới và kiểm tra trạng thái trước khi xác nhận khôi phục."
          : "Nội dung đang sửa được giữ lại. Chọn “Đọc bản mới”, đối chiếu thay đổi rồi chọn “Áp dụng lại” nếu muốn lưu bản sửa của bạn."}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onRefresh}
        >
          Đọc bản mới
        </Button>
        <Button
          type="button"
          variant="default"
          disabled={busy || loading || reapplyBlocked}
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
