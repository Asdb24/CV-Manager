import { Button, StateNotice } from "@cv/ui";
import { useEffect, useRef } from "react";
import type {
  Candidate,
  CandidateDuplicates,
  CandidateHistory,
} from "./client";
import { policyLabels, sourceLabels } from "./form";
import {
  candidateHistoryReason,
  formatTimestamp,
  policyOwnerRoleLabel,
} from "../format";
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
  restore: "Đưa lại vào danh sách",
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
              <dd>
                <time dateTime={record.consent_expires_at}>
                  {formatTimestamp(record.consent_expires_at)}
                </time>
              </dd>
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
          <Button disabled aria-describedby="candidate-evaluation-unavailable">
            Mở bản đánh giá
          </Button>
          <p className="cv-muted" id="candidate-evaluation-unavailable">
            Chức năng đánh giá theo vị trí chưa khả dụng trong phiên bản này.
          </p>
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
          Sửa hồ sơ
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
          Đưa lại vào danh sách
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
        Gỡ khỏi danh sách vẫn giữ lịch sử. Đưa lại vào danh sách cần đồng ý và
        chính sách còn hiệu lực. Chức năng xóa dữ liệu riêng tư chưa khả dụng.{" "}
        {record.eligibility.can_request_erasure
          ? "Hồ sơ đáp ứng điều kiện yêu cầu xóa theo chính sách hiện tại."
          : "Hồ sơ chưa đáp ứng điều kiện yêu cầu xóa theo chính sách hiện tại."}
      </p>
      <details className="record-technical-details">
        <summary>Thông tin kỹ thuật của hồ sơ</summary>
        <p>Mã hồ sơ: {record.id}</p>
        <p>Thời hạn đồng ý gốc: {record.consent_expires_at}</p>
      </details>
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
                Vai trò phụ trách: {policyOwnerRoleLabel(pin.owner_role)}
                <br />
                Hết hạn:{" "}
                <time dateTime={pin.expires_at}>
                  {formatTimestamp(pin.expires_at)}
                </time>
                <details className="record-technical-details">
                  <summary>Thông tin phiên bản và chủ sở hữu</summary>
                  <p>Phiên bản: {pin.version}</p>
                  <p>Chưa có tên hiển thị của chủ sở hữu.</p>
                  <p>Mã chủ sở hữu: {pin.owner_user_id}</p>
                  <p>Mã vai trò: {pin.owner_role}</p>
                  <p>Thời hạn gốc: {pin.expires_at}</p>
                </details>
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {duplicates && (
        <section aria-label="Rà soát hồ sơ có liên hệ trùng">
          <h3>Liên hệ có thể trùng</h3>
          <p className="cv-muted">
            Chỉ hiển thị hồ sơ bạn được phép xem trong cơ quan hiện tại. Kiểm
            tra từng hồ sơ; hệ thống không tự gộp ứng viên.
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
                    aria-label={`Xem hồ sơ để rà soát: ${item.display_name}`}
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
                  Thời điểm:{" "}
                  <time dateTime={item.observed_at}>
                    {formatTimestamp(item.observed_at)}
                  </time>
                </p>
                <details className="record-technical-details">
                  <summary>Thông tin người ghi nhận</summary>
                  <p>Chưa có tên hiển thị của người ghi nhận.</p>
                  <p>Mã người ghi nhận: {item.actor_id}</p>
                  <p>Thời điểm gốc: {item.observed_at}</p>
                  {item.action === "create" &&
                    item.reason === "staff_entry" && (
                      <p>Mã ghi nhận gốc: {item.reason}</p>
                    )}
                </details>
                <p>{candidateHistoryReason(item.action, item.reason)}</p>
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
              Xem thêm lịch sử
            </Button>
          )}
        </section>
      )}
    </article>
  );
}
