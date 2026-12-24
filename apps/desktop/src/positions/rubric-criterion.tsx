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
}: {
  value: Criterion;
  change: (value: Criterion) => void;
  sources: JobSource[];
  bounds: Bounds;
  disabled: boolean;
}) {
  const idPrefix = useId();
  const update = (patch: Partial<Criterion>) => {
    change({ ...value, ...patch });
  };
  const usesDuration = value.levels.some((level) => level.duration !== null);

  return (
    <fieldset
      disabled={disabled}
      className="grid min-w-0 gap-4 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4"
    >
      <legend className="px-1.5 text-sm font-semibold text-foreground">
        {value.title || "Tiêu chí chưa đặt tên"}
      </legend>

      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-key`}>Mã tiêu chí ổn định</Label>
          <Input
            id={`${idPrefix}-key`}
            value={value.key}
            className="font-mono"
            onChange={(event) => {
              update({ key: event.target.value });
            }}
          />
          <p className="m-0 text-xs text-muted-foreground">
            Chữ thường không dấu, số và dấu gạch dưới; bắt đầu bằng chữ.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-title`}>Tên tiêu chí</Label>
          <Input
            id={`${idPrefix}-title`}
            value={value.title}
            maxLength={bounds.text_characters}
            onChange={(event) => {
              update({ title: event.target.value });
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-weight`}>Trọng số chính xác</Label>
          <Input
            id={`${idPrefix}-weight`}
            value={value.weight}
            maxLength={bounds.decimal_characters}
            inputMode="decimal"
            className="font-mono tabular-nums"
            onChange={(event) => {
              update({ weight: event.target.value });
            }}
          />
          <p className="m-0 text-xs text-muted-foreground">
            Dùng dấu chấm cho phần thập phân. Tổng phải đúng 100.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2 lg:col-span-3">
          <Label htmlFor={`${idPrefix}-desc`}>Yêu cầu công việc</Label>
          <Textarea
            id={`${idPrefix}-desc`}
            rows={2}
            value={value.description}
            maxLength={bounds.text_characters}
            onChange={(event) => {
              update({ description: event.target.value });
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2 lg:col-span-3">
          <Label htmlFor={`${idPrefix}-evidence`}>
            Bằng chứng và cách xử lý thiếu dữ liệu
          </Label>
          <Textarea
            id={`${idPrefix}-evidence`}
            rows={2}
            value={value.evidence_requirement}
            maxLength={bounds.text_characters}
            onChange={(event) => {
              update({ evidence_requirement: event.target.value });
            }}
          />
        </div>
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
      </div>

      <fieldset className="grid min-w-0 gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-3">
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
                <div key={source.id} className="flex items-center gap-2.5">
                  <Checkbox
                    id={boxId}
                    disabled={disabled}
                    checked={value.source_ids.includes(source.id)}
                    onCheckedChange={(checked) => {
                      update({
                        source_ids:
                          checked === true
                            ? [...value.source_ids, source.id]
                            : value.source_ids.filter((id) => id !== source.id),
                      });
                    }}
                  />
                  <Label htmlFor={boxId} className="cursor-pointer font-medium">
                    {source.title} (bản {String(source.version)},{" "}
                    {source.status === "approved" ? "đã duyệt" : "nháp"})
                  </Label>
                </div>
              );
            })}
          </div>
        )}
      </fieldset>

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

      <div className="flex items-center gap-2.5">
        <Checkbox
          id={`${idPrefix}-duration-toggle`}
          disabled={disabled}
          checked={usesDuration}
          onCheckedChange={(checked) => {
            update({
              levels: value.levels.map((level) => ({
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
            });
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
          Nhập từng ranh giới chính xác; hệ thống kiểm tra chồng lấn khi lưu và
          duyệt.
        </p>
      )}

      {value.levels.map(
        (anchor, index) =>
          anchor.duration && (
            <div
              key={anchor.level}
              className="grid gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-3 grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))]"
            >
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={`${idPrefix}-dur-lo-${String(anchor.level)}`}>
                  Mức {String(anchor.level)}: từ tháng
                </Label>
                <Input
                  id={`${idPrefix}-dur-lo-${String(anchor.level)}`}
                  value={anchor.duration.lower}
                  maxLength={bounds.decimal_characters}
                  inputMode="decimal"
                  className="font-mono tabular-nums"
                  onChange={(event) => {
                    update({
                      levels: value.levels.map((level, at) =>
                        at === index && level.duration
                          ? {
                              ...level,
                              duration: {
                                ...level.duration,
                                lower: event.target.value,
                              },
                            }
                          : level,
                      ),
                    });
                  }}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor={`${idPrefix}-dur-hi-${String(anchor.level)}`}>
                  Mức {String(anchor.level)}: đến tháng (trống là không giới
                  hạn)
                </Label>
                <Input
                  id={`${idPrefix}-dur-hi-${String(anchor.level)}`}
                  value={anchor.duration.upper ?? ""}
                  maxLength={bounds.decimal_characters}
                  inputMode="decimal"
                  className="font-mono tabular-nums"
                  onChange={(event) => {
                    update({
                      levels: value.levels.map((level, at) =>
                        at === index && level.duration
                          ? {
                              ...level,
                              duration: {
                                ...level.duration,
                                upper:
                                  event.target.value === ""
                                    ? null
                                    : event.target.value,
                              },
                            }
                          : level,
                      ),
                    });
                  }}
                />
              </div>
              <div className="flex items-center gap-2.5 self-end pb-2">
                <Checkbox
                  id={`${idPrefix}-dur-loc-${String(anchor.level)}`}
                  disabled={disabled}
                  checked={anchor.duration.lower_closed}
                  onCheckedChange={(checked) => {
                    update({
                      levels: value.levels.map((level, at) =>
                        at === index && level.duration
                          ? {
                              ...level,
                              duration: {
                                ...level.duration,
                                lower_closed: checked === true,
                              },
                            }
                          : level,
                      ),
                    });
                  }}
                />
                <Label
                  htmlFor={`${idPrefix}-dur-loc-${String(anchor.level)}`}
                  className="cursor-pointer font-medium"
                >
                  Mức {String(anchor.level)}: gồm cận dưới
                </Label>
              </div>
              <div className="flex items-center gap-2.5 self-end pb-2">
                <Checkbox
                  id={`${idPrefix}-dur-hic-${String(anchor.level)}`}
                  disabled={disabled}
                  checked={anchor.duration.upper_closed}
                  onCheckedChange={(checked) => {
                    update({
                      levels: value.levels.map((level, at) =>
                        at === index && level.duration
                          ? {
                              ...level,
                              duration: {
                                ...level.duration,
                                upper_closed: checked === true,
                              },
                            }
                          : level,
                      ),
                    });
                  }}
                />
                <Label
                  htmlFor={`${idPrefix}-dur-hic-${String(anchor.level)}`}
                  className="cursor-pointer font-medium"
                >
                  Mức {String(anchor.level)}: gồm cận trên
                </Label>
              </div>
            </div>
          ),
      )}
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
