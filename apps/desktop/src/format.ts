const calendarDate = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const localTimestamp = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZoneName: "shortOffset",
});

/** Display only: calendar dates keep their day; source values are never changed. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "Chưa ghi nhận";
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return "Chưa xác định";
  const parsed = new Date(`${value}T00:00:00Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  )
    return "Chưa xác định";
  return calendarDate.format(parsed);
}

export function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "Chưa ghi nhận";
  if (
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(
      value,
    ) ||
    formatDate(value.slice(0, 10)) === "Chưa xác định"
  )
    return "Chưa xác định";
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? localTimestamp.format(parsed)
    : "Chưa xác định";
}

export function staffRoleLabel(value: string): string {
  if (value === "admin") return "Quản trị viên";
  if (value === "recruiter") return "Nhân viên tuyển dụng";
  return "Vai trò chưa xác định";
}

/** Privacy-policy ownership labels do not describe staff session authority. */
export function policyOwnerRoleLabel(value: string): string {
  if (value === "workspace-admin") return "Quản trị viên không gian làm việc";
  if (value === "agency-admin") return "Quản trị viên đơn vị tuyển dụng";
  return "Vai trò chính sách chưa xác định";
}

export function candidateHistoryReason(action: string, reason: string): string {
  // Both immutable candidate write contracts assign this exact code on create;
  // correction and lifecycle reasons are human text and must remain verbatim.
  return action === "create" && reason === "staff_entry"
    ? "Nhân viên tạo hồ sơ."
    : reason;
}
