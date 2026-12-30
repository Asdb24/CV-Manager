import type { AppShellContentWidth, StaffRoute } from "@cv/ui";

export const SIDEBAR_PINNED_STORAGE_KEY = "cv-manager-sidebar-pinned";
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

export function loadSidebarPinned(
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  return loadFlag(SIDEBAR_PINNED_STORAGE_KEY, storage);
}

export function saveSidebarPinned(
  pinned: boolean,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  saveFlag(SIDEBAR_PINNED_STORAGE_KEY, pinned, storage);
}

/** Dense workspace views span the full window width; every other route keeps the 1440px cap. */
export function resolveContentWidth(args: {
  page: StaffRoute;
  hasReviewDetail: boolean;
  hasScreeningRun: boolean;
}): AppShellContentWidth {
  if (
    (args.page === "screening" && args.hasScreeningRun) ||
    (args.page === "review" && args.hasReviewDetail)
  ) {
    return "full";
  }
  return "standard";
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
