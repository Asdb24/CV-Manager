import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  IconCpu,
  IconDatabaseExport,
  IconLock,
  IconUserCircle,
} from "@tabler/icons-react";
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
import { FoldButton } from "../fold-button";
import { formatDate, localDateOf } from "../format";
import { DATA_REFRESH_MS } from "../refresh";
import { backupAvailable } from "./backup";
import { BackupPanel, type BackupPanelState } from "./backup-panel";
import { modelsAvailable } from "./models";
import { ModelsPanel, type ModelsPanelState } from "./models-panel";
import { UpdatePanel } from "./update-panel";
import { updatesAvailable } from "./updates";

function backupSummaryLabel(created: string | null): string {
  if (!created) return "Sao lưu: chưa có bản nào";
  const time = Date.parse(created);
  if (!Number.isFinite(time)) return "Sao lưu: chưa có bản nào";
  const day = formatDate(localDateOf(new Date(time)));
  return day === "Chưa xác định"
    ? "Sao lưu: chưa có bản nào"
    : `Sao lưu: lần gần nhất ${day}`;
}

export function SettingsSection({
  access,
  configuration,
  snapshot,
  shellAccessValue,
  role,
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
  const mandatorySessionId = sessionId ?? null;
  const isAdmin = snapshot.identity?.role === "admin";
  const showModels =
    isAdmin && configuration.profile === "standalone" && modelsAvailable();
  const showBackup =
    isAdmin && configuration.profile === "standalone" && backupAvailable();

  const [modelsState, setModelsState] = useState<ModelsPanelState>({
    loaded: false,
    busy: false,
    ready: false,
    active: false,
    hasResult: false,
  });
  const [modelsOpen, setModelsOpen] = useState(false);
  const modelsCollapsible = modelsState.loaded && modelsState.ready;
  const modelsAttention = modelsState.active || modelsState.hasResult;
  const prevModelsAttention = useRef(false);

  useEffect(() => {
    if (modelsAttention && !prevModelsAttention.current) {
      setModelsOpen(true);
    }
    prevModelsAttention.current = modelsAttention;
  }, [modelsAttention]);

  const handleModelsState = useCallback((next: ModelsPanelState) => {
    setModelsState((prev) =>
      prev.loaded === next.loaded &&
      prev.busy === next.busy &&
      prev.ready === next.ready &&
      prev.active === next.active &&
      prev.hasResult === next.hasResult
        ? prev
        : next,
    );
  }, []);

  const [backupState, setBackupState] = useState<BackupPanelState>({
    lastCreated: null,
    busy: false,
    hasResult: false,
    hasStale: false,
  });
  const [backupOpen, setBackupOpen] = useState(false);
  const backupAttention =
    backupState.busy || backupState.hasResult || backupState.hasStale;
  const prevBackupAttention = useRef(false);

  useEffect(() => {
    if (backupAttention && !prevBackupAttention.current) {
      setBackupOpen(true);
    }
    prevBackupAttention.current = backupAttention;
  }, [backupAttention]);

  const handleBackupState = useCallback((next: BackupPanelState) => {
    setBackupState((prev) =>
      prev.lastCreated === next.lastCreated &&
      prev.busy === next.busy &&
      prev.hasResult === next.hasResult &&
      prev.hasStale === next.hasStale
        ? prev
        : next,
    );
  }, []);

  return (
    <div data-cv-screen="" className="min-w-0 space-y-5">
      <header className="min-w-0 space-y-1 pt-2">
        <h1 tabIndex={-1} className="m-0 text-2xl font-bold text-foreground">
          {staffLabels.settings}
        </h1>
        <p className="m-0 text-sm text-muted-foreground">
          Tài khoản, AI, sao lưu và cập nhật.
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
              Tài khoản của bạn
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
            </dl>

            <p className="m-0 text-sm text-muted-foreground">
              Tài khoản và vai trò do quản trị viên quản lý.
            </p>

            {access.session && (
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onOpenPasswordDialog}
                >
                  <IconLock className="size-4" aria-hidden="true" />
                  Đổi mật khẩu
                </Button>
              </div>
            )}

            {snapshot.message && (
              <p
                role="status"
                className="m-0 rounded-[var(--radius)] border border-warning/45 bg-warning-soft px-3.5 py-2.5 text-sm font-medium text-foreground"
              >
                {snapshot.message}
              </p>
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

      {access.session && (
        <StaffAccounts
          session={access.session}
          blocked={!!snapshot.message}
          recheckMs={DATA_REFRESH_MS}
        />
      )}

      {isAdmin && <DefaultPoliciesPanel access={access} />}

      {showModels && (
        <div className="space-y-3">
          {modelsCollapsible && (
            <Card>
              <div className="px-5 py-1.5">
                <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
                  <FoldButton
                    open={modelsOpen}
                    onToggle={() => {
                      setModelsOpen((open) => !open);
                    }}
                    controls={`${id}-models`}
                    className="w-full text-base font-semibold text-card-foreground"
                  >
                    <span className="flex items-center gap-2">
                      <IconCpu
                        className="size-4 text-[var(--brand-text)]"
                        aria-hidden="true"
                      />
                      AI: đã cài
                    </span>
                  </FoldButton>
                </h2>
              </div>
            </Card>
          )}
          <div id={`${id}-models`} hidden={modelsCollapsible && !modelsOpen}>
            <ModelsPanel onState={handleModelsState} />
          </div>
        </div>
      )}

      {showBackup && (
        <div className="space-y-3">
          <Card>
            <div className="px-5 py-1.5">
              <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
                <FoldButton
                  open={backupOpen}
                  onToggle={() => {
                    setBackupOpen((open) => !open);
                  }}
                  controls={`${id}-backup`}
                  className="w-full text-base font-semibold text-card-foreground"
                >
                  <span className="flex items-center gap-2">
                    <IconDatabaseExport
                      className="size-4 text-[var(--brand-text)]"
                      aria-hidden="true"
                    />
                    {backupSummaryLabel(backupState.lastCreated)}
                  </span>
                </FoldButton>
              </h2>
            </div>
          </Card>
          <div id={`${id}-backup`} hidden={!backupOpen}>
            <BackupPanel onState={handleBackupState} />
          </div>
        </div>
      )}

      {configuration.profile === "standalone" && updatesAvailable() && (
        <UpdatePanel />
      )}
    </div>
  );
}
