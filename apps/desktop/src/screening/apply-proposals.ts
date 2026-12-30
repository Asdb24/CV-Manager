import {
  AssessmentRepository,
  AssessmentRequestError,
  type AiProposal,
  type AssessmentContext,
  type AssessmentWrite,
} from "@cv/api-client/assessment";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  applyProposal,
  citingFacts,
  draftFrom,
  hasUnbasedLevel,
  isProposalStale,
  ratingsFor,
  RUBRIC_UNAVAILABLE_MESSAGES,
  withAllEvidence,
} from "../applications/review/draft";
import {
  confirmUnreviewedFacts,
  pdfFacts,
  PdfRequestError,
  type PdfTarget,
} from "../documents/client";
import {
  closeReadingReason,
  getIntegrityReport,
  IntegrityRequestError,
  showIntegrityBadge,
} from "../applications/integrity";
import { candidateRevision, type BoardRow } from "./client";
import { hasCurrentReading, hasPendingBoardProposal } from "./matching";
import { IntakeError } from "./orchestrator";

export const EVIDENCE_CAP_OVERRIDE_REASON =
  "Mức theo số bằng chứng trong CV, thấp hơn đề xuất AI.";

export const NO_EVIDENCE_OVERRIDE_REASON =
  "Chưa có bằng chứng trong CV cho mức AI đề xuất.";

const CONNECTION_LOST = "Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại.";

/** Whether a row's proposal may be applied together with others. A CV staff are asked to
 * read closely is opened and scored on its own; the board works its labels out bit by bit,
 * so `applyProposalForApplication` asks again before it writes. */
export function canApplyInBatch(row: BoardRow): boolean {
  return (
    hasPendingBoardProposal(row) &&
    hasCurrentReading(row) &&
    !showIntegrityBadge(row.integrity)
  );
}

export type ApplyProposalTarget = Readonly<{
  application_id: string;
  candidate_id: string;
  candidate_name: string | null;
}>;

export type ApplyOneOutcome =
  | Readonly<{ kind: "saved" }>
  | Readonly<{ kind: "saved_incomplete" }>
  | Readonly<{ kind: "skipped"; reason: string }>
  | Readonly<{ kind: "interrupted"; reason: string }>;

export type ApplyProposalProgress = Readonly<{
  /** 1-based position of the application being applied now. */
  current: number;
  /** Number of applications completed (saved or skipped) so far. */
  done: number;
  total: number;
}>;

export type SkippedProposal = Readonly<{
  target: ApplyProposalTarget;
  reason: string;
}>;

export type ApplyProposalsResult = Readonly<{
  /** Applications whose assessment was saved (both complete and incomplete). */
  saved: readonly ApplyProposalTarget[];
  /** Subset of `saved` where the server returned `assessment.total === null`. */
  incomplete: readonly ApplyProposalTarget[];
  /** Applications skipped because of preconditions or a per-row refusal (404/409/422). */
  skipped: readonly SkippedProposal[];
  /** Applications not finished because the user stopped or a fatal error interrupted the batch. */
  remaining: readonly ApplyProposalTarget[];
  /** Non-null when a fatal error (connection lost, unknown outcome, 401, 403) stopped the batch. */
  interrupted: string | null;
  /** True when stopped at the user's request with applications still remaining. */
  stopped: boolean;
}>;

function usableProposal(
  context: AssessmentContext,
): { ok: true; proposal: AiProposal } | { ok: false; reason: string } {
  if (context.unavailable_reason !== null) {
    return {
      ok: false,
      reason:
        RUBRIC_UNAVAILABLE_MESSAGES[context.unavailable_reason] ??
        "Hồ sơ chưa sẵn sàng để chấm.",
    };
  }
  if (context.archived) {
    return { ok: false, reason: "Hồ sơ đã lưu trữ." };
  }
  if (context.current_revision > 0) {
    return { ok: false, reason: "Hồ sơ đã được chấm." };
  }
  const { proposal } = context;
  if (proposal === null) {
    return { ok: false, reason: "Chưa có đề xuất AI." };
  }
  if (isProposalStale(proposal, context.job)) {
    return { ok: false, reason: "Đề xuất AI đã cũ, hãy chạy lại AI." };
  }
  if (proposal.source.state === "replaced") {
    return { ok: false, reason: "Ứng viên đã có CV mới, hãy chạy lại AI." };
  }
  if (proposal.source.state !== "current") {
    return {
      ok: false,
      reason: "CV mà AI đã đọc không còn mở được, hãy chạy lại AI.",
    };
  }
  return { ok: true, proposal };
}

function classifyError(error: unknown): ApplyOneOutcome {
  let status = 0;
  let reason = CONNECTION_LOST;
  if (error instanceof AssessmentRequestError) {
    status = error.status;
    reason = status === 0 ? CONNECTION_LOST : error.detail;
  } else if (
    error instanceof PdfRequestError ||
    error instanceof IntakeError ||
    error instanceof IntegrityRequestError
  ) {
    status = error.status;
    reason = status === 0 ? CONNECTION_LOST : error.message;
  }
  if (outcomeUnknown(status) || status === 401 || status === 403) {
    return { kind: "interrupted", reason };
  }
  return { kind: "skipped", reason };
}

/**
 * Applies the current AI proposal to one unassessed application using the same
 * evidence and scoring rules as manual review: refuse a CV to read closely, confirm unreviewed CV facts on
 * the proposal's CV, build the draft through `applyProposal` and `ratingsFor`,
 * then write revision 1 with `expected_revision: 0`.
 */
export async function applyProposalForApplication(
  session: MemorySessionState,
  target: ApplyProposalTarget,
  signal?: AbortSignal,
): Promise<ApplyOneOutcome> {
  const repository = new AssessmentRepository(session);
  try {
    let context = await repository.context(target.application_id, signal);
    let check = usableProposal(context);
    if (!check.ok) return { kind: "skipped", reason: check.reason };

    const closeReading = closeReadingReason(
      await getIntegrityReport(session, target.application_id, signal),
    );
    if (closeReading !== null) return { kind: "skipped", reason: closeReading };

    if (context.reviewable_facts > 0) {
      const pdfTarget: PdfTarget = {
        candidate_id: target.candidate_id,
        revision: await candidateRevision(session, target.candidate_id, signal),
      };
      const documentId = check.proposal.source.document_id;
      const factList = await pdfFacts(session, pdfTarget, documentId, signal);
      await confirmUnreviewedFacts(
        session,
        pdfTarget,
        documentId,
        factList.facts,
      );
      context = await repository.context(target.application_id, signal);
      check = usableProposal(context);
      if (!check.ok) return { kind: "skipped", reason: check.reason };
    }

    const { proposal } = check;
    const citing = citingFacts(context);
    if (citing && context.facts.length === 0) {
      return {
        kind: "skipped",
        reason: "CV chưa có thông tin được xác nhận để làm bằng chứng.",
      };
    }

    let draft = draftFrom(context);
    if (!citing) {
      draft = withAllEvidence(context, draft, true);
    }
    const applied = applyProposal(
      context,
      draft,
      {},
      proposal.criteria,
      proposal.source.document_id,
    );
    if (hasUnbasedLevel(context, applied.draft)) {
      return {
        kind: "skipped",
        reason: "Chưa đủ bằng chứng để áp dụng đề xuất AI.",
      };
    }

    const overrideReasons: Record<string, string> = {};
    for (const item of proposal.criteria) {
      const level = applied.draft[item.criterion_key]?.level ?? null;
      if (item.level !== null && level !== item.level) {
        overrideReasons[item.criterion_key] =
          level === null
            ? NO_EVIDENCE_OVERRIDE_REASON
            : EVIDENCE_CAP_OVERRIDE_REASON;
      }
    }

    const body: AssessmentWrite = {
      expected_revision: 0,
      ai_proposal_id: proposal.id,
      ratings: ratingsFor(
        context,
        applied.draft,
        proposal,
        overrideReasons,
        "",
      ),
      reason: null,
    };
    const { assessment } = await repository.write(
      target.application_id,
      crypto.randomUUID(),
      body,
    );
    return assessment.total === null
      ? { kind: "saved_incomplete" }
      : { kind: "saved" };
  } catch (error) {
    return classifyError(error);
  }
}

/**
 * Runs `applyOne` sequentially over `targets`. Stops between targets when
 * `stopRequested()` is true, and stops immediately on an `interrupted` outcome
 * leaving the interrupted target and all following targets in `remaining`.
 */
export async function runApplyProposals(
  targets: readonly ApplyProposalTarget[],
  applyOne: (target: ApplyProposalTarget) => Promise<ApplyOneOutcome>,
  options?: {
    stopRequested?: (() => boolean) | undefined;
    onProgress?: ((progress: ApplyProposalProgress) => void) | undefined;
  },
): Promise<ApplyProposalsResult> {
  const saved: ApplyProposalTarget[] = [];
  const incomplete: ApplyProposalTarget[] = [];
  const skipped: SkippedProposal[] = [];
  const total = targets.length;
  const stopRequested = options?.stopRequested ?? (() => false);
  const onProgress = options?.onProgress;

  for (let index = 0; index < total; index += 1) {
    if (stopRequested()) {
      return {
        saved,
        incomplete,
        skipped,
        remaining: targets.slice(index),
        interrupted: null,
        stopped: true,
      };
    }
    const target = targets[index];
    if (!target) break;
    onProgress?.({ current: index + 1, done: index, total });
    let outcome: ApplyOneOutcome;
    try {
      outcome = await applyOne(target);
    } catch (error) {
      outcome = classifyError(error);
    }
    if (outcome.kind === "saved") {
      saved.push(target);
    } else if (outcome.kind === "saved_incomplete") {
      saved.push(target);
      incomplete.push(target);
    } else if (outcome.kind === "skipped") {
      skipped.push({ target, reason: outcome.reason });
    } else {
      return {
        saved,
        incomplete,
        skipped,
        remaining: targets.slice(index),
        interrupted: outcome.reason,
        stopped: false,
      };
    }
    onProgress?.({ current: index + 1, done: index + 1, total });
  }

  return {
    saved,
    incomplete,
    skipped,
    remaining: [],
    interrupted: null,
    stopped: false,
  };
}
