import { useId } from "react";
import type { Criterion } from "@cv/api-client/position";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { decimalInput } from "./exact-decimal";

export type DurationRange = NonNullable<
  Criterion["levels"][number]["duration"]
>;

/** Plain-Vietnamese meaning of a stored month range, preserving every boundary combination. */
export function formatDurationRange(duration: DurationRange): string {
  const lower = duration.lower_closed
    ? `từ ${duration.lower} tháng`
    : `trên ${duration.lower} tháng`;
  if (duration.upper === null) {
    return `${lower} trở lên`;
  }
  const upper = duration.upper_closed
    ? `đến hết ${duration.upper} tháng`
    : `đến dưới ${duration.upper} tháng`;
  return `${lower} ${upper}`;
}

export function CriterionDuration({
  levels,
  decimalCharacters,
  disabled,
  onChange,
}: {
  levels: Criterion["levels"];
  decimalCharacters: number;
  disabled: boolean;
  onChange: (levels: Criterion["levels"]) => void;
}) {
  const idPrefix = useId();
  const usesDuration = levels.some((level) => level.duration !== null);

  const updateDuration = (
    index: number,
    patch: Partial<DurationRange>,
  ): void => {
    onChange(
      levels.map((level, at) =>
        at === index && level.duration
          ? { ...level, duration: { ...level.duration, ...patch } }
          : level,
      ),
    );
  };

  const setUpper = (index: number, text: string): void => {
    updateDuration(
      index,
      text.trim() === ""
        ? { upper: null, upper_closed: false }
        : { upper: text },
    );
  };

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex items-center gap-2.5">
        <Checkbox
          id={`${idPrefix}-duration-toggle`}
          disabled={disabled}
          checked={usesDuration}
          onCheckedChange={(checked) => {
            onChange(
              levels.map((level) => ({
                ...level,
                duration:
                  checked === true
                    ? {
                        unit: "months",
                        lower: "0",
                        upper: null,
                        lower_closed: true,
                        upper_closed: false,
                      }
                    : null,
              })),
            );
          }}
        />
        <Label
          htmlFor={`${idPrefix}-duration-toggle`}
          className="cursor-pointer font-medium"
        >
          Dùng các khoảng thời lượng theo tháng
        </Label>
      </div>

      {usesDuration && (
        <p className="m-0 text-xs text-muted-foreground">
          Nhập số tháng cho từng mức; hệ thống kiểm tra chồng lấn khi lưu và
          duyệt.
        </p>
      )}

      {levels.map((anchor, index) => {
        const duration = anchor.duration;
        if (!duration) return null;
        const levelText = String(anchor.level);
        return (
          <div
            key={anchor.level}
            className="grid gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-card p-3"
          >
            <p className="m-0 text-xs font-medium text-foreground">
              Mức {levelText}: {formatDurationRange(duration)}
            </p>
            <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))]">
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={`${idPrefix}-dur-lo-${levelText}`}>
                  {duration.lower_closed
                    ? `Mức ${levelText}: từ … tháng`
                    : `Mức ${levelText}: trên … tháng`}
                </Label>
                <Input
                  id={`${idPrefix}-dur-lo-${levelText}`}
                  value={duration.lower}
                  disabled={disabled}
                  maxLength={decimalCharacters}
                  inputMode="decimal"
                  className="font-mono tabular-nums"
                  onChange={(event) => {
                    updateDuration(index, { lower: event.target.value });
                  }}
                  onBlur={(event) => {
                    const normalized = decimalInput(event.target.value);
                    if (normalized !== duration.lower) {
                      updateDuration(index, { lower: normalized });
                    }
                  }}
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={`${idPrefix}-dur-lo-kind-${levelText}`}>
                  Mức {levelText}: mốc bắt đầu
                </Label>
                <Select
                  value={duration.lower_closed ? "from" : "above"}
                  disabled={disabled}
                  onValueChange={(nextValue) => {
                    updateDuration(index, {
                      lower_closed: nextValue === "from",
                    });
                  }}
                >
                  <SelectTrigger id={`${idPrefix}-dur-lo-kind-${levelText}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent data-cv-screen="" position="popper">
                    <SelectItem value="from">Từ … tháng</SelectItem>
                    <SelectItem value="above">Trên … tháng</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={`${idPrefix}-dur-hi-${levelText}`}>
                  {duration.upper_closed
                    ? `Mức ${levelText}: đến hết … tháng (trống là không giới hạn)`
                    : `Mức ${levelText}: đến dưới … tháng (trống là không giới hạn)`}
                </Label>
                <Input
                  id={`${idPrefix}-dur-hi-${levelText}`}
                  value={duration.upper ?? ""}
                  disabled={disabled}
                  maxLength={decimalCharacters}
                  inputMode="decimal"
                  className="font-mono tabular-nums"
                  onChange={(event) => {
                    setUpper(index, event.target.value);
                  }}
                  onBlur={(event) => {
                    const normalized = decimalInput(event.target.value);
                    if (
                      normalized !== (duration.upper ?? "") ||
                      (normalized === "" && duration.upper_closed)
                    ) {
                      setUpper(index, normalized);
                    }
                  }}
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={`${idPrefix}-dur-hi-kind-${levelText}`}>
                  Mức {levelText}: mốc kết thúc
                </Label>
                <Select
                  value={duration.upper_closed ? "through" : "below"}
                  disabled={disabled || duration.upper === null}
                  onValueChange={(nextValue) => {
                    updateDuration(index, {
                      upper_closed: nextValue === "through",
                    });
                  }}
                >
                  <SelectTrigger id={`${idPrefix}-dur-hi-kind-${levelText}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent data-cv-screen="" position="popper">
                    <SelectItem value="below">Đến dưới … tháng</SelectItem>
                    <SelectItem value="through">Đến hết … tháng</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
