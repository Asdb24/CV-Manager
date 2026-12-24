// Pure printable Shortlist Dossier builder for client submission (0 DB migrations, Node-testable).
// Uses only staff-confirmed assessments and evidence; never mixes AI estimates into confirmed scores.
import type { AssessmentContext } from "@cv/api-client/assessment";
import { candidateName, withoutName } from "../applications/blind";
import { totalLabel } from "../applications/review/draft";
import {
  MANDATORY_STATE_LABELS,
  confirmedRecord,
  formatWeight,
  mandatoryRule,
  rubricVersionLabel,
} from "../applications/review/report-model";
import {
  confirmedFacts,
  confirmedLevel,
  levelSpread,
  widestCriteria,
  type ConfirmedLevel,
} from "./model";

type Fact = AssessmentContext["facts"][number];

const MAX_EVIDENCE_PER_CELL = 2;

export const SHORTLIST_NOTES: readonly string[] = [
  "Gói Shortlist chỉ tổng hợp mức điểm và căn cứ nhân viên đã xác nhận. Mức “Chưa rõ” không được tính là 0.",
  "Đề xuất của AI không xuất hiện như kết quả chính thức; phần mềm không tự tuyển hoặc loại ứng viên.",
];

export const SHORTLIST_ANONYMOUS_NOTE =
  "Chế độ ẩn danh thay tên ứng viên bằng bí danh và ẩn tên trong đoạn trích dẫn; các chi tiết không có nhãn như trường học, nơi làm việc hoặc thông tin liên hệ nằm trong trích dẫn vẫn có thể giúp nhận diện ứng viên — hãy rà lại trước khi gửi khách hàng.";

export type ShortlistCandidateInput = {
  context: AssessmentContext;
  realName: string | null;
  fallbackName: string;
  stageLabel: string;
};

export type ShortlistLabels = {
  factText: (fact: Fact) => string;
  recommendation: (value: string) => string;
  time: (value: string) => string;
};

export type ShortlistCandidateSummary = {
  applicationId: string;
  displayName: string;
  stageLabel: string;
  total: string;
  recommendation: string;
};

export type ShortlistCell = {
  applicationId: string;
  level: string;
  mandatoryState: string | null;
  evidence: string[];
  omittedEvidenceCount: number;
};

export type ShortlistCriterionRow = {
  key: string;
  title: string;
  weight: string;
  mandatory: string | null;
  widest: boolean;
  cells: ShortlistCell[];
};

export type ShortlistFollowUp = {
  applicationId: string;
  candidateName: string;
  unknownCriteria: string[];
};

export type ShortlistDossier = {
  positionTitle: string;
  companyName: string | null;
  rubricLabel: string;
  anonymous: boolean;
  printedAt: string;
  candidates: ShortlistCandidateSummary[];
  criteria: ShortlistCriterionRow[];
  followUpQuestions: ShortlistFollowUp[];
  notes: readonly string[];
};

function formatConfirmedLevel(level: ConfirmedLevel): string {
  if (level === "none") return "Chưa chấm";
  if (level === null) return "Chưa rõ";
  return `Mức ${String(level)}/5`;
}

function collectRealNames(
  candidates: readonly ShortlistCandidateInput[],
): string[] {
  const seen = new Set<string>();
  for (const entry of candidates) {
    const trimmed = entry.realName?.trim();
    if (trimmed) seen.add(trimmed);
  }
  return Array.from(seen).sort((a, b) => b.length - a.length);
}

function scrubIfAnonymous(
  text: string,
  anonymous: boolean,
  realNames: readonly string[],
): string {
  if (!anonymous) return text;
  let result = text;
  for (const name of realNames) {
    result = withoutName(result, name);
  }
  return result;
}

export function buildShortlistDossier(
  input: {
    positionTitle: string;
    companyName: string | null;
    anonymous: boolean;
    printedAt: string;
    candidates: readonly ShortlistCandidateInput[];
  },
  labels: ShortlistLabels,
): ShortlistDossier {
  const first = input.candidates[0]?.context;
  const rubricLabel = rubricVersionLabel(first?.rubric_version ?? null);
  const realNames = collectRealNames(input.candidates);
  const rawPosition = input.positionTitle.trim() || "Vị trí tuyển dụng";
  const positionTitle = scrubIfAnonymous(
    rawPosition,
    input.anonymous,
    realNames,
  );
  const rawCompany = input.companyName?.trim() || null;
  const companyName = rawCompany
    ? scrubIfAnonymous(rawCompany, input.anonymous, realNames)
    : null;

  const candidates: ShortlistCandidateSummary[] = input.candidates.map(
    (entry) => {
      const record = confirmedRecord(entry.context);
      const displayName = candidateName(
        {
          application_id: entry.context.application_id,
          candidate_name: entry.realName?.trim() || null,
        },
        input.anonymous,
        entry.fallbackName,
      );
      return {
        applicationId: entry.context.application_id,
        displayName,
        stageLabel: entry.stageLabel.trim() || "—",
        total: record
          ? (totalLabel(record.total) ?? "Chưa đủ dữ liệu")
          : "Chưa chấm",
        recommendation: record
          ? labels.recommendation(record.recommendation)
          : "Chưa chấm",
      };
    },
  );

  const criteriaList = first?.criteria ?? [];
  const spreads = new Map<string, number | null>();
  for (const criterion of criteriaList) {
    const levels = input.candidates.map((entry) =>
      confirmedLevel(entry.context, criterion.key),
    );
    spreads.set(criterion.key, levelSpread(levels));
  }
  const widest = widestCriteria(spreads);

  const criteria: ShortlistCriterionRow[] = criteriaList.map((criterion) => ({
    key: criterion.key,
    title: scrubIfAnonymous(criterion.title, input.anonymous, realNames),
    weight: formatWeight(criterion.weight),
    mandatory: mandatoryRule(criterion),
    widest: widest.has(criterion.key),
    cells: input.candidates.map((entry) => {
      const record = confirmedRecord(entry.context);
      const state = record?.mandatory[criterion.key];
      const level = confirmedLevel(entry.context, criterion.key);
      const allFacts = confirmedFacts(entry.context, criterion.key);
      const cited = allFacts
        .slice(0, MAX_EVIDENCE_PER_CELL)
        .map((fact) =>
          scrubIfAnonymous(labels.factText(fact), input.anonymous, realNames),
        );
      return {
        applicationId: entry.context.application_id,
        level: formatConfirmedLevel(level),
        mandatoryState:
          state && state !== "not_required"
            ? MANDATORY_STATE_LABELS[state]
            : null,
        evidence: cited,
        omittedEvidenceCount: Math.max(
          0,
          allFacts.length - MAX_EVIDENCE_PER_CELL,
        ),
      };
    }),
  }));

  const followUpQuestions: ShortlistFollowUp[] = [];
  for (let i = 0; i < input.candidates.length; i++) {
    const entry = input.candidates[i];
    const summary = candidates[i];
    if (!entry || !summary) continue;
    const unknowns = criteriaList
      .filter((c) => confirmedLevel(entry.context, c.key) === null)
      .map(
        (c) =>
          `${scrubIfAnonymous(c.title, input.anonymous, realNames)} (${formatWeight(c.weight)})`,
      );
    if (unknowns.length > 0) {
      followUpQuestions.push({
        applicationId: entry.context.application_id,
        candidateName: summary.displayName,
        unknownCriteria: unknowns,
      });
    }
  }

  return {
    positionTitle,
    companyName,
    rubricLabel,
    anonymous: input.anonymous,
    printedAt: labels.time(input.printedAt),
    candidates,
    criteria,
    followUpQuestions,
    notes: input.anonymous
      ? [...SHORTLIST_NOTES, SHORTLIST_ANONYMOUS_NOTE]
      : SHORTLIST_NOTES,
  };
}

export function shortlistDocumentTitle(dossier: ShortlistDossier): string {
  const mode = dossier.anonymous ? " - Ẩn danh" : "";
  return `Gói Shortlist - ${dossier.positionTitle}${mode}`;
}
