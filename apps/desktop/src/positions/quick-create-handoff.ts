import type { PositionTab } from "./use-position-tab";

export const QUICK_POSITION_HANDOFF_TTL_MS = 15_000;

export type PermissionCollection = readonly string[] | ReadonlySet<string>;

/**
 * Thrown by a transport when the server returned a structured API error
 * message that may be shown to staff directly.
 */
export class QuickCreateApiError extends Error {
  readonly record: { message: string };

  constructor(message: string) {
    super(message);
    this.record = { message };
  }
}

/**
 * Thrown by a transport when the step's target was archived, removed or changed
 * since it was created, so the same request with the same key keeps failing.
 */
export class QuickCreateStaleError extends QuickCreateApiError {}

const STALE_CONFLICT_CODES = new Set([
  "POSITION_REVISION_CONFLICT",
  "JD_LINEAGE_CONFLICT",
  "SOURCE_LINEAGE_CONFLICT",
  "POSITION_ARCHIVED",
  "POSITION_PARENT_ARCHIVED",
]);

/** A 404, or a 409 that names an archived or changed position, cannot be retried as is. */
export function isQuickCreateStaleFailure(
  status: number,
  error: unknown,
): boolean {
  if (status === 404 || status === 410) return true;
  if (status !== 409 || typeof error !== "object" || error === null)
    return false;
  const record =
    "record" in error &&
    typeof (error as { record?: unknown }).record === "object" &&
    (error as { record?: unknown }).record !== null
      ? (error as { record: object }).record
      : error;
  const code = (record as { code?: unknown }).code;
  return typeof code === "string" && STALE_CONFLICT_CODES.has(code);
}

export function readQuickCreateErrorMessage(
  error: unknown,
  fallback: string,
): string {
  if (typeof error === "object" && error !== null && "record" in error) {
    const record = (error as { record?: unknown }).record;
    if (
      typeof record === "object" &&
      record !== null &&
      "message" in record &&
      typeof (record as { message?: unknown }).message === "string"
    ) {
      const recordMessage = (record as { message: string }).message.trim();
      if (recordMessage !== "") return recordMessage;
    }
  }
  return fallback;
}

export type QuickPositionHandoff = {
  authority: string;
  companyId: string;
  positionId: string;
  message: string;
  tab?: PositionTab | undefined;
  createdAtMs?: number | undefined;
};

type StoredQuickPositionHandoff = QuickPositionHandoff & {
  createdAtMs: number;
};

let pendingHandoff: StoredQuickPositionHandoff | null = null;

function hasPermission(
  permissions: PermissionCollection,
  permission: string,
): boolean {
  return "has" in permissions
    ? permissions.has(permission)
    : permissions.includes(permission);
}

/**
 * Opening the quick position dialog requires `position.write` (never admin-only).
 */
export function canOpenQuickPosition(
  permissions: PermissionCollection,
): boolean {
  return hasPermission(permissions, "position.write");
}

/**
 * Creating a new company inline inside the quick position dialog requires both
 * `position.write` and `company.write`.
 */
export function canCreateCompanyInQuickPosition(
  permissions: PermissionCollection,
): boolean {
  return (
    hasPermission(permissions, "position.write") &&
    hasPermission(permissions, "company.write")
  );
}

/**
 * Stores a one-shot in-memory handoff for cross-company navigation after
 * quick position creation (never persisted to localStorage or sessionStorage).
 * Scoped to the active session authority and expires after
 * `QUICK_POSITION_HANDOFF_TTL_MS`.
 */
export function saveQuickPositionHandoff(
  handoff: QuickPositionHandoff,
  nowMs = Date.now(),
): void {
  const authority = handoff.authority.trim();
  const companyId = handoff.companyId.trim();
  const positionId = handoff.positionId.trim();
  if (authority === "" || companyId === "" || positionId === "") {
    return;
  }
  const createdAtMs =
    typeof handoff.createdAtMs === "number" &&
    Number.isFinite(handoff.createdAtMs)
      ? handoff.createdAtMs
      : nowMs;
  pendingHandoff = {
    authority,
    companyId,
    positionId,
    message: handoff.message,
    ...(handoff.tab !== undefined ? { tab: handoff.tab } : {}),
    createdAtMs,
  };
}

/**
 * Consumes and clears the pending in-memory handoff if it is still within TTL
 * and matches both `authority` and `companyId`. Clears any expired or
 * different-authority handoff so stale/cross-session state never leaks.
 */
export function consumeQuickPositionHandoff(
  authority: string | null,
  companyId: string,
  nowMs = Date.now(),
): QuickPositionHandoff | null {
  if (pendingHandoff === null) {
    return null;
  }
  if (
    nowMs < pendingHandoff.createdAtMs ||
    nowMs - pendingHandoff.createdAtMs > QUICK_POSITION_HANDOFF_TTL_MS
  ) {
    pendingHandoff = null;
    return null;
  }
  const normalizedAuthority = authority?.trim() ?? "";
  if (
    normalizedAuthority === "" ||
    pendingHandoff.authority !== normalizedAuthority
  ) {
    pendingHandoff = null;
    return null;
  }
  const normalizedCompanyId = companyId.trim();
  if (pendingHandoff.companyId !== normalizedCompanyId) {
    return null;
  }
  const matched = pendingHandoff;
  pendingHandoff = null;
  return matched;
}

/**
 * Clears any pending in-memory quick-position handoff.
 */
export function clearQuickPositionHandoff(): void {
  pendingHandoff = null;
}
