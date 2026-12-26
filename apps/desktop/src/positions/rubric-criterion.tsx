import { useId, useState } from "react";
import type { Bounds, Criterion, JobSource } from "@cv/api-client/position";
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
import { FoldButton } from "../fold-button";
import { criterionName } from "./criterion-name";
import { decimalInput } from "./exact-decimal";
import { CriterionDuration } from "./rubric-duration";
import { IMPORTANCE_OPTIONS, type Importance } from "./rubric-weights";

export const DEFAULT_EVIDENCE_REQUIREMENT =
  "Tìm dự án, công việc hoặc kết quả cụ thể trong CV; nếu CV không nêu rõ thì để Chưa rõ.";

export function CriterionAuthor({
  index,
  value,
  change,
  sources,
  bounds,
  disabled,
  weightMode,
  importance,
  onImportanceChange,
  titleInputRef,
}: {
  index: number;
  value: Criterion;
  change: (value: Criterion) => void;
  sources: JobSource[];
  bounds: Bounds;
  disabled: boolean;
  weightMode: "importance" | "exact";
  importance: Importance;
  onImportanceChange: (next: Importance) => void;
  titleInputRef?: ((node: HTMLInputElement | null) => void) | undefined;
}) {
  const idPrefix = useId();
  const update = (patch: Partial<Criterion>) => {
    change({ ...value, ...patch });
  };
  const hasDuration = value.levels.some((level) => level.duration !== null);
  const overSourceLimit = value.source_ids.length > bounds.source_limit;
  const atSourceLimit = value.source_ids.length >= bounds.source_limit;
  const [advancedOpen, setAdvancedOpen] = useState(
    () => value.source_ids.length === 0 || overSourceLimit || hasDuration,
  );
  const advancedId = `${idPrefix}-advanced`;

  return (
    <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0">
      <legend className="sr-only">{criterionName(value, index)}</legend>

      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-title`}>Tên tiêu chí</Label>
          <Input
            ref={titleInputRef}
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

        <div className="flex min-w-0 flex-col gap-1.5 col-span-full">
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

        <div className="flex min-w-0 flex-col gap-1.5 col-span-full">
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
                  <>
                    {(sources.length > bounds.source_limit ||
                      overSourceLimit) && (
                      <p className="m-0 text-xs text-muted-foreground">
                        Chọn tối đa {String(bounds.source_limit)} nguồn cho mỗi
                        tiêu chí.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-3">
                      {sources.map((source) => {
                        const boxId = `${idPrefix}-src-${source.id}`;
                        const checked = value.source_ids.includes(source.id);
                        return (
                          <div
                            key={source.id}
                            className="flex items-center gap-2.5"
                          >
                            <Checkbox
                              id={boxId}
                              disabled={disabled || (!checked && atSourceLimit)}
                              checked={checked}
                              onCheckedChange={(nextChecked) => {
                                if (nextChecked === true) {
                                  if (checked || atSourceLimit) return;
                                  update({
                                    source_ids: [
                                      ...value.source_ids,
                                      source.id,
                                    ],
                                  });
                                } else {
                                  update({
                                    source_ids: value.source_ids.filter(
                                      (id) => id !== source.id,
                                    ),
                                  });
                                }
                              }}
                            />
                            <Label
                              htmlFor={boxId}
                              className="cursor-pointer font-medium"
                            >
                              {source.title} (bản {String(source.version)},{" "}
                              {source.status === "approved"
                                ? "đã duyệt"
                                : "nháp"}
                              )
                            </Label>
                          </div>
                        );
                      })}
                    </div>
                  </>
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
