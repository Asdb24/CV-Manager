import { useEffect, useState, useSyncExternalStore } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/reference/components/ui/badge";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/reference/components/ui/table";
import { stageLabels } from "../applications/commands";
import { formatTimestamp, recommendationLabel } from "../format";
import {
  getBoard,
  rerunAi,
  type BoardRow,
  type ScreeningBoard,
} from "./client";
import { IntakeError } from "./orchestrator";
import { IntakeProgress } from "./progress";
import { intakeFor } from "./store";
import "./style.css";

const points = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const ESTIMATE_LABEL = "AI ước tính · chưa xác nhận";

/** What the row is waiting for, in the order the intake fills it in. */
export function progressText(row: BoardRow): string {
  const { document, ai_job: job } = row;
  if (document.upload === "none") return "Chưa có CV";
  if (document.upload === "receiving") return "Đang tải CV lên";
  if (document.upload === "held")
    return "CV đang chờ hoặc không qua kiểm tra an toàn, chưa đọc được";
  if (document.extraction === null) return "Chờ đọc CV";
  if (document.extraction === "pending" || document.extraction === "running")
    return "Đang đọc CV";
  if (document.extraction === "unreadable" || document.extraction === "failed")
    return "Không đọc được CV, cần chấm tay";
  if (!job) return "Chưa yêu cầu AI";
  if (job.state === "queued") return "Chờ AI đọc";
  if (job.state === "running") return "AI đang đọc";
  if (job.state === "failed")
    return job.error_code === "AI_INTERRUPTED"
      ? "AI bị gián đoạn khi ứng dụng đóng"
      : "AI chưa đọc được hồ sơ này";
  if (!row.rubric_matches_run)
    return "Hồ sơ theo phiên bản tiêu chí khác, không ước tính";
  const proposal = row.ai_proposal;
  if (proposal?.source_state === "replaced")
    return "Đề xuất AI theo CV cũ, không ước tính";
  if (proposal?.source_state === "unavailable")
    return "CV AI đã đọc không còn mở được, không ước tính";
  if (proposal && !row.ai_estimate)
    return "Có tiêu chí AI chưa rõ, không ước tính";
  return "Có đề xuất AI";
}

/** Remaining AI time from the median of recent jobs; null without history. */
export function aiRemainingMs(
  board: Pick<ScreeningBoard, "items" | "ai_median_ms">,
  now: number,
): { jobs: number; ms: number | null } {
  const median = board.ai_median_ms;
  let jobs = 0;
  let ms = 0;
  for (const row of board.items) {
    const job = row.ai_job;
    if (!job || (job.state !== "queued" && job.state !== "running")) continue;
    jobs += 1;
    if (median === null) continue;
    const elapsed =
      job.state === "running" && job.started_at
        ? now - Date.parse(job.started_at)
        : 0;
    ms += Math.max(median - elapsed, 0);
  }
  return { jobs, ms: median === null ? null : ms };
}

function etaText(board: ScreeningBoard, now: number): string | null {
  const { jobs, ms } = aiRemainingMs(board, now);
  if (jobs === 0) return null;
  if (ms === null)
    return `${String(jobs)} hồ sơ đang chờ AI. Chưa có lượt AI nào trước đây để ước tính thời gian.`;
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `${String(jobs)} hồ sơ đang chờ AI, còn khoảng ${String(minutes)} phút (theo thời gian chạy trung vị gần đây).`;
}

/** Staff-confirmed rows by confirmed total; rows without a total come last. */
export function confirmedRows(rows: readonly BoardRow[]): BoardRow[] {
  return rows
    .filter((row) => row.confirmed)
    .sort((a, b) => {
      const left = a.confirmed?.total;
      const right = b.confirmed?.total;
      if (left == null || right == null)
        return left == null ? (right == null ? 0 : 1) : -1;
      return Number(right) - Number(left);
    });
}

/** Unconfirmed rows by AI estimate; rows without one keep the order they came in. */
export function pendingRows(rows: readonly BoardRow[]): BoardRow[] {
  return rows
    .filter((row) => !row.confirmed)
    .sort((a, b) => {
      const left = a.ai_estimate?.total;
      const right = b.ai_estimate?.total;
      if (left == null || right == null)
        return left == null
          ? right == null
            ? Date.parse(a.added_at) - Date.parse(b.added_at)
            : 1
          : -1;
      return Number(right) - Number(left);
    });
}

function OpenReview({ row }: { row: BoardRow }) {
  return (
    <Button variant="link" className="screening-open" asChild>
      <a
        href={`#review/${encodeURIComponent(row.application_id)}`}
        aria-label={`Mở chấm điểm hồ sơ của ${row.candidate_name ?? "ứng viên"}`}
      >
        Mở chấm điểm
      </a>
    </Button>
  );
}

function ConfirmedTable({
  rows,
  runVersion,
}: {
  rows: BoardRow[];
  runVersion: number;
}) {
  return (
    <Table className="screening-table" aria-label="Hồ sơ đã xác nhận">
      <TableCaption>
        Sắp xếp theo tổng điểm nhân viên đã chấm. Hồ sơ chưa đủ dữ liệu để tính
        tổng nằm cuối bảng.
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Ứng viên</TableHead>
          <TableHead scope="col">Tổng điểm đã chấm</TableHead>
          <TableHead scope="col">Khuyến nghị</TableHead>
          <TableHead scope="col">Giai đoạn</TableHead>
          <TableHead scope="col">
            <span className="sr-only">Thao tác</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const confirmed = row.confirmed;
          return (
            <TableRow key={row.application_id}>
              <TableCell>
                <span className="screening-candidate">
                  {row.candidate_name ?? "Chưa xác định"}
                </span>
                {confirmed && (
                  <small>
                    Chấm lúc {formatTimestamp(confirmed.assessed_at)}
                    {confirmed.ai_assisted ? ", có tham khảo đề xuất AI" : ""}
                  </small>
                )}
                {confirmed && confirmed.rubric_version !== runVersion && (
                  <small>
                    Chấm theo bộ tiêu chí phiên bản {confirmed.rubric_version},
                    lượt dùng phiên bản {runVersion}
                  </small>
                )}
              </TableCell>
              <TableCell className="screening-total">
                {confirmed?.total == null
                  ? "Chưa xác định"
                  : points.format(Number(confirmed.total))}
              </TableCell>
              <TableCell>
                {confirmed && (
                  <Badge
                    variant={
                      confirmed.recommendation === "tot"
                        ? "default"
                        : confirmed.recommendation === "loai"
                          ? "destructive"
                          : "outline"
                    }
                  >
                    {recommendationLabel(confirmed.recommendation)}
                  </Badge>
                )}
              </TableCell>
              <TableCell>{stageLabels[row.stage]}</TableCell>
              <TableCell>
                <OpenReview row={row} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function PendingTable({
  rows,
  rerunning,
  onRerun,
}: {
  rows: BoardRow[];
  rerunning: string | null;
  onRerun: (row: BoardRow) => void;
}) {
  return (
    <Table className="screening-table" aria-label="Hồ sơ chờ xác nhận">
      <TableCaption>
        Thứ tự theo ước tính của AI, chưa phải điểm. Nhân viên mở từng hồ sơ để
        chấm và xác nhận.
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Ứng viên</TableHead>
          <TableHead scope="col">Tình trạng</TableHead>
          <TableHead scope="col">Ước tính AI</TableHead>
          <TableHead scope="col">
            <span className="sr-only">Thao tác</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const failed = row.ai_job?.state === "failed";
          return (
            <TableRow key={row.application_id}>
              <TableCell>
                <span className="screening-candidate">
                  {row.candidate_name ?? "Chưa xác định"}
                </span>
                <small>{stageLabels[row.stage]}</small>
              </TableCell>
              <TableCell>{progressText(row)}</TableCell>
              <TableCell>
                {row.ai_estimate ? (
                  <span className="screening-estimate">
                    <Badge variant="estimate">{ESTIMATE_LABEL}</Badge>
                    <span className="screening-total">
                      {points.format(Number(row.ai_estimate.total))}
                    </span>
                  </span>
                ) : (
                  <span className="screening-muted">Chưa có</span>
                )}
              </TableCell>
              <TableCell>
                <span className="screening-actions">
                  {failed && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={rerunning !== null}
                      onClick={() => {
                        onRerun(row);
                      }}
                    >
                      {rerunning === row.application_id
                        ? "Đang gửi…"
                        : "Chạy lại AI"}
                    </Button>
                  )}
                  <OpenReview row={row} />
                </span>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

type State =
  | { kind: "loading" }
  | { kind: "ready"; board: ScreeningBoard }
  | { kind: "failed"; message: string; board: ScreeningBoard | null };

/** One run's board: staff-confirmed scores and AI estimates in separate sections. */
export function ScreeningBoardPage({
  session,
  runId,
  blocked,
  pollMs,
}: {
  session: MemorySessionState;
  runId: string;
  blocked: boolean;
  pollMs: number;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [rerunning, setRerunning] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const queue = intakeFor(session, runId);
  const intake = useSyncExternalStore(
    queue?.subscribe ?? noSubscribe,
    queue?.snapshot ?? noSnapshot,
  );

  useEffect(() => {
    if (blocked) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopped = () => controller.signal.aborted;
    const load = async () => {
      try {
        const board = await getBoard(session, runId, controller.signal);
        if (controller.signal.aborted) return;
        setState({ kind: "ready", board });
        setNow(Date.now());
      } catch (error) {
        if (controller.signal.aborted) return;
        setState((previous) => ({
          kind: "failed",
          message:
            error instanceof IntakeError
              ? error.message
              : "Chưa đọc được bảng sàng lọc. Kiểm tra kết nối rồi thử lại.",
          board: previous.kind === "loading" ? null : previous.board,
        }));
      }
      if (!stopped()) timer = setTimeout(() => void load(), pollMs);
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [session, runId, blocked, pollMs, attempt]);

  async function rerun(row: BoardRow) {
    setRerunning(row.application_id);
    setNotice("");
    try {
      await rerunAi(session, row.application_id, crypto.randomUUID());
      setNotice(
        `Đã xếp hàng AI cho hồ sơ của ${row.candidate_name ?? "ứng viên"}.`,
      );
      setAttempt((value) => value + 1);
    } catch (error) {
      setNotice(
        error instanceof IntakeError
          ? error.message
          : "Chưa gửi được yêu cầu AI. Thử lại sau.",
      );
    } finally {
      setRerunning(null);
    }
  }

  const board = state.kind === "loading" ? null : state.board;
  const confirmed = board ? confirmedRows(board.items) : [];
  const pending = board ? pendingRows(board.items) : [];
  const eta = board ? etaText(board, now) : null;
  return (
    <div className="screening-page">
      <header className="work-heading">
        <div>
          <h1 tabIndex={-1}>{board?.run.title ?? "Sàng lọc lô"}</h1>
          <p>
            {board
              ? `${board.run.position_title} · bộ tiêu chí phiên bản ${String(board.run.rubric_version)} · ${String(board.items.length)} hồ sơ`
              : "Bảng xếp hạng một lượt sàng lọc CV theo vị trí."}
          </p>
        </div>
        <Button variant="outline" asChild>
          <a href="#positions">Về vị trí tuyển dụng</a>
        </Button>
      </header>
      {state.kind === "loading" && (
        <p role="status" className="screening-muted">
          Đang tải bảng sàng lọc…
        </p>
      )}
      {state.kind === "failed" && (
        <div role="alert" className="screening-failure">
          <p>{state.message}</p>
          <Button
            variant="outline"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            Thử lại
          </Button>
        </div>
      )}
      {queue && intake && (
        <IntakeProgress session={session} runId={runId} snapshot={intake} />
      )}
      {eta && (
        <p role="status" className="screening-eta">
          {eta}
        </p>
      )}
      {notice && (
        <p role="status" className="screening-muted">
          {notice}
        </p>
      )}
      {board && (
        <>
          <section className="screening-section" aria-labelledby="confirmed">
            <h2 id="confirmed">Đã xác nhận ({confirmed.length})</h2>
            {confirmed.length === 0 ? (
              <p className="screening-muted">
                Chưa có hồ sơ nào được nhân viên chấm. Mở một hồ sơ bên dưới để
                chấm và xác nhận.
              </p>
            ) : (
              <ConfirmedTable
                rows={confirmed}
                runVersion={board.run.rubric_version}
              />
            )}
          </section>
          <section className="screening-section" aria-labelledby="pending">
            <h2 id="pending">
              Chờ xác nhận — xếp theo ước tính AI ({pending.length})
            </h2>
            {pending.length === 0 ? (
              <p className="screening-muted">
                {board.items.length === 0
                  ? "Lượt sàng lọc chưa có hồ sơ nào."
                  : "Mọi hồ sơ trong lượt đã được xác nhận."}
              </p>
            ) : (
              <PendingTable
                rows={pending}
                rerunning={rerunning}
                onRerun={(row) => void rerun(row)}
              />
            )}
          </section>
        </>
      )}
    </div>
  );
}

const noSubscribe = () => () => {};
const noSnapshot = () => null;
