import { useState } from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@cv/ui/reference/components/ui/tabs";

/** Empty capability states carry no fixture identities, ratings or CV content. */
export function UnavailableReview() {
  const [tab, setTab] = useState("evaluation");
  return (
    <div className="analysis-grid">
      <section className="document-column" aria-label="Tài liệu hồ sơ">
        <div className="document-paper">
          <h2>Tài liệu CV</h2>
          <p>
            Để xem hoặc tải CV, mở mục Ứng viên rồi chọn hồ sơ. Màn hình đọc
            bằng chứng kèm đánh giá chưa khả dụng trong phiên bản hiện tại.
          </p>
        </div>
      </section>
      <section className="evaluation-column" aria-label="Đánh giá hồ sơ">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList variant="line" aria-label="Nội dung đánh giá hồ sơ">
            <TabsTrigger value="evaluation">Đánh giá</TabsTrigger>
            <TabsTrigger value="questions">Câu hỏi</TabsTrigger>
            <TabsTrigger value="history">Lịch sử</TabsTrigger>
          </TabsList>
          <TabsContent value="evaluation">
            <div className="evaluation-score">
              <span>Điểm tổng</span>
              <strong className="unavailable-score">Chưa xác định</strong>
              <p>
                Chức năng chấm điểm chưa khả dụng trong phiên bản hiện tại.
                Thiếu dữ liệu không tính là 0.
              </p>
            </div>
            <Button disabled aria-describedby="review-unavailable-reason">
              Sửa đánh giá
            </Button>
          </TabsContent>
          <TabsContent value="questions">
            <h2>Câu hỏi cho hồ sơ</h2>
            <p>Chức năng tạo câu hỏi chưa khả dụng trong phiên bản hiện tại.</p>
          </TabsContent>
          <TabsContent value="history">
            <h2>Lịch sử đánh giá</h2>
            <p>
              Chưa có bản đánh giá để ghi lịch sử. Để xem nguồn và các lần sửa
              hồ sơ, mở mục Ứng viên rồi chọn hồ sơ cần xem.
            </p>
          </TabsContent>
        </Tabs>
        <p className="detail-muted" id="review-unavailable-reason">
          Chưa có bản đánh giá và bằng chứng được xác nhận để sửa hoặc tạo phiên
          bản mới. Phần mềm không tự loại ứng viên hoặc công bố kết quả.
        </p>
        <Button disabled aria-describedby="review-unavailable-reason">
          Tạo phiên bản mới
        </Button>
      </section>
    </div>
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
        Chức năng đối chiếu chưa khả dụng trong phiên bản hiện tại. Mở danh sách
        ứng viên để xem những hồ sơ bạn được phép truy cập.
      </p>
      <Button variant="outline" onClick={openCandidates}>
        Mở danh sách ứng viên
      </Button>
      <p className="comparison-footnote">
        Đối chiếu cần các bản đánh giá đã xác nhận cho cùng vị trí. Thiếu dữ
        liệu không tính là 0. Phần mềm không tự xếp hạng, tuyển hoặc loại ứng
        viên.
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
            Chức năng tổng hợp và xuất báo cáo chưa khả dụng trong phiên bản
            hiện tại.
          </p>
        </div>
        <Button disabled aria-describedby="report-unavailable-reason">
          Tải báo cáo CSV
        </Button>
      </div>
    </section>
  );
}
