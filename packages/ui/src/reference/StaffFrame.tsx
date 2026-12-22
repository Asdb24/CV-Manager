"use client";

import { useEffect, useState, type ReactNode } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import { AnimatedNavigation } from "./AnimatedNavigation";
import { Button } from "./components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog";
import { skipToContent } from "./skip-to-content";
import {
  BrandMark,
  OverviewIcon,
  CandidatesIcon,
  PositionsIcon,
  CompaniesIcon,
  ReviewIcon,
  CompareIcon,
  ReportsIcon,
  SupportIcon,
  AnnouncementsIcon,
  SettingsIcon,
  LogoutIcon,
} from "./BrandAssets";

export const staffLinks = [
  ["overview", "Tổng quan", OverviewIcon],
  ["candidates", "Ứng viên", CandidatesIcon],
  ["positions", "Vị trí tuyển dụng", PositionsIcon],
  ["companies", "Công ty", CompaniesIcon],
  ["review", "Đánh giá hồ sơ", ReviewIcon],
  ["compare", "Đối chiếu", CompareIcon],
  ["reports", "Báo cáo", ReportsIcon],
  ["support", "Tin nhắn", SupportIcon],
  ["announcements", "Thông báo chung", AnnouncementsIcon],
] as const;
/** "screening" is a position's batch board and highlights "positions". */
export type StaffRoute =
  | (typeof staffLinks)[number][0]
  | "profile"
  | "screening"
  | "settings"
  | "login";
export const staffLabels: Record<StaffRoute, string> = {
  overview: "Tổng quan",
  candidates: "Ứng viên",
  positions: "Vị trí tuyển dụng",
  companies: "Công ty",
  review: "Đánh giá hồ sơ",
  compare: "Đối chiếu",
  reports: "Báo cáo",
  support: "Tin nhắn",
  announcements: "Thông báo chung",
  profile: "Hồ sơ ứng viên",
  screening: "Sàng lọc lô",
  settings: "Cài đặt",
  login: "Đăng nhập",
};

export function visibleStaffLinks(permissions?: readonly string[] | null) {
  return staffLinks.filter(([id]) => {
    if (id === "support") {
      return (
        !!permissions &&
        (permissions.includes("support.read") ||
          permissions.includes("support.manage"))
      );
    }
    if (id === "announcements") {
      return !!permissions && permissions.includes("announcement.read");
    }
    return true;
  });
}

export function formatUnreadBadge(count: number | undefined): string | null {
  if (!count || count <= 0) return null;
  return count > 99 ? "99+" : String(count);
}

/** Presentation only: identity and commands are provided by the authenticated host. */
export function StaffFrame({
  route,
  navigate,
  account,
  statusLabel,
  role,
  connection,
  notice,
  logout,
  compactNavigation = false,
  permissions,
  unreadBadges,
  children,
}: {
  route: StaffRoute;
  navigate: (route: StaffRoute) => void;
  account: string | null;
  /** Optional header status label shown when `account` is null (defaults to sign-in prompt). */
  statusLabel?: string | undefined;
  role: string;
  connection: string;
  /** Build-channel label such as a development notice; null in a release build. */
  notice: string | null;
  logout: () => void;
  /** Icons only in the side navigation, for a screen that needs the width. */
  compactNavigation?: boolean;
  /** Granted permissions used to show or hide capability-gated sidebar links. */
  permissions?: readonly string[] | null | undefined;
  /** Unread message and announcement counts displayed next to chat and announcement links. */
  unreadBadges?:
    Partial<Record<"support" | "announcements", number>> | undefined;
  children: ReactNode;
}) {
  const [confirmLogout, setConfirmLogout] = useState(false);
  // A session that ends while the question is open must not reopen it later.
  useEffect(() => {
    if (route === "login") setConfirmLogout(false);
  }, [route]);
  const initials =
    account
      ?.trim()
      .split(/\s+/u)
      .map((part) => part.slice(0, 1))
      .slice(0, 2)
      .join("")
      .toLocaleUpperCase("vi") ?? "";
  return (
    <div className="new-workspace live-workspace">
      <a className="skip-link" href="#workspace-main" onClick={skipToContent}>
        Đến nội dung chính
      </a>
      <div className="demo-strip">
        {notice && <span>{notice}</span>}
        <span>AI chưa qua kiểm định độc lập</span>
      </div>
      <header className="global-header">
        {/* ai-design-check-ignore-next-line use-shared-components -- the brand mark is a home link, not a Button variant */}
        <button
          className="new-brand"
          onClick={() => {
            navigate("overview");
          }}
        >
          <span className="logo-mark">
            <BrandMark size={38} />
          </span>
          <span>
            Hồ sơ<span className="brand-caption">Quản lý tuyển dụng</span>
          </span>
        </button>
        {account ? (
          // ai-design-check-ignore-next-line use-shared-components -- the account chip combines an avatar with a name and a role line
          <button
            className="account-button"
            onClick={() => {
              navigate("settings");
            }}
          >
            <span className="initial-circle">{initials}</span>
            <span>
              {account}
              <small>{role}</small>
            </span>
          </button>
        ) : (
          <span className="signin-label">
            {statusLabel ?? "Đăng nhập để tiếp tục"}
          </span>
        )}
      </header>
      {route === "login" ? (
        children
      ) : (
        <div
          className={
            compactNavigation
              ? "workspace-layout nav-compact"
              : "workspace-layout"
          }
        >
          <aside className="workspace-nav">
            <span className="nav-section-label">Hồ sơ tuyển dụng</span>
            <AnimatedNavigation route={route}>
              {visibleStaffLinks(permissions).map(([id, label, Icon]) => {
                const badgeCount =
                  id === "support" || id === "announcements"
                    ? unreadBadges?.[id]
                    : undefined;
                const badgeText = formatUnreadBadge(badgeCount);
                return (
                  // ai-design-check-ignore-next-line use-shared-components -- a navigation item with an icon and the current-page state, styled by the shared navigation
                  <button
                    key={id}
                    aria-current={
                      route === id ||
                      (route === "profile" && id === "candidates") ||
                      (route === "screening" && id === "positions")
                        ? "page"
                        : undefined
                    }
                    title={compactNavigation ? label : undefined}
                    onClick={() => {
                      navigate(id);
                    }}
                  >
                    <Icon size={20} />
                    <span className="nav-label">{label}</span>
                    {badgeText && (
                      <>
                        <span className="nav-unread-badge" aria-hidden="true">
                          {badgeText}
                        </span>
                        <span className="sr-only">
                          {`, ${String(badgeCount ?? 0)} chưa đọc`}
                        </span>
                      </>
                    )}
                  </button>
                );
              })}
            </AnimatedNavigation>
            <div className="nav-meta">
              <p>
                <span className="connection-dot" />
                {connection}
              </p>
              <Button
                variant="ghost"
                aria-current={route === "settings" ? "page" : undefined}
                title={compactNavigation ? "Cài đặt" : undefined}
                onClick={() => {
                  navigate("settings");
                }}
              >
                <SettingsIcon size={20} />
                <span className="nav-label">Cài đặt</span>
              </Button>
              <Button
                variant="ghost"
                title={compactNavigation ? "Đăng xuất" : undefined}
                onClick={() => {
                  setConfirmLogout(true);
                }}
              >
                <LogoutIcon size={20} />
                <span className="nav-label">Đăng xuất</span>
              </Button>
            </div>
          </aside>
          <main id="workspace-main" className="workspace-main" tabIndex={-1}>
            <div className="context-line">
              <span>
                Không gian làm việc <IconChevronRight size={14} />
                {staffLabels[route]}
              </span>
              <span>{role}</span>
            </div>
            {children}
          </main>
        </div>
      )}
      <Dialog
        open={confirmLogout && route !== "login"}
        onOpenChange={(open) => {
          if (!open) setConfirmLogout(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Đăng xuất?</DialogTitle>
            <DialogDescription>
              Bạn sẽ cần tên đăng nhập và mật khẩu để vào lại.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setConfirmLogout(false);
              }}
            >
              Ở lại
            </Button>
            <Button
              onClick={() => {
                setConfirmLogout(false);
                logout();
              }}
            >
              Đăng xuất
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
