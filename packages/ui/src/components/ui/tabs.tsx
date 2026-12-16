"use client";

import * as React from "react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

type TabsVariant = "line" | "boxed" | "vertical" | "default";

const TabsVariantContext = React.createContext<TabsVariant>("line");

export function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="cv-tabs"
      data-orientation={orientation}
      orientation={orientation}
      className={cn(
        "flex gap-4",
        orientation === "horizontal" ? "flex-col" : "flex-col md:flex-row",
        className,
      )}
      {...props}
    />
  );
}

export function TabsList({
  className,
  variant = "line",
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & {
  variant?: TabsVariant;
}) {
  const resolvedVariant = variant === "default" ? "boxed" : variant;
  return (
    <TabsVariantContext.Provider value={resolvedVariant}>
      <TabsPrimitive.List
        data-slot="cv-tabs-list"
        data-variant={resolvedVariant}
        className={cn(
          resolvedVariant === "line" &&
            "inline-flex flex-wrap items-center gap-2 overflow-visible border-b border-border pt-1 pb-1.5",
          resolvedVariant === "boxed" &&
            "inline-flex flex-wrap items-center gap-2 overflow-visible rounded-[var(--radius,0.5rem)] border border-border bg-muted px-1.5 pt-2 pb-2.5",
          resolvedVariant === "vertical" &&
            "flex flex-row flex-wrap gap-2.5 overflow-visible pt-1 pb-3 md:w-56 md:shrink-0 md:flex-col",
          className,
        )}
        {...props}
      >
        {children}
      </TabsPrimitive.List>
    </TabsVariantContext.Provider>
  );
}

export function TabsTrigger({
  className,
  variant,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger> & {
  variant?: TabsVariant;
}) {
  const inherited = React.useContext(TabsVariantContext);
  const raw = variant ?? inherited;
  const resolvedVariant = raw === "default" ? "boxed" : raw;
  return (
    <TabsPrimitive.Trigger
      data-slot="cv-tabs-trigger"
      data-cv-primitive=""
      data-variant={resolvedVariant}
      className={cn(
        "relative inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 text-sm font-medium whitespace-nowrap text-muted-foreground transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:text-foreground focus-visible:z-20 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50",
        resolvedVariant === "line" &&
          "rounded-t-[var(--radius,0.5rem)] border-b-2 border-transparent px-3.5 py-2 data-[state=active]:z-10 data-[state=active]:border-primary data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-[var(--selected-ink,#0f37b2)] data-[state=active]:cv-selected-tab-line-25d",
        resolvedVariant === "boxed" &&
          "rounded-[var(--radius,0.5rem)] border border-transparent px-3.5 py-2 data-[state=active]:z-10 data-[state=active]:border-primary data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:cv-selected-25d data-[state=active]:cv-selected-25d-lift",
        resolvedVariant === "vertical" &&
          "w-auto justify-start rounded-[var(--radius,0.5rem)] border border-transparent px-3.5 py-2.5 text-left md:w-full data-[state=active]:z-10 data-[state=active]:border-primary data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-[var(--selected-ink,#0f37b2)] data-[state=active]:cv-selected-25d data-[state=active]:cv-selected-25d-lift",
        className,
      )}
      {...props}
    >
      {props.asChild ? (
        children
      ) : (
        <span
          className={cn(
            "relative z-[1] inline-flex items-center gap-[inherit]",
            resolvedVariant === "vertical" ? "justify-start" : "justify-center",
          )}
        >
          {children}
        </span>
      )}
    </TabsPrimitive.Trigger>
  );
}

export function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="cv-tabs-content"
      className={cn("min-w-0 flex-1", className)}
      {...props}
    />
  );
}
