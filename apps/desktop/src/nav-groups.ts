import {
  STAFF_NAV_ICONS,
  STAFF_NAV_LABELS,
  type AppNavGroup,
  type AppNavItem,
} from "@cv/ui";
import { visibleStaffLinks } from "@cv/ui/reference/StaffFrame";

export type NavBadgeCounts = Readonly<{
  unassessedCount: number;
  unreadSupportMessages: number;
  unreadAnnouncements: number;
}>;

/**
 * Builds the 2-group sidebar navigation shared across all roles:
 * primary recruiting work first, followed by "Khác" (companies + permission-gated
 * "Tin nhắn" and "Thông báo chung" via `visibleStaffLinks(permissions)`).
 */
export function buildNavGroups(
  permissions: readonly string[] | null | undefined,
  counts: NavBadgeCounts,
): readonly AppNavGroup[] {
  const visibleIds = new Set<string>(
    visibleStaffLinks(permissions).map(([id]) => id),
  );

  const reviewBadge =
    counts.unassessedCount > 0
      ? {
          badge: counts.unassessedCount,
          badgeFormat: "count" as const,
          badgeTone: "default" as const,
          badgeLabel: `${String(counts.unassessedCount)} hồ sơ chưa chấm`,
        }
      : {};

  const secondaryItems: AppNavItem[] = [
    {
      id: "companies",
      label: STAFF_NAV_LABELS.companies,
      icon: STAFF_NAV_ICONS.companies,
    },
  ];
  if (visibleIds.has("support")) {
    secondaryItems.push({
      id: "support",
      label: STAFF_NAV_LABELS.support,
      icon: STAFF_NAV_ICONS.support,
      ...(counts.unreadSupportMessages > 0
        ? {
            badge: counts.unreadSupportMessages,
            badgeFormat: "unread" as const,
            badgeTone: "warning" as const,
            badgeLabel: `${String(counts.unreadSupportMessages)} chưa đọc`,
          }
        : {}),
    });
  }
  if (visibleIds.has("announcements")) {
    secondaryItems.push({
      id: "announcements",
      label: STAFF_NAV_LABELS.announcements,
      icon: STAFF_NAV_ICONS.announcements,
      ...(counts.unreadAnnouncements > 0
        ? {
            badge: counts.unreadAnnouncements,
            badgeFormat: "unread" as const,
            badgeTone: "default" as const,
            badgeLabel: `${String(counts.unreadAnnouncements)} chưa đọc`,
          }
        : {}),
    });
  }

  return [
    {
      title: "",
      items: [
        {
          id: "overview",
          label: STAFF_NAV_LABELS.overview,
          icon: STAFF_NAV_ICONS.overview,
        },
        {
          id: "positions",
          label: STAFF_NAV_LABELS.positions,
          icon: STAFF_NAV_ICONS.positions,
        },
        {
          id: "candidates",
          label: STAFF_NAV_LABELS.candidates,
          icon: STAFF_NAV_ICONS.candidates,
        },
        {
          id: "review",
          label: STAFF_NAV_LABELS.review,
          icon: STAFF_NAV_ICONS.review,
          ...reviewBadge,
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
      title: "Khác",
      items: secondaryItems,
    },
  ];
}
