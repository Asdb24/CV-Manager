import {
  ToggleGroup,
  ToggleGroupItem,
} from "@cv/ui/reference/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@cv/ui/reference/components/ui/tooltip";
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
      size="sm"
      className="level-segments"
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
          >
            {value}
          </ToggleGroupItem>
        );
        // A closed segment ignores the pointer, so its wrapper carries the tooltip.
        return tip && !disabled ? (
          <Tooltip key={value}>
            <TooltipTrigger asChild>
              <span className="level-segment">{item}</span>
            </TooltipTrigger>
            <TooltipContent>{tip}</TooltipContent>
          </Tooltip>
        ) : (
          <span key={value} className="level-segment">
            {item}
          </span>
        );
      })}
      <span className="level-segment">
        <ToggleGroupItem value={UNKNOWN}>Chưa rõ</ToggleGroupItem>
      </span>
    </ToggleGroup>
  );
}
