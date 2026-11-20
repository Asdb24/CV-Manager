"use client";

import { useState, type SubmitEvent } from "react";
import {
  IconArrowUpRight,
  IconEye,
  IconEyeOff,
  IconShieldCheck,
  IconDeviceDesktop,
  IconServer,
  IconCheck,
  IconLoader2,
} from "@tabler/icons-react";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
export function Login({
  onEnter,
  onSettings,
}: {
  onEnter: () => void;
  onSettings: () => void;
}) {
  const [realm, setRealm] = useState("server");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setError("");
    if (!username.trim() || !password) {
      setError("Nhập tên đăng nhập và mật khẩu mẫu để tiếp tục.");
      return;
    }
    setPending(true);
    await new Promise((r) => setTimeout(r, 450));
    setPending(false);
    onEnter();
  }
  return (
    <main id="workspace-main" className="signin-scene">
      <section className="signin-story">
        <span className="signin-label">Dành cho nhân viên và quản trị</span>
        <h1 tabIndex={-1}>
          Truy cập
          <br />
          hồ sơ tuyển dụng.
        </h1>
        <p>
          Chọn máy chủ của đơn vị hoặc mở dữ liệu cục bộ trên máy này. Hai không
          gian có tài khoản và dữ liệu riêng.
        </p>
        <ul>
          <li>
            <IconCheck aria-hidden="true" />
            Đọc CV và đối chiếu từng tiêu chí
          </li>
          <li>
            <IconCheck aria-hidden="true" />
            Sửa bản đang xử lý, ghi rõ lý do
          </li>
          <li>
            <IconCheck aria-hidden="true" />
            Trình quản trị duyệt phiên bản mới
          </li>
        </ul>
        <div className="signin-assurance">
          <IconShieldCheck aria-hidden="true" />
          <span>
            Dữ liệu thuộc không gian làm việc bạn chọn.
            <br />
            Bản thử chỉ dùng dữ liệu tổng hợp.
          </span>
        </div>
      </section>
      <section className="signin-side" aria-labelledby="signin-heading">
        <form
          className="signin-form"
          onSubmit={(event) => {
            void submit(event);
          }}
          aria-busy={pending}
        >
          <h2 id="signin-heading">Đăng nhập phần mềm.</h2>
          <p>
            Chọn Máy chủ hoặc Cục bộ, rồi nhập thông tin mẫu để mở danh sách hồ
            sơ.
          </p>
          <fieldset className="realm-options">
            <legend>Không gian làm việc</legend>
            <label className={realm === "server" ? "is-selected" : ""}>
              {/* ai-design-check-ignore-next-line use-shared-components -- a native control inside its own label, which provides the target and the text */}
              <input
                type="radio"
                name="realm"
                value="server"
                checked={realm === "server"}
                onChange={() => {
                  setRealm("server");
                }}
              />
              <IconServer aria-hidden="true" />
              <span>
                Máy chủ<small>Kết nối với đơn vị</small>
              </span>
            </label>
            <label className={realm === "local" ? "is-selected" : ""}>
              {/* ai-design-check-ignore-next-line use-shared-components -- a native control inside its own label, which provides the target and the text */}
              <input
                type="radio"
                name="realm"
                value="local"
                checked={realm === "local"}
                onChange={() => {
                  setRealm("local");
                }}
              />
              <IconDeviceDesktop aria-hidden="true" />
              <span>
                Cục bộ<small>Dữ liệu độc lập</small>
              </span>
            </label>
          </fieldset>
          <p id="realm-help" className="realm-help">
            {realm === "server"
              ? "Quyền truy cập do máy chủ xác nhận trong sản phẩm thật."
              : "Tài khoản và dữ liệu cục bộ tách biệt với máy chủ."}
          </p>
          <div className="signin-field">
            <label htmlFor="signin-user">Tên đăng nhập</label>
            <Input
              id="signin-user"
              name="username"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
              }}
              placeholder="Ví dụ: linh.demo"
              aria-describedby="signin-demo"
            />
          </div>
          <div className="signin-field">
            <label htmlFor="signin-password">Mật khẩu</label>
            <div className="password-control">
              <Input
                id="signin-password"
                name="password"
                autoComplete="current-password"
                required
                type={visible ? "text" : "password"}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                }}
                aria-describedby="signin-demo"
              />
              <Button
                type="button"
                variant="ghost"
                aria-controls="signin-password"
                aria-pressed={visible}
                aria-label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                onClick={() => {
                  setVisible((v) => !v);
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
          {error && <p role="alert">{error}</p>}
          <Button className="signin-submit" type="submit" disabled={pending}>
            {pending ? (
              <>
                <IconLoader2 className="pending-spinner" aria-hidden="true" />
                Đang mở phiên mẫu…
              </>
            ) : (
              <>
                Vào phiên làm việc mẫu
                <IconArrowUpRight aria-hidden="true" />
              </>
            )}
          </Button>
          <p id="signin-demo" className="signin-demo">
            Không nhập mật khẩu thật. Đây là bản thử giao diện, chưa kết nối
            dịch vụ xác thực.
          </p>
          <Button variant="link" type="button" onClick={onSettings}>
            Cài đặt kết nối
          </Button>
        </form>
      </section>
    </main>
  );
}
