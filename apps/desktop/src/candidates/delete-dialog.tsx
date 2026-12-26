import { useCallback, useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { DialogFooter } from "@cv/ui/components/ui/dialog";
import {
  ConfirmDeleteField,
  DeleteDialog,
  DeleteTargetList,
} from "../deletion/dialog-parts";
import { deletedIds, keptIds, type DeleteTarget } from "../deletion/run";
import { DeleteRunView } from "../deletion/run-view";
import { useDeleteRun } from "../deletion/use-delete-run";
import {
  ERASE_WARNING,
  confirmationMatches,
  multiEraseWarning,
  removeCandidate,
} from "./erasure-model";

export function DeleteCandidatesDialog({
  session,
  targets,
  onClose,
  onReload,
}: {
  session: MemorySessionState;
  targets: readonly DeleteTarget[];
  onClose: (deletedIds: readonly string[], keptIds: readonly string[]) => void;
  onReload?: (() => void) | undefined;
}) {
  const remove = useCallback(
    (target: DeleteTarget, retried: boolean) =>
      removeCandidate(session, target, undefined, retried),
    [session],
  );
  const { run, running, stopping, start, resume, stop } = useDeleteRun(remove);
  const [typed, setTyped] = useState("");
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
        onCloseRef.current(deletedIds(runRef.current), keptIds(runRef.current));
      }
    };
  }, [stop]);

  function handleClose() {
    if (running || closedRef.current) return;
    closedRef.current = true;
    const ids = run ? deletedIds(run) : [];
    const kept = run ? keptIds(run) : [];
    onClose(ids, kept);
    if (ids.length === 0 && run !== null) onReload?.();
  }

  const single = targets.length === 1;

  return (
    <DeleteDialog
      className="candidate-erasure-dialog"
      title={
        single
          ? "Xóa vĩnh viễn dữ liệu ứng viên"
          : `Xóa vĩnh viễn ${String(targets.length)} ứng viên`
      }
      description={single ? ERASE_WARNING : multiEraseWarning(targets.length)}
      busy={running}
      onClose={handleClose}
    >
      {run === null ? (
        <form
          className="candidate-erasure-form space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (confirmationMatches(typed)) void start(targets);
          }}
        >
          <DeleteTargetList
            label="Danh sách ứng viên sẽ bị xóa"
            items={targets.map((target) => ({
              id: target.id,
              text: target.label,
            }))}
          />
          <ConfirmDeleteField value={typed} onChange={setTyped} />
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
    </DeleteDialog>
  );
}
