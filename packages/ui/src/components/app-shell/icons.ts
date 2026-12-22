import {
  IconArrowsDiff,
  IconBriefcase2,
  IconBuildingSkyscraper,
  IconFileCv,
  IconLayoutDashboard,
  IconMessages,
  IconReportAnalytics,
  IconSettings,
  IconUserShield,
  IconUsersGroup,
} from "@tabler/icons-react";
import type { AppNavIcon, StaffRoute } from "./types";

export const STAFF_NAV_ICONS: Readonly<Record<StaffRoute, AppNavIcon>> = {
  overview: IconLayoutDashboard,
  companies: IconBuildingSkyscraper,
  positions: IconBriefcase2,
  candidates: IconUsersGroup,
  profile: IconUsersGroup,
  review: IconFileCv,
  compare: IconArrowsDiff,
  screening: IconBriefcase2,
  "operations-staff": IconUserShield,
  support: IconMessages,
  reports: IconReportAnalytics,
  settings: IconSettings,
  login: IconLayoutDashboard,
};
