import { useEffect, useMemo, useState } from "react";
import {
  ReportRepository,
  ReportRequestError,
  type ReportRow,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { ReportTable } from "./reports/table";

type Applications =
  | { kind: "loading" }
  | { kind: "ready"; rows: ReportRow[] }
  | { kind: "failed"; message: string };

/** The review route without an application: every application, each one a link to its review. */
export function ReviewStart({
  session,
  openCandidates,
}: {
  session: MemorySessionState | undefined;
  openCandidates: () => void;
}) {
  const repository = useMemo(
    () => (session ? new ReportRepository(session) : null),
    [session],
  );
  const [state, setState] = useState<Applications>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!repository) return;
    const controller = new AbortController();
    setState({ kind: "loading" });
    repository
      .rows(
        { companyId: null, positionId: null },
        { signal: controller.signal },
      )
      .then(
        (rows) => {
          setState({ kind: "ready", rows });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setState({
            kind: "failed",
            message:
              error instanceof ReportRequestError
                ? error.detail
                : "Chưa đọc được danh sách hồ sơ. Kiểm tra kết nối rồi thử lại.",
          });
        },
      );
    return () => {
      controller.abort();
    };
  }, [repository, attempt]);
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
          <Button
            variant="outline"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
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
          <ReportTable
            rows={state.rows}
            showPosition
            label="Hồ sơ ứng tuyển có thể đánh giá"
          />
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

export function UnavailableComparison({
  openCandidates,
}: {
  openCandidates: () => void;
}) {
  return (
    <section
      className="paper-panel capability-summary"
      aria-label="Đối chiếu hồ sơ"
    >
      <h2>Đối chiếu hồ sơ</h2>
      <p>
        Đối chiếu nhiều hồ sơ cùng vị trí chưa có trong phiên bản này. Bạn có
        thể mở từng hồ sơ ứng tuyển để xem điểm theo tiêu chí, khuyến nghị và
        lịch sử đánh giá.
      </p>
      <Button variant="outline" onClick={openCandidates}>
        Mở danh sách ứng viên
      </Button>
      <p className="comparison-footnote">
        Đối chiếu sẽ chỉ dùng các bản đánh giá đã lưu cho cùng vị trí. Thiếu dữ
        liệu không tính là 0. Phần mềm không tự tuyển hoặc loại ứng viên.
      </p>
    </section>
  );
}
