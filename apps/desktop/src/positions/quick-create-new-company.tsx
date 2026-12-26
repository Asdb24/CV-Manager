import type { RefObject } from "react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import type { QuickCreateConstraints } from "./quick-create-validation";
import type { QuickPositionError } from "./quick-create-types";

export interface QuickPositionNewCompanyFieldsProps {
  idPrefix: string;
  companiesCount: number;
  companySearch: string;
  companiesLoading: boolean;
  companiesError: string | null;
  newCompanyName: string;
  newCompanyLocation: string;
  pending: boolean;
  error: QuickPositionError | null;
  newCompanyNameError: boolean;
  newCompanyLocationError: boolean;
  constraints?: QuickCreateConstraints | undefined;
  newCompanyNameRef?: RefObject<HTMLInputElement | null> | undefined;
  newCompanyLocationRef?: RefObject<HTMLInputElement | null> | undefined;
  onCompanyModeChange?: ((mode: "existing" | "new") => void) | undefined;
  onRetryCompanies?: (() => void) | undefined;
  onNewCompanyNameChange?: ((value: string) => void) | undefined;
  onNewCompanyLocationChange?: ((value: string) => void) | undefined;
}

export function QuickPositionNewCompanyFields({
  idPrefix,
  companiesCount,
  companySearch,
  companiesLoading,
  companiesError,
  newCompanyName,
  newCompanyLocation,
  pending,
  error,
  newCompanyNameError,
  newCompanyLocationError,
  constraints,
  newCompanyNameRef,
  newCompanyLocationRef,
  onCompanyModeChange,
  onRetryCompanies,
  onNewCompanyNameChange,
  onNewCompanyLocationChange,
}: QuickPositionNewCompanyFieldsProps) {
  const newCompanyNameId = `${idPrefix}-company-name`;
  const newCompanyNameErrorId = `${idPrefix}-company-name-error`;
  const newCompanyLocationId = `${idPrefix}-company-location`;
  const newCompanyLocationErrorId = `${idPrefix}-company-location-error`;

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm font-semibold text-foreground">
          Thông tin công ty mới
        </strong>
        {(companiesCount > 0 || companySearch.trim() !== "") && (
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
            Vẫn tạo được công ty mới bên dưới.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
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
            {...(newCompanyLocationRef ? { ref: newCompanyLocationRef } : {})}
            id={newCompanyLocationId}
            aria-label="Văn phòng / địa điểm"
            readOnly={pending}
            value={newCompanyLocation}
            maxLength={constraints?.companyLocationMaxLength}
            aria-invalid={newCompanyLocationError || undefined}
            aria-describedby={
              newCompanyLocationError ? newCompanyLocationErrorId : undefined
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
  );
}

export interface QuickPositionCompanyListStatusProps {
  companiesCount: number;
  companiesLoading: boolean;
  companiesError: string | null;
  searchHasNoMatches: boolean;
  showDropdown: boolean;
  defaultCompanyId: string | null;
  existingCompanyId: string;
  canCreateCompany: boolean;
  pending: boolean;
  onRetryCompanies?: (() => void) | undefined;
  onUseDefaultCompany: () => void;
  onClearSearchAndOpen: () => void;
  onOpenNewCompany: () => void;
}

export function QuickPositionCompanyListStatus({
  companiesCount,
  companiesLoading,
  companiesError,
  searchHasNoMatches,
  showDropdown,
  defaultCompanyId,
  existingCompanyId,
  canCreateCompany,
  pending,
  onRetryCompanies,
  onUseDefaultCompany,
  onClearSearchAndOpen,
  onOpenNewCompany,
}: QuickPositionCompanyListStatusProps) {
  if (companiesError !== null) {
    // Stays while a retry loads, so its focused retry is not
    // removed; the status line reads the loading and the outcome.
    return (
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
            size="sm"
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
              size="sm"
              aria-disabled={pending || undefined}
              onClick={() => {
                if (pending) return;
                onUseDefaultCompany();
              }}
            >
              Dùng công ty hiện tại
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
                onOpenNewCompany();
              }}
            >
              + Thêm công ty mới
            </Button>
          )}
        </div>
      </UiStateNotice>
    );
  }
  if (searchHasNoMatches) {
    return (
      <UiStateNotice
        kind="empty"
        live={false}
        className="my-0"
        title="Không tìm thấy công ty phù hợp"
      >
        <p className="m-0 text-sm text-muted-foreground">
          Thử từ khóa khác hoặc thêm công ty mới nếu bạn có quyền.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={pending || undefined}
            onClick={() => {
              if (pending) return;
              onClearSearchAndOpen();
            }}
          >
            Xóa từ khóa
          </Button>
          {canCreateCompany && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={pending || undefined}
              onClick={() => {
                if (pending) return;
                onOpenNewCompany();
              }}
            >
              + Thêm công ty mới
            </Button>
          )}
        </div>
      </UiStateNotice>
    );
  }
  if (companiesLoading && !showDropdown) {
    return (
      <p className="m-0 text-sm text-muted-foreground">
        Đang tải danh sách công ty…
      </p>
    );
  }
  if (companiesCount === 0 && !companiesLoading) {
    if (existingCompanyId !== "") {
      return (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-card px-3.5 py-2.5">
          <p className="m-0 text-sm text-muted-foreground">
            Đang dùng công ty hiện tại trong không gian làm việc.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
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
                size="sm"
                aria-disabled={pending || undefined}
                onClick={() => {
                  if (pending) return;
                  onOpenNewCompany();
                }}
              >
                + Thêm công ty mới
              </Button>
            )}
          </div>
        </div>
      );
    }
    return (
      <UiStateNotice
        kind="empty"
        live={false}
        className="my-0"
        title="Chưa có công ty đang hoạt động để chọn"
      >
        <p className="m-0 text-sm text-muted-foreground">
          Liên hệ quản trị viên để thêm công ty hoặc cấp quyền tạo.
        </p>
      </UiStateNotice>
    );
  }
  return null;
}
