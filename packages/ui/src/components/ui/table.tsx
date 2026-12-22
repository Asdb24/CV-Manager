"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

type CaptionElementProps = {
  id?: string;
  children?: React.ReactNode;
  dangerouslySetInnerHTML?: { __html?: unknown };
};

/** True when a caption would give the region a non-empty name. */
function captionHasContent(props: CaptionElementProps): boolean {
  const html = props.dangerouslySetInnerHTML?.__html;
  if (typeof html === "string" && html.trim().length > 0) {
    return true;
  }
  return nodeHasContent(props.children);
}

function nodeHasContent(node: React.ReactNode): boolean {
  return React.Children.toArray(node).some((child) => {
    if (typeof child === "string") {
      return child.trim().length > 0;
    }
    if (typeof child === "number" || typeof child === "bigint") {
      return true;
    }
    if (
      React.isValidElement<{ children?: React.ReactNode }>(child) &&
      child.type === React.Fragment
    ) {
      return nodeHasContent(child.props.children);
    }
    return React.isValidElement(child);
  });
}

/**
 * Finds the table's own caption and makes sure it has an id the scroll region can point
 * at. Only the table's direct children count, looking through Fragments and arrays: it
 * never descends into other elements, so a caption inside a nested table, thead, tbody
 * or a cell is never taken as this table's caption. As in HTML, the first TableCaption is
 * the table's caption: if it is empty, nothing is linked, and later captions are always
 * ignored, so no id is duplicated.
 * A missing or empty id is replaced by the generated one; an id containing whitespace
 * cannot be referenced from aria-labelledby (a space-separated list), so it is not linked.
 */
function linkTableCaption(
  children: React.ReactNode,
  generatedId: string,
): { captionId: string | undefined; children: React.ReactNode } {
  const state: { seen: boolean; captionId: string | undefined } = {
    seen: false,
    captionId: undefined,
  };

  const visit = (nodes: React.ReactNode): React.ReactNode =>
    React.Children.map(nodes, (child) => {
      if (state.seen || !React.isValidElement<CaptionElementProps>(child)) {
        return child;
      }
      if (child.type === React.Fragment) {
        return React.cloneElement(
          child,
          undefined,
          visit(child.props.children),
        );
      }
      if (child.type !== TableCaption) {
        return child;
      }
      state.seen = true;
      if (!captionHasContent(child.props)) {
        return child;
      }
      const explicitId = child.props.id;
      if (typeof explicitId === "string" && explicitId.trim().length > 0) {
        if (!/\s/u.test(explicitId)) {
          state.captionId = explicitId;
        }
        return child;
      }
      state.captionId = generatedId;
      return React.cloneElement(child, { id: generatedId });
    });

  const linkedChildren = visit(children);
  return { captionId: state.captionId, children: linkedChildren };
}

export function Table({
  className,
  containerLabel,
  scrollable = false,
  children,
  ...props
}: React.ComponentProps<"table"> & {
  containerLabel?: string;
  scrollable?: boolean;
}) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [isOverflowing, setIsOverflowing] = React.useState(false);
  const generatedCaptionId = React.useId();

  React.useEffect(() => {
    if (scrollable) {
      return;
    }
    const element = containerRef.current;
    if (!element) {
      return;
    }

    const updateOverflow = () => {
      setIsOverflowing(element.scrollWidth > element.clientWidth);
    };

    updateOverflow();

    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(updateOverflow);
    observer.observe(element);
    if (element.firstElementChild) {
      observer.observe(element.firstElementChild);
    }
    return () => {
      observer.disconnect();
    };
  }, [scrollable]);

  const { captionId, children: tableChildren } = linkTableCaption(
    children,
    generatedCaptionId,
  );
  const hasCaption = captionId !== undefined;
  const isScrollRegion = scrollable || isOverflowing;
  const trimmedLabel = containerLabel?.trim() ?? "";
  const hasExplicitLabel = trimmedLabel.length > 0;
  const isAccessibleScrollRegion =
    isScrollRegion && (hasExplicitLabel || hasCaption);

  return (
    <div
      ref={containerRef}
      data-slot="cv-table-container"
      tabIndex={isAccessibleScrollRegion ? 0 : undefined}
      role={isAccessibleScrollRegion ? "region" : undefined}
      aria-label={
        isAccessibleScrollRegion && hasExplicitLabel ? trimmedLabel : undefined
      }
      aria-labelledby={
        isAccessibleScrollRegion && !hasExplicitLabel && hasCaption
          ? captionId
          : undefined
      }
      className="relative w-full overflow-x-auto rounded-[var(--radius-card,0.75rem)] border border-border bg-card focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <table
        data-slot="cv-table"
        className={cn("w-full border-collapse text-left text-sm", className)}
        {...props}
      >
        {tableChildren}
      </table>
    </div>
  );
}

export function TableHeader({
  className,
  ...props
}: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="cv-table-header"
      className={cn(
        "z-10 border-b border-border bg-muted/90 [&_tr]:hover:bg-transparent",
        className,
      )}
      {...props}
    />
  );
}

export function TableBody({
  className,
  ...props
}: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="cv-table-body"
      className={cn("divide-y divide-border", className)}
      {...props}
    />
  );
}

export function TableFooter({
  className,
  ...props
}: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="cv-table-footer"
      className={cn(
        "border-t border-border bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

export function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="cv-table-row"
      className={cn(
        "border-b border-border/80 transition-[color,background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none last:border-b-0 hover:bg-accent/45 data-[state=selected]:relative data-[state=selected]:z-[1] data-[state=selected]:border-[color:var(--selected-border,var(--primary))] data-[state=selected]:border-l-4 data-[state=selected]:border-l-primary data-[state=selected]:font-medium data-[state=selected]:text-foreground data-[state=selected]:hover:bg-accent data-[state=selected]:cv-selected-row-25d aria-selected:relative aria-selected:z-[1] aria-selected:border-[color:var(--selected-border,var(--primary))] aria-selected:border-l-4 aria-selected:border-l-primary aria-selected:font-medium aria-selected:text-foreground aria-selected:hover:bg-accent aria-selected:cv-selected-row-25d",
        className,
      )}
      {...props}
    />
  );
}

export function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="cv-table-head"
      scope="col"
      className={cn(
        "px-4 py-3 text-left text-xs font-semibold text-muted-foreground whitespace-nowrap",
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="cv-table-cell"
      className={cn("px-4 py-3 align-middle text-foreground", className)}
      {...props}
    />
  );
}

export function TableCaption({
  className,
  id,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      id={id === "" ? undefined : id}
      data-slot="cv-table-caption"
      className={cn(
        "caption-bottom border-t border-border bg-muted/50 px-4 py-2.5 text-left text-xs text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}
