import { useId } from "react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import type {
  Company,
  CompanyOwner,
  CompanyPage,
  CompanyFailure,
} from "@cv/api-client/company";

const NONE_OWNER = "__none__";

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
  const idPrefix = useId();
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
  const ownerId = `${idPrefix}-recruiter_owner_id`;
  const ownerError =
    error?.field === "recruiter_owner_id" ? error.message : null;
  const defaultOwnerLabel = editing
    ? "Giữ người phụ trách hiện tại"
    : "Dùng người tạo công ty";

  return (
    <form
      aria-label="Thông tin công ty"
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="company-form-fields grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        {fields.map((field) => {
          const inputId = `${idPrefix}-${field.key}`;
          const errorId = `${inputId}-error`;
          const fieldError = error?.field === field.key ? error.message : null;
          return (
            <div
              key={field.key}
              className={
                field.key === "name"
                  ? "flex min-w-0 flex-col gap-1.5 sm:col-span-2"
                  : "flex min-w-0 flex-col gap-1.5"
              }
            >
              <Label htmlFor={inputId}>
                {field.label}
                {field.key === "name" && (
                  <span aria-hidden="true" className="text-destructive">
                    *
                  </span>
                )}
              </Label>
              <Input
                id={inputId}
                aria-label={field.label}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? errorId : undefined}
                value={draft[field.key]}
                maxLength={field.bound}
                required={field.key === "name"}
                disabled={pending || uncertain}
                onChange={(event) => {
                  setDraft({ ...draft, [field.key]: event.target.value });
                }}
              />
              {fieldError && (
                <p
                  id={errorId}
                  role="alert"
                  className="m-0 text-sm font-medium leading-snug text-destructive"
                >
                  {fieldError}
                </p>
              )}
            </div>
          );
        })}
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor={ownerId}>Nhân viên phụ trách</Label>
          <Select
            value={draft.recruiter_owner_id || NONE_OWNER}
            disabled={pending || uncertain}
            onValueChange={(value) => {
              setDraft({
                ...draft,
                recruiter_owner_id: value === NONE_OWNER ? "" : value,
              });
            }}
          >
            <SelectTrigger
              id={ownerId}
              aria-label="Nhân viên phụ trách"
              aria-invalid={ownerError ? true : undefined}
              aria-describedby={ownerError ? `${ownerId}-error` : undefined}
              className="aria-invalid:border-destructive"
            >
              <SelectValue placeholder={defaultOwnerLabel} />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              <SelectItem value={NONE_OWNER}>{defaultOwnerLabel}</SelectItem>
              {draft.recruiter_owner_id &&
                !owners.some(
                  (owner) => owner.id === draft.recruiter_owner_id,
                ) && (
                  <SelectItem value={draft.recruiter_owner_id}>
                    Người phụ trách đã ghi nhận
                  </SelectItem>
                )}
              {owners.map((owner) => (
                <SelectItem key={owner.id} value={owner.id}>
                  {owner.login_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {ownerError && (
            <p
              id={`${ownerId}-error`}
              role="alert"
              className="m-0 text-sm font-medium leading-snug text-destructive"
            >
              {ownerError}
            </p>
          )}
        </div>
      </div>
      {error && (
        <UiStateNotice
          kind={conflict ? "conflict" : "error"}
          title={error.message}
        />
      )}
      {uncertain && (
        <UiStateNotice kind="info" title="Chưa xác nhận kết quả lưu">
          Chọn “Thử lại thao tác” để tiếp tục lần lưu đang chờ xác nhận.
        </UiStateNotice>
      )}
      {conflict && (
        <section
          className="company-conflict space-y-3 rounded-[var(--radius-card)] border border-warning/40 bg-warning-soft/50 p-4"
          aria-label="So sánh thay đổi"
        >
          <h3 className="m-0 text-sm font-semibold text-foreground">
            Có bản cập nhật mới
          </h3>
          <p className="m-0 text-sm text-muted-foreground">
            Kiểm tra bản mới bên dưới. “Tải lại bản mới” bỏ nội dung bạn đang
            sửa; “Áp dụng bản sửa của tôi” ghi đè bản mới bằng toàn bộ nội dung
            trong biểu mẫu.
          </p>
          <dl className="m-0 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="rounded-[var(--radius)] border border-border bg-card p-2.5">
              <dt className="text-xs font-semibold text-muted-foreground">
                Tên mới
              </dt>
              <dd className="m-0 mt-0.5 text-sm font-medium break-words text-foreground">
                {conflict.name}
              </dd>
            </div>
            <div className="rounded-[var(--radius)] border border-border bg-card p-2.5">
              <dt className="text-xs font-semibold text-muted-foreground">
                Địa điểm mới
              </dt>
              <dd className="m-0 mt-0.5 text-sm font-medium break-words text-foreground">
                {conflict.office_location ?? "Chưa có"}
              </dd>
            </div>
            <div className="rounded-[var(--radius)] border border-border bg-card p-2.5">
              <dt className="text-xs font-semibold text-muted-foreground">
                Người phụ trách mới
              </dt>
              <dd className="m-0 mt-0.5 text-sm font-medium break-words text-foreground">
                {owners.find(
                  (owner) => owner.id === conflict.recruiter_owner_id,
                )?.login_name ?? "Người phụ trách đã ghi nhận"}
              </dd>
            </div>
            <div className="rounded-[var(--radius)] border border-border bg-card p-2.5">
              <dt className="text-xs font-semibold text-muted-foreground">
                Email mới
              </dt>
              <dd
                className={
                  conflict.contact_email
                    ? "m-0 mt-0.5 font-mono text-sm break-words text-foreground"
                    : "m-0 mt-0.5 text-sm break-words text-muted-foreground"
                }
              >
                {conflict.contact_email ?? "Chưa có"}
              </dd>
            </div>
            <div className="rounded-[var(--radius)] border border-border bg-card p-2.5">
              <dt className="text-xs font-semibold text-muted-foreground">
                Điện thoại mới
              </dt>
              <dd
                className={
                  conflict.contact_phone
                    ? "m-0 mt-0.5 font-mono text-sm tabular-nums break-words text-foreground"
                    : "m-0 mt-0.5 text-sm break-words text-muted-foreground"
                }
              >
                {conflict.contact_phone ?? "Chưa có"}
              </dd>
            </div>
            <div className="rounded-[var(--radius)] border border-border bg-card p-2.5">
              <dt className="text-xs font-semibold text-muted-foreground">
                Phiên bản mới
              </dt>
              <dd className="m-0 mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                {conflict.revision}
              </dd>
            </div>
          </dl>
          <div className="company-actions flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onReload}
            >
              Tải lại bản mới
            </Button>
            <Button
              type="button"
              variant="default"
              disabled={pending}
              onClick={onReapply}
            >
              Áp dụng bản sửa của tôi
            </Button>
          </div>
        </section>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-4">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={pending}
        >
          Đóng
        </Button>
        <Button
          type="submit"
          variant="default"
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
