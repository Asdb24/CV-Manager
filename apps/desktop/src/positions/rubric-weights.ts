import type { Definition } from "@cv/api-client/position";
import {
  decimalInput,
  isExactDecimal,
  scaledExact,
  sumExact,
} from "./exact-decimal";

export type Importance = "very" | "important" | "nice" | "info";

export const IMPORTANCE_OPTIONS: readonly {
  value: Importance;
  label: string;
  ratio: 3 | 2 | 1 | 0;
}[] = [
  { value: "very", label: "Rất quan trọng", ratio: 3 },
  { value: "important", label: "Quan trọng", ratio: 2 },
  { value: "nice", label: "Có thì tốt", ratio: 1 },
  { value: "info", label: "Chỉ để tham khảo (không tính điểm)", ratio: 0 },
];

const IMPORTANCE_RATIO = new Map(
  IMPORTANCE_OPTIONS.map((option) => [option.value, option.ratio]),
);

const WHOLE_WEIGHT = /^(?:0|[1-9][0-9]*)$/u;

/** The exact total of the weights, or null while one of them is not an accepted decimal. */
export function weightTotal(
  criteria: readonly Definition["criteria"][number][],
  decimalCharacters: number,
): string | null {
  const weights = criteria.map((criterion) => decimalInput(criterion.weight));
  if (weights.some((weight) => !isExactDecimal(weight, decimalCharacters))) {
    return null;
  }
  return sumExact(weights);
}

/**
 * Whole weights summing to 100 in proportion to `ratios` (largest remainder,
 * integer arithmetic only): ties go to the earlier criterion; a non-zero ratio
 * ending at 0 takes one point from the largest weight (later one first on a tie).
 */
export function exactWeights(ratios: readonly number[]): number[] {
  if (
    ratios.length === 0 ||
    ratios.some((ratio) => !Number.isInteger(ratio) || ratio < 0)
  ) {
    throw new RangeError("DRAFT_WEIGHTS_INVALID");
  }
  const total = ratios.reduce((sum, ratio) => sum + ratio, 0);
  if (total <= 0) {
    throw new RangeError("DRAFT_WEIGHTS_INVALID");
  }
  const remainders = ratios.map((ratio) => (100 * ratio) % total);
  const whole = ratios.map(
    (ratio, index) => (100 * ratio - (remainders[index] ?? 0)) / total,
  );
  const left = 100 - whole.reduce((sum, value) => sum + value, 0);
  const order = ratios
    .map((_, index) => index)
    .sort((a, b) => (remainders[b] ?? 0) - (remainders[a] ?? 0) || a - b);
  for (const index of order.slice(0, left)) {
    whole[index] = (whole[index] ?? 0) + 1;
  }
  const positiveCount = ratios.filter((ratio) => ratio > 0).length;
  if (positiveCount <= 100) {
    let zero = whole.findIndex(
      (value, index) => value === 0 && (ratios[index] ?? 0) > 0,
    );
    while (zero >= 0) {
      let largest = 0;
      for (let i = 1; i < whole.length; i += 1) {
        if ((whole[i] ?? 0) >= (whole[largest] ?? 0)) largest = i;
      }
      whole[largest] = (whole[largest] ?? 0) - 1;
      whole[zero] = 1;
      zero = whole.findIndex(
        (value, index) => value === 0 && (ratios[index] ?? 0) > 0,
      );
    }
  }
  return whole;
}

export function weightsByImportance(levels: readonly Importance[]): string[] {
  const scored: number[] = [];
  const ratios: number[] = [];
  levels.forEach((level, index) => {
    const ratio = IMPORTANCE_RATIO.get(level) ?? 0;
    if (ratio > 0) {
      scored.push(index);
      ratios.push(ratio);
    }
  });
  const result = levels.map(() => "0");
  if (ratios.length === 0) return result;
  const distributed = exactWeights(ratios);
  scored.forEach((index, at) => {
    result[index] = String(distributed[at] ?? 0);
  });
  return result;
}

export function sameWeights(
  candidate: readonly Importance[],
  expected: readonly string[],
): boolean {
  if (candidate.length !== expected.length) return false;
  const produced = weightsByImportance(candidate);
  return produced.every((value, index) => value === expected[index]);
}

export function importanceOf(weights: readonly string[]): Importance[] | null {
  if (weights.some((weight) => !WHOLE_WEIGHT.test(weight))) return null;
  const base: Importance[] = weights.map(() => "info");
  const scored = weights
    .map((weight, index) => ({ index, weight: Number(weight) }))
    .filter((item) => item.weight > 0);
  if (scored.length === 0) return base;

  const allImportant = [...base];
  for (const item of scored) allImportant[item.index] = "important";
  if (sameWeights(allImportant, weights)) return allImportant;

  const ordered = [...scored].sort(
    (a, b) => b.weight - a.weight || a.index - b.index,
  );
  const count = ordered.length;
  for (let firstCut = 0; firstCut <= count; firstCut += 1) {
    for (let secondCut = firstCut; secondCut <= count; secondCut += 1) {
      const candidate = [...base];
      ordered.forEach((item, position) => {
        candidate[item.index] =
          position < firstCut
            ? "very"
            : position < secondCut
              ? "important"
              : "nice";
      });
      if (sameWeights(candidate, weights)) return candidate;
    }
  }
  return null;
}

export function suggestedImportance(weights: readonly string[]): Importance[] {
  const valid = weights.map((weight) => {
    const normalized = decimalInput(weight);
    return isExactDecimal(normalized, normalized.length) ? normalized : "0";
  });
  const { values } = scaledExact(valid);
  const max = values.reduce((a, b) => (b > a ? b : a), 0n);
  if (max === 0n) return weights.map(() => "info");
  if (values.every((value) => value === 0n || value === max)) {
    return values.map((value) => (value === 0n ? "info" : "important"));
  }
  return values.map((value) => {
    if (value === 0n) return "info";
    if (value * 6n >= max * 5n) return "very";
    if (value * 2n >= max) return "important";
    return "nice";
  });
}
