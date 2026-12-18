import { useEffect, useId, useRef, useState, type RefObject } from "react";
import {
  CompanyRepository,
  CompanyRequestError,
  type Company,
  type CompanyPage,
} from "@cv/api-client/company";
import type { PositionPage } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button, Field, Input, Select, StateNotice, Textarea } from "@cv/ui";
import {
  DEFAULT_JD_SOURCE,
  canCreateCompanyInQuickPosition,
  canOpenQuickPosition,
  createQuickCreateCheckpoint,
  isQuickCreateStaleFailure,
  QuickCreateStaleError,
  readQuickCreateErrorMessage,
  runQuickCreateFlow,
  type PermissionCollection,
  type QuickCreateCheckpoint,
  type QuickCreateConstraints,
  type QuickCreateField,
  type QuickCreateStep,
  type QuickCreateTransport,
} from "./quick-create-flow";

const COMPANY_SEARCH_DEBOUNCE_MS = 250;

const SAVED_COMPANY_UNAVAILABLE_TITLE =
  "Công ty đã chọn trước đó không còn khả dụng";
// What to do next depends on the mode: choose again, or go on with the new
// company (the dialog switches to it when no active company is left).
const SAVED_COMPANY_UNAVAILABLE_HINT = {
  existing:
    "Công ty này đã được lưu trữ hoặc không còn truy cập được. Hãy chọn lại công ty khách hàng trước khi tạo vị trí.",
  new: "Công ty này đã được lưu trữ hoặc không còn truy cập được. Vị trí sẽ thuộc công ty mới bạn nhập bên dưới.",
} as const;
const SAVED_COMPANY_UNAVAILABLE_ANNOUNCEMENT = {
  existing: `${SAVED_COMPANY_UNAVAILABLE_TITLE}. Hãy chọn lại công ty khách hàng.`,
  new: `${SAVED_COMPANY_UNAVAILABLE_TITLE}. Vị trí sẽ thuộc công ty mới bạn nhập.`,
} as const;

/** The company itself is gone for this user, not the connection. */
function isCompanyUnavailable(error: unknown): boolean {
  return (
    error instanceof CompanyRequestError &&
    (error.status === 403 || error.status === 404 || error.status === 410)
  );
}

const JD_STATUS_OPTIONS: readonly {
  value: "approved" | "draft";
  title: string;
  subtitle: string;
}[] = [
  {
    value: "approved",
    title: "Duyệt JD ngay",
    subtitle: "Dùng được Trợ lý AI soạn bộ tiêu chí ngay",
  },
  {
    value: "draft",
    title: "Lưu nháp JD",
    subtitle: "Lưu nháp để xem lại trước khi duyệt",
  },
];

function deduplicateActiveCompanies(items: readonly Company[]): Company[] {
  const seen = new Set<string>();
  const result: Company[] = [];
  for (const item of items) {
    if (item.archived_at !== null || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

export type QuickPositionCreated = {
  companyId: string;
  companyName: string;
  positionId: string;
  jdId: string | null;
  hasJd: boolean;
  jdStatus: "approved" | "draft" | "blank";
};

export type QuickPositionDraft = {
  companyMode: "existing" | "new";
  existingCompanyId: string;
  newCompanyName: string;
  newCompanyLocation: string;
  title: string;
  jdContent: string;
  jdSource: string;
  referenceDate: string;
  jdStatus: "approved" | "draft";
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

export type QuickPositionDialogProps = {
  open: boolean;
  session: MemorySessionState;
  permissions: PermissionCollection;
  defaultCompanyId?: string | null | undefined;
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
  titleId?: string;
  descriptionId?: string;
  canCreateCompany: boolean;
  companies: readonly Company[];
  companiesLoading?: boolean;
  companiesError?: string | null;
  companySearch?: string;
  searchHasNoMatches?: boolean;
  companiesNextAfter?: string | null;
  loadingMoreCompanies?: boolean;
  loadMoreError?: string | null;
  /**
   * The company a kept draft had chosen is archived or no longer readable: it
   * is not swapped for another, the user chooses again.
   */
  savedCompanyUnavailable?: boolean;
  defaultCompanyId?: string | null;
  companyMode: "existing" | "new";
  existingCompanyId: string;
  newCompanyName: string;
  newCompanyLocation: string;
  title: string;
  jdContent: string;
  jdSource: string;
  referenceDate: string;
  jdStatus: "approved" | "draft";
  checkpoint: QuickCreateCheckpoint;
  pending?: boolean;
  error?: {
    step: QuickCreateStep;
    field?: QuickCreateField | undefined;
    message: string;
    stale?: boolean | undefined;
  } | null;
  advancedOpen?: boolean;
  closeConfirmVisible?: boolean;
  statusAnnouncement?: string;
  constraints?: QuickCreateConstraints;
  companySelectRef?: RefObject<HTMLSelectElement | null>;
  newCompanyNameRef?: RefObject<HTMLInputElement | null>;
  newCompanyLocationRef?: RefObject<HTMLInputElement | null>;
  positionTitleRef?: RefObject<HTMLInputElement | null>;
  jdContentRef?: RefObject<HTMLTextAreaElement | null>;
  jdSourceRef?: RefObject<HTMLInputElement | null>;
  referenceDateRef?: RefObject<HTMLInputElement | null>;
  advancedDetailsRef?: RefObject<HTMLDetailsElement | null>;
  submitButtonRef?: RefObject<HTMLButtonElement | null>;
  errorSummaryRef?: RefObject<HTMLDivElement | null>;
  closeConfirmRef?: RefObject<HTMLDivElement | null>;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  onSubmit?: () => void;
  onRequestClose?: () => void;
  onConfirmPartialClose?: () => void;
  onCancelPartialClose?: () => void;
  onResetDraft?: () => void;
  onOpenCreatedCompany?: (companyId: string) => void;
  onOpenCreatedPosition?: () => void;
  onCompanySearchChange?: (value: string) => void;
  onClearCompanySearch?: () => void;
  onLoadMoreCompanies?: () => void;
  onRetryCompanies?: () => void;
  onUseDefaultCompany?: () => void;
  onCompanyModeChange?: (mode: "existing" | "new") => void;
  onExistingCompanyIdChange?: (value: string) => void;
  onNewCompanyNameChange?: (value: string) => void;
  onNewCompanyLocationChange?: (value: string) => void;
  onTitleChange?: (value: string) => void;
  onJdContentChange?: (value: string) => void;
  onJdSourceChange?: (value: string) => void;
  onReferenceDateChange?: (value: string) => void;
  onJdStatusChange?: (value: "approved" | "draft") => void;
  onAdvancedOpenChange?: (open: boolean) => void;
};

export function QuickPositionFormContent({
  titleId: titleIdProp,
  descriptionId: descriptionIdProp,
  canCreateCompany,
  companies,
  companiesLoading = false,
  companiesError = null,
  companySearch = "",
  searchHasNoMatches,
  companiesNextAfter = null,
  loadingMoreCompanies = false,
  loadMoreError = null,
  savedCompanyUnavailable = false,
  defaultCompanyId = null,
  companyMode,
  existingCompanyId,
  newCompanyName,
  newCompanyLocation,
  title,
  jdContent,
  jdSource,
  referenceDate,
  jdStatus,
  checkpoint,
  pending = false,
  error = null,
  advancedOpen = false,
  closeConfirmVisible = false,
  statusAnnouncement,
  constraints,
  companySelectRef,
  newCompanyNameRef,
  newCompanyLocationRef,
  positionTitleRef,
  jdContentRef,
  jdSourceRef,
  referenceDateRef,
  advancedDetailsRef,
  submitButtonRef,
  errorSummaryRef,
  closeConfirmRef,
  titleRef,
  onSubmit,
  onRequestClose,
  onConfirmPartialClose,
  onCancelPartialClose,
  onResetDraft,
  onOpenCreatedCompany,
  onOpenCreatedPosition,
  onCompanySearchChange,
  onClearCompanySearch,
  onLoadMoreCompanies,
  onRetryCompanies,
  onUseDefaultCompany,
  onCompanyModeChange,
  onExistingCompanyIdChange,
  onNewCompanyNameChange,
  onNewCompanyLocationChange,
  onTitleChange,
  onJdContentChange,
  onJdSourceChange,
  onReferenceDateChange,
  onJdStatusChange,
  onAdvancedOpenChange,
}: QuickPositionFormContentProps) {
  const idPrefix = useId();
  const titleId = titleIdProp ?? `${idPrefix}-dialog-title`;
  const descriptionId = descriptionIdProp ?? `${idPrefix}-dialog-description`;
  const companySearchId = `${idPrefix}-company-search`;
  const companySelectId = `${idPrefix}-company-select`;
  const newCompanyNameId = `${idPrefix}-company-name`;
  const newCompanyLocationId = `${idPrefix}-company-location`;
  const positionTitleId = `${idPrefix}-position-title`;
  const jdContentId = `${idPrefix}-jd-content`;
  const jdSourceId = `${idPrefix}-jd-source`;
  const refDateId = `${idPrefix}-ref-date`;

  const companyLocked = checkpoint.companyId !== null;
  const positionLocked = checkpoint.positionId !== null;
  const jdLocked = checkpoint.jdSaved;
  const hasPartialCreation = companyLocked || positionLocked;
  const hasJdContent = jdContent.trim() !== "";
  const effectiveCompanyMode: "existing" | "new" =
    canCreateCompany || companyLocked ? companyMode : "existing";
  const positionPartialFailure =
    companyLocked && !positionLocked && error?.step === "position";
  const jdPartialFailure = positionLocked && !jdLocked && error?.step === "jd";
  // The created position was archived, removed or changed elsewhere: the same
  // JD request keeps failing, so only opening it or starting over helps.
  const jdStale = jdPartialFailure && error.stale === true;

  const companySelectError =
    !companyLocked &&
    effectiveCompanyMode === "existing" &&
    companies.length > 0 &&
    error?.field === "existingCompany";
  const newCompanyLocationError =
    !companyLocked &&
    effectiveCompanyMode === "new" &&
    error?.field === "companyLocation";
  const newCompanyNameError =
    !companyLocked &&
    effectiveCompanyMode === "new" &&
    error?.field === "companyName";
  const positionFieldError = !positionLocked && error?.field === "title";
  const referenceDateError = !jdLocked && error?.field === "referenceDate";
  const jdSourceError = !jdLocked && error?.field === "jdSource";
  const jdContentError = !jdLocked && error?.field === "jdContent";
  const jdFieldError = referenceDateError || jdSourceError || jdContentError;

  const effectiveSearchHasNoMatches =
    searchHasNoMatches ??
    (effectiveCompanyMode === "existing" &&
      !companyLocked &&
      !companiesLoading &&
      companiesError === null &&
      companySearch.trim() !== "" &&
      companies.length === 0);

  const lockedCompanyName =
    checkpoint.companyName ??
    companies.find((item) => item.id === checkpoint.companyId)?.name ??
    (newCompanyName.trim() || "Công ty đã xác nhận");

  const canOpenCreatedCompany =
    companyLocked && !positionLocked && checkpoint.companyId !== null;
  const canOpenCreatedPosition =
    positionLocked &&
    !jdLocked &&
    checkpoint.companyId !== null &&
    checkpoint.positionId !== null;

  // Only choosing an existing company uses the list: a new company or a locked
  // company step must not wait on its loading or failure.
  const companyListNeeded =
    !companyLocked && effectiveCompanyMode === "existing";
  const savedCompanyNoticeVisible = !companyLocked && savedCompanyUnavailable;
  const submitDisabled =
    pending ||
    jdStale ||
    (companyListNeeded && (companiesLoading || companiesError !== null)) ||
    (companyListNeeded && savedCompanyUnavailable) ||
    effectiveSearchHasNoMatches ||
    (effectiveCompanyMode === "existing" &&
      !companyLocked &&
      companies.length === 0 &&
      existingCompanyId === "");

  const submitLabel = pending
    ? "Đang lưu…"
    : jdPartialFailure
      ? "Thử lại lưu JD"
      : positionPartialFailure
        ? "Thử lại tạo vị trí"
        : positionLocked && !jdLocked
          ? "Tiếp tục lưu JD"
          : companyLocked && !positionLocked
            ? "Tiếp tục tạo vị trí"
            : error !== null
              ? "Thử lại"
              : "Tạo vị trí";

  const effectiveStatusAnnouncement =
    statusAnnouncement ??
    (pending
      ? "Đang lưu thông tin vị trí..."
      : companyLocked
        ? ""
        : companiesLoading
          ? "Đang tải danh sách công ty..."
          : loadingMoreCompanies
            ? "Đang tải thêm danh sách công ty..."
            : (companiesError ??
              (savedCompanyNoticeVisible
                ? SAVED_COMPANY_UNAVAILABLE_ANNOUNCEMENT[effectiveCompanyMode]
                : "")));

  return (
    <>
      <header className="quick-position-header">
        <h2
          ref={titleRef}
          id={titleId}
          tabIndex={-1}
          className="quick-position-title quick-position-focus-heading"
        >
          Tạo vị trí nhanh
        </h2>
        <p id={descriptionId} className="quick-position-description">
          {canCreateCompany
            ? "Chọn công ty hiện có hoặc tạo công ty mới, nhập tên vị trí và mô tả công việc trong một bước."
            : "Chọn công ty hiện có, nhập tên vị trí và mô tả công việc trong một bước."}
        </p>
      </header>

      <div className="sr-only" role="status" aria-live="polite">
        {effectiveStatusAnnouncement}
      </div>

      <form
        ref={(form) => {
          if (submitButtonRef) {
            submitButtonRef.current =
              form?.querySelector<HTMLButtonElement>('button[type="submit"]') ??
              null;
          }
        }}
        className="quick-position-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || submitDisabled) return;
          onSubmit?.();
        }}
      >
        <fieldset className="quick-position-section">
          <legend>Công ty khách hàng</legend>
          {savedCompanyNoticeVisible && (
            // The dialog's status line reads it when the reopened list finds
            // the company gone; it stays on screen until a company is chosen.
            <StateNotice
              kind="conflict"
              live={false}
              title={SAVED_COMPANY_UNAVAILABLE_TITLE}
            >
              <p className="quick-position-hint">
                {SAVED_COMPANY_UNAVAILABLE_HINT[effectiveCompanyMode]}
              </p>
            </StateNotice>
          )}
          {companyLocked ? (
            <div className="quick-position-locked">
              <div>
                <strong>{lockedCompanyName}</strong>
                <p className="quick-position-hint">
                  Công ty đã được xác nhận cho thao tác này.
                </p>
              </div>
              <span className="quick-position-badge">Đã xác nhận</span>
            </div>
          ) : effectiveCompanyMode === "existing" ? (
            <div className="quick-position-company-panel">
              <div className="quick-position-grid">
                <Field label="Tìm công ty">
                  <Input
                    id={companySearchId}
                    type="search"
                    aria-label="Tìm công ty theo tên"
                    readOnly={pending}
                    value={companySearch}
                    placeholder="Tìm công ty theo tên..."
                    onChange={(_, data) => {
                      if (pending) return;
                      onCompanySearchChange?.(data.value);
                    }}
                  />
                </Field>
                {!companiesLoading &&
                companiesError === null &&
                companies.length > 0 ? (
                  <Field
                    label="Công ty khách hàng"
                    required
                    validationState={companySelectError ? "error" : "none"}
                    validationMessage={
                      companySelectError ? error.message : null
                    }
                  >
                    <Select
                      {...(companySelectRef
                        ? { select: { ref: companySelectRef } }
                        : {})}
                      id={companySelectId}
                      aria-label="Công ty khách hàng"
                      value={existingCompanyId}
                      disabled={pending}
                      onChange={(_, data) => {
                        onExistingCompanyIdChange?.(data.value);
                      }}
                    >
                      <option value="">Chọn công ty khách hàng</option>
                      {companies.map((company) => (
                        <option key={company.id} value={company.id}>
                          {company.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : (
                  <div className="quick-position-company-state-slot">
                    {companiesLoading ? (
                      <p className="quick-position-status">
                        Đang tải danh sách công ty…
                      </p>
                    ) : companySearch.trim() !== "" ? (
                      <Button
                        type="button"
                        disabledFocusable={pending}
                        onClick={() => {
                          if (pending) return;
                          onClearCompanySearch?.();
                        }}
                      >
                        Xóa từ khóa
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>

              {companiesError !== null ? (
                // Stays while a retry loads, so its focused retry is not
                // removed; the status line reads the loading and the outcome.
                <StateNotice kind="error" live={false} title={companiesError}>
                  <div className="quick-position-inline-actions">
                    <Button
                      type="button"
                      disabledFocusable={pending || companiesLoading}
                      onClick={() => {
                        if (pending || companiesLoading) return;
                        onRetryCompanies?.();
                      }}
                    >
                      Thử lại tải công ty
                    </Button>
                    {defaultCompanyId && (
                      <Button
                        type="button"
                        disabledFocusable={pending}
                        onClick={() => {
                          if (pending) return;
                          onUseDefaultCompany?.();
                        }}
                      >
                        Dùng công ty hiện tại
                      </Button>
                    )}
                    {canCreateCompany && (
                      <Button
                        type="button"
                        disabledFocusable={pending}
                        onClick={() => {
                          if (pending) return;
                          onCompanyModeChange?.("new");
                        }}
                      >
                        Tạo công ty mới
                      </Button>
                    )}
                  </div>
                </StateNotice>
              ) : companies.length > 0 ? (
                <>
                  {(companySearch.trim() !== "" ||
                    companiesNextAfter !== null ||
                    canCreateCompany) && (
                    <div className="quick-position-inline-actions quick-position-company-actions">
                      {companySearch.trim() !== "" && (
                        <Button
                          type="button"
                          disabledFocusable={pending}
                          onClick={() => {
                            if (pending) return;
                            onClearCompanySearch?.();
                          }}
                        >
                          Xóa từ khóa
                        </Button>
                      )}
                      {companiesNextAfter !== null && (
                        <Button
                          type="button"
                          disabledFocusable={pending || loadingMoreCompanies}
                          onClick={() => {
                            if (pending || loadingMoreCompanies) return;
                            onLoadMoreCompanies?.();
                          }}
                        >
                          {loadingMoreCompanies
                            ? "Đang tải thêm…"
                            : "Tải thêm công ty"}
                        </Button>
                      )}
                      {canCreateCompany && (
                        <Button
                          type="button"
                          disabledFocusable={pending}
                          onClick={() => {
                            if (pending) return;
                            onCompanyModeChange?.("new");
                          }}
                        >
                          Tạo công ty mới
                        </Button>
                      )}
                    </div>
                  )}
                  {loadMoreError !== null && (
                    <StateNotice kind="error" title={loadMoreError} />
                  )}
                </>
              ) : companySearch.trim() !== "" ? (
                <StateNotice
                  kind="empty"
                  live={false}
                  title="Không tìm thấy công ty phù hợp"
                >
                  <p className="quick-position-hint">
                    Thử từ khóa khác hoặc tạo công ty mới nếu bạn có quyền.
                  </p>
                  <div className="quick-position-inline-actions">
                    <Button
                      type="button"
                      disabledFocusable={pending}
                      onClick={() => {
                        if (pending) return;
                        onClearCompanySearch?.();
                      }}
                    >
                      Xóa từ khóa tìm kiếm
                    </Button>
                    {canCreateCompany && (
                      <Button
                        type="button"
                        disabledFocusable={pending}
                        onClick={() => {
                          if (pending) return;
                          onCompanyModeChange?.("new");
                        }}
                      >
                        Tạo công ty mới
                      </Button>
                    )}
                  </div>
                </StateNotice>
              ) : companiesLoading ? null : existingCompanyId !== "" ? (
                <div className="quick-position-locked">
                  <p className="quick-position-hint">
                    Đang dùng công ty hiện tại trong không gian làm việc.
                  </p>
                  <div className="quick-position-inline-actions">
                    <Button
                      type="button"
                      disabledFocusable={pending}
                      onClick={() => {
                        if (pending) return;
                        onRetryCompanies?.();
                      }}
                    >
                      Tải lại danh sách công ty
                    </Button>
                    {canCreateCompany && (
                      <Button
                        type="button"
                        disabledFocusable={pending}
                        onClick={() => {
                          if (pending) return;
                          onCompanyModeChange?.("new");
                        }}
                      >
                        Tạo công ty mới
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <StateNotice
                  kind="empty"
                  live={false}
                  title="Chưa có công ty đang hoạt động để chọn"
                >
                  <p className="quick-position-hint">
                    Liên hệ người quản trị để thêm công ty hoặc kiểm tra quyền
                    tạo công ty mới.
                  </p>
                </StateNotice>
              )}
            </div>
          ) : (
            <div className="quick-position-new-company">
              <div className="quick-position-new-company-head">
                <strong>Thông tin công ty mới</strong>
                {(companies.length > 0 || companySearch.trim() !== "") && (
                  <Button
                    type="button"
                    disabledFocusable={pending}
                    onClick={() => {
                      if (pending) return;
                      onCompanyModeChange?.("existing");
                    }}
                  >
                    Chọn công ty có sẵn
                  </Button>
                )}
              </div>
              {companiesError !== null && (
                <StateNotice
                  kind="info"
                  live={false}
                  title="Chưa tải được danh sách công ty có sẵn"
                >
                  <p className="quick-position-hint">
                    Bạn vẫn tạo được công ty mới. Tải lại danh sách nếu muốn
                    chọn công ty có sẵn.
                  </p>
                  <div className="quick-position-inline-actions">
                    <Button
                      type="button"
                      disabledFocusable={pending || companiesLoading}
                      onClick={() => {
                        if (pending || companiesLoading) return;
                        onRetryCompanies?.();
                      }}
                    >
                      Thử lại tải công ty
                    </Button>
                  </div>
                </StateNotice>
              )}
              <div className="quick-position-grid">
                <Field
                  label="Tên công ty"
                  required
                  validationState={newCompanyNameError ? "error" : "none"}
                  validationMessage={newCompanyNameError ? error.message : null}
                >
                  <Input
                    {...(newCompanyNameRef
                      ? { input: { ref: newCompanyNameRef } }
                      : {})}
                    id={newCompanyNameId}
                    aria-label="Tên công ty"
                    required
                    readOnly={pending}
                    value={newCompanyName}
                    maxLength={constraints?.companyNameMaxLength}
                    placeholder="Nhập tên công ty khách hàng"
                    onChange={(_, data) => {
                      if (pending) return;
                      onNewCompanyNameChange?.(data.value);
                    }}
                  />
                </Field>
                <Field
                  label="Văn phòng / địa điểm"
                  validationState={newCompanyLocationError ? "error" : "none"}
                  validationMessage={
                    newCompanyLocationError ? error.message : null
                  }
                >
                  <Input
                    {...(newCompanyLocationRef
                      ? { input: { ref: newCompanyLocationRef } }
                      : {})}
                    id={newCompanyLocationId}
                    aria-label="Văn phòng / địa điểm"
                    readOnly={pending}
                    value={newCompanyLocation}
                    maxLength={constraints?.companyLocationMaxLength}
                    placeholder="Ví dụ: Hà Nội, TP.HCM (không bắt buộc)"
                    onChange={(_, data) => {
                      if (pending) return;
                      onNewCompanyLocationChange?.(data.value);
                    }}
                  />
                </Field>
              </div>
            </div>
          )}
        </fieldset>

        <div className="quick-position-field-group">
          <Field
            label="Tên vị trí tuyển dụng"
            required
            hint={
              positionLocked
                ? "Đã tạo vị trí; giữ nguyên tên để không tạo trùng khi thử lại bước sau."
                : null
            }
            validationState={positionFieldError ? "error" : "none"}
            validationMessage={positionFieldError ? error.message : null}
          >
            <Input
              {...(positionTitleRef
                ? { input: { ref: positionTitleRef } }
                : {})}
              id={positionTitleId}
              aria-label="Tên vị trí tuyển dụng"
              required
              disabled={positionLocked}
              readOnly={pending}
              value={title}
              maxLength={constraints?.titleMaxLength}
              placeholder="Ví dụ: Kỹ sư Backend, Kế toán tổng hợp"
              onChange={(_, data) => {
                if (pending) return;
                onTitleChange?.(data.value);
              }}
            />
          </Field>
          {positionLocked && (
            <p className="quick-position-step-ok">Đã tạo vị trí thành công.</p>
          )}
        </div>

        <Field
          label="Nội dung mô tả công việc (JD)"
          hint={
            jdLocked
              ? "Đã lưu mô tả công việc."
              : "Có thể để trống và bổ sung sau trong màn hình chi tiết vị trí."
          }
          validationState={jdContentError ? "error" : "none"}
          validationMessage={jdContentError ? error.message : null}
        >
          <Textarea
            {...(jdContentRef ? { textarea: { ref: jdContentRef } } : {})}
            id={jdContentId}
            aria-label="Nội dung mô tả công việc (JD)"
            rows={2}
            disabled={jdLocked}
            readOnly={pending}
            value={jdContent}
            maxLength={constraints?.jdContentMaxLength}
            placeholder="Dán hoặc nhập yêu cầu công việc, kinh nghiệm, trách nhiệm chính…"
            resize="vertical"
            onChange={(_, data) => {
              if (pending) return;
              onJdContentChange?.(data.value);
            }}
          />
        </Field>

        {!jdLocked && (
          <div className="quick-position-field-group">
            <div
              role="radiogroup"
              aria-label="Trạng thái mô tả công việc"
              className="quick-position-radiogroup"
            >
              {JD_STATUS_OPTIONS.map((option, index) => {
                const selected = jdStatus === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected ? 0 : -1}
                    disabled={pending}
                    className={
                      selected
                        ? "quick-position-radio is-selected"
                        : "quick-position-radio"
                    }
                    onClick={() => {
                      onJdStatusChange?.(option.value);
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === "ArrowRight" ||
                        event.key === "ArrowDown" ||
                        event.key === "ArrowLeft" ||
                        event.key === "ArrowUp"
                      ) {
                        event.preventDefault();
                        const nextIndex =
                          (index + 1) % JD_STATUS_OPTIONS.length;
                        const nextOption = JD_STATUS_OPTIONS[nextIndex];
                        if (nextOption) {
                          onJdStatusChange?.(nextOption.value);
                          const radios =
                            event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                              '[role="radio"]',
                            );
                          radios?.[nextIndex]?.focus();
                        }
                      }
                    }}
                  >
                    <span className="quick-position-radio-head">
                      <span
                        className="quick-position-radio-indicator"
                        aria-hidden="true"
                      >
                        {selected ? "✓" : ""}
                      </span>
                      <span className="quick-position-radio-title">
                        {option.title}
                      </span>
                    </span>
                    <span className="quick-position-radio-subtitle">
                      {option.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
            {!hasJdContent && (
              <p className="quick-position-hint">
                Trạng thái JD được áp dụng khi bạn nhập nội dung mô tả công
                việc.
              </p>
            )}
          </div>
        )}

        <details
          ref={advancedDetailsRef}
          className="quick-position-advanced"
          open={advancedOpen}
          onToggle={(event) => {
            onAdvancedOpenChange?.(event.currentTarget.open);
          }}
        >
          <summary>Tùy chọn nâng cao (Nguồn JD, ngày tham chiếu)</summary>
          <div className="quick-position-advanced-body">
            <div className="quick-position-grid">
              <Field
                label="Nguồn JD"
                validationState={jdSourceError ? "error" : "none"}
                validationMessage={jdSourceError ? error.message : null}
              >
                <Input
                  {...(jdSourceRef ? { input: { ref: jdSourceRef } } : {})}
                  id={jdSourceId}
                  aria-label="Nguồn JD"
                  disabled={jdLocked}
                  readOnly={pending}
                  value={jdSource}
                  maxLength={constraints?.jdSourceMaxLength}
                  placeholder={`Mặc định: ${DEFAULT_JD_SOURCE}`}
                  onChange={(_, data) => {
                    if (pending) return;
                    onJdSourceChange?.(data.value);
                  }}
                />
              </Field>
              <Field
                label="Ngày tham chiếu cố định"
                hint="Định dạng YYYY-MM-DD hoặc để trống nếu không dùng ngày."
                validationState={referenceDateError ? "error" : "none"}
                validationMessage={referenceDateError ? error.message : null}
              >
                <Input
                  {...(referenceDateRef
                    ? { input: { ref: referenceDateRef } }
                    : {})}
                  id={refDateId}
                  aria-label="Ngày tham chiếu cố định"
                  disabled={jdLocked}
                  readOnly={pending}
                  value={referenceDate}
                  placeholder="YYYY-MM-DD"
                  onChange={(_, data) => {
                    if (pending) return;
                    onReferenceDateChange?.(data.value);
                  }}
                />
              </Field>
            </div>
          </div>
        </details>

        {pending && (
          <p className="quick-position-status">Đang lưu thông tin vị trí…</p>
        )}

        {positionPartialFailure && (
          <div
            ref={errorSummaryRef}
            tabIndex={-1}
            className="quick-position-notice-anchor"
          >
            <StateNotice
              kind="error"
              live={!positionFieldError}
              title="Đã tạo công ty, nhưng chưa tạo được vị trí"
            >
              <p className="quick-position-hint">
                Bấm “Thử lại tạo vị trí” để tiếp tục với cùng công ty và khóa
                thao tác mà không tạo trùng công ty.
              </p>
              {!positionFieldError &&
                error.message !==
                  "Chưa tạo được vị trí tuyển dụng. Bấm thử lại để tiếp tục." && (
                  <p className="quick-position-hint">{error.message}</p>
                )}
            </StateNotice>
          </div>
        )}

        {companyLocked && !positionLocked && !positionPartialFailure && (
          <StateNotice
            kind="info"
            live={false}
            title="Đang giữ tiến trình công ty đã tạo"
          >
            <p className="quick-position-hint">
              Công ty đã được lưu. Bạn có thể tiếp tục tạo vị trí, mở công ty
              vừa tạo hoặc bắt đầu lại từ đầu.
            </p>
          </StateNotice>
        )}

        {jdPartialFailure && (
          <div
            ref={errorSummaryRef}
            tabIndex={-1}
            className="quick-position-notice-anchor"
          >
            <StateNotice
              kind="error"
              live={!jdFieldError}
              title="Đã tạo vị trí, nhưng chưa lưu được mô tả công việc"
            >
              <p className="quick-position-hint">
                {jdStale
                  ? "Vị trí vừa tạo đã được lưu trữ, đã thay đổi hoặc không còn, nên thử lại cũng không lưu được mô tả công việc này. Chọn “Mở vị trí vừa tạo” để kiểm tra, hoặc “Bắt đầu lại từ đầu” để tạo vị trí mới."
                  : "Bấm “Thử lại lưu JD” để lưu tiếp mô tả công việc bằng cùng khóa thao tác mà không tạo trùng vị trí."}
              </p>
              {!jdFieldError &&
                error.message !==
                  "Đã tạo vị trí, nhưng chưa lưu được mô tả công việc." && (
                  <p className="quick-position-hint">{error.message}</p>
                )}
            </StateNotice>
          </div>
        )}

        {positionLocked && !jdLocked && !jdPartialFailure && (
          <StateNotice
            kind="info"
            live={false}
            title="Đang giữ tiến trình vị trí đã tạo"
          >
            <p className="quick-position-hint">
              Vị trí đã được lưu. Bạn có thể tiếp tục lưu mô tả công việc, mở vị
              trí vừa tạo hoặc bắt đầu lại từ đầu.
            </p>
          </StateNotice>
        )}

        {error?.step === "company" &&
          !companySelectError &&
          !newCompanyNameError &&
          !newCompanyLocationError && (
            <div
              ref={errorSummaryRef}
              tabIndex={-1}
              className="quick-position-notice-anchor"
            >
              <StateNotice kind="error" title={error.message} />
            </div>
          )}

        {error?.step === "position" &&
          !positionPartialFailure &&
          !positionFieldError && (
            <div
              ref={errorSummaryRef}
              tabIndex={-1}
              className="quick-position-notice-anchor"
            >
              <StateNotice kind="error" title={error.message} />
            </div>
          )}

        {error?.step === "jd" && !jdPartialFailure && !jdFieldError && (
          <div
            ref={errorSummaryRef}
            tabIndex={-1}
            className="quick-position-notice-anchor"
          >
            <StateNotice kind="error" title={error.message} />
          </div>
        )}

        {closeConfirmVisible && hasPartialCreation && (
          <div
            ref={closeConfirmRef}
            tabIndex={-1}
            className="quick-position-notice-anchor"
          >
            <StateNotice
              kind="conflict"
              title="Có dữ liệu đã tạo chưa hoàn tất toàn bộ bước"
            >
              <p className="quick-position-hint">
                {positionLocked
                  ? "Vị trí đã được tạo nhưng mô tả công việc chưa lưu. Nếu đóng ngay, tiến trình sẽ được giữ lại để tiếp tục sau và danh sách vị trí sẽ được tải lại."
                  : "Công ty đã được tạo nhưng vị trí chưa được tạo. Nếu đóng ngay, tiến trình sẽ được giữ lại để tiếp tục sau và danh sách sẽ được tải lại."}
              </p>
              <div className="quick-position-inline-actions">
                <Button
                  type="button"
                  disabledFocusable={pending}
                  onClick={() => {
                    if (pending) return;
                    onCancelPartialClose?.();
                  }}
                >
                  Tiếp tục hoàn tất
                </Button>
                <Button
                  type="button"
                  disabledFocusable={pending}
                  onClick={() => {
                    if (pending) return;
                    onConfirmPartialClose?.();
                  }}
                >
                  Vẫn đóng và giữ tiến trình
                </Button>
              </div>
            </StateNotice>
          </div>
        )}

        <div className="cv-dialog-actions">
          <Button
            type="button"
            disabledFocusable={pending}
            onClick={() => {
              if (pending) return;
              onRequestClose?.();
            }}
          >
            Đóng
          </Button>
          {hasPartialCreation && (
            <Button
              type="button"
              disabledFocusable={pending}
              onClick={() => {
                if (pending) return;
                onResetDraft?.();
              }}
            >
              Bắt đầu lại từ đầu
            </Button>
          )}
          {canOpenCreatedCompany && (
            <Button
              type="button"
              disabledFocusable={pending}
              onClick={() => {
                if (pending || !checkpoint.companyId) return;
                onOpenCreatedCompany?.(checkpoint.companyId);
              }}
            >
              Mở công ty vừa tạo
            </Button>
          )}
          {canOpenCreatedPosition && (
            <Button
              type="button"
              disabledFocusable={pending}
              onClick={() => {
                if (pending) return;
                onOpenCreatedPosition?.();
              }}
            >
              Mở vị trí vừa tạo
            </Button>
          )}
          <Button
            type="submit"
            appearance="primary"
            disabledFocusable={submitDisabled}
          >
            {submitLabel}
          </Button>
        </div>
      </form>
    </>
  );
}

function QuickPositionDialogPanel({
  session,
  permissions,
  defaultCompanyId = null,
  constraints = null,
  checkpoint: checkpointProp,
  onCheckpointChange,
  draft = null,
  onDraftChange,
  onOpenChange,
  onPartialClose,
  onOpenCreatedCompany,
  onCreated,
  progressStore,
  returnFocusFallback,
}: Omit<QuickPositionDialogProps, "open">) {
  const idPrefix = useId();
  const titleId = `${idPrefix}-dialog-title`;
  const descriptionId = `${idPrefix}-dialog-description`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const companySelectRef = useRef<HTMLSelectElement>(null);
  const newCompanyNameRef = useRef<HTMLInputElement>(null);
  const newCompanyLocationRef = useRef<HTMLInputElement>(null);
  const positionTitleRef = useRef<HTMLInputElement>(null);
  const jdContentRef = useRef<HTMLTextAreaElement>(null);
  const jdSourceRef = useRef<HTMLInputElement>(null);
  const referenceDateRef = useRef<HTMLInputElement>(null);
  const advancedDetailsRef = useRef<HTMLDetailsElement>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const closeConfirmRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const loadMoreControllerRef = useRef<AbortController | null>(null);
  const skipRestoreFocusRef = useRef(false);
  const returnFocusFallbackRef = useRef(returnFocusFallback);
  returnFocusFallbackRef.current = returnFocusFallback;
  const progressStoreRef = useRef(progressStore);
  progressStoreRef.current = progressStore;
  const selectedCompanyRef = useRef<Company | null>(null);

  const canCreateCompany = canCreateCompanyInQuickPosition(permissions);

  const [localCheckpoint, setLocalCheckpoint] = useState<QuickCreateCheckpoint>(
    () => createQuickCreateCheckpoint(),
  );
  const checkpoint = checkpointProp ?? localCheckpoint;
  // The company list serves only the company step; once it is locked the list
  // is neither loaded nor waited on.
  const companyStepLocked = checkpoint.companyId !== null;
  const updateCheckpoint = (next: QuickCreateCheckpoint) => {
    if (onCheckpointChange) {
      onCheckpointChange(next);
    } else {
      setLocalCheckpoint(next);
    }
  };

  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyConstraints, setCompanyConstraints] = useState<
    CompanyPage["constraints"] | null
  >(null);
  const [companySearch, setCompanySearch] = useState("");
  const [debouncedCompanySearch, setDebouncedCompanySearch] = useState("");
  const [companiesNextAfter, setCompaniesNextAfter] = useState<string | null>(
    null,
  );
  const [companiesLoading, setCompaniesLoading] = useState(
    () => !companyStepLocked,
  );
  const [loadingMoreCompanies, setLoadingMoreCompanies] = useState(false);
  const [companiesError, setCompaniesError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const [companyMode, setCompanyMode] = useState<"existing" | "new">(
    draft?.companyMode ?? "existing",
  );
  const [existingCompanyId, setExistingCompanyId] = useState(
    draft?.existingCompanyId ?? defaultCompanyId ?? "",
  );
  const [selectedCompanyOption, setSelectedCompanyOption] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const selectedCompanyOptionRef = useRef(selectedCompanyOption);
  selectedCompanyOptionRef.current = selectedCompanyOption;
  // The company a kept draft had chosen. The reopened list starts from page
  // one, so this company is read on its own until it is shown or found gone;
  // it is never swapped for another company in silence. It is kept in either
  // mode: a draft left on a new company still returns to it.
  const savedCompanyIdRef = useRef<string | null>(
    draft !== null && draft.existingCompanyId !== ""
      ? draft.existingCompanyId
      : null,
  );
  // The saved company that was found gone, until the user chooses a company.
  // The kept draft holds this id, not "", so the next reopen reads it again
  // and says so again rather than picking a company in its place.
  const [unavailableCompanyId, setUnavailableCompanyId] = useState<
    string | null
  >(null);
  // Read by the list load, which must not pick a company for the user.
  const unavailableCompanyIdRef = useRef<string | null>(null);
  // The status line reads the notice once, when the load finds the company
  // gone; later loads (a search, a retry) leave it to the notice on screen.
  const [announceUnavailableCompany, setAnnounceUnavailableCompany] =
    useState(false);
  const savedCompanyUnavailable = unavailableCompanyId !== null;
  // A company the user chose settles the saved one, found or gone.
  const settleSavedCompany = () => {
    savedCompanyIdRef.current = null;
    unavailableCompanyIdRef.current = null;
    setUnavailableCompanyId(null);
    setAnnounceUnavailableCompany(false);
  };
  const [newCompanyName, setNewCompanyName] = useState(
    draft?.newCompanyName ?? "",
  );
  const [newCompanyLocation, setNewCompanyLocation] = useState(
    draft?.newCompanyLocation ?? "",
  );
  const [title, setTitle] = useState(draft?.title ?? "");
  const [jdContent, setJdContent] = useState(draft?.jdContent ?? "");
  const [jdSource, setJdSource] = useState(draft?.jdSource ?? "");
  const [referenceDate, setReferenceDate] = useState(
    draft?.referenceDate ?? "",
  );
  const [jdStatus, setJdStatus] = useState<"approved" | "draft">(
    draft?.jdStatus ?? "approved",
  );

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{
    step: QuickCreateStep;
    field?: QuickCreateField | undefined;
    message: string;
    stale?: boolean | undefined;
  } | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [closeConfirmVisible, setCloseConfirmVisible] = useState(false);
  const [successAnnouncement, setSuccessAnnouncement] = useState("");

  const mountedRef = useRef(true);
  const submittingRef = useRef(false);

  const hasPartialCreation =
    checkpoint.companyId !== null || checkpoint.positionId !== null;
  const effectiveCompanyMode: "existing" | "new" =
    canCreateCompany || checkpoint.companyId !== null
      ? companyMode
      : "existing";
  const searchHasNoMatches =
    effectiveCompanyMode === "existing" &&
    checkpoint.companyId === null &&
    !companiesLoading &&
    companiesError === null &&
    debouncedCompanySearch.trim() !== "" &&
    companies.length === 0;

  // Keep parent draft synchronized so closing and reopening after partial creation preserves inputs.
  useEffect(() => {
    if (!onDraftChange) return;
    onDraftChange({
      companyMode,
      // A gone company stays in the draft until another is chosen.
      existingCompanyId: unavailableCompanyId ?? existingCompanyId,
      newCompanyName,
      newCompanyLocation,
      title,
      jdContent,
      jdSource,
      referenceDate,
      jdStatus,
    });
  }, [
    onDraftChange,
    companyMode,
    existingCompanyId,
    unavailableCompanyId,
    newCompanyName,
    newCompanyLocation,
    title,
    jdContent,
    jdSource,
    referenceDate,
    jdStatus,
  ]);

  // Open native modal dialog and restore focus to the invoking control on cancel/close.
  useEffect(() => {
    mountedRef.current = true;
    const dialog = dialogRef.current;
    const invoker = document.activeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
    return () => {
      mountedRef.current = false;
      // A run still waiting goes on without the dialog; whoever stays follows it.
      if (submittingRef.current) progressStoreRef.current?.leftRunning();
      loadMoreControllerRef.current?.abort();
      if (dialog?.open) {
        dialog.close();
      }
      if (skipRestoreFocusRef.current) return;
      // The opener may have left with the dialog's own changes (a notice
      // about kept progress, after a reset): focus then goes to the fallback.
      const target =
        invoker instanceof HTMLElement &&
        invoker !== document.body &&
        invoker.isConnected
          ? invoker
          : (returnFocusFallbackRef.current?.() ?? null);
      target?.focus();
    };
  }, []);

  // A control that held focus can leave with the company list's state (a
  // failure notice once the list loads, a mode switch): focus then stays in the
  // dialog on the control that took its place instead of falling to the page.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog?.open) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && dialog.contains(active))
      return;
    const target = companyStepLocked
      ? positionTitleRef.current
      : effectiveCompanyMode === "new"
        ? newCompanyNameRef.current
        : (companySelectRef.current ??
          dialog.querySelector<HTMLInputElement>('input[type="search"]'));
    target?.focus();
    if (!dialog.contains(document.activeElement)) titleRef.current?.focus();
  }, [
    companiesError,
    companiesLoading,
    effectiveCompanyMode,
    companyStepLocked,
  ]);

  // Debounce company search input before querying the backend.
  useEffect(() => {
    const trimmed = companySearch.trim();
    const timer = setTimeout(() => {
      setDebouncedCompanySearch(trimmed);
    }, COMPANY_SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [companySearch]);

  // If company.write is revoked while the dialog is open, fall back to existing-company mode.
  useEffect(() => {
    if (!canCreateCompany && companyMode === "new" && !companyStepLocked) {
      setCompanyMode("existing");
    }
  }, [canCreateCompany, companyMode, companyStepLocked]);

  // Load active companies matching the debounced search query (and on manual retry),
  // only while the company step is still open.
  useEffect(() => {
    loadMoreControllerRef.current?.abort();
    if (companyStepLocked) {
      setCompaniesLoading(false);
      setCompaniesError(null);
      setLoadMoreError(null);
      setLoadingMoreCompanies(false);
      return;
    }
    const controller = new AbortController();
    const ticket = session.ticket();
    const repo = new CompanyRepository(session);
    const isStale = () =>
      controller.signal.aborted || !session.isCurrent(ticket);

    // A failure stays reported (with its focused retry) until the outcome.
    setCompaniesLoading(true);
    setLoadMoreError(null);
    setLoadingMoreCompanies(false);
    setAnnounceUnavailableCompany(false);

    void (async () => {
      try {
        const list = await repo.list(
          debouncedCompanySearch,
          false,
          null,
          controller.signal,
        );
        if (isStale()) return;
        let items = deduplicateActiveCompanies(list.items);
        // Only the unfiltered list settles the saved company: a search shows
        // what matches, and the saved company waits for the list to return.
        const savedCompanyId =
          debouncedCompanySearch === "" ? savedCompanyIdRef.current : null;
        // A company the user chooses while this load waits settles the saved
        // one: the outcome read for it is then not applied over that choice.
        const savedCompanyPending = () =>
          savedCompanyId !== null &&
          savedCompanyIdRef.current === savedCompanyId;
        let savedCompany: Company | null = null;
        let savedCompanyGone = false;
        if (savedCompanyId !== null) {
          savedCompany =
            items.find((item) => item.id === savedCompanyId) ?? null;
          if (savedCompany === null) {
            try {
              const saved = await repo.get(savedCompanyId, controller.signal);
              if (isStale()) return;
              if (saved.archived_at === null) {
                savedCompany = saved;
                items = deduplicateActiveCompanies([saved, ...items]);
              } else {
                savedCompanyGone = true;
              }
            } catch (savedError: unknown) {
              if (isStale()) return;
              // A lost connection is a failed list with its retry, not a
              // company that is gone; once settled, neither matters.
              if (savedCompanyPending()) {
                if (!isCompanyUnavailable(savedError)) throw savedError;
                savedCompanyGone = true;
              }
            }
          }
        }
        if (
          debouncedCompanySearch === "" &&
          defaultCompanyId &&
          !(savedCompanyGone && savedCompanyId === defaultCompanyId) &&
          !items.some((item) => item.id === defaultCompanyId)
        ) {
          try {
            const extra = await repo.get(defaultCompanyId, controller.signal);
            if (!isStale() && extra.archived_at === null) {
              items = deduplicateActiveCompanies([extra, ...items]);
            }
          } catch {
            /* Default company unavailable or archived; fall back to listed active companies. */
          }
        }
        if (isStale()) return;
        const pickedCompany = selectedCompanyRef.current;
        if (
          debouncedCompanySearch === "" &&
          pickedCompany !== null &&
          pickedCompany.archived_at === null &&
          !items.some((item) => item.id === pickedCompany.id)
        ) {
          items = deduplicateActiveCompanies([pickedCompany, ...items]);
        }
        setCompanies(items);
        setCompaniesError(null);
        setCompaniesNextAfter(list.next_after ?? null);
        setCompanyConstraints(list.constraints);

        if (!savedCompanyPending()) {
          // Settled by the user meanwhile: the usual choice below keeps it.
          savedCompany = null;
          savedCompanyGone = false;
        }
        if (savedCompany !== null) {
          // Held like a company picked from search, so later lists keep it.
          savedCompanyIdRef.current = null;
          selectedCompanyRef.current = savedCompany;
          setSelectedCompanyOption({
            id: savedCompany.id,
            name: savedCompany.name,
          });
        } else if (savedCompanyGone && savedCompanyId !== null) {
          savedCompanyIdRef.current = null;
          unavailableCompanyIdRef.current = savedCompanyId;
          setUnavailableCompanyId(savedCompanyId);
          setAnnounceUnavailableCompany(true);
        }
        const restoredCompanyId = savedCompany?.id ?? null;
        // Until the user chooses again, no company is picked for them.
        const keepUnchosen = unavailableCompanyIdRef.current !== null;

        if (debouncedCompanySearch === "") {
          if (restoredCompanyId !== null) {
            setExistingCompanyId(restoredCompanyId);
          } else if (keepUnchosen) {
            setExistingCompanyId("");
            if (items.length === 0 && canCreateCompany) setCompanyMode("new");
          } else if (items.length > 0) {
            setExistingCompanyId((current) => {
              const preferredId = selectedCompanyOptionRef.current?.id;
              if (
                preferredId &&
                items.some((item) => item.id === preferredId)
              ) {
                return preferredId;
              }
              if (current && items.some((item) => item.id === current)) {
                return current;
              }
              if (
                defaultCompanyId &&
                items.some((item) => item.id === defaultCompanyId)
              ) {
                return defaultCompanyId;
              }
              return items[0]?.id ?? "";
            });
          } else if (canCreateCompany) {
            setCompanyMode("new");
            setExistingCompanyId("");
          } else {
            setExistingCompanyId(
              (current) =>
                selectedCompanyOptionRef.current?.id ??
                (current || defaultCompanyId || ""),
            );
          }
        } else if (items.length > 0) {
          setExistingCompanyId((current) => {
            const preferredId = selectedCompanyOptionRef.current?.id;
            if (preferredId && items.some((item) => item.id === preferredId)) {
              return preferredId;
            }
            if (current && items.some((item) => item.id === current)) {
              return current;
            }
            return keepUnchosen ? "" : (items[0]?.id ?? "");
          });
        }
        setCompaniesLoading(false);
      } catch (loadError: unknown) {
        if (controller.signal.aborted || !session.isCurrent(ticket)) return;
        setCompanies([]);
        setCompaniesNextAfter(null);
        setCompaniesError(
          readQuickCreateErrorMessage(
            loadError,
            "Chưa tải được danh sách công ty. Kiểm tra kết nối rồi thử lại.",
          ),
        );
        setCompaniesLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    session,
    defaultCompanyId,
    canCreateCompany,
    debouncedCompanySearch,
    loadAttempt,
    companyStepLocked,
  ]);

  async function handleLoadMoreCompanies() {
    if (
      !companiesNextAfter ||
      loadingMoreCompanies ||
      pending ||
      companyStepLocked
    )
      return;
    loadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    loadMoreControllerRef.current = controller;
    const ticket = session.ticket();
    const repo = new CompanyRepository(session);

    setLoadingMoreCompanies(true);
    setLoadMoreError(null);
    try {
      const list = await repo.list(
        debouncedCompanySearch,
        false,
        companiesNextAfter,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        !session.isCurrent(ticket)
      ) {
        return;
      }
      setCompanies((prev) =>
        deduplicateActiveCompanies([...prev, ...list.items]),
      );
      setCompaniesNextAfter(list.next_after ?? null);
    } catch (loadError: unknown) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        !session.isCurrent(ticket)
      ) {
        return;
      }
      setLoadMoreError(
        readQuickCreateErrorMessage(
          loadError,
          "Chưa tải thêm được danh sách công ty. Thử lại sau.",
        ),
      );
    } finally {
      if (
        !controller.signal.aborted &&
        mountedRef.current &&
        session.isCurrent(ticket)
      ) {
        setLoadingMoreCompanies(false);
      }
    }
  }

  const mergedConstraints: QuickCreateConstraints = {
    companyNameMaxLength: companyConstraints?.name_characters,
    companyLocationMaxLength: companyConstraints?.location_characters,
    titleMaxLength: constraints?.title_characters,
    jdContentMaxLength: constraints?.jd_content_characters,
    jdSourceMaxLength: constraints?.jd_source_characters,
  };

  function focusErrorTarget(
    field: QuickCreateField | undefined,
    nextCheckpoint: QuickCreateCheckpoint,
  ) {
    if (field === "referenceDate" || field === "jdSource") {
      setAdvancedOpen(true);
      if (advancedDetailsRef.current) {
        advancedDetailsRef.current.open = true;
      }
    }
    requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      if (
        field === "companyLocation" &&
        nextCheckpoint.companyId === null &&
        effectiveCompanyMode === "new"
      ) {
        newCompanyLocationRef.current?.focus();
        return;
      }
      if (
        field === "companyName" &&
        nextCheckpoint.companyId === null &&
        effectiveCompanyMode === "new"
      ) {
        newCompanyNameRef.current?.focus();
        return;
      }
      if (
        field === "existingCompany" &&
        nextCheckpoint.companyId === null &&
        effectiveCompanyMode === "existing"
      ) {
        if (companySelectRef.current && !companySelectRef.current.disabled) {
          companySelectRef.current.focus();
          return;
        }
      }
      if (field === "title" && nextCheckpoint.positionId === null) {
        if (positionTitleRef.current && !positionTitleRef.current.disabled) {
          positionTitleRef.current.focus();
          return;
        }
      }
      if (field === "referenceDate" && !nextCheckpoint.jdSaved) {
        if (advancedDetailsRef.current) {
          advancedDetailsRef.current.open = true;
        }
        if (referenceDateRef.current && !referenceDateRef.current.disabled) {
          referenceDateRef.current.focus();
          return;
        }
      }
      if (field === "jdSource" && !nextCheckpoint.jdSaved) {
        if (advancedDetailsRef.current) {
          advancedDetailsRef.current.open = true;
        }
        if (jdSourceRef.current && !jdSourceRef.current.disabled) {
          jdSourceRef.current.focus();
          return;
        }
      }
      if (field === "jdContent" && !nextCheckpoint.jdSaved) {
        if (jdContentRef.current && !jdContentRef.current.disabled) {
          jdContentRef.current.focus();
          return;
        }
      }
      errorSummaryRef.current?.focus();
    });
  }

  async function handleSubmit() {
    if (pending || submittingRef.current || searchHasNoMatches) return;
    submittingRef.current = true;
    (
      submitButtonRef.current ??
      dialogRef.current?.querySelector<HTMLButtonElement>(
        'button[type="submit"]',
      )
    )?.focus();
    setPending(true);
    setError(null);
    setCloseConfirmVisible(false);
    setSuccessAnnouncement("");

    const ticket = session.ticket();
    const repo = new CompanyRepository(session);
    const selectedCompanyName =
      companies.find((item) => item.id === existingCompanyId)?.name ??
      (selectedCompanyOption?.id === existingCompanyId
        ? selectedCompanyOption.name
        : undefined);

    const transport: QuickCreateTransport = {
      createCompany: async (body, key) => {
        const result = await repo.create(
          {
            name: body.name,
            office_location: body.office_location,
          },
          key,
          new AbortController().signal,
        );
        return { id: result.company.id, name: result.company.name };
      },
      createPosition: async (companyId, body, key) => {
        const result = await session
          .client()
          .POST("/staff/v1/companies/{company_id}/positions", {
            params: {
              path: { company_id: companyId },
              header: { "Idempotency-Key": key },
            },
            body: { title: body.title },
          });
        if (!result.response.ok || !result.data) {
          throw new Error(
            readQuickCreateErrorMessage(
              result.error,
              "Chưa tạo được vị trí tuyển dụng. Kiểm tra quyền và thử lại.",
            ),
          );
        }
        return {
          id: result.data.position.id,
          revision: result.data.position.revision,
        };
      },
      createJd: async (companyId, positionId, body, key) => {
        const result = await session
          .client()
          .POST(
            "/staff/v1/companies/{company_id}/positions/{position_id}/jd-versions",
            {
              params: {
                path: { company_id: companyId, position_id: positionId },
                header: { "Idempotency-Key": key },
              },
              body,
            },
          );
        if (!result.response.ok || !result.data) {
          const message = readQuickCreateErrorMessage(
            result.error,
            "Đã tạo vị trí, nhưng chưa lưu được mô tả công việc.",
          );
          throw isQuickCreateStaleFailure(result.response.status, result.error)
            ? new QuickCreateStaleError(message)
            : new Error(message);
        }
        return result.data;
      },
    };

    // The text this run sends, kept with each finished step. The fields are
    // read-only until the run ends, so it cannot drift from what was sent.
    const submittedDraft: QuickPositionDraft = {
      companyMode,
      existingCompanyId: unavailableCompanyId ?? existingCompanyId,
      newCompanyName,
      newCompanyLocation,
      title,
      jdContent,
      jdSource,
      referenceDate,
      jdStatus,
    };
    // Written whether or not the dialog is still open: only a change of
    // session (sign-out, another account) stops it, like everything else here.
    const keepProgress = (next: QuickCreateCheckpoint) => {
      if (!session.isCurrent(ticket)) return;
      progressStore?.keep({ checkpoint: next, draft: submittedDraft });
    };
    let settleRun: (created: QuickPositionCreated | null) => void = () => {};
    progressStore?.track(
      new Promise<QuickPositionCreated | null>((resolve) => {
        settleRun = resolve;
      }),
    );

    try {
      const outcome = await runQuickCreateFlow(
        {
          companyMode: effectiveCompanyMode,
          existingCompanyId,
          existingCompanyName: selectedCompanyName,
          newCompanyName,
          newCompanyLocation,
          title,
          jdContent,
          jdSource,
          referenceDate,
          jdStatus,
        },
        checkpoint,
        transport,
        permissions,
        mergedConstraints,
        undefined,
        keepProgress,
      );
      if (!session.isCurrent(ticket)) return;
      const created: QuickPositionCreated | null = outcome.ok
        ? {
            companyId: outcome.companyId,
            companyName: outcome.companyName,
            positionId: outcome.positionId,
            jdId: outcome.jdId,
            hasJd: outcome.hasJd,
            jdStatus: outcome.jdStatus,
          }
        : null;
      // The end is kept before anything else, as each step was.
      if (created !== null) {
        progressStore?.keep(null);
      } else {
        keepProgress(outcome.checkpoint);
      }
      if (!mountedRef.current) {
        // Nothing opens or moves after the dialog has left: the position is
        // pointed to where the user goes next.
        if (created !== null) progressStore?.createdAway(created);
        else if (!outcome.ok) progressStore?.failedAway(outcome.message);
        settleRun(created);
        return;
      }
      settleRun(created);
      updateCheckpoint(outcome.checkpoint);
      if (created !== null) {
        setSuccessAnnouncement("Đã tạo vị trí thành công.");
        skipRestoreFocusRef.current = true;
        onDraftChange?.(null);
        onCreated(created);
      } else if (!outcome.ok) {
        setError({
          step: outcome.step,
          field: outcome.field,
          message: outcome.message,
          stale: outcome.stale,
        });
        if (outcome.field === "referenceDate" || outcome.field === "jdSource") {
          setAdvancedOpen(true);
          if (advancedDetailsRef.current) {
            advancedDetailsRef.current.open = true;
          }
        }
        focusErrorTarget(outcome.field, outcome.checkpoint);
      }
    } finally {
      settleRun(null);
      submittingRef.current = false;
      if (mountedRef.current && session.isCurrent(ticket)) {
        setPending(false);
      }
    }
  }

  function handleRequestClose() {
    if (pending) return;
    if (hasPartialCreation) {
      setCloseConfirmVisible(true);
      requestAnimationFrame(() => {
        closeConfirmRef.current?.focus();
      });
      return;
    }
    onOpenChange(false);
  }

  function handleConfirmPartialClose() {
    if (pending) return;
    setCloseConfirmVisible(false);
    if (onPartialClose) {
      onPartialClose(checkpoint);
    } else {
      onOpenChange(false);
    }
  }

  function handleResetDraft() {
    if (pending) return;
    const fresh = createQuickCreateCheckpoint();
    updateCheckpoint(fresh);
    setError(null);
    setCloseConfirmVisible(false);
    setSuccessAnnouncement("");
    setNewCompanyName("");
    setNewCompanyLocation("");
    setTitle("");
    setJdContent("");
    setJdSource("");
    setReferenceDate("");
    setJdStatus("approved");
    setAdvancedOpen(false);
    setSelectedCompanyOption(null);
    selectedCompanyRef.current = null;
    settleSavedCompany();
    // The reset reopens the company step, so its list is read afresh; the load
    // then picks the company, or switches to a new company when none is active.
    setCompanyMode("existing");
    setCompanySearch("");
    setDebouncedCompanySearch("");
    setCompaniesLoading(true);
    setExistingCompanyId(defaultCompanyId ?? "");
    setLoadAttempt((value) => value + 1);
    onDraftChange?.(null);
    // The reset button leaves with the partial progress; keep focus in the dialog.
    requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      titleRef.current?.focus();
    });
  }

  function handleOpenCreatedPosition() {
    if (pending || !checkpoint.companyId || !checkpoint.positionId) return;
    skipRestoreFocusRef.current = true;
    onDraftChange?.(null);
    onCreated({
      companyId: checkpoint.companyId,
      companyName:
        checkpoint.companyName ??
        companies.find((item) => item.id === checkpoint.companyId)?.name ??
        newCompanyName.trim(),
      positionId: checkpoint.positionId,
      jdId: checkpoint.jdId,
      hasJd: checkpoint.jdSaved,
      jdStatus: checkpoint.jdSaved ? jdStatus : "blank",
    });
  }

  const statusAnnouncement = pending
    ? "Đang lưu thông tin vị trí..."
    : successAnnouncement !== ""
      ? successAnnouncement
      : companyStepLocked
        ? ""
        : companiesLoading
          ? "Đang tải danh sách công ty..."
          : loadingMoreCompanies
            ? "Đang tải thêm danh sách công ty..."
            : (companiesError ??
              (savedCompanyUnavailable && announceUnavailableCompany
                ? SAVED_COMPANY_UNAVAILABLE_ANNOUNCEMENT[effectiveCompanyMode]
                : ""));

  return (
    <dialog
      ref={dialogRef}
      className="cv-dialog quick-position-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        handleRequestClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((node) => node.getClientRects().length > 0);
        const first = controls[0];
        const last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <QuickPositionFormContent
        titleId={titleId}
        descriptionId={descriptionId}
        canCreateCompany={canCreateCompany}
        companies={companies}
        companiesLoading={companiesLoading}
        companiesError={companiesError}
        companySearch={companySearch}
        searchHasNoMatches={searchHasNoMatches}
        companiesNextAfter={companiesNextAfter}
        loadingMoreCompanies={loadingMoreCompanies}
        loadMoreError={loadMoreError}
        savedCompanyUnavailable={savedCompanyUnavailable}
        defaultCompanyId={defaultCompanyId}
        companyMode={effectiveCompanyMode}
        existingCompanyId={existingCompanyId}
        newCompanyName={newCompanyName}
        newCompanyLocation={newCompanyLocation}
        title={title}
        jdContent={jdContent}
        jdSource={jdSource}
        referenceDate={referenceDate}
        jdStatus={jdStatus}
        checkpoint={checkpoint}
        pending={pending}
        error={error}
        advancedOpen={advancedOpen}
        closeConfirmVisible={closeConfirmVisible}
        statusAnnouncement={statusAnnouncement}
        constraints={mergedConstraints}
        companySelectRef={companySelectRef}
        newCompanyNameRef={newCompanyNameRef}
        newCompanyLocationRef={newCompanyLocationRef}
        positionTitleRef={positionTitleRef}
        jdContentRef={jdContentRef}
        jdSourceRef={jdSourceRef}
        referenceDateRef={referenceDateRef}
        advancedDetailsRef={advancedDetailsRef}
        submitButtonRef={submitButtonRef}
        errorSummaryRef={errorSummaryRef}
        closeConfirmRef={closeConfirmRef}
        titleRef={titleRef}
        onSubmit={() => {
          void handleSubmit();
        }}
        onRequestClose={handleRequestClose}
        onConfirmPartialClose={handleConfirmPartialClose}
        onCancelPartialClose={() => {
          setCloseConfirmVisible(false);
        }}
        onResetDraft={handleResetDraft}
        onOpenCreatedCompany={(targetCompanyId) => {
          skipRestoreFocusRef.current = true;
          onOpenCreatedCompany?.(targetCompanyId);
        }}
        onOpenCreatedPosition={handleOpenCreatedPosition}
        onCompanySearchChange={(value) => {
          setCompanySearch(value);
          if (error?.step === "company") setError(null);
        }}
        onClearCompanySearch={() => {
          setCompanySearch("");
          setDebouncedCompanySearch("");
          if (error?.step === "company") setError(null);
        }}
        onLoadMoreCompanies={() => {
          void handleLoadMoreCompanies();
        }}
        onRetryCompanies={() => {
          setLoadAttempt((value) => value + 1);
        }}
        onUseDefaultCompany={() => {
          setCompaniesError(null);
          setCompanyMode("existing");
          setSelectedCompanyOption(null);
          selectedCompanyRef.current = null;
          settleSavedCompany();
          setExistingCompanyId(defaultCompanyId ?? "");
        }}
        onCompanyModeChange={(mode) => {
          // A failed list stays reported in both modes, each with its retry.
          setCompanyMode(mode);
          // The notice on screen follows the mode; the line is not reread.
          setAnnounceUnavailableCompany(false);
          if (
            mode === "existing" &&
            !existingCompanyId &&
            !savedCompanyUnavailable &&
            companies[0]
          ) {
            setExistingCompanyId(companies[0].id);
          }
          if (error?.step === "company") setError(null);
        }}
        onExistingCompanyIdChange={(value) => {
          setExistingCompanyId(value);
          if (value === "") {
            setSelectedCompanyOption(null);
            selectedCompanyRef.current = null;
          } else {
            settleSavedCompany();
            const picked =
              companies.find((item) => item.id === value) ??
              (selectedCompanyRef.current?.id === value
                ? selectedCompanyRef.current
                : null);
            if (picked) {
              selectedCompanyRef.current = picked;
              setSelectedCompanyOption({ id: picked.id, name: picked.name });
            }
          }
          if (error?.step === "company") setError(null);
        }}
        onNewCompanyNameChange={(value) => {
          setNewCompanyName(value);
          if (error?.step === "company") setError(null);
        }}
        onNewCompanyLocationChange={(value) => {
          setNewCompanyLocation(value);
          if (error?.step === "company") setError(null);
        }}
        onTitleChange={(value) => {
          setTitle(value);
          if (error?.step === "position") setError(null);
        }}
        onJdContentChange={(value) => {
          setJdContent(value);
          if (
            error?.step === "jd" &&
            (!checkpoint.positionId || error.field === "jdContent")
          ) {
            setError(null);
          }
        }}
        onJdSourceChange={(value) => {
          setJdSource(value);
          if (
            error?.step === "jd" &&
            (!checkpoint.positionId || error.field === "jdSource")
          ) {
            setError(null);
          }
        }}
        onReferenceDateChange={(value) => {
          setReferenceDate(value);
          if (
            error?.step === "jd" &&
            (!checkpoint.positionId || error.field === "referenceDate")
          ) {
            setError(null);
          }
        }}
        onJdStatusChange={setJdStatus}
        onAdvancedOpenChange={setAdvancedOpen}
      />
    </dialog>
  );
}

export function QuickPositionDialog({
  open,
  session,
  permissions,
  defaultCompanyId = null,
  constraints = null,
  checkpoint,
  onCheckpointChange,
  draft = null,
  onDraftChange,
  onOpenChange,
  onPartialClose,
  onOpenCreatedCompany,
  onCreated,
  progressStore,
  returnFocusFallback,
}: QuickPositionDialogProps) {
  if (!open || !canOpenQuickPosition(permissions)) {
    return null;
  }
  return (
    <QuickPositionDialogPanel
      session={session}
      permissions={permissions}
      defaultCompanyId={defaultCompanyId}
      constraints={constraints}
      checkpoint={checkpoint}
      onCheckpointChange={onCheckpointChange}
      draft={draft}
      onDraftChange={onDraftChange}
      onOpenChange={onOpenChange}
      onPartialClose={onPartialClose}
      onOpenCreatedCompany={onOpenCreatedCompany}
      onCreated={onCreated}
      progressStore={progressStore}
      returnFocusFallback={returnFocusFallback}
    />
  );
}
