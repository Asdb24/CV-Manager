"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  IconAlertTriangle,
  IconCheck,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconMenu2,
  IconMoon,
  IconSearch,
  IconSun,
} from "@tabler/icons-react";
import { cn } from "../lib/utils";
import { staffLabels } from "../reference/StaffFrame";
import { skipToContent } from "../reference/skip-to-content";
import { BrandLogo } from "./BrandLogo";
import { STAFF_NAV_ICONS } from "./app-shell/icons";
import { QuickSearchDialog } from "./app-shell/quick-search";
import { SidebarNavContent } from "./app-shell/sidebar";
import type {
  AppNavGroup,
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
  AppShellProps,
  StaffRoute,
} from "./app-shell/types";

export const STAFF_NAV_LABELS: Record<StaffRoute, string> = staffLabels;

/** Any open modal surface: the native dialogs and the Radix ones, not a popover. */
const OPEN_MODAL =
  'dialog[open], [data-slot="cv-dialog-content"][data-state="open"], [data-slot="cv-alert-dialog-content"][data-state="open"], [data-slot="cv-sheet-content"][data-state="open"]';

export function AppShell({
  route,
  breadcrumbTrail,
  collapsed,
  onToggleCollapse,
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
  unassessedCount = 0,
  statusMessage = "",
  searchHits = [],
  searchLoading = false,
  searchFailed = false,
  onSearchTermChange,
  onOpenSearch,
  onCloseSearch,
  navGroups: customNavGroups,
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

  const defaultNavGroups: readonly AppNavGroup[] = useMemo(
    () => [
      {
        title: "Trang chủ",
        items: [
          {
            id: "overview",
            label: STAFF_NAV_LABELS.overview,
            icon: STAFF_NAV_ICONS.overview,
          },
        ],
      },
      {
        title: "Tuyển dụng",
        items: [
          {
            id: "companies",
            label: STAFF_NAV_LABELS.companies,
            icon: STAFF_NAV_ICONS.companies,
          },
          {
            id: "positions",
            label: STAFF_NAV_LABELS.positions,
            icon: STAFF_NAV_ICONS.positions,
          },
        ],
      },
      {
        title: "Xử lý hồ sơ",
        items: [
          {
            id: "candidates",
            label: STAFF_NAV_LABELS.candidates,
            icon: STAFF_NAV_ICONS.candidates,
          },
          {
            id: "review",
            label: STAFF_NAV_LABELS.review,
            icon: STAFF_NAV_ICONS.review,
            ...(unassessedCount > 0
              ? {
                  badge: unassessedCount,
                  badgeFormat: "count" as const,
                  badgeLabel: `${String(unassessedCount)} hồ sơ chờ chấm`,
                }
              : {}),
          },
          {
            id: "compare",
            label: STAFF_NAV_LABELS.compare,
            icon: STAFF_NAV_ICONS.compare,
          },
          {
            id: "reports",
            label: STAFF_NAV_LABELS.reports,
            icon: STAFF_NAV_ICONS.reports,
          },
        ],
      },
      {
        title: "Trao đổi",
        items: [
          {
            id: "support",
            label: STAFF_NAV_LABELS.support,
            icon: STAFF_NAV_ICONS.support,
          },
          {
            id: "announcements",
            label: STAFF_NAV_LABELS.announcements,
            icon: STAFF_NAV_ICONS.announcements,
          },
        ],
      },
    ],
    [unassessedCount],
  );

  const navGroups = useMemo(
    () =>
      (customNavGroups ?? defaultNavGroups).filter(
        (group) => group.items.length > 0,
      ),
    [customNavGroups, defaultNavGroups],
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
      (item) =>
        (item.id === "support" || item.id === "announcements") &&
        (item.badge ?? item.badgeCount ?? 0) > 0,
    ),
  );

  const resolvedBreadcrumb =
    breadcrumbTrail && breadcrumbTrail.length > 0
      ? breadcrumbTrail
      : [STAFF_NAV_LABELS[route]];

  const complianceNotice = (
    <div className="cv-shell-notice inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-[var(--radius-badge)] border border-border bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
      {notice && (
        <>
          {/* A narrow window keeps the AI statement whole rather than cutting both. */}
          <span className="hidden truncate xl:inline">{notice}</span>
          <span aria-hidden="true" className="hidden xl:inline">
            ·
          </span>
        </>
      )}
      <span className="truncate">AI chưa qua kiểm định độc lập</span>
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
          {/* Desktop Sidebar (strictly user-controlled via collapsed prop) */}
          <aside
            data-cv-screen=""
            aria-label="Thanh điều hướng bên trái"
            className={cn(
              "sticky top-0 z-20 hidden h-dvh shrink-0 self-start overflow-hidden border-r border-sidebar-border bg-sidebar transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:block",
              collapsed ? "w-20" : "w-60",
            )}
          >
            <SidebarNavContent
              navGroups={navGroups}
              route={route}
              settingsLabel={STAFF_NAV_LABELS.settings}
              isCompact={collapsed}
              account={account}
              role={role}
              connection={connection}
              connectionLost={connectionLost}
              onNavigate={onNavigate}
              onOpenLogout={() => {
                setConfirmLogout(true);
              }}
            />
          </aside>

          {/* Main Column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Unified Topbar with compact compliance strip */}
            <header
              data-cv-screen=""
              className="sticky top-0 z-30 flex min-h-14 items-center justify-between gap-3 border-b border-border bg-card/95 px-4 py-1.5 shadow-[var(--shadow-xs)] backdrop-blur-xs lg:px-6"
            >
              <div className="flex min-w-0 items-center gap-2 lg:shrink-0">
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
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-warning lg:hidden">
                    <IconAlertTriangle
                      className="size-4 shrink-0"
                      aria-hidden="true"
                    />
                    {connection}
                  </span>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="hidden lg:inline-flex"
                  aria-label={
                    collapsed
                      ? "Mở rộng thanh điều hướng"
                      : "Thu gọn thanh điều hướng"
                  }
                  onClick={onToggleCollapse}
                >
                  {collapsed ? (
                    <IconLayoutSidebarLeftExpand
                      className="size-5"
                      aria-hidden="true"
                    />
                  ) : (
                    <IconLayoutSidebarLeftCollapse
                      className="size-5"
                      aria-hidden="true"
                    />
                  )}
                </Button>
                <Breadcrumb>
                  <BreadcrumbList className="flex-nowrap whitespace-nowrap">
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
                            isLast ? undefined : "hidden xl:inline-flex"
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
                            <BreadcrumbPage>{crumb}</BreadcrumbPage>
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

              <div className="flex min-w-0 items-center gap-2">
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
              className="mx-auto w-full min-w-0 max-w-[1440px] flex-1 px-4 py-5 outline-none focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring lg:px-6"
            >
              {/* Keep legacy workspace classes inside <main> so unmigrated screens stay styled. */}
              <div className="new-workspace live-workspace cv-shell-workspace">
                {children}
              </div>
            </main>
          </div>
        </div>

        {/* Live polite status announcer */}
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "pointer-events-none fixed bottom-5 left-4 z-40 w-max max-w-[calc(100vw-2rem)] transition-[opacity,left] duration-180 lg:max-w-[min(30rem,calc(100vw-18rem))]",
            collapsed ? "lg:left-[104px]" : "lg:left-[264px]",
            statusMessage ? "opacity-100" : "opacity-0",
          )}
        >
          {statusMessage && (
            <div className="flex items-center gap-2 rounded-[var(--radius-card)] border border-border bg-card px-4 py-2.5 text-sm font-medium text-foreground shadow-[var(--shadow-dialog)]">
              <IconCheck
                className="size-4 shrink-0 text-success"
                aria-hidden="true"
              />
              <span>{statusMessage}</span>
            </div>
          )}
        </div>

        {/* Mobile Sidebar Drawer */}
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetContent
            data-cv-screen=""
            side="left"
            className="w-72 gap-0 overflow-hidden bg-sidebar p-0"
            onCloseAutoFocus={(event) => {
              // Dismissed: back to the menu button. A chosen screen takes focus itself.
              event.preventDefault();
              if (!drawerNavigatedRef.current) menuButtonRef.current?.focus();
              drawerNavigatedRef.current = false;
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
