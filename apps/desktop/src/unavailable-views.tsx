import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { CompareBar, useCompareSelection } from "./compare/selection";
import { ReportTable } from "./reports/table";
import { useReportRows } from "./reports/use-rows";

/** The review route without an application: every application, each one a link to its review. */
export function ReviewStart({
  session,
  openCandidates,
}: {
  session: MemorySessionState | undefined;
  openCandidates: () => void;
}) {
  const { state, retry } = useReportRows(session, null);
  const { chosen, select, refused, clear } = useCompareSelection(
    state.kind === "ready" ? state.rows : [],
  );
  return (
    // The reports panel class: the table needs more width than a text panel.
    <section
      className="paper-panel report-rows"
      aria-label="Chọn hồ sơ để đánh giá"
    >
      <h2>Chọn hồ sơ ứng tuyển để đánh giá</h2>
      <p>
        Bấm “Mở đánh giá” ở hồ sơ cần chấm. Màn hình đánh giá đặt CV bên cạnh
        bảng chấm theo tiêu chí và đề xuất AI.
      </p>
      {state.kind === "loading" && (
        <p role="status" className="detail-muted">
          Đang tải hồ sơ ứng tuyển…
        </p>
      )}
      {state.kind === "failed" && (
        <div role="alert" className="report-failure">
          <p>{state.message}</p>
          <Button variant="outline" onClick={retry}>
            Thử lại
          </Button>
        </div>
      )}
      {state.kind === "ready" &&
        (state.rows.length === 0 ? (
          <p className="detail-muted">
            Chưa có hồ sơ ứng tuyển nào. Tạo hồ sơ ứng tuyển từ trang của ứng
            viên.
          </p>
        ) : (
          <>
            {state.rows.length >= 2 && (
              <CompareBar chosen={chosen} clear={clear} refused={refused} />
            )}
            <ReportTable
              rows={state.rows}
              showPosition
              label="Hồ sơ ứng tuyển có thể đánh giá"
              select={state.rows.length >= 2 ? select : undefined}
            />
          </>
        ))}
      <p>Cũng có thể mở mục Ứng viên, chọn ứng viên rồi mở hồ sơ ứng tuyển.</p>
      <Button variant="outline" onClick={openCandidates}>
        Mở danh sách ứng viên
      </Button>
      <p className="comparison-footnote">
        Chỉ bản đánh giá do nhân viên lưu mới được tính điểm. Mức “Chưa rõ”
        không được tính là 0 và kết quả đánh giá không tự chuyển giai đoạn.
      </p>
    </section>
  );
}
