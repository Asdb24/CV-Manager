import { useId } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { staffRoleLabel } from "../format";
import { AccessNotice } from "./access-notice";
import type {
  Editor,
  PendingAccount,
  StaffAccess,
  StaffRecord,
} from "./commands";
import { AccountDialog } from "./dialog";
import { displayNameDraft, staffRefusalText } from "./view";

export type FormEditor = Extract<Editor, { kind: "create" | "edit" }>;

/** The sentence for a refusal no specific rule words. */
export function generalRefusal(status: number): string {
  return status === 401
    ? "Phiên đăng nhập không còn hiệu lực. Đăng nhập lại để tiếp tục."
    : status === 403
      ? "Bạn chưa có quyền thực hiện thay đổi này. Kiểm tra lại quyền hoặc liên hệ quản trị viên."
      : status === 429
        ? "Tạm thời chưa thể lưu. Chờ một lúc rồi thử lại."
        : "Chưa lưu được thay đổi. Tải lại danh sách rồi thử lại.";
}

export function validAccess(value: StaffAccess): boolean {
  const c = value.constraints;
  return (
    [
      c.password_min_characters,
      c.password_max_characters,
      c.login_min_characters,
      c.login_max_characters,
      c.page_size,
      c.staff_limit,
    ].every((n) => Number.isSafeInteger(n) && n > 0) &&
    c.password_min_characters <= c.password_max_characters &&
    c.login_min_characters <= c.login_max_characters &&
    !!c.login_pattern &&
    new Set(value.permissions).size === value.permissions.length &&
    new Set(value.assignable_roles.map((r) => r.value)).size ===
      value.assignable_roles.length
  );
}

export function saveRefusalMessage(
  done: FormEditor,
  status: number,
  code: string | null,
): string {
  return (
    staffRefusalText(status, code, "save") ??
    (code === "REVISION_CONFLICT"
      ? done.kind === "edit"
        ? "Tài khoản đã thay đổi. Tải lại danh sách và chọn “Dùng phiên bản hiện tại” trước khi lưu."
        : "Chưa tạo được tài khoản do dữ liệu đã thay đổi. Đóng biểu mẫu, tải lại danh sách rồi thử thêm lại."
      : status === 401
        ? "Phiên đăng nhập không còn hiệu lực. Đăng nhập lại trước khi lưu tài khoản."
        : status === 403
          ? "Bạn chưa có quyền thực hiện thay đổi này. Kiểm tra lại quyền hoặc liên hệ quản trị viên."
          : code === "STAFF_LIMIT"
            ? "Đã đạt số tài khoản tối đa của cơ quan (tính cả tài khoản đã ngừng hoạt động; ứng dụng không xóa tài khoản). Bạn có thể dùng lại một tài khoản đã ngừng bằng cách đổi tên hiển thị, đặt lại mật khẩu và kích hoạt lại."
            : code === "CONFLICT" && done.kind === "create"
              ? "Tên đăng nhập đã được dùng. Chọn tên đăng nhập khác."
              : status === 409
                ? "Chưa lưu được tài khoản. Tải lại danh sách rồi kiểm tra vai trò và trạng thái trước khi thử lại."
                : status === 429
                  ? "Tạm thời chưa thể lưu tài khoản. Chờ một lúc rồi thử lại."
                  : "Chưa lưu được tài khoản. Kiểm tra các trường trong biểu mẫu rồi thử lại.")
  );
}

export function validateAccountForm(
  editor: FormEditor,
  access: StaffAccess,
  password: string,
  confirmedDisable: boolean,
): { formError: string; nameProblem?: string | undefined } | null {
  if (
    !editor.role ||
    !access.assignable_roles.some((choice) => choice.value === editor.role)
  ) {
    return { formError: "Chọn một vai trò trong danh sách." };
  }
  const name = displayNameDraft(editor.displayName);
  if (name.problem) {
    return { formError: name.problem, nameProblem: name.problem };
  }
  if (editor.kind === "create") {
    const c = access.constraints;
    let loginMatches = false;
    try {
      loginMatches = new RegExp(c.login_pattern, "u").test(editor.login);
    } catch {
      return {
        formError:
          "Chưa kiểm tra được tên đăng nhập. Đóng biểu mẫu, tải lại danh sách rồi thử lại. Nếu vẫn lỗi, liên hệ quản trị viên.",
      };
    }
    if (
      editor.login.length < c.login_min_characters ||
      editor.login.length > c.login_max_characters ||
      !loginMatches
    ) {
      return {
        formError: `Tên đăng nhập cần từ ${String(c.login_min_characters)} đến ${String(c.login_max_characters)} ký tự và đúng định dạng do công ty dịch vụ tuyển dụng quy định.`,
      };
    }
    const count = Array.from(password).length;
    if (
      !password.isWellFormed() ||
      count < c.password_min_characters ||
      count > c.password_max_characters
    ) {
      return {
        formError: `Mật khẩu cần từ ${String(c.password_min_characters)} đến ${String(c.password_max_characters)} ký tự hợp lệ.`,
      };
    }
  } else if (!editor.active && editor.base.active && !confirmedDisable) {
    return { formError: "Xác nhận vô hiệu hóa tài khoản trước khi lưu." };
  }
  return null;
}

export function AccountEditorDialog({
  editor,
  access,
  own,
  locked,
  blocked,
  stale,
  password,
  visible,
  nameProblem,
  formError,
  conflict,
  confirmedDisable,
  command,
  reading,
  error,
  more,
  latest,
  onEditorChange,
  onPasswordChange,
  onToggleVisible,
  onNameProblemChange,
  onConfirmedDisableChange,
  onSubmit,
  onRetryCommand,
  onReloadList,
  onLoadMore,
  onUseLatest,
  onClose,
}: {
  editor: FormEditor;
  access: StaffAccess;
  own: boolean;
  locked: boolean;
  blocked: boolean;
  stale: boolean;
  password: string;
  visible: boolean;
  nameProblem: string;
  formError: string;
  conflict: boolean;
  confirmedDisable: boolean;
  command: PendingAccount | null;
  reading: boolean;
  error: string;
  more: boolean;
  latest: StaffRecord | undefined;
  onEditorChange: (next: FormEditor) => void;
  onPasswordChange: (value: string) => void;
  onToggleVisible: () => void;
  onNameProblemChange: (value: string) => void;
  onConfirmedDisableChange: (checked: boolean) => void;
  onSubmit: () => void;
  onRetryCommand: () => void;
  onReloadList: () => void;
  onLoadMore: () => void;
  onUseLatest: (latest: StaffRecord) => void;
  onClose: () => void;
}) {
  const id = useId();
  const pending = command?.active === true;

  return (
    <AccountDialog
      title={
        editor.kind === "create"
          ? "Thêm tài khoản nhân viên"
          : "Chỉnh sửa tài khoản"
      }
      pending={pending}
      onClose={onClose}
    >
      {editor.kind === "edit" && (
        <p className="m-0 text-sm text-muted-foreground">
          Tài khoản:{" "}
          <strong className="font-semibold text-foreground">
            {editor.base.login_name}
          </strong>
        </p>
      )}
      <AccessNotice blocked={blocked} stale={stale} />
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked) onSubmit();
        }}
        aria-busy={pending}
      >
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-login`}>Tên đăng nhập</Label>
          <Input
            id={`${id}-login`}
            autoFocus
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            minLength={access.constraints.login_min_characters}
            maxLength={access.constraints.login_max_characters}
            pattern={access.constraints.login_pattern}
            value={
              editor.kind === "create" ? editor.login : editor.base.login_name
            }
            readOnly={editor.kind === "edit"}
            disabled={locked}
            aria-describedby={`${id}-login-help`}
            onChange={(event) => {
              if (editor.kind === "create") {
                onEditorChange({ ...editor, login: event.target.value });
              }
            }}
          />
          <p
            id={`${id}-login-help`}
            className="m-0 text-xs text-muted-foreground"
          >
            {editor.kind === "create"
              ? `Từ ${String(access.constraints.login_min_characters)} đến ${String(access.constraints.login_max_characters)} ký tự, theo định dạng tên đăng nhập của công ty dịch vụ tuyển dụng.`
              : "Tên đăng nhập không thể thay đổi."}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-display`}>Tên hiển thị (không bắt buộc)</Label>
          <Input
            id={`${id}-display`}
            autoComplete="off"
            value={editor.displayName}
            disabled={locked}
            aria-invalid={nameProblem !== ""}
            aria-describedby={`${id}-display-help ${id}-display-error`}
            onChange={(event) => {
              onEditorChange({ ...editor, displayName: event.target.value });
              if (
                nameProblem &&
                !displayNameDraft(event.target.value).problem
              ) {
                onNameProblemChange("");
              }
            }}
            onBlur={() => {
              onNameProblemChange(
                displayNameDraft(editor.displayName).problem ?? "",
              );
            }}
          />
          <p
            id={`${id}-display-help`}
            className="m-0 text-xs text-muted-foreground"
          >
            Tối đa 80 ký tự. Hiện trên nút tài khoản, mục Cài đặt, quản lý tài
            khoản và hộp thoại Nhắn cho nhân viên; các mục khác vẫn hiện tên
            đăng nhập. Để trống thì hiện tên đăng nhập.
          </p>
          {/* Always in the page: the problem is announced when the field is left,
              never while typing. */}
          <p
            id={`${id}-display-error`}
            aria-live="polite"
            className="m-0 min-h-[1rem] text-xs font-medium text-destructive"
          >
            {nameProblem}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-role`}>Vai trò</Label>
          <Select
            required
            value={editor.role}
            disabled={locked || own}
            onValueChange={(value) => {
              const role = access.assignable_roles.find(
                (choice) => choice.value === value,
              )?.value;
              onEditorChange({ ...editor, role: role ?? "" });
            }}
          >
            <SelectTrigger
              id={`${id}-role`}
              disabled={locked || own}
              aria-describedby={own ? `${id}-own-help` : undefined}
            >
              <SelectValue placeholder="Chọn vai trò" />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              {access.assignable_roles.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {staffRoleLabel(choice.value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {editor.kind === "create" ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-password`}>Mật khẩu ban đầu</Label>
            <Input
              id={`${id}-password`}
              type={visible ? "text" : "password"}
              autoComplete="new-password"
              required
              aria-describedby={`${id}-password-help`}
              value={password}
              disabled={locked}
              onChange={(event) => {
                onPasswordChange(event.target.value);
              }}
            />
            <p
              id={`${id}-password-help`}
              className="m-0 text-xs text-muted-foreground"
            >
              Từ {access.constraints.password_min_characters} đến{" "}
              {access.constraints.password_max_characters} ký tự theo chính sách
              hiện tại.
            </p>
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={locked}
                aria-controls={`${id}-password`}
                aria-pressed={visible}
                onClick={onToggleVisible}
              >
                {visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <Checkbox
                id={`${id}-active`}
                checked={editor.active}
                disabled={locked || own}
                onCheckedChange={(checked) => {
                  onEditorChange({ ...editor, active: checked === true });
                  onConfirmedDisableChange(false);
                }}
              />
              <Label
                htmlFor={`${id}-active`}
                className="cursor-pointer font-medium"
              >
                Tài khoản hoạt động
              </Label>
            </div>

            {!editor.active && editor.base.active && (
              <div className="flex items-center gap-3 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-3">
                <Checkbox
                  id={`${id}-confirm-disable`}
                  checked={confirmedDisable}
                  disabled={locked}
                  onCheckedChange={(checked) => {
                    onConfirmedDisableChange(checked === true);
                  }}
                />
                <Label
                  htmlFor={`${id}-confirm-disable`}
                  className="cursor-pointer font-medium"
                >
                  Xác nhận vô hiệu hóa tài khoản này
                </Label>
              </div>
            )}

            {own && (
              <p
                id={`${id}-own-help`}
                className="m-0 text-xs font-medium text-muted-foreground"
              >
                Bạn chỉ đổi được tên hiển thị của chính mình.
              </p>
            )}

            <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
              <p className="m-0">
                Đổi vai trò hoặc trạng thái sẽ đóng mọi phiên của người này; đổi
                tên hiển thị thì không.
              </p>
              <p className="m-0">
                Đang sửa phiên bản {editor.base.revision}. Quyền quản lý được
                kiểm tra lại khi lưu.
              </p>
            </div>
          </div>
        )}

        {formError && (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
          >
            {formError}
          </p>
        )}

        {command && (
          <div
            role="status"
            className="space-y-2.5 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-3.5 text-sm"
          >
            <strong className="block font-semibold text-foreground">
              {command.active
                ? "Đang chờ kết quả lưu"
                : "Chưa xác nhận kết quả thao tác"}
            </strong>
            <p className="m-0 text-muted-foreground">
              Chọn “Thử lại thao tác” để tiếp tục lần lưu đang chờ xác nhận.
            </p>
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={blocked}
                aria-disabled={command.active || blocked}
                onClick={() => {
                  if (!command.active && !blocked) onRetryCommand();
                }}
              >
                {command.active ? "Đang lưu…" : "Thử lại thao tác"}
              </Button>
            </div>
          </div>
        )}

        {conflict && (
          <div className="space-y-3 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-3.5 text-sm">
            <p className="m-0 text-foreground">
              Bản nháp được giữ lại. Tải lại danh sách để tìm phiên bản hiện
              tại; tải thêm nếu tài khoản nằm ở trang sau.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={reading || blocked}
                onClick={onReloadList}
              >
                Tải lại danh sách
              </Button>
              {editor.kind === "edit" && !latest && more && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={reading || blocked}
                  onClick={onLoadMore}
                >
                  Tải thêm để tìm tài khoản này
                </Button>
              )}
              {editor.kind === "edit" &&
                latest &&
                latest.revision !== editor.base.revision && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      onUseLatest(latest);
                    }}
                  >
                    Dùng phiên bản hiện tại
                  </Button>
                )}
            </div>
            {reading && (
              <p role="status" className="m-0 text-xs text-muted-foreground">
                Đang tải danh sách tài khoản…
              </p>
            )}
            {error && (
              <p
                role="alert"
                className="m-0 text-xs font-medium text-destructive"
              >
                {error}
              </p>
            )}
            {editor.kind === "edit" &&
              !latest &&
              !more &&
              !reading &&
              !error && (
                <p role="status" className="m-0 text-xs text-muted-foreground">
                  Chưa tìm thấy tài khoản trong danh sách hiện tại. Giữ bản nháp
                  và kiểm tra lại quyền hoặc tải lại danh sách.
                </p>
              )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            Đóng
          </Button>
          <Button
            type="submit"
            disabled={conflict || !editor.role || blocked}
            aria-disabled={locked || blocked}
          >
            {command?.active ? "Đang lưu…" : "Lưu tài khoản"}
          </Button>
        </div>
      </form>
    </AccountDialog>
  );
}
