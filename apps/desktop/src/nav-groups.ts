import {
  STAFF_NAV_ICONS,
  STAFF_NAV_LABELS,
  type AppNavGroup,
  type StaffRoute,
} from "@cv/ui";

export type NavBadgeCounts = Readonly<{
  unassessedCount: number;
  onlineStaffCount: number;
  unreadSupportMessages: number;
  unreadAnnouncements: number;
}>;

export const RECRUITER_BLOCKED_ROUTES: ReadonlySet<StaffRoute> = new Set([
  "candidates",
  "profile",
  "reports",
  "operations-staff",
]);

/** Builds role-scoped sidebar navigation groups for Admin (4 groups) and Recruiter (6 items). */
export function buildRoleNavGroups(
  role: "admin" | "recruiter" | undefined,
  counts: NavBadgeCounts,
): readonly AppNavGroup[] {
  const reviewBadge =
    counts.unassessedCount > 0
      ? {
          badge: counts.unassessedCount,
          badgeTone: "default" as const,
          badgeLabel: `${String(counts.unassessedCount)} hồ sơ chưa chấm`,
        }
      : {};

  if (role === "recruiter") {
    const supportTotal =
      counts.unreadSupportMessages + counts.unreadAnnouncements;
    return [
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
        title: "Tra cứu (Chỉ đọc)",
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
        title: "Công việc được giao",
        items: [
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
        ],
      },
      {
        title: "Hỗ trợ",
        items: [
          {
            id: "support",
            label: "Hỏi đáp Admin",
            icon: STAFF_NAV_ICONS.support,
            ...(supportTotal > 0
              ? {
                  badge: supportTotal,
                  badgeTone: "warning" as const,
                  badgeLabel: `${String(supportTotal)} tin nhắn và thông báo chưa đọc`,
                }
              : {}),
          },
        ],
      },
    ];
  }

  return [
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
          ...reviewBadge,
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
          ...(counts.onlineStaffCount > 0
            ? {
                badge: counts.onlineStaffCount,
                badgeTone: "success" as const,
                badgeLabel: `${String(counts.onlineStaffCount)} nhân viên đang trực tuyến`,
              }
            : {}),
        },
        {
          id: "support",
          label: STAFF_NAV_LABELS.support,
          icon: STAFF_NAV_ICONS.support,
          ...(counts.unreadSupportMessages > 0
            ? {
                badge: counts.unreadSupportMessages,
                badgeTone: "warning" as const,
                badgeLabel: `${String(counts.unreadSupportMessages)} tin nhắn chưa đọc từ nhân viên`,
              }
            : {}),
        },
        {
          id: "reports",
          label: STAFF_NAV_LABELS.reports,
          icon: STAFF_NAV_ICONS.reports,
        },
      ],
    },
  ];
}
