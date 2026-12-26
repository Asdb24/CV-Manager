import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Progress } from "@cv/ui/components/ui/progress";
import { candidateName } from "../applications/blind";
import { reviewHash } from "../applications/review-route";
import { useBlindScoring } from "../applications/review/blind-pane";
import {
  applyProposalForApplication,
  runApplyProposals,
  type ApplyProposalProgress,
  type ApplyProposalsResult,
  type ApplyProposalTarget,
} from "./apply-proposals";

const CONFIRM_CHECK_LABEL =
  "Tôi đã xem các CV này và đồng ý chấm theo đề xuất của AI";

type Phase =
  | { kind: "confirm" }
  | { kind: "running"; progress: ApplyProposalProgress; stopping: boolean }
  | { kind: "done"; result: ApplyProposalsResult };

/**
 * Confirmation, progress and summary dialog for applying AI proposals to a
 * batch of selected pending applications on one screening board.
 */
export function ApplyProposalsDialog({
  session,
  runId,
  targets,
  returnFocusTo,
  fallbackFocusTo,
  onComplete,
  onClose,
}: {
  session: MemorySessionState;
  runId: string;
  targets: readonly ApplyProposalTarget[];
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  fallbackFocusTo: RefObject<HTMLHeadingElement | null>;
  onComplete: (result: ApplyProposalsResult) => void;
  onClose: () => void;
}) {
  const blindOn = useBlindScoring();
  const confirmId = useId();
  const [confirmed, setConfirmed] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "confirm" });
  const aliveRef = useRef(true);
  const runningRef = useRef(false);
  const stopRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const running = phase.kind === "running";

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stopRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (!running || typeof window === "undefined") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [running]);

  async function start() {
    if (!confirmed || runningRef.current || targets.length === 0) return;
    runningRef.current = true;
    stopRef.current = false;
    setPhase({
      kind: "running",
      progress: { current: 1, done: 0, total: targets.length },
      stopping: false,
    });
    try {
      const result = await runApplyProposals(
        targets,
        (target) => applyProposalForApplication(session, target),
        {
          stopRequested: () => stopRef.current,
          onProgress: (progress) => {
            if (!aliveRef.current) return;
            setPhase((prev) =>
              prev.kind === "running" ? { ...prev, progress } : prev,
            );
          },
        },
      );
      if (!aliveRef.current) return;
      onCompleteRef.current(result);
      setPhase({ kind: "done", result });
    } finally {
      runningRef.current = false;
    }
  }

  function requestStop() {
    stopRef.current = true;
    setPhase((prev) =>
      prev.kind === "running" ? { ...prev, stopping: true } : prev,
    );
  }

  const count = String(targets.length);
  const title =
    phase.kind === "confirm"
      ? `Áp dụng đề xuất AI cho ${count} hồ sơ?`
      : phase.kind === "running"
        ? `Áp dụng đề xuất AI cho ${count} hồ sơ`
        : "Kết quả áp dụng đề xuất AI";
  const description =
    phase.kind === "confirm"
      ? "Thông tin máy đọc từ CV được xác nhận và điểm được lưu theo mức AI đề xuất. Bạn vẫn sửa được từng hồ sơ sau đó."
      : phase.kind === "running"
        ? "Đang áp dụng đề xuất AI lần lượt cho các hồ sơ đã chọn."
        : "Tổng hợp kết quả sau khi áp dụng đề xuất AI.";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !running) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        showCloseButton={!running}
        onEscapeKeyDown={(event) => {
          if (running) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (running) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (typeof document === "undefined") return;
          const opener = returnFocusTo.current;
          if (opener && opener.isConnected && !opener.matches(":disabled")) {
            opener.focus();
            if (document.activeElement === opener) return;
          }
          fallbackFocusTo.current?.focus();
        }}
      >
        <DialogHeader className={running ? "pr-0" : undefined}>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription
            className={phase.kind === "confirm" ? undefined : "sr-only"}
          >
            {description}
          </DialogDescription>
        </DialogHeader>

        {phase.kind === "confirm" && (
          <>
            <label
              htmlFor={confirmId}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground"
            >
              <Checkbox
                id={confirmId}
                aria-label={CONFIRM_CHECK_LABEL}
                checked={confirmed}
                onCheckedChange={(checked) => {
                  setConfirmed(checked === true);
                }}
              />
              <span>{CONFIRM_CHECK_LABEL}</span>
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Hủy
              </Button>
              <Button
                type="button"
                disabled={!confirmed}
                onClick={() => {
                  void start();
                }}
              >
                Áp dụng
              </Button>
            </DialogFooter>
          </>
        )}

        {phase.kind === "running" && (
          <>
            <div className="grid gap-3">
              <Progress
                value={phase.progress.done}
                max={Math.max(1, phase.progress.total)}
                aria-label="Tiến độ áp dụng đề xuất AI"
              />
              <p
                role="status"
                className="m-0 text-sm text-foreground tabular-nums"
              >
                {`Đang áp dụng ${String(phase.progress.current)}/${String(phase.progress.total)}`}
                {phase.stopping ? " · Đang dừng sau hồ sơ hiện tại…" : ""}
              </p>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={phase.stopping}
                onClick={requestStop}
              >
                Dừng
              </Button>
            </DialogFooter>
          </>
        )}

        {phase.kind === "done" && (
          <>
            <div className="grid gap-3">
              <p
                role="status"
                className="m-0 text-sm font-medium text-foreground"
              >
                Đã lưu điểm {String(phase.result.saved.length)} hồ sơ.
              </p>

              {phase.result.interrupted !== null && (
                <p
                  role="alert"
                  className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
                >
                  {phase.result.interrupted}
                </p>
              )}

              {phase.result.remaining.length > 0 && (
                <p className="m-0 text-sm text-muted-foreground">
                  Đã dừng, còn {String(phase.result.remaining.length)} hồ sơ.
                </p>
              )}

              {phase.result.incomplete.length > 0 && (
                <div className="grid gap-1.5">
                  <p className="m-0 text-sm font-medium text-foreground">
                    {String(phase.result.incomplete.length)} hồ sơ còn tiêu chí
                    Chưa rõ nên chưa có tổng điểm:
                  </p>
                  <ul className="m-0 max-h-40 list-disc space-y-1 overflow-y-auto pl-5 text-sm">
                    {phase.result.incomplete.map((item) => (
                      <li key={item.application_id}>
                        <a
                          href={`#${reviewHash(item.application_id, runId)}`}
                          className="font-medium text-[var(--brand-text,#123fc4)] underline underline-offset-4 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                        >
                          {candidateName(item, blindOn, "Chưa xác định")}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {phase.result.skipped.length > 0 && (
                <div className="grid gap-1.5">
                  <p className="m-0 text-sm font-medium text-foreground">
                    {String(phase.result.skipped.length)} hồ sơ chưa áp dụng
                    được:
                  </p>
                  <ul className="m-0 max-h-40 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-muted-foreground">
                    {phase.result.skipped.map((entry) => (
                      <li key={entry.target.application_id}>
                        <span className="font-medium text-foreground">
                          {candidateName(
                            entry.target,
                            blindOn,
                            "Chưa xác định",
                          )}
                        </span>
                        : {entry.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button type="button" onClick={onClose}>
                Đóng
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
