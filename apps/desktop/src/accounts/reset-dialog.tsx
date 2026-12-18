import { useId, useState } from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import type { PendingAccount, StaffRecord } from "./commands";
import { AccountDialog } from "./dialog";
import {
  passwordProblem,
  resetWarnings,
  staffLabel,
  type PasswordLimits,
} from "./view";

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
      <p>
        Tài khoản: <strong>{label}</strong> ({base.login_name})
      </p>
      <form
        className="staff-account-form"
        aria-busy={pending}
        onSubmit={(event) => {
          event.preventDefault();
          // The button stays focusable while a reset is pending; pressing it does nothing.
          if (locked) return;
          const found = passwordProblem(password, repeat, limits);
          setProblem(found ?? "");
          if (!found) onSubmit();
        }}
      >
        <div>
          <label htmlFor={`${id}-password`}>Mật khẩu mới</label>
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
          <p id={`${id}-password-help`}>
            Từ {limits.password_min_characters} đến{" "}
            {limits.password_max_characters} ký tự theo chính sách hiện tại.
          </p>
        </div>
        <div>
          <label htmlFor={`${id}-repeat`}>Nhập lại mật khẩu mới</label>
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
          <p id={`${id}-repeat-error`} aria-live="polite">
            {mismatchShown ? "Hai mật khẩu chưa khớp." : ""}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          disabled={locked}
          aria-controls={`${id}-password ${id}-repeat`}
          aria-pressed={visible}
          onClick={() => {
            setVisible((value) => !value);
          }}
        >
          {visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
        </Button>
        {resetWarnings(base.role).map((text) => (
          <p key={text}>{text}</p>
        ))}
        {(problem || error) && <p role="alert">{problem || error}</p>}
        {command && (
          <div className="staff-account-notice" role="status">
            <strong>
              {pending
                ? "Đang chờ kết quả lưu"
                : "Chưa xác nhận kết quả thao tác"}
            </strong>
            <p>
              Chọn “Thử lại thao tác” để tiếp tục lần lưu đang chờ xác nhận.
            </p>
            <Button
              type="button"
              variant="outline"
              aria-disabled={pending}
              onClick={() => {
                if (!pending) onRetry();
              }}
            >
              {pending ? "Đang lưu…" : "Thử lại thao tác"}
            </Button>
          </div>
        )}
        <div className="staff-account-actions">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            Đóng
          </Button>
          <Button type="submit" aria-disabled={locked}>
            {pending ? "Đang lưu…" : "Đặt lại mật khẩu"}
          </Button>
        </div>
      </form>
    </AccountDialog>
  );
}
