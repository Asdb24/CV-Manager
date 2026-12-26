import { useId, useState } from "react";
import {
  IconEye,
  IconEyeOff,
  IconLoader2,
  IconShieldCheck,
} from "@tabler/icons-react";
import { BrandLogo } from "@cv/ui/components/BrandLogo";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { DEFAULT_PASSWORD_LIMITS } from "../accounts/password-change";
import {
  LOGIN_NAME_MAX_LENGTH,
  validSetupLoginName,
  type AccessSnapshot,
  type DesktopAccess,
} from "./access";

/**
 * First run of an installed copy: name the agency and create its first administrator. The
 * desktop shell supplies the one-time authority; no account exists before this.
 */
export function FirstRunSetup({
  access,
  snapshot,
  onCreated,
}: {
  access: DesktopAccess;
  snapshot: AccessSnapshot;
  onCreated?: (() => void) | undefined;
}) {
  const [agency, setAgency] = useState("");
  const [login, setLogin] = useState("quantri");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [repeatVisible, setRepeatVisible] = useState(false);
  const [synthetic, setSynthetic] = useState(false);
  // Errors are told once the person leaves a field, never while they type: an invalid
  // login format or password length after leaving it, and two passwords that differ after
  // leaving either once both are typed. A fix clears the message at once.
  const [loginLeft, setLoginLeft] = useState(false);
  const [passwordLeft, setPasswordLeft] = useState(false);
  const [mismatchShown, setMismatchShown] = useState(false);
  const id = useId();

  const loginValid = validSetupLoginName(login);
  const loginInvalid = loginLeft && login !== "" && !loginValid;

  const limits = access.passwordLimits ?? DEFAULT_PASSWORD_LIMITS;
  const minChars = limits.password_min_characters;
  const maxChars = limits.password_max_characters;
  const passwordLength = Array.from(password).length;
  const tooShort = passwordLength < minChars;
  const tooLong = passwordLength > maxChars;
  const passwordInvalid =
    passwordLeft && password !== "" && (tooShort || tooLong);

  const checkMatch = () => {
    setMismatchShown(repeat !== "" && repeat !== password);
  };

  const missing = [
    agency.trim() === "" && "tên công ty dịch vụ của bạn",
    login === "" ? "tên đăng nhập" : !loginValid && "tên đăng nhập hợp lệ",
    tooShort && `mật khẩu từ ${String(minChars)} ký tự`,
    tooLong && `mật khẩu tối đa ${String(maxChars)} ký tự`,
    (repeat === "" || repeat !== password) && "nhập lại đúng mật khẩu",
    !synthetic && "đánh dấu ô xác nhận chỉ nhập dữ liệu giả",
  ].filter((item): item is string => typeof item === "string");

  const ready =
    !snapshot.pending &&
    agency.trim() !== "" &&
    loginValid &&
    !tooShort &&
    !tooLong &&
    repeat === password &&
    synthetic;

  return (
    <div
      data-cv-screen=""
      className="mx-auto flex w-full max-w-5xl flex-1 items-center py-1"
      aria-label="Thiết lập lần đầu"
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
                  CV Manager
                </p>
                <p className="m-0 text-xs font-medium text-muted-foreground">
                  Lần đầu mở ứng dụng
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <h1
                id={`${id}-story`}
                tabIndex={-1}
                className="text-2xl font-bold leading-tight text-foreground sm:text-3xl"
              >
                Tạo tài khoản quản trị đầu tiên
              </h1>
              <p className="max-w-[44ch] text-sm leading-relaxed text-muted-foreground">
                Dữ liệu được lưu riêng trên máy và tài khoản Windows này, không
                gửi lên mạng. Tài khoản tạo ở đây là quản trị viên: thêm nhân
                viên, quản lý chính sách và xóa dữ liệu theo yêu cầu.
              </p>
            </div>
          </div>
        </section>

        <Card className="flex min-w-0 flex-col justify-center shadow-[var(--shadow-panel)]">
          <CardContent className="p-5 sm:p-6">
            <form
              className="space-y-3"
              aria-label="Tạo quản trị viên đầu tiên"
              aria-busy={snapshot.pending}
              onSubmit={(event) => {
                event.preventDefault();
                if (!ready) return;
                const request = access.setup(agency.trim(), login, password);
                void request.then((created) => {
                  if (created) onCreated?.();
                });
              }}
            >
              <div>
                <h2
                  id={`${id}-heading`}
                  className="m-0 text-xl font-bold text-foreground"
                >
                  Thiết lập lần đầu
                </h2>
                <p className="mt-0.5 mb-0 text-sm text-muted-foreground">
                  Bước này chỉ làm một lần.
                </p>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${id}-agency`}>
                  Tên công ty dịch vụ của bạn
                </Label>
                <Input
                  id={`${id}-agency`}
                  value={agency}
                  maxLength={200}
                  required
                  disabled={snapshot.pending}
                  onChange={(event) => {
                    setAgency(event.target.value);
                  }}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${id}-user`}>
                  Tên đăng nhập của quản trị viên
                </Label>
                <Input
                  id={`${id}-user`}
                  value={login}
                  maxLength={LOGIN_NAME_MAX_LENGTH}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-describedby={`${id}-user-help`}
                  aria-invalid={loginInvalid}
                  required
                  disabled={snapshot.pending}
                  onChange={(event) => {
                    setLogin(event.target.value.toLowerCase());
                  }}
                  onBlur={() => {
                    setLoginLeft(true);
                  }}
                />
                <p
                  id={`${id}-user-help`}
                  className={
                    loginInvalid
                      ? "m-0 text-xs font-semibold text-destructive-soft-fg"
                      : "m-0 text-xs text-muted-foreground"
                  }
                >
                  {loginInvalid
                    ? `Từ 1 đến ${String(LOGIN_NAME_MAX_LENGTH)} ký tự, bắt đầu bằng chữ thường không dấu hoặc số; phần còn lại chỉ gồm chữ thường không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.`
                    : "Dùng để đăng nhập những lần sau. Viết liền, không dấu."}
                </p>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${id}-password`}>Mật khẩu</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${id}-password`}
                    type={passwordVisible ? "text" : "password"}
                    value={password}
                    autoComplete="new-password"
                    aria-describedby={`${id}-password-help`}
                    aria-invalid={passwordInvalid}
                    required
                    disabled={snapshot.pending}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (event.target.value === repeat)
                        setMismatchShown(false);
                    }}
                    onBlur={() => {
                      setPasswordLeft(true);
                      if (repeat !== "") checkMatch();
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-controls={`${id}-password`}
                    aria-pressed={passwordVisible}
                    aria-label={
                      passwordVisible ? "Ẩn mật khẩu" : "Hiện mật khẩu"
                    }
                    disabled={snapshot.pending}
                    onClick={() => {
                      setPasswordVisible((previous) => !previous);
                    }}
                  >
                    {passwordVisible ? (
                      <IconEyeOff className="size-4" aria-hidden="true" />
                    ) : (
                      <IconEye className="size-4" aria-hidden="true" />
                    )}
                  </Button>
                </div>
                <p
                  id={`${id}-password-help`}
                  className="m-0 text-xs text-muted-foreground"
                >
                  Từ {minChars} đến {maxChars} ký tự. Một câu dễ nhớ là lựa chọn
                  tốt.
                </p>
                <div className="flex items-start gap-3 rounded-[var(--radius)] border border-warning/35 bg-warning-soft p-3 text-xs leading-relaxed text-foreground">
                  <IconShieldCheck
                    className="mt-0.5 size-4 shrink-0 text-warning"
                    aria-hidden="true"
                  />
                  <span>
                    Hãy ghi lại mật khẩu này. Nếu quên, chưa có cách nào lấy
                    lại.
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${id}-repeat`}>Nhập lại mật khẩu</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${id}-repeat`}
                    type={repeatVisible ? "text" : "password"}
                    value={repeat}
                    autoComplete="new-password"
                    aria-invalid={mismatchShown}
                    aria-describedby={`${id}-repeat-error`}
                    required
                    disabled={snapshot.pending}
                    onChange={(event) => {
                      setRepeat(event.target.value);
                      if (event.target.value === password)
                        setMismatchShown(false);
                    }}
                    onBlur={checkMatch}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-controls={`${id}-repeat`}
                    aria-pressed={repeatVisible}
                    aria-label={
                      repeatVisible
                        ? "Ẩn mật khẩu nhập lại"
                        : "Hiện mật khẩu nhập lại"
                    }
                    disabled={snapshot.pending}
                    onClick={() => {
                      setRepeatVisible((previous) => !previous);
                    }}
                  >
                    {repeatVisible ? (
                      <IconEyeOff className="size-4" aria-hidden="true" />
                    ) : (
                      <IconEye className="size-4" aria-hidden="true" />
                    )}
                  </Button>
                </div>
                {/* Stays in the page so the message is said when it appears, without
                    interrupting: it appears only after the field is left. */}
                <p
                  id={`${id}-repeat-error`}
                  aria-live="polite"
                  className={
                    mismatchShown
                      ? "m-0 text-xs font-semibold text-destructive-soft-fg"
                      : "sr-only"
                  }
                >
                  {mismatchShown ? "Hai mật khẩu chưa khớp." : ""}
                </p>
              </div>

              <label
                htmlFor={`${id}-synthetic`}
                className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[var(--radius)] border border-border bg-muted/50 p-2.5 text-sm text-foreground"
              >
                <Checkbox
                  id={`${id}-synthetic`}
                  className="mt-0.5"
                  checked={synthetic}
                  disabled={snapshot.pending}
                  onCheckedChange={(checked) => {
                    setSynthetic(checked === true);
                  }}
                />
                <span>
                  Tôi hiểu đây là bản thử: chỉ nhập dữ liệu giả, không nhập hồ
                  sơ của ứng viên thật.
                </span>
              </label>

              {snapshot.message && (
                <p
                  role="alert"
                  className="m-0 break-words rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
                >
                  {snapshot.message}
                </p>
              )}

              {!snapshot.pending && missing.length > 0 && (
                <p
                  id={`${id}-missing`}
                  className="m-0 text-xs text-muted-foreground"
                >
                  Còn thiếu: {missing.join(", ")}.
                </p>
              )}

              <div className="pt-2">
                <Button
                  type="submit"
                  className="w-full"
                  disabled={!ready}
                  aria-describedby={
                    missing.length > 0 ? `${id}-missing` : undefined
                  }
                >
                  {snapshot.pending ? (
                    <>
                      <IconLoader2
                        className="size-4 motion-safe:animate-spin"
                        aria-hidden="true"
                      />
                      Đang tạo…
                    </>
                  ) : (
                    "Tạo và đăng nhập"
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
