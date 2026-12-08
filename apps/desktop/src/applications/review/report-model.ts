// The printable evaluation report of one application (REP-002): what staff confirmed, with the
// evidence each level rests on and where the numbers come from. It shows saved data only: the
// server's total and recommendation, never a client calculation, and no AI proposal as a score.
// Type imports only, so Node can run this file in tests.
import type { AssessmentContext } from "@cv/api-client/assessment";

type Fact = AssessmentContext["facts"][number];

export type ReportLabels = {
  /** A cited fact as the review screen words it, with its page. */
  factText: (fact: Fact) => string;
  recommendation: (value: string) => string;
  time: (value: string) => string;
  /**
   * Hides the candidate's name while blind scoring is on; identity otherwise. Applied to CV
   * text and to what staff typed (a reason may name the person).
   */
  redact: (text: string) => string;
};

export type ReportInput = {
  candidateName: string;
  positionTitle: string;
  companyName: string;
  stageLabel: string;
  context: AssessmentContext;
  /** ISO time the report was made. */
  printedAt: string;
};

export type ReportCriterion = {
  key: string;
  title: string;
  weight: string;
  mandatory: string | null;
  mandatoryState: string | null;
  level: string;
  source: string | null;
  overrideReason: string | null;
  evidence: string[];
};

export type AssessmentReport = {
  candidate: string;
  position: string;
  company: string;
  stage: string;
  rubric: string;
  /** Null while no assessment has been saved against the pinned rubric. */
  assessment: {
    revision: string;
    assessor: string;
    savedAt: string;
    total: string;
    recommendation: string;
    reason: string | null;
  } | null;
  criteria: ReportCriterion[];
  printedAt: string;
  notes: string[];
};

const MANDATORY_STATE: Record<string, string> = {
  pass: "Đạt",
  fail: "Chưa đạt",
  unknown: "Chưa rõ",
};

const SOURCE: Record<string, string> = {
  staff: "Nhân viên chấm",
  ai_confirmed: "Nhân viên xác nhận mức AI đề xuất",
  ai_overridden: "Nhân viên chọn mức khác AI đề xuất",
};

export const REPORT_NOTES = [
  "Tổng điểm và khuyến nghị do máy chủ tính từ các mức nhân viên đã xác nhận. “Chưa rõ” không được tính là 0.",
  "Đề xuất của AI không phải điểm và không xuất hiện trong báo cáo này như một kết quả.",
];

function mandatoryRule(
  criterion: AssessmentContext["criteria"][number],
): string | null {
  if (!criterion.mandatory) return null;
  return criterion.mandatory.kind === "minimum_level"
    ? `Bắt buộc tối thiểu mức ${String(criterion.mandatory.level)}`
    : "Bắt buộc có căn cứ trong CV";
}

export function buildReport(
  input: ReportInput,
  labels: ReportLabels,
): AssessmentReport {
  const { context } = input;
  const latest = context.history[0];
  // Only an assessment saved against the rubric the application is pinned to counts.
  const record =
    latest && latest.rubric_definition_id === context.rubric_id ? latest : null;
  return {
    candidate: input.candidateName,
    position: input.positionTitle,
    company: input.companyName,
    stage: input.stageLabel,
    rubric:
      context.rubric_version === null
        ? "Chưa gắn bộ tiêu chí"
        : `Bộ tiêu chí phiên bản ${String(context.rubric_version)}`,
    assessment: record
      ? {
          revision: `Phiên bản đánh giá ${String(record.revision)}`,
          assessor: record.actor_login_name ?? "Tài khoản đã xóa",
          savedAt: labels.time(record.created_at),
          total:
            record.total === null
              ? "Chưa đủ dữ liệu"
              : `${record.total.replace(".", ",")} / 5`,
          recommendation: labels.recommendation(record.recommendation),
          reason: record.reason ? labels.redact(record.reason) : null,
        }
      : null,
    criteria: context.criteria.map((criterion) => {
      const rating = record?.ratings.find(
        (item) => item.criterion_key === criterion.key,
      );
      const state = record?.mandatory[criterion.key];
      return {
        key: criterion.key,
        title: criterion.title,
        weight: `${criterion.weight.replace(".", ",")}%`,
        mandatory: mandatoryRule(criterion),
        mandatoryState:
          typeof state === "string" ? (MANDATORY_STATE[state] ?? null) : null,
        level: !rating
          ? "Chưa chấm"
          : rating.level === null
            ? "Chưa rõ"
            : `Mức ${String(rating.level)}`,
        source: rating ? (SOURCE[rating.source] ?? null) : null,
        overrideReason: rating?.override_reason
          ? labels.redact(rating.override_reason)
          : null,
        evidence: (rating?.evidence ?? []).map((fact) =>
          labels.redact(labels.factText(fact)),
        ),
      };
    }),
    printedAt: labels.time(input.printedAt),
    notes: REPORT_NOTES,
  };
}

/** The file name a browser offers when the report is saved as PDF. */
export function reportTitle(report: AssessmentReport): string {
  return `Báo cáo đánh giá - ${report.candidate} - ${report.position}`;
}
