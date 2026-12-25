import { useId, type RefObject } from "react";
import type {
  Bounds,
  Definition,
  JD,
  JobSource,
  Quality,
} from "@cv/api-client/position";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Label } from "@cv/ui/components/ui/label";
import { criterionName } from "./criterion-name";
import { qualityErrors, qualityWarnings } from "./quality";
import { RubricBar } from "./rubric-bar";
import { RubricForm } from "./rubric-form";
import type { Cutoffs } from "./rubric-policy";
import { rubricProblems } from "./rubric-problems";
import type { ReusedRubric } from "./rubric-reuse";
import { ReusedRubricNotice } from "./rubric-reuse-notice";
import { weightTotal } from "./rubric-weights";
import { SOURCES_FOLD_PLACE } from "./sources-panel";
import { useRubricRows } from "./use-rubric-rows";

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
  return (
    report !== null &&
    qualityErrors(report.issues, definition).some(({ code }) =>
      code.toUpperCase().includes("SOURCE"),
    )
  );
}

/** Why the server would refuse to approve this rubric, and what to do. A version is never
 * changed: approving a draft JD or source makes a new version, which the rubric must then use. */
export function rubricApprovalBlocker(
  definition: Definition,
  jds: readonly JD[],
  sources: readonly JobSource[],
  canUseJdSource = false,
  currentJdId: string | null = null,
): string | null {
  const cited = new Set(
    definition.criteria.flatMap((criterion) => criterion.source_ids),
  );
  const selectedJd = jds.find((jd) => jd.id === definition.jd_id);
  const hasCurrentJd = currentJdId !== null && currentJdId !== "";
  const currentJd = hasCurrentJd
    ? jds.find((jd) => jd.id === currentJdId)
    : undefined;
  const jdSteps =
    selectedJd && selectedJd.status !== "approved"
      ? [
          `JD bản ${String(selectedJd.version)} còn là bản nháp: duyệt JD ở thẻ Mô tả, hoặc mở “Nâng cao” và chọn JD “đã duyệt, hiện hành”.`,
        ]
      : hasCurrentJd &&
          definition.jd_id.trim() !== "" &&
          definition.jd_id !== currentJdId
        ? [
            `Bộ tiêu chí đang gắn với ${selectedJd ? `JD bản ${String(selectedJd.version)}` : "JD cũ"}, không phải JD đang dùng${currentJd ? ` (bản ${String(currentJd.version)})` : ""}: bấm “${currentJd ? `Dùng JD bản ${String(currentJd.version)} đang dùng` : "Dùng JD đang dùng của vị trí"}” ở đầu biểu mẫu${currentJd?.status === "draft" ? " và duyệt JD ở thẻ Mô tả" : ""} trước khi duyệt.`,
          ]
        : [];
  const steps = [
    ...jdSteps,
    ...sources
      .filter((source) => cited.has(source.id) && source.status !== "approved")
      .map(
        (source) =>
          `Nguồn “${source.title}” (bản ${String(source.version)}) còn là bản nháp: mở từng tiêu chí, mở mục “Nâng cao”, bỏ chọn bản này và chọn bản đã duyệt (chưa có thì duyệt nguồn ở ${SOURCES_FOLD_PLACE} trước).`,
      ),
    ...(canUseJdSource &&
    definition.criteria.some((criterion) => criterion.source_ids.length === 0)
      ? ["Bấm “Dùng JD đã duyệt làm nguồn” ở cuối thẻ này trước khi duyệt."]
      : []),
  ];
  return steps.length > 0 ? steps.join(" ") : null;
}

export function RubricEditorBlock({
  aiDraft,
  reused = null,
  definition,
  cutoffs,
  copiedFromJd = null,
  jds,
  sources,
  canUseJdSource = false,
  currentJdId = null,
  bounds,
  disabled,
  conflict,
  report,
  reviewed,
  lastResult = null,
  editorHeadingRef,
  checksHeadingRef,
  onDefinitionChange,
  onCutoffsChange,
  onToggleReviewed,
  onSave,
}: {
  aiDraft: Definition | null;
  reused?: ReusedRubric | null | undefined;
  definition: Definition;
  cutoffs: Cutoffs | null;
  copiedFromJd?: string | null | undefined;
  jds: JD[];
  sources: JobSource[];
  canUseJdSource?: boolean | undefined;
  currentJdId?: string | null | undefined;
  bounds: Bounds;
  disabled: boolean;
  conflict: boolean;
  report: Quality | null;
  reviewed: string[];
  lastResult?: string | null | undefined;
  editorHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  checksHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  onDefinitionChange: (next: Definition) => void;
  onCutoffsChange: (next: Cutoffs | null) => void;
  onToggleReviewed: (ids: readonly string[], checked: boolean) => void;
  onSave: (status: "draft" | "approved") => void;
}) {
  const idPrefix = useId();
  const rows = useRubricRows(definition.criteria.length, reused !== null);

  const aiWeights = aiDraft
    ? aiDraft.criteria.map((criterion) => criterion.weight)
    : null;
  const problems = rubricProblems(definition, bounds, cutoffs);
  const normalizedTotal = weightTotal(
    definition.criteria,
    bounds.decimal_characters,
  );
  const draftBlocker = rubricApprovalBlocker(
    definition,
    jds,
    sources,
    canUseJdSource,
    currentJdId,
  );
  const totalBlocker =
    normalizedTotal !== null && normalizedTotal !== "100"
      ? "Tổng trọng số phải đúng 100 để duyệt."
      : null;
  const approvalBlocker =
    [draftBlocker, totalBlocker]
      .filter((item): item is string => item !== null)
      .join(" ") || null;

  const firstProblem = problems[0];
  const sendBlocker = conflict
    ? "Dữ liệu đã thay đổi: chọn “Tải lại” và “Áp dụng lại” ở đầu trang trước khi lưu hoặc duyệt."
    : firstProblem
      ? problems.length > 1
        ? `${firstProblem.text} Còn ${String(problems.length - 1)} mục khác cần sửa.`
        : firstProblem.text
      : null;

  const warningGroups = report
    ? qualityWarnings(report.issues, definition)
    : [];

  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid min-w-0 gap-4 [&_:is(input,textarea,button)]:scroll-mb-44!">
        <h4
          ref={editorHeadingRef}
          tabIndex={-1}
          data-next-step-target=""
          className="m-0 text-base font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Soạn bộ tiêu chí
        </h4>

        {reused && (
          <ReusedRubricNotice reused={reused} definition={definition} />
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
          onCutoffsChange={onCutoffsChange}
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
              return (
                <div
                  key={`${String(index)}-${problem.text}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
                >
                  <p role="alert" className="m-0">
                    {problem.text}
                  </p>
                  {criterionIndex !== null && criterion && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        rows.openAndFocus(criterionIndex);
                      }}
                    >
                      Mở “{criterionName(criterion, criterionIndex)}”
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
              Kết quả kiểm tra
            </h4>
            <div className="grid gap-2">
              {qualityErrors(report.issues, definition).map(
                ({ code, text, criteria }) => (
                  <div
                    key={code}
                    className="grid gap-2 rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
                  >
                    <p role="alert" className="m-0">
                      {text}
                    </p>
                    {criteria.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {criteria.map(({ index, name }) => (
                          <Button
                            key={index}
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              rows.openAndFocus(index);
                            }}
                          >
                            Mở “{name}”
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                ),
              )}
              {warningGroups.map((group) => {
                const checkId = `${idPrefix}-warn-${group.code}`;
                const checked =
                  group.ids.length > 0 &&
                  group.ids.every((id) => reviewed.includes(id));
                const unseenNames = group.criteria
                  .filter(({ index }) => {
                    const rowId = rows.ids[index];
                    return rowId === undefined || !rows.isSeen(rowId);
                  })
                  .map(({ name }) => name);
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
      </div>

      <RubricBar
        total={normalizedTotal}
        disabled={disabled}
        conflict={conflict}
        sendBlocker={sendBlocker}
        approvalBlocker={approvalBlocker}
        lastResult={lastResult}
        onSave={onSave}
      />
    </div>
  );
}
