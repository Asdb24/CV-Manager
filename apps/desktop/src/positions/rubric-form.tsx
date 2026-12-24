import { useEffect, useId, useRef, useState } from "react";
import { IconPlus } from "@tabler/icons-react";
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
import { neighbourAfterRemoval } from "../focus";
import { FoldButton } from "../fold-button";
import {
  CriterionAuthor,
  DEFAULT_EVIDENCE_REQUIREMENT,
  IntervalAuthor,
  PolicyIntervalRow,
} from "./rubric-criterion";
import { RubricCriterionRow } from "./rubric-criterion-row";
import {
  IMPORTANCE_OPTIONS,
  importanceOf,
  sameWeights,
  suggestedImportance,
  weightTotal,
  weightsByImportance,
  type Importance,
} from "./rubric-weights";
import type { useRubricRows } from "./use-rubric-rows";

const IMPORTANCE_LABELS = new Map(
  IMPORTANCE_OPTIONS.map((option) => [option.value, option.label]),
);

function applyImportanceWeights(
  criteria: Definition["criteria"],
  choices: readonly Importance[],
): Definition["criteria"] {
  const weights = weightsByImportance(choices);
  return criteria.map((criterion, index) => ({
    ...criterion,
    weight: weights[index] ?? "0",
  }));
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
  rows,
  copiedFromJd = null,
  aiWeights = null,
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
  rows: ReturnType<typeof useRubricRows>;
  copiedFromJd?: string | null | undefined;
  aiWeights?: readonly string[] | null | undefined;
}) {
  const idPrefix = useId();
  const criterionFoldButtons = useRef(new Map<string, HTMLButtonElement>());
  const criterionRemoveButtons = useRef(new Map<string, HTMLButtonElement>());
  const addCriterionButton = useRef<HTMLButtonElement>(null);
  const focusCriterion = useRef<{
    kind: "fold" | "remove";
    rowId: string;
  } | null>(null);
  const intervalRemoveButtons = useRef(new Map<number, HTMLButtonElement>());
  const intervalLowerInput = useRef<HTMLInputElement>(null);
  const focusIntervalIndex = useRef<number | null>(null);

  const currentWeights = value.criteria.map((criterion) => criterion.weight);
  const [weightMode, setWeightMode] = useState<"importance" | "exact">(() =>
    importanceOf(currentWeights) !== null ? "importance" : "exact",
  );
  const [keptChoices, setKeptChoices] = useState<Importance[] | null>(() =>
    importanceOf(currentWeights),
  );
  const [formAdvancedOpen, setFormAdvancedOpen] = useState(
    () => value.jd_id === "" && jds.length > 0,
  );

  const effectiveChoices: Importance[] =
    keptChoices !== null && sameWeights(keptChoices, currentWeights)
      ? keptChoices
      : (importanceOf(currentWeights) ?? suggestedImportance(currentWeights));

  const update = (patch: Partial<Definition>) => {
    change({ ...value, ...patch });
  };

  const rowOrder = rows.ids.join(" ");
  useEffect(() => {
    const target = focusCriterion.current;
    if (target === null) return;
    focusCriterion.current = null;
    const node =
      target.kind === "fold"
        ? criterionFoldButtons.current.get(target.rowId)
        : target.rowId !== ""
          ? (criterionRemoveButtons.current.get(target.rowId) ??
            addCriterionButton.current)
          : addCriterionButton.current;
    node?.focus();
  }, [rowOrder]);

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
  const selectedJd = jds.find((jd) => jd.id === value.jd_id);
  const currentJd = currentJdId
    ? jds.find((jd) => jd.id === currentJdId)
    : undefined;
  const copiedJd = copiedFromJd
    ? jds.find((jd) => jd.id === copiedFromJd)
    : undefined;

  const scoredChoices = effectiveChoices.filter((level) => level !== "info");
  const allEqualImportance =
    weightMode === "importance" &&
    scoredChoices.length >= 2 &&
    new Set(scoredChoices).size === 1;
  const showsAiWeights =
    aiWeights !== null &&
    aiWeights.length > 0 &&
    aiWeights.length === currentWeights.length &&
    aiWeights.every((weight, index) => weight === currentWeights[index]);

  const isCurrentJd = value.jd_id !== "" && value.jd_id === currentJdId;
  const formAdvancedId = `${idPrefix}-form-advanced`;

  return (
    <fieldset className="grid min-w-0 gap-4 rounded-[var(--radius-card,0.75rem)] border border-border bg-muted/15 p-4">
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

      {copiedFromJd !== null &&
        currentJdId !== null &&
        currentJdId !== "" &&
        copiedFromJd !== currentJdId && (
          <UiStateNotice
            kind="info"
            live={false}
            className="my-0"
            title={
              currentJd
                ? copiedJd
                  ? `Bộ này soạn theo JD bản ${String(copiedJd.version)}. JD đang dùng là bản ${String(currentJd.version)}: kiểm tra lại từng tiêu chí theo JD mới.`
                  : `Bộ này soạn theo JD cũ hơn. JD đang dùng là bản ${String(currentJd.version)}: kiểm tra lại từng tiêu chí theo JD mới.`
                : copiedJd
                  ? `Bộ này soạn theo JD bản ${String(copiedJd.version)}. Vị trí đã có JD mới hơn: kiểm tra lại từng tiêu chí theo JD mới.`
                  : "Bộ này soạn theo JD cũ hơn. Vị trí đã có JD mới hơn: kiểm tra lại từng tiêu chí theo JD mới."
            }
          />
        )}

      <div className="grid gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-title`}>Tên bộ tiêu chí</Label>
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

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {isCurrentJd ? (
            <p className="m-0 text-muted-foreground">
              {currentJd
                ? `Theo JD bản ${String(currentJd.version)} (đang dùng)`
                : "Theo JD đang dùng của vị trí."}
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <p className="m-0 text-muted-foreground">
                {selectedJd
                  ? `Theo JD bản ${String(selectedJd.version)}`
                  : value.jd_id !== ""
                    ? "Theo một bản JD cũ chưa tải."
                    : jds.length === 0
                      ? "Vị trí chưa có JD."
                      : "Chưa chọn JD."}
              </p>
              {currentJdId !== null && currentJdId !== "" && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => {
                    update({ jd_id: currentJdId });
                  }}
                >
                  {currentJd
                    ? `Dùng JD bản ${String(currentJd.version)} đang dùng`
                    : "Dùng JD đang dùng của vị trí"}
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="rounded-[var(--radius,0.5rem)] border border-border bg-card">
          <FoldButton
            open={formAdvancedOpen}
            onToggle={() => {
              setFormAdvancedOpen((was) => !was);
            }}
            controls={formAdvancedId}
            data-fold="rubric-advanced"
            className="w-full px-3 py-2"
          >
            <span>Nâng cao</span>
          </FoldButton>
          <div id={formAdvancedId} hidden={!formAdvancedOpen}>
            {formAdvancedOpen ? (
              <div className="border-t border-border p-3">
                <div className="flex max-w-sm min-w-0 flex-col gap-1.5">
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
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="grid gap-2.5 rounded-[var(--radius,0.5rem)] border border-border bg-card px-3.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="m-0 text-sm text-muted-foreground">
              Mức 1 đến 5; thiếu căn cứ thì để mức Chưa rõ, không tính là 0. Nếu
              tiêu chí có trọng số lớn hơn 0 chưa có mức đánh giá thì chưa có
              điểm tổng. Tổng trọng số phải đúng 100. Hệ thống tính tổng điểm từ
              mức nhân viên đã chấm.
            </p>
            {total === null && (
              <p className="m-0 text-xs text-muted-foreground">
                Có tiêu chí chưa nhập đúng trọng số. Nhập số như 30 hoặc 30,5.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={total === "100" ? "success" : "warning"}>
              Tổng trọng số:{" "}
              <span className="font-mono tabular-nums">{total ?? "—"}/100</span>
            </Badge>
            {weightMode === "importance" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  setWeightMode("exact");
                }}
              >
                Nhập trọng số cụ thể
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  const nextChoices = effectiveChoices;
                  setKeptChoices(nextChoices);
                  setWeightMode("importance");
                  update({
                    criteria: applyImportanceWeights(
                      value.criteria,
                      nextChoices,
                    ),
                  });
                }}
              >
                Dùng mức quan trọng
              </Button>
            )}
          </div>
        </div>

        <div className="grid gap-1 text-xs text-muted-foreground">
          {allEqualImportance && (
            <p className="m-0 font-medium text-warning">
              Khách hàng chưa nêu mức quan trọng; đang chia đều, hãy hỏi lại
              khách hàng.
            </p>
          )}
          {showsAiWeights && (
            <p className="m-0 font-medium text-warning">
              Trọng số do AI gợi ý, khách hàng chưa xác nhận.
            </p>
          )}
          <p className="m-0">
            Điều bắt buộc phải có thì đặt ở “Điều kiện bắt buộc”, không tăng mức
            quan trọng.
          </p>
          {weightMode === "importance" && (
            <p className="m-0">
              Tiêu chí “Có thì tốt” vẫn tính điểm: chỉ cần một tiêu chí còn
              “Chưa rõ” là CV chưa có điểm tổng. Điều chỉ để tham khảo thì chọn
              “Chỉ để tham khảo”.
            </p>
          )}
        </div>
      </div>

      <div className="grid min-w-0 gap-3">
        {value.criteria.map((criterion, index) => {
          const rowId = rows.ids[index] ?? String(index);
          const importance = effectiveChoices[index] ?? "important";
          const importanceLabel =
            weightMode === "importance"
              ? IMPORTANCE_LABELS.get(importance)
              : undefined;
          return (
            <RubricCriterionRow
              key={rowId}
              index={index}
              criterion={criterion}
              decimalCharacters={bounds.decimal_characters}
              importanceLabel={importanceLabel}
              open={rows.openId === rowId}
              seen={rows.isSeen(rowId)}
              disabled={disabled}
              onToggle={() => {
                rows.toggle(rowId);
              }}
              onMoveUp={() => {
                if (index <= 0) return;
                const next = [...value.criteria];
                const previous = next[index - 1];
                const current = next[index];
                if (!previous || !current) return;
                if (index === 1) {
                  focusCriterion.current = { kind: "fold", rowId };
                }
                [next[index - 1], next[index]] = [current, previous];
                rows.movedUp(index);
                if (weightMode === "importance") {
                  const nextChoices = [...effectiveChoices];
                  const prevChoice = nextChoices[index - 1];
                  const currChoice = nextChoices[index];
                  if (prevChoice !== undefined && currChoice !== undefined) {
                    [nextChoices[index - 1], nextChoices[index]] = [
                      currChoice,
                      prevChoice,
                    ];
                    setKeptChoices(nextChoices);
                    update({
                      criteria: applyImportanceWeights(next, nextChoices),
                    });
                    return;
                  }
                }
                update({ criteria: next });
              }}
              onRemove={() => {
                focusCriterion.current = {
                  kind: "remove",
                  rowId: neighbourAfterRemoval(rows.ids, rowId) ?? "",
                };
                const next = value.criteria.filter((_, at) => at !== index);
                rows.removed(index);
                if (weightMode === "importance") {
                  const nextChoices = effectiveChoices.filter(
                    (_, at) => at !== index,
                  );
                  setKeptChoices(nextChoices);
                  update({
                    criteria: applyImportanceWeights(next, nextChoices),
                  });
                  return;
                }
                update({ criteria: next });
              }}
              foldRef={(node) => {
                if (node) criterionFoldButtons.current.set(rowId, node);
                else criterionFoldButtons.current.delete(rowId);
              }}
              removeRef={(node) => {
                if (node) criterionRemoveButtons.current.set(rowId, node);
                else criterionRemoveButtons.current.delete(rowId);
              }}
            >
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
                weightMode={weightMode}
                importance={importance}
                onImportanceChange={(nextLevel) => {
                  const nextChoices = effectiveChoices.map((level, at) =>
                    at === index ? nextLevel : level,
                  );
                  setKeptChoices(nextChoices);
                  update({
                    criteria: applyImportanceWeights(
                      value.criteria,
                      nextChoices,
                    ),
                  });
                }}
              />
            </RubricCriterionRow>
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
            const approvedSources = sources.filter(
              (source) => source.status === "approved",
            );
            const singleApproved =
              approvedSources.length === 1 && approvedSources[0]
                ? [approvedSources[0].id]
                : [];
            const addedCriterion = {
              key: "",
              title: "",
              description: "",
              feature_kind: "job_requirement" as const,
              weight: "0",
              levels: [1, 2, 3, 4, 5].map((level) => ({
                level,
                description: "",
                duration: null,
              })),
              evidence_requirement: DEFAULT_EVIDENCE_REQUIREMENT,
              source_ids: singleApproved,
              mandatory: null,
            };
            const next = [...value.criteria, addedCriterion];
            rows.added();
            if (weightMode === "importance") {
              const nextChoices: Importance[] = [
                ...effectiveChoices,
                "important",
              ];
              setKeptChoices(nextChoices);
              update({
                criteria: applyImportanceWeights(next, nextChoices),
              });
              return;
            }
            update({ criteria: next });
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
