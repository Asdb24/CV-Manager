import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import type { Bounds, Policy } from "@cv/api-client/position";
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
import { FoldButton } from "../fold-button";
import { recommendationLabel } from "../format";
import { compareExact, decimalInput } from "./exact-decimal";
import {
  bandedPolicy,
  cutoffProblem,
  DEFAULT_CUTOFFS,
  DEFAULT_POLICY,
  policyCutoffs,
  policySentence,
  type Cutoffs,
} from "./rubric-policy";

export type PolicyInterval = Policy["intervals"][number];

const POLICY_PRECEDENCE: NonNullable<Policy["precedence"]> =
  "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval";

/** Converts a standard 3-band policy's stored cut-offs to Vietnamese decimal display text. */
export function initialCutoffs(policy: Policy | null): Cutoffs | null {
  const parsed = policy ? policyCutoffs(policy) : null;
  return parsed
    ? {
        review: parsed.review.replace(".", ","),
        hire: parsed.hire.replace(".", ","),
      }
    : null;
}

function isDefaultPolicy(policy: Policy | null): boolean {
  if (!policy) return false;
  const parsed = policyCutoffs(policy);
  if (!parsed) return false;
  return (
    policy.mandatory_fail === DEFAULT_POLICY.mandatory_fail &&
    compareExact(parsed.review, DEFAULT_CUTOFFS.review) === 0 &&
    compareExact(parsed.hire, DEFAULT_CUTOFFS.hire) === 0
  );
}

function IntervalAuthor({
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

function PolicyIntervalRow({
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

export function RubricPolicyEditor({
  policy,
  onChange,
  bounds,
  disabled,
  cutoffs,
  onCutoffsChange,
}: {
  policy: Policy | null;
  onChange: (policy: Policy) => void;
  bounds: Bounds;
  disabled: boolean;
  cutoffs?: Cutoffs | null | undefined;
  onCutoffsChange?: ((next: Cutoffs | null) => void) | undefined;
}) {
  const idPrefix = useId();
  const [editorOpen, setEditorOpen] = useState(false);
  const [localCutoffs, setLocalCutoffs] = useState<Cutoffs | null>(() =>
    initialCutoffs(policy),
  );
  const intervalRemoveButtons = useRef(new Map<number, HTMLButtonElement>());
  const intervalLowerInput = useRef<HTMLInputElement>(null);
  const focusIntervalIndex = useRef<number | null>(null);

  const intervalCount = policy?.intervals.length ?? 0;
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

  const activeCutoffs =
    onCutoffsChange !== undefined ? (cutoffs ?? null) : localCutoffs;
  const setCutoffs = (next: Cutoffs | null) => {
    if (onCutoffsChange !== undefined) onCutoffsChange(next);
    else setLocalCutoffs(next);
  };

  const parsed = policy ? policyCutoffs(policy) : null;
  const shownCutoffs: Cutoffs =
    activeCutoffs ??
    initialCutoffs(policy) ?? {
      review: DEFAULT_CUTOFFS.review.replace(".", ","),
      hire: DEFAULT_CUTOFFS.hire.replace(".", ","),
    };
  const normalizedCutoffs: Cutoffs = {
    review: decimalInput(shownCutoffs.review),
    hire: decimalInput(shownCutoffs.hire),
  };
  const problem =
    parsed !== null
      ? cutoffProblem(normalizedCutoffs, bounds.decimal_characters)
      : null;

  const editorId = `${idPrefix}-cutoffs`;
  const problemId = `${idPrefix}-cutoff-problem`;

  const applyDefault = () => {
    const next = structuredClone(DEFAULT_POLICY);
    onChange(next);
    setCutoffs(initialCutoffs(next));
    setEditorOpen(false);
  };

  const handleCutoffChange = (field: keyof Cutoffs, raw: string) => {
    if (!policy) return;
    const nextRaw: Cutoffs = { ...shownCutoffs, [field]: raw };
    setCutoffs(nextRaw);
    const nextNormalized: Cutoffs = {
      review: decimalInput(nextRaw.review),
      hire: decimalInput(nextRaw.hire),
    };
    if (cutoffProblem(nextNormalized, bounds.decimal_characters) === null) {
      onChange(bandedPolicy(nextNormalized, policy.mandatory_fail));
    }
  };

  const handleMandatoryFailChange = (nextValue: string) => {
    if (nextValue !== "loai" && nextValue !== "xem_xet") return;
    if (!policy) {
      const next: Policy = {
        intervals: [],
        mandatory_fail: nextValue,
        mandatory_unknown: "pending",
        weighted_unknown: "pending",
        precedence: POLICY_PRECEDENCE,
        missing_policy: "pending",
      };
      onChange(next);
      setCutoffs(null);
      return;
    }
    if (
      parsed !== null &&
      cutoffProblem(normalizedCutoffs, bounds.decimal_characters) === null
    ) {
      onChange(bandedPolicy(normalizedCutoffs, nextValue));
      return;
    }
    onChange({ ...policy, mandatory_fail: nextValue });
  };

  const mandatorySelect = (
    <div className="flex max-w-sm min-w-0 flex-col gap-1.5">
      <Label htmlFor={`${idPrefix}-mandatory-fail`}>
        Khi không đạt điều kiện bắt buộc
      </Label>
      <Select
        value={policy?.mandatory_fail ?? ""}
        disabled={disabled}
        onValueChange={handleMandatoryFailChange}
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
  );

  if (policy && parsed !== null) {
    const isDefault = isDefaultPolicy(policy);
    return (
      <fieldset className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4">
        <legend className="px-1.5 text-sm font-semibold text-foreground">
          Chính sách khuyến nghị
        </legend>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="m-0 min-w-0 flex-1 text-sm text-foreground">
            {policySentence(policy)}
            {isDefault && (
              <span className="ml-1.5 text-muted-foreground">
                (mặc định, có thể đổi)
              </span>
            )}
          </p>
          <FoldButton
            open={editorOpen}
            onToggle={() => {
              setEditorOpen((was) => !was);
            }}
            controls={editorId}
            data-fold="policy-cutoffs"
            className="rounded-[var(--radius,0.5rem)] border border-[color:var(--control-border,var(--input))] bg-card px-3 py-1.5"
          >
            <span>Đổi ngưỡng</span>
          </FoldButton>
        </div>

        {problem !== null && !editorOpen && (
          <p
            id={problemId}
            role="alert"
            className="m-0 rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
          >
            {problem}
          </p>
        )}

        <div id={editorId} hidden={!editorOpen}>
          {editorOpen ? (
            <div className="grid min-w-0 gap-3 border-t border-border pt-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor={`${idPrefix}-review`}>
                    Từ điểm này là Xem xét
                  </Label>
                  <Input
                    id={`${idPrefix}-review`}
                    value={shownCutoffs.review}
                    disabled={disabled}
                    maxLength={bounds.decimal_characters}
                    inputMode="decimal"
                    aria-invalid={problem !== null || undefined}
                    aria-describedby={problem !== null ? problemId : undefined}
                    className="font-mono tabular-nums"
                    onChange={(event) => {
                      handleCutoffChange("review", event.target.value);
                    }}
                  />
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor={`${idPrefix}-hire`}>
                    Từ điểm này là Tuyển
                  </Label>
                  <Input
                    id={`${idPrefix}-hire`}
                    value={shownCutoffs.hire}
                    disabled={disabled}
                    maxLength={bounds.decimal_characters}
                    inputMode="decimal"
                    aria-invalid={problem !== null || undefined}
                    aria-describedby={problem !== null ? problemId : undefined}
                    className="font-mono tabular-nums"
                    onChange={(event) => {
                      handleCutoffChange("hire", event.target.value);
                    }}
                  />
                </div>
              </div>

              {problem !== null && (
                <p
                  id={problemId}
                  role="alert"
                  className="m-0 rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
                >
                  {problem}
                </p>
              )}

              {mandatorySelect}
            </div>
          ) : null}
        </div>

        <p className="m-0 text-xs text-muted-foreground">
          Còn tiêu chí “Chưa rõ”: Chờ bổ sung, không tính là 0.
        </p>
      </fieldset>
    );
  }

  return (
    <fieldset className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4">
      <legend className="px-1.5 text-sm font-semibold text-foreground">
        Chính sách khuyến nghị
      </legend>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-sm text-muted-foreground">
          {policy
            ? "Chính sách này dùng các khoảng riêng, nên hiện đầy đủ từng khoảng."
            : "Chưa có chính sách khuyến nghị."}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={applyDefault}
        >
          Dùng ba ngưỡng mặc định
        </Button>
      </div>

      {mandatorySelect}

      <p className="m-0 text-xs text-muted-foreground">
        Còn tiêu chí “Chưa rõ”: Chờ bổ sung, không tính là 0.
      </p>

      {policy && (
        <div className="grid min-w-0 gap-3">
          {policy.intervals.length > 0 && (
            <ol className="m-0 grid list-none gap-2 p-0">
              {policy.intervals.map((interval, index) => (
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
                    const nextCount = policy.intervals.length - 1;
                    focusIntervalIndex.current =
                      nextCount > 0 ? Math.min(index, nextCount - 1) : -1;
                    const next: Policy = {
                      ...policy,
                      intervals: policy.intervals.filter(
                        (_, at) => at !== index,
                      ),
                    };
                    onChange(next);
                    setCutoffs(initialCutoffs(next));
                  }}
                />
              ))}
            </ol>
          )}
          <IntervalAuthor
            decimalCharacters={bounds.decimal_characters}
            lowerInputRef={intervalLowerInput}
            disabled={
              disabled || policy.intervals.length >= bounds.interval_limit
            }
            onAdd={(interval) => {
              const next: Policy = {
                ...policy,
                intervals: [...policy.intervals, interval],
              };
              onChange(next);
              setCutoffs(initialCutoffs(next));
            }}
          />
        </div>
      )}
    </fieldset>
  );
}
