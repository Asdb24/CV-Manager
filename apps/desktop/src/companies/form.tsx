import { Button, Field, Input, Select, StateNotice } from "@cv/ui";
import type {
  Company,
  CompanyOwner,
  CompanyPage,
  CompanyFailure,
} from "@cv/api-client/company";

export type CompanyDraft = {
  name: string;
  office_location: string;
  contact_email: string;
  contact_phone: string;
  recruiter_owner_id: string;
};
export function draftOf(company: Company | null): CompanyDraft {
  return {
    name: company?.name ?? "",
    office_location: company?.office_location ?? "",
    contact_email: company?.contact_email ?? "",
    contact_phone: company?.contact_phone ?? "",
    recruiter_owner_id: company?.recruiter_owner_id ?? "",
  };
}
export function CompanyForm({
  draft,
  setDraft,
  constraints,
  owners,
  pending,
  uncertain,
  error,
  conflict,
  editing,
  onSubmit,
  onClose,
  onReload,
  onReapply,
}: {
  draft: CompanyDraft;
  setDraft: (draft: CompanyDraft) => void;
  constraints: CompanyPage["constraints"];
  owners: CompanyOwner[];
  pending: boolean;
  uncertain: boolean;
  error: CompanyFailure | null;
  conflict: Company | null;
  editing: boolean;
  onSubmit: () => void;
  onClose: () => void;
  onReload: () => void;
  onReapply: () => void;
}) {
  const fields = [
    { key: "name", label: "Tên công ty", bound: constraints.name_characters },
    {
      key: "office_location",
      label: "Văn phòng / địa điểm",
      bound: constraints.location_characters,
    },
    {
      key: "contact_email",
      label: "Email liên hệ",
      bound: constraints.email_characters,
    },
    {
      key: "contact_phone",
      label: "Điện thoại liên hệ",
      bound: constraints.phone_characters,
    },
  ] as const;
  return (
    <form
      aria-label="Thông tin công ty"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="company-form-fields">
        {fields.map((field) => (
          <Field
            key={field.key}
            className="cv-field"
            label={field.label}
            required={field.key === "name"}
            validationState={error?.field === field.key ? "error" : "none"}
            validationMessage={
              error?.field === field.key ? error.message : null
            }
          >
            <Input
              aria-label={field.label}
              value={draft[field.key]}
              maxLength={field.bound}
              required={field.key === "name"}
              disabled={pending || uncertain}
              onChange={(_, data) => {
                setDraft({ ...draft, [field.key]: data.value });
              }}
            />
          </Field>
        ))}
        <Field
          label="Nhân viên phụ trách"
          className="cv-field"
          validationState={
            error?.field === "recruiter_owner_id" ? "error" : "none"
          }
          validationMessage={
            error?.field === "recruiter_owner_id" ? error.message : null
          }
        >
          <Select
            aria-label="Nhân viên phụ trách"
            value={draft.recruiter_owner_id}
            disabled={pending || uncertain}
            onChange={(_, data) => {
              setDraft({ ...draft, recruiter_owner_id: data.value });
            }}
          >
            <option value="">
              {editing
                ? "Giữ người phụ trách hiện tại"
                : "Dùng người tạo công ty"}
            </option>
            {draft.recruiter_owner_id &&
              !owners.some(
                (owner) => owner.id === draft.recruiter_owner_id,
              ) && (
                <option value={draft.recruiter_owner_id}>
                  Người phụ trách đã ghi nhận
                </option>
              )}
            {owners.map((owner) => (
              <option key={owner.id} value={owner.id}>
                {owner.login_name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {error && (
        <StateNotice
          kind={conflict ? "conflict" : "error"}
          title={error.message}
        />
      )}
      {uncertain && (
        <StateNotice kind="info" title="Chưa xác nhận kết quả lưu">
          Chọn “Thử lại thao tác” để tiếp tục lần lưu đang chờ xác nhận.
        </StateNotice>
      )}
      {conflict && (
        <section className="company-conflict" aria-label="So sánh thay đổi">
          <h3>Có bản cập nhật mới</h3>
          <p>
            Kiểm tra bản mới bên dưới. “Tải lại bản mới” bỏ nội dung bạn đang
            sửa; “Áp dụng bản sửa của tôi” ghi đè bản mới bằng toàn bộ nội dung
            trong biểu mẫu.
          </p>
          <dl>
            <div>
              <dt>Tên mới</dt>
              <dd>{conflict.name}</dd>
            </div>
            <div>
              <dt>Địa điểm mới</dt>
              <dd>{conflict.office_location ?? "Chưa có"}</dd>
            </div>
            <div>
              <dt>Người phụ trách mới</dt>
              <dd>
                {owners.find(
                  (owner) => owner.id === conflict.recruiter_owner_id,
                )?.login_name ?? "Người phụ trách đã ghi nhận"}
              </dd>
            </div>
            <div>
              <dt>Email mới</dt>
              <dd>{conflict.contact_email ?? "Chưa có"}</dd>
            </div>
            <div>
              <dt>Điện thoại mới</dt>
              <dd>{conflict.contact_phone ?? "Chưa có"}</dd>
            </div>
            <div>
              <dt>Phiên bản mới</dt>
              <dd>{conflict.revision}</dd>
            </div>
          </dl>
          <div className="company-actions">
            <Button type="button" disabled={pending} onClick={onReload}>
              Tải lại bản mới
            </Button>
            <Button type="button" disabled={pending} onClick={onReapply}>
              Áp dụng bản sửa của tôi
            </Button>
          </div>
        </section>
      )}
      <div className="cv-dialog-actions">
        <Button type="button" onClick={onClose} disabled={pending}>
          Đóng
        </Button>
        <Button
          type="submit"
          appearance="primary"
          disabled={pending || !!conflict || !draft.name.trim()}
        >
          {pending
            ? "Đang lưu…"
            : uncertain
              ? "Thử lại thao tác"
              : "Lưu công ty"}
        </Button>
      </div>
    </form>
  );
}
