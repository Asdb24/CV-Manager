import { useState } from "react";
import type { ClientConfiguration } from "@cv/api-client/configuration";
import type { StaffAccess } from "@cv/api-client/company";
import { Button } from "@cv/ui/reference/components/ui/button";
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
import { dataRefreshMs } from "../refresh";
import { backupAvailable } from "./backup";
import { BackupPanel } from "./backup-panel";
import { modelsAvailable } from "./models";
import { ModelsPanel } from "./models-panel";

/** Rechecks the session on request and says how long it still lasts. */
function SessionRecheck({
  access,
  message,
}: {
  access: DesktopAccess;
  message: string;
}) {
  const [checked, setChecked] = useState("");
  return (
    <>
      <Button
        onClick={() => {
          setChecked("");
          void access.recheck().then((valid) => {
            const expires = access.snapshot().identity?.expires_at;
            if (valid && expires)
              setChecked(
                `Phiên vẫn còn hiệu lực đến ${formatTimestamp(expires)}.`,
              );
          });
        }}
      >
        Kiểm tra lại phiên
      </Button>
      {message ? (
        <p role="status">{message}</p>
      ) : (
        checked && <p role="status">{checked}</p>
      )}
    </>
  );
}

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
  const mandatorySessionId = sessionId ?? null;
  return (
    <>
      <header data-cv-screen="" className="mb-5 min-w-0 space-y-1 pt-2">
        <h1 tabIndex={-1} className="m-0 text-2xl font-bold text-foreground">
          {staffLabels.settings}
        </h1>
        <p className="m-0 text-sm text-muted-foreground">
          Xem tài khoản, quyền và nơi lưu dữ liệu của phiên làm việc.
        </p>
      </header>
      <section className="settings-form paper-panel">
        <h2>Phiên làm việc</h2>
        <dl>
          <dt>Tài khoản</dt>
          <dd>{snapshot.identity?.login_name}</dd>
          {snapshot.identity?.display_name && (
            <>
              <dt>Tên hiển thị</dt>
              <dd>{snapshot.identity.display_name}</dd>
            </>
          )}
          <dt>Vai trò</dt>
          <dd>{role}</dd>
          <dt>Dữ liệu</dt>
          <dd>{connection}</dd>
        </dl>
        <p>Tài khoản và vai trò do quản trị viên quản lý.</p>
        <SessionRecheck access={access} message={snapshot.message} />
        {access.session && (
          <div className="staff-account-actions">
            <Button
              type="button"
              variant="outline"
              onClick={onOpenPasswordDialog}
            >
              Đổi mật khẩu
            </Button>
          </div>
        )}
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
      {snapshot.identity?.role === "admin" && (
        <DefaultPoliciesPanel access={access} />
      )}
      {snapshot.identity?.role === "admin" &&
        configuration.profile === "standalone" &&
        modelsAvailable() && <ModelsPanel />}
      {snapshot.identity?.role === "admin" &&
        configuration.profile === "standalone" &&
        backupAvailable() && <BackupPanel />}
      {access.session && (
        <StaffAccounts
          session={access.session}
          blocked={!!snapshot.message}
          recheckMs={dataRefreshMs(configuration)}
        />
      )}
    </>
  );
}
