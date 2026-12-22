import type { ReactNode } from "react";
import type { IconLayoutDashboard } from "@tabler/icons-react";

export type StaffRoute =
  | "overview"
  | "companies"
  | "positions"
  | "candidates"
  | "profile"
  | "review"
  | "compare"
  | "screening"
  | "operations-staff"
  | "support"
  | "reports"
  | "settings"
  | "login";

export type AppNavIcon = typeof IconLayoutDashboard;

export type AppNavBadgeTone = "default" | "success" | "warning";

export interface AppNavItem {
  id: StaffRoute;
  label: string;
  /** Optional custom icon; defaults to `STAFF_NAV_ICONS[id]` when omitted. */
  icon?: AppNavIcon | undefined;
  /** Optional positive count rendered as a badge in both expanded and collapsed modes. */
  badge?: number | undefined;
  /** Legacy alias for `badge` retained for backward compatibility. */
  badgeCount?: number | undefined;
  /** Visual and semantic badge tone (`"default" | "success" | "warning"`). */
  badgeTone?: AppNavBadgeTone | undefined;
  /** Screen-reader and collapsed-tooltip text (e.g. `"3 nhân viên đang trực tuyến"`). */
  badgeLabel?: string | undefined;
}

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
  onSelect: () => void;
}

export interface AppShellProps {
  route: StaffRoute;
  breadcrumbTrail?: readonly string[] | undefined;
  collapsed: boolean;
  onToggleCollapse: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onNavigate: (next: StaffRoute) => void;
  onLogout: () => void;
  account?: string | null | undefined;
  role?: string | undefined;
  connection?: string | undefined;
  notice?: string | null | undefined;
  unassessedCount?: number | undefined;
  statusMessage?: string | undefined;
  searchHits?: readonly AppSearchHit[] | undefined;
  searchLoading?: boolean | undefined;
  onOpenSearch?: (() => void) | undefined;
  navGroups?: readonly AppNavGroup[] | undefined;
  mainId?: string | undefined;
  children: ReactNode;
}
