import type { components } from "../../../packages/api-client/src/generated/staff";

export function describeRestore(
  summary: components["schemas"]["RestoreSummary"],
  currentlyArchived: boolean,
): string {
  const lead = currentlyArchived
    ? "Đã khôi phục, nhưng sau đó mục này lại được lưu trữ."
    : "Đã đưa lại vào danh sách.";
  if (summary.archived_related_ids.length === 0) return lead;
  const count = summary.archived_related_ids.length.toLocaleString("vi-VN");
  const related =
    summary.archived_related_kind === "position" ? "vị trí" : "hồ sơ ứng tuyển";
  const prefix = summary.archived_related_has_more ? "Còn ít nhất" : "Còn";
  return `${lead} ${prefix} ${count} ${related} đang lưu trữ, khôi phục riêng nếu cần.`;
}
