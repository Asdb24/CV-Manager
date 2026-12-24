import { useEffect, useId, useRef } from "react";
import { IconArrowUp, IconPlus, IconTrash } from "@tabler/icons-react";
import type {
  Bounds,
  Definition,
  JD,
  JobSource,
} from "@cv/api-client/position";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import {
  CriterionAuthor,
  IntervalAuthor,
  PolicyIntervalRow,
} from "./rubric-criterion";

/** The decimal syntax the server accepts: no sign, spaces, exponent or spare leading zero. */
const EXACT_DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u;

/** The exact total of the weights, or null while one of them is not an accepted decimal. */
export function weightTotal(
  criteria: readonly Definition["criteria"][number][],
  decimalCharacters: number,
): string | null {
  const weights = criteria.map((criterion) => criterion.weight);
  if (
    weights.some(
      (weight) =>
        weight.length > decimalCharacters || !EXACT_DECIMAL.test(weight),
    )
  )
    return null;
  const scale = Math.max(
    0,
    ...weights.map((weight) => (weight.split(".")[1] ?? "").length),
  );
  const total = weights.reduce((sum, weight) => {
    const [whole = "", fraction = ""] = weight.split(".");
    return sum + BigInt(whole + fraction.padEnd(scale, "0"));
  }, 0n);
  const digits = total.toString().padStart(scale + 1, "0");
  const fraction = digits.slice(digits.length - scale).replace(/0+$/u, "");
  const whole = digits.slice(0, digits.length - scale);
  return scale === 0 || fraction === "" ? whole : `${whole}.${fraction}`;
}

export function RubricForm({
  value,
  change,
  jds,
  sources,
  currentJdId = null,
  bounds,
  disabled,
  initialDefinition = null,
}: {
  value: Definition;
  change: (value: Definition) => void;
  jds: JD[];
  sources: JobSource[];
  currentJdId?: string | null | undefined;
  bounds: Bounds;
  disabled: boolean;
  /** The draft the rubric assistant proposed, when `value` started from one: the form then
   * says it still needs staff review. */
  initialDefinition?: Definition | null;
}) {
  const idPrefix = useId();
  const criterionRemoveButtons = useRef(new Map<number, HTMLButtonElement>());
  const addCriterionButton = useRef<HTMLButtonElement>(null);
  const focusCriterionIndex = useRef<number | null>(null);
  const intervalRemoveButtons = useRef(new Map<number, HTMLButtonElement>());
  const intervalLowerInput = useRef<HTMLInputElement>(null);
  const focusIntervalIndex = useRef<number | null>(null);
  const update = (patch: Partial<Definition>) => {
    change({ ...value, ...patch });
  };

  useEffect(() => {
    const target = focusCriterionIndex.current;
    if (target === null) return;
    focusCriterionIndex.current = null;
    const node =
      target >= 0
        ? (criterionRemoveButtons.current.get(target) ??
          addCriterionButton.current)
        : addCriterionButton.current;
    node?.focus();
  }, [value.criteria.length]);

  const intervalCount = value.policy?.intervals.length ?? 0;
  useEffect(() => {
    const target = focusIntervalIndex.current;
    if (target === null) return;
    focusIntervalIndex.current = null;
    const node =
      target >= 0
        ? (intervalRemoveButtons.current.get(target) ??
          intervalLowerInput.current)
        : intervalLowerInput.current;
    node?.focus();
  }, [intervalCount]);

  const total = weightTotal(value.criteria, bounds.decimal_characters);

  return (
    <fieldset
      disabled={disabled}
      className="grid min-w-0 gap-4 rounded-[var(--radius-card,0.75rem)] border border-border bg-muted/15 p-4"
    >
      <legend className="px-1.5 text-sm font-semibold text-foreground">
        Bộ tiêu chí đánh giá
      </legend>

      {initialDefinition && (
        <UiStateNotice
          kind="info"
          className="my-0"
          title="Bản nháp do AI đề xuất — cần duyệt"
        >
          <p className="m-0 text-sm text-muted-foreground">
            Đọc và sửa từng tiêu chí, trọng số, nguồn và chính sách khuyến nghị
            trước khi lưu hay duyệt. AI không lưu và không duyệt bộ tiêu chí.
          </p>
        </UiStateNotice>
      )}

      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-title`}>Tên bộ tiêu chí</Label>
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
          <Label htmlFor={`${idPrefix}-jd`}>JD được tham chiếu</Label>
          <Select
            value={value.jd_id}
            disabled={disabled}
            onValueChange={(nextValue) => {
              update({ jd_id: nextValue });
            }}
          >
            <SelectTrigger id={`${idPrefix}-jd`}>
              <SelectValue placeholder="Chọn một bản JD" />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              {jds.map((jd) => (
                <SelectItem key={jd.id} value={jd.id}>
                  JD {jd.version} (
                  {jd.status === "approved" ? "đã duyệt" : "nháp"}
                  {currentJdId !== null && jd.id === currentJdId
                    ? ", hiện hành"
                    : ""}
                  )
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-engine`}>
            Mã cấu hình chấm điểm dự kiến
          </Label>
          <Input
            id={`${idPrefix}-engine`}
            value={value.declared_engine?.profile_reference ?? ""}
            maxLength={bounds.text_characters}
            onChange={(event) => {
              const nextValue = event.target.value;
              update({
                declared_engine: nextValue
                  ? {
                      profile_reference: nextValue,
                      rating_contract: "ordinal-1-5-unknown-v1",
                      execution_state: "unqualified",
                    }
                  : null,
              });
            }}
          />
          <p className="m-0 text-xs text-muted-foreground">
            Chỉ ghi nhận để tham chiếu. Điểm luôn do hệ thống tính từ mức nhân
            viên đã chấm.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-card px-3.5 py-2.5">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="m-0 text-sm text-muted-foreground">
            Mức 1 đến 5; thiếu căn cứ thì để mức Chưa rõ, không tính là 0. Nếu
            tiêu chí có trọng số lớn hơn 0 chưa có mức đánh giá thì chưa có điểm
            tổng. Tổng trọng số phải đúng 100. Hệ thống tính tổng điểm từ mức
            nhân viên đã chấm.
          </p>
          {total === null && (
            <p className="m-0 text-xs text-muted-foreground">
              Trọng số phải là số thập phân chính xác không âm, không chứa
              khoảng trắng hay số 0 đứng đầu thừa (tối đa{" "}
              {String(bounds.decimal_characters)} ký tự).
            </p>
          )}
        </div>
        <Badge variant={total === "100" ? "success" : "warning"}>
          Tổng trọng số:{" "}
          <span className="font-mono tabular-nums">{total ?? "—"}/100</span>
        </Badge>
      </div>

      <div className="grid min-w-0 gap-4">
        {value.criteria.map((criterion, index) => {
          const criterionName =
            criterion.title.trim() || `tiêu chí ${String(index + 1)}`;
          return (
            <section key={index} className="grid min-w-0 gap-2">
              <CriterionAuthor
                value={criterion}
                change={(next) => {
                  update({
                    criteria: value.criteria.map((item, at) =>
                      at === index ? next : item,
                    ),
                  });
                }}
                sources={sources}
                bounds={bounds}
                disabled={disabled}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Đưa lên — ${criterionName}`}
                  disabled={disabled || index === 0}
                  onClick={() => {
                    const next = [...value.criteria];
                    const previous = next[index - 1];
                    const current = next[index];
                    if (!previous || !current) return;
                    [next[index - 1], next[index]] = [current, previous];
                    update({ criteria: next });
                  }}
                >
                  <IconArrowUp className="size-4" aria-hidden="true" />
                  Đưa lên
                </Button>
                <Button
                  ref={(node) => {
                    if (node) criterionRemoveButtons.current.set(index, node);
                    else criterionRemoveButtons.current.delete(index);
                  }}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Bỏ tiêu chí — ${criterionName}`}
                  disabled={disabled}
                  onClick={() => {
                    const nextCount = value.criteria.length - 1;
                    focusCriterionIndex.current =
                      nextCount > 0 ? Math.min(index, nextCount - 1) : -1;
                    update({
                      criteria: value.criteria.filter((_, at) => at !== index),
                    });
                  }}
                >
                  <IconTrash className="size-4" aria-hidden="true" />
                  Bỏ tiêu chí
                </Button>
              </div>
            </section>
          );
        })}
      </div>

      <div>
        <Button
          ref={addCriterionButton}
          type="button"
          variant="outline"
          disabled={disabled || value.criteria.length >= bounds.criteria_limit}
          onClick={() => {
            update({
              criteria: [
                ...value.criteria,
                {
                  key: "",
                  title: "",
                  description: "",
                  feature_kind: "job_requirement",
                  weight: "0",
                  levels: [1, 2, 3, 4, 5].map((level) => ({
                    level,
                    description: "",
                    duration: null,
                  })),
                  evidence_requirement: "",
                  source_ids: [],
                  mandatory: null,
                },
              ],
            });
          }}
        >
          <IconPlus className="size-4" aria-hidden="true" />
          Thêm tiêu chí
        </Button>
      </div>

      <fieldset className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4">
        <legend className="px-1.5 text-sm font-semibold text-foreground">
          Chính sách khuyến nghị do nhân viên khai báo
        </legend>

        <div className="flex max-w-sm min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-mandatory-fail`}>
            Khi không đạt điều kiện bắt buộc
          </Label>
          <Select
            value={value.policy?.mandatory_fail ?? ""}
            disabled={disabled}
            onValueChange={(nextValue) => {
              if (nextValue === "loai" || nextValue === "xem_xet") {
                update({
                  policy: {
                    intervals: value.policy?.intervals ?? [],
                    mandatory_fail: nextValue,
                    mandatory_unknown: "pending",
                    weighted_unknown: "pending",
                    precedence:
                      "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
                    missing_policy: "pending",
                  },
                });
              }
            }}
          >
            <SelectTrigger id={`${idPrefix}-mandatory-fail`}>
              <SelectValue placeholder="Chưa có chính sách" />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              <SelectItem value="loai">Khuyến nghị loại</SelectItem>
              <SelectItem value="xem_xet">Khuyến nghị xem xét</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <p className="m-0 text-sm text-muted-foreground">
          Thiếu chính sách, tiêu chí có trọng số chưa xác định hoặc điều kiện
          bắt buộc chưa rõ đều chờ xem xét. Khuyến nghị không tự thay đổi giai
          đoạn tuyển dụng.
        </p>

        {value.policy && (
          <div className="grid min-w-0 gap-3">
            {value.policy.intervals.length > 0 && (
              <ol className="m-0 grid list-none gap-2 p-0">
                {value.policy.intervals.map((interval, index) => (
                  <PolicyIntervalRow
                    key={index}
                    interval={interval}
                    index={index}
                    disabled={disabled}
                    removeRef={(node) => {
                      if (node) intervalRemoveButtons.current.set(index, node);
                      else intervalRemoveButtons.current.delete(index);
                    }}
                    onRemove={() => {
                      if (value.policy) {
                        const nextCount = value.policy.intervals.length - 1;
                        focusIntervalIndex.current =
                          nextCount > 0 ? Math.min(index, nextCount - 1) : -1;
                        update({
                          policy: {
                            ...value.policy,
                            intervals: value.policy.intervals.filter(
                              (_, at) => at !== index,
                            ),
                          },
                        });
                      }
                    }}
                  />
                ))}
              </ol>
            )}
            <IntervalAuthor
              decimalCharacters={bounds.decimal_characters}
              lowerInputRef={intervalLowerInput}
              disabled={
                disabled ||
                value.policy.intervals.length >= bounds.interval_limit
              }
              onAdd={(interval) => {
                if (value.policy) {
                  update({
                    policy: {
                      ...value.policy,
                      intervals: [...value.policy.intervals, interval],
                    },
                  });
                }
              }}
            />
          </div>
        )}
      </fieldset>
    </fieldset>
  );
}
