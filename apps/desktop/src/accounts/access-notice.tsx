import { staleRefreshNotice } from "../refresh";

/** Why the buttons are locked, or why the list may be old; nothing when all is well. */
export function AccessNotice({
  blocked,
  stale,
}: {
  blocked: boolean;
  stale: boolean;
}) {
  if (!blocked && !stale) return null;
  return (
    <p
      role="status"
      className={`m-0 rounded-[var(--radius)] border px-3.5 py-2.5 text-sm font-medium text-foreground ${
        blocked
          ? "border-warning/45 bg-warning-soft"
          : "border-border bg-muted/60"
      }`}
    >
      {blocked
        ? "Chưa xác nhận được phiên. Nội dung đang nhập vẫn được giữ; các nút sẽ mở lại khi kết nối ổn định."
        : staleRefreshNotice}
    </p>
  );
}
