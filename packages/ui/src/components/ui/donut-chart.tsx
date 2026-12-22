"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

export interface DonutSegment {
  key: string;
  label: string;
  value: number;
  color: string;
}

export interface DonutArcGeometry {
  key: string;
  label: string;
  value: number;
  percent: number;
  color: string;
  dashArray: string;
  dashOffset: number;
}

export interface DonutChartProps {
  segments: readonly DonutSegment[];
  totalLabel: string;
  ariaLabel: string;
  emptyLabel?: string;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function computeDonutArcs(
  segments: readonly DonutSegment[],
  circumference: number,
  gapPx = 2,
): DonutArcGeometry[] {
  if (!Number.isFinite(circumference) || circumference <= 0) {
    return [];
  }

  const positive = segments.filter(
    (segment) => Number.isFinite(segment.value) && segment.value > 0,
  );
  if (positive.length === 0) {
    return [];
  }

  const total = positive.reduce((sum, segment) => sum + segment.value, 0);
  if (!Number.isFinite(total) || total <= 0) {
    return [];
  }

  if (positive.length === 1) {
    const only = positive[0];
    if (!only) return [];
    const full = round3(circumference);
    return [
      {
        key: only.key,
        label: only.label,
        value: only.value,
        percent: 100,
        color: only.color,
        dashArray: `${String(full)} 0`,
        dashOffset: 0,
      },
    ];
  }

  const safeGap =
    Number.isFinite(gapPx) && gapPx > 0
      ? Math.min(gapPx, circumference / (positive.length * 4))
      : 0;

  let cumulative = 0;
  return positive.map((segment) => {
    const rawLength = (segment.value / total) * circumference;
    const effectiveGap = Math.min(safeGap, rawLength * 0.4);
    const drawLength = round3(
      Math.min(circumference, Math.max(0.25, rawLength - effectiveGap)),
    );
    const restLength = round3(Math.max(0, circumference - drawLength));
    const startPosition = cumulative + effectiveGap / 2;
    const dashOffset =
      startPosition === 0
        ? 0
        : round3(
            (((circumference - startPosition) % circumference) +
              circumference) %
              circumference,
          );
    cumulative += rawLength;

    return {
      key: segment.key,
      label: segment.label,
      value: segment.value,
      percent: Math.round((segment.value / total) * 100),
      color: segment.color,
      dashArray: `${String(drawLength)} ${String(restLength)}`,
      dashOffset,
    };
  });
}

export function DonutChart({
  segments,
  totalLabel,
  ariaLabel,
  emptyLabel = "Chưa có dữ liệu",
  size = 168,
  strokeWidth = 22,
  className,
}: DonutChartProps): React.JSX.Element {
  const [hoveredKey, setHoveredKey] = React.useState<string | null>(null);
  const [pinnedKey, setPinnedKey] = React.useState<string | null>(null);

  const safeSize = Number.isFinite(size) && size > 0 ? size : 168;
  const safeStroke =
    Number.isFinite(strokeWidth) &&
    strokeWidth > 0 &&
    strokeWidth < safeSize / 2
      ? strokeWidth
      : 22;
  const center = safeSize / 2;
  const radius = (safeSize - safeStroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const normalizedSegments = React.useMemo(
    () =>
      segments.map((segment) => {
        const safeValue =
          Number.isFinite(segment.value) && segment.value > 0
            ? segment.value
            : 0;
        return {
          ...segment,
          value: safeValue,
          safeValue,
        };
      }),
    [segments],
  );

  const total = React.useMemo(
    () =>
      normalizedSegments.reduce((sum, segment) => sum + segment.safeValue, 0),
    [normalizedSegments],
  );

  const arcs = React.useMemo(
    () => computeDonutArcs(normalizedSegments, circumference, 2),
    [normalizedSegments, circumference],
  );

  const activeKey = hoveredKey ?? pinnedKey;
  const activeSegment = React.useMemo(
    () =>
      activeKey
        ? (normalizedSegments.find((segment) => segment.key === activeKey) ??
          null)
        : null,
    [activeKey, normalizedSegments],
  );
  const activePercent =
    activeSegment && total > 0
      ? Math.round((activeSegment.safeValue / total) * 100)
      : 0;

  const svgAriaLabel =
    total === 0
      ? `${ariaLabel}: 0, ${emptyLabel}`
      : `${ariaLabel}: ${total.toLocaleString("vi-VN")} ${totalLabel}`;

  return (
    <div
      data-slot="cv-donut-chart"
      className={cn("@container w-full", className)}
    >
      <div className="flex flex-col items-center gap-4 @[400px]:flex-row @[400px]:items-center @[400px]:gap-5">
        <div
          className="relative shrink-0"
          style={{ width: safeSize, height: safeSize }}
        >
          <svg
            width={safeSize}
            height={safeSize}
            viewBox={`0 0 ${String(safeSize)} ${String(safeSize)}`}
            role="img"
            aria-label={svgAriaLabel}
            className="block shrink-0 overflow-visible"
          >
            <title>{svgAriaLabel}</title>
            <circle
              data-slot="cv-donut-track"
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              strokeWidth={safeStroke}
              className="cv-donut-track stroke-[var(--donut-track,#e6ebf2)] dark:stroke-[var(--donut-track,#232b3a)]"
            />
            {arcs.length > 0 ? (
              <g transform={`rotate(-90 ${String(center)} ${String(center)})`}>
                {arcs.map((arc) => {
                  const isActive = activeKey === arc.key;
                  const isDimmed = activeKey !== null && !isActive;
                  return (
                    <circle
                      key={arc.key}
                      data-slot="cv-donut-arc"
                      data-key={arc.key}
                      data-active={isActive ? "true" : "false"}
                      cx={center}
                      cy={center}
                      r={radius}
                      fill="none"
                      stroke={arc.color}
                      strokeWidth={isActive ? safeStroke + 2 : safeStroke}
                      strokeDasharray={arc.dashArray}
                      strokeDashoffset={arc.dashOffset}
                      strokeLinecap="butt"
                      className={cn(
                        "cv-donut-arc cursor-pointer",
                        isDimmed && "opacity-40",
                      )}
                      onMouseEnter={() => {
                        setHoveredKey(arc.key);
                      }}
                      onMouseLeave={() => {
                        setHoveredKey(null);
                      }}
                      onClick={() => {
                        setPinnedKey((prev) =>
                          prev === arc.key ? null : arc.key,
                        );
                      }}
                    />
                  );
                })}
              </g>
            ) : null}
          </svg>

          <div
            data-slot="cv-donut-center"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-5 text-center"
          >
            {activeSegment ? (
              <>
                <span className="font-mono text-2xl leading-none font-bold tabular-nums text-foreground">
                  {activeSegment.safeValue.toLocaleString("vi-VN")}
                </span>
                <span className="mt-1 font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                  {`${String(activePercent)}%`}
                </span>
                <span className="mt-0.5 max-w-full truncate text-[11px] font-medium text-muted-foreground">
                  {activeSegment.label}
                </span>
              </>
            ) : (
              <>
                <span className="font-mono text-2xl leading-none font-bold tabular-nums text-foreground">
                  {total.toLocaleString("vi-VN")}
                </span>
                <span className="mt-1 max-w-full truncate text-[11px] font-medium text-muted-foreground">
                  {total === 0 ? emptyLabel : totalLabel}
                </span>
              </>
            )}
          </div>
        </div>

        <ul
          data-slot="cv-donut-legend"
          className="m-0 flex w-full min-w-0 flex-1 list-none flex-col gap-1 p-0"
        >
          {normalizedSegments.map((segment) => {
            const { safeValue } = segment;
            const percent =
              total > 0 ? Math.round((safeValue / total) * 100) : 0;
            const isActive = activeKey === segment.key;
            const isPinned = pinnedKey === segment.key;

            return (
              <li key={segment.key} className="min-w-0">
                <button
                  type="button"
                  data-slot="cv-donut-legend-item"
                  data-cv-primitive=""
                  data-key={segment.key}
                  aria-pressed={isPinned}
                  className={cn(
                    "flex min-h-[44px] w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-[var(--radius,0.5rem)] px-2 py-2 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
                    isActive && "bg-muted",
                  )}
                  onMouseEnter={() => {
                    setHoveredKey(segment.key);
                  }}
                  onMouseLeave={() => {
                    setHoveredKey(null);
                  }}
                  onFocus={() => {
                    setHoveredKey(segment.key);
                  }}
                  onBlur={() => {
                    setHoveredKey(null);
                  }}
                  onClick={() => {
                    setPinnedKey((prev) =>
                      prev === segment.key ? null : segment.key,
                    );
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: segment.color }}
                    />
                    <span className="min-w-0 truncate font-medium text-foreground">
                      {segment.label}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                    <strong className="font-semibold text-foreground">
                      {safeValue.toLocaleString("vi-VN")}
                    </strong>{" "}
                    {`(${String(percent)}%)`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
