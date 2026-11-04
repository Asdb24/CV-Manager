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
          <h2>Chưa có tài liệu để đối chiếu</h2>
          <p>Lưu trữ và đọc CV chưa khả dụng trong phiên bản hiện tại.</p>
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
              <strong>Chưa xác định</strong>
              <p>
                Chưa chạy AI hoặc tính điểm. Thiếu dữ liệu không được tính là 0.
              </p>
            </div>
            <p>Chưa có tiêu chí và bằng chứng được xác nhận cho hồ sơ này.</p>
            <Button disabled>Sửa đánh giá</Button>
          </TabsContent>
          <TabsContent value="questions">
            <h2>Chưa có câu hỏi cho hồ sơ</h2>
            <p>
              Chưa chạy AI. Không dùng câu hỏi mẫu làm kết quả cho ứng viên
              thật.
            </p>
          </TabsContent>
          <TabsContent value="history">
            <h2>Chưa có lịch sử đánh giá</h2>
            <p>
              Lịch sử nguồn và hiệu chỉnh hồ sơ hiện có trong trang Hồ sơ ứng
              viên.
            </p>
          </TabsContent>
        </Tabs>
        <p className="detail-muted">Không tự loại hoặc công bố kết quả.</p>
        <Button disabled>Tạo phiên bản mới</Button>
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
    <div className="comparison-details">
      <section className="comparison-selection">
        <div className="detail-section-heading">
          <div>
            <p className="detail-overline">Chưa có bộ đánh giá khả dụng</p>
            <h2>Chọn hồ sơ đối chiếu</h2>
          </div>
        </div>
        <p>
          Chưa có quan hệ hồ sơ–vị trí và bản đánh giá được xác nhận để lựa
          chọn.
        </p>
      </section>
      <section className="comparison-matrix">
        <div className="detail-section-heading">
          <div>
            <h2>Điểm theo từng tiêu chí</h2>
            <p>Chưa có tiêu chí và điểm để đối chiếu.</p>
          </div>
          <label className="difference-toggle">
            <input type="checkbox" disabled />
            <span>Chỉ xem điểm khác nhau</span>
          </label>
        </div>
        <div className="detail-empty" role="status">
          <h2>Chưa chọn hồ sơ đối chiếu</h2>
          <p>
            Hồ sơ hiện tại chưa có điểm và bằng chứng được xác nhận. Không hiển
            thị điểm mẫu trên hồ sơ thật.
          </p>
          <Button variant="outline" onClick={openCandidates}>
            Mở danh sách ứng viên
          </Button>
        </div>
        <p className="comparison-footnote">
          Thiếu dữ liệu không tính là 0. Không tự xếp hạng, tuyển hoặc loại.
        </p>
      </section>
    </div>
  );
}

export function UnavailableReports() {
  return (
    <section className="paper-panel">
      <div className="detail-section-heading">
        <div>
          <h2>Danh sách ứng viên theo vị trí và trạng thái</h2>
          <p>Chưa có dữ liệu báo cáo được xác nhận.</p>
        </div>
        <Button disabled>Tải báo cáo CSV</Button>
      </div>
      <div
        className="new-table-wrap"
        role="region"
        aria-label="Báo cáo ứng viên, cuộn ngang khi cần"
        tabIndex={0}
      >
        <table className="new-table table-compact">
          <caption className="sr-only">Báo cáo chưa khả dụng</caption>
          <thead>
            <tr>
              <th scope="col">Ứng viên</th>
              <th scope="col">Vị trí ứng tuyển</th>
              <th scope="col">Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td colSpan={3}>Chưa có báo cáo để tải.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="detail-muted">
        Chức năng báo cáo chưa khả dụng. Danh sách phân trang không đại diện cho
        toàn bộ dữ liệu.
      </p>
    </section>
  );
}
