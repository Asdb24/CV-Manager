import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";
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
import { decimalInput } from "./exact-decimal";
import { qualityErrors, qualityWarnings } from "./quality";
import { RubricBar } from "./rubric-bar";
import { RubricForm } from "./rubric-form";
import { policySentence, type Cutoffs } from "./rubric-policy";
import { initialCutoffs } from "./rubric-policy-editor";
import { rubricProblems } from "./rubric-problems";
import type { ReusedRubric } from "./rubric-reuse";
import { ReusedRubricNotice } from "./rubric-reuse-notice";
import { weightTotal } from "./rubric-weights";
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
                      Thời điểm ghi nhận: {formatTimestamp(rubric.created_at)}.
                      Dấu nội dung:{" "}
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

/** True when a source issue is currently stopping approval, so the folded sources panel opens on its own. */
export function rubricSourceBlocksApproval(
  definition: Definition,
  sources: readonly JobSource[],
  report: Quality | null,
): boolean {
  const cited = new Set(
    definition.criteria.flatMap((criterion) => criterion.source_ids),
  );
  if (
    sources.some(
      (source) => cited.has(source.id) && source.status !== "approved",
    )
  ) {
    return true;
  }
  return Boolean(
    report?.issues.some(
      (issue) =>
        issue.severity === "error" &&
        issue.code.toUpperCase().includes("SOURCE"),
    ),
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
          `JD bản ${String(jd.version)} còn là bản nháp: duyệt JD ở thẻ Mô tả, hoặc mở “Nâng cao” và chọn JD “đã duyệt, hiện hành”.`,
      ),
    ...sources
      .filter((source) => cited.has(source.id) && source.status !== "approved")
      .map(
        (source) =>
          `Nguồn “${source.title}” (bản ${String(source.version)}) còn là bản nháp: mở từng tiêu chí, mở mục “Nâng cao”, bỏ chọn bản này và chọn bản đã duyệt (chưa có thì duyệt nguồn ở mục “Nâng cao: nguồn tham khảo” ở tab Tiêu chí trước).`,
      ),
  ];
  return steps.length > 0 ? steps.join(" ") : null;
}

export function RubricEditorBlock({
  aiDraft,
  reused = null,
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
  lastResult = null,
  editorHeadingRef,
  reusedNoticeRef,
  checksHeadingRef,
  onDefinitionChange,
  onToggleReviewed,
  onSave,
}: {
  aiDraft: Definition | null;
  reused?: ReusedRubric | null | undefined;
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
  lastResult?: string | null | undefined;
  editorHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  reusedNoticeRef?: RefObject<HTMLDivElement | null> | undefined;
  checksHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  onDefinitionChange: (next: Definition) => void;
  onToggleReviewed: (ids: readonly string[], checked: boolean) => void;
  onSave: (status: "draft" | "approved") => void;
}) {
  const idPrefix = useId();
  const rows = useRubricRows(definition.criteria.length, reused !== null);
  const [cutoffs, setCutoffs] = useState<Cutoffs | null>(() =>
    initialCutoffs(definition.policy),
  );
  const criterionFirstInputs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocusRowId = useRef<string | null>(null);

  const registerFirstInput = useCallback(
    (rowId: string, node: HTMLInputElement | null) => {
      if (node) criterionFirstInputs.current.set(rowId, node);
      else criterionFirstInputs.current.delete(rowId);
    },
    [],
  );

  const openAndFocusCriterion = useCallback(
    (index: number) => {
      const rowId = rows.ids[index];
      if (!rowId) return;
      if (rows.openId === rowId) {
        criterionFirstInputs.current.get(rowId)?.focus();
        return;
      }
      pendingFocusRowId.current = rowId;
      rows.open(rowId);
    },
    [rows],
  );

  useEffect(() => {
    const target = pendingFocusRowId.current;
    if (target === null || rows.openId !== target) return;
    pendingFocusRowId.current = null;
    criterionFirstInputs.current.get(target)?.focus();
  }, [rows.openId]);

  const aiWeights = aiDraft
    ? aiDraft.criteria.map((criterion) => criterion.weight)
    : null;
  const problems = rubricProblems(definition, bounds, cutoffs);
  const normalizedTotal = weightTotal(
    definition.criteria.map((criterion) => ({
      ...criterion,
      weight: decimalInput(criterion.weight),
    })),
    bounds.decimal_characters,
  );
  const draftBlocker = rubricApprovalBlocker(definition, jds, sources);
  const totalBlocker =
    normalizedTotal !== null && normalizedTotal !== "100"
      ? "Tổng trọng số phải đúng 100 để duyệt."
      : null;
  const approvalBlocker =
    [draftBlocker, totalBlocker]
      .filter((item): item is string => item !== null)
      .join(" ") || null;

  const warningGroups = report
    ? qualityWarnings(report.issues, definition)
    : [];

  return (
    <div className="grid min-w-0 gap-4">
      <h4
        ref={editorHeadingRef}
        tabIndex={-1}
        className="m-0 text-base font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Soạn bộ tiêu chí
      </h4>

      {reused && (
        <ReusedRubricNotice
          reused={reused}
          definition={definition}
          noticeRef={reusedNoticeRef}
        />
      )}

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
        cutoffs={cutoffs}
        onCutoffsChange={setCutoffs}
        registerFirstInput={registerFirstInput}
      />

      {problems.length > 0 && (
        <section
          aria-label="Cần sửa trước khi lưu"
          className="grid gap-2 rounded-[var(--radius-card,0.75rem)] border border-destructive/35 bg-destructive-soft/40 p-4"
        >
          {problems.map((problem, index) => {
            const criterionIndex = problem.criterion;
            const criterion =
              criterionIndex !== null
                ? definition.criteria[criterionIndex]
                : undefined;
            const name =
              criterionIndex !== null
                ? criterion?.title.trim() ||
                  `tiêu chí ${String(criterionIndex + 1)}`
                : "";
            return (
              <div
                key={`${String(index)}-${problem.text}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
              >
                <p role="alert" className="m-0">
                  {problem.text}
                </p>
                {criterionIndex !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      openAndFocusCriterion(criterionIndex);
                    }}
                  >
                    Mở tiêu chí “{name}”
                  </Button>
                )}
              </div>
            );
          })}
        </section>
      )}

      {report && (
        <section
          aria-label="Kiểm tra chất lượng"
          className="grid gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4"
        >
          <h4
            ref={checksHeadingRef}
            tabIndex={-1}
            className="m-0 text-sm font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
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
            {qualityErrors(report.issues, definition).map(
              ({ code, text, keys }) => {
                const targets = keys.flatMap((key) => {
                  const index = definition.criteria.findIndex(
                    (criterion) => criterion.key === key,
                  );
                  if (index < 0) return [];
                  const name = definition.criteria[index]?.title.trim() || key;
                  return [{ key, index, name }];
                });
                return (
                  <div
                    key={code}
                    className="grid gap-2 rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
                  >
                    <p role="alert" className="m-0">
                      {text}
                    </p>
                    {targets.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {targets.map(({ key, index, name }) => (
                          <Button
                            key={key}
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              openAndFocusCriterion(index);
                            }}
                          >
                            Mở tiêu chí “{name}”
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              },
            )}
            {warningGroups.map((group) => {
              const checkId = `${idPrefix}-warn-${group.code}`;
              const checked =
                group.ids.length > 0 &&
                group.ids.every((id) => reviewed.includes(id));
              const unseenNames = group.keys.flatMap((key) => {
                const index = definition.criteria.findIndex(
                  (criterion) => criterion.key === key,
                );
                if (index < 0) return [];
                const rowId = rows.ids[index];
                if (rowId !== undefined && rows.isSeen(rowId)) return [];
                return [definition.criteria[index]?.title.trim() || key];
              });
              return (
                <div
                  key={group.code}
                  className="grid gap-1.5 rounded-[var(--radius,0.5rem)] border border-warning/40 bg-warning-soft/50 p-3"
                >
                  <div className="flex items-start gap-2.5">
                    <Checkbox
                      id={checkId}
                      disabled={disabled}
                      checked={checked}
                      onCheckedChange={(next) => {
                        onToggleReviewed(group.ids, next === true);
                      }}
                    />
                    <div className="grid gap-1">
                      <Label
                        htmlFor={checkId}
                        className="cursor-pointer text-sm font-medium text-foreground"
                      >
                        {group.text}
                      </Label>
                      {unseenNames.length > 0 && (
                        <p className="m-0 text-xs text-muted-foreground">
                          Chưa xem: {unseenNames.join("; ")}.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <RubricBar
        total={normalizedTotal}
        policy={definition.policy}
        disabled={disabled}
        conflict={conflict}
        hasProblems={problems.length > 0}
        approvalBlocker={approvalBlocker}
        lastResult={lastResult}
        onSave={onSave}
      />
    </div>
  );
}
