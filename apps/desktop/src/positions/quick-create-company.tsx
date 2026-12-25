import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { IconCheck, IconChevronDown } from "@tabler/icons-react";
import type { Company } from "@cv/api-client/company";
import { cn, UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import type { QuickCreateConstraints } from "./quick-create-flow";
import {
  QuickPositionCompanyListStatus,
  QuickPositionNewCompanyFields,
} from "./quick-create-new-company";
import {
  SAVED_COMPANY_UNAVAILABLE_HINT,
  SAVED_COMPANY_UNAVAILABLE_TITLE,
  type QuickPositionCompanyOption,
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
  searchHasNoMatches: boolean;
  companiesNextAfter: string | null;
  loadingMoreCompanies: boolean;
  loadMoreError: string | null;
  defaultCompanyId: string | null;
  defaultCompany?: QuickPositionCompanyOption | null | undefined;
  companyChanging?: boolean | undefined;
  companyListOpen?: boolean | undefined;
  selectedCompanyName?: string | undefined;
  existingCompanyId: string;
  newCompanyName: string;
  newCompanyLocation: string;
  pending: boolean;
  error: QuickPositionError | null;
  companySelectError: boolean;
  newCompanyNameError: boolean;
  newCompanyLocationError: boolean;
  constraints?: QuickCreateConstraints | undefined;
  companyInputRef?: RefObject<HTMLInputElement | null> | undefined;
  newCompanyNameRef?: RefObject<HTMLInputElement | null> | undefined;
  newCompanyLocationRef?: RefObject<HTMLInputElement | null> | undefined;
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
  searchHasNoMatches,
  companiesNextAfter,
  loadingMoreCompanies,
  loadMoreError,
  defaultCompanyId,
  defaultCompany = null,
  companyChanging = true,
  companyListOpen: companyListOpenProp,
  selectedCompanyName: selectedCompanyNameProp,
  existingCompanyId,
  newCompanyName,
  newCompanyLocation,
  pending,
  error,
  companySelectError,
  newCompanyNameError,
  newCompanyLocationError,
  constraints,
  companyInputRef,
  newCompanyNameRef,
  newCompanyLocationRef,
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
}: QuickPositionCompanySectionProps) {
  const comboboxWrapperRef = useRef<HTMLDivElement>(null);
  const [localListOpen, setLocalListOpen] = useState(false);
  const [typingSearch, setTypingSearch] = useState(() => companySearch !== "");
  const [activeIndex, setActiveIndex] = useState(-1);

  const listOpen = companyListOpenProp ?? localListOpen;
  const setListOpen = (next: boolean) => {
    if (onCompanyListOpenChange) {
      onCompanyListOpenChange(next);
    } else {
      setLocalListOpen(next);
    }
  };

  useEffect(() => {
    if (companySearch !== "") {
      setTypingSearch(true);
    } else if (!listOpen) {
      setTypingSearch(false);
    }
  }, [companySearch, listOpen]);

  useEffect(() => {
    if (!listOpen) {
      setActiveIndex(-1);
      return;
    }
    if (companies.length === 0) {
      setActiveIndex(-1);
      return;
    }
    setActiveIndex((current) => {
      if (current >= 0 && current < companies.length) return current;
      const selectedIdx = companies.findIndex(
        (item) => item.id === existingCompanyId,
      );
      return selectedIdx >= 0 ? selectedIdx : 0;
    });
  }, [listOpen, companies, existingCompanyId]);

  const companyInputId = `${idPrefix}-company-combobox`;
  const companyListboxId = `${idPrefix}-company-listbox`;
  const companySelectErrorId = `${idPrefix}-company-select-error`;

  const resolvedSelectedName =
    selectedCompanyNameProp ??
    companies.find((item) => item.id === existingCompanyId)?.name ??
    (defaultCompany?.id === existingCompanyId ? defaultCompany.name : "");

  const compactCompanyName =
    !companyLocked &&
    effectiveCompanyMode === "existing" &&
    !savedCompanyNoticeVisible &&
    defaultCompany !== null &&
    defaultCompany.name.trim() !== "" &&
    !companyChanging &&
    existingCompanyId === defaultCompany.id
      ? defaultCompany.name
      : null;

  const showDropdown =
    listOpen && !pending && companiesError === null && !searchHasNoMatches;

  const activeCompany =
    showDropdown && activeIndex >= 0 && activeIndex < companies.length
      ? companies[activeIndex]
      : undefined;
  const activeOptionId = activeCompany
    ? `${idPrefix}-company-opt-${activeCompany.id}`
    : undefined;

  const inputValue = typingSearch ? companySearch : resolvedSelectedName;

  function pickCompany(company: Company) {
    if (pending) return;
    onExistingCompanyIdChange?.(company.id);
    onClearCompanySearch?.();
    setTypingSearch(false);
    setListOpen(false);
    setActiveIndex(-1);
  }

  function handleComboboxKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (pending) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!listOpen) {
        setListOpen(true);
        const selectedIdx = companies.findIndex(
          (item) => item.id === existingCompanyId,
        );
        setActiveIndex(
          companies.length === 0 ? -1 : selectedIdx >= 0 ? selectedIdx : 0,
        );
        return;
      }
      if (companies.length > 0) {
        setActiveIndex((current) =>
          current < companies.length - 1 ? current + 1 : 0,
        );
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!listOpen) {
        setListOpen(true);
        setActiveIndex(companies.length - 1);
        return;
      }
      if (companies.length > 0) {
        setActiveIndex((current) =>
          current > 0 ? current - 1 : companies.length - 1,
        );
      }
      return;
    }
    if (event.key === "Home" && showDropdown && companies.length > 0) {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === "End" && showDropdown && companies.length > 0) {
      event.preventDefault();
      setActiveIndex(companies.length - 1);
      return;
    }
    if (event.key === "Enter" && showDropdown && activeCompany) {
      event.preventDefault();
      pickCompany(activeCompany);
      return;
    }
    if (event.key === "Escape" && listOpen) {
      event.preventDefault();
      setListOpen(false);
      setActiveIndex(-1);
      if (companySearch.trim() === "") {
        setTypingSearch(false);
      }
    }
  }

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
      ) : compactCompanyName !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-card px-3.5 py-2.5">
          <p className="m-0 text-sm text-foreground">
            Công ty:{" "}
            <strong className="font-semibold">{compactCompanyName}</strong>
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={pending || undefined}
            onClick={() => {
              if (pending) return;
              onStartChangeCompany?.();
            }}
          >
            Đổi
          </Button>
        </div>
      ) : effectiveCompanyMode === "existing" ? (
        <div
          ref={comboboxWrapperRef}
          className="grid min-w-0 gap-2.5"
          onBlur={(event) => {
            const nextFocused = event.relatedTarget;
            const wrapper = comboboxWrapperRef.current;
            if (
              wrapper !== null &&
              typeof Node !== "undefined" &&
              nextFocused instanceof Node &&
              typeof wrapper.contains === "function" &&
              wrapper.contains(nextFocused)
            ) {
              return;
            }
            setListOpen(false);
            setActiveIndex(-1);
            if (companySearch.trim() === "") {
              setTypingSearch(false);
            }
          }}
        >
          {companiesError === null && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor={companyInputId}>
                  Công ty khách hàng{" "}
                  <span className="text-destructive" aria-hidden="true">
                    *
                  </span>
                </Label>
                {canCreateCompany &&
                  !showDropdown &&
                  !searchHasNoMatches &&
                  (companies.length > 0 || companiesLoading) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-disabled={pending || undefined}
                      onClick={() => {
                        if (pending) return;
                        setListOpen(false);
                        onCompanyModeChange?.("new");
                      }}
                    >
                      + Thêm công ty mới
                    </Button>
                  )}
              </div>
              <div className="relative flex min-w-0 items-center">
                <Input
                  {...(companyInputRef ? { ref: companyInputRef } : {})}
                  id={companyInputId}
                  role="combobox"
                  aria-label="Công ty khách hàng"
                  aria-required="true"
                  aria-autocomplete="list"
                  aria-expanded={showDropdown}
                  aria-controls={companyListboxId}
                  aria-activedescendant={activeOptionId}
                  aria-invalid={companySelectError || undefined}
                  aria-describedby={
                    companySelectError ? companySelectErrorId : undefined
                  }
                  autoComplete="off"
                  readOnly={pending}
                  value={inputValue}
                  placeholder="Tìm và chọn công ty khách hàng..."
                  className="pr-10"
                  onClick={() => {
                    if (pending) return;
                    setListOpen(true);
                  }}
                  onChange={(event) => {
                    if (pending) return;
                    const next = event.target.value;
                    setTypingSearch(true);
                    setListOpen(true);
                    onCompanySearchChange?.(next);
                  }}
                  onKeyDown={handleComboboxKeyDown}
                />
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={
                    showDropdown
                      ? "Đóng danh sách công ty"
                      : "Mở danh sách công ty"
                  }
                  disabled={pending}
                  className="absolute right-2 inline-flex size-7 items-center justify-center rounded-[var(--radius,0.5rem)] text-muted-foreground hover:text-foreground disabled:opacity-50"
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    if (pending) return;
                    setListOpen(!listOpen);
                    companyInputRef?.current?.focus();
                  }}
                >
                  <IconChevronDown
                    className={cn(
                      "size-4 transition-transform motion-reduce:transition-none",
                      showDropdown && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </button>
              </div>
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
          )}

          {showDropdown && (
            <div className="grid gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-card p-2 shadow-sm">
              {companiesLoading ? (
                <p className="m-0 px-2 py-1.5 text-sm text-muted-foreground">
                  Đang tải danh sách công ty…
                </p>
              ) : companies.length > 0 ? (
                <div
                  id={companyListboxId}
                  role="listbox"
                  aria-label="Danh sách công ty"
                  className="grid max-h-52 gap-1 overflow-y-auto"
                >
                  {companies.map((company, index) => {
                    const isSelected = company.id === existingCompanyId;
                    const isActive = index === activeIndex;
                    return (
                      <div
                        key={company.id}
                        id={`${idPrefix}-company-opt-${company.id}`}
                        role="option"
                        tabIndex={-1}
                        aria-selected={isSelected}
                        className={cn(
                          "flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-[var(--radius,0.5rem)] px-2.5 py-1.5 text-sm text-foreground",
                          isActive && "bg-accent text-accent-foreground",
                          !isActive && "hover:bg-accent/50",
                        )}
                        onMouseDown={(event) => {
                          event.preventDefault();
                        }}
                        onMouseEnter={() => {
                          setActiveIndex(index);
                        }}
                        onClick={() => {
                          pickCompany(company);
                        }}
                      >
                        <span className="truncate">{company.name}</span>
                        {isSelected && (
                          <IconCheck
                            className="size-4 shrink-0 text-primary"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {(companySearch.trim() !== "" ||
                companiesNextAfter !== null ||
                canCreateCompany) && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
                  {companySearch.trim() !== "" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-disabled={pending || undefined}
                      onClick={() => {
                        if (pending) return;
                        setTypingSearch(false);
                        onClearCompanySearch?.();
                        companyInputRef?.current?.focus();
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
                      {loadingMoreCompanies ? "Đang tải thêm…" : "Tải thêm"}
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
                        setListOpen(false);
                        onCompanyModeChange?.("new");
                      }}
                    >
                      + Thêm công ty mới
                    </Button>
                  )}
                </div>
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

          <QuickPositionCompanyListStatus
            companiesCount={companies.length}
            companiesLoading={companiesLoading}
            companiesError={companiesError}
            searchHasNoMatches={searchHasNoMatches}
            showDropdown={showDropdown}
            defaultCompanyId={defaultCompanyId}
            existingCompanyId={existingCompanyId}
            canCreateCompany={canCreateCompany}
            pending={pending}
            onRetryCompanies={onRetryCompanies}
            onUseDefaultCompany={() => {
              setTypingSearch(false);
              onUseDefaultCompany?.();
            }}
            onClearSearchAndOpen={() => {
              setTypingSearch(false);
              onClearCompanySearch?.();
              setListOpen(true);
              companyInputRef?.current?.focus();
            }}
            onOpenNewCompany={() => {
              setListOpen(false);
              onCompanyModeChange?.("new");
            }}
          />
        </div>
      ) : (
        <QuickPositionNewCompanyFields
          idPrefix={idPrefix}
          companiesCount={companies.length}
          companySearch={companySearch}
          companiesLoading={companiesLoading}
          companiesError={companiesError}
          newCompanyName={newCompanyName}
          newCompanyLocation={newCompanyLocation}
          pending={pending}
          error={error}
          newCompanyNameError={newCompanyNameError}
          newCompanyLocationError={newCompanyLocationError}
          constraints={constraints}
          newCompanyNameRef={newCompanyNameRef}
          newCompanyLocationRef={newCompanyLocationRef}
          onCompanyModeChange={onCompanyModeChange}
          onRetryCompanies={onRetryCompanies}
          onNewCompanyNameChange={onNewCompanyNameChange}
          onNewCompanyLocationChange={onNewCompanyLocationChange}
        />
      )}
    </fieldset>
  );
}
