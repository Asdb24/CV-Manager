"use client";

import type { CSSProperties } from "react";
import {
  IconAlertTriangle,
  IconCircleFilled,
  IconLogout,
  IconPin,
  IconPinnedOff,
  IconSettings,
} from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { formatUnreadBadge } from "../../reference/StaffFrame";
import { BrandLogo } from "../BrandLogo";
import { Badge, type BadgeProps } from "../ui/badge";
import { Button } from "../ui/button";
import { STAFF_NAV_ICONS } from "./icons";
import type {
  AppNavBadgeTone,
  AppNavGroup,
  AppNavItem,
  StaffRoute,
} from "./types";
import { useSidebarIndicator } from "./use-sidebar-indicator";

interface ResolvedNavBadge {
  count: number;
  displayText: string;
  compactText: string;
  tone: AppNavBadgeTone;
  accessibleLabel: string;
}

function resolveNavBadge(item: AppNavItem): ResolvedNavBadge | null {
  const raw = item.badge;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  const count = Math.floor(raw);
  const isUnread = item.badgeFormat === "unread";
  const unreadText = isUnread ? formatUnreadBadge(count) : null;
  const displayText = unreadText ?? (count > 999 ? "999+" : String(count));
  const compactText = unreadText ?? (count > 99 ? "99+" : String(count));
  const tone: AppNavBadgeTone = item.badgeTone ?? "default";
  const customLabel = item.badgeLabel?.trim();
  const accessibleLabel = customLabel
    ? customLabel
    : isUnread
      ? `${String(count)} chưa đọc`
      : `${String(count)} mục`;
  return {
    count,
    displayText,
    compactText,
    tone,
    accessibleLabel,
  };
}

function resolveBadgeVariant(
  tone: AppNavBadgeTone,
  active: boolean,
  isCompact: boolean,
): NonNullable<BadgeProps["variant"]> {
  if (tone === "success") return "success";
  if (tone === "warning") return "warning";
  return isCompact || active ? "default" : "accent";
}

function accountInitials(account: string | null | undefined): string {
  const trimmed = account?.trim();
  if (!trimmed) return "NV";
  const parts = trimmed.split(/\s+/u).filter(Boolean);
  if (parts.length === 1) {
    return trimmed.slice(0, 2).toLocaleUpperCase("vi");
  }
  return (
    parts
      .slice(0, 2)
      .map((part) => part.slice(0, 1))
      .join("")
      .toLocaleUpperCase("vi") || "NV"
  );
}

const ACTIVE_NAV_ICON_CHIP_CLASS =
  "border-[var(--brand-mark)]/30 bg-white/95 text-[var(--brand-text)] shadow-[inset_0_1px_0_0_rgb(255_255_255_/_0.88),0_1.5px_0_0_rgb(18_63_196_/_0.18),0_2px_4px_-2px_rgb(15_23_42_/_0.14)] dark:border-white/16 dark:bg-[#232836] dark:text-[var(--brand-text)] dark:shadow-[inset_0_1px_0_0_rgb(255_255_255_/_0.14),0_1.5px_0_0_rgb(4_5_8_/_0.88),0_3px_6px_-2px_rgb(0_0_0_/_0.6)]";

export interface SidebarNavContentProps {
  navGroups: readonly AppNavGroup[];
  route: StaffRoute;
  settingsLabel: string;
  isCompact: boolean;
  pinned?: boolean | undefined;
  onTogglePin?: (() => void) | undefined;
  account: string | null | undefined;
  role: string | undefined;
  connection: string | undefined;
  connectionLost?: boolean | undefined;
  onNavigate: (next: StaffRoute) => void;
  onOpenLogout: () => void;
  closeDrawer?: () => void;
}

export function SidebarNavContent({
  navGroups,
  route,
  settingsLabel,
  isCompact,
  pinned = false,
  onTogglePin,
  account,
  role,
  connection,
  connectionLost = false,
  onNavigate,
  onOpenLogout,
  closeDrawer,
}: SidebarNavContentProps) {
  const visibleGroups = navGroups.filter((group) => group.items.length > 0);
  const navLayoutKey = visibleGroups
    .map((group) => group.items.map((item) => item.id).join(","))
    .join("|");

  const {
    activeNavId,
    navContainerRef,
    indicatorRef,
    accentBarRef,
    indicator,
    setItemRef,
  } = useSidebarIndicator(route, isCompact, navLayoutKey);

  const displayAccount = account?.trim() || "Nhân viên";
  const displayRole = role?.trim() || "Phiên làm việc";
  const initials = accountInitials(account);

  const settingsButton = (
    <button
      type="button"
      aria-label={isCompact ? settingsLabel : undefined}
      aria-current={route === "settings" ? "page" : undefined}
      onClick={() => {
        onNavigate("settings");
        closeDrawer?.();
      }}
      className={cn(
        "relative flex min-h-11 w-full cursor-pointer items-center rounded-[var(--radius)] border py-2 text-sm font-semibold transition-[color,background-color,border-color,box-shadow,transform,padding,gap] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring motion-reduce:transition-none",
        isCompact ? "justify-center gap-0 px-0" : "gap-2.5 px-2.5",
        route === "settings"
          ? "z-10 cv-selected-25d cv-selected-25d-lift border-[var(--selected-surface-border)] bg-sidebar-accent text-sidebar-accent-foreground"
          : "border-transparent text-sidebar-foreground hover:bg-sidebar-accent/60",
      )}
    >
      {route === "settings" && (
        <span
          aria-hidden="true"
          className="cv-nav-accent-bar absolute top-2 bottom-2 left-0 z-10 w-[3.5px] rounded-full bg-[var(--brand-mark)]"
        />
      )}
      <span
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-[var(--radius-badge)] border transition-[color,background-color,border-color,box-shadow] duration-200 motion-reduce:transition-none",
          route === "settings"
            ? ACTIVE_NAV_ICON_CHIP_CLASS
            : "border-transparent text-muted-foreground",
        )}
      >
        <IconSettings
          className="size-[18px]"
          stroke={route === "settings" ? 2.1 : 1.75}
          aria-hidden="true"
        />
      </span>
      <span
        aria-hidden={isCompact}
        className={cn(
          "overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          isCompact ? "max-w-0 opacity-0" : "max-w-36 opacity-100",
        )}
      >
        {settingsLabel}
      </span>
    </button>
  );

  return (
    <div className="flex h-full flex-col">
      <div
        className={cn(
          "flex shrink-0 items-center border-b border-sidebar-border py-3.5 transition-[padding] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          isCompact ? "justify-center px-2" : "justify-between gap-1.5 px-3",
        )}
      >
        <button
          type="button"
          onClick={() => {
            onNavigate("overview");
            closeDrawer?.();
          }}
          aria-label={isCompact ? "Về trang Tổng quan CV Manager" : undefined}
          className={cn(
            "relative z-10 flex min-h-11 min-w-0 cursor-pointer items-center rounded-[var(--radius)] text-left text-sidebar-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring",
            isCompact ? "gap-0" : "flex-1 gap-2",
          )}
        >
          <BrandLogo size="sm" />
          <span
            aria-hidden={isCompact}
            className={cn(
              "min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
              isCompact ? "max-w-0 opacity-0" : "max-w-36 opacity-100",
            )}
          >
            <span className="block truncate text-sm font-bold leading-tight text-sidebar-foreground">
              CV Manager
            </span>{" "}
            <span className="block truncate text-xs font-medium text-muted-foreground">
              Quản lý tuyển dụng
            </span>
          </span>
        </button>
        {!isCompact && onTogglePin && (
          <Button
            variant="ghost"
            size="icon"
            data-slot="sidebar-pin-button"
            aria-label={pinned ? "Bỏ ghim menu" : "Ghim menu"}
            aria-pressed={pinned}
            title={pinned ? "Bỏ ghim menu" : "Ghim menu"}
            onClick={onTogglePin}
            className={cn(
              "shrink-0 text-muted-foreground hover:text-sidebar-foreground",
              pinned && "bg-sidebar-accent text-sidebar-accent-foreground",
            )}
          >
            {pinned ? (
              <IconPinnedOff className="size-4" aria-hidden="true" />
            ) : (
              <IconPin className="size-4" aria-hidden="true" />
            )}
          </Button>
        )}
      </div>

      <nav
        aria-label="Điều hướng chính"
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain py-3",
          isCompact ? "px-1" : "px-3",
        )}
      >
        <div ref={navContainerRef} className="relative pb-1">
          {/* GPU-composited gliding active sidebar indicator */}
          <div
            ref={indicatorRef}
            data-slot="sidebar-active-indicator"
            data-animate={indicator.animate ? "true" : "false"}
            aria-hidden="true"
            style={
              {
                transform: `translate3d(0, ${String(indicator.top)}px, 0)`,
                height: `${String(Math.max(44, indicator.height))}px`,
                opacity: indicator.visible ? 1 : 0,
                "--nav-indicator-duration": `${String(indicator.durationMs)}ms`,
              } as CSSProperties
            }
            className="cv-shell-nav-indicator cv-selected-25d pointer-events-none absolute inset-x-0 top-0 z-0 rounded-[var(--radius)] border border-[var(--selected-surface-border)] bg-sidebar-accent"
          >
            <span
              ref={accentBarRef}
              className="cv-nav-accent-bar absolute top-2 bottom-2 left-0 z-10 w-[3.5px] origin-center rounded-full bg-[var(--brand-mark)]"
            />
          </div>

          <div className={cn(isCompact ? "space-y-3.5" : "space-y-3")}>
            {visibleGroups.map((group, groupIndex) => (
              <div
                key={group.title || "primary"}
                className={cn(
                  "relative z-10",
                  groupIndex > 0 && "border-t border-sidebar-border pt-3",
                  isCompact ? "space-y-0" : "space-y-0.5",
                )}
              >
                {group.title !== "" && (
                  <p
                    aria-hidden={isCompact}
                    className={cn(
                      "m-0 overflow-hidden whitespace-nowrap px-2.5 text-xs font-semibold text-muted-foreground transition-[opacity,max-height,padding] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                      isCompact
                        ? "max-h-0 pb-0 opacity-0"
                        : "max-h-6 pb-0.5 opacity-100",
                    )}
                  >
                    {group.title}
                  </p>
                )}
                <ul
                  className={cn(
                    "m-0 list-none p-0",
                    isCompact ? "space-y-1.5" : "space-y-0.5",
                  )}
                >
                  {group.items.map((item) => {
                    const Icon = item.icon ?? STAFF_NAV_ICONS[item.id];
                    const active = activeNavId === item.id;
                    const badge = resolveNavBadge(item);
                    const expandedBadgeVariant = badge
                      ? resolveBadgeVariant(badge.tone, active, false)
                      : "accent";
                    const compactBadgeVariant = badge
                      ? resolveBadgeVariant(badge.tone, active, true)
                      : "default";
                    const compactAriaLabel = badge
                      ? `${item.label}, ${badge.accessibleLabel}`
                      : item.label;
                    return (
                      <li key={item.id}>
                        <button
                          ref={(el) => {
                            setItemRef(item.id, el);
                          }}
                          type="button"
                          aria-label={isCompact ? compactAriaLabel : undefined}
                          aria-current={active ? "page" : undefined}
                          onClick={() => {
                            onNavigate(item.id);
                            closeDrawer?.();
                          }}
                          className={cn(
                            "relative z-10 flex w-full cursor-pointer items-center rounded-[var(--radius)] border border-transparent py-2 text-sm font-semibold transition-[color,background-color,padding,gap,transform] duration-300 ease-[cubic-bezier(0.32,0.08,0.18,1)] focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100",
                            isCompact
                              ? "min-h-12 justify-center gap-0 px-0"
                              : "min-h-11 gap-2.5 px-2.5",
                            active
                              ? "bg-transparent text-sidebar-accent-foreground active:translate-y-px motion-reduce:active:translate-y-0"
                              : "text-sidebar-foreground hover:bg-sidebar-accent/55 hover:text-sidebar-accent-foreground",
                          )}
                        >
                          <span
                            data-slot="sidebar-nav-icon"
                            className={cn(
                              "grid size-7 shrink-0 place-items-center rounded-[var(--radius-badge)] border transition-[color,background-color,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.32,0.08,0.18,1)] motion-reduce:transition-none",
                              active
                                ? ACTIVE_NAV_ICON_CHIP_CLASS
                                : "border-transparent text-muted-foreground",
                            )}
                          >
                            <Icon
                              className="size-[18px]"
                              stroke={active ? 2.1 : 1.75}
                              aria-hidden="true"
                            />
                          </span>
                          <span
                            aria-hidden={isCompact}
                            className={cn(
                              "flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap transition-[opacity,max-width,flex-grow] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                              isCompact
                                ? "max-w-0 flex-none opacity-0"
                                : "max-w-44 flex-1 opacity-100",
                            )}
                          >
                            <span className="flex-1 truncate text-left">
                              {item.label}
                            </span>
                            {badge && (
                              <Badge
                                data-slot="sidebar-nav-badge"
                                variant={expandedBadgeVariant}
                                size="sm"
                                aria-hidden="true"
                                className="tabular-nums"
                              >
                                {badge.tone === "success" && (
                                  <IconCircleFilled
                                    className="size-2 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                                {badge.tone === "warning" && (
                                  <IconAlertTriangle
                                    className="size-3 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                                <span>{badge.displayText}</span>
                              </Badge>
                            )}
                          </span>
                          {!isCompact && badge && (
                            <span className="sr-only">
                              {`, ${badge.accessibleLabel}`}
                            </span>
                          )}
                          {isCompact && badge && (
                            <Badge
                              data-slot="sidebar-compact-badge"
                              variant={compactBadgeVariant}
                              size="compact"
                              aria-hidden="true"
                              className={cn(
                                "pointer-events-none absolute top-1 h-[1.125rem] min-w-[1.125rem] justify-center font-bold leading-none tabular-nums ring-2",
                                badge.tone === "warning"
                                  ? "rounded-[4px] border-[1.5px]"
                                  : badge.tone === "success"
                                    ? "rounded-full border-[1.5px]"
                                    : "rounded-full",
                                badge.compactText.length > 2
                                  ? "right-0 px-0.5 text-[0.625rem] tracking-tighter"
                                  : badge.compactText.length > 1
                                    ? "right-0.5 px-0.5 text-[0.6875rem]"
                                    : "right-1 px-1 text-[0.6875rem]",
                                active ? "ring-sidebar-accent" : "ring-sidebar",
                              )}
                            >
                              <span>{badge.compactText}</span>
                            </Badge>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </nav>

      <div
        className={cn(
          "shrink-0 space-y-2 border-t border-sidebar-border bg-sidebar shadow-[0_-4px_14px_-6px_rgb(14_20_43_/_0.12)] dark:shadow-[0_-6px_18px_-6px_rgb(0_0_0_/_0.6)]",
          isCompact ? "px-1 pt-3 pb-3.5" : "px-3 pt-3 pb-3.5",
        )}
      >
        {connection && (!isCompact || connectionLost) && (
          <p
            data-slot="sidebar-connection"
            data-lost={connectionLost ? "true" : undefined}
            title={connection}
            className={cn(
              "m-0 flex items-center gap-2 px-2 pb-1 text-xs",
              isCompact && "justify-center px-0",
              connectionLost
                ? "font-semibold text-warning"
                : "text-muted-foreground",
            )}
          >
            {connectionLost ? (
              <IconAlertTriangle
                aria-hidden="true"
                className="size-4 shrink-0"
              />
            ) : (
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-success"
              />
            )}
            <span className={isCompact ? "sr-only" : "min-w-0"}>
              {connection}
            </span>
          </p>
        )}

        {settingsButton}

        <div
          className={cn(
            "flex items-center",
            isCompact
              ? "justify-center"
              : "gap-1.5 rounded-[var(--radius)] border border-border bg-card p-1.5 shadow-[var(--shadow-xs)]",
          )}
        >
          {!isCompact && (
            <button
              type="button"
              data-slot="sidebar-account-button"
              onClick={() => {
                onNavigate("settings");
                closeDrawer?.();
              }}
              className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[var(--radius)] px-1.5 py-1 text-left transition-colors hover:bg-accent/65 focus-visible:outline-[3px] focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
            >
              <span
                aria-hidden="true"
                className="grid size-8 shrink-0 place-items-center rounded-[var(--radius)] bg-accent text-xs font-bold text-accent-foreground"
              >
                {initials}
              </span>
              <span className="min-w-0 flex-1">
                <span className="sr-only">Mở cài đặt cho </span>
                <span className="block truncate text-xs font-semibold text-foreground">
                  {displayAccount}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {displayRole}
                </span>
              </span>
            </button>
          )}
          <Button
            key="sidebar-logout"
            variant="ghost"
            size="icon"
            className={cn(isCompact && "w-full")}
            onClick={onOpenLogout}
            aria-label="Đăng xuất"
          >
            <IconLogout
              className={isCompact ? "size-5" : "size-4"}
              aria-hidden="true"
            />
          </Button>
        </div>
      </div>
    </div>
  );
}
