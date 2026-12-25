import type { RefObject } from "react";
import type { Rubric } from "@cv/api-client/position";
import { Badge } from "@cv/ui/components/ui/badge";
import { authoredStatusLabel } from "./readiness";

/** The approved rubric applications use now, or why there is none to show. */
export function CurrentRubricSection({
  rubric,
  headingRef,
  emptyText,
}: {
  rubric: Rubric | undefined;
  headingRef: RefObject<HTMLHeadingElement | null> | undefined;
  emptyText: string;
}) {
  return (
    <section className="grid gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-4">
      <h3
        ref={headingRef}
        tabIndex={-1}
        className="m-0 text-base font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {rubric ? rubric.definition.title : "Bộ tiêu chí hiện hành"}
      </h3>
      {rubric ? (
        <>
          <p className="m-0 text-sm text-muted-foreground">
            Phiên bản {rubric.version} · {authoredStatusLabel(rubric.status)}.
            Hồ sơ ứng tuyển ghim bộ tiêu chí đã duyệt khi được tạo; nhân viên
            chấm từng tiêu chí trong màn hình đánh giá hồ sơ.
          </p>
          <div className="grid gap-2.5">
            {rubric.definition.criteria.map((criterion) => (
              <div
                key={criterion.key}
                className="flex flex-wrap items-start justify-between gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-card p-3"
              >
                <div className="grid min-w-0 flex-1 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm font-semibold text-foreground">
                      {criterion.title}
                    </strong>
                    <Badge
                      variant={criterion.mandatory ? "warning" : "secondary"}
                      size="sm"
                    >
                      {criterion.mandatory
                        ? "Tiêu chí bắt buộc"
                        : "Tiêu chí không bắt buộc"}
                    </Badge>
                  </div>
                  <small className="text-xs text-foreground">
                    {criterion.description}
                  </small>
                  <small className="text-xs text-muted-foreground">
                    Yêu cầu bằng chứng: {criterion.evidence_requirement}
                  </small>
                </div>
                <strong className="font-mono text-sm font-semibold text-foreground tabular-nums">
                  {criterion.weight}%
                </strong>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">{emptyText}</p>
      )}
    </section>
  );
}
