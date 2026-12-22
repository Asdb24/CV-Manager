import type { RefObject } from "react";
import type { Company } from "@cv/api-client/company";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import type { QuickCreateConstraints } from "./quick-create-flow";
import {
  SAVED_COMPANY_UNAVAILABLE_HINT,
  SAVED_COMPANY_UNAVAILABLE_TITLE,
  type QuickPositionError,
} from "./quick-create-types";

export interface QuickPositionCompanySectionProps {
  idPrefix: string;
  canCreateCompany: boolean;
  companyLocked: boolean;
  lockedCompanyName: string;
  effectiveCompanyMode: "existing" | "new";
  savedCompanyNoticeVisible: boolean;
  companies: readonly Company[];
  companiesLoading: boolean;
  companiesError: string | null;
  companySearch: string;
  companiesNextAfter: string | null;
  loadingMoreCompanies: boolean;
  loadMoreError: string | null;
  defaultCompanyId: string | null;
  existingCompanyId: string;
  newCompanyName: string;
  newCompanyLocation: string;
  pending: boolean;
  error: QuickPositionError | null;
  companySelectError: boolean;
  newCompanyNameError: boolean;
  newCompanyLocationError: boolean;
  constraints?: QuickCreateConstraints | undefined;
  companySelectRef?: RefObject<HTMLButtonElement | null> | undefined;
  newCompanyNameRef?: RefObject<HTMLInputElement | null> | undefined;
  newCompanyLocationRef?: RefObject<HTMLInputElement | null> | undefined;
  onCompanySearchChange?: ((value: string) => void) | undefined;
  onClearCompanySearch?: (() => void) | undefined;
  onLoadMoreCompanies?: (() => void) | undefined;
  onRetryCompanies?: (() => void) | undefined;
  onUseDefaultCompany?: (() => void) | undefined;
  onCompanyModeChange?: ((mode: "existing" | "new") => void) | undefined;
  onExistingCompanyIdChange?: ((value: string) => void) | undefined;
  onNewCompanyNameChange?: ((value: string) => void) | undefined;
  onNewCompanyLocationChange?: ((value: string) => void) | undefined;
}

export function QuickPositionCompanySection({
  idPrefix,
  canCreateCompany,
  companyLocked,
  lockedCompanyName,
  effectiveCompanyMode,
  savedCompanyNoticeVisible,
  companies,
  companiesLoading,
  companiesError,
  companySearch,
  companiesNextAfter,
  loadingMoreCompanies,
  loadMoreError,
  defaultCompanyId,
  existingCompanyId,
  newCompanyName,
  newCompanyLocation,
  pending,
  error,
  companySelectError,
  newCompanyNameError,
  newCompanyLocationError,
  constraints,
  companySelectRef,
  newCompanyNameRef,
  newCompanyLocationRef,
  onCompanySearchChange,
  onClearCompanySearch,
  onLoadMoreCompanies,
  onRetryCompanies,
  onUseDefaultCompany,
  onCompanyModeChange,
  onExistingCompanyIdChange,
  onNewCompanyNameChange,
  onNewCompanyLocationChange,
}: QuickPositionCompanySectionProps) {
  const companySearchId = `${idPrefix}-company-search`;
  const companySelectId = `${idPrefix}-company-select`;
  const companySelectErrorId = `${idPrefix}-company-select-error`;
  const newCompanyNameId = `${idPrefix}-company-name`;
  const newCompanyNameErrorId = `${idPrefix}-company-name-error`;
  const newCompanyLocationId = `${idPrefix}-company-location`;
  const newCompanyLocationErrorId = `${idPrefix}-company-location-error`;

  return (
    <fieldset className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-muted/25 p-4">
      <legend className="px-1.5 text-sm font-semibold text-foreground">
        Công ty khách hàng
      </legend>

      {savedCompanyNoticeVisible && (
        // The dialog's status line reads it when the reopened list finds
        // the company gone; it stays on screen until a company is chosen.
        <UiStateNotice
          kind="conflict"
          live={false}
          className="my-0"
          title={SAVED_COMPANY_UNAVAILABLE_TITLE}
        >
          <p className="m-0 text-sm text-muted-foreground">
            {SAVED_COMPANY_UNAVAILABLE_HINT[effectiveCompanyMode]}
          </p>
        </UiStateNotice>
      )}

      {companyLocked ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-card px-3.5 py-2.5">
          <div className="min-w-0">
            <strong className="block text-sm font-semibold text-foreground">
              {lockedCompanyName}
            </strong>
            <p className="m-0 text-xs text-muted-foreground">
              Công ty đã được xác nhận cho thao tác này.
            </p>
          </div>
          <Badge variant="success">Đã xác nhận</Badge>
        </div>
      ) : effectiveCompanyMode === "existing" ? (
        <div className="grid min-w-0 gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={companySearchId}>Tìm công ty</Label>
              <Input
                id={companySearchId}
                type="search"
                aria-label="Tìm công ty theo tên"
                readOnly={pending}
                value={companySearch}
                placeholder="Tìm công ty theo tên..."
                onChange={(event) => {
                  if (pending) return;
                  onCompanySearchChange?.(event.target.value);
                }}
              />
            </div>

            {!companiesLoading &&
            companiesError === null &&
            companies.length > 0 ? (
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={companySelectId}>
                  Công ty khách hàng{" "}
                  <span className="text-destructive" aria-hidden="true">
                    *
                  </span>
                </Label>
                <Select
                  value={existingCompanyId}
                  disabled={pending}
                  onValueChange={(value) => {
                    onExistingCompanyIdChange?.(value);
                  }}
                >
                  <SelectTrigger
                    {...(companySelectRef ? { ref: companySelectRef } : {})}
                    id={companySelectId}
                    aria-label="Công ty khách hàng"
                    aria-required="true"
                    aria-invalid={companySelectError || undefined}
                    aria-describedby={
                      companySelectError ? companySelectErrorId : undefined
                    }
                  >
                    <SelectValue placeholder="Chọn công ty khách hàng" />
                  </SelectTrigger>
                  <SelectContent data-cv-screen="" position="popper">
                    {companies.map((company) => (
                      <SelectItem key={company.id} value={company.id}>
                        {company.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {companySelectError && error && (
                  <p
                    id={companySelectErrorId}
                    role="alert"
                    className="m-0 text-xs font-medium text-destructive"
                  >
                    {error.message}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex min-w-0 items-end">
                {companiesLoading ? (
                  <p className="m-0 flex min-h-11 items-center text-sm text-muted-foreground">
                    Đang tải danh sách công ty…
                  </p>
                ) : companySearch.trim() !== "" ? (
                  <Button
                    type="button"
                    variant="outline"
                    aria-disabled={pending || undefined}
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
            <UiStateNotice
              kind="error"
              live={false}
              className="my-0"
              title={companiesError}
            >
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-disabled={pending || companiesLoading || undefined}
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
                    variant="outline"
                    aria-disabled={pending || undefined}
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
                    variant="outline"
                    aria-disabled={pending || undefined}
                    onClick={() => {
                      if (pending) return;
                      onCompanyModeChange?.("new");
                    }}
                  >
                    Tạo công ty mới
                  </Button>
                )}
              </div>
            </UiStateNotice>
          ) : companies.length > 0 ? (
            <>
              {(companySearch.trim() !== "" ||
                companiesNextAfter !== null ||
                canCreateCompany) && (
                <div className="flex flex-wrap items-center gap-2">
                  {companySearch.trim() !== "" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-disabled={pending || undefined}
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
                      variant="outline"
                      size="sm"
                      aria-disabled={
                        pending || loadingMoreCompanies || undefined
                      }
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
                      variant="outline"
                      size="sm"
                      aria-disabled={pending || undefined}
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
                <UiStateNotice
                  kind="error"
                  className="my-0"
                  title={loadMoreError}
                />
              )}
            </>
          ) : companySearch.trim() !== "" ? (
            <UiStateNotice
              kind="empty"
              live={false}
              className="my-0"
              title="Không tìm thấy công ty phù hợp"
            >
              <p className="m-0 text-sm text-muted-foreground">
                Thử từ khóa khác hoặc tạo công ty mới nếu bạn có quyền.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-disabled={pending || undefined}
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
                    variant="outline"
                    aria-disabled={pending || undefined}
                    onClick={() => {
                      if (pending) return;
                      onCompanyModeChange?.("new");
                    }}
                  >
                    Tạo công ty mới
                  </Button>
                )}
              </div>
            </UiStateNotice>
          ) : companiesLoading ? null : existingCompanyId !== "" ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-card px-3.5 py-2.5">
              <p className="m-0 text-sm text-muted-foreground">
                Đang dùng công ty hiện tại trong không gian làm việc.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-disabled={pending || undefined}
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
                    variant="outline"
                    aria-disabled={pending || undefined}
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
            <UiStateNotice
              kind="empty"
              live={false}
              className="my-0"
              title="Chưa có công ty đang hoạt động để chọn"
            >
              <p className="m-0 text-sm text-muted-foreground">
                Liên hệ người quản trị để thêm công ty hoặc kiểm tra quyền tạo
                công ty mới.
              </p>
            </UiStateNotice>
          )}
        </div>
      ) : (
        <div className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm font-semibold text-foreground">
              Thông tin công ty mới
            </strong>
            {(companies.length > 0 || companySearch.trim() !== "") && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-disabled={pending || undefined}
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
            <UiStateNotice
              kind="info"
              live={false}
              className="my-0"
              title="Chưa tải được danh sách công ty có sẵn"
            >
              <p className="m-0 text-sm text-muted-foreground">
                Bạn vẫn tạo được công ty mới. Tải lại danh sách nếu muốn chọn
                công ty có sẵn.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-disabled={pending || companiesLoading || undefined}
                  onClick={() => {
                    if (pending || companiesLoading) return;
                    onRetryCompanies?.();
                  }}
                >
                  Thử lại tải công ty
                </Button>
              </div>
            </UiStateNotice>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={newCompanyNameId}>
                Tên công ty{" "}
                <span className="text-destructive" aria-hidden="true">
                  *
                </span>
              </Label>
              <Input
                {...(newCompanyNameRef ? { ref: newCompanyNameRef } : {})}
                id={newCompanyNameId}
                aria-label="Tên công ty"
                required
                readOnly={pending}
                value={newCompanyName}
                maxLength={constraints?.companyNameMaxLength}
                aria-invalid={newCompanyNameError || undefined}
                aria-describedby={
                  newCompanyNameError ? newCompanyNameErrorId : undefined
                }
                placeholder="Nhập tên công ty khách hàng"
                onChange={(event) => {
                  if (pending) return;
                  onNewCompanyNameChange?.(event.target.value);
                }}
              />
              {newCompanyNameError && error && (
                <p
                  id={newCompanyNameErrorId}
                  role="alert"
                  className="m-0 text-xs font-medium text-destructive"
                >
                  {error.message}
                </p>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={newCompanyLocationId}>Văn phòng / địa điểm</Label>
              <Input
                {...(newCompanyLocationRef
                  ? { ref: newCompanyLocationRef }
                  : {})}
                id={newCompanyLocationId}
                aria-label="Văn phòng / địa điểm"
                readOnly={pending}
                value={newCompanyLocation}
                maxLength={constraints?.companyLocationMaxLength}
                aria-invalid={newCompanyLocationError || undefined}
                aria-describedby={
                  newCompanyLocationError
                    ? newCompanyLocationErrorId
                    : undefined
                }
                placeholder="Ví dụ: Hà Nội, TP.HCM (không bắt buộc)"
                onChange={(event) => {
                  if (pending) return;
                  onNewCompanyLocationChange?.(event.target.value);
                }}
              />
              {newCompanyLocationError && error && (
                <p
                  id={newCompanyLocationErrorId}
                  role="alert"
                  className="m-0 text-xs font-medium text-destructive"
                >
                  {error.message}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </fieldset>
  );
}
