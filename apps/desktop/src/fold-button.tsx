import type { JSX, ReactNode, Ref } from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { cn } from "@cv/ui/lib/utils";

type FoldButtonProps = {
  open: boolean;
  onToggle: () => void;
  controls: string;
  children: ReactNode;
  className?: string | undefined;
  ref?: Ref<HTMLButtonElement> | undefined;
} & {
  [key: `data-${string}`]: string | undefined;
};

/** Opens or closes a section whose controlled element keeps the matching id. */
export function FoldButton({
  open,
  onToggle,
  controls,
  children,
  className,
  ref,
  ...data
}: FoldButtonProps): JSX.Element {
  return (
    <button
      ref={ref}
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(
        "flex min-h-11 cursor-pointer items-center justify-between gap-2 text-left text-sm font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
      {...data}
    >
      {children}
      <IconChevronDown
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
          open && "rotate-180",
        )}
      />
    </button>
  );
}
