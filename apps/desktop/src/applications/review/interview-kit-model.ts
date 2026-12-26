// Pure printable Interview Kit builder (0 DB migrations, Node-testable).
// Combines staff-confirmed gaps, mandatory alerts, timeline prompts, neutral CV checks,
// and optional rubric-matched AI suggestions into a concise interview guide.
import type { AssessmentContext } from "@cv/api-client/assessment";
import { integrityLabel, type IntegrityReport } from "../integrity";
import { NOTE_LABELS, type TimelineReport } from "../timeline";
import { parseDecimal, totalLabel } from "./draft";
import {
  MANDATORY_STATE_LABELS,
  confirmedRecord,
  formatWeight,
  mandatoryRule,
  rubricVersionLabel,
} from "./report-model";

export const INTERVIEW_KIT_NOTES: readonly string[] = [
  "Phiếu phỏng vấn tổng hợp tiêu chí chưa rõ, tiêu chí bắt buộc, dòng thời gian và gợi ý kiểm tra từ hồ sơ hiện tại. Mức “Chưa rõ” không được tính là 0.",
  "Các mục gợi ý từ AI (nếu có) chỉ để tham khảo khi hỏi ứng viên, không phải điểm hay kết quả chính thức. Quyết định tuyển dụng hoàn toàn do nhân viên thực hiện.",
];

export const INTERVIEW_KIT_BLIND_NOTE =
  "Phiếu đang ở chế độ ẩn tên khi chấm: tên ứng viên được thay bằng bí danh và ẩn khỏi các dòng chữ trích dẫn.";

export type InterviewKitInput = {
  candidateName: string;
  positionTitle: string;
  companyName: string;
  stageLabel: string;
  blind: boolean;
  context: AssessmentContext;
  timeline: TimelineReport | null;
  integrity: IntegrityReport | null;
  printedAt: string;
};

export type InterviewKitLabels = {
  recommendation: (value: string) => string;
  time: (value: string) => string;
  /** Hides candidate real name when blind scoring is on; identity otherwise. */
  redact: (text: string) => string;
};

export type InterviewUnknownCriterion = {
  key: string;
  title: string;
  weight: string;
  status: "Chưa rõ" | "Chưa chấm";
  mandatory: string | null;
};

export type InterviewMandatoryAlert = {
  key: string;
  title: string;
  weight: string;
  rule: string;
  state: string;
};

export type InterviewTimelinePrompt = {
  label: string;
  text: string;
};

export type InterviewIntegrityHint = {
  label: string;
  page: number | null;
};

export type InterviewKit = {
  candidate: string;
  position: string;
  company: string;
  stage: string;
  rubric: string;
  hasRubric: boolean;
  blind: boolean;
  total: string;
  recommendation: string;
  savedNote: string;
  printedAt: string;
  unknownCriteria: InterviewUnknownCriterion[];
  mandatoryAlerts: InterviewMandatoryAlert[];
  missingParts: string[];
  timelineNotes: InterviewTimelinePrompt[];
  timelineNotesOmitted: number;
  integrityHints: InterviewIntegrityHint[];
  aiVerifyItems: string[];
  aiQuestions: string[];
  aiSourceNotice: string | null;
  notes: readonly string[];
};

/** Exact numeric descending comparison for decimal weight strings (e.g. "100" > "40.25" > "9.5" > "0" > malformed). */
function compareWeightDesc(a: string, b: string): number {
  const left = parseDecimal(a) ?? { value: -1n, scale: 1n };
  const right = parseDecimal(b) ?? { value: -1n, scale: 1n };
  const lhs = left.value * right.scale;
  const rhs = right.value * left.scale;
  if (lhs > rhs) return -1;
  if (lhs < rhs) return 1;
  return 0;
}

function cleanRedactedLines(
  lines: readonly string[],
  redact: (text: string) => string,
): string[] {
  const output: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed !== "") output.push(redact(trimmed));
  }
  return output;
}

/**
 * Builds the pure printable Interview Kit for one application.
 * Guards timeline/integrity reports by application_id, never dumps raw CV integrity
 * excerpts (prevents prompt-injection or PII leakage), and ignores stale AI proposals.
 */
export function buildInterviewKit(
  input: InterviewKitInput,
  labels: InterviewKitLabels,
): InterviewKit {
  const { context } = input;
  const record = confirmedRecord(context);
  const indexedCriteria = context.criteria
    .map((criterion, index) => ({ criterion, index }))
    .sort(
      (a, b) =>
        compareWeightDesc(a.criterion.weight, b.criterion.weight) ||
        a.index - b.index,
    );

  const unknownCriteria: InterviewUnknownCriterion[] = [];
  const mandatoryAlerts: InterviewMandatoryAlert[] = [];

  for (const { criterion } of indexedCriteria) {
    const rating = record?.ratings.find(
      (item) => item.criterion_key === criterion.key,
    );
    const rule = mandatoryRule(criterion);
    const title = labels.redact(criterion.title);
    if (!rating || rating.level === null) {
      unknownCriteria.push({
        key: criterion.key,
        title,
        weight: formatWeight(criterion.weight),
        status: rating ? "Chưa rõ" : "Chưa chấm",
        mandatory: rule,
      });
    }
    const mandatoryState = record?.mandatory[criterion.key];
    if (rule && (mandatoryState === "fail" || mandatoryState === "unknown")) {
      mandatoryAlerts.push({
        key: criterion.key,
        title,
        weight: formatWeight(criterion.weight),
        rule,
        state: MANDATORY_STATE_LABELS[mandatoryState],
      });
    }
  }

  const timelineReady =
    input.timeline?.state === "ready" &&
    input.timeline.application_id === context.application_id
      ? input.timeline
      : null;
  const timelineNotes: InterviewTimelinePrompt[] = timelineReady
    ? timelineReady.notes.flatMap((note) => {
        const text = note.text.trim();
        return text === ""
          ? []
          : [
              {
                label: NOTE_LABELS[note.code],
                text: labels.redact(text),
              },
            ];
      })
    : [];

  // Only neutral labels + page numbers: never dump raw excerpts or prompt-injection lines.
  const integrityReady =
    input.integrity?.state === "ready" &&
    input.integrity.application_id === context.application_id
      ? input.integrity
      : null;
  const integrityHints: InterviewIntegrityHint[] = integrityReady
    ? integrityReady.items.map((item) => ({
        label: integrityLabel(item.code),
        page: item.page,
      }))
    : [];

  const missingParts: string[] = [];
  if (timelineReady === null) {
    missingParts.push(
      "Chưa có dòng thời gian của CV, nên phiếu không có câu hỏi về mốc thời gian.",
    );
  }
  if (integrityReady === null) {
    missingParts.push(
      "Chưa có kết quả kiểm tra CV, nên phiếu không có mục này.",
    );
  }

  const matchedProposal =
    context.proposal &&
    context.rubric_id !== null &&
    context.proposal.rubric_definition_id === context.rubric_id
      ? context.proposal
      : null;

  const aiVerifyItems = matchedProposal
    ? cleanRedactedLines(matchedProposal.verify_items_vi, labels.redact)
    : [];
  const aiQuestions = matchedProposal
    ? cleanRedactedLines(matchedProposal.interview_questions_vi, labels.redact)
    : [];

  let aiSourceNotice: string | null = null;
  if (matchedProposal && (aiVerifyItems.length > 0 || aiQuestions.length > 0)) {
    if (matchedProposal.source.state === "replaced") {
      aiSourceNotice =
        "Gợi ý AI được tạo từ bản CV cũ hơn; hãy đối chiếu lại với bản CV hiện tại.";
    } else if (matchedProposal.source.state === "unavailable") {
      aiSourceNotice =
        "Bản CV mà AI đã đọc không còn sẵn có; chỉ xem gợi ý để tham khảo.";
    }
  }

  const candidate = input.candidateName.trim();
  const position = input.positionTitle.trim();
  const company = input.companyName.trim();
  const savedNote = record
    ? `Theo bản đánh giá đã lưu lúc ${labels.time(record.created_at)}; mức vừa chọn nhưng chưa lưu không có trong phiếu.`
    : "Chưa có bản đánh giá nào được lưu; mức vừa chọn nhưng chưa lưu không có trong phiếu.";

  return {
    candidate: candidate
      ? labels.redact(candidate)
      : "Ứng viên chưa có tên hiển thị",
    position: position ? labels.redact(position) : "Vị trí tuyển dụng",
    company: company ? labels.redact(company) : "—",
    stage: input.stageLabel.trim() || "—",
    rubric: rubricVersionLabel(context.rubric_version),
    hasRubric: context.rubric_id !== null && context.criteria.length > 0,
    blind: input.blind,
    total: record
      ? (totalLabel(record.total) ?? "Chưa đủ dữ liệu")
      : "Chưa chấm",
    recommendation: record
      ? labels.recommendation(record.recommendation)
      : "Chưa chấm",
    savedNote,
    printedAt: labels.time(input.printedAt),
    unknownCriteria,
    mandatoryAlerts,
    missingParts,
    timelineNotes,
    timelineNotesOmitted: timelineReady ? timelineReady.notes_omitted : 0,
    integrityHints,
    aiVerifyItems,
    aiQuestions,
    aiSourceNotice,
    notes: input.blind
      ? [...INTERVIEW_KIT_NOTES, INTERVIEW_KIT_BLIND_NOTE]
      : INTERVIEW_KIT_NOTES,
  };
}

/** Browser print title / suggested PDF file name for the Interview Kit. */
export function interviewKitTitle(kit: InterviewKit): string {
  const mode = kit.blind ? " - Ẩn danh" : "";
  return `Phiếu phỏng vấn - ${kit.candidate} - ${kit.position}${mode}`;
}
