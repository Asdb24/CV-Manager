import { Button, StateNotice } from "@cv/ui";
import { useEffect, useRef } from "react";
import type {
  Candidate,
  CandidateDuplicates,
  CandidateHistory,
} from "./client";
import { policyLabels, sourceLabels } from "./form";
import "./reference-profile.css";

export const consentLabels = {
  active: "Đang có hiệu lực",
  expired: "Đã hết hạn",
  withdrawn: "Đã rút lại",
};
export const actionLabels = {
  create: "Tạo hồ sơ",
  edit: "Hiệu chỉnh",
  archive: "Gỡ khỏi danh sách",
  restore: "Khôi phục vận hành",
  withdraw: "Rút lại đồng ý",
};

export function CandidateDetail({
  record,
  history,
  duplicates,
  onEdit,
  onAction,
  onSelect,
  onHistoryMore,
  disabled,
}: {
  record: Candidate;
  history: CandidateHistory | null;
  duplicates: CandidateDuplicates | null;
  onEdit: () => void;
  onAction: (action: "archive" | "restore" | "withdraw") => void;
  onSelect: (id: string) => void;
  onHistoryMore: () => void;
  disabled: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [record.id]);
  return (
    <article
      className="candidate-detail live-profile-detail"
      aria-label="Chi tiết ứng viên"
    >
      <div className="candidate-detail-heading profile-banner">
        <span className="initial-circle" aria-hidden="true">
          {record.display_name
            ?.trim()
            .split(/\s+/u)
            .slice(-2)
            .map((part) => part[0])
            .join("") ?? "?"}
        </span>
        <div className="live-profile-title">
          <h2 ref={heading} tabIndex={-1}>
            {record.display_name ?? "Hồ sơ hạn chế truy cập"}
          </h2>
          <p>Mã hồ sơ: {record.id}</p>
        </div>
        <span className="cv-status-label">
          {record.archived_at ? "Đã gỡ khỏi danh sách" : "Trong danh sách"}
        </span>
      </div>
      <div className="live-profile-grid">
        <section className="paper-panel" aria-label="Thông tin hồ sơ">
          <h3>Thông tin hồ sơ</h3>
          <dl className="candidate-facts">
            <div>
              <dt>Email</dt>
              <dd>{record.email ?? "Không hiển thị"}</dd>
            </div>
            <div>
              <dt>Số điện thoại</dt>
              <dd>{record.phone ?? "Không hiển thị"}</dd>
            </div>
            <div>
              <dt>Loại nguồn</dt>
              <dd>
                {record.source_kind
                  ? sourceLabels[record.source_kind]
                  : "Không hiển thị"}
              </dd>
            </div>
            <div>
              <dt>Ghi nhận nguồn</dt>
              <dd>{record.source_description ?? "Không hiển thị"}</dd>
            </div>
          </dl>
        </section>
        <section className="paper-panel" aria-label="Theo dõi xử lý">
          <h3>Theo dõi xử lý</h3>
          <dl className="candidate-facts">
            <div>
              <dt>Phiên bản hồ sơ</dt>
              <dd>{record.revision}</dd>
            </div>
            <div>
              <dt>Đồng ý tuyển dụng</dt>
              <dd>{consentLabels[record.consent_status]}</dd>
            </div>
            <div>
              <dt>Có hiệu lực đến</dt>
              <dd>{record.consent_expires_at}</dd>
            </div>
            <div>
              <dt>Đánh giá theo vị trí</dt>
              <dd>Chưa khả dụng · Điểm chưa xác định</dd>
            </div>
            <div>
              <dt>Người phụ trách tuyển dụng</dt>
              <dd>Chưa có dữ liệu phân công</dd>
            </div>
          </dl>
          <Button disabled>Mở bàn đánh giá</Button>
        </section>
      </div>
      {record.consent_status !== "active" && (
        <StateNotice
          kind="denied"
          title={
            record.consent_status === "expired"
              ? "Đồng ý đã hết hạn"
              : "Đồng ý đã được rút lại"
          }
        >
          Liên hệ, nguồn, lịch sử và gợi ý trùng không được hiển thị trong trạng
          thái này.
        </StateNotice>
      )}
      <div className="candidate-actions">
        <Button
          disabled={disabled || !record.eligibility.can_edit}
          onClick={onEdit}
        >
          Sửa ứng viên
        </Button>
        <Button
          disabled={disabled || !record.eligibility.can_archive}
          onClick={() => {
            onAction("archive");
          }}
        >
          Gỡ khỏi danh sách
        </Button>
        <Button
          disabled={disabled || !record.eligibility.can_restore}
          onClick={() => {
            onAction("restore");
          }}
        >
          Khôi phục vận hành
        </Button>
        <Button
          disabled={disabled || !record.eligibility.can_withdraw}
          onClick={() => {
            onAction("withdraw");
          }}
        >
          Rút lại đồng ý
        </Button>
      </div>
      <p className="cv-muted">
        Gỡ khỏi danh sách giữ nguyên lịch sử. Khôi phục vận hành cần đồng ý và
        chính sách còn hiệu lực. Xóa dữ liệu riêng tư là thao tác riêng ở phạm
        vi triển khai sau.{" "}
        {record.eligibility.can_request_erasure
          ? "Hồ sơ đáp ứng điều kiện yêu cầu xóa theo chính sách hiện tại."
          : "Hồ sơ chưa đáp ứng điều kiện yêu cầu xóa theo chính sách hiện tại."}
      </p>
      <section aria-label="Nguồn và chính sách đã ghi nhận">
        <h3>Nguồn và phiên bản chính sách</h3>
        <p className="cv-muted">
          Nhân viên ghi nhận và chịu trách nhiệm về hiệu chỉnh. Nội dung chưa
          được xác minh độc lập.
        </p>
        <dl className="candidate-facts">
          {record.policy_pins.map((pin) => (
            <div key={pin.kind}>
              <dt>{policyLabels[pin.kind]}</dt>
              <dd>
                {pin.version}
                <br />
                Chủ sở hữu: {pin.owner_user_id} ({pin.owner_role})<br />
                Hết hạn: {pin.expires_at}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {duplicates && (
        <section aria-label="Rà soát hồ sơ có liên hệ trùng">
          <h3>Liên hệ có thể trùng</h3>
          <p className="cv-muted">
            Chỉ gợi ý hồ sơ được phép xem trong cơ quan hiện tại. Mỗi người vẫn
            là một hồ sơ riêng; không tự gộp danh tính.
          </p>
          {duplicates.items.length ? (
            <ul className="candidate-history">
              {duplicates.items.map((item) => (
                <li key={item.id}>
                  <strong>{item.display_name}</strong>
                  <p>
                    Trùng{" "}
                    {item.matched_fields
                      .map((field) =>
                        field === "email" ? "email" : "số điện thoại",
                      )
                      .join(", ")}
                  </p>
                  <Button
                    onClick={() => {
                      onSelect(item.id);
                    }}
                  >
                    Xem hồ sơ để rà soát
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p>Không có gợi ý trùng trong phạm vi được phép.</p>
          )}
        </section>
      )}
      {history && (
        <section aria-label="Lịch sử nguồn và hiệu chỉnh">
          <h3>Lịch sử nguồn và hiệu chỉnh</h3>
          <ol className="candidate-history">
            {history.items.map((item) => (
              <li key={item.revision}>
                <strong>
                  Phiên bản {item.revision}: {actionLabels[item.action]}
                </strong>
                <p>
                  Người ghi nhận: {item.actor_id}
                  <br />
                  Thời điểm: {item.observed_at}
                </p>
                <p>{item.reason}</p>
                <p>
                  Ghi nhận nguồn:{" "}
                  {item.record.source_description ?? "Không hiển thị"}
                </p>
                <p className="cv-muted">
                  Lời ghi nhận của nhân viên, chưa xác minh độc lập.
                </p>
              </li>
            ))}
          </ol>
          {history.next_after_revision !== null && (
            <Button onClick={onHistoryMore} disabled={disabled}>
              Lịch sử tiếp
            </Button>
          )}
        </section>
      )}
    </article>
  );
}
