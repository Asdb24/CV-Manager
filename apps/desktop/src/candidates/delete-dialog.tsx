import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { deletedIds, type DeleteTarget } from "../deletion/run";
import { DeleteRunView } from "../deletion/run-view";
import { useDeleteRun } from "../deletion/use-delete-run";
import {
  ERASE_CONFIRMATION,
  ERASE_WARNING,
  confirmationMatches,
  multiEraseWarning,
  removeCandidate,
} from "./erasure-model";

export function DeleteCandidatesDialog({
  session,
  targets,
  onClose,
  onKept,
}: {
  session: MemorySessionState;
  targets: readonly DeleteTarget[];
  onClose: (deletedIds: readonly string[]) => void;
  onKept?: (() => void) | undefined;
}) {
  const remove = useCallback(
    (target: DeleteTarget) => removeCandidate(session, target),
    [session],
  );
  const { run, running, stopping, start, resume, stop } = useDeleteRun(remove);
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const opener = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const closedRef = useRef(false);
  const runRef = useRef(run);
  runRef.current = run;
  const runningRef = useRef(running);
  runningRef.current = running;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    return () => {
      if (!closedRef.current && runningRef.current && runRef.current) {
        closedRef.current = true;
        stop();
        onCloseRef.current(deletedIds(runRef.current));
      }
    };
  }, [stop]);

  function handleClose() {
    if (running || closedRef.current) return;
    closedRef.current = true;
    const ids = run ? deletedIds(run) : [];
    onClose(ids);
    if (ids.length === 0 && run && run.kept.length > 0) onKept?.();
  }

  const single = targets.length === 1;

  return (
    <Dialog
      open={true}
      onOpenChange={(next) => {
        if (!next && !running) handleClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="candidate-erasure-dialog max-w-lg"
        showCloseButton={!running}
        onEscapeKeyDown={(event) => {
          if (running) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (running) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (
            opener.current instanceof HTMLElement &&
            opener.current.isConnected
          ) {
            event.preventDefault();
            opener.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {single
              ? "Xóa vĩnh viễn dữ liệu ứng viên"
              : `Xóa vĩnh viễn ${String(targets.length)} ứng viên`}
          </DialogTitle>
          <DialogDescription>
            {single ? ERASE_WARNING : multiEraseWarning(targets.length)}
          </DialogDescription>
        </DialogHeader>
        {run === null ? (
          <form
            className="candidate-erasure-form space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (confirmationMatches(typed)) void start(targets);
            }}
          >
            <div
              tabIndex={0}
              role="region"
              aria-label="Danh sách ứng viên sẽ bị xóa"
              className="max-h-48 overflow-y-auto rounded-[var(--radius)] border border-border bg-muted/40 px-3 py-2 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <ul className="m-0 list-disc space-y-1 pl-5 text-sm text-foreground">
                {targets.map((target) => (
                  <li key={target.id}>{target.label}</li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={inputId}>
                Nhập {ERASE_CONFIRMATION} để xác nhận
              </Label>
              <Input
                id={inputId}
                autoComplete="off"
                value={typed}
                onChange={(event) => {
                  setTyped(event.target.value);
                }}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  handleClose();
                }}
              >
                Đóng
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={!confirmationMatches(typed)}
              >
                {single
                  ? "Xóa vĩnh viễn"
                  : `Xóa ${String(targets.length)} ứng viên`}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <DeleteRunView
              run={run}
              running={running}
              stopping={stopping}
              noun="ứng viên"
              onStop={stop}
              onResume={() => {
                void resume();
              }}
            />
            {!running && (
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    handleClose();
                  }}
                >
                  Đóng
                </Button>
              </DialogFooter>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
