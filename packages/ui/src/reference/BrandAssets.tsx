"use client";

import { createElement, type SVGProps } from "react";
type Props = SVGProps<SVGSVGElement> & { size?: number | string };
const shapes = {
  overview: [
    [
      "rect",
      {
        x: 3,
        y: 3,
        width: 7,
        height: 7,
        rx: 1.8,
      },
    ],
    [
      "rect",
      {
        x: 14,
        y: 3,
        width: 7,
        height: 5,
        rx: 1.8,
      },
    ],
    [
      "rect",
      {
        x: 3,
        y: 14,
        width: 7,
        height: 7,
        rx: 1.8,
      },
    ],
    [
      "rect",
      {
        x: 14,
        y: 12,
        width: 7,
        height: 9,
        rx: 1.8,
      },
    ],
  ],
  candidates: [
    [
      "circle",
      {
        cx: 9,
        cy: 7,
        r: 3,
      },
    ],
    [
      "path",
      {
        d: "M3 21v-2a6 6 0 0 1 12 0v2M16 4.5a3 3 0 0 1 0 5.5M18 14a5 5 0 0 1 3 4.6V21",
      },
    ],
  ],
  positions: [
    [
      "rect",
      {
        x: 3,
        y: 7,
        width: 18,
        height: 14,
        rx: 2.5,
      },
    ],
    [
      "path",
      {
        d: "M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12a25 25 0 0 0 18 0M10 12v3h4v-3",
      },
    ],
  ],
  companies: [
    [
      "rect",
      {
        x: 6,
        y: 3,
        width: 12,
        height: 18,
        rx: 1.8,
      },
    ],
    [
      "path",
      {
        d: "M3 21h18M9 7h.01M15 7h.01M9 11h.01M15 11h.01M10 21v-5h4v5",
      },
    ],
  ],
  review: [
    [
      "path",
      {
        d: "M8 4H6a1.5 1.5 0 0 0-1.5 1.5v14A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5v-14A1.5 1.5 0 0 0 18 4h-2",
      },
    ],
    [
      "rect",
      {
        x: 8,
        y: 2.5,
        width: 8,
        height: 4,
        rx: 1.5,
      },
    ],
    [
      "path",
      {
        d: "m8.5 12.5 2.3 2.3 4.7-4.7M9 18h6",
      },
    ],
  ],
  compare: [
    [
      "rect",
      {
        x: 3,
        y: 4,
        width: 7,
        height: 16,
        rx: 1.7,
      },
    ],
    [
      "rect",
      {
        x: 14,
        y: 4,
        width: 7,
        height: 16,
        rx: 1.7,
      },
    ],
    [
      "path",
      {
        d: "M6 8h1M17 8h1M10 12h4M6 16h1M17 16h1",
      },
    ],
  ],
  reports: [
    [
      "path",
      {
        d: "M3 21h18M5 21V11h3v10M11 21V5h3v16M17 21V9h3v12",
      },
    ],
  ],
  settings: [
    [
      "path",
      {
        d: "m9.6 3-.6 2.2-1.7 1-2.2-.6-2.4 4.1L4.3 11v2l-1.6 1.3 2.4 4.1 2.2-.6 1.7 1 .6 2.2h4.8l.6-2.2 1.7-1 2.2.6 2.4-4.1-1.6-1.3v-2l1.6-1.3-2.4-4.1-2.2.6-1.7-1-.6-2.2Z",
      },
    ],
    [
      "circle",
      {
        cx: 12,
        cy: 12,
        r: 3,
      },
    ],
  ],
  logout: [
    [
      "path",
      {
        d: "M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5M9 12h12m-4-4 4 4-4 4",
      },
    ],
  ],
} as const;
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
function icon(name: keyof typeof shapes) {
  return function ProductIcon({ size = 24, ...props }: Props) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={props["aria-label"] ? undefined : true}
        role={props["aria-label"] ? "img" : undefined}
        focusable="false"
        {...props}
      >
        {content(shapes[name])}
      </svg>
    );
  };
}
export const OverviewIcon = icon("overview");
export const CandidatesIcon = icon("candidates");
export const PositionsIcon = icon("positions");
export const CompaniesIcon = icon("companies");
export const ReviewIcon = icon("review");
export const CompareIcon = icon("compare");
export const ReportsIcon = icon("reports");
export const SettingsIcon = icon("settings");
export const LogoutIcon = icon("logout");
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
