"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { StaffRoute } from "./types";

export interface SidebarIndicatorState {
  top: number;
  height: number;
  visible: boolean;
  animate: boolean;
  durationMs: number;
}

function measureNavButton(
  btn: HTMLButtonElement,
  container: HTMLDivElement,
): { top: number; height: number } | null {
  const height = btn.offsetHeight;
  if (!(height >= 1) || !(container.offsetHeight >= 1)) {
    return null;
  }
  let top = 0;
  let node: HTMLElement | null = btn;
  while (node && node !== container) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
    if (node && node !== container) top += node.clientTop;
  }
  return {
    top: Math.round(top),
    height: Math.round(height),
  };
}

function isReducedMotionPreferred(): boolean {
  if (typeof window === "undefined") return false;
  const browserWindow: Partial<Pick<Window, "matchMedia">> = window;
  const reducedByMedia =
    typeof browserWindow.matchMedia === "function" &&
    browserWindow.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return (
    reducedByMedia ||
    document.documentElement.dataset["reducedMotion"] === "true"
  );
}

export function resolveActiveNavId(route: StaffRoute): StaffRoute | null {
  return route === "screening"
    ? "positions"
    : route === "profile"
      ? "candidates"
      : route === "settings" || route === "login"
        ? null
        : route;
}

export function useSidebarIndicator(
  route: StaffRoute,
  isCompact: boolean,
  navLayoutKey = "",
) {
  const navContainerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef(new Map<StaffRoute, HTMLButtonElement | null>());
  const metricsRef = useRef(
    new Map<StaffRoute, { top: number; height: number }>(),
  );
  const indicatorRef = useRef<HTMLDivElement | null>(null);
  const accentBarRef = useRef<HTMLSpanElement | null>(null);
  const barAnimRef = useRef<Animation | null>(null);
  const prevTopRef = useRef<number>(0);
  const prevHeightRef = useRef<number>(44);
  const visibleRef = useRef<boolean>(false);
  const lastGlidedIdRef = useRef<StaffRoute | null>(null);
  const initializedRef = useRef<boolean>(false);

  const [indicator, setIndicator] = useState<SidebarIndicatorState>({
    top: 0,
    height: 44,
    visible: false,
    animate: false,
    durationMs: 380,
  });

  const activeNavId = resolveActiveNavId(route);

  const activeNavIdRef = useRef<StaffRoute | null>(activeNavId);
  activeNavIdRef.current = activeNavId;

  const setItemRef = (id: StaffRoute, el: HTMLButtonElement | null) => {
    itemRefs.current.set(id, el);
  };

  const glideTo = (targetId: StaffRoute | null) => {
    const container = navContainerRef.current;
    if (!container) return;

    const reduced = isReducedMotionPreferred();

    if (!targetId) {
      barAnimRef.current?.cancel();
      barAnimRef.current = null;
      lastGlidedIdRef.current = null;
      visibleRef.current = false;
      const exitTop = prevTopRef.current + 10;
      if (indicatorRef.current) {
        indicatorRef.current.setAttribute(
          "data-animate",
          reduced ? "false" : "true",
        );
        indicatorRef.current.style.setProperty(
          "--nav-indicator-duration",
          "220ms",
        );
        indicatorRef.current.style.transform = `translate3d(0, ${String(exitTop)}px, 0)`;
        indicatorRef.current.style.opacity = "0";
      }
      setIndicator((prev) =>
        prev.visible
          ? {
              ...prev,
              top: exitTop,
              visible: false,
              animate: !reduced,
              durationMs: 220,
            }
          : prev,
      );
      return;
    }

    let metric = metricsRef.current.get(targetId);
    if (!metric) {
      const btn = itemRefs.current.get(targetId);
      if (btn) {
        const measured = measureNavButton(btn, container);
        if (measured) {
          metricsRef.current.set(targetId, measured);
          metric = measured;
        }
      }
    }
    if (!metric) return;

    const distance = Math.abs(metric.top - prevTopRef.current);
    const durationMs = Math.round(
      Math.min(500, Math.max(350, 320 + distance * 0.42)),
    );

    if (indicatorRef.current) {
      indicatorRef.current.setAttribute(
        "data-animate",
        reduced ? "false" : "true",
      );
      indicatorRef.current.style.setProperty(
        "--nav-indicator-duration",
        `${String(durationMs)}ms`,
      );
      indicatorRef.current.style.transform = `translate3d(0, ${String(metric.top)}px, 0)`;
      indicatorRef.current.style.height = `${String(Math.max(44, metric.height))}px`;
      indicatorRef.current.style.opacity = "1";
    }

    barAnimRef.current?.cancel();
    barAnimRef.current = null;
    const accentBar: Partial<Pick<Element, "animate">> | null =
      accentBarRef.current;
    if (
      distance > 12 &&
      accentBar &&
      typeof accentBar.animate === "function" &&
      !reduced
    ) {
      barAnimRef.current = accentBar.animate(
        [
          { transform: "scaleY(1)" },
          { transform: "scaleY(1.24)", offset: 0.35 },
          { transform: "scaleY(1)" },
        ],
        {
          duration: durationMs,
          easing: "cubic-bezier(0.32, 0.08, 0.18, 1)",
        },
      );
    }

    prevTopRef.current = metric.top;
    prevHeightRef.current = metric.height;
    visibleRef.current = true;
    lastGlidedIdRef.current = targetId;

    setIndicator({
      top: metric.top,
      height: metric.height,
      visible: true,
      animate: !reduced,
      durationMs,
    });
  };

  useLayoutEffect(() => {
    const syncAllMetrics = (syncCurrentWithoutAnim: boolean) => {
      const container = navContainerRef.current;
      if (!container || !(container.offsetHeight >= 1)) return;
      const nextMap = new Map<StaffRoute, { top: number; height: number }>();
      for (const [id, btn] of itemRefs.current.entries()) {
        if (!btn) continue;
        const m = measureNavButton(btn, container);
        if (m) nextMap.set(id, m);
      }
      metricsRef.current = nextMap;

      const currentId = activeNavIdRef.current;
      if (syncCurrentWithoutAnim && initializedRef.current && currentId) {
        const currentMetric = nextMap.get(currentId);
        if (!currentMetric) {
          if (visibleRef.current) {
            visibleRef.current = false;
            if (indicatorRef.current) {
              indicatorRef.current.setAttribute("data-animate", "false");
              indicatorRef.current.style.opacity = "0";
            }
            setIndicator((prev) =>
              prev.visible ? { ...prev, visible: false, animate: false } : prev,
            );
          }
        } else if (
          !visibleRef.current ||
          currentMetric.top !== prevTopRef.current ||
          currentMetric.height !== prevHeightRef.current
        ) {
          if (indicatorRef.current) {
            indicatorRef.current.setAttribute("data-animate", "false");
            indicatorRef.current.style.transform = `translate3d(0, ${String(currentMetric.top)}px, 0)`;
            indicatorRef.current.style.height = `${String(Math.max(44, currentMetric.height))}px`;
            indicatorRef.current.style.opacity = "1";
          }
          prevTopRef.current = currentMetric.top;
          prevHeightRef.current = currentMetric.height;
          visibleRef.current = true;
          setIndicator((prev) => ({
            ...prev,
            top: currentMetric.top,
            height: currentMetric.height,
            visible: true,
            animate: false,
          }));
        }
        lastGlidedIdRef.current = currentMetric ? currentId : null;
      }
    };

    syncAllMetrics(initializedRef.current);

    const onResize = () => {
      syncAllMetrics(true);
    };
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(onResize)
        : null;
    if (ro && navContainerRef.current) {
      ro.observe(navContainerRef.current);
    }
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(onResize)
        : null;
    if (mo) {
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-font-scale"],
      });
    }
    window.addEventListener("resize", onResize);
    return () => {
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [isCompact, navLayoutKey]);

  useLayoutEffect(() => {
    const container = navContainerRef.current;
    if (!container) return;

    if (!initializedRef.current) {
      initializedRef.current = true;
      lastGlidedIdRef.current = activeNavId;
      if (!activeNavId) {
        setIndicator({
          top: 0,
          height: 44,
          visible: false,
          animate: false,
          durationMs: 220,
        });
        return;
      }
      let metric = metricsRef.current.get(activeNavId);
      if (!metric) {
        const btn = itemRefs.current.get(activeNavId);
        if (btn) {
          const measured = measureNavButton(btn, container);
          if (measured) {
            metricsRef.current.set(activeNavId, measured);
            metric = measured;
          }
        }
      }
      if (!metric) return;
      prevTopRef.current = metric.top;
      prevHeightRef.current = metric.height;
      visibleRef.current = true;
      setIndicator({
        top: metric.top,
        height: metric.height,
        visible: true,
        animate: false,
        durationMs: 380,
      });
      return;
    }

    if (lastGlidedIdRef.current === activeNavId) {
      return;
    }

    glideTo(activeNavId);
  }, [activeNavId]);

  useEffect(() => {
    if (!initializedRef.current || indicator.animate || !indicator.visible) {
      return;
    }
    if (isReducedMotionPreferred()) {
      return;
    }
    const timerId = window.setTimeout(() => {
      if (indicatorRef.current) {
        indicatorRef.current.setAttribute("data-animate", "true");
      }
      setIndicator((prev) =>
        prev.animate ? prev : { ...prev, animate: true },
      );
    }, 70);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [indicator.animate, indicator.top, indicator.height, indicator.visible]);

  // A short window scrolls the list: keep the current item in view.
  useEffect(() => {
    if (!activeNavId) return;
    const item:
      Partial<Pick<HTMLElement, "scrollIntoView">> | null | undefined =
      itemRefs.current.get(activeNavId);
    if (item && typeof item.scrollIntoView === "function") {
      item.scrollIntoView({ block: "nearest" });
    }
  }, [activeNavId, isCompact, navLayoutKey]);

  useEffect(() => {
    return () => {
      barAnimRef.current?.cancel();
    };
  }, []);

  return {
    activeNavId,
    navContainerRef,
    indicatorRef,
    accentBarRef,
    indicator,
    setItemRef,
  };
}
