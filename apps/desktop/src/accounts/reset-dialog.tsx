import { useId, useState } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import type { PasswordLimits } from "../companies/access";
import { AccessNotice } from "./access-notice";
import type { PendingAccount, StaffRecord } from "./commands";
import { AccountDialog } from "./dialog";
import { passwordProblem, resetWarnings, staffLabel } from "./view";

/** An administrator sets a new password for another account. The password lives in the
 * parent's state only while the dialog is open or its outcome is uncertain. */
export function ResetDialog({
  base,
  limits,
  password,
  repeat,
  onPassword,
  onRepeat,
  error,
  command,
  locked,
  blocked,
  stale,
  onSubmit,
  onRetry,
  onClose,
}: {
  base: StaffRecord;
  limits: PasswordLimits;
  password: string;
  repeat: string;
  onPassword: (value: string) => void;
  onRepeat: (value: string) => void;
  error: string;
  command: PendingAccount | null;
  locked: boolean;
  blocked: boolean;
  stale: boolean;
  onSubmit: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const [mismatchShown, setMismatchShown] = useState(false);
  const [problem, setProblem] = useState("");
  const pending = command?.active === true;
  const label = staffLabel(base);

  function checkMatch() {
    setMismatchShown(repeat !== "" && password !== repeat);
  }

  return (
    <AccountDialog title="Đặt lại mật khẩu" pending={pending} onClose={onClose}>
      <p className="m-0 text-sm text-muted-foreground">
        Tài khoản:{" "}
        <strong className="font-semibold text-foreground">{label}</strong> (
        {base.login_name})
      </p>
      <AccessNotice blocked={blocked} stale={stale} />
      <form
        className="space-y-4"
        aria-busy={pending}
        onSubmit={(event) => {
          event.preventDefault();
          // The button stays focusable while a reset is pending; pressing it does nothing.
          if (locked || blocked) return;
          const found = passwordProblem(password, repeat, limits);
          setProblem(found ?? "");
          if (!found) onSubmit();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-password`}>Mật khẩu mới</Label>
          <Input
            id={`${id}-password`}
            type={visible ? "text" : "password"}
            autoComplete="new-password"
            autoFocus
            required
            value={password}
            disabled={locked}
            aria-describedby={`${id}-password-help`}
            onChange={(event) => {
              onPassword(event.target.value);
              if (event.target.value === repeat) setMismatchShown(false);
            }}
            onBlur={() => {
              if (repeat !== "") checkMatch();
            }}
          />
          <p
            id={`${id}-password-help`}
            className="m-0 text-xs text-muted-foreground"
          >
            Từ {limits.password_min_characters} đến{" "}
            {limits.password_max_characters} ký tự theo chính sách hiện tại.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-repeat`}>Nhập lại mật khẩu mới</Label>
          <Input
            id={`${id}-repeat`}
            type={visible ? "text" : "password"}
            autoComplete="new-password"
            required
            value={repeat}
            disabled={locked}
            aria-invalid={mismatchShown}
            aria-describedby={`${id}-repeat-error`}
            onChange={(event) => {
              onRepeat(event.target.value);
              if (event.target.value === password) setMismatchShown(false);
            }}
            onBlur={checkMatch}
          />
          {/* Always in the page so the message is announced when it appears, only after
              the field is left, never while typing. */}
          <p
            id={`${id}-repeat-error`}
            aria-live="polite"
            className="m-0 min-h-[1rem] text-xs font-medium text-destructive"
          >
            {mismatchShown ? "Hai mật khẩu chưa khớp." : ""}
          </p>
        </div>

        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={locked}
            aria-controls={`${id}-password ${id}-repeat`}
            aria-pressed={visible}
            onClick={() => {
              setVisible((value) => !value);
            }}
          >
            {visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
          </Button>
        </div>

        <div className="space-y-1.5 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-3.5 text-sm leading-relaxed text-foreground">
          {resetWarnings(base.role).map((text) => (
            <p key={text} className="m-0">
              {text}
            </p>
          ))}
        </div>

        {(problem || error) && (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
          >
            {problem || error}
          </p>
        )}

        {command && (
          <div
            role="status"
            className="space-y-2.5 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-3.5 text-sm"
          >
            <strong className="block font-semibold text-foreground">
              {pending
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
                size="sm"
                disabled={blocked}
                aria-disabled={pending || blocked}
                onClick={() => {
                  if (!pending && !blocked) onRetry();
                }}
              >
                {pending ? "Đang lưu…" : "Thử lại thao tác"}
              </Button>
            </div>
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
            disabled={blocked}
            aria-disabled={locked || blocked}
          >
            {pending ? "Đang lưu…" : "Đặt lại mật khẩu"}
          </Button>
        </div>
      </form>
    </AccountDialog>
  );
}
