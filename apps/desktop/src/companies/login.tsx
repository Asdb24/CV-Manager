import { useId, useState } from "react";
import {
  IconArrowRight,
  IconCheck,
  IconEye,
  IconEyeOff,
  IconLoader2,
  IconServer,
  IconShieldCheck,
} from "@tabler/icons-react";
import { BrandLogo } from "@cv/ui/components/BrandLogo";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import type { AccessSnapshot, DesktopAccess } from "./access";

export function CompanyLogin({
  access,
  snapshot,
  heading = "Đăng nhập nhân viên",
}: {
  access: DesktopAccess;
  snapshot: AccessSnapshot;
  heading?: string | undefined;
}) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const id = useId();
  const standalone = access.configuration.execution_mode === "standalone";

  return (
    <div
      data-cv-screen=""
      className="mx-auto flex w-full max-w-5xl flex-1 items-center py-2"
      aria-label={heading}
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
                  Dành cho nhân viên và quản trị
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <h1
                id={`${id}-story`}
                tabIndex={-1}
                className="text-2xl font-bold leading-tight text-foreground sm:text-3xl"
              >
                Truy cập hồ sơ tuyển dụng.
              </h1>
              <p className="max-w-[44ch] text-sm leading-relaxed text-muted-foreground">
                {standalone
                  ? "Hồ sơ được lưu trên máy này."
                  : "Quản lý hồ sơ của công ty dịch vụ tuyển dụng. Tài khoản và dữ liệu trên máy này tách biệt với dữ liệu trên máy chủ."}
              </p>
            </div>

            {!standalone && (
              <>
                <ul className="m-0 list-none space-y-2 p-0 text-sm font-medium text-foreground">
                  <li className="flex items-start gap-2.5">
                    <IconCheck
                      className="mt-0.5 size-4 shrink-0 text-[var(--brand-text)]"
                      aria-hidden="true"
                    />
                    <span>Quản lý công ty và vị trí tuyển dụng</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <IconCheck
                      className="mt-0.5 size-4 shrink-0 text-[var(--brand-text)]"
                      aria-hidden="true"
                    />
                    <span>Ghi nhận nguồn và đồng ý của ứng viên</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <IconCheck
                      className="mt-0.5 size-4 shrink-0 text-[var(--brand-text)]"
                      aria-hidden="true"
                    />
                    <span>Theo dõi lịch sử và lý do hiệu chỉnh</span>
                  </li>
                </ul>

                <div className="flex items-start gap-3 rounded-[var(--radius)] border border-border bg-muted/60 p-3.5 text-xs leading-relaxed text-muted-foreground">
                  <IconShieldCheck
                    className="mt-0.5 size-5 shrink-0 text-[var(--brand-text)]"
                    aria-hidden="true"
                  />
                  <span>
                    Quyền truy cập được xác nhận khi đăng nhập. Chỉ xem và xử lý
                    hồ sơ được cấp quyền.
                  </span>
                </div>
              </>
            )}
          </div>
        </section>

        <Card className="flex min-w-0 flex-col justify-center shadow-[var(--shadow-panel)]">
          <CardContent className="p-5 sm:p-6">
            <form
              className="space-y-3.5"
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
              <div>
                <h2
                  id={`${id}-heading`}
                  className="m-0 text-xl font-bold text-foreground"
                >
                  Đăng nhập phần mềm
                </h2>
                <p className="mt-1 mb-0 text-sm text-muted-foreground">
                  {standalone
                    ? "Nhập tên đăng nhập và mật khẩu của bạn."
                    : "Nhập tài khoản nhân viên để tiếp tục."}
                </p>
              </div>

              {!standalone && (
                <div
                  className="space-y-1.5"
                  role="group"
                  aria-labelledby={`${id}-realm`}
                >
                  <span
                    id={`${id}-realm`}
                    className="block text-sm font-semibold text-foreground"
                  >
                    Không gian làm việc
                  </span>
                  <div className="flex items-center gap-3 rounded-[var(--radius)] border border-[var(--brand-mark)]/30 bg-accent p-3 text-accent-foreground">
                    <IconServer
                      className="size-5 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-foreground">
                        Máy chủ
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        Kết nối với đơn vị
                      </span>
                    </span>
                    <IconCheck
                      className="size-4 shrink-0 text-[var(--brand-text)]"
                      aria-hidden="true"
                    />
                  </div>
                  <p
                    id={`${id}-realm-help`}
                    className="m-0 text-xs text-muted-foreground"
                  >
                    Dùng tài khoản do quản trị viên cấp trên máy chủ đã kết nối.
                  </p>
                </div>
              )}

              {snapshot.state === "connecting" ? (
                <p
                  role="status"
                  className="flex items-center gap-2.5 rounded-[var(--radius)] border border-border bg-muted px-3.5 py-3 text-sm font-medium text-foreground"
                >
                  <IconLoader2
                    className="size-5 shrink-0 text-[var(--brand-text)] motion-safe:animate-spin"
                    aria-hidden="true"
                  />
                  <span>{snapshot.message}</span>
                </p>
              ) : snapshot.state === "error" ? (
                <div className="space-y-3 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft p-4">
                  <p
                    role="alert"
                    className="m-0 break-words text-sm font-medium text-destructive-soft-fg"
                  >
                    {snapshot.message}
                  </p>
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
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-user`}>Tên đăng nhập</Label>
                    <Input
                      id={`${id}-user`}
                      name="username"
                      aria-label="Tên đăng nhập"
                      value={login}
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      aria-describedby={
                        standalone ? undefined : `${id}-realm-help`
                      }
                      required
                      disabled={snapshot.pending}
                      onChange={(event) => {
                        setLogin(event.target.value);
                      }}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-password`}>Mật khẩu</Label>
                    <div className="flex items-center gap-2">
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
                        variant="outline"
                        size="icon"
                        aria-controls={`${id}-password`}
                        aria-pressed={visible}
                        aria-label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                        disabled={snapshot.pending}
                        onClick={() => {
                          setVisible((previous) => !previous);
                        }}
                      >
                        {visible ? (
                          <IconEyeOff className="size-4" aria-hidden="true" />
                        ) : (
                          <IconEye className="size-4" aria-hidden="true" />
                        )}
                      </Button>
                    </div>
                  </div>

                  {snapshot.message && (
                    <p
                      role="alert"
                      className="m-0 break-words rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
                    >
                      {snapshot.message}
                    </p>
                  )}

                  {snapshot.sessionLimit && (
                    <div className="space-y-3 rounded-[var(--radius)] border border-warning/35 bg-warning-soft p-3.5">
                      <p className="m-0 text-sm text-foreground">
                        Bạn có thể đóng phiên cũ nhất của tài khoản này để đăng
                        nhập ngay. Thiết bị đang dùng phiên đó sẽ bị đăng xuất ở
                        thao tác tiếp theo.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={snapshot.pending || !login || !password}
                        onClick={() => {
                          void access
                            .login(login, password, true)
                            .then((keep) => {
                              if (!keep) setPassword("");
                            });
                        }}
                      >
                        Đóng phiên cũ nhất và đăng nhập
                      </Button>
                    </div>
                  )}

                  <div className="pt-2">
                    <Button
                      type="submit"
                      size="lg"
                      className="w-full"
                      disabled={snapshot.pending || !login || !password}
                    >
                      {snapshot.pending ? (
                        <>
                          <IconLoader2
                            className="size-4 motion-safe:animate-spin"
                            aria-hidden="true"
                          />
                          Đang đăng nhập…
                        </>
                      ) : (
                        <>
                          Đăng nhập
                          <IconArrowRight
                            className="size-4"
                            aria-hidden="true"
                          />
                        </>
                      )}
                    </Button>
                  </div>

                  {standalone && (
                    <p className="m-0 text-xs leading-relaxed text-muted-foreground">
                      {
                        "Quên mật khẩu? Nhờ quản trị viên đặt lại trong Cài đặt > Tài khoản nhân viên."
                      }
                    </p>
                  )}
                </>
              )}
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
