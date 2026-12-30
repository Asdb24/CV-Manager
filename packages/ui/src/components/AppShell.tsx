"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  IconAlertTriangle,
  IconMenu2,
  IconMoon,
  IconSearch,
  IconSun,
} from "@tabler/icons-react";
import { cn } from "../lib/utils";
import { staffLabels } from "../reference/StaffFrame";
import { skipToContent } from "../reference/skip-to-content";
import { BrandLogo } from "./BrandLogo";
import { QuickSearchDialog } from "./app-shell/quick-search";
import { OPEN_MODAL } from "./open-modal";
import { DesktopSidebar } from "./app-shell/desktop-sidebar";
import { SidebarNavContent } from "./app-shell/sidebar";
import type {
  AppQuickRoute,
  AppShellProps,
  StaffRoute,
} from "./app-shell/types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "./ui/breadcrumb";
import { Button } from "./ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "./ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip";

export { STAFF_NAV_ICONS } from "./app-shell/icons";
export type {
  AppNavBadgeFormat,
  AppNavBadgeTone,
  AppNavGroup,
  AppNavIcon,
  AppNavItem,
  AppQuickRoute,
  AppSearchHit,
  AppShellContentWidth,
  AppShellProps,
  StaffRoute,
} from "./app-shell/types";

export const STAFF_NAV_LABELS: Record<StaffRoute, string> = staffLabels;

// Matches Tailwind's lg breakpoint (64rem) where DesktopSidebar takes over.
const DESKTOP_SIDEBAR_QUERY = "(min-width: 64rem)";

function desktopSidebarMedia(): MediaQueryList | null {
  if (typeof window === "undefined") return null;
  const browserWindow: Partial<Pick<Window, "matchMedia">> = window;
  return typeof browserWindow.matchMedia === "function"
    ? browserWindow.matchMedia(DESKTOP_SIDEBAR_QUERY)
    : null;
}

export function AppShell({
  route,
  breadcrumbTrail,
  sidebarPinned,
  onToggleSidebarPin,
  contentWidth = "standard",
  theme,
  onToggleTheme,
  onNavigate,
  onLogout,
  account,
  statusLabel,
  role,
  connection,
  connectionLost = false,
  notice = null,
  searchHits = [],
  searchLoading = false,
  searchFailed = false,
  onSearchTermChange,
  onOpenSearch,
  onCloseSearch,
  navGroups: rawNavGroups,
  mainId = "workspace-main",
  hasOwnMain = false,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerNavigatedRef = useRef(false);

  const isAuthGate = route === "login" || !account;
  const searchOpenRef = useRef(searchOpen);
  searchOpenRef.current = searchOpen;
  const onOpenSearchRef = useRef(onOpenSearch);
  onOpenSearchRef.current = onOpenSearch;
  const onCloseSearchRef = useRef(onCloseSearch);
  onCloseSearchRef.current = onCloseSearch;

  const setSearchState = (open: boolean) => {
    if (open === searchOpenRef.current) return;
    searchOpenRef.current = open;
    setSearchOpen(open);
    if (open) onOpenSearchRef.current?.();
    else onCloseSearchRef.current?.();
  };

  useEffect(() => {
    if (!isAuthGate) return;
    setConfirmLogout(false);
    setMobileMenuOpen(false);
    if (searchOpenRef.current) {
      searchOpenRef.current = false;
      setSearchOpen(false);
      onCloseSearchRef.current?.();
    }
  }, [isAuthGate]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const media = desktopSidebarMedia();
    if (!media) return;
    if (media.matches) {
      setMobileMenuOpen(false);
      return;
    }
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMobileMenuOpen(false);
    };
    media.addEventListener("change", onChange);
    return () => {
      media.removeEventListener("change", onChange);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (isAuthGate) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        // Another dialog holds the screen: opening search would freeze it or drop its draft.
        if (!searchOpenRef.current && document.querySelector(OPEN_MODAL))
          return;
        const next = !searchOpenRef.current;
        searchOpenRef.current = next;
        setSearchOpen(next);
        if (next) onOpenSearchRef.current?.();
        else onCloseSearchRef.current?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isAuthGate]);

  const navGroups = useMemo(
    () => rawNavGroups.filter((group) => group.items.length > 0),
    [rawNavGroups],
  );

  const quickRoutes = useMemo<readonly AppQuickRoute[]>(() => {
    const seen = new Set<StaffRoute>();
    const items: AppQuickRoute[] = [];
    for (const group of navGroups) {
      for (const item of group.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        items.push({ id: item.id, label: item.label });
      }
    }
    if (!seen.has("settings")) {
      items.push({ id: "settings", label: STAFF_NAV_LABELS.settings });
    }
    return items;
  }, [navGroups]);

  const hasUnread = navGroups.some((group) =>
    group.items.some(
      (item) => item.badgeFormat === "unread" && (item.badge ?? 0) > 0,
    ),
  );

  const resolvedBreadcrumb =
    breadcrumbTrail && breadcrumbTrail.length > 0
      ? breadcrumbTrail
      : [STAFF_NAV_LABELS[route]];

  const complianceNotice = (
    <div className="cv-shell-notice inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-[var(--radius-badge)] border border-border bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
      {notice && (
        <>
          <span>{notice}</span>
          <span aria-hidden="true">·</span>
        </>
      )}
      <span>AI chưa kiểm định độc lập</span>
    </div>
  );

  const themeToggle = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          onClick={onToggleTheme}
          aria-label={
            theme === "dark"
              ? "Chuyển sang chế độ Sáng"
              : "Chuyển sang chế độ Tối"
          }
        >
          {theme === "dark" ? (
            <IconSun className="size-4" aria-hidden="true" />
          ) : (
            <IconMoon className="size-4" aria-hidden="true" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {theme === "dark" ? "Chuyển chế độ Sáng" : "Chuyển chế độ Tối"}
      </TooltipContent>
    </Tooltip>
  );

  if (isAuthGate) {
    return (
      <TooltipProvider delayDuration={250}>
        <div className="cv-shell flex min-h-dvh flex-col bg-background text-foreground">
          <a
            href={`#${mainId}`}
            className="cv-shell-skip-link"
            onClick={skipToContent}
          >
            Đến nội dung chính
          </a>

          <header
            data-cv-screen=""
            className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border bg-card/95 px-4 py-2 shadow-[var(--shadow-xs)] backdrop-blur-xs lg:px-6"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandLogo size="sm" />
              <div className="min-w-0">
                <p className="m-0 truncate text-sm font-bold leading-tight text-foreground">
                  CV Manager
                </p>
                <p className="m-0 truncate text-xs font-medium text-muted-foreground">
                  Quản lý tuyển dụng
                </p>
              </div>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <span
                data-slot="cv-shell-status-label"
                className="truncate text-sm font-semibold text-foreground"
              >
                {statusLabel ?? "Đăng nhập để tiếp tục"}
              </span>
              {complianceNotice}
              {themeToggle}
            </div>
          </header>

          {hasOwnMain ? (
            <div className="new-workspace live-workspace cv-shell-workspace flex flex-1 flex-col">
              {children}
            </div>
          ) : (
            <main
              id={mainId}
              tabIndex={-1}
              className="mx-auto flex w-full min-w-0 max-w-[1440px] flex-1 flex-col px-4 py-4 outline-none focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring lg:px-6"
            >
              {children}
            </main>
          )}
        </div>
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider delayDuration={250}>
      <div className="cv-shell flex min-h-dvh flex-col bg-background text-foreground">
        <a
          href={`#${mainId}`}
          className="cv-shell-skip-link"
          onClick={skipToContent}
        >
          Đến nội dung chính
        </a>

        <div className="flex min-h-0 flex-1">
          <DesktopSidebar
            pinned={sidebarPinned}
            onTogglePin={onToggleSidebarPin}
            mainId={mainId}
            navGroups={navGroups}
            route={route}
            settingsLabel={STAFF_NAV_LABELS.settings}
            account={account}
            role={role}
            connection={connection}
            connectionLost={connectionLost}
            onNavigate={onNavigate}
            onOpenLogout={() => {
              setConfirmLogout(true);
            }}
          />

          {/* Main Column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Unified Topbar with compact compliance strip */}
            <header
              data-cv-screen=""
              className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-border bg-card/95 px-4 py-1.5 shadow-[var(--shadow-xs)] backdrop-blur-xs lg:px-6"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon"
                  ref={menuButtonRef}
                  className="relative lg:hidden"
                  aria-label={
                    hasUnread
                      ? "Mở thanh điều hướng, có mục chưa đọc"
                      : "Mở thanh điều hướng"
                  }
                  onClick={() => {
                    setMobileMenuOpen(true);
                  }}
                >
                  <IconMenu2 className="size-5" aria-hidden="true" />
                  {hasUnread && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 size-2.5 rounded-full border-2 border-card bg-primary"
                    />
                  )}
                </Button>
                {connectionLost && connection && (
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-warning lg:hidden">
                    <IconAlertTriangle
                      className="size-4 shrink-0"
                      aria-hidden="true"
                    />
                    {connection}
                  </span>
                )}
                <Breadcrumb>
                  <BreadcrumbList>
                    <BreadcrumbItem className="hidden xl:inline-flex">
                      <button
                        type="button"
                        onClick={() => {
                          onNavigate("overview");
                        }}
                        className="inline-flex min-h-11 cursor-pointer items-center rounded-[var(--radius-badge)] px-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        Trang chủ
                      </button>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator className="hidden xl:inline-flex" />
                    {resolvedBreadcrumb.map((crumb, index) => {
                      const isLast = index === resolvedBreadcrumb.length - 1;
                      return (
                        <BreadcrumbItem
                          key={`${crumb}-${String(index)}`}
                          // A narrow window keeps only the current screen.
                          className={
                            isLast
                              ? "min-w-0 max-w-full"
                              : "hidden xl:inline-flex"
                          }
                        >
                          {index > 0 && (
                            <span
                              aria-hidden="true"
                              className="hidden text-muted-foreground xl:inline"
                            >
                              /
                            </span>
                          )}
                          {isLast ? (
                            <BreadcrumbPage className="min-w-0 break-words">
                              {crumb}
                            </BreadcrumbPage>
                          ) : (
                            <span className="text-muted-foreground">
                              {crumb}
                            </span>
                          )}
                        </BreadcrumbItem>
                      );
                    })}
                  </BreadcrumbList>
                </Breadcrumb>
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {complianceNotice}
                {themeToggle}
                <Button
                  ref={searchButtonRef}
                  variant="outline"
                  onClick={() => {
                    setSearchState(true);
                  }}
                  className="gap-2.5 px-3"
                >
                  <IconSearch
                    className="size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="sr-only sm:not-sr-only">Tìm nhanh</span>{" "}
                  <kbd className="hidden rounded-[var(--radius-badge)] border border-border bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold text-muted-foreground md:inline">
                    Ctrl K
                  </kbd>
                </Button>
              </div>
            </header>

            <main
              id={mainId}
              tabIndex={-1}
              data-content-width={contentWidth}
              className={cn(
                "mx-auto w-full min-w-0 flex-1 px-4 py-5 outline-none focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring lg:px-6",
                contentWidth === "standard" && "max-w-[1440px]",
              )}
            >
              {/* Keep legacy workspace classes inside <main> so unmigrated screens stay styled. */}
              <div className="new-workspace live-workspace cv-shell-workspace">
                {children}
              </div>
            </main>
          </div>
        </div>

        {/* Mobile Sidebar Drawer */}
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetContent
            data-cv-screen=""
            side="left"
            className="w-72 gap-0 overflow-hidden bg-sidebar p-0"
            onCloseAutoFocus={(event) => {
              // Back to menu button, or main once DesktopSidebar takes over.
              event.preventDefault();
              const navigated = drawerNavigatedRef.current;
              drawerNavigatedRef.current = false;
              if (navigated || document.querySelector(OPEN_MODAL)) return;
              const target = desktopSidebarMedia()?.matches
                ? document.getElementById(mainId)
                : menuButtonRef.current;
              target?.focus();
            }}
          >
            <SheetHeader className="sr-only">
              <SheetTitle>Điều hướng CV Manager</SheetTitle>
            </SheetHeader>
            <SidebarNavContent
              navGroups={navGroups}
              route={route}
              settingsLabel={STAFF_NAV_LABELS.settings}
              isCompact={false}
              account={account}
              role={role}
              connection={connection}
              connectionLost={connectionLost}
              onNavigate={onNavigate}
              onOpenLogout={() => {
                setConfirmLogout(true);
              }}
              closeDrawer={() => {
                drawerNavigatedRef.current = true;
                setMobileMenuOpen(false);
              }}
            />
          </SheetContent>
        </Sheet>

        {/* Quick Search Dialog (Ctrl+K) */}
        <QuickSearchDialog
          open={searchOpen}
          onOpenChange={setSearchState}
          searchHits={searchHits}
          searchLoading={searchLoading}
          searchFailed={searchFailed}
          onSearchTermChange={onSearchTermChange}
          onRetry={onOpenSearch}
          openerRef={searchButtonRef}
          navLabels={STAFF_NAV_LABELS}
          quickRoutes={quickRoutes}
          onNavigate={onNavigate}
        />

        {/* Logout Confirmation AlertDialog (WCAG 3.3.6) */}
        <AlertDialog open={confirmLogout} onOpenChange={setConfirmLogout}>
          <AlertDialogContent data-cv-screen="">
            <AlertDialogHeader>
              <AlertDialogTitle>Đăng xuất?</AlertDialogTitle>
              <AlertDialogDescription>
                Bạn sẽ cần nhập lại tên đăng nhập và mật khẩu để truy cập dữ
                liệu tuyển dụng trên máy này.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Ở lại</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setConfirmLogout(false);
                  onLogout();
                }}
              >
                Đăng xuất
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </TooltipProvider>
  );
}
