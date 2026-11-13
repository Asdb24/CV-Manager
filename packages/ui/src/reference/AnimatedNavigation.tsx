"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function AnimatedNavigation({
  route,
  children,
}: {
  route: string;
  children: ReactNode;
}) {
  const nav = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  });
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element) return;
    let alive = true;
    function measure() {
      const active = element?.querySelector<HTMLElement>(
        'button[aria-current="page"]',
      );
      if (!alive) return;
      if (!active) {
        setIndicator((previous) =>
          previous.width === 0 ? previous : { x: 0, y: 0, width: 0, height: 0 },
        );
        return;
      }
      const next = {
        x: active.offsetLeft,
        y: active.offsetTop,
        width: active.offsetWidth,
        height: active.offsetHeight,
      };
      setIndicator((previous) =>
        Object.keys(next).every(
          (key) =>
            previous[key as keyof typeof next] ===
            next[key as keyof typeof next],
        )
          ? previous
          : next,
      );
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const button of element.querySelectorAll("button"))
      observer.observe(button);
    void document.fonts.ready.then(measure);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [route]);
  return (
    <nav
      ref={nav}
      className="animated-navigation"
      aria-label="Điều hướng phần mềm"
      data-indicator-ready={indicator.width > 0}
    >
      <span
        className="nav-selection"
        aria-hidden="true"
        style={{
          width: indicator.width,
          height: indicator.height,
          transform: `translate(${String(indicator.x)}px, ${String(indicator.y)}px)`,
        }}
      />
      {children}
    </nav>
  );
}
