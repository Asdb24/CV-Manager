import type { Position } from "@cv/api-client/position";

export type PositionReadiness = Pick<
  Position["readiness"],
  "authored_requirements" | "rubric_id"
>;

/** Why an active position cannot yet accept applications or batch screening, or null when ready. */
export function positionReadinessReason(
  readiness: PositionReadiness,
): string | null {
  if (readiness.authored_requirements !== "approved") {
    return "Vị trí chưa có mô tả công việc được duyệt. Mở thẻ Mô tả để lưu và duyệt.";
  }
  if (!readiness.rubric_id) {
    return "Vị trí chưa có bộ tiêu chí được duyệt cho mô tả công việc hiện hành. Mở thẻ Tiêu chí để duyệt.";
  }
  return null;
}

/** True when an active position has an approved JD and an approved rubric for that JD. */
export function readyForApplications(
  position: Pick<Position, "readiness">,
): boolean {
  return positionReadinessReason(position.readiness) === null;
}
