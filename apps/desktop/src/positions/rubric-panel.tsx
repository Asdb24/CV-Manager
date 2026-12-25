import { useId } from "react";
import type {
  Bounds,
  Definition,
  JD,
  JobSource,
  Quality,
  Rubric,
} from "@cv/api-client/position";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Label } from "@cv/ui/components/ui/label";
import { formatTimestamp, recommendationLabel } from "../format";
import { RubricForm } from "./rubric-form";
import { qualityErrors, qualityText } from "./quality";
import { useRubricRows } from "./use-rubric-rows";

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

                <details className="rounded-[var(--radius,0.5rem)] border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
                  <summary className="flex min-h-9 cursor-pointer items-center font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
                    Thông tin phiên bản bộ tiêu chí {rubric.version}
                  </summary>
                  <div className="mt-2 grid gap-1 [overflow-wrap:anywhere]">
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
                  </div>
                </details>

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
                                : "Nguồn lịch sử chưa tải"}{" "}
                              <details className="mt-1">
                                <summary className="cursor-pointer font-medium text-foreground">
                                  Mã nguồn để tra cứu
                                </summary>
                                <p className="m-0 font-mono text-xs">{id}</p>
                              </details>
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
                    <ol className="m-0 grid list-disc gap-1 pl-5 text-sm text-foreground">
                      {rubric.definition.policy.intervals.map((interval) => (
                        <li
                          key={`${interval.lower_closed ? "[" : "("}${interval.lower};${interval.upper}${interval.upper_closed ? "]" : ")"}`}
                        >
                          <span className="font-mono tabular-nums">
                            {interval.lower_closed ? "[" : "("}
                            {interval.lower}; {interval.upper}
                            {interval.upper_closed ? "]" : ")"}
                          </span>
                          : {recommendationLabel(interval.recommendation)}.
                        </li>
                      ))}
                    </ol>
                    <p className="m-0 text-xs text-muted-foreground">
                      Khi không đạt điều kiện bắt buộc:{" "}
                      {rubric.definition.policy.mandatory_fail === "loai"
                        ? "loại"
                        : "xem xét"}
                      .
                    </p>
                    <p className="m-0 text-xs text-muted-foreground">
                      Thiếu chính sách hoặc chưa rõ bằng chứng có trọng số /
                      điều kiện bắt buộc: chờ xác minh.
                    </p>
                    <p className="m-0 text-xs text-muted-foreground">
                      {rubric.definition.policy.precedence
                        ? "Thứ tự đã khai báo: thiếu chính sách → chưa rõ bằng chứng → không đạt điều kiện bắt buộc → khoảng điểm chính xác."
                        : "Phiên bản phát triển này chưa khai báo thứ tự xử lý; cần soạn phiên bản mới trước khi duyệt lại."}
                    </p>
                  </section>
                ) : (
                  <p className="m-0 text-sm text-muted-foreground">
                    Chưa có chính sách khuyến nghị.
                  </p>
                )}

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

/** Why the server would refuse to approve this rubric, and what to do. A version is never
 * changed: approving a draft JD or source makes a new version, which the rubric must then use. */
export function rubricApprovalBlocker(
  definition: Definition,
  jds: readonly JD[],
  sources: readonly JobSource[],
): string | null {
  const cited = new Set(
    definition.criteria.flatMap((criterion) => criterion.source_ids),
  );
  const steps = [
    ...jds
      .filter((jd) => jd.id === definition.jd_id && jd.status !== "approved")
      .map(
        (jd) =>
          `JD bản ${String(jd.version)} còn là bản nháp: duyệt JD ở thẻ Mô tả, rồi bấm “Dùng JD bản … đang dùng” ở đầu biểu mẫu này.`,
      ),
    ...sources
      .filter((source) => cited.has(source.id) && source.status !== "approved")
      .map(
        (source) =>
          `Nguồn “${source.title}” (bản ${String(source.version)}) còn là bản nháp: mở từng tiêu chí, mở mục “Nâng cao”, bỏ chọn bản này và chọn bản đã duyệt (chưa có thì duyệt nguồn ở thẻ Nguồn trước).`,
      ),
  ];
  return steps.length > 0 ? steps.join(" ") : null;
}

export function RubricEditorBlock({
  aiDraft,
  definition,
  copiedFromJd = null,
  jds,
  sources,
  currentJdId = null,
  bounds,
  disabled,
  conflict,
  report,
  reviewed,
  onDefinitionChange,
  onToggleReviewed,
  onSave,
}: {
  aiDraft: Definition | null;
  definition: Definition;
  copiedFromJd?: string | null | undefined;
  jds: JD[];
  sources: JobSource[];
  currentJdId?: string | null | undefined;
  bounds: Bounds;
  disabled: boolean;
  conflict: boolean;
  report: Quality | null;
  reviewed: string[];
  onDefinitionChange: (next: Definition) => void;
  onToggleReviewed: (issueId: string, checked: boolean) => void;
  onSave: (status: "draft" | "approved") => void;
}) {
  const idPrefix = useId();
  const rows = useRubricRows(definition.criteria.length);
  const aiWeights = aiDraft
    ? aiDraft.criteria.map((criterion) => criterion.weight)
    : null;
  const approvalBlocker = rubricApprovalBlocker(definition, jds, sources);

  return (
    <div className="grid min-w-0 gap-4">
      <RubricForm
        initialDefinition={aiDraft}
        value={definition}
        change={onDefinitionChange}
        jds={jds}
        sources={sources}
        currentJdId={currentJdId}
        bounds={bounds}
        disabled={disabled}
        rows={rows}
        copiedFromJd={copiedFromJd}
        aiWeights={aiWeights}
      />

      {report && (
        <section
          aria-label="Kiểm tra chất lượng"
          className="grid gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4"
        >
          <h4 className="m-0 text-sm font-semibold text-foreground">
            Kết quả kiểm tra từ máy chủ
          </h4>
          <p className="m-0 text-sm text-muted-foreground">
            Tổng trọng số của nội dung được kiểm tra:{" "}
            <span className="font-mono font-semibold text-foreground tabular-nums">
              {report.weight_total}
            </span>
            . Kết quả không xác nhận chất lượng AI.
          </p>
          <div className="grid gap-2">
            {qualityErrors(report.issues, definition).map(({ code, text }) => (
              <p
                key={code}
                role="alert"
                className="m-0 rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
              >
                {text}
              </p>
            ))}
            {report.issues
              .filter((issue) => issue.severity === "warning")
              .map((issue) => {
                const checkId = `${idPrefix}-warn-${issue.id}`;
                return (
                  <div
                    key={issue.id}
                    className="flex items-start gap-2.5 rounded-[var(--radius,0.5rem)] border border-warning/40 bg-warning-soft/50 p-3"
                  >
                    <Checkbox
                      id={checkId}
                      disabled={disabled}
                      checked={reviewed.includes(issue.id)}
                      onCheckedChange={(checked) => {
                        onToggleReviewed(issue.id, checked === true);
                      }}
                    />
                    <Label
                      htmlFor={checkId}
                      className="cursor-pointer text-sm font-medium text-foreground"
                    >
                      {qualityText([issue], definition)}
                    </Label>
                  </div>
                );
              })}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || conflict}
          onClick={() => {
            onSave("draft");
          }}
        >
          Lưu nháp bộ tiêu chí
        </Button>
        <Button
          type="button"
          variant="default"
          disabled={disabled || conflict || approvalBlocker !== null}
          aria-describedby={
            approvalBlocker ? `${idPrefix}-approve-blocker` : undefined
          }
          onClick={() => {
            onSave("approved");
          }}
        >
          Duyệt bộ tiêu chí mới
        </Button>
        {approvalBlocker && (
          <p
            id={`${idPrefix}-approve-blocker`}
            className="m-0 text-sm text-muted-foreground"
          >
            {approvalBlocker}
          </p>
        )}
      </div>
    </div>
  );
}
