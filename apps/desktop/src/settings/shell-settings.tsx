import { useId, useState } from "react";
import { IconLock, IconRefresh, IconUserCircle } from "@tabler/icons-react";
import type { ClientConfiguration } from "@cv/api-client/configuration";
import type { StaffAccess } from "@cv/api-client/company";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import { staffLabels } from "@cv/ui/reference/StaffFrame";
import { StaffAccounts } from "../accounts";
import {
  DEFAULT_PASSWORD_LIMITS,
  shouldAcceptMandatoryCompletion,
} from "../accounts/password-change";
import { PasswordChangeDialog } from "../accounts/password-change-form";
import type { AccessSnapshot, DesktopAccess } from "../companies/access";
import { DefaultPoliciesPanel } from "../companies/default-policies";
import { formatTimestamp } from "../format";
import { DATA_REFRESH_MS } from "../refresh";
import { backupAvailable } from "./backup";
import { BackupPanel } from "./backup-panel";
import { modelsAvailable } from "./models";
import { ModelsPanel } from "./models-panel";
import { UpdatePanel } from "./update-panel";
import { updatesAvailable } from "./updates";

export function SettingsSection({
  access,
  configuration,
  snapshot,
  shellAccessValue,
  role,
  connection,
  sessionId,
  passwordDialogOpen,
  onOpenPasswordDialog,
  onClosePasswordDialog,
  onPasswordChanged,
}: {
  access: DesktopAccess;
  configuration: ClientConfiguration;
  snapshot: AccessSnapshot;
  shellAccessValue: StaffAccess | null;
  role: string;
  connection: string;
  sessionId: string | undefined;
  passwordDialogOpen: boolean;
  onOpenPasswordDialog: () => void;
  onClosePasswordDialog: () => void;
  onPasswordChanged: () => void;
}) {
  const id = useId();
  const [checked, setChecked] = useState("");
  const mandatorySessionId = sessionId ?? null;
  const isAdmin = snapshot.identity?.role === "admin";
  const showModels =
    isAdmin && configuration.profile === "standalone" && modelsAvailable();
  const showBackup =
    isAdmin && configuration.profile === "standalone" && backupAvailable();

  return (
    <div data-cv-screen="" className="min-w-0 space-y-5">
      <header className="min-w-0 space-y-1 pt-2">
        <h1 tabIndex={-1} className="m-0 text-2xl font-bold text-foreground">
          {staffLabels.settings}
        </h1>
        <p className="m-0 text-sm text-muted-foreground">
          Xem tài khoản, quyền và nơi lưu dữ liệu của phiên làm việc.
        </p>
      </header>

      <section aria-labelledby={`${id}-session-title`}>
        <Card>
          <CardHeader>
            <h2
              id={`${id}-session-title`}
              className="m-0 flex items-center gap-2 text-base font-semibold leading-snug text-card-foreground"
            >
              <IconUserCircle
                className="size-4 text-[var(--brand-text)]"
                aria-hidden="true"
              />
              Phiên làm việc
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="m-0 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]">
              <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3.5">
                <dt className="text-xs font-semibold text-muted-foreground">
                  Tài khoản
                </dt>
                <dd className="mt-1 ml-0 break-words text-sm font-semibold text-foreground">
                  {snapshot.identity?.login_name}
                </dd>
              </div>
              {snapshot.identity?.display_name && (
                <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3.5">
                  <dt className="text-xs font-semibold text-muted-foreground">
                    Tên hiển thị
                  </dt>
                  <dd className="mt-1 ml-0 break-words text-sm font-semibold text-foreground">
                    {snapshot.identity.display_name}
                  </dd>
                </div>
              )}
              <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3.5">
                <dt className="text-xs font-semibold text-muted-foreground">
                  Vai trò
                </dt>
                <dd className="mt-1 ml-0 text-sm font-semibold text-foreground">
                  {role}
                </dd>
              </div>
              <div className="rounded-[var(--radius)] border border-border bg-muted/45 p-3.5">
                <dt className="text-xs font-semibold text-muted-foreground">
                  Dữ liệu
                </dt>
                <dd className="mt-1 ml-0 text-sm font-semibold text-foreground">
                  {connection}
                </dd>
              </div>
            </dl>

            <p className="m-0 text-sm text-muted-foreground">
              Tài khoản và vai trò do quản trị viên quản lý.
            </p>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setChecked("");
                  void access.recheck().then((valid) => {
                    const expires = access.snapshot().identity?.expires_at;
                    if (valid && expires) {
                      setChecked(
                        `Phiên vẫn còn hiệu lực đến ${formatTimestamp(expires)}.`,
                      );
                    }
                  });
                }}
              >
                <IconRefresh className="size-4" aria-hidden="true" />
                Kiểm tra lại phiên
              </Button>
              {access.session && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={onOpenPasswordDialog}
                >
                  <IconLock className="size-4" aria-hidden="true" />
                  Đổi mật khẩu
                </Button>
              )}
            </div>

            {snapshot.message ? (
              <p
                role="status"
                className="m-0 rounded-[var(--radius)] border border-warning/45 bg-warning-soft px-3.5 py-2.5 text-sm font-medium text-foreground"
              >
                {snapshot.message}
              </p>
            ) : (
              checked && (
                <p
                  role="status"
                  className="m-0 rounded-[var(--radius)] border border-success/45 bg-success-soft px-3.5 py-2.5 text-sm font-medium text-success"
                >
                  {checked}
                </p>
              )
            )}
          </CardContent>
        </Card>
      </section>

      {passwordDialogOpen && access.session && (
        <PasswordChangeDialog
          key={sessionId}
          session={access.session}
          limits={
            shellAccessValue?.constraints ??
            access.passwordLimits ??
            DEFAULT_PASSWORD_LIMITS
          }
          onCompleted={() => {
            if (
              !shouldAcceptMandatoryCompletion(
                mandatorySessionId,
                access.session?.identity()?.session_id ?? null,
              )
            )
              return;
            onPasswordChanged();
          }}
          onClose={onClosePasswordDialog}
        />
      )}

      {isAdmin && <DefaultPoliciesPanel access={access} />}
      {showModels && <ModelsPanel />}
      {showBackup && <BackupPanel />}
      {configuration.profile === "standalone" && updatesAvailable() && (
        <UpdatePanel />
      )}
      {access.session && (
        <StaffAccounts
          session={access.session}
          blocked={!!snapshot.message}
          recheckMs={DATA_REFRESH_MS}
        />
      )}
    </div>
  );
}
