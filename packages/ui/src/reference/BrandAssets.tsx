"use client";

import { createElement, type SVGProps } from "react";
import {
  IconBriefcase,
  IconBuilding,
  IconArrowsDiff,
  IconChartBar,
  IconClipboardCheck,
  IconLayoutDashboard,
  IconLogout,
  IconMessageCircle,
  IconSettings,
  IconSpeakerphone,
  IconUsers,
  type TablerIcon,
} from "@tabler/icons-react";
type Props = SVGProps<SVGSVGElement> & { size?: number | string };
const brandShapes = [
  [
    "path",
    {
      d: "m50 8 36 20v42L68 80V38L50 28 32 38v20l18 10 10-6v22l-10 6-36-20V28Z",
      fill: "currentColor",
      stroke: "none",
    },
  ],
] as const;
function content(entries: readonly (readonly [string, object])[]) {
  return entries.map(([tag, attributes], index) =>
    createElement(tag, { ...attributes, key: index }),
  );
}
function icon(Icon: TablerIcon) {
  return function ProductIcon({
    size = 18,
    stroke,
    color,
    strokeWidth = 1.5,
    ...props
  }: Props) {
    return (
      <Icon
        size={size}
        stroke={strokeWidth}
        color={
          stroke === "currentColor" ? (color ?? stroke) : (stroke ?? color)
        }
        aria-hidden={props["aria-label"] ? undefined : true}
        role={props["aria-label"] ? "img" : undefined}
        focusable="false"
        {...props}
      />
    );
  };
}
export const OverviewIcon = icon(IconLayoutDashboard);
export const CandidatesIcon = icon(IconUsers);
export const PositionsIcon = icon(IconBriefcase);
export const CompaniesIcon = icon(IconBuilding);
export const ReviewIcon = icon(IconClipboardCheck);
export const CompareIcon = icon(IconArrowsDiff);
export const ReportsIcon = icon(IconChartBar);
export const SupportIcon = icon(IconMessageCircle);
export const AnnouncementsIcon = icon(IconSpeakerphone);
export const SettingsIcon = icon(IconSettings);
export const LogoutIcon = icon(IconLogout);
export function BrandMark({ size = 38, ...props }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      stroke="currentColor"
      strokeWidth={4.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={props["aria-label"] ? undefined : true}
      role={props["aria-label"] ? "img" : undefined}
      focusable="false"
      {...props}
    >
      {content(brandShapes)}
    </svg>
  );
}
