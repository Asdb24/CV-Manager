"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { IconLoader2 } from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import type { AppQuickRoute, AppSearchHit, StaffRoute } from "./types";
import { OPEN_MODAL } from "../open-modal";

const QUICK_SEARCH_ROUTES = [
  "overview",
  "companies",
  "positions",
  "candidates",
  "review",
  "compare",
  "reports",
  "support",
  "announcements",
  "settings",
] as const;

export interface QuickSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchHits: readonly AppSearchHit[];
  searchLoading: boolean;
  searchFailed?: boolean | undefined;
  onSearchTermChange?: ((term: string) => void) | undefined;
  onRetry?: (() => void) | undefined;
  openerRef?: RefObject<HTMLElement | null> | undefined;
  navLabels: Readonly<Record<StaffRoute, string>>;
  quickRoutes?: readonly AppQuickRoute[] | undefined;
  onNavigate: (next: StaffRoute) => void;
}

export function QuickSearchDialog({
  open,
  onOpenChange,
  searchHits,
  searchLoading,
  searchFailed = false,
  onSearchTermChange,
  onRetry,
  openerRef,
  navLabels,
  quickRoutes,
  onNavigate,
}: QuickSearchDialogProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const openedScreenRef = useRef(false);
  const previousFocusRef = useRef<Element | null>(null);
  const searchOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const resolvedQuickRoutes: readonly AppQuickRoute[] =
    quickRoutes && quickRoutes.length > 0
      ? quickRoutes
      : QUICK_SEARCH_ROUTES.map((id) => ({ id, label: navLabels[id] }));

  if (open && previousFocusRef.current === null) {
    previousFocusRef.current =
      typeof document === "undefined" ? null : document.activeElement;
  }

  useEffect(() => {
    if (open) {
      openedScreenRef.current = false;
    } else {
      setSearchTerm("");
      setActiveIndex(-1);
    }
  }, [open]);

  const normalizedQuery = searchTerm.trim().toLocaleLowerCase("vi");
  const filteredHits = normalizedQuery
    ? searchHits.filter(
        (hit) =>
          hit.matchedTerm === searchTerm.trim() ||
          hit.title.toLocaleLowerCase("vi").includes(normalizedQuery) ||
          hit.subtitle.toLocaleLowerCase("vi").includes(normalizedQuery) ||
          hit.group.toLocaleLowerCase("vi").includes(normalizedQuery),
      )
    : searchHits.slice(0, 8);

  useEffect(() => {
    if (!open || filteredHits.length === 0) {
      setActiveIndex(-1);
      return;
    }
    setActiveIndex(0);
  }, [open, searchTerm, filteredHits.length]);

  const resolvedActiveIndex =
    filteredHits.length === 0
      ? -1
      : activeIndex >= 0 && activeIndex < filteredHits.length
        ? activeIndex
        : 0;
  const activeHit =
    resolvedActiveIndex >= 0 ? filteredHits[resolvedActiveIndex] : undefined;

  useEffect(() => {
    if (!open || resolvedActiveIndex < 0) return;
    type ScrollableOption = Partial<Pick<HTMLElement, "scrollIntoView">>;
    const option: ScrollableOption | null | undefined =
      searchOptionRefs.current[resolvedActiveIndex];
    if (option && typeof option.scrollIntoView === "function") {
      option.scrollIntoView({ block: "nearest" });
    }
  }, [open, resolvedActiveIndex]);

  const selectSearchHit = (hit: AppSearchHit) => {
    openedScreenRef.current = true;
    hit.onSelect();
    onOpenChange(false);
    setSearchTerm("");
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (filteredHits.length === 0) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveIndex((prev) => {
          const current = prev >= 0 && prev < filteredHits.length ? prev : 0;
          return (current + 1) % filteredHits.length;
        });
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveIndex((prev) => {
          const current = prev >= 0 && prev < filteredHits.length ? prev : 0;
          return current <= 0 ? filteredHits.length - 1 : current - 1;
        });
        break;
      case "Home":
        event.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        event.preventDefault();
        setActiveIndex(filteredHits.length - 1);
        break;
      case "Enter":
        if (activeHit) {
          event.preventDefault();
          selectSearchHit(activeHit);
        }
        break;
      default:
        break;
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-cv-screen=""
        className="max-w-xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const before = previousFocusRef.current;
          previousFocusRef.current = null;
          const openedScreen = openedScreenRef.current;
          openedScreenRef.current = false;
          // Another dialog took over (such as the unsaved-draft prompt): leave its focus alone.
          if (document.querySelector(OPEN_MODAL)) return;
          // Dismissed: back to where the person was. A chosen result: the new screen's title.
          if (!openedScreen) {
            if (
              before instanceof HTMLElement &&
              before.isConnected &&
              before !== document.body
            )
              before.focus();
            else openerRef?.current?.focus();
            return;
          }
          document
            .querySelector<HTMLElement>("main h1")
            ?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>Tìm nhanh</DialogTitle>
          <DialogDescription>
            Gõ tên ứng viên, công ty hoặc vị trí để mở nhanh.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label htmlFor="cv-quick-search" className="sr-only">
            Nhập từ khóa tìm kiếm
          </label>
          <Input
            id="cv-quick-search"
            autoFocus
            role="combobox"
            aria-expanded={filteredHits.length > 0}
            aria-controls="cv-quick-search-list"
            aria-autocomplete="list"
            {...(activeHit
              ? {
                  "aria-activedescendant": `cv-quick-search-option-${String(resolvedActiveIndex)}`,
                }
              : {})}
            value={searchTerm}
            onChange={(event) => {
              setSearchTerm(event.target.value);
              onSearchTermChange?.(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Nhập tên ứng viên, công ty hoặc vị trí..."
          />
          {searchLoading && filteredHits.length === 0 ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-center gap-2 rounded-[var(--radius)] border border-border bg-muted px-3 py-6 text-center text-sm text-muted-foreground"
            >
              <IconLoader2
                className="size-4 shrink-0 motion-safe:animate-spin"
                aria-hidden="true"
              />
              <span>Đang tải dữ liệu tìm nhanh...</span>
            </div>
          ) : filteredHits.length === 0 && !searchFailed ? (
            <p
              role="status"
              aria-live="polite"
              className="rounded-[var(--radius)] border border-border bg-muted px-3 py-6 text-center text-sm text-muted-foreground"
            >
              {searchTerm.trim()
                ? `Không tìm thấy kết quả nào cho "${searchTerm}". Vị trí và hồ sơ ứng tuyển cũ hơn nằm ở mục Vị trí tuyển dụng và Báo cáo.`
                : "Chưa có mục nào để mở nhanh."}
            </p>
          ) : null}
          {searchFailed && !searchLoading && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2.5"
            >
              <p className="m-0 text-sm font-medium text-destructive-soft-fg">
                Chưa tải được đủ dữ liệu tìm nhanh.
              </p>
              {onRetry && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onRetry();
                    if (searchTerm.trim()) onSearchTermChange?.(searchTerm);
                  }}
                >
                  Thử lại
                </Button>
              )}
            </div>
          )}
          <div
            id="cv-quick-search-list"
            role="listbox"
            aria-label="Kết quả tìm nhanh"
            hidden={filteredHits.length === 0}
            className="max-h-72 space-y-1 overflow-y-auto overscroll-contain"
          >
            {filteredHits.map((hit, index) => {
              const isActive = index === resolvedActiveIndex;
              return (
                <button
                  key={hit.id}
                  ref={(node) => {
                    searchOptionRefs.current[index] = node;
                  }}
                  id={`cv-quick-search-option-${String(index)}`}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  onFocus={() => {
                    setActiveIndex(index);
                  }}
                  onClick={() => {
                    selectSearchHit(hit);
                  }}
                  className={cn(
                    "flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius)] border px-3 py-2 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring",
                    isActive
                      ? "border-[var(--ring)] bg-accent text-foreground shadow-[inset_3px_0_0_0_var(--ring)]"
                      : "border-transparent hover:border-border hover:bg-accent",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {hit.title}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {hit.subtitle}
                    </span>
                  </span>
                  <Badge variant="secondary">{hit.group}</Badge>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            {resolvedQuickRoutes.map((target) => (
              <Button
                key={target.id}
                variant="outline"
                size="sm"
                onClick={() => {
                  openedScreenRef.current = true;
                  onNavigate(target.id);
                  onOpenChange(false);
                  setSearchTerm("");
                }}
              >
                {target.label}
              </Button>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
