import { useCallback, useEffect, useRef, useState } from "react";
import {
  AssessmentRepository,
  AssessmentRequestError,
  type AssessmentContext,
  type AssessmentRecord,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { formatTimestamp, recommendationLabel } from "../format";

type Draft = Record<string, { level: number | null; evidence: boolean }>;

const LEVELS = [1, 2, 3, 4, 5] as const;
const UNAVAILABLE: Record<string, string> = {
  RUBRIC_NOT_PINNED:
    "Hồ sơ này chưa gắn bộ tiêu chí. Hồ sơ tạo sau khi vị trí có bộ tiêu chí đã duyệt mới chấm được.",
  RUBRIC_NOT_APPROVED:
    "Bộ tiêu chí đã gắn chưa được duyệt. Duyệt bộ tiêu chí của vị trí trước khi chấm.",
};

function draftFrom(context: AssessmentContext): Draft {
  const latest = context.history[0];
  return Object.fromEntries(
    context.criteria.map((criterion) => {
      const rated = latest?.ratings.find(
        (r) => r.criterion_key === criterion.key,
      );
      return [
        criterion.key,
        {
          level: rated ? rated.level : null,
          evidence: rated ? rated.evidence_confirmed : false,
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
        ratings: context.criteria.map((criterion) => ({
          criterion_key: criterion.key,
          level: draft[criterion.key]?.level ?? null,
          evidence_confirmed: draft[criterion.key]?.evidence ?? false,
        })),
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
          <p className="application-help">
            Khuyến nghị chỉ để tham khảo. Nhân viên quyết định giai đoạn tuyển
            dụng.
          </p>
          <table className="assessment-table">
            <thead>
              <tr>
                <th scope="col">Tiêu chí</th>
                <th scope="col">Trọng số</th>
                <th scope="col">Mức</th>
                <th scope="col">Căn cứ</th>
              </tr>
            </thead>
            <tbody>
              {context.criteria.map((criterion) => {
                const value = draft[criterion.key] ?? {
                  level: null,
                  evidence: false,
                };
                const id = `assessment-${applicationId}-${criterion.key}`;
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
                      <select
                        id={id}
                        value={value.level === null ? "" : String(value.level)}
                        disabled={!editable || saving}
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
                          <option key={level} value={level}>
                            {level}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <label className="assessment-check">
                        <input
                          type="checkbox"
                          checked={value.evidence}
                          disabled={!editable || saving}
                          onChange={(event) => {
                            setDraft({
                              ...draft,
                              [criterion.key]: {
                                ...value,
                                evidence: event.target.checked,
                              },
                            });
                          }}
                        />{" "}
                        Có trong CV
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {revising && (
            <label className="assessment-reason">
              Lý do sửa đánh giá
              <textarea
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
                      <input
                        type="checkbox"
                        checked={compare.includes(item.id)}
                        onChange={(event) => {
                          setCompare(
                            event.target.checked
                              ? [...compare, item.id].slice(-2)
                              : compare.filter((id) => id !== item.id),
                          );
                        }}
                      />{" "}
                      Phiên bản {item.revision} · {totalText(item)} ·{" "}
                      {recommendationLabel(item.recommendation)} ·{" "}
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
          <th scope="row">Khuyến nghị</th>
          <td>{recommendationLabel(older.recommendation)}</td>
          <td>{recommendationLabel(newer.recommendation)}</td>
        </tr>
      </tbody>
    </table>
  );
}
