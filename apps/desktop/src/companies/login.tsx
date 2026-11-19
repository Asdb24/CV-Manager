import { useId, useState } from "react";
import {
  IconArrowUpRight,
  IconCheck,
  IconDeviceDesktop,
  IconEye,
  IconEyeOff,
  IconLoader2,
  IconServer,
  IconShieldCheck,
} from "@tabler/icons-react";
import { BrandMark } from "@cv/ui/reference/BrandAssets";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import type { DesktopAccess, AccessSnapshot } from "./access";

export function CompanyLogin({
  access,
  snapshot,
  heading = "Đăng nhập nhân viên",
}: {
  access: DesktopAccess;
  snapshot: AccessSnapshot;
  heading?: string;
}) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const id = useId();
  const standalone = access.configuration.execution_mode === "standalone";
  const RealmIcon = standalone ? IconDeviceDesktop : IconServer;
  return (
    <main
      id="workspace-main"
      tabIndex={-1}
      className="company-login signin-scene"
      aria-label={heading}
    >
      <section className="signin-story" aria-labelledby={`${id}-story`}>
        <span className="signin-label company-login-brand">
          <BrandMark size={38} />
          Dành cho nhân viên và quản trị
        </span>
        <h1 id={`${id}-story`} tabIndex={-1}>
          Truy cập
          <br />
          hồ sơ tuyển dụng.
        </h1>
        <p>
          Quản lý hồ sơ của công ty dịch vụ tuyển dụng. Tài khoản và dữ liệu
          trên máy này tách biệt với dữ liệu trên máy chủ.
        </p>
        <ul>
          <li>
            <IconCheck aria-hidden="true" />
            Quản lý công ty và vị trí tuyển dụng
          </li>
          <li>
            <IconCheck aria-hidden="true" />
            Ghi nhận nguồn và đồng ý của ứng viên
          </li>
          <li>
            <IconCheck aria-hidden="true" />
            Theo dõi lịch sử và lý do hiệu chỉnh
          </li>
        </ul>
        <div className="signin-assurance">
          <IconShieldCheck aria-hidden="true" />
          <span>
            Quyền truy cập được xác nhận khi đăng nhập.
            <br />
            Chỉ xem và xử lý hồ sơ được cấp quyền.
          </span>
        </div>
      </section>
      <section className="signin-side" aria-labelledby={`${id}-heading`}>
        <form
          className="signin-form company-login-form"
          aria-label="Đăng nhập nhân viên"
          aria-busy={snapshot.pending || snapshot.state === "connecting"}
          onSubmit={(event) => {
            event.preventDefault();
            if (
              snapshot.pending ||
              snapshot.state === "connecting" ||
              snapshot.state === "error"
            )
              return;
            void access.login(login, password).then((keep) => {
              // Keep the password only for the "close oldest session" retry.
              if (!keep) setPassword("");
            });
          }}
        >
          <h2 id={`${id}-heading`}>Đăng nhập phần mềm</h2>
          <p>Nhập tài khoản nhân viên để tiếp tục.</p>
          <div
            className="realm-options configured-realm"
            role="group"
            aria-labelledby={`${id}-realm`}
          >
            <span id={`${id}-realm`} className="configured-realm-label">
              Không gian làm việc
            </span>
            <div className="configured-realm-card is-selected">
              <RealmIcon aria-hidden="true" />
              <span>
                {standalone ? "Cục bộ" : "Máy chủ"}
                <small>
                  {standalone
                    ? "Dữ liệu độc lập trên máy này"
                    : "Kết nối với đơn vị"}
                </small>
              </span>
              <IconCheck aria-hidden="true" />
            </div>
          </div>
          <p id={`${id}-realm-help`} className="realm-help">
            {standalone
              ? "Dùng tài khoản được tạo trên máy này."
              : "Dùng tài khoản do quản trị viên cấp trên máy chủ đã kết nối."}
          </p>
          {snapshot.state === "connecting" ? (
            <p role="status" className="signin-message">
              <IconLoader2 className="pending-spinner" aria-hidden="true" />
              {snapshot.message}
            </p>
          ) : snapshot.state === "error" ? (
            <div className="signin-connection-error">
              <p role="alert">{snapshot.message}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void access.initialize();
                }}
              >
                Thử lại
              </Button>
            </div>
          ) : (
            <>
              <div className="signin-field">
                <label htmlFor={`${id}-user`}>Tên đăng nhập</label>
                <Input
                  id={`${id}-user`}
                  name="username"
                  aria-label="Tên đăng nhập"
                  value={login}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-describedby={`${id}-realm-help`}
                  required
                  disabled={snapshot.pending}
                  onChange={(event) => {
                    setLogin(event.target.value);
                  }}
                />
              </div>
              <div className="signin-field">
                <label htmlFor={`${id}-password`}>Mật khẩu</label>
                <div className="password-control">
                  <Input
                    id={`${id}-password`}
                    name="password"
                    aria-label="Mật khẩu"
                    type={visible ? "text" : "password"}
                    value={password}
                    autoComplete="current-password"
                    required
                    disabled={snapshot.pending}
                    onChange={(event) => {
                      setPassword(event.target.value);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    aria-controls={`${id}-password`}
                    aria-pressed={visible}
                    aria-label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    disabled={snapshot.pending}
                    onClick={() => {
                      setVisible((previous) => !previous);
                    }}
                  >
                    {visible ? (
                      <IconEyeOff aria-hidden="true" />
                    ) : (
                      <IconEye aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>
              {snapshot.message && <p role="alert">{snapshot.message}</p>}
              {snapshot.sessionLimit && (
                <div className="session-limit">
                  <p>
                    Bạn có thể đóng phiên cũ nhất của tài khoản này để đăng nhập
                    ngay. Thiết bị đang dùng phiên đó sẽ bị đăng xuất ở thao tác
                    tiếp theo.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={snapshot.pending || !login || !password}
                    onClick={() => {
                      void access.login(login, password, true).then((keep) => {
                        if (!keep) setPassword("");
                      });
                    }}
                  >
                    Đóng phiên cũ nhất và đăng nhập
                  </Button>
                </div>
              )}
              <Button
                className="signin-submit"
                type="submit"
                disabled={snapshot.pending || !login || !password}
              >
                {snapshot.pending ? (
                  <>
                    <IconLoader2
                      className="pending-spinner"
                      aria-hidden="true"
                    />
                    Đang đăng nhập…
                  </>
                ) : (
                  <>
                    Đăng nhập
                    <IconArrowUpRight aria-hidden="true" />
                  </>
                )}
              </Button>
            </>
          )}
        </form>
      </section>
    </main>
  );
}
