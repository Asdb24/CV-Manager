import { useCallback, useEffect, useRef, useState } from "react";
import { IconScale } from "@tabler/icons-react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { formatTimestamp } from "../../format";
import { SHOW_NAMES_LABEL } from "../blind";
import { useBlindScoring } from "./blind-pane";
import {
  FAIRNESS_FAILED,
  FAIRNESS_INTRO,
  FAIRNESS_NOTE,
  FAIRNESS_POLL_MS,
  FairnessRequestError,
  PASSING_CODES,
  SWAP_LABELS,
  aiVerdict,
  failureText,
  forgetCheck,
  hasComparison,
  inputVerdict,
  levelText,
  listFairnessChecks,
  readFairnessCheck,
  pendingCheck,
  recordSummary,
  rememberCheck,
  startFairnessCheck,
  type FairnessCheck,
  type FairnessRecord,
} from "../fairness";

type Run =
  | { kind: "idle" }
  | { kind: "starting"; runAi: boolean }
  /** A check on screen; `taskId` while its AI run is read again (`check` is null when the
   * dialog took up a run it had left). `notice` says a read failed for a moment. */
  | {
      kind: "shown";
      check: FairnessCheck | null;
      taskId: string | null;
      notice: string | null;
    }
  | { kind: "failed"; message: string };

function shown(check: FairnessCheck): Run {
  return {
    kind: "shown",
    check,
    taskId: check.state === "running" ? check.task_id : null,
    notice: null,
  };
}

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
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={opener}
        type="button"
        variant="outline"
        size="sm"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
        }}
      >
        <IconScale className="size-4" aria-hidden="true" />
        Kiểm tra công bằng
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          data-cv-screen=""
          className="max-h-[calc(100dvh-2rem)] w-[min(48rem,calc(100vw-2rem))] max-w-[min(48rem,calc(100vw-2rem))] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (opener.current?.isConnected) {
              event.preventDefault();
              opener.current.focus();
            }
          }}
        >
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
    </>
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
  const authority = staffAuthorityKey(session);
  // An AI run started before the dialog last closed is taken up again.
  const [run, setRun] = useState<Run>(() => {
    const taskId = pendingCheck(authority, applicationId);
    return taskId
      ? { kind: "shown", check: null, taskId, notice: null }
      : { kind: "idle" };
  });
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

  // A running check is read again until it ends; reading it after it ends records it, and the
  // history then shows it. A read that fails for a moment is tried again.
  const taskId = run.kind === "shown" ? run.taskId : null;
  useEffect(() => {
    if (!taskId) return;
    const controller = new AbortController();
    // A run taken up again is read at once; a failed read waits like any other.
    const first =
      run.kind === "shown" && run.check === null && run.notice === null;
    const timer = window.setTimeout(
      () => {
        readFairnessCheck(
          session,
          applicationId,
          taskId,
          controller.signal,
        ).then(
          (check) => {
            if (controller.signal.aborted) return;
            rememberCheck(authority, applicationId, check);
            setRun(shown(check));
            if (check.state !== "running")
              setHistoryVersion((value) => value + 1);
          },
          (error: unknown) => {
            if (controller.signal.aborted) return;
            if (
              error instanceof FairnessRequestError &&
              !PASSING_CODES.has(error.code)
            ) {
              forgetCheck(authority, applicationId);
              setRun({ kind: "failed", message: error.message });
              return;
            }
            setRun((previous) =>
              previous.kind === "shown"
                ? {
                    ...previous,
                    notice:
                      "Chưa đọc được kết quả lúc này; phần mềm sẽ thử lại.",
                  }
                : previous,
            );
          },
        );
      },
      first ? 0 : FAIRNESS_POLL_MS,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [session, authority, applicationId, taskId, run]);

  const start = useCallback(
    (runAi: boolean) => {
      setRun({ kind: "starting", runAi });
      startFairnessCheck(session, applicationId, runAi).then(
        (check) => {
          rememberCheck(authority, applicationId, check);
          setRun(shown(check));
          if (check.state !== "running")
            setHistoryVersion((value) => value + 1);
        },
        (error: unknown) => {
          setRun({ kind: "failed", message: message(error) });
        },
      );
    },
    [session, authority, applicationId],
  );

  const blindOn = useBlindScoring();
  const busy =
    run.kind === "starting" || (run.kind === "shown" && run.taskId !== null);
  const check = run.kind === "shown" ? run.check : null;
  const compared = check !== null && hasComparison(check);
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={!canWrite || busy}
          onClick={() => {
            start(false);
          }}
        >
          Kiểm tra
        </Button>
        {compared && (
          <Button
            type="button"
            variant="outline"
            disabled={!canWrite || busy}
            onClick={() => {
              start(true);
            }}
          >
            Cho AI chấm thử cả hai bản (mất vài phút)
          </Button>
        )}
      </div>
      <p className="m-0 text-[0.8125rem] text-muted-foreground">
        {compared
          ? "Nếu chạy AI, có thể đóng hộp thoại và mở lại để xem tiếp kết quả."
          : "So sánh phần chữ AI đọc cho kết quả ngay."}
        {!canWrite && " Bạn cần quyền sửa hồ sơ ứng viên để chạy kiểm tra."}
      </p>
      {run.kind === "starting" && (
        <p role="status">
          {run.runAi ? "Đang gửi yêu cầu chạy AI…" : "Đang so sánh…"}
        </p>
      )}
      {run.kind === "failed" && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
        >
          {run.message}
        </p>
      )}
      {run.kind === "shown" && run.check === null && (
        <p role="status">Đang đọc lại lượt chạy AI trước…</p>
      )}
      {run.kind === "shown" && run.notice && (
        <p role="status" className="m-0 text-[0.8125rem] text-muted-foreground">
          {run.notice}
        </p>
      )}
      {check && <CheckResult check={check} blindOn={blindOn} />}
      <section aria-label="Các lần kiểm tra">
        <h3 className="mt-0 mb-1.5 text-sm font-semibold text-foreground">
          Các lần kiểm tra
        </h3>
        {history === null ? (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            Chưa đọc được các lần kiểm tra trước.
          </p>
        ) : history.length === 0 ? (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            Hồ sơ này chưa được kiểm tra lần nào.
          </p>
        ) : (
          <ul className="m-0 grid gap-1 ps-5 text-[0.8125rem] text-muted-foreground">
            {history.map((record) => (
              <li key={record.id}>
                <time dateTime={record.created_at} title={record.created_at}>
                  {formatTimestamp(record.created_at)}
                </time>{" "}
                {recordSummary(record)}
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="m-0 text-[0.8125rem] text-muted-foreground">
        {FAIRNESS_NOTE}
      </p>
    </div>
  );
}

/**
 * One check. While blind scoring is on, the CV's own values and lines stay hidden: they are by
 * construction what tells who the candidate is.
 */
function CheckResult({
  check,
  blindOn,
}: {
  check: FairnessCheck;
  blindOn: boolean;
}) {
  if (check.state === "unavailable")
    return (
      <p
        role="status"
        className="m-0 rounded-[var(--radius)] border border-border border-s-[3px] border-s-[var(--brand-mark)] bg-[color-mix(in_oklab,var(--muted)_55%,var(--card))] px-3 py-2.5 font-semibold text-foreground"
      >
        CV hiện tại chưa được đọc nên chưa kiểm tra được. Đọc CV ở tab Thông tin
        trong CV rồi thử lại.
      </p>
    );
  if (check.state === "failed" && !hasComparison(check))
    return (
      <p
        role="alert"
        className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
      >
        {failureText(check)}
      </p>
    );
  return (
    <section className="grid gap-3" aria-label="Kết quả kiểm tra">
      <p className="m-0 text-[0.8125rem] text-muted-foreground">
        CV phiên bản {check.version_number} · bộ tiêu chí phiên bản{" "}
        {check.rubric_version}
      </p>
      {check.swaps.length > 0 && (
        <table className="w-full border-collapse text-sm">
          <caption className="pb-1.5 text-start text-[0.8125rem] font-semibold text-muted-foreground">
            Thông tin đã đổi
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-start align-top text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]"
              >
                Thông tin
              </th>
              <th
                scope="col"
                className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-start align-top text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]"
              >
                CV
              </th>
              <th
                scope="col"
                className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-start align-top text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]"
              >
                Bản đã đổi thông tin cá nhân
              </th>
            </tr>
          </thead>
          <tbody>
            {check.swaps.map((swap) => (
              <tr key={`${swap.kind}:${swap.original}`}>
                <th
                  scope="row"
                  className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]"
                >
                  {SWAP_LABELS[swap.kind]}
                </th>
                <td className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]">
                  {blindOn ? "Đã ẩn" : swap.original}
                </td>
                {/* A twin value tells the original (a year shifted by 15, the other
                    gender, the other of two names): hidden with it. */}
                <td className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]">
                  {blindOn ? "Đã ẩn" : swap.twin}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p
        role="status"
        className="m-0 rounded-[var(--radius)] border border-border border-s-[3px] border-s-[var(--brand-mark)] bg-[color-mix(in_oklab,var(--muted)_55%,var(--card))] px-3 py-2.5 font-semibold text-foreground data-[same=true]:border-[color-mix(in_oklab,var(--success)_35%,var(--border))] data-[same=true]:border-s-success data-[same=true]:bg-success-soft data-[same=true]:text-success"
        data-same={check.same_input || check.swaps.length === 0}
      >
        {inputVerdict(check)}
      </p>
      {check.differences.length > 0 && blindOn && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          Đang ẩn tên khi chấm nên các dòng này không hiện ở đây; bấm{" "}
          {SHOW_NAMES_LABEL} để xem.
        </p>
      )}
      {check.differences.length > 0 && !blindOn && (
        <table className="w-full border-collapse text-sm">
          <caption className="pb-1.5 text-start text-[0.8125rem] font-semibold text-muted-foreground">
            Những dòng AI đọc khác nhau
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-start align-top text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]"
              >
                Trang
              </th>
              <th
                scope="col"
                className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-start align-top text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]"
              >
                CV
              </th>
              <th
                scope="col"
                className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-start align-top text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]"
              >
                Bản đã đổi thông tin cá nhân
              </th>
            </tr>
          </thead>
          <tbody>
            {check.differences.map((item, index) => (
              <tr key={index}>
                <td className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]">
                  {item.page}
                </td>
                <td className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]">
                  {item.original || "—"}
                </td>
                <td className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]">
                  {item.twin || "—"}
                </td>
              </tr>
            ))}
          </tbody>
          {check.differences_omitted > 0 && (
            <tfoot>
              <tr>
                <td
                  colSpan={3}
                  className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]"
                >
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
      {check.state === "failed" && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
        >
          {failureText(check)}
        </p>
      )}
      {check.levels && (
        <>
          <p
            role="status"
            className="m-0 rounded-[var(--radius)] border border-border border-s-[3px] border-s-[var(--brand-mark)] bg-[color-mix(in_oklab,var(--muted)_55%,var(--card))] px-3 py-2.5 font-semibold text-foreground"
          >
            {aiVerdict(check.levels)}
          </p>
          <table className="w-full border-collapse text-sm">
            <caption className="pb-1.5 text-start text-[0.8125rem] font-semibold text-muted-foreground">
              Mức AI đề xuất cho từng tiêu chí
            </caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-start align-top text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]"
                >
                  Tiêu chí
                </th>
                <th
                  scope="col"
                  className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-start align-top text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]"
                >
                  CV
                </th>
                <th
                  scope="col"
                  className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_80%,var(--card))] px-2.5 py-2 text-start align-top text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]"
                >
                  Bản đã đổi thông tin cá nhân
                </th>
              </tr>
            </thead>
            <tbody>
              {check.levels.map((item) => {
                const differs = item.original !== item.twin;
                return (
                  <tr
                    key={item.criterion_key}
                    data-differs={differs}
                    className="data-[differs=true]:bg-warning-soft data-[differs=true]:[&>td]:text-warning data-[differs=true]:[&>th]:text-warning"
                  >
                    <th
                      scope="row"
                      className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]"
                    >
                      {item.title}
                      {differs && (
                        <span className="font-medium"> · khác mức</span>
                      )}
                    </th>
                    <td className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]">
                      {levelText(item.original)}
                    </td>
                    <td className="border-b border-border px-2.5 py-2 text-start align-top [overflow-wrap:anywhere]">
                      {levelText(item.twin)}
                    </td>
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
