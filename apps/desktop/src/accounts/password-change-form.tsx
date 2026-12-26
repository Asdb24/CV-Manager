import { useEffect, useId, useRef, useState } from "react";
import { IconShieldCheck } from "@tabler/icons-react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { BrandLogo } from "@cv/ui/components/BrandLogo";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  DEFAULT_PASSWORD_LIMITS,
  type PasswordLimits,
} from "../companies/access";
import { AccountDialog } from "./dialog";
import {
  PASSWORD_CHANGE_PROMPT,
  passwordChangeProblem,
  submitPasswordChange,
} from "./password-change";

type BaseProps = {
  session: MemorySessionState;
  limits?: PasswordLimits | undefined;
  onCompleted: () => void;
};
type FieldsProps = BaseProps & {
  cancelLabel: string;
  onCancel: () => void;
  onPendingChange?: ((value: boolean) => void) | undefined;
};
const EMPTY = { current: "", next: "", repeat: "" };
const retryKeys = new WeakMap<
  MemorySessionState,
  { scope: string; key: string }
>();

function retryScope(session: MemorySessionState): string | null {
  const authority = staffAuthorityKey(session);
  const identity = session.identity();
  if (!authority || !identity) return null;
  return JSON.stringify([authority, identity.password_change_required]);
}

function readRetryKey(session: MemorySessionState): string | null {
  const scope = retryScope(session);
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
    if (key !== "current" && updated.next === updated.repeat) {
      setMismatch(false);
    }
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
      className="space-y-4"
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
        const scope = retryScope(session);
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
                scope === retryScope(session)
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
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-current`}>Mật khẩu hiện tại</Label>
        <Input
          ref={currentInputRef}
          {...field("current", "current-password", { autoFocus: true })}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-next`}>Mật khẩu mới</Label>
        <Input
          {...field("next", "new-password", { help: `${id}-next-help` })}
        />
        <p id={`${id}-next-help`} className="m-0 text-xs text-muted-foreground">
          Từ {limits.password_min_characters} đến{" "}
          {limits.password_max_characters} ký tự, không chứa ký tự điều khiển.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-repeat`}>Nhập lại mật khẩu mới</Label>
        <Input
          {...field("repeat", "new-password", {
            help: `${id}-repeat-error`,
            invalid: mismatch,
          })}
        />
        <p
          id={`${id}-repeat-error`}
          aria-live="polite"
          className="m-0 min-h-[1rem] text-xs font-medium text-destructive"
        >
          {mismatch ? "Hai mật khẩu chưa khớp." : ""}
        </p>
      </div>

      <div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending}
          aria-controls={`${id}-current ${id}-next ${id}-repeat`}
          aria-pressed={visible}
          onClick={() => {
            setVisible((v) => !v);
          }}
        >
          {visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
        </Button>
      </div>

      {error && (
        <p
          id={errorId}
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
        >
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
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
      aria-label="Đổi mật khẩu"
      className="mx-auto flex w-full min-w-0 max-w-[1440px] flex-1 flex-col px-4 py-4 outline-none focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring lg:px-6"
    >
      <div
        data-cv-screen=""
        className="mx-auto flex w-full max-w-5xl flex-1 items-center py-2"
      >
        <div className="cv-shell-view-enter grid w-full grid-cols-1 items-stretch gap-5 lg:grid-cols-2 lg:gap-6">
          <section
            aria-labelledby={`${id}-story`}
            className="flex min-w-0 flex-col justify-center rounded-[var(--radius-card)] border border-[var(--brand-mark)]/25 bg-card p-5 shadow-[var(--shadow-panel)] sm:p-6 dark:border-border"
          >
            <div className="space-y-5">
              <div className="inline-flex items-center gap-3">
                <BrandLogo size="md" />
                <div className="min-w-0">
                  <p className="m-0 text-base font-bold text-foreground">
                    Bảo mật tài khoản
                  </p>
                  <p className="m-0 text-xs font-medium text-muted-foreground">
                    Yêu cầu đặt mật khẩu mới trước khi vào làm việc
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                <h1
                  id={`${id}-story`}
                  tabIndex={-1}
                  className="m-0 text-2xl font-bold leading-tight text-foreground sm:text-3xl"
                >
                  Đổi mật khẩu
                </h1>
                <p className="m-0 max-w-[44ch] text-sm leading-relaxed text-muted-foreground">
                  Hoàn tất đặt mật khẩu mới để tiếp tục làm việc an toàn.
                </p>
              </div>

              <div className="flex items-start gap-3 rounded-[var(--radius)] border border-border bg-muted/60 p-3.5 text-xs leading-relaxed text-muted-foreground">
                <IconShieldCheck
                  className="mt-0.5 size-5 shrink-0 text-[var(--brand-text)]"
                  aria-hidden="true"
                />
                <span>Các lần đăng nhập khác sẽ tự động đăng xuất.</span>
              </div>
            </div>
          </section>

          <Card className="flex min-w-0 flex-col justify-center shadow-[var(--shadow-panel)]">
            <CardContent className="space-y-4 p-5 sm:p-6">
              <section aria-labelledby={`${id}-heading`} className="space-y-4">
                <div className="space-y-1">
                  <h2
                    id={`${id}-heading`}
                    className="m-0 text-xl font-bold text-foreground"
                  >
                    Đặt mật khẩu mới
                  </h2>
                  <p className="m-0 text-sm leading-relaxed text-muted-foreground">
                    {PASSWORD_CHANGE_PROMPT}
                  </p>
                </div>
                <PasswordChangeFields
                  {...rest}
                  cancelLabel="Đăng xuất"
                  onCancel={onLogout}
                />
              </section>
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  );
}

/** Voluntary self-service password change dialog from Settings → Tài khoản của bạn. */
export function PasswordChangeDialog({
  onClose,
  ...rest
}: BaseProps & { onClose: () => void }) {
  const [pending, setPending] = useState(false);
  return (
    <AccountDialog title="Đổi mật khẩu" pending={pending} onClose={onClose}>
      <p className="m-0 text-sm text-muted-foreground">
        Sau khi đổi mật khẩu, các lần đăng nhập khác sẽ đăng xuất.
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
