import { useEffect, useId, useRef, useState } from "react";
import { IconShieldCheck } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import { BrandMark } from "@cv/ui/reference/BrandAssets";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import { AccountDialog } from "./dialog";
import { authorityScope } from "./commands";
import {
  DEFAULT_PASSWORD_LIMITS,
  PASSWORD_CHANGE_PROMPT,
  passwordChangeProblem,
  submitPasswordChange,
} from "./password-change";
import type { PasswordLimits } from "./view";
import "./style.css";

type BaseProps = {
  session: MemorySessionState;
  limits?: PasswordLimits;
  onCompleted: () => void;
};
type FieldsProps = BaseProps & {
  cancelLabel: string;
  onCancel: () => void;
  onPendingChange?: (value: boolean) => void;
};
const EMPTY = { current: "", next: "", repeat: "" };
const retryKeys = new WeakMap<
  MemorySessionState,
  { scope: string; key: string }
>();

function readRetryKey(session: MemorySessionState): string | null {
  const scope = authorityScope(session);
  const saved = retryKeys.get(session);
  if (!scope || !saved || saved.scope !== scope) {
    retryKeys.delete(session);
    return null;
  }
  return saved.key;
}

function PasswordChangeFields({
  session,
  limits = DEFAULT_PASSWORD_LIMITS,
  onCompleted,
  cancelLabel,
  onCancel,
  onPendingChange,
}: FieldsProps) {
  const id = useId();
  const mountedRef = useRef(false);
  const inFlightRef = useRef(false);
  const currentInputRef = useRef<HTMLInputElement | null>(null);
  const restoreFocusRef = useRef(false);
  const [vals, setVals] = useState(EMPTY);
  const [visible, setVisible] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!pending && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      currentInputRef.current?.focus();
    }
  }, [pending]);
  const setBusy = (value: boolean) => {
    setPending(value);
    onPendingChange?.(value);
  };
  const errorId = `${id}-error`;
  const described = (base?: string) =>
    error ? (base ? `${base} ${errorId}` : errorId) : base;
  const setField = (key: keyof typeof EMPTY, value: string) => {
    const updated = { ...vals, [key]: value };
    setVals(updated);
    if (key !== "current" && updated.next === updated.repeat)
      setMismatch(false);
  };
  const checkMatch = () => {
    setMismatch(vals.repeat !== "" && vals.next !== vals.repeat);
  };
  const field = (
    key: keyof typeof EMPTY,
    autoComplete: string,
    extra?: { autoFocus?: boolean; help?: string; invalid?: boolean },
  ) => ({
    id: `${id}-${key}`,
    type: visible ? "text" : "password",
    autoComplete,
    autoFocus: extra?.autoFocus,
    required: true,
    disabled: pending,
    value: vals[key],
    "aria-invalid": extra?.invalid,
    "aria-describedby": described(extra?.help),
    onChange: (e: { target: { value: string } }) => {
      setField(key, e.target.value);
    },
    onBlur: key === "current" ? undefined : checkMatch,
  });

  return (
    <form
      className="staff-account-form"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending || inFlightRef.current) return;
        const { current, next, repeat } = vals;
        const problem = passwordChangeProblem(current, next, repeat, limits);
        if (problem) {
          setError(problem);
          return;
        }
        const ticket = session.ticket();
        const scope = authorityScope(session);
        const savedKey = readRetryKey(session);
        const retained = savedKey !== null;
        const key = savedKey ?? crypto.randomUUID();
        inFlightRef.current = true;
        setVals(EMPTY);
        setVisible(false);
        setMismatch(false);
        setError("");
        setBusy(true);
        void submitPasswordChange(session, current, next, key, retained).then(
          (outcome) => {
            inFlightRef.current = false;
            if (session.isCurrent(ticket)) {
              if (
                outcome.kind === "uncertain" &&
                scope &&
                scope === authorityScope(session)
              ) {
                retryKeys.set(session, { scope, key });
              } else {
                retryKeys.delete(session);
              }
            }
            if (outcome.kind === "changed") {
              if (mountedRef.current) setBusy(false);
              onCompleted();
              return;
            }
            if (!mountedRef.current) return;
            restoreFocusRef.current = true;
            setBusy(false);
            setError(outcome.message);
          },
        );
      }}
    >
      <div>
        <label htmlFor={`${id}-current`}>Mật khẩu hiện tại</label>
        <Input
          ref={currentInputRef}
          {...field("current", "current-password", { autoFocus: true })}
        />
      </div>
      <div>
        <label htmlFor={`${id}-next`}>Mật khẩu mới</label>
        <Input
          {...field("next", "new-password", { help: `${id}-next-help` })}
        />
        <p id={`${id}-next-help`}>
          Từ {limits.password_min_characters} đến{" "}
          {limits.password_max_characters} ký tự, không chứa ký tự điều khiển.
        </p>
      </div>
      <div>
        <label htmlFor={`${id}-repeat`}>Nhập lại mật khẩu mới</label>
        <Input
          {...field("repeat", "new-password", {
            help: `${id}-repeat-error`,
            invalid: mismatch,
          })}
        />
        <p id={`${id}-repeat-error`} aria-live="polite">
          {mismatch ? "Hai mật khẩu chưa khớp." : ""}
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        disabled={pending}
        aria-controls={`${id}-current ${id}-next ${id}-repeat`}
        aria-pressed={visible}
        onClick={() => {
          setVisible((v) => !v);
        }}
      >
        {visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
      </Button>
      {error && (
        <p id={errorId} role="alert">
          {error}
        </p>
      )}
      <div className="staff-account-actions">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onCancel}
        >
          {cancelLabel}
        </Button>
        <Button type="submit" aria-disabled={pending}>
          {pending ? "Đang lưu…" : "Đổi mật khẩu"}
        </Button>
      </div>
    </form>
  );
}

/** Mandatory gate shown after an administrator resets the user's password. */
export function PasswordChangeScreen({
  onLogout,
  ...rest
}: BaseProps & { onLogout: () => void }) {
  const id = useId();
  return (
    <main
      id="workspace-main"
      tabIndex={-1}
      className="company-login signin-scene"
      aria-label="Đổi mật khẩu"
    >
      <section className="signin-story" aria-labelledby={`${id}-story`}>
        <span className="signin-label company-login-brand">
          <BrandMark size={38} />
          Bảo mật tài khoản
        </span>
        <h1 id={`${id}-story`} tabIndex={-1}>
          Đổi mật khẩu
        </h1>
        <p>Hoàn tất đặt mật khẩu mới để tiếp tục làm việc an toàn.</p>
        <div className="signin-assurance">
          <IconShieldCheck aria-hidden="true" />
          <span>Các phiên đăng nhập khác sẽ tự động kết thúc.</span>
        </div>
      </section>
      <section className="signin-side" aria-labelledby={`${id}-heading`}>
        <div className="signin-form company-login-form">
          <h2 id={`${id}-heading`}>Đặt mật khẩu mới</h2>
          <p>{PASSWORD_CHANGE_PROMPT}</p>
          <PasswordChangeFields
            {...rest}
            cancelLabel="Đăng xuất"
            onCancel={onLogout}
          />
        </div>
      </section>
    </main>
  );
}

/** Voluntary self-service password change dialog from Settings → Phiên làm việc. */
export function PasswordChangeDialog({
  onClose,
  ...rest
}: BaseProps & { onClose: () => void }) {
  const [pending, setPending] = useState(false);
  return (
    <AccountDialog title="Đổi mật khẩu" pending={pending} onClose={onClose}>
      <p className="password-change-note">
        Sau khi đổi mật khẩu, các phiên đăng nhập khác sẽ kết thúc.
      </p>
      <PasswordChangeFields
        {...rest}
        cancelLabel="Đóng"
        onCancel={onClose}
        onPendingChange={setPending}
      />
    </AccountDialog>
  );
}
