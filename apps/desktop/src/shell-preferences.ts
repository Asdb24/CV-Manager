import type { StaffRoute } from "@cv/ui";

export const SIDEBAR_COLLAPSED_STORAGE_KEY = "cv-manager-sidebar-collapsed";
export const GUIDE_CLOSED_STORAGE_KEY = "cv-manager-guide-closed";

function browserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadFlag(
  key: string,
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  const target = storage === undefined ? browserStorage() : storage;
  if (!target) return false;
  try {
    return target.getItem(key) === "true";
  } catch {
    return false;
  }
}

export function saveFlag(
  key: string,
  on: boolean,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const target = storage === undefined ? browserStorage() : storage;
  if (!target) return;
  try {
    target.setItem(key, on ? "true" : "false");
  } catch {
    // Restricted storage contexts keep the choice in memory only.
  }
}

export function loadSidebarCollapsed(
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  return loadFlag(SIDEBAR_COLLAPSED_STORAGE_KEY, storage);
}

export function saveSidebarCollapsed(
  collapsed: boolean,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  saveFlag(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed, storage);
}

/**
 * Review detail screens auto-collapse the sidebar for PDF + rubric width
 * without overwriting the user's saved collapsed preference.
 */
export function resolveEffectiveSidebarCollapsed(
  savedCollapsed: boolean,
  isReviewDetail: boolean,
  reviewOverride: boolean | null = null,
): boolean {
  if (isReviewDetail) return reviewOverride ?? true;
  return savedCollapsed;
}

export function buildBreadcrumbTrail(args: {
  page: StaffRoute;
  hasReviewDetail: boolean;
  hasCandidateDetail: boolean;
  hasScreeningRun: boolean;
  labels: Readonly<Record<StaffRoute, string>>;
}): readonly string[] {
  const { page, hasReviewDetail, hasCandidateDetail, hasScreeningRun, labels } =
    args;
  if (page === "review" && hasReviewDetail) {
    return [labels.review, "Chi tiết hồ sơ"];
  }
  if (page === "profile" && hasCandidateDetail) {
    return [labels.candidates, labels.profile];
  }
  if (page === "screening" && hasScreeningRun) {
    return [labels.positions, labels.screening];
  }
  return [labels[page]];
}
