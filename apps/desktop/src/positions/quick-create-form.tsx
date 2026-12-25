import { useId } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { DEFAULT_JD_SOURCE } from "./quick-create-flow";
import { QuickPositionCompanySection } from "./quick-create-company";
import { QuickPositionFeedbackNotices } from "./quick-create-notices";
import {
  SAVED_COMPANY_UNAVAILABLE_ANNOUNCEMENT,
  type QuickPositionFormContentProps,
} from "./quick-create-types";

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
  defaultCompany = null,
  companyChanging = true,
  companyListOpen = false,
  selectedCompanyName,
  companyMode,
  existingCompanyId,
  newCompanyName,
  newCompanyLocation,
  title,
  jdContent,
  jdSource,
  jdUsageRight,
  referenceDate,
  checkpoint,
  pending = false,
  error = null,
  advancedOpen = false,
  closeConfirmVisible = false,
  statusAnnouncement,
  constraints,
  companyInputRef,
  newCompanyNameRef,
  newCompanyLocationRef,
  positionTitleRef,
  jdContentRef,
  jdSourceRef,
  jdUsageRightRef,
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
  onStartChangeCompany,
  onCompanyListOpenChange,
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
  onJdUsageRightChange,
  onReferenceDateChange,
  onAdvancedOpenChange,
}: QuickPositionFormContentProps) {
  const idPrefix = useId();
  const titleId = titleIdProp ?? `${idPrefix}-dialog-title`;
  const descriptionId = descriptionIdProp ?? `${idPrefix}-dialog-description`;
  const positionTitleId = `${idPrefix}-position-title`;
  const positionTitleHintId = `${idPrefix}-position-title-hint`;
  const positionTitleErrorId = `${idPrefix}-position-title-error`;
  const jdContentId = `${idPrefix}-jd-content`;
  const jdContentHintId = `${idPrefix}-jd-content-hint`;
  const jdContentErrorId = `${idPrefix}-jd-content-error`;
  const jdUsageRightId = `${idPrefix}-jd-usage-right`;
  const jdUsageRightHintId = `${idPrefix}-jd-usage-right-hint`;
  const jdUsageRightErrorId = `${idPrefix}-jd-usage-right-error`;
  const jdSourceId = `${idPrefix}-jd-source`;
  const jdSourceErrorId = `${idPrefix}-jd-source-error`;
  const refDateId = `${idPrefix}-ref-date`;
  const refDateHintId = `${idPrefix}-ref-date-hint`;
  const refDateErrorId = `${idPrefix}-ref-date-error`;

  const companyLocked = checkpoint.companyId !== null;
  const positionLocked = checkpoint.positionId !== null;
  const jdLocked = checkpoint.jdSaved;
  const sourceLocked = checkpoint.sourceSaved;
  const hasPartialCreation = companyLocked || positionLocked;
  const effectiveCompanyMode: "existing" | "new" =
    canCreateCompany || companyLocked ? companyMode : "existing";
  const positionPartialFailure =
    companyLocked && !positionLocked && error?.step === "position";
  const jdPartialFailure = positionLocked && !jdLocked && error?.step === "jd";
  // The created position was archived, removed or changed elsewhere: the same
  // JD request keeps failing, so only opening it or starting over helps.
  const jdStale = jdPartialFailure && error.stale === true;

  const savedCompanyNoticeVisible = !companyLocked && savedCompanyUnavailable;
  const compactCompanyMode =
    !companyLocked &&
    effectiveCompanyMode === "existing" &&
    !savedCompanyNoticeVisible &&
    defaultCompany !== null &&
    defaultCompany.name.trim() !== "" &&
    !companyChanging &&
    existingCompanyId === defaultCompany.id;

  const companySelectError =
    !companyLocked &&
    effectiveCompanyMode === "existing" &&
    !compactCompanyMode &&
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
  const jdUsageRightError = !sourceLocked && error?.field === "jdUsageRight";
  const jdFieldError = referenceDateError || jdSourceError || jdContentError;

  const effectiveSearchHasNoMatches =
    searchHasNoMatches ??
    (effectiveCompanyMode === "existing" &&
      !companyLocked &&
      !compactCompanyMode &&
      !companiesLoading &&
      companiesError === null &&
      companySearch.trim() !== "" &&
      companies.length === 0);

  const lockedCompanyName =
    checkpoint.companyName ??
    companies.find((item) => item.id === checkpoint.companyId)?.name ??
    (defaultCompany?.id === checkpoint.companyId
      ? defaultCompany.name
      : undefined) ??
    (newCompanyName.trim() || "Công ty đã xác nhận");

  const canOpenCreatedCompany =
    companyLocked && !positionLocked && checkpoint.companyId !== null;
  const canOpenCreatedPosition =
    positionLocked &&
    !jdLocked &&
    checkpoint.companyId !== null &&
    checkpoint.positionId !== null;

  // Only choosing an existing company from the list waits on loading or errors;
  // compact company-page mode, a new company, or a locked step do not.
  const companyListNeeded =
    !companyLocked &&
    effectiveCompanyMode === "existing" &&
    !compactCompanyMode;
  const submitDisabled =
    pending ||
    jdStale ||
    (companyListNeeded && (companiesLoading || companiesError !== null)) ||
    (companyListNeeded && savedCompanyUnavailable) ||
    effectiveSearchHasNoMatches ||
    (companyListNeeded && companies.length === 0 && existingCompanyId === "");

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
      : companyLocked || compactCompanyMode
        ? ""
        : companyListAnnouncement({
            mode: effectiveCompanyMode,
            loading: companiesLoading,
            loadingMore: loadingMoreCompanies,
            error: companiesError,
            savedCompanyGone: savedCompanyNoticeVisible,
            listOpen: companyListOpen,
            search: companySearch,
            count: companies.length,
            nextAfter: companiesNextAfter,
          }));

  return (
    <div className="grid min-w-0 gap-4">
      <header className="flex flex-col gap-1.5">
        <h2
          ref={titleRef}
          id={titleId}
          tabIndex={-1}
          className="m-0 text-lg font-semibold leading-snug text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Tạo vị trí
        </h2>
        <p id={descriptionId} className="m-0 text-sm text-muted-foreground">
          {canCreateCompany
            ? "Chọn công ty, nhập tên vị trí và mô tả công việc; mô tả công việc được duyệt và ghi làm nguồn trong cùng lần bấm."
            : "Chọn công ty hiện có, nhập tên vị trí và mô tả công việc; mô tả công việc được duyệt và ghi làm nguồn trong cùng lần bấm."}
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
        className="grid min-w-0 gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || submitDisabled) return;
          onSubmit?.();
        }}
      >
        <QuickPositionCompanySection
          idPrefix={idPrefix}
          canCreateCompany={canCreateCompany}
          companyLocked={companyLocked}
          lockedCompanyName={lockedCompanyName}
          effectiveCompanyMode={effectiveCompanyMode}
          savedCompanyNoticeVisible={savedCompanyNoticeVisible}
          companies={companies}
          companiesLoading={companiesLoading}
          companiesError={companiesError}
          companySearch={companySearch}
          searchHasNoMatches={effectiveSearchHasNoMatches}
          companiesNextAfter={companiesNextAfter}
          loadingMoreCompanies={loadingMoreCompanies}
          loadMoreError={loadMoreError}
          defaultCompanyId={defaultCompanyId}
          defaultCompany={defaultCompany}
          companyChanging={companyChanging}
          companyListOpen={companyListOpen}
          selectedCompanyName={selectedCompanyName}
          existingCompanyId={existingCompanyId}
          newCompanyName={newCompanyName}
          newCompanyLocation={newCompanyLocation}
          pending={pending}
          error={error}
          companySelectError={companySelectError}
          newCompanyNameError={newCompanyNameError}
          newCompanyLocationError={newCompanyLocationError}
          constraints={constraints}
          companyInputRef={companyInputRef}
          newCompanyNameRef={newCompanyNameRef}
          newCompanyLocationRef={newCompanyLocationRef}
          onStartChangeCompany={onStartChangeCompany}
          onCompanyListOpenChange={onCompanyListOpenChange}
          onCompanySearchChange={onCompanySearchChange}
          onClearCompanySearch={onClearCompanySearch}
          onLoadMoreCompanies={onLoadMoreCompanies}
          onRetryCompanies={onRetryCompanies}
          onUseDefaultCompany={onUseDefaultCompany}
          onCompanyModeChange={onCompanyModeChange}
          onExistingCompanyIdChange={onExistingCompanyIdChange}
          onNewCompanyNameChange={onNewCompanyNameChange}
          onNewCompanyLocationChange={onNewCompanyLocationChange}
        />

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={positionTitleId}>
            Tên vị trí tuyển dụng{" "}
            <span className="text-destructive" aria-hidden="true">
              *
            </span>
          </Label>
          <Input
            {...(positionTitleRef ? { ref: positionTitleRef } : {})}
            id={positionTitleId}
            aria-label="Tên vị trí tuyển dụng"
            required
            disabled={positionLocked}
            readOnly={pending}
            value={title}
            maxLength={constraints?.titleMaxLength}
            aria-invalid={positionFieldError || undefined}
            aria-describedby={
              positionFieldError
                ? positionTitleErrorId
                : positionLocked
                  ? positionTitleHintId
                  : undefined
            }
            placeholder="Ví dụ: Kỹ sư Backend, Kế toán tổng hợp"
            onChange={(event) => {
              if (pending) return;
              onTitleChange?.(event.target.value);
            }}
          />
          {positionLocked && (
            <p
              id={positionTitleHintId}
              className="m-0 text-xs text-muted-foreground"
            >
              Đã tạo vị trí; giữ nguyên tên để không tạo trùng khi thử lại bước
              sau.
            </p>
          )}
          {positionFieldError && (
            <p
              id={positionTitleErrorId}
              role="alert"
              className="m-0 text-xs font-medium text-destructive"
            >
              {error.message}
            </p>
          )}
          {positionLocked && (
            <p className="m-0 text-xs font-semibold text-success">
              Đã tạo vị trí thành công.
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={jdContentId}>Nội dung mô tả công việc (JD)</Label>
          <Textarea
            {...(jdContentRef ? { ref: jdContentRef } : {})}
            id={jdContentId}
            aria-label="Nội dung mô tả công việc (JD)"
            rows={3}
            className="min-h-24 resize-y"
            disabled={jdLocked}
            readOnly={pending}
            value={jdContent}
            maxLength={constraints?.jdContentMaxLength}
            aria-invalid={jdContentError || undefined}
            aria-describedby={
              jdContentError ? jdContentErrorId : jdContentHintId
            }
            placeholder="Dán hoặc nhập yêu cầu công việc, kinh nghiệm, trách nhiệm chính…"
            onChange={(event) => {
              if (pending) return;
              onJdContentChange?.(event.target.value);
            }}
          />
          <p id={jdContentHintId} className="m-0 text-xs text-muted-foreground">
            {jdLocked
              ? "Đã duyệt mô tả công việc."
              : "Khi có nội dung, mô tả công việc sẽ được duyệt và ghi làm nguồn tham khảo luôn. Có thể để trống và bổ sung sau."}
          </p>
          {jdContentError && (
            <p
              id={jdContentErrorId}
              role="alert"
              className="m-0 text-xs font-medium text-destructive"
            >
              {error.message}
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={jdUsageRightId}>Quyền sử dụng JD</Label>
          <Input
            {...(jdUsageRightRef ? { ref: jdUsageRightRef } : {})}
            id={jdUsageRightId}
            aria-label="Quyền sử dụng JD"
            disabled={sourceLocked}
            readOnly={pending}
            value={jdUsageRight}
            maxLength={constraints?.jdUsageRightMaxLength}
            aria-invalid={jdUsageRightError || undefined}
            aria-describedby={
              jdUsageRightError ? jdUsageRightErrorId : jdUsageRightHintId
            }
            onChange={(event) => {
              if (pending) return;
              onJdUsageRightChange?.(event.target.value);
            }}
          />
          <p
            id={jdUsageRightHintId}
            className="m-0 text-xs text-muted-foreground"
          >
            {sourceLocked
              ? "Đã ghi mô tả công việc làm nguồn đã duyệt."
              : "Sửa câu này nếu khách hàng nêu điều kiện sử dụng khác."}
          </p>
          {jdUsageRightError && (
            <p
              id={jdUsageRightErrorId}
              role="alert"
              className="m-0 text-xs font-medium text-destructive"
            >
              {error.message}
            </p>
          )}
        </div>

        <details
          ref={advancedDetailsRef}
          className="rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 px-4 py-2.5"
          open={advancedOpen}
          onToggle={(event) => {
            onAdvancedOpenChange?.(event.currentTarget.open);
          }}
        >
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
            Nâng cao
          </summary>
          <div className="mt-3 grid gap-3 pb-1 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={jdSourceId}>Nguồn JD</Label>
              <Input
                {...(jdSourceRef ? { ref: jdSourceRef } : {})}
                id={jdSourceId}
                aria-label="Nguồn JD"
                disabled={jdLocked}
                readOnly={pending}
                value={jdSource}
                maxLength={constraints?.jdSourceMaxLength}
                aria-invalid={jdSourceError || undefined}
                aria-describedby={jdSourceError ? jdSourceErrorId : undefined}
                placeholder={`Mặc định: ${DEFAULT_JD_SOURCE}`}
                onChange={(event) => {
                  if (pending) return;
                  onJdSourceChange?.(event.target.value);
                }}
              />
              {jdSourceError && (
                <p
                  id={jdSourceErrorId}
                  role="alert"
                  className="m-0 text-xs font-medium text-destructive"
                >
                  {error.message}
                </p>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={refDateId}>
                Tính số năm kinh nghiệm đến ngày
              </Label>
              <Input
                {...(referenceDateRef ? { ref: referenceDateRef } : {})}
                id={refDateId}
                type="date"
                aria-label="Tính số năm kinh nghiệm đến ngày"
                disabled={jdLocked}
                readOnly={pending}
                value={referenceDate}
                aria-invalid={referenceDateError || undefined}
                aria-describedby={
                  referenceDateError ? refDateErrorId : refDateHintId
                }
                onChange={(event) => {
                  if (pending) return;
                  onReferenceDateChange?.(event.target.value);
                }}
              />
              <p
                id={refDateHintId}
                className="m-0 text-xs text-muted-foreground"
              >
                Để trống nếu không cần.
              </p>
              {referenceDateError && (
                <p
                  id={refDateErrorId}
                  role="alert"
                  className="m-0 text-xs font-medium text-destructive"
                >
                  {error.message}
                </p>
              )}
            </div>
          </div>
        </details>

        <QuickPositionFeedbackNotices
          pending={pending}
          checkpoint={checkpoint}
          error={error}
          companySelectError={companySelectError}
          newCompanyNameError={newCompanyNameError}
          newCompanyLocationError={newCompanyLocationError}
          positionFieldError={positionFieldError}
          jdFieldError={jdFieldError}
          jdUsageRightError={jdUsageRightError}
          closeConfirmVisible={closeConfirmVisible}
          errorSummaryRef={errorSummaryRef}
          closeConfirmRef={closeConfirmRef}
          onCancelPartialClose={onCancelPartialClose}
          onConfirmPartialClose={onConfirmPartialClose}
        />

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button
            type="button"
            variant="outline"
            aria-disabled={pending || undefined}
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
              variant="outline"
              aria-disabled={pending || undefined}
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
              variant="outline"
              aria-disabled={pending || undefined}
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
              variant="outline"
              aria-disabled={pending || undefined}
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
            variant="default"
            aria-disabled={submitDisabled || undefined}
          >
            {submitLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
