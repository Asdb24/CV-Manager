import { useId } from "react";
import { cn } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { DEFAULT_JD_SOURCE } from "./quick-create-flow";
import { QuickPositionCompanySection } from "./quick-create-company";
import { QuickPositionFeedbackNotices } from "./quick-create-notices";
import {
  JD_STATUS_OPTIONS,
  SAVED_COMPANY_UNAVAILABLE_ANNOUNCEMENT,
  type QuickPositionFormContentProps,
} from "./quick-create-types";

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
  const positionTitleId = `${idPrefix}-position-title`;
  const positionTitleHintId = `${idPrefix}-position-title-hint`;
  const positionTitleErrorId = `${idPrefix}-position-title-error`;
  const jdContentId = `${idPrefix}-jd-content`;
  const jdContentHintId = `${idPrefix}-jd-content-hint`;
  const jdContentErrorId = `${idPrefix}-jd-content-error`;
  const jdSourceId = `${idPrefix}-jd-source`;
  const jdSourceErrorId = `${idPrefix}-jd-source-error`;
  const refDateId = `${idPrefix}-ref-date`;
  const refDateHintId = `${idPrefix}-ref-date-hint`;
  const refDateErrorId = `${idPrefix}-ref-date-error`;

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
    <div className="grid min-w-0 gap-4">
      <header className="flex flex-col gap-1.5">
        <h2
          ref={titleRef}
          id={titleId}
          tabIndex={-1}
          className="m-0 text-lg font-semibold leading-snug text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Tạo vị trí nhanh
        </h2>
        <p id={descriptionId} className="m-0 text-sm text-muted-foreground">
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
          companiesNextAfter={companiesNextAfter}
          loadingMoreCompanies={loadingMoreCompanies}
          loadMoreError={loadMoreError}
          defaultCompanyId={defaultCompanyId}
          existingCompanyId={existingCompanyId}
          newCompanyName={newCompanyName}
          newCompanyLocation={newCompanyLocation}
          pending={pending}
          error={error}
          companySelectError={companySelectError}
          newCompanyNameError={newCompanyNameError}
          newCompanyLocationError={newCompanyLocationError}
          constraints={constraints}
          companySelectRef={companySelectRef}
          newCompanyNameRef={newCompanyNameRef}
          newCompanyLocationRef={newCompanyLocationRef}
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
              ? "Đã lưu mô tả công việc."
              : "Có thể để trống và bổ sung sau trong màn hình chi tiết vị trí."}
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

        {!jdLocked && (
          <div className="grid min-w-0 gap-2">
            <div
              role="radiogroup"
              aria-label="Trạng thái mô tả công việc"
              className="grid gap-2.5 sm:grid-cols-2"
            >
              {JD_STATUS_OPTIONS.map((option, index) => {
                const selected = jdStatus === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    data-cv-primitive=""
                    aria-checked={selected}
                    tabIndex={selected ? 0 : -1}
                    disabled={pending}
                    className={cn(
                      "flex min-h-11 cursor-pointer flex-col gap-1 rounded-[var(--radius,0.5rem)] border p-3 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50",
                      selected
                        ? "is-selected border-primary bg-accent/60 text-foreground ring-1 ring-primary forced-colors:outline-2 forced-colors:outline-[Highlight]"
                        : "border-border bg-card text-foreground hover:bg-accent/35",
                    )}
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
                    <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <span
                        className={cn(
                          "inline-flex size-5 shrink-0 items-center justify-center rounded-full border text-xs font-bold",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-input bg-background text-transparent",
                        )}
                        aria-hidden="true"
                      >
                        {selected ? "✓" : ""}
                      </span>
                      <span>{option.title}</span>
                    </span>
                    <span className="pl-7 text-xs text-muted-foreground">
                      {option.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
            {!hasJdContent && (
              <p className="m-0 text-xs text-muted-foreground">
                Trạng thái JD được áp dụng khi bạn nhập nội dung mô tả công
                việc.
              </p>
            )}
          </div>
        )}

        <details
          ref={advancedDetailsRef}
          className="rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 px-4 py-2.5"
          open={advancedOpen}
          onToggle={(event) => {
            onAdvancedOpenChange?.(event.currentTarget.open);
          }}
        >
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
            Tùy chọn nâng cao (Nguồn JD, ngày tham chiếu)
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
              <Label htmlFor={refDateId}>Ngày tham chiếu cố định</Label>
              <Input
                {...(referenceDateRef ? { ref: referenceDateRef } : {})}
                id={refDateId}
                aria-label="Ngày tham chiếu cố định"
                disabled={jdLocked}
                readOnly={pending}
                value={referenceDate}
                aria-invalid={referenceDateError || undefined}
                aria-describedby={
                  referenceDateError ? refDateErrorId : refDateHintId
                }
                placeholder="YYYY-MM-DD"
                onChange={(event) => {
                  if (pending) return;
                  onReferenceDateChange?.(event.target.value);
                }}
              />
              <p
                id={refDateHintId}
                className="m-0 text-xs text-muted-foreground"
              >
                Định dạng YYYY-MM-DD hoặc để trống nếu không dùng ngày.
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
