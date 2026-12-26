// The printable evaluation report of one application (REP-002): what staff confirmed, with the
// evidence each level rests on and where the numbers come from. It shows saved data only: the
// server's total and recommendation, never a client calculation, and no AI proposal as a score.
// Type imports only, so Node can run this file in tests.
import type {
  AssessmentContext,
  AssessmentRecord,
} from "@cv/api-client/assessment";
import type { ReportAssessment } from "@cv/api-client/report";

type Fact = AssessmentContext["facts"][number];
type Criterion = AssessmentContext["criteria"][number];

export type MandatoryState = ReportAssessment["mandatory"];
export type MandatoryRuleKind = NonNullable<Criterion["mandatory"]>["kind"];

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

export const MANDATORY_STATE_LABELS: Record<MandatoryState, string> = {
  pass: "Đạt",
  fail: "Chưa đạt",
  unknown: "Chưa rõ",
  not_required: "Không yêu cầu",
};

export const MANDATORY_RULE_LABELS: Record<MandatoryRuleKind, string> = {
  minimum_level: "Bắt buộc đạt mức tối thiểu",
  evidence_present: "Bắt buộc có bằng chứng trong CV",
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

/** The mandatory rule of a criterion in words, or null when it has none. */
export function mandatoryRule(
  criterion: Pick<Criterion, "mandatory">,
): string | null {
  if (!criterion.mandatory) return null;
  return criterion.mandatory.kind === "minimum_level"
    ? `Bắt buộc tối thiểu mức ${String(criterion.mandatory.level)}`
    : MANDATORY_RULE_LABELS[criterion.mandatory.kind];
}

/** Formats a rubric weight decimal string for Vietnamese display (e.g. "40.5" -> "40,5%"). */
export function formatWeight(weight: string): string {
  return `${weight.trim().replace(".", ",")}%`;
}

/** Plain Vietnamese label for a pinned rubric version. */
export function rubricVersionLabel(version: number | null): string {
  return version === null
    ? "Chưa gắn bộ tiêu chí"
    : `Bộ tiêu chí phiên bản ${String(version)}`;
}

/** The newest staff assessment made against the rubric the context is pinned to. */
export function confirmedRecord(
  context: AssessmentContext,
): AssessmentRecord | null {
  const latest = context.history[0];
  return latest && latest.rubric_definition_id === context.rubric_id
    ? latest
    : null;
}

export function buildReport(
  input: ReportInput,
  labels: ReportLabels,
): AssessmentReport {
  const { context } = input;
  const record = confirmedRecord(context);
  return {
    candidate: input.candidateName,
    position: input.positionTitle,
    company: input.companyName,
    stage: input.stageLabel,
    rubric: rubricVersionLabel(context.rubric_version),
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
        weight: formatWeight(criterion.weight),
        mandatory: mandatoryRule(criterion),
        mandatoryState:
          state && state !== "not_required"
            ? MANDATORY_STATE_LABELS[state]
            : null,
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
