import { useId, useState } from "react";
import { IconLoader2, IconShieldCheck } from "@tabler/icons-react";
import { BrandMark } from "@cv/ui/reference/BrandAssets";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Checkbox } from "@cv/ui/reference/components/ui/checkbox";
import { Input } from "@cv/ui/reference/components/ui/input";
import type { AccessSnapshot, DesktopAccess } from "./access";

/** The installed policy's bounds; the server still decides (PASSWORD_POLICY). */
const PASSWORD_MIN = 15;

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
  onCreated?: () => void;
}) {
  const [agency, setAgency] = useState("");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [synthetic, setSynthetic] = useState(false);
  // Errors are told once the person leaves a field, never while they type: a short password
  // after leaving it, and two passwords that differ after leaving either once both are
  // typed. A fix clears the message at once.
  const [passwordLeft, setPasswordLeft] = useState(false);
  const [mismatchShown, setMismatchShown] = useState(false);
  const id = useId();
  const short =
    passwordLeft && password !== "" && password.length < PASSWORD_MIN;
  const checkMatch = () => {
    setMismatchShown(repeat !== "" && repeat !== password);
  };
  const missing = [
    agency.trim() === "" && "tên cơ quan",
    login === "" && "tên đăng nhập",
    password.length < PASSWORD_MIN &&
      `mật khẩu từ ${String(PASSWORD_MIN)} ký tự`,
    (repeat === "" || repeat !== password) && "nhập lại đúng mật khẩu",
    !synthetic && "đánh dấu ô xác nhận dữ liệu tổng hợp",
  ].filter((item): item is string => typeof item === "string");
  const ready =
    !snapshot.pending &&
    agency.trim() !== "" &&
    login !== "" &&
    password.length >= PASSWORD_MIN &&
    repeat === password &&
    synthetic;
  return (
    <main
      id="workspace-main"
      tabIndex={-1}
      className="company-login signin-scene"
      aria-label="Thiết lập lần đầu"
    >
      <section className="signin-story" aria-labelledby={`${id}-story`}>
        <span className="signin-label company-login-brand">
          <BrandMark size={38} />
          Lần đầu mở ứng dụng
        </span>
        <h1 id={`${id}-story`} tabIndex={-1}>
          Tạo không gian
          <br />
          làm việc trên máy này.
        </h1>
        <p>
          Dữ liệu được lưu riêng trên máy và tài khoản Windows này, không gửi
          lên mạng. Tài khoản tạo ở đây là quản trị viên: thêm nhân viên, quản
          lý chính sách và xóa dữ liệu theo yêu cầu.
        </p>
        <div className="signin-assurance">
          <IconShieldCheck aria-hidden="true" />
          <span>
            Hãy ghi nhớ mật khẩu: hiện chưa có cách đặt lại mật khẩu quản trị
            viên duy nhất.
          </span>
        </div>
      </section>
      <section className="signin-side" aria-labelledby={`${id}-heading`}>
        <form
          className="signin-form company-login-form"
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
          <h2 id={`${id}-heading`}>Thiết lập lần đầu</h2>
          <p>Bước này chỉ làm một lần.</p>
          <div className="signin-field">
            <label htmlFor={`${id}-agency`}>Tên cơ quan</label>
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
          <div className="signin-field">
            <label htmlFor={`${id}-user`}>
              Tên đăng nhập của quản trị viên
            </label>
            <Input
              id={`${id}-user`}
              value={login}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby={`${id}-user-help`}
              required
              disabled={snapshot.pending}
              onChange={(event) => {
                setLogin(event.target.value.toLowerCase());
              }}
            />
            <small id={`${id}-user-help`}>
              Chữ thường không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.
            </small>
          </div>
          <div className="signin-field">
            <label htmlFor={`${id}-password`}>Mật khẩu</label>
            <Input
              id={`${id}-password`}
              type="password"
              value={password}
              autoComplete="new-password"
              aria-describedby={`${id}-password-help`}
              aria-invalid={short}
              required
              disabled={snapshot.pending}
              onChange={(event) => {
                setPassword(event.target.value);
                if (event.target.value === repeat) setMismatchShown(false);
              }}
              onBlur={() => {
                setPasswordLeft(true);
                if (repeat !== "") checkMatch();
              }}
            />
            <small id={`${id}-password-help`}>
              Ít nhất {PASSWORD_MIN} ký tự. Một câu dễ nhớ là lựa chọn tốt.
            </small>
          </div>
          <div className="signin-field">
            <label htmlFor={`${id}-repeat`}>Nhập lại mật khẩu</label>
            <Input
              id={`${id}-repeat`}
              type="password"
              value={repeat}
              autoComplete="new-password"
              aria-invalid={mismatchShown}
              aria-describedby={`${id}-repeat-error`}
              required
              disabled={snapshot.pending}
              onChange={(event) => {
                setRepeat(event.target.value);
                if (event.target.value === password) setMismatchShown(false);
              }}
              onBlur={checkMatch}
            />
            {/* Stays in the page so the message is said when it appears, without
                interrupting: it appears only after the field is left. */}
            <small id={`${id}-repeat-error`} aria-live="polite">
              {mismatchShown ? "Hai mật khẩu chưa khớp." : ""}
            </small>
          </div>
          <label className="setup-attestation" htmlFor={`${id}-synthetic`}>
            <Checkbox
              id={`${id}-synthetic`}
              checked={synthetic}
              disabled={snapshot.pending}
              onCheckedChange={(checked) => {
                setSynthetic(checked === true);
              }}
            />
            <span>
              Tôi hiểu bản này chỉ dùng cho dữ liệu tổng hợp, không dùng cho hồ
              sơ ứng viên thật.
            </span>
          </label>
          {snapshot.message && <p role="alert">{snapshot.message}</p>}
          {!snapshot.pending && missing.length > 0 && (
            <p id={`${id}-missing`} className="setup-missing">
              Còn thiếu: {missing.join(", ")}.
            </p>
          )}
          <Button
            className="signin-submit"
            type="submit"
            disabled={!ready}
            aria-describedby={missing.length > 0 ? `${id}-missing` : undefined}
          >
            {snapshot.pending ? (
              <>
                <IconLoader2 className="pending-spinner" aria-hidden="true" />
                Đang tạo…
              </>
            ) : (
              "Tạo và đăng nhập"
            )}
          </Button>
        </form>
      </section>
    </main>
  );
}
