import type { JD, Position } from "@cv/api-client/position";

export type PositionReadiness = Pick<
  Position["readiness"],
  "authored_requirements" | "rubric_id"
>;

export type PositionNextStep = {
  tab: "description" | "criteria";
  missing: string[];
  action: string;
};

/** What an active position still needs before it can accept CVs, or null when ready. */
export function positionNextStep(
  readiness: PositionReadiness,
): PositionNextStep | null {
  const missing: string[] = [];
  if (readiness.authored_requirements !== "approved") {
    missing.push("mô tả công việc đã duyệt");
  }
  if (!readiness.rubric_id) {
    missing.push("bộ tiêu chí đã duyệt");
  }
  if (missing.length === 0) return null;
  if (readiness.authored_requirements !== "approved") {
    return {
      tab: "description",
      missing,
      action: "Duyệt mô tả công việc",
    };
  }
  return {
    tab: "criteria",
    missing,
    action: "Soạn bộ tiêu chí",
  };
}

/** Why an active position cannot yet accept applications or batch screening, or null when ready. */
export function positionReadinessReason(
  readiness: PositionReadiness,
): string | null {
  const next = positionNextStep(readiness);
  if (next === null) return null;
  return next.tab === "description"
    ? "Vị trí chưa có mô tả công việc được duyệt. Mở thẻ Mô tả để lưu và duyệt."
    : "Vị trí chưa có bộ tiêu chí được duyệt cho mô tả công việc hiện hành. Mở thẻ Tiêu chí để duyệt.";
}

/** True when an active position has an approved JD and an approved rubric for that JD. */
export function readyForApplications(
  position: Pick<Position, "readiness">,
): boolean {
  return positionNextStep(position.readiness) === null;
}

/** What decides whether a position takes CVs. Lists across companies also say whether the
 * company is archived; a position read under one company leaves that to the company itself. */
export type PositionStanding = Pick<Position, "archived_at" | "readiness"> & {
  company_archived_at?: string | null;
};

/** Single status badge shared by position headers, position lists, and company position lists. */
export function positionStatusBadge(position: PositionStanding): {
  label: string;
  variant: "secondary" | "success" | "warning";
} {
  if (position.archived_at !== null) {
    return { label: "Đã lưu trữ", variant: "secondary" };
  }
  if (position.company_archived_at) {
    return { label: "Công ty đã lưu trữ", variant: "secondary" };
  }
  if (positionReadinessReason(position.readiness) === null) {
    return { label: "Nhận được CV", variant: "success" };
  }
  return { label: "Chưa nhận được CV", variant: "warning" };
}

/** How a saved JD or rubric version is named to staff. */
export function authoredStatusLabel(status: JD["status"]): string {
  if (status === "approved") return "Đã duyệt";
  if (status === "draft") return "Bản nháp";
  return "Chưa ghi nhận trạng thái";
}
