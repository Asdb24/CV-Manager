import { useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  AssessmentRepository,
  AssessmentRequestError,
  type AiCriterionProposal,
  type AiProposal,
  type AssessmentContext,
  type AssessmentRecord,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Checkbox } from "@cv/ui/reference/components/ui/checkbox";
import { Textarea } from "@cv/ui/reference/components/ui/textarea";
import { CvPageTarget } from "../documents/page-target";
import { formatTimestamp, recommendationLabel } from "../format";
import { deeper, LevelHeading, type HeadingLevel } from "../heading-level";
import { AiProposalBlock } from "./ai-proposal";

type Draft = Record<
  string,
  // `facts` are cited fact review ids; `evidence` is the attestation used only
  // when the CV has no reviewed facts to cite (for example a scanned image).
  { level: number | null; evidence: boolean; facts: string[] }
>;
type Fact = AssessmentContext["facts"][number];

const FACT_KIND: Record<string, string> = {
  skill: "Kỹ năng",
  quantity: "Số lượng",
  work_period: "Thời gian làm việc",
  education: "Học vấn",
  job_text: "Mô tả công việc",
};

function factText(fact: Fact): string {
  const kind =
    (fact.kind ? (FACT_KIND[fact.kind] ?? fact.kind) : "Dữ kiện") +
    (fact.alias ? ` ${fact.alias}` : "");
  const text = fact.value ?? fact.quote ?? "Không còn đoạn trích";
  return (
    `${kind}: ${text}` + (fact.page ? ` (trang ${String(fact.page)})` : "")
  );
}

const LEVELS = [1, 2, 3, 4, 5] as const;
const UNAVAILABLE: Record<string, string> = {
  RUBRIC_NOT_PINNED:
    "Hồ sơ này chưa gắn bộ tiêu chí. Hồ sơ tạo sau khi vị trí có bộ tiêu chí đã duyệt mới chấm được.",
  RUBRIC_NOT_APPROVED:
    "Bộ tiêu chí đã gắn chưa được duyệt. Duyệt bộ tiêu chí của vị trí trước khi chấm.",
};

/** Highest level the cited facts allow; mirrors the server rule in level_cap. */
function levelCap(context: AssessmentContext, cited: string[]): number {
  if (cited.length === 0) return 5;
  const policy = context.evidence_policy;
  const levels = policy.levels_by_citations;
  let cap = levels[Math.min(cited.length, levels.length) - 1] ?? 5;
  const kinds = cited.map(
    (id) => context.facts.find((f) => f.review_id === id)?.kind ?? null,
  );
  if (!kinds.some((kind) => kind && policy.experience_kinds.includes(kind)))
    cap = Math.min(cap, policy.skill_only_max_level);
  return cap;
}

function draftFrom(context: AssessmentContext): Draft {
  const latest = context.history[0];
  const usable = new Set(context.facts.map((f) => f.review_id));
  // Anything reviewable in the CV means levels rest on reviewed facts, never attestation.
  const citing = usable.size > 0 || context.reviewable_facts > 0;
  return Object.fromEntries(
    context.criteria.map((criterion) => {
      const rated = latest?.ratings.find(
        (r) => r.criterion_key === criterion.key,
      );
      // Only citations that are still the current, non-rejected review carry over.
      const facts = (rated?.evidence ?? [])
        .map((f) => f.review_id)
        .filter((id) => usable.has(id));
      const evidence = rated ? rated.evidence_confirmed : false;
      const based = citing ? facts.length > 0 : evidence;
      return [
        criterion.key,
        // A level without a usable basis returns to Unknown; one above the cap is lowered.
        {
          level:
            based && rated?.level != null
              ? Math.min(rated.level, levelCap(context, facts))
              : null,
          evidence,
          facts,
        },
      ];
    }),
  );
}

/**
 * The draft after the context was read again (for example once facts were reviewed beside
 * the panel): unsaved levels stay, citations that are no longer usable are dropped, and a
 * level left without a basis returns to Unknown, as in `draftFrom`.
 */
function keepDraft(context: AssessmentContext, previous: Draft): Draft {
  const fresh = draftFrom(context);
  const usable = new Set(context.facts.map((f) => f.review_id));
  const citing = usable.size > 0 || context.reviewable_facts > 0;
  return Object.fromEntries(
    context.criteria.map((criterion) => {
      const before = previous[criterion.key];
      if (!before)
        return [
          criterion.key,
          fresh[criterion.key] ?? { level: null, evidence: false, facts: [] },
        ];
      const facts = before.facts.filter((id) => usable.has(id));
      const based = citing ? facts.length > 0 : before.evidence;
      return [
        criterion.key,
        {
          evidence: before.evidence,
          facts,
          level:
            based && before.level !== null
              ? Math.min(before.level, levelCap(context, facts))
              : null,
        },
      ];
    }),
  );
}

/** The outcome is unknown: the same key may be resent and the server replays it. */
function outcomeUnknown(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

function totalText(record: AssessmentRecord): string {
  return record.total === null
    ? "Chưa đủ dữ kiện để tính tổng"
    : record.total.replace(".", ",") + " / 5";
}

const MANDATORY_STATE: Record<string, string> = {
  pass: "Đạt yêu cầu bắt buộc",
  fail: "Chưa đạt yêu cầu bắt buộc",
  unknown: "Yêu cầu bắt buộc: chưa rõ",
};

const points = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const percent = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

/**
 * The saved staff result: the server's total and recommendation, then the latest revision
 * criterion by criterion. Display only: the contributions follow the server rule
 * (weight × level ÷ total positive weight, docs/intelligence/RUBRIC_DEFINITIONS.md) and
 * are never summed into a total here. AI proposals never appear in this card.
 */
function ScoreCard({
  context,
  latest,
  level,
}: {
  context: AssessmentContext;
  latest: AssessmentRecord | null;
  level: HeadingLevel;
}) {
  const titleId = `score-${context.application_id}`;
  return (
    <section className="score-breakdown" aria-labelledby={titleId}>
      <LevelHeading level={level} id={titleId} className="score-card-title">
        {latest
          ? `Kết quả đã chấm · phiên bản ${String(latest.revision)}`
          : "Kết quả đã chấm"}
      </LevelHeading>
      <dl className="assessment-summary">
        <div className="assessment-summary-total">
          <dt>Tổng điểm</dt>
          <dd className={latest?.total ? "score-total-value" : undefined}>
            {latest ? totalText(latest) : "Chưa chấm"}
          </dd>
        </div>
        <div>
          <dt>Khuyến nghị</dt>
          <dd>{latest ? recommendationLabel(latest.recommendation) : "—"}</dd>
        </div>
        <div>
          <dt>Bộ tiêu chí</dt>
          <dd>Phiên bản {context.rubric_version}</dd>
        </div>
      </dl>
      {latest ? (
        <ScoreBreakdown
          context={context}
          record={latest}
          level={deeper(level)}
        />
      ) : (
        <p className="score-breakdown-text">
          Chưa có bản đánh giá nào được lưu. Chỉ bản do nhân viên lưu mới được
          tính điểm.
        </p>
      )}
    </section>
  );
}

function ScoreBreakdown({
  context,
  record,
  level,
}: {
  context: AssessmentContext;
  record: AssessmentRecord;
  level: HeadingLevel;
}) {
  const weights = context.criteria.map((c) => Math.max(0, Number(c.weight)));
  const weightTotal = weights.reduce((sum, w) => sum + w, 0);
  const largestShare = Math.max(...weights, 0) / (weightTotal || 1);
  const weightedUnknown = context.criteria.some((criterion, index) => {
    const level = record.ratings.find(
      (r) => r.criterion_key === criterion.key,
    )?.level;
    return (weights[index] ?? 0) > 0 && (level === null || level === undefined);
  });
  return (
    <div className="score-breakdown-body">
      <div>
        <LevelHeading level={level} className="score-breakdown-title">
          Điểm theo tiêu chí
        </LevelHeading>
        <p className="score-breakdown-legend">
          Độ dài thanh theo trọng số; phần tô theo mức đã chấm.
        </p>
      </div>
      <ul className="score-breakdown-list">
        {context.criteria.map((criterion, index) => {
          const weight = weights[index] ?? 0;
          const share = weightTotal > 0 ? weight / weightTotal : 0;
          const level =
            record.ratings.find((r) => r.criterion_key === criterion.key)
              ?.level ?? null;
          const maximum = share * 5;
          const contribution = level === null ? null : share * level;
          const mandatory = record.mandatory[criterion.key];
          const mandatoryLabel = mandatory
            ? MANDATORY_STATE[mandatory]
            : undefined;
          // The track is the criterion's largest possible contribution, scaled to the
          // heaviest criterion; the fill is the part this level earns.
          const track = largestShare > 0 ? (share / largestShare) * 100 : 0;
          return (
            <li
              key={criterion.key}
              className={level === null ? "score-unknown" : undefined}
            >
              <div className="score-breakdown-head">
                <strong>{criterion.title}</strong>
                <span>
                  {level === null ? "Chưa rõ" : `Mức ${String(level)}/5`}
                </span>
              </div>
              <div className="score-track" aria-hidden="true">
                <div
                  className="score-track-weight"
                  style={{ width: `${String(track)}%` }}
                >
                  <div
                    className={
                      level === null ? "score-fill-unknown" : "score-fill"
                    }
                    style={{
                      width:
                        level === null
                          ? "100%"
                          : `${String((level / 5) * 100)}%`,
                    }}
                  />
                </div>
              </div>
              <p className="score-breakdown-text">
                Trọng số {percent.format(share * 100)}% ·{" "}
                {weight === 0
                  ? "Không tính vào tổng (trọng số 0)"
                  : contribution === null
                    ? "Chưa rõ, không tính là 0 và không có điểm đóng góp"
                    : `Đóng góp ${points.format(contribution)} / ${points.format(maximum)} điểm`}
                {mandatoryLabel ? ` · ${mandatoryLabel}` : ""}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="application-help">
        {weightedUnknown
          ? "Còn tiêu chí có trọng số ở mức Chưa rõ nên hệ thống chưa tính tổng điểm. Mức Chưa rõ không được tính là 0."
          : "Hệ thống tính tổng điểm bằng tổng (trọng số × mức) chia cho tổng trọng số, làm tròn hai chữ số. Phần đóng góp chỉ để giải thích tổng điểm."}
      </p>
    </div>
  );
}

function mandatoryText(criterion: AssessmentContext["criteria"][number]) {
  if (!criterion.mandatory) return null;
  return criterion.mandatory.kind === "minimum_level"
    ? "Bắt buộc tối thiểu mức " + String(criterion.mandatory.level)
    : "Bắt buộc có căn cứ trong CV";
}

/** Manual 1–5 scoring. The server computes every total and recommendation. */
export function AssessmentPanel({
  session,
  applicationId,
  canWrite,
  headingLevel = 4,
  refreshKey = 0,
  onOpenFacts,
}: {
  session: MemorySessionState;
  applicationId: string;
  canWrite: boolean;
  /** Rank of the panel heading on the host screen; the blocks inside go one deeper. */
  headingLevel?: HeadingLevel;
  /** Changed by the host after facts were reviewed beside the panel: read them again. */
  refreshKey?: number;
  /** Shows the host's fact review when the CV still has unreviewed facts. */
  onOpenFacts?: (() => void) | undefined;
}) {
  const repository = useRef(new AssessmentRepository(session));
  const [context, setContext] = useState<AssessmentContext | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [compare, setCompare] = useState<string[]>([]);
  const [appliedProposal, setAppliedProposal] = useState<AiProposal | null>(
    null,
  );
  const [appliedCriteria, setAppliedCriteria] = useState<Set<string>>(
    () => new Set(),
  );
  const [overrideReasons, setOverrideReasons] = useState<
    Record<string, string>
  >({});
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [criterionHints, setCriterionHints] = useState<Record<string, string>>(
    {},
  );
  // Reused after a lost response so a retry cannot create a second revision.
  const pendingKey = useRef<string | null>(null);
  // Set when the CV is shown beside this panel: fact pages turn that view.
  const showCvPage = useContext(CvPageTarget);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const value = await repository.current.context(applicationId, signal);
        setContext(value);
        setDraft(draftFrom(value));
        setMessage(null);
      } catch (error) {
        if (signal?.aborted) return;
        setMessage(
          error instanceof AssessmentRequestError
            ? error.detail
            : "Chưa đọc được đánh giá.",
        );
      }
    },
    [applicationId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
    };
  }, [load]);

  // Facts reviewed beside the panel: read the context again but keep the unsaved draft.
  const refreshedFor = useRef(refreshKey);
  useEffect(() => {
    if (refreshedFor.current === refreshKey) return;
    refreshedFor.current = refreshKey;
    const controller = new AbortController();
    void repository.current
      .context(applicationId, controller.signal)
      .then((value) => {
        setContext(value);
        setDraft((previous) => keepDraft(value, previous));
      })
      .catch(() => {
        // The panel keeps what it shows; saving or opening it again reads the facts anew.
      });
    return () => {
      controller.abort();
    };
  }, [refreshKey, applicationId]);

  if (!context)
    return (
      <section className="assessment-panel" aria-label="Đánh giá hồ sơ">
        <LevelHeading level={headingLevel} className="assessment-heading">
          Đánh giá
        </LevelHeading>
        <p role="status">{message ?? "Đang đọc đánh giá…"}</p>
        {message !== null && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setMessage(null);
              void load();
            }}
          >
            Thử lại
          </Button>
        )}
      </section>
    );

  const latest = context.history[0] ?? null;
  const revising = context.current_revision > 0;
  const editable = canWrite && !context.archived;
  const complete = context.criteria.every((c) => c.key in draft);
  const citing = context.facts.length > 0 || context.reviewable_facts > 0;

  function clearCriterionHint(key: string) {
    setCriterionHints((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete next[key];
      return next;
    });
  }

  function applyProposalItems(
    proposal: AiProposal,
    items: AiCriterionProposal[],
  ) {
    if (!context) return;
    const usable = new Set(context.facts.map((fact) => fact.review_id));
    const switchingProposal =
      appliedProposal !== null && appliedProposal.id !== proposal.id;

    setAppliedProposal(proposal);
    setAppliedCriteria((prev) => {
      const next = switchingProposal ? new Set<string>() : new Set(prev);
      for (const item of items) next.add(item.criterion_key);
      return next;
    });
    if (switchingProposal) {
      setOverrideReasons({});
      setCriterionHints({});
    }
    setOverrideError(null);
    setMessage(null);

    const nextHints: Record<string, string> = switchingProposal
      ? {}
      : { ...criterionHints };
    const nextDraft: Draft = { ...draft };

    for (const item of items) {
      const current = nextDraft[item.criterion_key] ?? {
        level: null,
        evidence: false,
        facts: [],
      };
      const suggested = item.suggested_review_ids.filter((id) =>
        usable.has(id),
      );
      if (citing) {
        const nextFacts =
          suggested.length > 0
            ? Array.from(new Set([...current.facts, ...suggested]))
            : current.facts;
        if (item.level === null) {
          nextDraft[item.criterion_key] = {
            ...current,
            facts: nextFacts,
            level: null,
          };
          // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
          delete nextHints[item.criterion_key];
        } else if (nextFacts.length > 0) {
          const allowed = levelCap(context, nextFacts);
          const capped = Math.min(item.level, allowed);
          nextDraft[item.criterion_key] = {
            ...current,
            facts: nextFacts,
            level: capped,
          };
          if (capped < item.level) {
            nextHints[item.criterion_key] =
              `AI đề xuất mức ${String(item.level)}/5 nhưng căn cứ hiện tại chỉ cho phép tối đa mức ${String(allowed)}. Chọn thêm dữ kiện kinh nghiệm hoặc nhập lý do khác đề xuất AI.`;
          } else {
            // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
            delete nextHints[item.criterion_key];
          }
        } else {
          nextDraft[item.criterion_key] = {
            ...current,
            facts: nextFacts,
            level: null,
          };
          nextHints[item.criterion_key] =
            `AI đề xuất mức ${String(item.level)}/5. Chọn ít nhất một dữ kiện làm căn cứ để áp dụng mức này.`;
        }
      } else if (item.level === null) {
        nextDraft[item.criterion_key] = { ...current, level: null };
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete nextHints[item.criterion_key];
      } else {
        nextDraft[item.criterion_key] = {
          ...current,
          evidence: true,
          level: item.level,
        };
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete nextHints[item.criterion_key];
      }
    }

    setDraft(nextDraft);
    setCriterionHints(nextHints);
  }

  function clearAppliedProposal() {
    setAppliedProposal(null);
    setAppliedCriteria(new Set());
    setOverrideReasons({});
    setOverrideError(null);
    setCriterionHints({});
  }

  async function save() {
    if (!context) return;
    if (appliedProposal !== null) {
      const missingOverrides = context.criteria.filter((criterion) => {
        const aiItem = appliedProposal.criteria.find(
          (item) => item.criterion_key === criterion.key,
        );
        if (!aiItem) return false;
        const chosen = draft[criterion.key]?.level ?? null;
        return (
          chosen !== aiItem.level &&
          (overrideReasons[criterion.key] ?? "").trim() === ""
        );
      });
      if (missingOverrides.length > 0) {
        setOverrideError(
          "Nhập lý do cho mọi tiêu chí có mức khác đề xuất AI trước khi lưu.",
        );
        const first = missingOverrides[0];
        if (first) {
          window.document
            .getElementById(`assessment-${applicationId}-${first.key}-override`)
            ?.focus();
        }
        return;
      }
    }
    setOverrideError(null);
    setSaving(true);
    setMessage(null);
    pendingKey.current ??= crypto.randomUUID();
    try {
      await repository.current.write(applicationId, pendingKey.current, {
        expected_revision: context.current_revision,
        ai_proposal_id: appliedProposal ? appliedProposal.id : null,
        ratings: context.criteria.map((criterion) => {
          const value = draft[criterion.key];
          const facts = citing ? (value?.facts ?? []) : [];
          const level = value?.level ?? null;
          const aiItem = appliedProposal?.criteria.find(
            (item) => item.criterion_key === criterion.key,
          );
          const overridden = aiItem !== undefined && level !== aiItem.level;
          return {
            criterion_key: criterion.key,
            level,
            evidence_confirmed: citing
              ? facts.length > 0
              : (value?.evidence ?? false),
            evidence: facts,
            override_reason: overridden
              ? (overrideReasons[criterion.key]?.trim() ?? null)
              : null,
          };
        }),
        reason: revising ? reason.trim() || null : null,
      });
      pendingKey.current = null;
      setReason("");
      clearAppliedProposal();
      await load();
      setMessage("Đã lưu đánh giá.");
    } catch (error) {
      const failure = error instanceof AssessmentRequestError ? error : null;
      // Keep the key only when the outcome is unknown; a refusal needs a new command.
      if (!failure || !outcomeUnknown(failure.status))
        pendingKey.current = null;
      if (failure?.code === "ASSESSMENT_REVISION_CONFLICT") {
        // load() replaces the draft and clears the message, so explain afterwards.
        await load();
        setMessage(
          "Đánh giá vừa được người khác lưu phiên bản mới. Bảng đang hiện phiên bản đó; nhập lại thay đổi của bạn nếu vẫn cần.",
        );
      } else if (failure?.code === "ASSESSMENT_OVERRIDE_REASON_REQUIRED") {
        setOverrideError(
          "Nhập lý do cho mọi tiêu chí có mức khác đề xuất AI trước khi lưu.",
        );
      } else if (failure?.code === "ASSESSMENT_PROPOSAL_INVALID") {
        // Saving again with the same proposal would fail the same way: unbind it
        // and keep the staff's levels so they can save without it.
        clearAppliedProposal();
        setMessage(
          "Đề xuất AI đã gắn không còn dùng được cho hồ sơ này nên đã được bỏ gắn. Mức đã chọn vẫn giữ; lưu lại để ghi đánh giá không kèm đề xuất, hoặc chạy lại AI.",
        );
      } else {
        setMessage(failure?.detail ?? "Chưa lưu được đánh giá.");
      }
    } finally {
      setSaving(false);
    }
  }

  const compared = context.history.filter((h) => compare.includes(h.id));
  // The CV has facts to review but none is confirmed yet: review comes first.
  const reviewFirst = citing && context.facts.length === 0;

  return (
    <section className="assessment-panel" aria-label="Đánh giá hồ sơ">
      <LevelHeading level={headingLevel} className="assessment-heading">
        Đánh giá
      </LevelHeading>
      {/* The saved staff result comes first; the AI proposal below it is advice only. */}
      {!context.unavailable_reason && (
        <ScoreCard
          context={context}
          latest={latest}
          level={deeper(headingLevel)}
        />
      )}
      <AiProposalBlock
        headingLevel={deeper(headingLevel)}
        session={session}
        repository={repository.current}
        applicationId={applicationId}
        context={context}
        editable={editable}
        canWrite={canWrite}
        saving={saving}
        appliedProposalId={appliedProposal?.id ?? null}
        appliedCriteria={appliedCriteria}
        onApplyCriterion={(proposal, item) => {
          applyProposalItems(proposal, [item]);
        }}
        onApplyAll={(proposal) => {
          applyProposalItems(proposal, proposal.criteria);
        }}
        onClearApplied={clearAppliedProposal}
        reviewFirst={reviewFirst}
      />
      {context.unavailable_reason ? (
        <p role="status">{UNAVAILABLE[context.unavailable_reason]}</p>
      ) : (
        <>
          {context.archived && (
            <p role="status">
              Hồ sơ ứng tuyển đã lưu trữ. Bạn vẫn xem được lịch sử đánh giá
              nhưng không thể chấm thêm.
            </p>
          )}
          {reviewFirst &&
            (onOpenFacts ? (
              <div role="status" className="assessment-review-first">
                <p>
                  CV có {context.reviewable_facts} dữ kiện chưa được duyệt. Xác
                  nhận dữ kiện ở mục <strong>Dữ kiện trong CV</strong> bên dưới,
                  rồi chọn chúng làm căn cứ khi chấm.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOpenFacts}
                >
                  Đến mục Dữ kiện trong CV
                </Button>
              </div>
            ) : (
              <p role="status" className="assessment-review-first">
                CV có {context.reviewable_facts} dữ kiện chưa được duyệt. Mở{" "}
                <strong>Tài liệu CV → Xem PDF</strong> để xác nhận dữ kiện
                trước, rồi chọn chúng làm căn cứ khi chấm.
              </p>
            ))}
          <p className="application-help">
            Khuyến nghị chỉ để tham khảo. Nhân viên quyết định giai đoạn tuyển
            dụng.
          </p>
          <table className="assessment-table assessment-score-table">
            <thead>
              <tr>
                <th scope="col">Tiêu chí</th>
                <th scope="col">Trọng số</th>
                <th scope="col">Căn cứ</th>
                <th scope="col">Mức</th>
              </tr>
            </thead>
            <tbody>
              {context.criteria.map((criterion) => {
                const value = draft[criterion.key] ?? {
                  level: null,
                  evidence: false,
                  facts: [],
                };
                const based = citing ? value.facts.length > 0 : value.evidence;
                const cap = levelCap(context, value.facts);
                const skillOnly =
                  value.facts.length > 0 &&
                  cap <= context.evidence_policy.skill_only_max_level &&
                  !value.facts.some((id) => {
                    const kind = context.facts.find(
                      (f) => f.review_id === id,
                    )?.kind;
                    return (
                      !!kind &&
                      context.evidence_policy.experience_kinds.includes(kind)
                    );
                  });
                const id = `assessment-${applicationId}-${criterion.key}`;
                const anchor = criterion.levels.find(
                  (l) => l.level === value.level,
                );
                const aiItem = appliedProposal?.criteria.find(
                  (item) => item.criterion_key === criterion.key,
                );
                const needsOverrideReason =
                  aiItem !== undefined && value.level !== aiItem.level;
                const overrideValue = overrideReasons[criterion.key] ?? "";
                const criterionHint = criterionHints[criterion.key];
                return (
                  <tr key={criterion.key}>
                    <th scope="row">
                      <label htmlFor={id}>{criterion.title}</label>
                      {mandatoryText(criterion) && (
                        <small>{mandatoryText(criterion)}</small>
                      )}
                    </th>
                    <td className="assessment-weight" data-label="Trọng số">
                      {criterion.weight.replace(".", ",")}%
                    </td>
                    <td className="assessment-basis" data-label="Căn cứ">
                      {reviewFirst ? (
                        <span className="assessment-anchor">
                          Chưa có dữ kiện đã duyệt.
                        </span>
                      ) : citing ? (
                        <details className="assessment-evidence">
                          <summary>
                            {value.facts.length > 0
                              ? `Đã chọn ${String(value.facts.length)} dữ kiện`
                              : "Chọn dữ kiện làm căn cứ"}
                          </summary>
                          <ul>
                            {context.facts.map((fact) => (
                              <li key={fact.review_id}>
                                <label className="assessment-check">
                                  <Checkbox
                                    checked={value.facts.includes(
                                      fact.review_id,
                                    )}
                                    disabled={!editable || saving}
                                    onCheckedChange={(checked) => {
                                      const facts =
                                        checked === true
                                          ? [...value.facts, fact.review_id]
                                          : value.facts.filter(
                                              (id) => id !== fact.review_id,
                                            );
                                      // Without a cited fact the rating is Unknown;
                                      // fewer citations can lower the allowed level.
                                      const allowed = levelCap(context, facts);
                                      clearCriterionHint(criterion.key);
                                      setOverrideError(null);
                                      setDraft({
                                        ...draft,
                                        [criterion.key]: {
                                          ...value,
                                          facts,
                                          level:
                                            facts.length && value.level !== null
                                              ? Math.min(value.level, allowed)
                                              : null,
                                        },
                                      });
                                    }}
                                  />
                                  {factText(fact)}
                                </label>
                                {showCvPage && fact.page !== null && (
                                  <Button
                                    type="button"
                                    variant="link"
                                    size="sm"
                                    aria-label={`Xem trang ${String(fact.page)} trong CV`}
                                    onClick={() => {
                                      if (fact.page !== null)
                                        showCvPage({
                                          documentId: fact.document_id,
                                          page: fact.page,
                                          quote: fact.quote ?? undefined,
                                        });
                                    }}
                                  >
                                    Trang {fact.page}
                                  </Button>
                                )}
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : (
                        <label className="assessment-check">
                          <Checkbox
                            checked={value.evidence}
                            disabled={!editable || saving}
                            onCheckedChange={(checked) => {
                              const evidence = checked === true;
                              clearCriterionHint(criterion.key);
                              setOverrideError(null);
                              // Without confirmed evidence the rating is Unknown.
                              setDraft({
                                ...draft,
                                [criterion.key]: {
                                  ...value,
                                  evidence,
                                  level: evidence ? value.level : null,
                                },
                              });
                            }}
                          />
                          Có trong CV (tự xác nhận)
                        </label>
                      )}
                    </td>
                    <td className="assessment-level" data-label="Mức">
                      {/* ai-design-check-ignore-next-line use-shared-components -- a native select keeps the disabled levels above the evidence cap and the tooltip listing all five level anchors */}
                      <select
                        id={id}
                        value={value.level === null ? "" : String(value.level)}
                        disabled={!editable || saving || !based}
                        aria-describedby={`${id}-anchor`}
                        title={criterion.levels
                          .map((l) => `${String(l.level)}: ${l.description}`)
                          .join("\n")}
                        onChange={(event) => {
                          const level = event.target.value
                            ? Number(event.target.value)
                            : null;
                          clearCriterionHint(criterion.key);
                          setOverrideError(null);
                          setDraft({
                            ...draft,
                            [criterion.key]: { ...value, level },
                          });
                        }}
                      >
                        <option value="">Chưa rõ</option>
                        {LEVELS.map((level) => (
                          <option
                            key={level}
                            value={level}
                            disabled={level > cap}
                          >
                            {level}
                          </option>
                        ))}
                      </select>
                      <small id={`${id}-anchor`} className="assessment-anchor">
                        {!based
                          ? citing
                            ? "Chọn dữ kiện làm căn cứ để chọn mức."
                            : "Xác nhận căn cứ trong CV để chọn mức."
                          : anchor
                            ? anchor.description
                            : "Chưa đủ căn cứ để chọn mức."}
                      </small>
                      {based && cap < LEVELS.length && (
                        <small className="assessment-cap">
                          {skillOnly
                            ? `Tối đa mức ${String(cap)}: căn cứ mới chỉ là kỹ năng hoặc học vấn, chưa có dữ kiện kinh nghiệm.`
                            : `Tối đa mức ${String(cap)} với ${String(value.facts.length)} dữ kiện. Chọn thêm dữ kiện để mở mức cao hơn.`}
                        </small>
                      )}
                      {criterionHint && (
                        <small className="assessment-cap">
                          {criterionHint}
                        </small>
                      )}
                      {needsOverrideReason && (
                        <div className="assessment-override">
                          <label htmlFor={`${id}-override`}>
                            Lý do khác đề xuất AI
                          </label>
                          <small className="assessment-anchor">
                            {aiItem.level === null
                              ? "AI đề xuất: Chưa rõ. Bắt buộc nhập lý do khi chọn mức khác."
                              : `AI đề xuất: Mức ${String(aiItem.level)}/5. Bắt buộc nhập lý do khi chọn mức khác.`}
                          </small>
                          <Textarea
                            id={`${id}-override`}
                            required
                            aria-required="true"
                            aria-invalid={
                              overrideError !== null &&
                              overrideValue.trim() === ""
                            }
                            value={overrideValue}
                            maxLength={context.reason_characters}
                            disabled={!editable || saving}
                            placeholder="Nhập lý do chọn mức khác đề xuất AI"
                            onChange={(event) => {
                              setOverrideReasons((prev) => ({
                                ...prev,
                                [criterion.key]: event.target.value,
                              }));
                              if (overrideError !== null) {
                                setOverrideError(null);
                              }
                            }}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {revising && (
            <label className="assessment-reason">
              Lý do sửa đánh giá
              <Textarea
                value={reason}
                maxLength={context.reason_characters}
                disabled={!editable || saving}
                onChange={(event) => {
                  setReason(event.target.value);
                }}
              />
            </label>
          )}
          {appliedProposal !== null && (
            <p className="application-help" role="status">
              Đang lưu kèm đề xuất AI cho cả bản đánh giá, nên mọi tiêu chí có
              mức khác AI đều cần lý do, kể cả tiêu chí bạn chưa bấm “Dùng đề
              xuất”. Bấm “Dùng tất cả đề xuất” để lấy mức AI cho các tiêu chí
              còn lại, hoặc “Bỏ gắn đề xuất AI” nếu muốn tự chấm mà không cần lý
              do.
            </p>
          )}
          {overrideError && (
            <p role="alert" className="application-feedback">
              {overrideError}
            </p>
          )}
          <Button
            type="button"
            disabled={
              !editable ||
              saving ||
              !complete ||
              (revising && reason.trim() === "")
            }
            onClick={() => {
              void save();
            }}
          >
            {revising ? "Lưu phiên bản mới" : "Lưu đánh giá"}
          </Button>
          {revising && editable && reason.trim() === "" && (
            <p className="application-help">
              Nhập lý do sửa đánh giá ở ô phía trên để lưu phiên bản mới.
            </p>
          )}
          {message && <p role="status">{message}</p>}
          {context.history.length > 0 && (
            <>
              <LevelHeading
                level={deeper(headingLevel)}
                className="assessment-heading"
              >
                Lịch sử đánh giá
              </LevelHeading>
              <ol className="assessment-history">
                {context.history.map((item) => (
                  <li key={item.id}>
                    <label className="assessment-check">
                      <Checkbox
                        checked={compare.includes(item.id)}
                        onCheckedChange={(checked) => {
                          setCompare(
                            checked === true
                              ? [...compare, item.id].slice(-2)
                              : compare.filter((id) => id !== item.id),
                          );
                        }}
                      />{" "}
                      Phiên bản {item.revision} · {totalText(item)} ·{" "}
                      {recommendationLabel(item.recommendation)} ·{" "}
                      {item.actor_login_name ?? "Tài khoản đã xóa"} ·{" "}
                      <time dateTime={item.created_at}>
                        {formatTimestamp(item.created_at)}
                      </time>
                    </label>
                    {item.reason && <p>Lý do: {item.reason}</p>}
                  </li>
                ))}
              </ol>
              {compared[0] && compared[1] && (
                <AssessmentComparison
                  context={context}
                  older={compared[1]}
                  newer={compared[0]}
                />
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

function AssessmentComparison({
  context,
  older,
  newer,
}: {
  context: AssessmentContext;
  older: AssessmentRecord;
  newer: AssessmentRecord;
}) {
  const level = (record: AssessmentRecord, key: string) => {
    const value = record.ratings.find((r) => r.criterion_key === key)?.level;
    return value === null || value === undefined ? "Chưa rõ" : String(value);
  };
  return (
    <table className="assessment-table" aria-label="So sánh hai phiên bản">
      <thead>
        <tr>
          <th scope="col">Tiêu chí</th>
          <th scope="col">Phiên bản {older.revision}</th>
          <th scope="col">Phiên bản {newer.revision}</th>
        </tr>
      </thead>
      <tbody>
        {context.criteria.map((criterion) => (
          <tr
            key={criterion.key}
            className={
              level(older, criterion.key) !== level(newer, criterion.key)
                ? "changed"
                : undefined
            }
          >
            <th scope="row">{criterion.title}</th>
            <td>{level(older, criterion.key)}</td>
            <td>{level(newer, criterion.key)}</td>
          </tr>
        ))}
        <tr>
          <th scope="row">Tổng</th>
          <td>{totalText(older)}</td>
          <td>{totalText(newer)}</td>
        </tr>
        <tr>
          <th scope="row">Người chấm</th>
          <td>{older.actor_login_name ?? "Tài khoản đã xóa"}</td>
          <td>{newer.actor_login_name ?? "Tài khoản đã xóa"}</td>
        </tr>
        <tr>
          <th scope="row">Khuyến nghị</th>
          <td>{recommendationLabel(older.recommendation)}</td>
          <td>{recommendationLabel(newer.recommendation)}</td>
        </tr>
      </tbody>
    </table>
  );
}
