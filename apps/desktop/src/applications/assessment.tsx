import { useCallback, useEffect, useRef, useState } from "react";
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
import { formatTimestamp, recommendationLabel } from "../format";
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

/** The outcome is unknown: the same key may be resent and the server replays it. */
function outcomeUnknown(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

function totalText(record: AssessmentRecord): string {
  return record.total === null
    ? "Chưa đủ dữ kiện để tính tổng"
    : record.total.replace(".", ",") + " / 5";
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
}: {
  session: MemorySessionState;
  applicationId: string;
  canWrite: boolean;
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

  if (!context)
    return (
      <section className="assessment-panel" aria-label="Đánh giá hồ sơ">
        <h4>Đánh giá</h4>
        <p role="status">{message ?? "Đang đọc đánh giá…"}</p>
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
      <h4>Đánh giá</h4>
      <AiProposalBlock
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
      />
      {context.unavailable_reason ? (
        <p role="status">{UNAVAILABLE[context.unavailable_reason]}</p>
      ) : (
        <>
          <dl className="assessment-summary">
            <div>
              <dt>Tổng điểm</dt>
              <dd>{latest ? totalText(latest) : "Chưa chấm"}</dd>
            </div>
            <div>
              <dt>Khuyến nghị</dt>
              <dd>
                {latest ? recommendationLabel(latest.recommendation) : "—"}
              </dd>
            </div>
            <div>
              <dt>Bộ tiêu chí</dt>
              <dd>Phiên bản {context.rubric_version}</dd>
            </div>
          </dl>
          {context.archived && (
            <p role="status">
              Hồ sơ ứng tuyển đã lưu trữ. Bạn vẫn xem được lịch sử đánh giá
              nhưng không thể chấm thêm.
            </p>
          )}
          {reviewFirst && (
            <p role="status" className="assessment-review-first">
              CV có {context.reviewable_facts} dữ kiện chưa được duyệt. Mở{" "}
              <strong>Tài liệu CV → Xem PDF</strong> để xác nhận dữ kiện trước,
              rồi chọn chúng làm căn cứ khi chấm.
            </p>
          )}
          <p className="application-help">
            Khuyến nghị chỉ để tham khảo. Nhân viên quyết định giai đoạn tuyển
            dụng.
          </p>
          <table className="assessment-table">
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
                    <td>{criterion.weight.replace(".", ",")}%</td>
                    <td>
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
                    <td>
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
              Đang lưu kèm đề xuất AI. Mức khác đề xuất AI cần nhập lý do trước
              khi lưu.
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
          {message && <p role="status">{message}</p>}
          {context.history.length > 0 && (
            <>
              <h4>Lịch sử đánh giá</h4>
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
