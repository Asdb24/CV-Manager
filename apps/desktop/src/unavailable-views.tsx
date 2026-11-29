import { Button } from "@cv/ui/reference/components/ui/button";

/** The review route without an application: how to choose one. */
export function ReviewStart({
  openCandidates,
}: {
  openCandidates: () => void;
}) {
  return (
    <section
      className="paper-panel capability-summary"
      aria-label="Chọn hồ sơ để đánh giá"
    >
      <h2>Chọn hồ sơ ứng tuyển để đánh giá</h2>
      <p>
        Màn hình đánh giá đặt CV bên cạnh bảng chấm theo tiêu chí và đề xuất AI.
        Mở mục Ứng viên, chọn ứng viên, rồi bấm “Mở màn hình đánh giá” ở hồ sơ
        ứng tuyển cần chấm.
      </p>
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

export function UnavailableReports() {
  return (
    <section className="paper-panel capability-summary">
      <div className="detail-section-heading">
        <div>
          <h2>Báo cáo tuyển dụng</h2>
          <p id="report-unavailable-reason">
            Tổng hợp và xuất báo cáo chưa có trong phiên bản này. Lịch sử đánh
            giá và lịch sử giai đoạn của từng hồ sơ xem được trong hồ sơ ứng
            viên.
          </p>
        </div>
        <Button disabled aria-describedby="report-unavailable-reason">
          Tải báo cáo CSV
        </Button>
      </div>
    </section>
  );
}
