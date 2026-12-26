import type { RefObject } from "react";
import { CompanyRequestError, type Company } from "@cv/api-client/company";
import type { PositionPage } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import type { PermissionCollection } from "./quick-create-handoff";
import type {
  QuickCreateCheckpoint,
  QuickCreateConstraints,
  QuickCreateField,
  QuickCreateInput,
  QuickCreateStep,
} from "./quick-create-validation";

export const COMPANY_SEARCH_DEBOUNCE_MS = 250;

export const SAVED_COMPANY_UNAVAILABLE_TITLE =
  "Công ty đã chọn trước đó không còn khả dụng";

// What to do next depends on the mode: choose again, or go on with the new
// company (the dialog switches to it when no active company is left).
const SAVED_COMPANY_UNAVAILABLE_ACTION = {
  existing: "Chọn công ty khác.",
  new: "Vị trí sẽ thuộc công ty mới.",
} as const;

export const SAVED_COMPANY_UNAVAILABLE_HINT = {
  existing: `Công ty đã lưu trữ hoặc hết quyền xem. ${SAVED_COMPANY_UNAVAILABLE_ACTION.existing}`,
  new: `Công ty đã lưu trữ hoặc hết quyền xem. ${SAVED_COMPANY_UNAVAILABLE_ACTION.new}`,
} as const;

export const SAVED_COMPANY_UNAVAILABLE_ANNOUNCEMENT = {
  existing: `${SAVED_COMPANY_UNAVAILABLE_TITLE}. ${SAVED_COMPANY_UNAVAILABLE_ACTION.existing}`,
  new: `${SAVED_COMPANY_UNAVAILABLE_TITLE}. ${SAVED_COMPANY_UNAVAILABLE_ACTION.new}`,
} as const;

/** What the status line reads about the company list. A failed list and its retry are
 * read in both modes: the retry is offered while a new company is typed too. */
export function companyListAnnouncement({
  mode,
  loading,
  loadingMore,
  error,
  savedCompanyGone,
  listOpen,
  search,
  count,
  nextAfter,
}: {
  mode: "existing" | "new";
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  savedCompanyGone: boolean;
  listOpen: boolean;
  search: string;
  count: number;
  nextAfter: string | null;
}): string {
  if (loading) return "Đang tải danh sách công ty...";
  if (loadingMore) return "Đang tải thêm danh sách công ty...";
  if (error !== null) return error;
  if (savedCompanyGone) return SAVED_COMPANY_UNAVAILABLE_ANNOUNCEMENT[mode];
  const searched = search.trim() !== "";
  if (mode === "new" || (!listOpen && !searched)) return "";
  if (count === 0) {
    return searched ? "Không tìm thấy công ty nào." : "Không có công ty nào.";
  }
  const suffix = nextAfter !== null ? ", còn thêm kết quả." : ".";
  return searched
    ? `Tìm thấy ${String(count)} công ty${suffix}`
    : `Có ${String(count)} công ty${suffix}`;
}

/** The company itself is gone for this user, not the connection. */
export function isCompanyUnavailable(error: unknown): boolean {
  return (
    error instanceof CompanyRequestError &&
    (error.status === 403 || error.status === 404 || error.status === 410)
  );
}

export function deduplicateActiveCompanies(
  items: readonly Company[],
): Company[] {
  const seen = new Set<string>();
  const result: Company[] = [];
  for (const item of items) {
    if (item.archived_at !== null || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

export type QuickPositionCompanyOption = {
  id: string;
  name: string;
};

/**
 * Carried onto the opened position when steps 1–3 succeeded (position + approved
 * JD exist) and only step 4 (writing the JD as an approved source) failed.
 */
export type QuickPositionSourceFailure = {
  message: string;
  checkpoint: QuickCreateCheckpoint;
  input: QuickCreateInput;
};

export type QuickPositionCreated = {
  companyId: string;
  companyName: string;
  positionId: string;
  jdId: string | null;
  sourceId: string | null;
  hasJd: boolean;
  sourceSaved: boolean;
  sourceFailure?: QuickPositionSourceFailure | null | undefined;
};

export type QuickPositionDraft = {
  companyMode: "existing" | "new";
  existingCompanyId: string;
  newCompanyName: string;
  newCompanyLocation: string;
  title: string;
  jdContent: string;
  jdSource: string;
  jdUsageRight: string;
  referenceDate: string;
};

/** The dialog's progress: step keys, created ids and the typed text. */
export type QuickPositionProgress = {
  checkpoint: QuickCreateCheckpoint;
  draft: QuickPositionDraft | null;
};

/**
 * Where a run's progress outlives the dialog. A run keeps going when the
 * dialog leaves while it waits (the browser's Back, a link): each finished step
 * and the end are written here rather than into the closed dialog, so coming
 * back never sends a finished step again with another payload.
 */
export type QuickPositionProgressStore = {
  /** Keeps the progress (null forgets it: the position exists). */
  keep: (progress: QuickPositionProgress | null) => void;
  /** Marks a run in flight until it settles, with what it created if anything. */
  track: (settled: Promise<QuickPositionCreated | null>) => void;
  /** The run created the position after its dialog had left. */
  createdAway: (created: QuickPositionCreated) => void;
  /** The run stopped on an error after its dialog had left: the reason. */
  failedAway: (message: string) => void;
  /**
   * The dialog left while its run still waited for the server (the screen
   * stayed: rights rechecked, the dialog removed from outside).
   */
  leftRunning: () => void;
};

export type QuickPositionError = {
  step: QuickCreateStep;
  field?: QuickCreateField | undefined;
  message: string;
  stale?: boolean | undefined;
};

export type QuickPositionDialogProps = {
  open: boolean;
  session: MemorySessionState;
  permissions: PermissionCollection;
  defaultCompanyId?: string | null | undefined;
  /**
   * When opened from a specific company page, starts as one row
   * ("Công ty: {name}" + "Đổi") instead of an expanded picker.
   */
  defaultCompany?: QuickPositionCompanyOption | null | undefined;
  constraints?: PositionPage["constraints"] | null | undefined;
  checkpoint?: QuickCreateCheckpoint | undefined;
  onCheckpointChange?:
    ((checkpoint: QuickCreateCheckpoint) => void) | undefined;
  draft?: QuickPositionDraft | null | undefined;
  onDraftChange?: ((draft: QuickPositionDraft | null) => void) | undefined;
  onOpenChange: (open: boolean) => void;
  onPartialClose?: ((checkpoint: QuickCreateCheckpoint) => void) | undefined;
  onOpenCreatedCompany?: ((companyId: string) => void) | undefined;
  onCreated: (result: QuickPositionCreated) => void;
  progressStore?: QuickPositionProgressStore | undefined;
  /**
   * Where focus goes on close when the control that opened the dialog has left
   * the page (for example a notice that the dialog's own reset removed).
   */
  returnFocusFallback?: (() => HTMLElement | null) | undefined;
};

export type QuickPositionFormContentProps = {
  titleId?: string | undefined;
  descriptionId?: string | undefined;
  canCreateCompany: boolean;
  companies: readonly Company[];
  companiesLoading?: boolean | undefined;
  companyListStale: boolean;
  companiesError?: string | null | undefined;
  companySearch?: string | undefined;
  searchHasNoMatches: boolean;
  companiesNextAfter?: string | null | undefined;
  loadingMoreCompanies?: boolean | undefined;
  loadMoreError?: string | null | undefined;
  /**
   * The company a kept draft had chosen is archived or no longer readable: it
   * is not swapped for another, the user chooses again.
   */
  savedCompanyUnavailable?: boolean | undefined;
  defaultCompanyId?: string | null | undefined;
  defaultCompany?: QuickPositionCompanyOption | null | undefined;
  compactCompanyMode: boolean;
  companyListOpen?: boolean | undefined;
  selectedCompanyName: string;
  companyMode: "existing" | "new";
  existingCompanyId: string;
  newCompanyName: string;
  newCompanyLocation: string;
  title: string;
  jdContent: string;
  jdSource: string;
  jdUsageRight: string;
  referenceDate: string;
  checkpoint: QuickCreateCheckpoint;
  pending?: boolean | undefined;
  error?: QuickPositionError | null | undefined;
  advancedOpen?: boolean | undefined;
  closeConfirmVisible?: boolean | undefined;
  statusAnnouncement: string;
  constraints?: QuickCreateConstraints | undefined;
  companyInputRef?: RefObject<HTMLInputElement | null> | undefined;
  newCompanyNameRef?: RefObject<HTMLInputElement | null> | undefined;
  newCompanyLocationRef?: RefObject<HTMLInputElement | null> | undefined;
  positionTitleRef?: RefObject<HTMLInputElement | null> | undefined;
  jdContentRef?: RefObject<HTMLTextAreaElement | null> | undefined;
  jdSourceRef?: RefObject<HTMLInputElement | null> | undefined;
  jdUsageRightRef?: RefObject<HTMLInputElement | null> | undefined;
  referenceDateRef?: RefObject<HTMLInputElement | null> | undefined;
  advancedDetailsRef?: RefObject<HTMLDetailsElement | null> | undefined;
  submitButtonRef?: RefObject<HTMLButtonElement | null> | undefined;
  errorSummaryRef?: RefObject<HTMLDivElement | null> | undefined;
  closeConfirmRef?: RefObject<HTMLDivElement | null> | undefined;
  titleRef?: RefObject<HTMLHeadingElement | null> | undefined;
  onSubmit?: (() => void) | undefined;
  onRequestClose?: (() => void) | undefined;
  onConfirmPartialClose?: (() => void) | undefined;
  onCancelPartialClose?: (() => void) | undefined;
  onResetDraft?: (() => void) | undefined;
  onOpenCreatedCompany?: ((companyId: string) => void) | undefined;
  onOpenCreatedPosition?: (() => void) | undefined;
  onStartChangeCompany?: (() => void) | undefined;
  onCompanyListOpenChange?: ((open: boolean) => void) | undefined;
  onCompanySearchChange?: ((value: string) => void) | undefined;
  onClearCompanySearch?: (() => void) | undefined;
  onLoadMoreCompanies?: (() => void) | undefined;
  onRetryCompanies?: (() => void) | undefined;
  onUseDefaultCompany?: (() => void) | undefined;
  onCompanyModeChange?: ((mode: "existing" | "new") => void) | undefined;
  onExistingCompanyIdChange?: ((value: string) => void) | undefined;
  onNewCompanyNameChange?: ((value: string) => void) | undefined;
  onNewCompanyLocationChange?: ((value: string) => void) | undefined;
  onTitleChange?: ((value: string) => void) | undefined;
  onJdContentChange?: ((value: string) => void) | undefined;
  onJdSourceChange?: ((value: string) => void) | undefined;
  onJdUsageRightChange?: ((value: string) => void) | undefined;
  onReferenceDateChange?: ((value: string) => void) | undefined;
  onAdvancedOpenChange?: ((open: boolean) => void) | undefined;
};
