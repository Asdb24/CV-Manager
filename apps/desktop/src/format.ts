import type { AiJobState, AssessmentRecord } from "@cv/api-client/assessment";
import type { BadgeProps } from "@cv/ui/components/ui/badge";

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

const pad = (value: number, size = 2) =>
  String(Math.abs(value)).padStart(size, "0");

/** `datetime-local` input value ("YYYY-MM-DDTHH:mm:ss") of an ISO timestamp. */
export function localDateTimeOf(value: string | null | undefined): string {
  if (!value || formatTimestamp(value) === "Chưa xác định") return "";
  const parsed = new Date(value);
  return `${pad(parsed.getFullYear(), 4)}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}`;
}

/** Today on this machine's calendar as YYYY-MM-DD, the form formatDate reads. */
export function localDateOf(at: Date): string {
  return `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Local calendar date and HH:mm, e.g. "24/12/2026 14:05". */
export function formatLocalMinute(at: Date): string {
  if (!Number.isFinite(at.getTime())) return "Chưa xác định";
  const time = localDateTimeOf(at.toISOString()).slice(11, 16);
  return time ? `${formatDate(localDateOf(at))} ${time}` : "Chưa xác định";
}

export const CONSENT_WARNING_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Remaining consent time at `now` (epoch ms), rounded down to whole days.
 * Returns null once expired or when either timestamp is invalid.
 */
export function consentLeft(
  expiresAt: string,
  now: number,
): { text: string; ending: boolean } | null {
  if (
    /^\d{4}-\d{2}-\d{2}/u.test(expiresAt) &&
    formatDate(expiresAt.slice(0, 10)) === "Chưa xác định"
  ) {
    return null;
  }
  const end = Date.parse(expiresAt);
  if (!Number.isFinite(end) || !Number.isFinite(now)) return null;
  const remaining = end - now;
  if (remaining <= 0) return null;
  const days = Math.floor(remaining / DAY_MS);
  return {
    text: days >= 1 ? `còn ${String(days)} ngày` : "còn chưa đến 1 ngày",
    ending: remaining <= CONSENT_WARNING_DAYS * DAY_MS,
  };
}

/**
 * Wire value for a `datetime-local` input: the same local wall time with its
 * explicit offset, e.g. 2027-01-31T17:00:00+07:00. Empty when invalid.
 */
export function zonedTimestampOf(local: string): string {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/u.exec(
      local,
    );
  if (!match || formatDate(local.slice(0, 10)) === "Chưa xác định") return "";
  const [year, month, day, hour, minute] = match.slice(1, 6).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const second = Number(match[6] ?? "0");
  const offset = -new Date(
    year,
    month - 1,
    day,
    hour,
    minute,
    second,
  ).getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  return `${local.slice(0, 16)}:${pad(second)}${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
}

export function staffRoleLabel(value: string): string {
  if (value === "admin") return "Quản trị viên";
  if (value === "recruiter") return "Nhân viên tuyển dụng";
  return "Vai trò chưa xác định";
}

/** Hiring recommendation labels shared by rubric policies and assessments. */
export function recommendationLabel(value: string): string {
  if (value === "tot") return "Tuyển";
  if (value === "xem_xet") return "Xem xét";
  if (value === "loai") return "Loại";
  if (value === "pending") return "Chờ bổ sung";
  return "Chưa xác định";
}

export type Recommendation = AssessmentRecord["recommendation"];
export type BadgeVariant = NonNullable<BadgeProps["variant"]>;

export const RECOMMENDATION_VARIANT: Record<Recommendation, BadgeVariant> = {
  tot: "success",
  xem_xet: "accent",
  loai: "destructive",
  pending: "warning",
};

export const AI_JOB_STATE_LABELS: Record<AiJobState, string> = {
  queued: "AI đang chờ",
  running: "AI đang chạy",
  completed: "Có đề xuất AI",
  failed: "AI lỗi",
};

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

/**
 * Single-paragraph staff text (reasons, source notes): collapses any run of
 * whitespace (including line breaks and tabs) into one space and trims both ends.
 */
export function normalizeParagraph(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

/** Characters the server will count: those of the normalized text. */
export function paragraphLength(value: string): number {
  return Array.from(normalizeParagraph(value)).length;
}

/** A label inside a sentence: only its first letter changes, so "Tải CV lên" keeps "CV". */
export function midSentence(label: string): string {
  return label.charAt(0).toLocaleLowerCase("vi") + label.slice(1);
}
