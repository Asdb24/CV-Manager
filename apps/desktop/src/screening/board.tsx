import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { readStaffAccess, staffAccessMatches } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/reference/components/ui/badge";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Progress } from "@cv/ui/reference/components/ui/progress";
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
import { IntegrityBadge } from "../applications/integrity-badge";
import { formatTimestamp, recommendationLabel } from "../format";
import { getBoard, runAi, type BoardRow, type ScreeningBoard } from "./client";
import {
  bandTitle,
  coverageText,
  mandatoryNotes,
  PARTIAL_LABEL,
  partialLines,
  partialRuleText,
  type PartialRule,
} from "./estimate";
import {
  awaitsReading,
  confirmedRows,
  estimateBand,
  needsRunAi,
  nextPollMs,
  pendingRows,
  aiBatchProgress,
  aiBatchProgressText,
  progressText,
  queueWorking,
  rankChanges,
  rankChangeText,
  type EstimateBand,
  rankDetailText,
  type RankChange,
} from "./matching";
import { IntakeError } from "./orchestrator";
import { BLIND_NOTE, candidateName } from "../applications/blind";
import {
  BlindToggle,
  useBlindScoring,
} from "../applications/review/blind-pane";
import { IntakeProgress } from "./progress";
import { aiQueueNote, rescoreQueueNote, type AiQueueOrder } from "./queue-note";
import { RescoreAction, useRunAiQueue } from "./rescore";
import { intakeFor } from "./store";
import "./style.css";

const points = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const ESTIMATE_LABEL = "AI ước tính · chưa xác nhận";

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

/** The run's AI work done so far in the current wave (aiBatchProgress). */
function AiBatchProgressBar({ rows }: { rows: readonly BoardRow[] }) {
  const id = useId();
  const progress = aiBatchProgress(rows);
  if (!progress) return null;
  return (
    <div className="screening-ai-progress">
      <span id={id}>{aiBatchProgressText(progress)}</span>
      <Progress
        value={progress.done}
        max={progress.total}
        aria-labelledby={id}
        // Radix rounds its own label; this one says what the text says.
        getValueLabel={() => aiBatchProgressText(progress)}
      />
    </div>
  );
}

function OpenReview({ row }: { row: BoardRow }) {
  const name = candidateName(row, useBlindScoring(), "ứng viên");
  return (
    <Button variant="link" className="screening-open" asChild>
      <a
        href={`#review/${encodeURIComponent(row.application_id)}`}
        aria-label={`Mở chấm điểm hồ sơ của ${name}`}
      >
        Mở chấm điểm
      </a>
    </Button>
  );
}

function ConfirmedTable({ rows }: { rows: BoardRow[] }) {
  const blindOn = useBlindScoring();
  return (
    <Table className="screening-table" aria-label="Hồ sơ đã xác nhận">
      <TableCaption>
        Sắp xếp theo tổng điểm nhân viên đã chấm. Hồ sơ chưa đủ dữ liệu để tính
        tổng nằm cuối bảng.
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className="screening-name">
            Ứng viên
          </TableHead>
          <TableHead scope="col">Tổng điểm đã chấm</TableHead>
          <TableHead scope="col">Khuyến nghị</TableHead>
          <TableHead scope="col">Giai đoạn</TableHead>
          <TableHead scope="col" className="screening-action">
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
                  {candidateName(row, blindOn, "Chưa xác định")}
                </span>
                <IntegrityBadge summary={row.integrity} />
                {confirmed && (
                  <small>
                    Chấm lúc {formatTimestamp(confirmed.assessed_at)}
                    {confirmed.ai_assisted ? ", có tham khảo đề xuất AI" : ""}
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
              <TableCell className="screening-action">
                <OpenReview row={row} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/** The AI estimate cell: the full estimate, the one on the known criteria (told
 * apart by its words, not only its look), why there is none, or "Chưa có". */
function EstimateCell({ row }: { row: BoardRow }) {
  const coverage = row.ai_coverage;
  const notes = coverage ? mandatoryNotes(coverage) : [];
  const noteLines = notes.map((note) => <small key={note}>{note}</small>);
  if (row.ai_estimate)
    return (
      <>
        <span className="screening-estimate">
          <Badge variant="estimate">{ESTIMATE_LABEL}</Badge>
          <span className="screening-total">
            {points.format(Number(row.ai_estimate.total))}
          </span>
        </span>
        {noteLines}
      </>
    );
  if (row.ai_partial_estimate)
    return (
      <>
        <span className="screening-estimate screening-estimate-partial">
          <Badge variant="estimate">{PARTIAL_LABEL}</Badge>
          <span className="screening-total screening-total-partial">
            {points.format(Number(row.ai_partial_estimate.value))}
          </span>
        </span>
        {(coverage ? partialLines(coverage) : []).map((line) => (
          <small key={line.visible}>
            <span aria-hidden="true">{line.visible}</span>
            <span className="sr-only">{line.spoken}</span>
          </small>
        ))}
        {noteLines}
      </>
    );
  if (coverage)
    return <span className="screening-muted">{coverageText(coverage)}</span>;
  return <span className="screening-muted">Chưa có</span>;
}

/** Pending rows split into their groups, in the order they come. */
function bands(rows: readonly BoardRow[]): [EstimateBand, BoardRow[]][] {
  const groups: [EstimateBand, BoardRow[]][] = [];
  for (const row of rows) {
    const band = estimateBand(row);
    const last = groups.at(-1);
    if (last?.[0] === band) last[1].push(row);
    else groups.push([band, [row]]);
  }
  return groups;
}

/** Notes on a row pinned to another rubric than the run's; the table says once what
 * that means. */
function RubricNotes({ row }: { row: BoardRow }) {
  if (row.rubric_matches_run) return null;
  const elsewhere = row.confirmed_elsewhere;
  return (
    <>
      <small>
        {row.rubric_version === null
          ? "Chưa gắn bộ tiêu chí"
          : `Chấm theo bộ tiêu chí phiên bản ${String(row.rubric_version)}`}
      </small>
      {elsewhere && (
        <small>
          Đã xác nhận theo phiên bản {elsewhere.rubric_version} lúc{" "}
          {formatTimestamp(elsewhere.assessed_at)}
        </small>
      )}
    </>
  );
}

function PendingTable({
  rows,
  runVersion,
  partialRule,
  rerunning,
  onRerun,
  onReread,
  canWrite,
  autoQueue,
  failures,
  changes,
  sourceTitle,
  now,
}: {
  rows: BoardRow[];
  runVersion: number;
  partialRule: PartialRule;
  rerunning: string | null;
  onRerun: (row: BoardRow) => void;
  /** The rescore queue reads this row's CV again (it set the row aside). */
  onReread: (row: BoardRow) => void;
  canWrite: boolean;
  autoQueue: boolean;
  failures: ReadonlyMap<string, string>;
  changes: Map<string, RankChange> | null;
  /** When the board was last read: a running step's elapsed time counts to it. */
  now: number;
  sourceTitle: string | null;
}) {
  const blindOn = useBlindScoring();
  return (
    <Table className="screening-table" aria-label="Hồ sơ chờ xác nhận">
      <TableCaption>
        Thứ tự theo ước tính của AI, chưa phải điểm. Ước tính chưa đủ chỉ tính
        các tiêu chí AI đã rõ; “Chưa rõ” không được tính là 0.{" "}
        {partialRuleText(partialRule)}; hồ sơ còn lại xếp sau theo phần đã rõ,
        và thiếu thông tin không có nghĩa là hồ sơ yếu. Nhân viên mở từng hồ sơ
        để chấm và xác nhận.
        {rows.some((row) => !row.rubric_matches_run) &&
          ` Hồ sơ gắn bộ tiêu chí phiên bản khác vẫn được chấm theo phiên bản đó: ước tính theo phiên bản ${String(runVersion)} ở đây chỉ để so thứ tự; muốn có đề xuất AI để chấm, mở chấm điểm rồi chạy AI ở đó.`}
        {changes &&
          ` Cột thứ tự so với lượt “${sourceTitle ?? "trước"}” chỉ xét các hồ sơ có ước tính AI (đủ hoặc chưa đủ tiêu chí) ở cả hai lượt.`}
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className="screening-name">
            Ứng viên
          </TableHead>
          <TableHead scope="col" className="screening-status">
            Tình trạng
          </TableHead>
          <TableHead scope="col">Ước tính AI</TableHead>
          {changes && (
            <TableHead scope="col" className="screening-change">
              So với lượt trước
            </TableHead>
          )}
          <TableHead scope="col" className="screening-action">
            <span className="sr-only">Thao tác</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      {bands(rows).map(([band, group]) => (
        <TableBody key={band}>
          <TableRow className="screening-group">
            <TableHead scope="rowgroup" colSpan={changes ? 5 : 4}>
              {bandTitle(band, group.length)}
            </TableHead>
          </TableRow>
          {group.map((row) => {
            const failure = failures.get(row.application_id);
            const failed = canWrite && row.ai_job?.state === "failed";
            // Rows nothing else asks for: one the rescore queue set aside, or (outside a
            // rescore run) one pinned to an older rubric with no job on the run's.
            const ask =
              canWrite &&
              needsRunAi(row) &&
              (failure !== undefined ||
                (!autoQueue && !row.rubric_matches_run));
            // A CV the rescore queue could not read: it tries again when asked.
            const reread =
              canWrite &&
              failure !== undefined &&
              (awaitsReading(row) || row.document.extraction === "failed");
            const name = candidateName(row, blindOn, "ứng viên");
            const change = changes?.get(row.application_id);
            return (
              <TableRow key={row.application_id}>
                <TableCell>
                  <span className="screening-candidate">
                    {candidateName(row, blindOn, "Chưa xác định")}
                  </span>
                  <IntegrityBadge summary={row.integrity} />
                  <small>{stageLabels[row.stage]}</small>
                  <RubricNotes row={row} />
                </TableCell>
                <TableCell>
                  {progressText(row, now)}
                  {failure && <small>Chưa gửi được cho AI: {failure}</small>}
                </TableCell>
                <TableCell>
                  <EstimateCell row={row} />
                </TableCell>
                {changes && (
                  <TableCell className="screening-change">
                    {rankChangeText(change)}
                    {change && <small>{rankDetailText(change)}</small>}
                  </TableCell>
                )}
                <TableCell className="screening-action">
                  <span className="screening-actions">
                    {(failed || ask) && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={rerunning !== null}
                        aria-label={
                          failed
                            ? `Chạy lại AI cho hồ sơ của ${name}`
                            : `Chạy AI theo bộ tiêu chí này cho hồ sơ của ${name}`
                        }
                        onClick={() => {
                          onRerun(row);
                        }}
                      >
                        {rerunning === row.application_id
                          ? "Đang gửi…"
                          : failed
                            ? "Chạy lại AI"
                            : "Chạy AI theo bộ tiêu chí này"}
                      </Button>
                    )}
                    {reread && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Đọc lại CV của ${name}`}
                        onClick={() => {
                          onReread(row);
                        }}
                      >
                        Đọc lại CV
                      </Button>
                    )}
                    <OpenReview row={row} />
                  </span>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      ))}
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
  aiQueueOrder,
}: {
  session: MemorySessionState;
  runId: string;
  blocked: boolean;
  pollMs: number;
  aiQueueOrder: AiQueueOrder;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const blindOn = useBlindScoring();
  const [attempt, setAttempt] = useState(0);
  const [rerunning, setRerunning] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // Focus goes here when a run of AI is asked for: the button pressed is disabled at once
  // and usually leaves its row once the job is queued.
  const noticeLine = useRef<HTMLParagraphElement>(null);
  const [now, setNow] = useState(() => Date.now());
  // Null until the access was read: nothing that writes is offered before then.
  const [canWrite, setCanWrite] = useState<boolean | null>(null);
  const [source, setSource] = useState<ScreeningBoard | null>(null);
  const queue = intakeFor(session, runId);
  const intake = useSyncExternalStore(
    queue?.subscribe ?? noSubscribe,
    queue?.snapshot ?? noSnapshot,
  );

  // What runs in this window, read when the next board read is planned.
  const activity = useRef({ intakeActive: false, queueBusy: false });
  // Read the board now if the poll is waiting out an idle interval.
  const wake = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (blocked) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latest: ScreeningBoard | null = null;
    // A read is due: a timer runs, or the window is hidden and reads when shown.
    let due = false;
    let idle = false;
    const stopped = () => controller.signal.aborted;
    // Every few seconds while something runs, much less often while nothing does,
    // and not at all while the window is hidden.
    const plan = () => {
      if (stopped()) return;
      due = true;
      if (document.hidden) return;
      const wait = nextPollMs(latest, activity.current, pollMs);
      idle = wait > pollMs;
      timer = setTimeout(() => void load(), wait);
    };
    const load = async () => {
      due = false;
      idle = false;
      clearTimeout(timer);
      try {
        const board = await getBoard(session, runId, controller.signal);
        if (controller.signal.aborted) return;
        latest = board;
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
      plan();
    };
    const shown = () => {
      if (!document.hidden && due) void load();
    };
    wake.current = () => {
      if (due && idle) void load();
    };
    document.addEventListener("visibilitychange", shown);
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
      wake.current = () => undefined;
    };
  }, [session, runId, blocked, pollMs, attempt]);

  // Who may write: the rescore button and the AI queue are for them only.
  useEffect(() => {
    const controller = new AbortController();
    readStaffAccess(session, controller.signal).then(
      (access) => {
        setCanWrite(
          staffAccessMatches(session, access) &&
            access.permissions.includes("candidate.write"),
        );
      },
      () => {
        setCanWrite(false);
      },
    );
    return () => {
      controller.abort();
    };
  }, [session]);

  const board = state.kind === "loading" ? null : state.board;
  const sourceId = board?.run.source?.id ?? null;
  // The source run's board, once per visit, for the order the AI gave there.
  useEffect(() => {
    if (!sourceId || blocked) return;
    const controller = new AbortController();
    getBoard(session, sourceId, controller.signal).then(
      (read) => {
        setSource(read);
      },
      () => {
        setSource(null);
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, sourceId, blocked]);

  const writer = canWrite === true;
  const autoQueue = !!sourceId && writer && !blocked;
  const aiQueue = useRunAiQueue({
    session,
    board,
    active: autoQueue,
    onQueued: () => {
      setAttempt((value) => value + 1);
    },
  });

  const intakeActive = intake?.active ?? false;
  const queueBusy = queueWorking({ ...aiQueue, active: autoQueue });
  useEffect(() => {
    activity.current = { intakeActive, queueBusy };
    // Work that starts while the board waits out an idle interval reads it now.
    if (intakeActive || queueBusy) wake.current();
  }, [intakeActive, queueBusy]);

  async function rerun(row: BoardRow) {
    setRerunning(row.application_id);
    setNotice(
      `Đang gửi yêu cầu AI cho hồ sơ của ${candidateName(row, blindOn, "ứng viên")}…`,
    );
    noticeLine.current?.focus();
    try {
      await runAi(session, runId, row.application_id, crypto.randomUUID());
      setNotice(
        `Đã xếp hàng AI cho hồ sơ của ${candidateName(row, blindOn, "ứng viên")}.`,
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

  const confirmed = board ? confirmedRows(board.items) : [];
  const pending = board ? pendingRows(board.items) : [];
  const eta = board ? etaText(board, now) : null;
  // The status line under the header says once that the AI has finished when the last job
  // ends while the board is open, instead of vanishing with nothing said.
  const jobs = board ? aiRemainingMs(board, now).jobs : 0;
  const [aiWait, setAiWait] = useState({ jobs: 0, finished: false });
  if (jobs !== aiWait.jobs) setAiWait({ jobs, finished: jobs === 0 });
  const aiWaitText =
    eta ?? (aiWait.finished ? "AI đã xử lý xong các hồ sơ đang chờ." : "");
  const rescoreNote = rescoreQueueNote(aiQueueOrder, {
    active: autoQueue,
    waiting: aiQueue.waiting,
    serverJobs: jobs,
  });
  const changes =
    board && source ? rankChanges(board.items, source.items) : null;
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
          {board?.run.source && (
            <p>
              Chấm lại từ lượt{" "}
              <a href={`#screening/${encodeURIComponent(board.run.source.id)}`}>
                {board.run.source.title}
              </a>{" "}
              (bộ tiêu chí phiên bản {board.run.source.rubric_version} →{" "}
              {board.run.rubric_version}).
            </p>
          )}
          {blindOn && <p>{BLIND_NOTE}</p>}
        </div>
        <BlindToggle />
        {board && (
          <RescoreAction
            session={session}
            board={board}
            canWrite={writer}
            blocked={blocked}
          />
        )}
        <Button variant="outline" asChild>
          {/* The positions page opens on a company; the position is chosen there. */}
          <a
            href={
              board
                ? `#positions/${encodeURIComponent(board.run.company_id)}`
                : "#positions"
            }
          >
            Về vị trí tuyển dụng
          </a>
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
        <IntakeProgress
          session={session}
          runId={runId}
          snapshot={intake}
          note={aiQueueNote(aiQueueOrder)}
        />
      )}
      {board && <AiBatchProgressBar rows={board.items} />}
      <p role="status" className="screening-eta">
        {aiWaitText}
      </p>
      <p
        ref={noticeLine}
        role="status"
        tabIndex={-1}
        className="screening-muted"
      >
        {notice}
      </p>
      {autoQueue && aiQueue.paused && (
        <div role="alert" className="screening-failure">
          <p>Tạm dừng gửi hồ sơ cho AI của lượt chấm lại: {aiQueue.paused}</p>
          <Button variant="outline" onClick={aiQueue.resume}>
            Tiếp tục xếp hàng AI
          </Button>
        </div>
      )}
      {autoQueue && !aiQueue.paused && aiQueue.waiting > 0 && (
        <p role="status" className="screening-eta">
          Đang xếp hàng AI theo bộ tiêu chí mới: còn {aiQueue.waiting} hồ sơ
          chưa gửi. Giữ màn hình này mở để gửi tiếp.
        </p>
      )}
      {rescoreNote && <p className="screening-muted">{rescoreNote}</p>}
      {autoQueue && !aiQueue.paused && aiQueue.reading > 0 && (
        <p role="status" className="screening-eta">
          Đang đọc lại CV theo bộ đọc hiện tại: còn {aiQueue.reading} hồ sơ. Đọc
          xong hồ sơ nào thì hồ sơ đó được gửi cho AI.
        </p>
      )}
      {autoQueue && aiQueue.failures.size > 0 && (
        <p role="status" className="screening-muted">
          {aiQueue.failures.size} hồ sơ chưa gửi được cho AI; lý do ghi ở từng
          dòng, bấm nút ở dòng đó để thử lại.
        </p>
      )}
      {board && (
        <>
          <section className="screening-section" aria-labelledby="confirmed">
            <h2 id="confirmed">Đã xác nhận ({confirmed.length})</h2>
            {confirmed.length === 0 ? (
              <p className="screening-muted">
                {board.run.source
                  ? "Chưa có hồ sơ nào được chấm theo bộ tiêu chí của lượt này. Hồ sơ gắn phiên bản cũ được chấm theo phiên bản đó, nên chỉ có ước tính AI ở đây."
                  : "Chưa có hồ sơ nào được nhân viên chấm. Mở một hồ sơ bên dưới để chấm và xác nhận."}
              </p>
            ) : (
              <ConfirmedTable rows={confirmed} />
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
                runVersion={board.run.rubric_version}
                partialRule={board.partial_rule}
                rerunning={rerunning}
                onRerun={(row) => void rerun(row)}
                onReread={(row) => {
                  aiQueue.retry(row);
                }}
                canWrite={writer}
                autoQueue={autoQueue}
                failures={aiQueue.failures}
                changes={changes}
                now={now}
                sourceTitle={board.run.source?.title ?? null}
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
