import { useState } from "react";
import type {
  AssessmentContext,
  AssessmentRecord,
} from "@cv/api-client/assessment";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { formatTimestamp, recommendationLabel } from "../../format";
import { deeper, LevelHeading, type HeadingLevel } from "../../heading-level";
import { useRedact } from "./blind-pane";
import { TOTAL_UNAVAILABLE_LABEL, totalLabel } from "./draft";
import type { MandatoryState } from "./report-model";

type RequiredMandatoryState = Exclude<MandatoryState, "not_required">;

const MANDATORY_STATE: Record<RequiredMandatoryState, string> = {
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
  return totalLabel(record.total) ?? TOTAL_UNAVAILABLE_LABEL;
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
    <section
      className="@container/score-card grid gap-3.5 rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-xs)]"
      aria-labelledby={titleId}
    >
      <LevelHeading
        level={level}
        id={titleId}
        className="m-0 text-[0.9375rem] font-bold leading-[1.4] text-foreground"
      >
        {latest
          ? `Kết quả đã chấm · phiên bản ${String(latest.revision)}`
          : "Kết quả đã chấm"}
      </LevelHeading>
      <dl className="assessment-summary m-0 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-5 gap-y-3 border-b border-border pb-3.5 @[480px]/score-card:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="assessment-summary-total col-span-full @[480px]/score-card:col-auto">
          <dt className="text-xs font-semibold text-muted-foreground">
            Tổng điểm
          </dt>
          <dd
            className={
              latest?.total
                ? "mt-0.5 mb-0 font-mono text-xl font-semibold leading-[1.3] text-foreground tabular-nums"
                : "mt-0.5 mb-0 font-semibold text-foreground"
            }
          >
            {latest ? totalText(latest) : "Chưa chấm"}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-muted-foreground">
            Khuyến nghị
          </dt>
          <dd className="mt-0.5 mb-0 font-semibold text-foreground">
            {latest ? recommendationLabel(latest.recommendation) : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-muted-foreground">
            Bộ tiêu chí
          </dt>
          <dd className="mt-0.5 mb-0 font-semibold text-foreground">
            Phiên bản {context.rubric_version}
          </dd>
        </div>
      </dl>
      {latest ? (
        <ScoreBreakdown
          context={context}
          record={latest}
          level={deeper(level)}
        />
      ) : (
        <p className="m-0 text-[0.8125rem] text-muted-foreground tabular-nums">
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
    <div className="grid gap-3">
      <div>
        <LevelHeading
          level={level}
          className="m-0 text-sm font-semibold leading-[1.45] text-foreground"
        >
          Điểm theo tiêu chí
        </LevelHeading>
        <p className="mt-0.5 mb-0 text-[0.8125rem] text-muted-foreground">
          Độ dài thanh theo trọng số; phần tô theo mức đã chấm.
        </p>
      </div>
      <ul className="m-0 grid list-none gap-3 p-0">
        {context.criteria.map((criterion, index) => {
          const weight = weights[index] ?? 0;
          const share = weightTotal > 0 ? weight / weightTotal : 0;
          const rated =
            record.ratings.find((r) => r.criterion_key === criterion.key)
              ?.level ?? null;
          const maximum = share * 5;
          const contribution = rated === null ? null : share * rated;
          const mandatory = record.mandatory[criterion.key];
          const mandatoryLabel =
            mandatory && mandatory !== "not_required"
              ? MANDATORY_STATE[mandatory]
              : undefined;
          // The track is the criterion's largest possible contribution, scaled to the
          // heaviest criterion; the fill is the part this level earns.
          const track = largestShare > 0 ? (share / largestShare) * 100 : 0;
          return (
            <li key={criterion.key} className="grid gap-1">
              <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                <strong className="text-foreground">{criterion.title}</strong>
                <span
                  className={
                    rated === null
                      ? "font-semibold text-muted-foreground"
                      : "font-semibold text-foreground tabular-nums"
                  }
                >
                  {rated === null ? "Chưa rõ" : `Mức ${String(rated)}/5`}
                </span>
              </div>
              <div className="h-3" aria-hidden="true">
                <div
                  className="h-full min-w-1! overflow-hidden rounded-[var(--radius-badge)] bg-muted"
                  style={{ width: `${String(track)}%` }}
                >
                  <div
                    className={
                      rated === null
                        ? "score-fill-unknown score-unknown-hatch box-border h-full rounded-[inherit] border border-border [background-image:repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklab,var(--foreground)_14%,transparent)_4px_6px)] forced-colors:border-[CanvasText]!"
                        : "score-fill h-full bg-primary forced-colors:bg-[Highlight]"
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
              <p className="m-0 text-[0.8125rem] text-muted-foreground tabular-nums">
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
      <p className="m-0 text-[0.8125rem] text-muted-foreground">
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
    <table
      className="w-full border-collapse text-sm"
      aria-label="So sánh hai phiên bản"
    >
      <thead>
        <tr>
          <th
            scope="col"
            className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-left align-top text-xs font-semibold whitespace-nowrap text-muted-foreground"
          >
            Tiêu chí
          </th>
          <th
            scope="col"
            className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-left align-top text-xs font-semibold whitespace-nowrap text-muted-foreground"
          >
            Phiên bản {older.revision}
          </th>
          <th
            scope="col"
            className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-left align-top text-xs font-semibold whitespace-nowrap text-muted-foreground"
          >
            Phiên bản {newer.revision}
          </th>
        </tr>
      </thead>
      <tbody>
        {context.criteria.map((criterion) => {
          const changed =
            level(older, criterion.key) !== level(newer, criterion.key);
          return (
            <tr
              key={criterion.key}
              className={
                changed
                  ? "bg-warning-soft [&>td]:font-semibold [&>td]:text-warning [&>th]:font-semibold [&>th]:text-warning forced-colors:bg-[Mark] forced-colors:[&>td]:text-[color:MarkText] forced-colors:[&>th]:text-[color:MarkText]"
                  : undefined
              }
            >
              <th
                scope="row"
                className="border-b border-border px-2.5 py-2 text-left align-top"
              >
                {criterion.title}
              </th>
              <td className="border-b border-border px-2.5 py-2 text-left align-top">
                {level(older, criterion.key)}
              </td>
              <td className="border-b border-border px-2.5 py-2 text-left align-top">
                {level(newer, criterion.key)}
              </td>
            </tr>
          );
        })}
        <tr>
          <th
            scope="row"
            className="border-b border-border px-2.5 py-2 text-left align-top"
          >
            Tổng
          </th>
          <td className="border-b border-border px-2.5 py-2 text-left align-top">
            {totalText(older)}
          </td>
          <td className="border-b border-border px-2.5 py-2 text-left align-top">
            {totalText(newer)}
          </td>
        </tr>
        <tr>
          <th
            scope="row"
            className="border-b border-border px-2.5 py-2 text-left align-top"
          >
            Người chấm
          </th>
          <td className="border-b border-border px-2.5 py-2 text-left align-top">
            {actor(older)}
          </td>
          <td className="border-b border-border px-2.5 py-2 text-left align-top">
            {actor(newer)}
          </td>
        </tr>
        <tr>
          <th
            scope="row"
            className="border-b border-border px-2.5 py-2 text-left align-top"
          >
            Khuyến nghị
          </th>
          <td className="border-b border-border px-2.5 py-2 text-left align-top">
            {recommendationLabel(older.recommendation)}
          </td>
          <td className="border-b border-border px-2.5 py-2 text-left align-top">
            {recommendationLabel(newer.recommendation)}
          </td>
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
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <ScoreCard
        context={context}
        latest={context.history[0] ?? null}
        level={headingLevel}
      />
      {context.history.length > 0 && (
        <section>
          <LevelHeading
            level={headingLevel}
            className="mt-0 mb-3 text-base font-semibold leading-[1.4] text-foreground"
          >
            Lịch sử đánh giá
          </LevelHeading>
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            Mỗi lần lưu thêm một phiên bản; phiên bản cũ không bị sửa. Chọn hai
            phiên bản để so sánh.
          </p>
          <ol className="m-0 grid list-none gap-2 p-0">
            {context.history.map((item) => (
              <li
                key={item.id}
                className="rounded-[var(--radius)] border border-border bg-[color-mix(in_oklab,var(--muted)_45%,var(--card))] px-3 py-2.5"
              >
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-medium text-foreground">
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
                  <time dateTime={item.created_at} title={item.created_at}>
                    {formatTimestamp(item.created_at)}
                  </time>
                </label>
                {item.reason && (
                  <p className="mt-1.5 mr-0 mb-0 ml-7 text-[0.8125rem] text-muted-foreground">
                    Lý do: {redact(item.reason)}
                  </p>
                )}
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
