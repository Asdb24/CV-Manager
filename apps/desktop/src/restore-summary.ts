import type { components } from "../../../packages/api-client/src/generated/staff";

export function describeRestore(
  summary: components["schemas"]["RestoreSummary"],
  currentlyArchived: boolean,
): string {
  const count = summary.archived_related_ids.length.toLocaleString("vi-VN");
  const related =
    summary.archived_related_kind === "position" ? "vị trí" : "hồ sơ ứng tuyển";
  const remaining = summary.archived_related_has_more
    ? `Ít nhất ${count} ${related} liên quan vẫn đang lưu trữ trong phạm vi được phép xem.`
    : `Kết quả máy chủ ghi nhận ${count} ${related} liên quan còn lưu trữ trong phạm vi được phép xem.`;
  return [
    `Đã ghi nhận khôi phục ở phiên bản ${summary.restored_revision.toLocaleString("vi-VN")}.`,
    currentlyArchived
      ? "Bản ghi hiện đã được lưu trữ lại."
      : "Bản ghi hiện đang hoạt động.",
    "Lịch sử được giữ lại.",
    remaining,
    "Khi gửi lại cùng thao tác, máy chủ trả về mốc khôi phục ban đầu cùng trạng thái hiện tại.",
  ].join(" ");
}
