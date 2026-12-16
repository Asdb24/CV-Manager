"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

const TableCaptionContext = React.createContext<string | undefined>(undefined);

function findTableCaptionProps(children: React.ReactNode): {
  found: boolean;
  explicitId: string | undefined;
} {
  for (const child of React.Children.toArray(children)) {
    if (
      !React.isValidElement<{ id?: string; children?: React.ReactNode }>(child)
    ) {
      continue;
    }
    if (child.type === TableCaption) {
      return { found: true, explicitId: child.props.id };
    }
    if (child.props.children) {
      const nested = findTableCaptionProps(child.props.children);
      if (nested.found) {
        return nested;
      }
    }
  }
  return { found: false, explicitId: undefined };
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

  const captionInfo = findTableCaptionProps(children);
  const captionId = captionInfo.explicitId ?? generatedCaptionId;
  const hasCaption = captionInfo.found;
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
      <TableCaptionContext.Provider value={captionId}>
        <table
          data-slot="cv-table"
          className={cn("w-full border-collapse text-left text-sm", className)}
          {...props}
        >
          {children}
        </table>
      </TableCaptionContext.Provider>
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
  const contextCaptionId = React.useContext(TableCaptionContext);
  return (
    <caption
      id={id ?? contextCaptionId}
      data-slot="cv-table-caption"
      className={cn(
        "caption-bottom border-t border-border bg-muted/50 px-4 py-2.5 text-left text-xs text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}
