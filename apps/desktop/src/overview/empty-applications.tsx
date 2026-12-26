import { Button } from "@cv/ui/components/ui/button";

export const UNREAD_APPLICATIONS_MESSAGE =
  "Chưa đọc được danh sách hồ sơ. Kiểm tra kết nối rồi thử lại.";

/** Shared empty state when no live-consent applications are visible. */
export function EmptyApplicationsNotice({
  lockedByConsent,
  onOpenCandidates,
  onOpenPositions,
}: {
  lockedByConsent: number;
  onOpenCandidates: () => void;
  onOpenPositions: () => void;
}) {
  if (lockedByConsent > 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-muted/45 px-4 py-5">
        <p className="m-0 text-sm text-muted-foreground">
          {String(lockedByConsent)} hồ sơ đang khóa vì đồng ý đã hết hạn. Mở Ứng
          viên để gia hạn.
        </p>
        <Button variant="outline" size="sm" onClick={onOpenCandidates}>
          Mở Ứng viên
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-muted/45 px-4 py-5">
      <p className="m-0 text-sm text-muted-foreground">
        Chưa có CV nào để chấm. Mở một vị trí rồi bấm Nạp CV.
      </p>
      <Button variant="outline" size="sm" onClick={onOpenPositions}>
        Mở vị trí tuyển dụng
      </Button>
    </div>
  );
}
