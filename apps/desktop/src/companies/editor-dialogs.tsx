import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { DialogFooter } from "@cv/ui/components/ui/dialog";
import type {
  Company,
  CompanyFailure,
  CompanyOwner,
  CompanyPage,
} from "@cv/api-client/company";
import type { PendingCompanyCommand } from "./commands";
import { CompanyDialog, RestoreDialog } from "./dialog";
import { CompanyForm, type CompanyDraft } from "./form";

export type CompanyEditor = {
  kind: PendingCompanyCommand["kind"];
  base: Company | null;
};

/** Archive and restore act on the version shown: a newer one is read before confirming. */
function NewVersionNotice({
  pending,
  onReload,
}: {
  pending: boolean;
  onReload: () => void;
}) {
  return (
    <div
      role="status"
      className="space-y-2.5 rounded-[var(--radius)] border border-warning/40 bg-warning-soft/60 p-3.5 text-sm"
    >
      <p className="m-0 text-foreground">
        Công ty đã có phiên bản mới. Đọc lại trạng thái trước khi xác nhận.
      </p>
      <Button variant="outline" disabled={pending} onClick={onReload}>
        Đọc bản mới
      </Button>
    </div>
  );
}

export function CompanyEditorDialogs({
  editor,
  page,
  owners,
  ownerAfter,
  draft,
  setDraft,
  pending,
  uncertain,
  formError,
  conflict,
  onSubmit,
  onReapply,
  onClose,
  onReloadCompany,
  onReloadConflict,
  onReloadEditConflict,
  onMoreOwners,
}: {
  editor: CompanyEditor;
  page: CompanyPage;
  owners: CompanyOwner[];
  ownerAfter: string | null;
  draft: CompanyDraft;
  setDraft: (draft: CompanyDraft) => void;
  pending: boolean;
  uncertain: boolean;
  formError: CompanyFailure | null;
  conflict: Company | null;
  onSubmit: () => void;
  onReapply: () => void;
  onClose: () => void;
  onReloadCompany: () => void;
  onReloadConflict: () => void;
  onReloadEditConflict: () => void;
  onMoreOwners: () => void;
}) {
  if (editor.kind === "restore") {
    return (
      <RestoreDialog
        title="Khôi phục công ty"
        description={`Xác nhận khôi phục ${editor.base?.name ?? "công ty đã chọn"} ở phiên bản ${String(editor.base?.revision)}. Các vị trí liên quan giữ trạng thái riêng.`}
        onClose={onClose}
      >
        {pending && (
          <p role="status" className="text-sm text-muted-foreground">
            Đang chờ máy chủ xác nhận. Có thể đóng hộp thoại và tiếp tục thao
            tác sau.
          </p>
        )}
        {uncertain && (
          <p role="status" className="text-sm text-muted-foreground">
            Chưa xác nhận kết quả. Thử lại sẽ dùng đúng nội dung và khóa của lần
            gửi trước.
          </p>
        )}
        {formError && (
          <p
            role="alert"
            className="rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
          >
            {formError.message}
          </p>
        )}
        {formError && !conflict && (
          <div>
            <Button
              variant="outline"
              disabled={pending}
              onClick={onReloadCompany}
            >
              Tải lại công ty
            </Button>
          </div>
        )}
        {conflict && (
          <NewVersionNotice pending={pending} onReload={onReloadConflict} />
        )}
        {editor.base?.archived_at === null && (
          <p className="text-sm text-foreground">
            Công ty hiện đang hoạt động.
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Đóng
          </Button>
          <Button
            variant="default"
            disabled={pending || !!conflict || !editor.base?.archived_at}
            onClick={onSubmit}
          >
            {pending
              ? "Đang khôi phục…"
              : uncertain
                ? "Thử lại cùng thao tác"
                : "Xác nhận khôi phục công ty"}
          </Button>
        </DialogFooter>
      </RestoreDialog>
    );
  }

  return (
    <CompanyDialog
      pending={pending}
      title={
        editor.kind === "create"
          ? "Thêm công ty"
          : editor.kind === "edit"
            ? "Sửa công ty"
            : "Lưu trữ công ty"
      }
      onClose={onClose}
    >
      {editor.kind === "archive" ? (
        <div className="space-y-4">
          <p className="m-0 text-sm text-foreground">
            Lưu trữ {editor.base?.name}. Công ty sẽ rời danh sách đang hoạt
            động, lịch sử và liên kết được giữ lại.
          </p>
          <p className="m-0 text-sm text-muted-foreground">
            Thao tác bị từ chối nếu còn vị trí đang hoạt động.
          </p>
          {formError && (
            <UiStateNotice kind="error" title={formError.message} />
          )}
          {conflict && (
            <NewVersionNotice pending={pending} onReload={onReloadConflict} />
          )}
          {editor.base?.archived_at && (
            <p className="m-0 text-sm text-foreground">
              Công ty này đã được lưu trữ.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-4">
            <Button variant="outline" disabled={pending} onClick={onClose}>
              Đóng
            </Button>
            <Button
              disabled={pending || !!conflict || !!editor.base?.archived_at}
              variant="default"
              onClick={onSubmit}
            >
              {pending
                ? "Đang lưu trữ…"
                : uncertain
                  ? "Thử lại thao tác"
                  : "Lưu trữ"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <CompanyForm
            draft={draft}
            setDraft={setDraft}
            constraints={page.constraints}
            owners={owners}
            pending={pending}
            uncertain={uncertain}
            error={formError}
            conflict={conflict}
            editing={editor.kind === "edit"}
            onSubmit={onSubmit}
            onClose={onClose}
            onReload={onReloadEditConflict}
            onReapply={onReapply}
          />
          {ownerAfter && (
            <Button
              variant="outline"
              size="sm"
              disabled={
                pending || owners.length >= page.constraints.max_page_size
              }
              onClick={onMoreOwners}
            >
              Thêm nhân viên
            </Button>
          )}
        </div>
      )}
    </CompanyDialog>
  );
}
