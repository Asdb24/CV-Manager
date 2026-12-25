import { useEffect, useMemo, useRef, useState } from "react";
import {
  ApplicationRepository,
  ApplicationRequestError,
  applicationFailure,
  type Application,
  type ApplicationConstraints,
} from "@cv/api-client/application";
import {
  staffAccessMatches,
  staffAuthorityKey,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import type { Candidate } from "../../candidates/client";
import { stageChoices } from "../commands";
import { StageDialog } from "../stage-dialog";
import { useApplicationCommand } from "../use-application-command";

const LOAD_STAGE_ERROR =
  "Chưa đọc được thông tin để chuyển giai đoạn. Kiểm tra kết nối rồi thử lại.";

type CachedConstraints = {
  session: MemorySessionState;
  authority: string | null;
  candidateId: string;
  value: ApplicationConstraints;
};

/**
 * Stage badge or interactive stage-move button in the review header.
 * Shares `useApplicationCommand` with the candidate profile workspace so stage
 * moves stay idempotent and never discard unsaved scoring work.
 */
export function StageControl({
  session,
  application,
  candidate,
  access,
  blocked,
  onMoved,
  onAccessLost,
}: {
  session: MemorySessionState;
  application: Application;
  candidate: Candidate;
  access: StaffAccess;
  blocked: boolean;
  onMoved: (application: Application) => void;
  onAccessLost?: (() => void) | undefined;
}) {
  const authority = staffAuthorityKey(session);
  const canRead =
    !blocked &&
    staffAccessMatches(session, access) &&
    access.permissions.includes("candidate.read") &&
    candidate.consent_status === "active" &&
    candidate.archived_at === null;
  const canWrite = canRead && access.permissions.includes("candidate.write");
  const choices = stageChoices(application.stage, access.identity.role);
  const editable = canWrite && choices.length > 0;
  const repository = useMemo(
    () => new ApplicationRepository(session),
    [session, authority],
  );

  const [open, setOpen] = useState(false);
  const [constraints, setConstraints] = useState<CachedConstraints | null>(
    null,
  );
  const [loadingConstraints, setLoadingConstraints] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [reloadError, setReloadError] =
    useState<ApplicationRequestError | null>(null);
  const [success, setSuccess] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const constraintsAbort = useRef<AbortController | null>(null);
  const reloadAbort = useRef<AbortController | null>(null);

  const cachedConstraints =
    constraints &&
    constraints.session === session &&
    constraints.authority === authority &&
    constraints.candidateId === candidate.id
      ? constraints.value
      : null;

  useEffect(() => {
    constraintsAbort.current?.abort();
    constraintsAbort.current = null;
    reloadAbort.current?.abort();
    reloadAbort.current = null;
    setOpen(false);
    setLoadingConstraints(false);
    setReloading(false);
    setErrorText("");
    setReloadError(null);
    setSuccess("");
    return () => {
      constraintsAbort.current?.abort();
      constraintsAbort.current = null;
      reloadAbort.current?.abort();
      reloadAbort.current = null;
    };
  }, [session, authority, candidate.id, application.id]);

  const cmd = useApplicationCommand({
    session,
    repository,
    candidate,
    canRead,
    canWrite,
    selection: application.id,
    onDone: (operation, result) => {
      if (operation.kind === "move" && operation.id === application.id) {
        onMoved(result.application);
        setOpen(false);
        setErrorText("");
        setReloadError(null);
        setSuccess(
          `Đã chuyển sang giai đoạn ${result.application.stage_label}.`,
        );
      }
    },
    onFailed: (error) => {
      if (error.status === 403) {
        setOpen(false);
        setReloadError(null);
        onAccessLost?.();
      }
    },
  });

  async function handleOpen() {
    if (loadingConstraints || cmd.working) return;
    setErrorText("");
    setReloadError(null);
    setSuccess("");
    if (!cmd.command) cmd.clearFailure();
    if (cachedConstraints) {
      setOpen(true);
      return;
    }
    constraintsAbort.current?.abort();
    const controller = new AbortController();
    constraintsAbort.current = controller;
    setLoadingConstraints(true);
    try {
      const page = await repository.list(candidate.id, null, controller.signal);
      if (controller.signal.aborted) return;
      setConstraints({
        session,
        authority,
        candidateId: candidate.id,
        value: page.constraints,
      });
      setOpen(true);
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        return;
      const observed = applicationFailure(error);
      if (observed.status === 403) {
        setErrorText(observed.record.message);
        onAccessLost?.();
      } else {
        setErrorText(LOAD_STAGE_ERROR);
      }
    } finally {
      if (constraintsAbort.current === controller) {
        constraintsAbort.current = null;
        setLoadingConstraints(false);
      }
    }
  }

  async function handleReload() {
    if (reloading || cmd.working) return;
    reloadAbort.current?.abort();
    const controller = new AbortController();
    reloadAbort.current = controller;
    setReloading(true);
    setErrorText("");
    setReloadError(null);
    try {
      const fresh = await repository.get(application.id, controller.signal);
      if (controller.signal.aborted) return;
      onMoved(fresh);
      setOpen(false);
      cmd.clearFailure();
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        return;
      const observed = applicationFailure(error);
      if (observed.status === 403) {
        setOpen(false);
        setErrorText(observed.record.message);
        onAccessLost?.();
      } else {
        setReloadError(
          new ApplicationRequestError(
            cmd.failure?.status === 409 ? 409 : observed.status,
            {
              code: observed.record.code,
              message: LOAD_STAGE_ERROR,
              field: null,
            },
          ),
        );
      }
    } finally {
      if (reloadAbort.current === controller) {
        reloadAbort.current = null;
        setReloading(false);
      }
    }
  }

  function restoreFocus() {
    if (triggerRef.current?.isConnected && !triggerRef.current.disabled) {
      triggerRef.current.focus();
      return;
    }
    if (typeof document !== "undefined") {
      document.querySelector<HTMLElement>("h1")?.focus();
    }
  }

  const sameCandidate = cmd.command?.candidateId === candidate.id;
  const blockedByOtherCommand =
    !!cmd.command &&
    !(cmd.command.kind === "move" && cmd.command.id === application.id);
  const alertMessage =
    errorText || (!open && cmd.failure ? cmd.failure.record.message : "");

  return (
    <div className="flex flex-wrap items-center gap-2">
      {editable ? (
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          size="sm"
          disabled={loadingConstraints || cmd.working || blockedByOtherCommand}
          onClick={() => {
            void handleOpen();
          }}
        >
          {application.stage_label} · Chuyển giai đoạn
        </Button>
      ) : (
        <Badge variant="secondary" className="whitespace-nowrap">
          {application.stage_label}
        </Badge>
      )}
      {success && (
        <span
          role="status"
          className="text-xs font-medium text-muted-foreground"
        >
          {success}
        </span>
      )}
      {alertMessage && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-2.5 py-1 text-xs font-medium text-destructive-soft-fg"
        >
          {alertMessage}
        </p>
      )}
      {cmd.command && !open && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-border bg-muted px-2.5 py-1 text-xs text-foreground"
        >
          <span>
            {cmd.working || cmd.command.active
              ? "Đang chờ kết quả chuyển giai đoạn."
              : sameCandidate
                ? "Chưa biết đã chuyển giai đoạn chưa. Bấm Kiểm tra lại để xác nhận lần gửi trước."
                : "Đang có thao tác ứng tuyển chưa rõ kết quả ở ứng viên khác."}
          </span>
          {sameCandidate ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={cmd.working || cmd.command.active || !canWrite}
              onClick={() => {
                cmd.retry();
              }}
            >
              Kiểm tra lại
            </Button>
          ) : (
            <Button variant="outline" size="xs" asChild>
              <a
                href={`#candidates/${encodeURIComponent(cmd.command.candidateId)}`}
              >
                Mở ứng viên của thao tác
              </a>
            </Button>
          )}
        </div>
      )}
      {open && cachedConstraints && (
        <StageDialog
          record={application}
          constraints={cachedConstraints}
          role={access.identity.role}
          pending={cmd.working || reloading}
          locked={!!cmd.command}
          error={reloadError ?? cmd.failure}
          onClose={() => {
            if (!cmd.working && !reloading) {
              setOpen(false);
              setReloadError(null);
            }
          }}
          onReload={() => {
            void handleReload();
          }}
          onRetry={() => {
            setReloadError(null);
            cmd.retry();
          }}
          onRestoreFocus={restoreFocus}
          onSubmit={(body) => {
            setReloadError(null);
            cmd.begin({ kind: "move", base: application, body });
          }}
        />
      )}
    </div>
  );
}
