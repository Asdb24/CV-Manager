import type { Bounds, Definition } from "@cv/api-client/position";
import { criterionName } from "./criterion-name";
import { compareExact, decimalInput, isExactDecimal } from "./exact-decimal";
import { cutoffProblem, type Cutoffs } from "./rubric-policy";

export type RubricProblem = {
  text: string;
  criterion: number | null;
};

/** Client-side checks that block both saving a draft and approving a rubric. */
export function rubricProblems(
  definition: Definition,
  bounds: Bounds,
  cutoffs: Cutoffs | null = null,
): RubricProblem[] {
  const problems: RubricProblem[] = [];
  const maxChars = bounds.decimal_characters;

  if (!definition.jd_id.trim()) {
    problems.push({
      text: "Chưa chọn JD cho bộ tiêu chí.",
      criterion: null,
    });
  }

  definition.criteria.forEach((criterion, index) => {
    const name = criterionName(criterion, index);
    const weight = decimalInput(criterion.weight);
    if (!isExactDecimal(weight, maxChars)) {
      problems.push({
        text: `Trọng số của “${name}” phải là số không âm, ví dụ 30 hoặc 30,5.`,
        criterion: index,
      });
    }

    const badDuration = criterion.levels.some((level) => {
      const duration = level.duration;
      if (!duration) return false;
      const lower = decimalInput(duration.lower);
      if (!isExactDecimal(lower, maxChars)) return true;
      if (duration.upper !== null) {
        const upper = decimalInput(duration.upper);
        if (!isExactDecimal(upper, maxChars)) return true;
        if (compareExact(lower, upper) >= 0) return true;
      } else if (duration.upper_closed) {
        return true;
      }
      return false;
    });
    if (badDuration) {
      problems.push({
        text: `Khoảng tháng của “${name}” chưa hợp lệ: nhập số không âm và mốc kết thúc lớn hơn mốc bắt đầu.`,
        criterion: index,
      });
    }

    if (criterion.source_ids.length > bounds.source_limit) {
      problems.push({
        text: `Tiêu chí “${name}” đang gắn ${String(criterion.source_ids.length)} nguồn, tối đa ${String(bounds.source_limit)} nguồn.`,
        criterion: index,
      });
    }
  });

  if (cutoffs !== null) {
    const problem = cutoffProblem(
      {
        review: decimalInput(cutoffs.review),
        hire: decimalInput(cutoffs.hire),
      },
      maxChars,
    );
    if (problem !== null) {
      problems.push({ text: problem, criterion: null });
    }
  } else if (definition.policy !== null) {
    const badInterval = definition.policy.intervals.some(
      (interval) =>
        !isExactDecimal(decimalInput(interval.lower), maxChars) ||
        !isExactDecimal(decimalInput(interval.upper), maxChars),
    );
    if (badInterval) {
      problems.push({
        text: "Khoảng khuyến nghị chứa số không hợp lệ.",
        criterion: null,
      });
    }
  }

  return problems;
}
