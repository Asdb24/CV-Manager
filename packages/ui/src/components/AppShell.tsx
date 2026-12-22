"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  IconCheck,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconMenu2,
  IconMoon,
  IconSearch,
  IconSun,
} from "@tabler/icons-react";
import { cn } from "../lib/utils";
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
  AppNavBadgeTone,
  AppNavGroup,
  AppNavIcon,
  AppNavItem,
  AppQuickRoute,
  AppSearchHit,
  AppShellProps,
  StaffRoute,
} from "./app-shell/types";

export const STAFF_NAV_LABELS: Record<StaffRoute, string> = {
  overview: "Tổng quan",
  companies: "Công ty",
  positions: "Vị trí & Tiêu chí",
  candidates: "Ứng viên",
  profile: "Hồ sơ ứng viên",
  review: "Đánh giá hồ sơ",
  compare: "So sánh ứng viên",
  screening: "Sàng lọc lô",
  "operations-staff": "Nhân sự & Phiên",
  support: "Hỗ trợ & Thông báo",
  reports: "Báo cáo & Xuất file",
  settings: "Cài đặt",
  login: "Đăng nhập",
};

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
  role,
  connection,
  notice = null,
  unassessedCount = 0,
  statusMessage = "",
  searchHits = [],
  searchLoading = false,
  onOpenSearch,
  navGroups: customNavGroups,
  mainId = "workspace-main",
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const onOpenSearchRef = useRef(onOpenSearch);
  onOpenSearchRef.current = onOpenSearch;

  useEffect(() => {
    if (route === "login") {
      setConfirmLogout(false);
      setSearchOpen(false);
      setMobileMenuOpen(false);
    }
  }, [route]);

  useEffect(() => {
    if (route === "login") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => {
          const next = !open;
          if (next) onOpenSearchRef.current?.();
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [route]);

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
                  badgeLabel: `${String(unassessedCount)} hồ sơ chờ chấm`,
                }
              : {}),
          },
          {
            id: "compare",
            label: STAFF_NAV_LABELS.compare,
            icon: STAFF_NAV_ICONS.compare,
          },
        ],
      },
      {
        title: "Vận hành trung tâm",
        items: [
          {
            id: "operations-staff",
            label: STAFF_NAV_LABELS["operations-staff"],
            icon: STAFF_NAV_ICONS["operations-staff"],
          },
          {
            id: "support",
            label: STAFF_NAV_LABELS.support,
            icon: STAFF_NAV_ICONS.support,
          },
          {
            id: "reports",
            label: STAFF_NAV_LABELS.reports,
            icon: STAFF_NAV_ICONS.reports,
          },
        ],
      },
    ],
    [unassessedCount],
  );

  const navGroups = customNavGroups ?? defaultNavGroups;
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
  const resolvedBreadcrumb =
    breadcrumbTrail && breadcrumbTrail.length > 0
      ? breadcrumbTrail
      : [STAFF_NAV_LABELS[route]];

  const handleSearchOpenChange = (open: boolean) => {
    setSearchOpen(open);
    if (open) onOpenSearchRef.current?.();
  };

  const complianceNotice = (
    <div className="demo-strip inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-[var(--radius-badge)] border border-border bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
      {notice && (
        <>
          <span className="truncate">{notice}</span>
          <span aria-hidden="true">·</span>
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

  if (route === "login") {
    return (
      <TooltipProvider delayDuration={250}>
        <div className="flex min-h-dvh flex-col bg-background text-foreground">
          <a
            href={`#${mainId}`}
            className="sketch-skip-link"
            onClick={(event) => {
              event.preventDefault();
              document.getElementById(mainId)?.focus();
            }}
          >
            Đến nội dung chính
          </a>

          <header className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border bg-card/95 px-4 py-2 shadow-[var(--shadow-xs)] backdrop-blur-xs lg:px-6">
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
            <div className="flex min-w-0 items-center gap-2">
              {complianceNotice}
              {themeToggle}
            </div>
          </header>

          <main
            id={mainId}
            tabIndex={-1}
            className="mx-auto flex w-full min-w-0 max-w-[1440px] flex-1 flex-col px-4 py-6 outline-none lg:px-6"
          >
            {children}
          </main>
        </div>
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex min-h-dvh flex-col bg-background text-foreground">
        <a
          href={`#${mainId}`}
          className="sketch-skip-link"
          onClick={(event) => {
            event.preventDefault();
            document.getElementById(mainId)?.focus();
          }}
        >
          Đến nội dung chính
        </a>

        <div className="flex min-h-0 flex-1">
          {/* Desktop Sidebar (strictly user-controlled via collapsed prop) */}
          <aside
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
              onNavigate={onNavigate}
              onOpenLogout={() => {
                setConfirmLogout(true);
              }}
            />
          </aside>

          {/* Main Column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Unified Topbar with compact compliance strip */}
            <header className="sticky top-0 z-30 flex min-h-14 items-center justify-between gap-3 border-b border-border bg-card/95 px-4 py-1.5 shadow-[var(--shadow-xs)] backdrop-blur-xs lg:px-6">
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon"
                  className="lg:hidden"
                  aria-label="Mở thanh điều hướng"
                  onClick={() => {
                    setMobileMenuOpen(true);
                  }}
                >
                  <IconMenu2 className="size-5" aria-hidden="true" />
                </Button>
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
                  <BreadcrumbList>
                    <BreadcrumbItem className="hidden sm:inline-flex">
                      <button
                        type="button"
                        onClick={() => {
                          onNavigate("overview");
                        }}
                        className="inline-flex min-h-11 cursor-pointer items-center rounded-[var(--radius-badge)] px-2 text-sm font-medium text-muted-foreground hover:text-foreground"
                      >
                        Trang chủ
                      </button>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator />
                    {resolvedBreadcrumb.map((crumb, index) => {
                      const isLast = index === resolvedBreadcrumb.length - 1;
                      return (
                        <BreadcrumbItem key={`${crumb}-${String(index)}`}>
                          {index > 0 && (
                            <span
                              aria-hidden="true"
                              className="text-muted-foreground"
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
                  variant="outline"
                  onClick={() => {
                    handleSearchOpenChange(true);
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
              className="mx-auto w-full min-w-0 max-w-[1440px] flex-1 px-4 py-5 outline-none lg:px-6"
            >
              {children}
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
            side="left"
            className="w-72 gap-0 overflow-hidden bg-sidebar p-0"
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
              onNavigate={onNavigate}
              onOpenLogout={() => {
                setConfirmLogout(true);
              }}
              closeDrawer={() => {
                setMobileMenuOpen(false);
              }}
            />
          </SheetContent>
        </Sheet>

        {/* Quick Search Dialog (Ctrl+K) */}
        <QuickSearchDialog
          open={searchOpen}
          onOpenChange={handleSearchOpenChange}
          searchHits={searchHits}
          searchLoading={searchLoading}
          navLabels={STAFF_NAV_LABELS}
          quickRoutes={quickRoutes}
          onNavigate={onNavigate}
        />

        {/* Logout Confirmation AlertDialog (WCAG 3.3.6) */}
        <AlertDialog open={confirmLogout} onOpenChange={setConfirmLogout}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Đăng xuất khỏi phiên làm việc?
              </AlertDialogTitle>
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
