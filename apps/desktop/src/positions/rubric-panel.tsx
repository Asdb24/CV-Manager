import { useCallback, useEffect, useId, useRef, type RefObject } from "react";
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
import { decimalInput } from "./exact-decimal";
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
  const draftBlocker = rubricApprovalBlocker(
    definition,
    jds,
    sources,
    canUseJdSource,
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
    ? "Dữ liệu đã thay đổi: chọn “Đọc bản mới” và “Áp dụng lại” ở đầu trang trước khi lưu hoặc duyệt."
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
                    const name =
                      definition.criteria[index]?.title.trim() || key;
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
      </div>

      <RubricBar
        total={normalizedTotal}
        policy={definition.policy}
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
