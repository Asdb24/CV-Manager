import {
  ToggleGroup,
  ToggleGroupItem,
} from "@cv/ui/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@cv/ui/components/ui/tooltip";
import { LEVELS, type Criterion } from "./draft";

const UNKNOWN = "unknown";

/**
 * Levels 1–5 and Unknown as one row of segments. Levels above the evidence cap are closed;
 * each level's tooltip gives its anchor, or why it is closed.
 */
export function LevelSegments({
  criterion,
  level,
  cap,
  capReason,
  disabled,
  labelledBy,
  describedBy,
  onChange,
}: {
  criterion: Criterion;
  level: number | null;
  cap: number;
  capReason: string | null;
  disabled: boolean;
  labelledBy: string;
  describedBy: string;
  onChange: (level: number | null) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      className="max-w-full flex-wrap"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      value={level === null ? UNKNOWN : String(level)}
      disabled={disabled}
      onValueChange={(value) => {
        // Choosing the selected segment again keeps it: a level is never left empty.
        if (!value) return;
        onChange(value === UNKNOWN ? null : Number(value));
      }}
    >
      {LEVELS.map((value) => {
        const closed = value > cap;
        const anchor = criterion.levels.find((l) => l.level === value);
        const tip = closed
          ? capReason
          : anchor
            ? `Mức ${String(value)}: ${anchor.description}`
            : null;
        const item = (
          <ToggleGroupItem
            value={String(value)}
            aria-label={`Mức ${String(value)}`}
            disabled={closed}
            className="font-mono font-bold tabular-nums"
          >
            {value}
          </ToggleGroupItem>
        );
        // A closed segment ignores the pointer, so its wrapper carries the tooltip.
        return tip && !disabled ? (
          <Tooltip key={value}>
            <TooltipTrigger asChild>
              <span className="inline-flex">{item}</span>
            </TooltipTrigger>
            <TooltipContent data-cv-screen="">{tip}</TooltipContent>
          </Tooltip>
        ) : (
          <span key={value} className="inline-flex">
            {item}
          </span>
        );
      })}
      <span className="inline-flex">
        <ToggleGroupItem
          value={UNKNOWN}
          className="score-unknown-hatch border-dashed text-foreground [background-image:repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklab,var(--foreground)_10%,transparent)_4px_6px)] data-[state=on]:border-warning! data-[state=on]:bg-warning-soft! data-[state=on]:text-warning! data-[state=on]:[background-image:repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklch,var(--warning)_20%,transparent)_4px_6px)]! data-[state=on]:hover:bg-warning-soft! data-[state=on]:hover:text-warning!"
        >
          Chưa rõ
        </ToggleGroupItem>
      </span>
    </ToggleGroup>
  );
}
