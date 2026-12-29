import { useId, useState } from "react";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Progress } from "@cv/ui/components/ui/progress";
import type { BoardRow, ScreeningBoard } from "./client";
import { aiBatchProgress, aiBatchProgressText, needsAi } from "./matching";
import { rescoreQueueNote, type AiQueueOrder } from "./queue-note";
import type { RunAiQueue } from "./rescore";

/** Remaining AI time at the AI's recent pace; null before the first finished CV. */
export function aiRemainingMs(
  board: Pick<ScreeningBoard, "items" | "ai_ms_per_cv">,
  now: number,
): { jobs: number; ms: number | null } {
  const pace = board.ai_ms_per_cv;
  let jobs = 0;
  let running = 0;
  let since = now;
  for (const row of board.items) {
    const job = row.ai_job;
    if (!job || (job.state !== "queued" && job.state !== "running")) continue;
    jobs += 1;
    if (job.state === "running" && job.started_at) {
      running += 1;
      since = Math.min(since, Date.parse(job.started_at));
    }
  }
  if (pace === null) return { jobs, ms: null };
  // The running CVs are one batch: the time already spent on them counts once.
  return { jobs, ms: jobs * pace - Math.min(now - since, running * pace) };
}

function durationText(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours === 0
    ? `${String(minutes)} phút`
    : `${String(hours)} giờ ${String(minutes % 60)} phút`;
}

function etaText(board: ScreeningBoard, now: number): string | null {
  const { jobs, ms } = aiRemainingMs(board, now);
  if (jobs === 0) return null;
  return ms === null
    ? `${String(jobs)} hồ sơ đang chờ AI.`
    : `${String(jobs)} hồ sơ đang chờ AI, còn khoảng ${durationText(ms)}.`;
}

/** The run's AI work done so far in the current wave (aiBatchProgress). */
function AiBatchProgressBar({ rows }: { rows: readonly BoardRow[] }) {
  const id = useId();
  const progress = aiBatchProgress(rows);
  if (!progress) return null;
  return (
    <div className="grid gap-2 rounded-[var(--radius-card,0.75rem)] border border-border bg-card px-4 py-3">
      <span id={id} className="text-sm font-medium text-foreground">
        {aiBatchProgressText(progress)}
      </span>
      <Progress
        value={progress.done}
        max={progress.total}
        aria-labelledby={id}
        getValueLabel={() => aiBatchProgressText(progress)}
      />
    </div>
  );
}

/** How the AI is getting on with one run: what is done and left, what this window is still
 * sending, why it stopped, and one button for every CV the AI has not read. */
export function AiStatus({
  board,
  now,
  queue,
  sending,
  order,
  left,
  onAskAll,
  reread,
  actionsDisabled = false,
  onRereadAll,
}: {
  board: ScreeningBoard;
  now: number;
  queue: RunAiQueue;
  /** This window sends rows to the AI or re-reads CVs by itself. */
  sending: boolean;
  order: AiQueueOrder;
  /** How many rows wait for staff to send them to the AI. */
  left: number;
  onAskAll: () => void;
  /** Upgraded rows with an AI proposal whose CV awaits a parser re-read. */
  reread: number;
  actionsDisabled?: boolean;
  onRereadAll: () => void;
}) {
  const eta = etaText(board, now);
  const jobs = aiRemainingMs(board, now).jobs;
  const [aiWait, setAiWait] = useState({ jobs: 0, finished: false });
  if (jobs !== aiWait.jobs) setAiWait({ jobs, finished: jobs === 0 });
  const note = rescoreQueueNote(order, {
    active: sending,
    waiting: queue.waiting,
    serverJobs: jobs,
  });
  const onlyReadFailures =
    queue.failures.size > 0 &&
    board.items.every(
      (row) => !queue.failures.has(row.application_id) || !needsAi(row, true),
    );
  return (
    <>
      <AiBatchProgressBar rows={board.items} />
      <p
        role="status"
        className="m-0 text-sm font-medium text-foreground empty:sr-only"
      >
        {eta ??
          (aiWait.finished && left === 0
            ? "AI đã xử lý xong các hồ sơ đang chờ."
            : "")}
      </p>
      {left > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card px-4 py-3">
          <span className="text-sm font-medium text-foreground">
            {left} hồ sơ chưa có gợi ý của AI.
          </span>
          <Button
            type="button"
            size="sm"
            disabled={actionsDisabled}
            onClick={onAskAll}
          >
            Chạy AI cho {left} hồ sơ
          </Button>
        </div>
      )}
      {reread > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card px-4 py-3">
          <span className="text-sm font-medium text-foreground">
            {`${String(reread)} CV cần đọc lại sau khi cập nhật phần mềm. Đề xuất của AI vẫn giữ nguyên.`}
          </span>
          <Button
            type="button"
            size="sm"
            disabled={actionsDisabled}
            onClick={onRereadAll}
          >
            Đọc lại {reread} CV
          </Button>
        </div>
      )}
      {sending && queue.paused && (
        <UiStateNotice
          kind="conflict"
          className="my-0"
          title={
            queue.pausedReadOnly
              ? `Tạm dừng đọc lại CV của lượt này: ${queue.paused}`
              : `Tạm dừng gửi hồ sơ cho AI của lượt này: ${queue.paused}`
          }
        >
          <div className="mt-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={queue.resume}
            >
              {queue.pausedReadOnly
                ? "Tiếp tục đọc lại CV"
                : "Tiếp tục gửi cho AI"}
            </Button>
          </div>
        </UiStateNotice>
      )}
      {sending && !queue.paused && queue.waiting > 0 && (
        <p role="status" className="m-0 text-sm font-medium text-foreground">
          Đang gửi {queue.waiting} hồ sơ cho AI, giữ màn hình này mở.
        </p>
      )}
      {note && <p className="m-0 text-sm text-muted-foreground">{note}</p>}
      {sending && !queue.paused && queue.reading > 0 && (
        <p role="status" className="m-0 text-sm font-medium text-foreground">
          {queue.readingOnly
            ? `Đang đọc lại ${String(queue.reading)} CV, giữ màn hình này mở.`
            : `Đang đọc lại ${String(queue.reading)} CV trước khi gửi AI.`}
        </p>
      )}
      {sending && queue.failures.size > 0 && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {onlyReadFailures
            ? `${String(queue.failures.size)} CV chưa đọc lại được, xem lý do ở từng dòng.`
            : `${String(queue.failures.size)} hồ sơ chưa gửi được cho AI, xem lý do ở từng dòng.`}
        </p>
      )}
    </>
  );
}
