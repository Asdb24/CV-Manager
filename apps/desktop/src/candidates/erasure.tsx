import { useCallback, useEffect, useId, useRef, useState } from "react";
import { IconTrash } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { InfoHint } from "@cv/ui/components/ui/info-hint";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { formatTimestamp } from "../format";
import {
  DUE_INTRO,
  ERASED_BEFORE,
  ERASE_CONFIRMATION,
  ERASE_WARNING,
  ERASURE_FAILED,
  ErasureRequestError,
  confirmationMatches,
  dueStatusText,
  eraseCandidate,
  listErasureDue,
  receiptText,
  shortCandidateId,
  type ErasureDue,
  type ErasureReceipt,
} from "./erasure-model";

type Step =
  | { kind: "closed" }
  | {
      kind: "confirm";
      revision: number;
      typed: string;
      failure: string | null;
      stale: boolean;
    }
  | { kind: "erasing"; revision: number }
  /** Erased; `receipt` is null when the server says the data was already gone. */
  | { kind: "done"; receipt: ErasureReceipt | null };

/**
 * "Xóa vĩnh viễn dữ liệu" on a candidate, for an admin whose erasure policy allows it. The admin
 * types XÓA to unlock the button; the receipt says whether the files on disk are gone too.
 */
export function EraseCandidate({
  session,
  candidateId,
  expectedRevision,
  disabled,
  onErased,
  onStale,
  label = "Xóa vĩnh viễn dữ liệu",
}: {
  session: MemorySessionState;
  candidateId: string;
  expectedRevision: number;
  disabled: boolean;
  /** The candidate no longer exists: leave its view. */
  onErased: () => void;
  /** The candidate changed since it was loaded: reload before trying again. */
  onStale?: (() => void) | undefined;
  label?: string;
}) {
  const [step, setStep] = useState<Step>({ kind: "closed" });
  const opener = useRef<HTMLElement | null>(null);
  const inputId = useId();
  const erase = useCallback(
    (revision: number) => {
      setStep({ kind: "erasing", revision });
      eraseCandidate(session, candidateId, revision).then(
        (receipt) => {
          setStep({ kind: "done", receipt });
        },
        (error: unknown) => {
          // An earlier attempt may have erased it before its answer was lost.
          if (
            error instanceof ErasureRequestError &&
            error.code === "CANDIDATE_NOT_FOUND"
          ) {
            setStep({ kind: "done", receipt: null });
            return;
          }
          const stale =
            error instanceof ErasureRequestError &&
            error.code === "CANDIDATE_REVISION_CONFLICT";
          setStep({
            kind: "confirm",
            revision,
            typed: "",
            failure:
              error instanceof ErasureRequestError
                ? error.message
                : ERASURE_FAILED,
            stale,
          });
        },
      );
    },
    [session, candidateId],
  );
  const open = step.kind !== "closed";
  return (
    <section
      className="candidate-erasure my-1"
      aria-label="Xóa dữ liệu ứng viên"
    >
      <Button
        type="button"
        variant="destructive"
        disabled={disabled}
        onClick={(event) => {
          opener.current = event.currentTarget;
          setStep({
            kind: "confirm",
            revision: expectedRevision,
            typed: "",
            failure: null,
            stale: false,
          });
        }}
      >
        <IconTrash className="size-4" aria-hidden="true" />
        {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next || step.kind === "erasing") return;
          if (step.kind === "done") onErased();
          else if (step.kind === "confirm" && step.stale) onStale?.();
          setStep({ kind: "closed" });
        }}
      >
        <DialogContent
          data-cv-screen=""
          className="candidate-erasure-dialog max-w-lg"
          showCloseButton={step.kind !== "erasing"}
          onEscapeKeyDown={(event) => {
            if (step.kind === "erasing") event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (step.kind === "erasing") event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            if (opener.current?.isConnected) {
              event.preventDefault();
              opener.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Xóa vĩnh viễn dữ liệu ứng viên</DialogTitle>
            <DialogDescription>{ERASE_WARNING}</DialogDescription>
          </DialogHeader>
          {step.kind === "done" ? (
            <p role="status" className="text-sm text-foreground">
              {step.receipt ? receiptText(step.receipt) : ERASED_BEFORE}
            </p>
          ) : step.kind === "confirm" && step.stale ? (
            <>
              <p
                role="alert"
                className="application-feedback m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
              >
                {step.failure}
              </p>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setStep({ kind: "closed" });
                    onStale?.();
                  }}
                >
                  {onStale ? "Tải lại" : "Đóng"}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <form
              className="candidate-erasure-form space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  step.kind === "confirm" &&
                  !step.stale &&
                  confirmationMatches(step.typed)
                )
                  erase(step.revision);
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={inputId}>
                  Nhập {ERASE_CONFIRMATION} để xác nhận
                </Label>
                <Input
                  id={inputId}
                  autoComplete="off"
                  value={step.kind === "confirm" ? step.typed : ""}
                  disabled={step.kind === "erasing"}
                  onChange={(event) => {
                    if (step.kind !== "confirm") return;
                    setStep({
                      ...step,
                      typed: event.target.value,
                      failure: null,
                    });
                  }}
                />
              </div>
              {step.kind === "confirm" && step.failure && (
                <p
                  role="alert"
                  className="application-feedback m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
                >
                  {step.failure}
                </p>
              )}
              {step.kind === "erasing" && (
                <p role="status" className="m-0 text-sm text-muted-foreground">
                  Đang xóa dữ liệu…
                </p>
              )}
              <DialogFooter>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={
                    step.kind !== "confirm" || !confirmationMatches(step.typed)
                  }
                >
                  Xóa vĩnh viễn
                </Button>
              </DialogFooter>
            </form>
          )}
          {step.kind === "done" && (
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStep({ kind: "closed" });
                  onErased();
                }}
              >
                Đóng
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

export type ErasureDueState =
  | { kind: "loading" }
  | { kind: "ready"; due: ErasureDue }
  | { kind: "failed"; message: string };

/** Presentational view for `ErasureDuePanel` (loading, error, empty, and due list). */
export function ErasureDueView({
  state,
  session,
  disabled,
  onRetry,
  onOpen,
  onErased,
}: {
  state: ErasureDueState;
  session: MemorySessionState;
  disabled: boolean;
  onRetry: () => void;
  onOpen: (candidateId: string) => void;
  onErased: (candidateId: string) => void;
}) {
  return (
    <Card>
      <section className="erasure-due" aria-label="Hồ sơ hết hạn đồng ý">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
              Hồ sơ hết hạn đồng ý
            </h2>
            <InfoHint label="Thông tin Hồ sơ hết hạn đồng ý">
              {DUE_INTRO}
            </InfoHint>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {state.kind === "loading" && (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              Đang tải danh sách…
            </p>
          )}
          {state.kind === "failed" && (
            <div
              role="alert"
              className="space-y-2 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft p-3.5 text-sm text-destructive-soft-fg"
            >
              <p className="m-0">{state.message}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
              >
                Thử lại
              </Button>
            </div>
          )}
          {state.kind === "ready" && (
            <>
              {state.due.files_pending > 0 && (
                <p className="m-0 text-sm text-muted-foreground">
                  Còn {state.due.files_pending} lần xóa đang chờ xóa tệp CV trên
                  máy.
                </p>
              )}
              {state.due.items.length === 0 ? (
                <p className="m-0 text-sm text-muted-foreground">
                  Không có hồ sơ nào hết hạn đồng ý.
                </p>
              ) : (
                <ul className="erasure-due-list m-0 list-none divide-y divide-border p-0">
                  {state.due.items.map((item) => {
                    const endedText = item.consent_ended_at
                      ? formatTimestamp(item.consent_ended_at)
                      : null;
                    return (
                      <li
                        key={item.candidate_id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0 text-sm">
                          <strong className="font-semibold text-foreground tabular-nums">
                            {shortCandidateId(item.candidate_id)}
                          </strong>{" "}
                          · {dueStatusText(item)}
                          {item.consent_ended_at && endedText && (
                            <>
                              {" "}
                              từ{" "}
                              <time
                                dateTime={item.consent_ended_at}
                                className={
                                  /^\d/u.test(endedText)
                                    ? "font-mono text-xs tabular-nums"
                                    : "text-xs"
                                }
                              >
                                {endedText}
                              </time>
                            </>
                          )}
                          <br />
                          <span className="text-xs text-muted-foreground">
                            {item.applications > 0
                              ? `${String(item.applications)} hồ sơ ứng tuyển: ${item.positions.join(", ")}`
                              : "Chưa có hồ sơ ứng tuyển"}
                            {item.erasure_allowed
                              ? ""
                              : " · Chính sách xóa của hồ sơ không cho phép xóa"}
                          </span>
                        </div>
                        <div className="erasure-due-actions flex flex-wrap items-center gap-2 [&_.candidate-erasure]:my-0">
                          {item.openable && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                onOpen(item.candidate_id);
                              }}
                            >
                              Mở hồ sơ
                            </Button>
                          )}
                          {item.erasure_allowed && (
                            <EraseCandidate
                              session={session}
                              candidateId={item.candidate_id}
                              expectedRevision={item.revision}
                              disabled={disabled}
                              label="Xóa vĩnh viễn"
                              onErased={() => {
                                onErased(item.candidate_id);
                              }}
                              onStale={onRetry}
                            />
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </CardContent>
      </section>
    </Card>
  );
}

/**
 * For admins: the candidates due for erasure (consent expired or withdrawn, or a pinned policy
 * not live). Each row erases its candidate, after the same typed confirmation; a row the server
 * marks `openable` can also be opened to look at what is left of the record first.
 */
export function ErasureDuePanel({
  session,
  refreshKey,
  disabled,
  onOpen,
  onErased,
}: {
  session: MemorySessionState;
  /** Changes when the list may have changed: after an erasure, a withdrawal, a reload. */
  refreshKey: string;
  disabled: boolean;
  onOpen: (candidateId: string) => void;
  onErased: (candidateId: string) => void;
}) {
  const [state, setState] = useState<ErasureDueState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    // A stale list could offer a candidate that was just erased.
    setState({ kind: "loading" });
    listErasureDue(session, controller.signal).then(
      (due) => {
        if (!controller.signal.aborted) setState({ kind: "ready", due });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({
            kind: "failed",
            message:
              error instanceof ErasureRequestError
                ? error.message
                : ERASURE_FAILED,
          });
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, refreshKey, attempt]);
  return (
    <ErasureDueView
      state={state}
      session={session}
      disabled={disabled}
      onRetry={() => {
        setAttempt((value) => value + 1);
      }}
      onOpen={onOpen}
      onErased={(candidateId) => {
        setAttempt((value) => value + 1);
        onErased(candidateId);
      }}
    />
  );
}
