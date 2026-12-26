import type { Definition, Policy } from "@cv/api-client/position";
import { recommendationLabel } from "../format";
import { compareExact, isExactDecimal } from "./exact-decimal";

type DeclaredEngine = NonNullable<Definition["declared_engine"]>;

export type Cutoffs = { review: string; hire: string };

export const DEFAULT_CUTOFFS: Cutoffs = { review: "2.5", hire: "3.75" };

const PRECEDENCE: NonNullable<Policy["precedence"]> =
  "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval";

const CUTOFF_PROBLEM =
  "Ngưỡng phải là số lớn hơn 1, nhỏ hơn 5, và ngưỡng Tuyển phải cao hơn ngưỡng Xem xét.";

export function bandedPolicy(
  cutoffs: Cutoffs,
  mandatoryFail: "xem_xet" | "loai",
): Policy {
  return {
    intervals: [
      {
        lower: "1",
        upper: cutoffs.review,
        lower_closed: true,
        upper_closed: false,
        recommendation: "loai",
      },
      {
        lower: cutoffs.review,
        upper: cutoffs.hire,
        lower_closed: true,
        upper_closed: false,
        recommendation: "xem_xet",
      },
      {
        lower: cutoffs.hire,
        upper: "5",
        lower_closed: true,
        upper_closed: true,
        recommendation: "tot",
      },
    ],
    mandatory_fail: mandatoryFail,
    mandatory_unknown: "pending",
    weighted_unknown: "pending",
    missing_policy: "pending",
    precedence: PRECEDENCE,
  };
}

export const DEFAULT_POLICY: Policy = bandedPolicy(DEFAULT_CUTOFFS, "xem_xet");

/** Clones a policy for authoring a new rubric version, ensuring precedence is declared. */
export function authoredPolicy(policy: Policy | null): Policy {
  if (policy === null) return structuredClone(DEFAULT_POLICY);
  return {
    ...structuredClone(policy),
    precedence: policy.precedence ?? PRECEDENCE,
  };
}

export const DEFAULT_ENGINE: DeclaredEngine = {
  profile_reference: "Nhân viên chấm; AI chỉ đề xuất, chưa kiểm định",
  rating_contract: "ordinal-1-5-unknown-v1",
  execution_state: "unqualified",
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, canonical(child)]),
    );
  }
  return value;
}

export function policyCutoffs(policy: Policy): Cutoffs | null {
  const [first, second] = policy.intervals;
  if (!first || !second) return null;
  if (
    !isExactDecimal(first.upper, first.upper.length) ||
    !isExactDecimal(second.upper, second.upper.length)
  ) {
    return null;
  }
  const cutoffs: Cutoffs = { review: first.upper, hire: second.upper };
  const expected = bandedPolicy(cutoffs, policy.mandatory_fail);
  const same =
    JSON.stringify(canonical(policy)) === JSON.stringify(canonical(expected));
  return same ? cutoffs : null;
}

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

export function cutoffProblem(
  cutoffs: Cutoffs,
  maxCharacters: number,
): string | null {
  if (
    !isExactDecimal(cutoffs.review, maxCharacters) ||
    !isExactDecimal(cutoffs.hire, maxCharacters)
  ) {
    return CUTOFF_PROBLEM;
  }
  if (
    compareExact("1", cutoffs.review) >= 0 ||
    compareExact(cutoffs.review, cutoffs.hire) >= 0 ||
    compareExact(cutoffs.hire, "5") >= 0
  ) {
    return CUTOFF_PROBLEM;
  }
  return null;
}

function viDecimal(value: string): string {
  return value.replace(".", ",");
}

export function policyIntervalText(
  interval: Policy["intervals"][number],
): string {
  const lower = viDecimal(interval.lower);
  const upper = viDecimal(interval.upper);
  const from = interval.lower_closed ? `từ ${lower}` : `trên ${lower}`;
  const to = interval.upper_closed ? `đến hết ${upper}` : `đến dưới ${upper}`;
  return `${from} ${to}`;
}

export function policySentence(policy: Policy): string {
  const failLabel = recommendationLabel(policy.mandatory_fail);
  const mandatory = `Không đạt điều kiện bắt buộc: ${failLabel}.`;
  const cutoffs = policyCutoffs(policy);
  if (cutoffs) {
    const review = viDecimal(cutoffs.review);
    const hire = viDecimal(cutoffs.hire);
    return (
      `Khuyến nghị: dưới ${review} ${recommendationLabel("loai")}; ` +
      `từ ${review} đến dưới ${hire} ${recommendationLabel("xem_xet")}; ` +
      `từ ${hire} ${recommendationLabel("tot")}. ${mandatory}`
    );
  }
  if (policy.intervals.length === 0) {
    return `Chưa khai báo khoảng khuyến nghị. ${mandatory}`;
  }
  const parts = policy.intervals
    .map(
      (interval) =>
        `${policyIntervalText(interval)} ${recommendationLabel(interval.recommendation)}`,
    )
    .join("; ");
  return `Khuyến nghị: ${parts}. ${mandatory}`;
}
