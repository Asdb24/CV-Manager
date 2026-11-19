import { useCallback, useEffect, useRef, useState } from "react";
import {
  AssessmentRepository,
  AssessmentRequestError,
  type AssessmentContext,
  type AssessmentRecord,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Checkbox } from "@cv/ui/reference/components/ui/checkbox";
import { Textarea } from "@cv/ui/reference/components/ui/textarea";
import { formatTimestamp, recommendationLabel } from "../format";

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

  async function save() {
    if (!context) return;
    setSaving(true);
    setMessage(null);
    pendingKey.current ??= crypto.randomUUID();
    try {
      await repository.current.write(applicationId, pendingKey.current, {
        expected_revision: context.current_revision,
        ratings: context.criteria.map((criterion) => {
          const value = draft[criterion.key];
          const cited =
            context.facts.length > 0 || context.reviewable_facts > 0;
          const facts = cited ? (value?.facts ?? []) : [];
          return {
            criterion_key: criterion.key,
            level: value?.level ?? null,
            evidence_confirmed: cited
              ? facts.length > 0
              : (value?.evidence ?? false),
            evidence: facts,
          };
        }),
        reason: revising ? reason.trim() || null : null,
      });
      pendingKey.current = null;
      setReason("");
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
      } else {
        setMessage(failure?.detail ?? "Chưa lưu được đánh giá.");
      }
    } finally {
      setSaving(false);
    }
  }

  const compared = context.history.filter((h) => compare.includes(h.id));
  const citing = context.facts.length > 0 || context.reviewable_facts > 0;
  // The CV has facts to review but none is confirmed yet: review comes first.
  const reviewFirst = citing && context.facts.length === 0;

  return (
    <section className="assessment-panel" aria-label="Đánh giá hồ sơ">
      <h4>Đánh giá</h4>
      <p className="assessment-ai" role="note">
        AI chưa khả dụng. Bạn vẫn có thể chấm thủ công theo bộ tiêu chí.
      </p>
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
