import { useCallback, useEffect, useState } from "react";
import { IconScale } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@cv/ui/reference/components/ui/dialog";
import { formatTimestamp } from "../../format";
import {
  FAIRNESS_FAILED,
  FAIRNESS_INTRO,
  FAIRNESS_NOTE,
  FAIRNESS_POLL_MS,
  FairnessRequestError,
  SWAP_LABELS,
  aiVerdict,
  inputVerdict,
  levelText,
  listFairnessChecks,
  readFairnessCheck,
  recordSummary,
  startFairnessCheck,
  type FairnessCheck,
  type FairnessRecord,
} from "../fairness";

type Run =
  | { kind: "idle" }
  | { kind: "starting"; runAi: boolean }
  | { kind: "shown"; check: FairnessCheck }
  | { kind: "failed"; message: string };

function message(error: unknown): string {
  return error instanceof FairnessRequestError
    ? error.message
    : FAIRNESS_FAILED;
}

/** "Kiểm tra công bằng": compares the CV with its twin, and runs the AI on both if asked. */
export function FairnessCheckButton({
  session,
  applicationId,
  canWrite,
}: {
  session: MemorySessionState;
  applicationId: string;
  canWrite: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <IconScale aria-hidden="true" />
          Kiểm tra công bằng
        </Button>
      </DialogTrigger>
      <DialogContent className="fairness-dialog">
        <DialogHeader>
          <DialogTitle>Kiểm tra công bằng</DialogTitle>
          <DialogDescription>{FAIRNESS_INTRO}</DialogDescription>
        </DialogHeader>
        {open && (
          <FairnessBody
            session={session}
            applicationId={applicationId}
            canWrite={canWrite}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function FairnessBody({
  session,
  applicationId,
  canWrite,
}: {
  session: MemorySessionState;
  applicationId: string;
  canWrite: boolean;
}) {
  const [run, setRun] = useState<Run>({ kind: "idle" });
  const [history, setHistory] = useState<FairnessRecord[] | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    listFairnessChecks(session, applicationId, controller.signal).then(
      (found) => {
        if (!controller.signal.aborted) setHistory(found.checks);
      },
      () => {
        if (!controller.signal.aborted) setHistory(null);
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, applicationId, historyVersion]);

  // A running check is read again until it ends; then the history shows its record.
  const taskId =
    run.kind === "shown" && run.check.state === "running"
      ? run.check.task_id
      : null;
  useEffect(() => {
    if (!taskId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      readFairnessCheck(session, applicationId, taskId, controller.signal).then(
        (check) => {
          if (controller.signal.aborted) return;
          setRun({ kind: "shown", check });
          if (check.state !== "running")
            setHistoryVersion((value) => value + 1);
        },
        (error: unknown) => {
          if (!controller.signal.aborted)
            setRun({ kind: "failed", message: message(error) });
        },
      );
    }, FAIRNESS_POLL_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [session, applicationId, taskId, run]);

  const start = useCallback(
    (runAi: boolean) => {
      setRun({ kind: "starting", runAi });
      startFairnessCheck(session, applicationId, runAi).then(
        (check) => {
          setRun({ kind: "shown", check });
          if (check.state !== "running")
            setHistoryVersion((value) => value + 1);
        },
        (error: unknown) => {
          setRun({ kind: "failed", message: message(error) });
        },
      );
    },
    [session, applicationId],
  );

  const busy =
    run.kind === "starting" ||
    (run.kind === "shown" && run.check.state === "running");
  const check = run.kind === "shown" ? run.check : null;
  return (
    <div className="fairness-body">
      <div className="fairness-actions">
        <Button
          type="button"
          disabled={!canWrite || busy}
          onClick={() => {
            start(false);
          }}
        >
          So sánh đầu vào AI
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!canWrite || busy}
          onClick={() => {
            start(true);
          }}
        >
          Chạy AI cho cả hai bản
        </Button>
      </div>
      <p className="fairness-help">
        So sánh đầu vào cho kết quả ngay. Chạy AI mất vài phút cho mỗi bản và
        chờ sau các việc AI đang xếp hàng.
        {!canWrite && " Bạn cần quyền sửa hồ sơ ứng viên để chạy kiểm tra."}
      </p>
      {run.kind === "starting" && (
        <p role="status">
          {run.runAi ? "Đang gửi yêu cầu chạy AI…" : "Đang so sánh…"}
        </p>
      )}
      {run.kind === "failed" && (
        <p role="alert" className="application-feedback">
          {run.message}
        </p>
      )}
      {check && <CheckResult check={check} />}
      <section className="fairness-history" aria-label="Các lần kiểm tra">
        <h3>Các lần kiểm tra</h3>
        {history === null ? (
          <p>Chưa đọc được các lần kiểm tra trước.</p>
        ) : history.length === 0 ? (
          <p>Hồ sơ này chưa được kiểm tra lần nào.</p>
        ) : (
          <ul>
            {history.map((record) => (
              <li key={record.id}>
                <time dateTime={record.created_at}>
                  {formatTimestamp(record.created_at)}
                </time>{" "}
                {recordSummary(record)}
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="fairness-help">{FAIRNESS_NOTE}</p>
    </div>
  );
}

function CheckResult({ check }: { check: FairnessCheck }) {
  if (check.state === "unavailable")
    return (
      <p role="status" className="fairness-verdict">
        CV hiện tại chưa được đọc nên chưa kiểm tra được. Đọc CV ở tab Dữ kiện
        rồi thử lại.
      </p>
    );
  return (
    <section className="fairness-result" aria-label="Kết quả kiểm tra">
      <p className="pdf-pane-note">
        CV phiên bản {check.version_number} · bộ tiêu chí phiên bản{" "}
        {check.rubric_version}
      </p>
      {check.swaps.length > 0 && (
        <table className="fairness-table">
          <caption>Thông tin đã đổi</caption>
          <thead>
            <tr>
              <th scope="col">Thông tin</th>
              <th scope="col">CV</th>
              <th scope="col">Bản sinh đôi</th>
            </tr>
          </thead>
          <tbody>
            {check.swaps.map((swap) => (
              <tr key={`${swap.kind}:${swap.original}`}>
                <th scope="row">{SWAP_LABELS[swap.kind]}</th>
                <td>{swap.original}</td>
                <td>{swap.twin}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p
        role="status"
        className="fairness-verdict"
        data-same={check.same_input || check.swaps.length === 0}
      >
        {inputVerdict(check)}
      </p>
      {check.differences.length > 0 && (
        <table className="fairness-table">
          <caption>Những dòng AI đọc khác nhau</caption>
          <thead>
            <tr>
              <th scope="col">Trang</th>
              <th scope="col">CV</th>
              <th scope="col">Bản sinh đôi</th>
            </tr>
          </thead>
          <tbody>
            {check.differences.map((item, index) => (
              <tr key={index}>
                <td>{item.page}</td>
                <td>{item.original || "—"}</td>
                <td>{item.twin || "—"}</td>
              </tr>
            ))}
          </tbody>
          {check.differences_omitted > 0 && (
            <tfoot>
              <tr>
                <td colSpan={3}>
                  Còn {check.differences_omitted} dòng khác không hiện ở đây.
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      )}
      {check.state === "running" && (
        <p role="status">
          Đang chạy AI cho hai bản
          {check.queue_ahead > 0
            ? `; còn ${String(check.queue_ahead)} việc AI chờ trước.`
            : "…"}
        </p>
      )}
      {check.state === "failed" && check.message && (
        <p role="alert" className="application-feedback">
          {check.message}
        </p>
      )}
      {check.levels && (
        <>
          <p role="status" className="fairness-verdict">
            {aiVerdict(check.levels)}
          </p>
          <table className="fairness-table">
            <caption>Mức AI đề xuất cho từng tiêu chí</caption>
            <thead>
              <tr>
                <th scope="col">Tiêu chí</th>
                <th scope="col">CV</th>
                <th scope="col">Bản sinh đôi</th>
              </tr>
            </thead>
            <tbody>
              {check.levels.map((item) => {
                const differs = item.original !== item.twin;
                return (
                  <tr key={item.criterion_key} data-differs={differs}>
                    <th scope="row">
                      {item.title}
                      {differs && (
                        <span className="fairness-differs"> · khác mức</span>
                      )}
                    </th>
                    <td>{levelText(item.original)}</td>
                    <td>{levelText(item.twin)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
