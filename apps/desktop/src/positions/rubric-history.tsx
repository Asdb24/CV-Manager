import type { JD, JobSource, Rubric } from "@cv/api-client/position";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { formatTimestamp, recommendationLabel } from "../format";
import { policySentence } from "./rubric-policy";

export function RubricHistoryDetails({
  rubrics,
  rubricAfter,
  jds,
  sources,
  disabled,
  onUseRubric,
  onMore,
}: {
  rubrics: Rubric[];
  rubricAfter: number | null;
  jds: JD[];
  sources: JobSource[];
  disabled: boolean;
  onUseRubric: (rubric: Rubric) => void;
  onMore: () => void;
}) {
  return (
    <details className="rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
        <span>Bộ tiêu chí đã lưu và lịch sử</span>
        <Badge variant="secondary" size="sm">
          <span className="font-mono tabular-nums">{rubrics.length}</span> bản
        </Badge>
      </summary>
      <div className="mt-3 grid gap-3">
        {rubrics.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">
            Chưa có bộ tiêu chí nào được lưu cho vị trí này.
          </p>
        ) : (
          rubrics.map((rubric) => {
            const matchedJd = jds.find(
              (jd) => jd.id === rubric.definition.jd_id,
            );
            const citedSourceIds = [
              ...new Set(
                rubric.definition.criteria.flatMap(
                  (criterion) => criterion.source_ids,
                ),
              ),
            ];
            return (
              <article
                key={rubric.id}
                className="grid gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="m-0 text-sm font-semibold text-foreground">
                    {rubric.definition.title}, bản {rubric.version} (
                    {rubric.status === "approved" ? "đã duyệt" : "nháp"})
                  </h4>
                  <Badge
                    variant={
                      rubric.status === "approved" ? "success" : "secondary"
                    }
                    size="sm"
                  >
                    {rubric.status === "approved" ? "Đã duyệt" : "Bản nháp"}
                  </Badge>
                </div>

                <div className="grid gap-1 text-sm text-muted-foreground">
                  <p className="m-0">
                    Tổng trọng số đã lưu:{" "}
                    <span className="font-mono font-semibold text-foreground tabular-nums">
                      {rubric.quality.weight_total}
                    </span>
                    .
                  </p>
                  <p className="m-0">
                    JD tham chiếu:{" "}
                    {matchedJd
                      ? String(matchedJd.version)
                      : "bản lịch sử chưa tải"}
                    . Người duyệt:{" "}
                    {rubric.approved_by ? "đã ghi nhận" : "chưa có"}.
                  </p>
                </div>

                <ul className="m-0 grid list-none gap-2.5 p-0">
                  {rubric.definition.criteria.map((criterion) => (
                    <li
                      key={criterion.key}
                      className="grid gap-1.5 rounded-[var(--radius,0.5rem)] border border-border bg-card p-3 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="font-semibold text-foreground">
                          {criterion.title}, trọng số{" "}
                          <span className="font-mono tabular-nums">
                            {criterion.weight}
                          </span>
                        </strong>
                        {criterion.mandatory && (
                          <Badge variant="warning" size="sm">
                            Bắt buộc
                          </Badge>
                        )}
                      </div>
                      <p className="m-0 text-muted-foreground">
                        {criterion.description}
                      </p>
                      <p className="m-0 text-xs text-muted-foreground">
                        Bằng chứng yêu cầu: {criterion.evidence_requirement}
                      </p>
                      <p className="m-0 text-xs text-muted-foreground">
                        Điều kiện bắt buộc:{" "}
                        {criterion.mandatory?.kind === "minimum_level"
                          ? `ít nhất mức ${String(criterion.mandatory.level)}`
                          : criterion.mandatory?.kind === "evidence_present"
                            ? "phải có bằng chứng"
                            : "không có"}
                        .
                      </p>
                      <ul
                        aria-label={`Nguồn đã gắn: ${criterion.title}`}
                        className="m-0 grid list-disc gap-1 pl-5 text-xs text-muted-foreground"
                      >
                        {criterion.source_ids.map((id) => {
                          const source = sources.find((item) => item.id === id);
                          return (
                            <li key={id}>
                              {source
                                ? `${source.title}, bản ${String(source.version)}`
                                : "Nguồn lịch sử chưa tải"}
                            </li>
                          );
                        })}
                      </ul>
                      <ol className="m-0 grid list-none gap-1 pl-0 text-xs text-muted-foreground">
                        {criterion.levels.map((level) => (
                          <li key={level.level}>
                            <strong className="text-foreground">
                              Mức {level.level}:
                            </strong>{" "}
                            {level.description}
                            {level.duration && (
                              <p className="m-0 pl-3">
                                Khoảng tháng đã khai báo:{" "}
                                <span className="font-mono tabular-nums">
                                  {level.duration.lower_closed ? "[" : "("}
                                  {level.duration.lower};{" "}
                                  {level.duration.upper ?? "∞"}
                                  {level.duration.upper_closed ? "]" : ")"}
                                </span>
                                {level.duration.upper === null
                                  ? " (không giới hạn)"
                                  : ""}
                                .
                              </p>
                            )}
                          </li>
                        ))}
                      </ol>
                    </li>
                  ))}
                </ul>

                {rubric.definition.policy ? (
                  <section
                    aria-label={`Chính sách đã lưu của bộ tiêu chí ${String(rubric.version)}`}
                    className="grid gap-1.5 rounded-[var(--radius,0.5rem)] border border-border bg-card p-3 text-sm"
                  >
                    <h5 className="m-0 text-sm font-semibold text-foreground">
                      Chính sách khuyến nghị đã lưu
                    </h5>
                    <p className="m-0 text-sm text-foreground">
                      {policySentence(rubric.definition.policy)}
                    </p>
                    <p className="m-0 text-xs text-muted-foreground">
                      Thiếu chính sách hoặc chưa rõ bằng chứng có trọng số /
                      điều kiện bắt buộc: chờ xác minh.
                    </p>
                  </section>
                ) : (
                  <p className="m-0 text-sm text-muted-foreground">
                    Chưa có chính sách khuyến nghị.
                  </p>
                )}

                <details className="rounded-[var(--radius,0.5rem)] border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
                  <summary className="flex min-h-9 cursor-pointer items-center font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
                    Chi tiết kỹ thuật
                  </summary>
                  <div className="mt-2 grid gap-1.5 [overflow-wrap:anywhere]">
                    <p className="m-0">
                      Mã phiên bản:{" "}
                      <span className="font-mono">{rubric.id}</span>. Bản trước:{" "}
                      {rubric.previous_id ? (
                        <span className="font-mono">{rubric.previous_id}</span>
                      ) : (
                        "không có"
                      )}
                      .
                    </p>
                    <p className="m-0">
                      Mã người soạn:{" "}
                      <span className="font-mono">{rubric.author_id}</span>. Mã
                      người duyệt:{" "}
                      {rubric.approved_by ? (
                        <span className="font-mono">{rubric.approved_by}</span>
                      ) : (
                        "chưa có"
                      )}
                      .
                    </p>
                    <p className="m-0">
                      Thời điểm ghi nhận:{" "}
                      <time
                        dateTime={rubric.created_at}
                        title={rubric.created_at}
                      >
                        {formatTimestamp(rubric.created_at)}
                      </time>
                      . Dấu nội dung:{" "}
                      <span className="font-mono">
                        {rubric.definition_digest}
                      </span>
                      .
                    </p>
                    <p className="m-0">
                      Chính sách gắn với phiên bản này:{" "}
                      {rubric.policy_id ? (
                        <span className="font-mono">{rubric.policy_id}</span>
                      ) : (
                        "chưa có"
                      )}
                      .
                    </p>
                    <p className="m-0">
                      Cách chấm:{" "}
                      {rubric.definition.declared_engine?.profile_reference ??
                        "chưa khai báo"}
                      .
                    </p>
                    {citedSourceIds.length > 0 && (
                      <div className="grid gap-1">
                        <p className="m-0 font-semibold text-foreground">
                          Mã nguồn đã gắn:
                        </p>
                        <ul className="m-0 grid list-disc gap-0.5 pl-5">
                          {citedSourceIds.map((id) => {
                            const source = sources.find(
                              (item) => item.id === id,
                            );
                            return (
                              <li key={id}>
                                {source
                                  ? `${source.title}, bản ${String(source.version)}: `
                                  : ""}
                                <span className="font-mono">{id}</span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                    {rubric.definition.policy && (
                      <div className="grid gap-1">
                        <p className="m-0 font-semibold text-foreground">
                          Khoảng điểm chính xác:
                        </p>
                        <ol className="m-0 grid list-disc gap-1 pl-5 text-xs text-foreground">
                          {rubric.definition.policy.intervals.map(
                            (interval) => (
                              <li
                                key={`${interval.lower_closed ? "[" : "("}${interval.lower};${interval.upper}${interval.upper_closed ? "]" : ")"}`}
                              >
                                <span className="font-mono tabular-nums">
                                  {interval.lower_closed ? "[" : "("}
                                  {interval.lower}; {interval.upper}
                                  {interval.upper_closed ? "]" : ")"}
                                </span>
                                : {recommendationLabel(interval.recommendation)}
                                .
                              </li>
                            ),
                          )}
                        </ol>
                        <p className="m-0">
                          {rubric.definition.policy.precedence
                            ? "Thứ tự đã khai báo: thiếu chính sách → chưa rõ bằng chứng → không đạt điều kiện bắt buộc → khoảng điểm chính xác."
                            : "Phiên bản phát triển này chưa khai báo thứ tự xử lý; cần soạn phiên bản mới trước khi duyệt lại."}
                        </p>
                      </div>
                    )}
                  </div>
                </details>

                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled || rubricAfter !== null}
                    onClick={() => {
                      onUseRubric(rubric);
                    }}
                  >
                    Soạn bản mới từ bộ tiêu chí {rubric.version}
                  </Button>
                </div>
              </article>
            );
          })
        )}
        {rubricAfter !== null && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={onMore}>
              Thêm lịch sử bộ tiêu chí
            </Button>
          </div>
        )}
      </div>
    </details>
  );
}
