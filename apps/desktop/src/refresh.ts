import type { ClientConfiguration } from "@cv/api-client/configuration";

/** How often a screen reads its data again; `session_recheck_ms` is for session checks. */
export const DATA_REFRESH_MS = 30_000;

/**
 * Every configuration is synthetic-only: settings.py refuses any other data class
 * (REAL_ONBOARDING_NOT_APPROVED_IN_FOUNDATION). So every build, the installed copy included,
 * asks staff to attest that a record is synthetic.
 */
// Widened: the attestation code stays in place for a later configuration that allows real data.
export const SYNTHETIC_ONLY = true as boolean;

/** Developer-only surfaces (the design preview, the trial label) of development and test. */
export function developmentProfile(
  configuration: Pick<ClientConfiguration, "profile">,
): boolean {
  return (
    configuration.profile === "development" || configuration.profile === "test"
  );
}

/**
 * True when a failed background read means the current authority is gone:
 * 401 (dead session), 403 (permission withdrawn) or a changed authority.
 * Anything else (offline, 429, 5xx) is a retryable outage that must not
 * discard what the user is editing.
 */
export function authorityLost(error: unknown): boolean {
  if (
    error instanceof DOMException &&
    error.name === "AbortError" &&
    error.message === "AUTHORITY_CHANGED"
  )
    return true;
  const status =
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
      ? error.status
      : 0;
  return status === 401 || status === 403;
}

export const staleRefreshNotice =
  "Chưa làm mới được dữ liệu. Đang hiển thị lần tải gần nhất, bản nháp vẫn được giữ. Ứng dụng sẽ thử lại tự động.";

export const accessCheckFailedNotice = "Chưa kiểm tra được quyền hiện tại";
