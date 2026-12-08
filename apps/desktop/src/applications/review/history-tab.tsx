import { useState } from "react";
import type {
  AssessmentContext,
  AssessmentRecord,
} from "@cv/api-client/assessment";
import { Checkbox } from "@cv/ui/reference/components/ui/checkbox";
import { formatTimestamp, recommendationLabel } from "../../format";
import { deeper, LevelHeading, type HeadingLevel } from "../../heading-level";
import { useRedact } from "./blind-pane";
import { totalLabel } from "./draft";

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

function totalText(record: AssessmentRecord): string {
  return totalLabel(record.total) ?? "Chưa đủ dữ kiện để tính tổng";
}

function actor(record: AssessmentRecord): string {
  return record.actor_login_name ?? "Tài khoản đã xóa";
}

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
    const rated = record.ratings.find(
      (r) => r.criterion_key === criterion.key,
    )?.level;
    return (weights[index] ?? 0) > 0 && (rated === null || rated === undefined);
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
          const rated =
            record.ratings.find((r) => r.criterion_key === criterion.key)
              ?.level ?? null;
          const maximum = share * 5;
          const contribution = rated === null ? null : share * rated;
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
              className={rated === null ? "score-unknown" : undefined}
            >
              <div className="score-breakdown-head">
                <strong>{criterion.title}</strong>
                <span>
                  {rated === null ? "Chưa rõ" : `Mức ${String(rated)}/5`}
                </span>
              </div>
              <div className="score-track" aria-hidden="true">
                <div
                  className="score-track-weight"
                  style={{ width: `${String(track)}%` }}
                >
                  <div
                    className={
                      rated === null ? "score-fill-unknown" : "score-fill"
                    }
                    style={{
                      width:
                        rated === null
                          ? "100%"
                          : `${String((rated / 5) * 100)}%`,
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
          <td>{actor(older)}</td>
          <td>{actor(newer)}</td>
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

/** The saved result in detail and every revision, newest first; two can be compared. */
export function HistoryTab({
  context,
  headingLevel,
}: {
  context: AssessmentContext;
  headingLevel: HeadingLevel;
}) {
  const [compare, setCompare] = useState<string[]>([]);
  const redact = useRedact();
  const compared = context.history.filter((h) => compare.includes(h.id));
  return (
    <div className="history-tab">
      <ScoreCard
        context={context}
        latest={context.history[0] ?? null}
        level={headingLevel}
      />
      {context.history.length > 0 && (
        <section className="assessment-history-block">
          <LevelHeading level={headingLevel} className="assessment-heading">
            Lịch sử đánh giá
          </LevelHeading>
          <p className="application-help">
            Mỗi lần lưu thêm một phiên bản; phiên bản cũ không bị sửa. Chọn hai
            phiên bản để so sánh.
          </p>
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
                  {recommendationLabel(item.recommendation)} · {actor(item)} ·{" "}
                  <time dateTime={item.created_at}>
                    {formatTimestamp(item.created_at)}
                  </time>
                </label>
                {item.reason && <p>Lý do: {redact(item.reason)}</p>}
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
        </section>
      )}
    </div>
  );
}
