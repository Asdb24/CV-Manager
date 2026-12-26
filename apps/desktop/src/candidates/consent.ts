import { localDateTimeOf, zonedTimestampOf } from "../format";
import type { Candidate } from "./client";

export const consentLabels: Record<Candidate["consent_status"], string> = {
  active: "Đang có hiệu lực",
  expired: "Đã hết hạn",
  withdrawn: "Đã rút lại",
};

export type ConsentState = Pick<
  Candidate,
  "consent_status" | "consent_expires_at"
>;

export const CONSENT_EXPIRED_NOTICE =
  "Đồng ý của ứng viên đã hết hạn. Gia hạn đồng ý trong hồ sơ ứng viên để mở lại CV, ứng tuyển và điểm chấm.";

export function contactText(
  value: string | null,
  consentStatus: Candidate["consent_status"],
  field: "email" | "phone",
): string {
  if (value !== null && value !== "") return value;
  if (consentStatus !== "active") return "Không hiển thị";
  return field === "phone" ? "Chưa có số điện thoại" : "Chưa có email";
}

export type RenewalLimits = Pick<
  Candidate,
  "consent_expires_at" | "consent_max_seconds" | "policy_pins"
>;

/** Buffer because this machine's clock may run slightly ahead of the database clock. */
const CLOCK_SKEW_BUFFER_MS = 5 * 60 * 1000;

export function latestConsentEnd(
  record: RenewalLimits,
  now = Date.now(),
): number | null {
  if (
    record.consent_max_seconds === null ||
    record.consent_max_seconds === undefined ||
    !Number.isFinite(record.consent_max_seconds) ||
    !Number.isFinite(now)
  ) {
    return null;
  }
  let limit = now + record.consent_max_seconds * 1000;
  for (const pin of record.policy_pins) {
    const pinEnd = Date.parse(pin.expires_at);
    if (Number.isFinite(pinEnd)) limit = Math.min(limit, pinEnd);
  }
  return limit;
}

export function suggestedRenewalEnd(
  record: RenewalLimits,
  now = Date.now(),
): string {
  const latest = latestConsentEnd(record, now);
  if (latest === null) return "";
  const target = latest - CLOCK_SKEW_BUFFER_MS;
  const floored = Math.floor(target / 60_000) * 60_000;
  const current = Date.parse(record.consent_expires_at);
  const floor = Number.isFinite(current) ? Math.max(now, current) : now;
  if (floored <= floor) return "";
  const local = localDateTimeOf(new Date(floored).toISOString());
  return local ? zonedTimestampOf(local) : "";
}

export function renewalEndProblem(
  record: RenewalLimits,
  value: string,
  now = Date.now(),
): string | null {
  if (value.trim() === "") return "Chọn ngày giờ hết hạn mới.";
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return "Chọn ngày giờ hết hạn mới.";
  const current = Date.parse(record.consent_expires_at);
  if ((Number.isFinite(current) && parsed <= current) || parsed <= now) {
    return "Chọn thời điểm muộn hơn hạn hiện tại.";
  }
  const latest = latestConsentEnd(record, now);
  if (latest === null || parsed > latest) {
    return "Hạn mới vượt thời hạn tối đa của chính sách.";
  }
  return null;
}
