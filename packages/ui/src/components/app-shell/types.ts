import type { ReactNode } from "react";
import type { IconLayoutDashboard } from "@tabler/icons-react";
import type { StaffRoute } from "../../reference/StaffFrame";

export type { StaffRoute };

export type AppNavIcon = typeof IconLayoutDashboard;

export type AppNavBadgeTone = "default" | "success" | "warning";

export type AppNavBadgeFormat = "count" | "unread";

export interface AppNavItem {
  id: StaffRoute;
  label: string;
  /** Optional custom icon; defaults to `STAFF_NAV_ICONS[id]` when omitted. */
  icon?: AppNavIcon | undefined;
  /** Optional positive count rendered as a badge in both expanded and collapsed modes. */
  badge?: number | undefined;
  /** Badge formatting strategy (`"unread"` caps at `"99+"` via `formatUnreadBadge`). */
  badgeFormat?: AppNavBadgeFormat | undefined;
  /** Visual and semantic badge tone (`"default" | "success" | "warning"`). */
  badgeTone?: AppNavBadgeTone | undefined;
  /** Screen-reader text for the badge (e.g. `"4 chưa đọc"`). */
  badgeLabel?: string | undefined;
}

export type AppShellContentWidth = "standard" | "full";

export interface AppQuickRoute {
  id: StaffRoute;
  label: string;
}

export interface AppNavGroup {
  title: string;
  items: readonly AppNavItem[];
}

export interface AppSearchHit {
  id: string;
  group: string;
  title: string;
  subtitle: string;
  /** The typed text the server matched this record on, when its title alone may not show it. */
  matchedTerm?: string | undefined;
  onSelect: () => void;
}

export interface AppShellProps {
  route: StaffRoute;
  breadcrumbTrail?: readonly string[] | undefined;
  /** The desktop menu stays open; otherwise it is a rail that opens over the page. */
  sidebarPinned: boolean;
  onToggleSidebarPin: () => void;
  /** `"full"` spans the full window width; `"standard"` caps `<main>` at `1440px`. */
  contentWidth?: AppShellContentWidth | undefined;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onNavigate: (next: StaffRoute) => void;
  onLogout: () => void;
  account?: string | null | undefined;
  /** Optional topbar status label shown when `account` is null (defaults to sign-in prompt). */
  statusLabel?: string | undefined;
  role?: string | undefined;
  connection?: string | undefined;
  /** An outage: the line turns into a warning and shows on the compact sidebar too. */
  connectionLost?: boolean | undefined;
  notice?: string | null | undefined;
  searchHits?: readonly AppSearchHit[] | undefined;
  searchLoading?: boolean | undefined;
  /** Part of the records could not be read: the dialog says so and offers a retry. */
  searchFailed?: boolean | undefined;
  onSearchTermChange?: ((term: string) => void) | undefined;
  onOpenSearch?: (() => void) | undefined;
  onCloseSearch?: (() => void) | undefined;
  navGroups: readonly AppNavGroup[];
  mainId?: string | undefined;
  /** Set when login/gate content renders its own `<main id={mainId}>` landmark. */
  hasOwnMain?: boolean | undefined;
  children: ReactNode;
}
