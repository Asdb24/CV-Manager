import { useEffect, useId, useRef, useState } from "react";
import { IconCopy } from "@tabler/icons-react";
import type { Definition } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { cloneApprovedRubric, rubricTemplateSummary } from "./rubric-clone";
import { useRubricClonePicker } from "./use-rubric-clone";

/**
 * Shared action row above the rubric editor in both authoring and reference views:
 * "Soạn bộ tiêu chí mới" plus "Dùng mẫu bộ tiêu chí" (clone an approved rubric from another position).
 */
export function RubricStartActions({
  session,
  companyId,
  positionId,
  targetJdId,
  maxTitleChars,
  canClone,
  hasUnsavedRubric = false,
  disabled,
  onStartBlankRubric,
  onApplyClone,
}: {
  session: MemorySessionState;
  companyId: string;
  positionId: string;
  targetJdId: string;
  maxTitleChars?: number | undefined;
  canClone: boolean;
  hasUnsavedRubric?: boolean | undefined;
  disabled: boolean;
  onStartBlankRubric: () => void;
  onApplyClone: (next: Definition) => void;
}) {
  const [open, setOpen] = useState(false);
  const cloneButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [companyId, positionId]);

  useEffect(() => {
    if (!canClone || disabled) setOpen(false);
  }, [canClone, disabled]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={onStartBlankRubric}
      >
        Soạn bộ tiêu chí mới
      </Button>
      {canClone && (
        <Button
          ref={cloneButtonRef}
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() => {
            setOpen(true);
          }}
        >
          <IconCopy className="size-4" aria-hidden="true" />
          Dùng mẫu bộ tiêu chí
        </Button>
      )}
      {open && canClone && !disabled && (
        <RubricCloneDialog
          session={session}
          defaultCompanyId={companyId}
          currentPositionId={positionId}
          targetJdId={targetJdId}
          maxTitleChars={maxTitleChars}
          hasUnsavedRubric={hasUnsavedRubric}
          returnFocusFallback={() => cloneButtonRef.current}
          onClose={() => {
            setOpen(false);
          }}
          onApply={(cloned) => {
            onApplyClone(cloned);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

/**
 * Picks an approved rubric from another position and fills the current position's
 * rubric form as an unsaved draft (foreign source_ids stripped, jd_id rebound).
 */
export function RubricCloneDialog({
  session,
  defaultCompanyId,
  currentPositionId,
  targetJdId,
  maxTitleChars,
  hasUnsavedRubric = false,
  returnFocusFallback,
  onClose,
  onApply,
}: {
  session: MemorySessionState;
  defaultCompanyId: string;
  currentPositionId: string;
  targetJdId: string;
  maxTitleChars?: number | undefined;
  hasUnsavedRubric?: boolean | undefined;
  returnFocusFallback?: (() => HTMLElement | null) | undefined;
  onClose: () => void;
  onApply: (definition: Definition) => void;
}) {
  const idPrefix = useId();
  const openerRef = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const fallbackRef = useRef(returnFocusFallback);
  fallbackRef.current = returnFocusFallback;
  const picker = useRubricClonePicker({
    session,
    defaultCompanyId,
    currentPositionId,
  });
  const summary = picker.chosenRubric
    ? rubricTemplateSummary(picker.chosenRubric)
    : null;

  function handleApply() {
    if (!picker.chosenRubric) return;
    onApply(
      cloneApprovedRubric(picker.chosenRubric.definition, {
        targetJdId,
        maxTitleChars,
      }),
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="max-w-xl"
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          const target =
            openerRef.current instanceof HTMLElement &&
            openerRef.current.isConnected
              ? openerRef.current
              : fallbackRef.current?.();
          if (target && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Dùng mẫu bộ tiêu chí đã duyệt</DialogTitle>
          <DialogDescription>
            Chọn vị trí có bộ tiêu chí đã duyệt để điền nhanh vào biểu mẫu nháp
            của vị trí này.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor={`${idPrefix}-company`}>Công ty</Label>
            {picker.companiesLoading ? (
              <p role="status" className="m-0 text-sm text-muted-foreground">
                Đang tải danh sách công ty…
              </p>
            ) : picker.companiesError ? (
              <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="m-0 text-sm text-destructive">
                  {picker.companiesError}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={picker.retryCompanies}
                >
                  Thử lại
                </Button>
              </div>
            ) : picker.companies.length === 0 && !picker.companiesNextAfter ? (
              <p className="m-0 text-sm text-muted-foreground">
                Chưa có công ty hoạt động nào để chọn mẫu.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {picker.companies.length > 0 ? (
                    <Select
                      value={picker.selectedCompanyId}
                      onValueChange={picker.setSelectedCompanyId}
                    >
                      <SelectTrigger
                        id={`${idPrefix}-company`}
                        className="min-w-[14rem] flex-1"
                      >
                        <SelectValue placeholder="Chọn công ty" />
                      </SelectTrigger>
                      <SelectContent data-cv-screen="">
                        {picker.companies.map((company) => (
                          <SelectItem key={company.id} value={company.id}>
                            {company.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <p className="m-0 text-sm text-muted-foreground">
                      Chưa thấy công ty hoạt động ở trang đầu.
                    </p>
                  )}
                  {picker.companiesNextAfter && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={picker.companiesMoreLoading}
                      onClick={() => {
                        void picker.loadMoreCompanies();
                      }}
                    >
                      {picker.companiesMoreLoading
                        ? "Đang tải…"
                        : "Tải thêm công ty"}
                    </Button>
                  )}
                </div>
                {picker.companiesMoreError && (
                  <p role="alert" className="m-0 text-xs text-destructive">
                    {picker.companiesMoreError}
                  </p>
                )}
              </>
            )}
          </div>

          {picker.selectedCompanyId && (
            <div className="grid gap-1.5">
              <Label htmlFor={`${idPrefix}-position`}>Vị trí nguồn</Label>
              {picker.positionsLoading ? (
                <p role="status" className="m-0 text-sm text-muted-foreground">
                  Đang tải danh sách vị trí…
                </p>
              ) : picker.positionsError ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p role="alert" className="m-0 text-sm text-destructive">
                    {picker.positionsError}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={picker.retryPositions}
                  >
                    Thử lại
                  </Button>
                </div>
              ) : picker.positions.length === 0 &&
                !picker.positionsNextAfter ? (
                <p className="m-0 text-sm text-muted-foreground">
                  Công ty này chưa có vị trí nào khác. Bạn có thể chọn công ty
                  khác.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    {picker.positions.length > 0 ? (
                      <Select
                        value={picker.selectedPositionId}
                        onValueChange={picker.setSelectedPositionId}
                      >
                        <SelectTrigger
                          id={`${idPrefix}-position`}
                          className="min-w-[14rem] flex-1"
                        >
                          <SelectValue placeholder="Chọn vị trí nguồn" />
                        </SelectTrigger>
                        <SelectContent data-cv-screen="">
                          {picker.positions.map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              {item.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <p className="m-0 text-sm text-muted-foreground">
                        Chưa thấy vị trí khác ở các trang đầu.
                      </p>
                    )}
                    {picker.positionsNextAfter && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={picker.positionsMoreLoading}
                        onClick={() => {
                          void picker.loadMorePositions();
                        }}
                      >
                        {picker.positionsMoreLoading
                          ? "Đang tải…"
                          : "Tải thêm vị trí"}
                      </Button>
                    )}
                  </div>
                  {picker.positionsMoreError && (
                    <p role="alert" className="m-0 text-xs text-destructive">
                      {picker.positionsMoreError}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {picker.selectedPositionId && (
            <div className="grid gap-2">
              {picker.rubricsLoading ? (
                <p role="status" className="m-0 text-sm text-muted-foreground">
                  Đang tải bộ tiêu chí đã duyệt…
                </p>
              ) : picker.rubricsError ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p role="alert" className="m-0 text-sm text-destructive">
                    {picker.rubricsError}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={picker.retryRubrics}
                  >
                    Thử lại
                  </Button>
                </div>
              ) : picker.rubrics.length === 0 ? (
                <p className="m-0 text-sm text-muted-foreground">
                  {picker.rubricsTruncated
                    ? "Chưa thấy bộ tiêu chí đã duyệt trong các trang đã tải. Lịch sử phiên bản dài hơn giới hạn tải; có thể còn phiên bản mới hơn chưa hiển thị."
                    : "Vị trí này chưa có bộ tiêu chí nào đã duyệt."}
                </p>
              ) : (
                <>
                  {picker.rubrics.length > 1 && (
                    <div className="grid gap-1.5">
                      <Label htmlFor={`${idPrefix}-rubric`}>
                        Phiên bản đã duyệt
                      </Label>
                      <Select
                        value={picker.selectedRubricId}
                        onValueChange={picker.setSelectedRubricId}
                      >
                        <SelectTrigger id={`${idPrefix}-rubric`}>
                          <SelectValue placeholder="Chọn phiên bản" />
                        </SelectTrigger>
                        <SelectContent data-cv-screen="">
                          {picker.rubrics.map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              Bản {item.version} —{" "}
                              {item.definition.title.trim() || "Bộ tiêu chí"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {picker.chosenRubric && summary && (
                    <div className="grid gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-muted/25 p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="font-semibold text-foreground">
                          {summary.title} (bản {summary.version})
                        </strong>
                        <Badge variant="success" size="sm">
                          {summary.criteriaCount} tiêu chí · Tổng{" "}
                          {summary.weightTotal}%
                        </Badge>
                      </div>
                      {picker.chosenRubric.definition.criteria.length > 0 && (
                        <ul className="m-0 grid list-disc gap-1 pl-5 text-xs text-muted-foreground">
                          {picker.chosenRubric.definition.criteria.map(
                            (criterion, index) => (
                              <li key={`${criterion.key}-${String(index)}`}>
                                {criterion.title.trim() ||
                                  criterion.key ||
                                  "Tiêu chí"}{" "}
                                ({criterion.weight}%)
                                {criterion.mandatory ? " · Bắt buộc" : ""}
                              </li>
                            ),
                          )}
                        </ul>
                      )}
                      <p className="m-0 text-xs text-muted-foreground">
                        Nguồn căn cứ của vị trí cũ sẽ được xóa để bạn chọn nguồn
                        của vị trí này. Bạn sẽ kiểm tra lại trước khi lưu hoặc
                        duyệt.
                      </p>
                      {picker.rubricsTruncated && (
                        <p className="m-0 text-xs text-muted-foreground">
                          Lịch sử phiên bản dài hơn giới hạn tải; có thể còn
                          phiên bản mới hơn chưa hiển thị.
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {hasUnsavedRubric && (
            <p className="m-0 rounded-[var(--radius,0.5rem)] border border-warning/40 bg-warning-soft/50 px-3 py-2 text-xs text-foreground">
              Thao tác này sẽ thay nội dung đang soạn chưa lưu trong biểu mẫu bộ
              tiêu chí.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Đóng
          </Button>
          <Button
            type="button"
            disabled={!picker.chosenRubric}
            onClick={handleApply}
          >
            Điền vào biểu mẫu
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
