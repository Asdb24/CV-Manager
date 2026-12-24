import { useId, useState, type RefObject } from "react";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import type {
  Bounds,
  Criterion,
  JobSource,
  Policy,
} from "@cv/api-client/position";
import { Button } from "@cv/ui/components/ui/button";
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
import { Textarea } from "@cv/ui/components/ui/textarea";
import { recommendationLabel } from "../format";
import { FoldButton } from "../fold-button";
import { decimalInput } from "./exact-decimal";
import { CriterionDuration } from "./rubric-duration";
import { IMPORTANCE_OPTIONS, type Importance } from "./rubric-weights";

export const DEFAULT_EVIDENCE_REQUIREMENT =
  "Tìm dự án, công việc hoặc kết quả cụ thể trong CV; nếu CV không nêu rõ thì để Chưa rõ.";

export type PolicyInterval = Policy["intervals"][number];

export function IntervalAuthor({
  onAdd,
  disabled,
  decimalCharacters,
  lowerInputRef,
}: {
  onAdd: (value: PolicyInterval) => void;
  disabled: boolean;
  decimalCharacters: number;
  lowerInputRef?: RefObject<HTMLInputElement | null> | undefined;
}) {
  const idPrefix = useId();
  const [lower, setLower] = useState("");
  const [upper, setUpper] = useState("");
  const [lowerEdge, setLowerEdge] = useState("");
  const [upperEdge, setUpperEdge] = useState("");
  const [label, setLabel] = useState("");

  const canAdd =
    lower !== "" &&
    upper !== "" &&
    lowerEdge !== "" &&
    upperEdge !== "" &&
    (label === "loai" || label === "xem_xet" || label === "tot");

  return (
    <fieldset
      disabled={disabled}
      className="grid min-w-0 gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-3.5"
    >
      <legend className="px-1 text-sm font-semibold text-foreground">
        Thêm khoảng khuyến nghị
      </legend>
      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-lower`}>Cận dưới chính xác</Label>
          <Input
            ref={lowerInputRef}
            id={`${idPrefix}-lower`}
            value={lower}
            maxLength={decimalCharacters}
            inputMode="decimal"
            onChange={(event) => {
              setLower(event.target.value);
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-upper`}>Cận trên chính xác</Label>
          <Input
            id={`${idPrefix}-upper`}
            value={upper}
            maxLength={decimalCharacters}
            inputMode="decimal"
            onChange={(event) => {
              setUpper(event.target.value);
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-lower-edge`}>
            Cận dưới có thuộc khoảng
          </Label>
          <Select
            value={lowerEdge}
            disabled={disabled}
            onValueChange={setLowerEdge}
          >
            <SelectTrigger id={`${idPrefix}-lower-edge`}>
              <SelectValue placeholder="Chọn ranh giới" />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              <SelectItem value="yes">Có</SelectItem>
              <SelectItem value="no">Không</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-upper-edge`}>
            Cận trên có thuộc khoảng
          </Label>
          <Select
            value={upperEdge}
            disabled={disabled}
            onValueChange={setUpperEdge}
          >
            <SelectTrigger id={`${idPrefix}-upper-edge`}>
              <SelectValue placeholder="Chọn ranh giới" />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              <SelectItem value="yes">Có</SelectItem>
              <SelectItem value="no">Không</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-label`}>Khuyến nghị của khoảng</Label>
          <Select value={label} disabled={disabled} onValueChange={setLabel}>
            <SelectTrigger id={`${idPrefix}-label`}>
              <SelectValue placeholder="Chọn khuyến nghị" />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              <SelectItem value="loai">
                {recommendationLabel("loai")}
              </SelectItem>
              <SelectItem value="xem_xet">
                {recommendationLabel("xem_xet")}
              </SelectItem>
              <SelectItem value="tot">{recommendationLabel("tot")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={disabled || !canAdd}
          onClick={() => {
            if (label !== "loai" && label !== "xem_xet" && label !== "tot") {
              return;
            }
            onAdd({
              lower,
              upper,
              lower_closed: lowerEdge === "yes",
              upper_closed: upperEdge === "yes",
              recommendation: label,
            });
            setLower("");
            setUpper("");
            setLowerEdge("");
            setUpperEdge("");
            setLabel("");
          }}
        >
          <IconPlus className="size-4" aria-hidden="true" />
          Thêm khoảng
        </Button>
      </div>
    </fieldset>
  );
}

export function CriterionAuthor({
  value,
  change,
  sources,
  bounds,
  disabled,
  weightMode,
  importance,
  onImportanceChange,
}: {
  value: Criterion;
  change: (value: Criterion) => void;
  sources: JobSource[];
  bounds: Bounds;
  disabled: boolean;
  weightMode: "importance" | "exact";
  importance: Importance;
  onImportanceChange: (next: Importance) => void;
}) {
  const idPrefix = useId();
  const update = (patch: Partial<Criterion>) => {
    change({ ...value, ...patch });
  };
  const hasDuration = value.levels.some((level) => level.duration !== null);
  const [advancedOpen, setAdvancedOpen] = useState(
    () => value.source_ids.length === 0 || hasDuration,
  );
  const advancedId = `${idPrefix}-advanced`;

  return (
    <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0">
      <legend className="sr-only">
        {value.title || "Tiêu chí chưa đặt tên"}
      </legend>

      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-title`}>Tên tiêu chí</Label>
          <Input
            id={`${idPrefix}-title`}
            value={value.title}
            disabled={disabled}
            maxLength={bounds.text_characters}
            onChange={(event) => {
              update({ title: event.target.value });
            }}
          />
        </div>

        {weightMode === "importance" ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-importance`}>Mức quan trọng</Label>
            <Select
              value={importance}
              disabled={disabled}
              onValueChange={(nextValue) => {
                if (
                  nextValue === "very" ||
                  nextValue === "important" ||
                  nextValue === "nice" ||
                  nextValue === "info"
                ) {
                  onImportanceChange(nextValue);
                }
              }}
            >
              <SelectTrigger id={`${idPrefix}-importance`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent data-cv-screen="" position="popper">
                {IMPORTANCE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="m-0 text-xs text-muted-foreground">
              Trọng số:{" "}
              <span className="font-mono tabular-nums">{value.weight}%</span>.
            </p>
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-weight`}>Trọng số (%)</Label>
            <Input
              id={`${idPrefix}-weight`}
              value={value.weight}
              disabled={disabled}
              maxLength={bounds.decimal_characters}
              inputMode="decimal"
              className="font-mono tabular-nums"
              onChange={(event) => {
                update({ weight: event.target.value });
              }}
              onBlur={(event) => {
                const normalized = decimalInput(event.target.value);
                if (normalized !== value.weight) {
                  update({ weight: normalized });
                }
              }}
            />
            <p className="m-0 text-xs text-muted-foreground">
              Có thể dùng dấu phẩy hoặc dấu chấm cho phần thập phân. Tổng phải
              đúng 100.
            </p>
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-mandatory`}>Điều kiện bắt buộc</Label>
          <Select
            value={value.mandatory?.kind ?? "none"}
            disabled={disabled}
            onValueChange={(nextValue) => {
              if (nextValue === "none") update({ mandatory: null });
              if (nextValue === "evidence_present") {
                update({ mandatory: { kind: "evidence_present" } });
              }
              if (nextValue === "minimum_level") {
                update({ mandatory: { kind: "minimum_level", level: 1 } });
              }
            }}
          >
            <SelectTrigger id={`${idPrefix}-mandatory`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              <SelectItem value="none">Không có điều kiện bắt buộc</SelectItem>
              <SelectItem value="evidence_present">
                Phải có bằng chứng
              </SelectItem>
              <SelectItem value="minimum_level">
                Phải đạt mức tối thiểu
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        {value.mandatory?.kind === "minimum_level" && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-min-level`}>
              Mức bắt buộc tối thiểu
            </Label>
            <Select
              value={String(value.mandatory.level)}
              disabled={disabled}
              onValueChange={(nextValue) => {
                update({
                  mandatory: {
                    kind: "minimum_level",
                    level: Number(nextValue),
                  },
                });
              }}
            >
              <SelectTrigger id={`${idPrefix}-min-level`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent data-cv-screen="" position="popper">
                {[1, 2, 3, 4, 5].map((level) => (
                  <SelectItem key={level} value={String(level)}>
                    {level}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2 lg:col-span-3">
          <Label htmlFor={`${idPrefix}-desc`}>Yêu cầu công việc</Label>
          <Textarea
            id={`${idPrefix}-desc`}
            rows={2}
            value={value.description}
            disabled={disabled}
            maxLength={bounds.text_characters}
            onChange={(event) => {
              update({ description: event.target.value });
            }}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2 lg:col-span-3">
          <Label htmlFor={`${idPrefix}-evidence`}>
            Tìm bằng chứng ở đâu trong CV
          </Label>
          <Textarea
            id={`${idPrefix}-evidence`}
            rows={2}
            value={value.evidence_requirement}
            disabled={disabled}
            maxLength={bounds.text_characters}
            onChange={(event) => {
              update({ evidence_requirement: event.target.value });
            }}
          />
        </div>
      </div>

      <div className="grid gap-3">
        {value.levels.map((anchor, index) => {
          const levelId = `${idPrefix}-level-${String(anchor.level)}`;
          return (
            <div key={anchor.level} className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={levelId}>Mô tả mức {String(anchor.level)}</Label>
              <Textarea
                id={levelId}
                rows={3}
                value={anchor.description}
                disabled={disabled}
                maxLength={bounds.text_characters}
                onChange={(event) => {
                  update({
                    levels: value.levels.map((level, at) =>
                      at === index
                        ? { ...level, description: event.target.value }
                        : level,
                    ),
                  });
                }}
              />
            </div>
          );
        })}
      </div>

      <div className="rounded-[var(--radius,0.5rem)] border border-border bg-muted/20">
        <FoldButton
          open={advancedOpen}
          onToggle={() => {
            setAdvancedOpen((was) => !was);
          }}
          controls={advancedId}
          data-fold="criterion-advanced"
          className="w-full px-3 py-2"
        >
          <span>Nâng cao</span>
        </FoldButton>
        <div id={advancedId} hidden={!advancedOpen}>
          {advancedOpen ? (
            <div className="grid min-w-0 gap-3 border-t border-border p-3">
              <fieldset className="grid min-w-0 gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-card p-3">
                <legend className="px-1 text-xs font-semibold text-foreground">
                  Nguồn của tiêu chí
                </legend>
                {sources.length === 0 ? (
                  <p className="m-0 text-sm text-muted-foreground">
                    Thêm nguồn công việc trước khi duyệt.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-3">
                    {sources.map((source) => {
                      const boxId = `${idPrefix}-src-${source.id}`;
                      return (
                        <div
                          key={source.id}
                          className="flex items-center gap-2.5"
                        >
                          <Checkbox
                            id={boxId}
                            disabled={disabled}
                            checked={value.source_ids.includes(source.id)}
                            onCheckedChange={(checked) => {
                              update({
                                source_ids:
                                  checked === true
                                    ? [...value.source_ids, source.id]
                                    : value.source_ids.filter(
                                        (id) => id !== source.id,
                                      ),
                              });
                            }}
                          />
                          <Label
                            htmlFor={boxId}
                            className="cursor-pointer font-medium"
                          >
                            {source.title} (bản {String(source.version)},{" "}
                            {source.status === "approved" ? "đã duyệt" : "nháp"}
                            )
                          </Label>
                        </div>
                      );
                    })}
                  </div>
                )}
              </fieldset>

              <CriterionDuration
                levels={value.levels}
                decimalCharacters={bounds.decimal_characters}
                disabled={disabled}
                onChange={(levels) => {
                  update({ levels });
                }}
              />
            </div>
          ) : null}
        </div>
      </div>
    </fieldset>
  );
}

export function PolicyIntervalRow({
  interval,
  index,
  disabled,
  onRemove,
  removeRef,
}: {
  interval: PolicyInterval;
  index: number;
  disabled: boolean;
  onRemove: () => void;
  removeRef?: ((node: HTMLButtonElement | null) => void) | undefined;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-card px-3 py-2 text-sm">
      <span>
        <span className="font-mono tabular-nums">
          {interval.lower_closed ? "[" : "("}
          {interval.lower}; {interval.upper}
          {interval.upper_closed ? "]" : ")"}
        </span>
        : {recommendationLabel(interval.recommendation)}
      </span>
      <Button
        ref={removeRef}
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={onRemove}
      >
        <IconTrash className="size-4" aria-hidden="true" />
        Bỏ khoảng {index + 1}
      </Button>
    </li>
  );
}
