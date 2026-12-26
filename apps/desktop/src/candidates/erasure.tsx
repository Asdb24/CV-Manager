import { useEffect, useId, useState } from "react";
import { IconTrash } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import { DELETE_FAILED, type DeleteTarget } from "../deletion/run";
import { FoldButton } from "../fold-button";
import { formatTimestamp } from "../format";
import {
  DUE_INTRO,
  ErasureRequestError,
  candidateTarget,
  dueStatusText,
  listErasureDue,
  shortCandidateId,
  type ErasureDue,
} from "./erasure-model";

/**
 * Trigger for permanent candidate erasure, shared between the detail view and the due list.
 * The workspace owns the single confirmation dialog outside any detail or blocked branch.
 */
export function EraseCandidate({
  candidateId,
  expectedRevision,
  name,
  disabled,
  onDelete,
  label = "Xóa vĩnh viễn dữ liệu",
  variant = "destructive",
  size = "default",
}: {
  candidateId: string;
  expectedRevision: number;
  name?: string | null | undefined;
  disabled: boolean;
  onDelete: (target: DeleteTarget) => void;
  label?: string;
  variant?: "destructive" | "outline";
  size?: "default" | "sm";
}) {
  return (
    <section
      className="candidate-erasure my-1"
      aria-label="Xóa dữ liệu ứng viên"
    >
      <Button
        type="button"
        variant={variant}
        size={size}
        disabled={disabled}
        onClick={() => {
          onDelete(
            candidateTarget({
              id: candidateId,
              display_name: name,
              revision: expectedRevision,
            }),
          );
        }}
      >
        <IconTrash className="size-4" aria-hidden="true" />
        {label}
      </Button>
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
  disabled,
  onRetry,
  onOpen,
  onDelete,
}: {
  state: ErasureDueState;
  disabled: boolean;
  onRetry: () => void;
  onOpen: (candidateId: string) => void;
  onDelete: (target: DeleteTarget) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  if (
    state.kind === "ready" &&
    state.due.items.length === 0 &&
    state.due.files_pending === 0
  ) {
    return null;
  }

  if (state.kind === "loading") {
    return (
      <section className="erasure-due" aria-label="Hồ sơ hết hạn đồng ý">
        <p role="status" className="m-0 text-sm text-muted-foreground">
          Đang tải danh sách…
        </p>
      </section>
    );
  }

  if (state.kind === "failed") {
    return (
      <Card>
        <section className="erasure-due" aria-label="Hồ sơ hết hạn đồng ý">
          <CardContent className="pt-5">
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
          </CardContent>
        </section>
      </Card>
    );
  }

  return (
    <Card>
      <section className="erasure-due" aria-label="Hồ sơ hết hạn đồng ý">
        <CardContent className="space-y-3 py-4">
          {state.due.files_pending > 0 && (
            <p className="m-0 text-sm text-muted-foreground">
              Còn {state.due.files_pending} lần xóa chưa xóa xong tệp CV; ứng
              dụng sẽ tự xóa tiếp.
            </p>
          )}
          {state.due.items.length > 0 && (
            <div>
              <FoldButton
                open={open}
                onToggle={() => {
                  setOpen((was) => !was);
                }}
                controls={panelId}
                className="w-full"
              >
                {`Hồ sơ hết hạn đồng ý (${String(state.due.total)})`}
              </FoldButton>
              <div
                id={panelId}
                hidden={!open}
                className={
                  open
                    ? "mt-3 space-y-3 border-t border-border pt-3"
                    : undefined
                }
              >
                {open && (
                  <>
                    <p className="m-0 text-sm text-muted-foreground">
                      {DUE_INTRO}
                    </p>
                    {state.due.total > state.due.items.length && (
                      <p className="m-0 text-sm text-muted-foreground">
                        Đang hiện {state.due.items.length} hồ sơ hết hạn sớm
                        nhất.
                      </p>
                    )}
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
                                    title={item.consent_ended_at}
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
                                  candidateId={item.candidate_id}
                                  expectedRevision={item.revision}
                                  disabled={disabled}
                                  variant="outline"
                                  size="sm"
                                  label="Xóa vĩnh viễn…"
                                  onDelete={onDelete}
                                />
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </section>
    </Card>
  );
}

/**
 * For admins: the candidates due for erasure (consent expired or withdrawn, or a pinned policy
 * not live). Each row requests erasure through the workspace dialog; a row the server marks
 * `openable` can also be opened to look at what is left of the record first.
 */
export function ErasureDuePanel({
  session,
  refreshKey,
  disabled,
  onOpen,
  onDelete,
}: {
  session: MemorySessionState;
  /** Changes when the list may have changed: after an erasure, a withdrawal, a reload. */
  refreshKey: string;
  disabled: boolean;
  onOpen: (candidateId: string) => void;
  onDelete: (target: DeleteTarget) => void;
}) {
  const [state, setState] = useState<ErasureDueState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    // A stale list could offer a candidate that was just erased.
    setState({ kind: "loading" });
    void listErasureDue(session, controller.signal).then(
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
                : DELETE_FAILED,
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
      disabled={disabled}
      onRetry={() => {
        setAttempt((value) => value + 1);
      }}
      onOpen={onOpen}
      onDelete={onDelete}
    />
  );
}
