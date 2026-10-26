import { useState } from "react";
import { Button, Field, Input, StateNotice } from "@cv/ui";
import type { DesktopAccess, AccessSnapshot } from "./access";

export function CompanyLogin({
  access,
  snapshot,
  heading = "Công ty",
}: {
  access: DesktopAccess;
  snapshot: AccessSnapshot;
  heading?: string;
}) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  return (
    <section className="company-login">
      <div className="content-heading">
        <h1>{heading}</h1>
        <p>Đăng nhập để làm việc trong cơ quan hiện tại.</p>
      </div>
      {snapshot.state === "connecting" && (
        <StateNotice kind="loading" title={snapshot.message} />
      )}
      {snapshot.state === "error" ? (
        <StateNotice kind="error" title={snapshot.message}>
          <Button
            onClick={() => {
              void access.initialize();
            }}
          >
            Thử lại
          </Button>
        </StateNotice>
      ) : (
        snapshot.state !== "connecting" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (snapshot.pending) return;
              void access.login(login, password).finally(() => {
                setPassword("");
              });
            }}
            aria-label="Đăng nhập nhân viên"
            className="company-login-form"
          >
            <Field label="Tên đăng nhập" required className="cv-field">
              <Input
                aria-label="Tên đăng nhập"
                value={login}
                autoComplete="username"
                required
                disabled={snapshot.pending}
                onChange={(_, data) => {
                  setLogin(data.value);
                }}
              />
            </Field>
            <Field label="Mật khẩu" required className="cv-field">
              <Input
                aria-label="Mật khẩu"
                type="password"
                value={password}
                autoComplete="current-password"
                required
                disabled={snapshot.pending}
                onChange={(_, data) => {
                  setPassword(data.value);
                }}
              />
            </Field>
            {snapshot.message && (
              <StateNotice kind="error" title={snapshot.message} />
            )}
            <Button
              type="submit"
              appearance="primary"
              disabled={snapshot.pending || !login || !password}
            >
              {snapshot.pending ? "Đang đăng nhập…" : "Đăng nhập"}
            </Button>
          </form>
        )
      )}
    </section>
  );
}
