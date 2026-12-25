import type { RefObject } from "react";
import type { Definition } from "@cv/api-client/position";
import { UiStateNotice } from "@cv/ui";
import type { ReusedRubric } from "./rubric-reuse";
import { REUSED_NOTICE_ID } from "./rubric-reuse-dialog";
import { SOURCES_FOLD_PLACE } from "./sources-panel";

export function ReusedRubricNotice({
  reused,
  definition,
  noticeRef,
}: {
  reused: ReusedRubric;
  definition: Definition;
  noticeRef?: RefObject<HTMLDivElement | null> | undefined;
}) {
  const missingSource = definition.criteria.some(
    (criterion) => criterion.source_ids.length === 0,
  );
  return (
    <div
      id={REUSED_NOTICE_ID}
      ref={noticeRef}
      tabIndex={-1}
      className="focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <UiStateNotice
        kind="info"
        className="my-0"
        title="Bản nháp chép từ bộ tiêu chí của vị trí khác — cần đọc và duyệt"
      >
        <div className="grid gap-1 text-sm">
          <p className="m-0">
            {reused.companyName !== null
              ? `Chép từ vị trí “${reused.positionTitle}” của ${reused.companyName}, bộ tiêu chí bản ${String(reused.version)}.`
              : `Chép từ vị trí “${reused.positionTitle}”, bộ tiêu chí bản ${String(reused.version)}.`}
          </p>
          <p className="m-0">
            Đọc và sửa từng tiêu chí, mức, trọng số và chính sách khuyến nghị
            cho đúng mô tả công việc của vị trí này.
          </p>
          {reused.companyName !== null && (
            <p className="m-0">
              Bỏ mọi chỗ nhắc tên hoặc thông tin riêng của {reused.companyName}.
            </p>
          )}
          {missingSource && (
            <p className="m-0">
              Có tiêu chí chưa gắn nguồn của vị trí này. Duyệt nguồn ở{" "}
              {SOURCES_FOLD_PLACE}, rồi đánh dấu nguồn ở từng tiêu chí.
            </p>
          )}
        </div>
      </UiStateNotice>
    </div>
  );
}
