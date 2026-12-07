import { useCallback, useEffect, useId, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/reference/components/ui/dialog";
import { Input } from "@cv/ui/reference/components/ui/input";
import { formatTimestamp } from "../format";
import {
  DUE_INTRO,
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
  | { kind: "confirm"; typed: string; failure: string | null }
  | { kind: "erasing" }
  | { kind: "done"; receipt: ErasureReceipt };

/**
 * "Xóa vĩnh viễn dữ liệu" on a candidate, for an admin whose erasure policy allows it. The admin
 * types XÓA to unlock the button; the receipt says whether the files on disk are gone too.
 */
export function EraseCandidate({
  session,
  candidateId,
  disabled,
  onErased,
}: {
  session: MemorySessionState;
  candidateId: string;
  disabled: boolean;
  /** The candidate no longer exists: leave its view. */
  onErased: () => void;
}) {
  const [step, setStep] = useState<Step>({ kind: "closed" });
  const inputId = useId();
  const erase = useCallback(() => {
    setStep({ kind: "erasing" });
    eraseCandidate(session, candidateId).then(
      (receipt) => {
        setStep({ kind: "done", receipt });
      },
      (error: unknown) => {
        setStep({
          kind: "confirm",
          typed: "",
          failure:
            error instanceof ErasureRequestError
              ? error.message
              : ERASURE_FAILED,
        });
      },
    );
  }, [session, candidateId]);
  const open = step.kind !== "closed";
  return (
    <section className="candidate-erasure" aria-label="Xóa dữ liệu ứng viên">
      <Button
        type="button"
        variant="destructive"
        disabled={disabled}
        onClick={() => {
          setStep({ kind: "confirm", typed: "", failure: null });
        }}
      >
        Xóa vĩnh viễn dữ liệu
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next || step.kind === "erasing") return;
          if (step.kind === "done") onErased();
          setStep({ kind: "closed" });
        }}
      >
        <DialogContent
          className="candidate-erasure-dialog"
          showCloseButton={step.kind !== "erasing"}
        >
          <DialogHeader>
            <DialogTitle>Xóa vĩnh viễn dữ liệu ứng viên</DialogTitle>
            <DialogDescription>{ERASE_WARNING}</DialogDescription>
          </DialogHeader>
          {step.kind === "done" ? (
            <p role="status">{receiptText(step.receipt)}</p>
          ) : (
            <form
              className="candidate-erasure-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (step.kind === "confirm" && confirmationMatches(step.typed))
                  erase();
              }}
            >
              <label htmlFor={inputId}>
                Nhập {ERASE_CONFIRMATION} để xác nhận
              </label>
              <Input
                id={inputId}
                autoComplete="off"
                value={step.kind === "confirm" ? step.typed : ""}
                disabled={step.kind === "erasing"}
                onChange={(event) => {
                  setStep({
                    kind: "confirm",
                    typed: event.target.value,
                    failure: null,
                  });
                }}
              />
              {step.kind === "confirm" && step.failure && (
                <p role="alert" className="application-feedback">
                  {step.failure}
                </p>
              )}
              {step.kind === "erasing" && (
                <p role="status">Đang xóa dữ liệu…</p>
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

type DueState =
  | { kind: "loading" }
  | { kind: "ready"; due: ErasureDue }
  | { kind: "failed"; message: string };

/**
 * For admins: the candidates whose consent has expired or been withdrawn. Each row opens the
 * candidate, where the erase button is. Nothing is erased from here.
 */
export function ErasureDuePanel({
  session,
  refreshKey,
  onOpen,
}: {
  session: MemorySessionState;
  refreshKey: number;
  onOpen: (candidateId: string) => void;
}) {
  const [state, setState] = useState<DueState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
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
    <section
      className="paper-panel erasure-due"
      aria-label="Hồ sơ hết hạn đồng ý"
    >
      <h2>Hồ sơ hết hạn đồng ý</h2>
      <p className="cv-muted">{DUE_INTRO}</p>
      {state.kind === "loading" && <p role="status">Đang tải danh sách…</p>}
      {state.kind === "failed" && (
        <div role="alert">
          <p>{state.message}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            Thử lại
          </Button>
        </div>
      )}
      {state.kind === "ready" && (
        <>
          {state.due.files_pending > 0 && (
            <p className="cv-muted">
              Còn {state.due.files_pending} lần xóa đang chờ xóa tệp CV trên
              máy.
            </p>
          )}
          {state.due.items.length === 0 ? (
            <p>Không có hồ sơ nào hết hạn đồng ý.</p>
          ) : (
            <ul className="erasure-due-list">
              {state.due.items.map((item) => (
                <li key={item.candidate_id}>
                  <div>
                    <strong>{shortCandidateId(item.candidate_id)}</strong> ·{" "}
                    {dueStatusText(item)} từ{" "}
                    <time dateTime={item.consent_ended_at}>
                      {formatTimestamp(item.consent_ended_at)}
                    </time>
                    <br />
                    <span className="cv-muted">
                      {item.applications > 0
                        ? `${String(item.applications)} hồ sơ ứng tuyển: ${item.positions.join(", ")}`
                        : "Chưa có hồ sơ ứng tuyển"}
                      {item.erasure_allowed
                        ? ""
                        : " · Chính sách xóa của hồ sơ chưa cho phép xóa"}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      onOpen(item.candidate_id);
                    }}
                  >
                    Mở hồ sơ
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
