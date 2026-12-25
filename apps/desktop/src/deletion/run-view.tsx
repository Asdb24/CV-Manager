import { Button } from "@cv/ui/components/ui/button";
import { Progress } from "@cv/ui/components/ui/progress";
import { deletedIds, finished, type DeleteRun } from "./run";

export function DeleteRunView({
  run,
  running,
  stopping,
  noun,
  onStop,
  onResume,
  hasNextStep = false,
  resumeDisabled = false,
}: {
  run: DeleteRun;
  running: boolean;
  stopping: boolean;
  noun: "ứng viên" | "công ty";
  onStop: () => void;
  onResume: () => void;
  hasNextStep?: boolean | undefined;
  resumeDisabled?: boolean | undefined;
}) {
  const total = run.targets.length;
  const done = finished(run);
  const stoppedBeforeNext = done && run.stopped && hasNextStep;
  const complete = !running && done && !stoppedBeforeNext;
  const deletedCount = deletedIds(run).length;
  const remaining = total - run.position;
  const currentTarget = run.targets[run.position];

  return (
    <div className="space-y-3">
      <Progress
        value={run.position}
        max={Math.max(1, total)}
        aria-label={`Tiến độ xóa ${noun}`}
      />
      {running ? (
        <p role="status" className="m-0 text-sm text-foreground">
          {stopping
            ? "Đang dừng sau mục này…"
            : `Đang xóa ${String(Math.min(run.position + 1, total))} trên ${String(total)} ${noun}: ${currentTarget?.label ?? ""}`}
        </p>
      ) : run.interruption !== null ? (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
        >
          {run.interruption} Đã xóa {String(deletedCount)} trên {String(total)}{" "}
          {noun}. Bấm Tiếp tục xóa để làm tiếp phần còn lại.
        </p>
      ) : !complete ? (
        <p role="status" className="m-0 text-sm text-foreground">
          Đã dừng. Đã xóa {String(deletedCount)} trên {String(total)} {noun};
          còn {String(remaining)} chưa xóa.
        </p>
      ) : (
        <p role="status" className="m-0 text-sm text-foreground">
          Đã xóa vĩnh viễn {String(deletedCount)} {noun}.
        </p>
      )}
      {run.filesPending > 0 && (
        <p className="m-0 text-sm text-muted-foreground">
          Một số tệp CV trên máy chưa xóa xong. Ứng dụng sẽ xóa tiếp khi quản
          trị viên mở danh sách hết hạn đồng ý.
        </p>
      )}
      {run.kept.length > 0 && (
        <div className="space-y-1.5">
          <p className="m-0 text-sm font-medium text-foreground">
            {String(run.kept.length)} {noun} chưa xóa được:
          </p>
          <ul className="m-0 max-h-40 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-muted-foreground">
            {run.kept.map((item) => (
              <li key={item.target.id}>
                <span className="font-medium text-foreground">
                  {item.target.label}
                </span>
                : {item.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {running ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={stopping}
            onClick={onStop}
          >
            Dừng
          </Button>
        </div>
      ) : !complete ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="destructive"
            disabled={resumeDisabled}
            onClick={onResume}
          >
            Tiếp tục xóa
          </Button>
        </div>
      ) : null}
    </div>
  );
}
