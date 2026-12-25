import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IconArrowLeft } from "@tabler/icons-react";
import { readStaffAccess, staffAccessMatches } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Progress } from "@cv/ui/components/ui/progress";
import { candidateName } from "../applications/blind";
import {
  BlindNotice,
  BlindToggle,
  useBlindScoring,
} from "../applications/review/blind-pane";
import { FoldButton } from "../fold-button";
import { takeScreen } from "../screen-memory";
import { CONSENT_WARNING_DAYS, consentLeft } from "../format";
import { ConfirmedTable, PendingTable } from "./board-tables";
import {
  getBoard,
  readCv,
  runBoardAi,
  type BoardRow,
  type ScreeningBoard,
} from "./client";
import {
  aiBatchProgress,
  aiBatchProgressText,
  confirmedRows,
  estimateBand,
  GROUP_PAGE_SIZE,
  nextPollMs,
  nextShownLimit,
  openBands,
  pendingGroups,
  pendingRows,
  queueWorking,
  rankChanges,
  type EstimateBand,
} from "./matching";
import { IntakeError } from "./orchestrator";
import { IntakeProgress } from "./progress";
import { aiQueueNote, rescoreQueueNote, type AiQueueOrder } from "./queue-note";
import { RescoreAction, useRunAiQueue } from "./rescore";
import { intakeFor } from "./store";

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
    ? `${String(jobs)} hồ sơ đang chờ AI. Chưa có lượt AI nào trước đây để ước tính thời gian.`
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
  onOpenPosition,
}: {
  session: MemorySessionState;
  runId: string;
  blocked: boolean;
  pollMs: number;
  aiQueueOrder: AiQueueOrder;
  onOpenPosition: (companyId: string, positionId: string) => void;
}) {
  const confirmedPanelId = useId();
  const boardRef = useRef<HTMLDivElement>(null);
  const returnCheckedFor = useRef<string | null>(null);
  const [returnTarget, setReturnTarget] = useState<string | null>(null);
  const [state, setState] = useState<State>({ kind: "loading" });
  const blindOn = useBlindScoring();
  const [attempt, setAttempt] = useState(0);
  const [accessAttempt, setAccessAttempt] = useState(0);
  const [working, setWorking] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const noticeLine = useRef<HTMLParagraphElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const [canWrite, setCanWrite] = useState<boolean | null>(null);
  const [source, setSource] = useState<ScreeningBoard | null>(null);
  const [confirmedOpen, setConfirmedOpen] = useState(true);
  const [confirmedLimit, setConfirmedLimit] = useState(GROUP_PAGE_SIZE);
  const [bandOpen, setBandOpen] = useState<ReadonlyMap<EstimateBand, boolean>>(
    () => new Map(),
  );
  const [bandLimits, setBandLimits] = useState<
    Partial<Record<EstimateBand, number>>
  >({});
  const queue = intakeFor(session, runId);
  const intake = useSyncExternalStore(
    queue?.subscribe ?? noSubscribe,
    queue?.snapshot ?? noSnapshot,
    queue?.snapshot ?? noSnapshot,
  );

  const activity = useRef({ intakeActive: false, queueBusy: false });
  const wake = useRef<() => void>(() => {});

  useEffect(() => {
    if (blocked) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latest: ScreeningBoard | null = null;
    let lastLoadMs = 0;
    let due = false;
    let idle = false;
    const stopped = () => controller.signal.aborted;
    const plan = () => {
      if (stopped()) return;
      due = true;
      if (document.hidden) return;
      const wait = nextPollMs(latest, activity.current, pollMs, lastLoadMs);
      const activeWait = nextPollMs(null, activity.current, pollMs, lastLoadMs);
      idle = wait > activeWait;
      timer = setTimeout(() => {
        void load();
      }, wait);
    };
    const load = async () => {
      due = false;
      idle = false;
      clearTimeout(timer);
      const started = Date.now();
      try {
        const board = await getBoard(session, runId, controller.signal);
        lastLoadMs = Math.max(0, Date.now() - started);
        if (controller.signal.aborted) return;
        latest = board;
        setState({ kind: "ready", board });
        setNow(Date.now());
      } catch (error) {
        lastLoadMs = Math.max(0, Date.now() - started);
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
      wake.current = () => {};
    };
  }, [session, runId, blocked, pollMs, attempt]);

  useEffect(() => {
    if (blocked) return;
    const controller = new AbortController();
    void readStaffAccess(session, controller.signal).then(
      (access) => {
        if (controller.signal.aborted) return;
        setCanWrite(
          staffAccessMatches(session, access) &&
            access.permissions.includes("candidate.write"),
        );
      },
      () => {
        if (controller.signal.aborted) return;
        setCanWrite(false);
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, blocked, accessAttempt]);

  const board = state.kind === "loading" ? null : state.board;
  const sourceId = board?.run.source?.id ?? null;

  useEffect(() => {
    if (!board || returnCheckedFor.current === runId) return;
    returnCheckedFor.current = runId;
    const saved = takeScreen(session, `screening.return:${runId}`);
    if (typeof saved !== "string") return;
    const inConfirmed = confirmedRows(board.items);
    const confirmedIndex = inConfirmed.findIndex(
      (row) => row.application_id === saved,
    );
    if (confirmedIndex >= 0) {
      setConfirmedOpen(true);
      setConfirmedLimit((current) =>
        confirmedIndex >= current ? confirmedIndex + 1 : current,
      );
      setReturnTarget(saved);
      return;
    }
    const inPending = pendingRows(board.items);
    const pendingRow = inPending.find((row) => row.application_id === saved);
    if (!pendingRow) return;
    const band = estimateBand(pendingRow);
    setBandOpen((current) => {
      if (current.get(band) === true) return current;
      const next = new Map(current);
      next.set(band, true);
      return next;
    });
    const bandIndex = inPending
      .filter((row) => estimateBand(row) === band)
      .findIndex((row) => row.application_id === saved);
    setBandLimits((current) => {
      const existing = current[band] ?? GROUP_PAGE_SIZE;
      return bandIndex >= existing
        ? { ...current, [band]: bandIndex + 1 }
        : current;
    });
    setReturnTarget(saved);
  }, [board, runId, session]);

  useEffect(() => {
    if (returnTarget === null) return;
    const target = returnTarget;
    setReturnTarget(null);
    const escaped = target.replace(/["\\]/gu, "\\$&");
    const link = boardRef.current?.querySelector<HTMLElement>(
      `[data-application-id="${escaped}"]`,
    );
    if (!link) return;
    link.scrollIntoView({ block: "center" });
    link.focus();
  }, [returnTarget]);

  useEffect(() => {
    setSource((prev) => (prev?.run.id === sourceId ? prev : null));
    if (!sourceId || blocked) return;
    const controller = new AbortController();
    void getBoard(session, sourceId, controller.signal).then(
      (read) => {
        if (!controller.signal.aborted) setSource(read);
      },
      () => {
        if (!controller.signal.aborted) setSource(null);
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
    working,
    onQueued: () => {
      setAttempt((value) => value + 1);
    },
  });

  const intakeActive = intake?.active ?? false;
  const queueBusy = queueWorking({ ...aiQueue, active: autoQueue });
  useEffect(() => {
    activity.current = { intakeActive, queueBusy };
    if (intakeActive || queueBusy) wake.current();
  }, [intakeActive, queueBusy]);

  /** One step the staff ask for on a row; the notice line tells how it goes. */
  async function work(
    row: BoardRow,
    step: () => Promise<string>,
    said: { started: string; failed: string },
  ) {
    setWorking(row.application_id);
    setNotice(said.started);
    noticeLine.current?.focus();
    try {
      setNotice(await step());
      setAttempt((value) => value + 1);
    } catch (error) {
      setNotice(error instanceof IntakeError ? error.message : said.failed);
    } finally {
      setWorking(null);
    }
  }

  function rerun(row: BoardRow) {
    const name = candidateName(row, blindOn, "ứng viên");
    void work(
      row,
      async () => {
        await runBoardAi(session, runId, row);
        return `Đã xếp hàng AI cho hồ sơ của ${name}.`;
      },
      {
        started: `Đang gửi yêu cầu AI cho hồ sơ của ${name}…`,
        failed: "Chưa gửi được yêu cầu AI. Thử lại sau.",
      },
    );
  }

  function read(row: BoardRow) {
    const documentId = row.document.document_id;
    if (documentId === null) return;
    const name = candidateName(row, blindOn, "ứng viên");
    void work(
      row,
      async () => {
        const state = await readCv(session, row.candidate_id, documentId);
        aiQueue.noteRead(row.application_id);
        return state === "complete" || state === "partial"
          ? `Đã đọc CV của ${name}. Có thể chạy AI cho hồ sơ này.`
          : `Không đọc được chữ trong CV của ${name}. Chọn Chấm điểm để chấm tay hoặc tải lên bản PDF khác.`;
      },
      {
        started: `Đang đọc CV của ${name}…`,
        failed: "Chưa đọc được CV. Thử lại sau.",
      },
    );
  }

  const confirmed = board ? confirmedRows(board.items) : [];
  const pending = board ? pendingRows(board.items) : [];
  const endingPendingCount = pending.filter(
    (row) =>
      !!row.consent_expires_at &&
      consentLeft(row.consent_expires_at, now)?.ending === true,
  ).length;
  const groups = board
    ? pendingGroups(pending, {
        canWrite: writer,
        autoQueue,
        intakeActive,
        failures: aiQueue.failures,
      })
    : [];
  const effectiveBandOpen = board ? openBands(bandOpen, groups) : bandOpen;
  if (effectiveBandOpen !== bandOpen) setBandOpen(effectiveBandOpen);

  function toggleBand(band: EstimateBand) {
    setBandOpen((current) => {
      const next = new Map(current);
      next.set(band, !(current.get(band) === true));
      return next;
    });
  }

  function moreBand(band: EstimateBand) {
    const items = groups.find((group) => group.band === band)?.items ?? [];
    setBandLimits((current) => ({
      ...current,
      [band]: nextShownLimit(items, current[band] ?? GROUP_PAGE_SIZE),
    }));
  }

  const eta = board ? etaText(board, now) : null;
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
    board && source && source.run.id === sourceId
      ? rankChanges(board.items, source.items)
      : null;

  return (
    <div
      ref={boardRef}
      data-cv-screen=""
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
    >
      <header className="grid gap-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 flex-[1_1_22rem] gap-1.5">
            <h1
              tabIndex={-1}
              className="m-0 text-2xl font-bold leading-tight text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              {board?.run.title ?? "Lượt sàng lọc"}
            </h1>
            <p className="m-0 text-sm text-muted-foreground">
              {board
                ? `${board.run.position_title} · bộ tiêu chí phiên bản ${String(board.run.rubric_version)} · ${String(board.items.length)} hồ sơ`
                : "Bảng xếp hạng một lượt sàng lọc CV theo vị trí."}
            </p>
            {board?.run.source && (
              <p className="m-0 text-sm text-muted-foreground">
                Xếp lại từ lượt{" "}
                <a
                  href={`#screening/${encodeURIComponent(board.run.source.id)}`}
                  className="font-semibold text-[var(--brand-text,#123fc4)] underline underline-offset-4"
                >
                  {board.run.source.title}
                </a>{" "}
                (bộ tiêu chí phiên bản {board.run.source.rubric_version} →{" "}
                {board.run.rubric_version}).
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <BlindToggle />
            {board && (
              <RescoreAction
                session={session}
                board={board}
                canWrite={writer}
                blocked={blocked}
              />
            )}
            {board ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onOpenPosition(board.run.company_id, board.run.position_id);
                }}
              >
                <IconArrowLeft className="size-4" aria-hidden="true" />
                Về vị trí tuyển dụng
              </Button>
            ) : (
              <Button variant="outline" asChild>
                <a href="#positions">
                  <IconArrowLeft className="size-4" aria-hidden="true" />
                  Về vị trí tuyển dụng
                </a>
              </Button>
            )}
          </div>
        </div>
        <BlindNotice />
      </header>

      {state.kind === "loading" && (
        <UiStateNotice
          kind="loading"
          className="my-0"
          title="Đang tải bảng sàng lọc…"
        />
      )}

      {state.kind === "failed" && (
        <UiStateNotice kind="error" className="my-0" title={state.message}>
          <div className="mt-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setAttempt((value) => value + 1);
                setAccessAttempt((value) => value + 1);
              }}
            >
              Thử lại
            </Button>
          </div>
        </UiStateNotice>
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

      <p
        role="status"
        className="m-0 text-sm font-medium text-foreground empty:sr-only"
      >
        {aiWaitText}
      </p>
      <p
        ref={noticeLine}
        role="status"
        tabIndex={-1}
        className="m-0 text-sm text-muted-foreground empty:sr-only focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {notice}
      </p>

      {autoQueue && aiQueue.paused && (
        <UiStateNotice
          kind="conflict"
          className="my-0"
          title={`Tạm dừng gửi hồ sơ cho AI của lượt này: ${aiQueue.paused}`}
        >
          <div className="mt-2.5">
            <Button type="button" variant="outline" onClick={aiQueue.resume}>
              Tiếp tục xếp hàng AI
            </Button>
          </div>
        </UiStateNotice>
      )}

      {autoQueue && !aiQueue.paused && aiQueue.waiting > 0 && (
        <p role="status" className="m-0 text-sm font-medium text-foreground">
          Đang xếp hàng AI theo bộ tiêu chí mới: còn {aiQueue.waiting} hồ sơ
          chưa gửi. Giữ màn hình này mở để gửi tiếp.
        </p>
      )}
      {rescoreNote && (
        <p className="m-0 text-sm text-muted-foreground">{rescoreNote}</p>
      )}
      {autoQueue && !aiQueue.paused && aiQueue.reading > 0 && (
        <p role="status" className="m-0 text-sm font-medium text-foreground">
          Đang đọc lại CV theo bộ đọc hiện tại: còn {aiQueue.reading} hồ sơ. Đọc
          xong hồ sơ nào thì hồ sơ đó được gửi cho AI.
        </p>
      )}
      {autoQueue && aiQueue.failures.size > 0 && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {aiQueue.failures.size} hồ sơ chưa gửi được cho AI; lý do ghi ở từng
          dòng, bấm nút ở dòng đó để thử lại.
        </p>
      )}

      {board && (
        <div className="grid min-w-0 gap-5">
          {endingPendingCount > 0 && (
            <p className="m-0 rounded-[var(--radius)] border border-warning/40 bg-warning-soft/50 px-3.5 py-2 text-sm font-medium text-warning">
              {`${String(endingPendingCount)} hồ sơ chưa chấm sẽ hết hạn đồng ý trong ${String(CONSENT_WARNING_DAYS)} ngày tới. Chấm các hồ sơ này trước.`}
            </p>
          )}
          {confirmed.length > 0 ? (
            <section
              className="grid min-w-0 gap-2.5"
              aria-labelledby="confirmed"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="confirmed"
                  className="m-0 text-base font-semibold text-foreground"
                >
                  <FoldButton
                    open={confirmedOpen}
                    onToggle={() => {
                      setConfirmedOpen((was) => !was);
                    }}
                    controls={confirmedPanelId}
                    className="text-base"
                  >
                    <span>Đã chấm ({String(confirmed.length)})</span>
                  </FoldButton>
                </h2>
                <Badge variant="success" size="sm">
                  Điểm do nhân viên chấm
                </Badge>
              </div>
              <div
                id={confirmedPanelId}
                hidden={!confirmedOpen}
                className="grid min-w-0 gap-2"
              >
                {confirmedOpen && (
                  <ConfirmedTable
                    rows={confirmed}
                    limit={confirmedLimit}
                    now={now}
                    onMore={() => {
                      setConfirmedLimit((current) => current + GROUP_PAGE_SIZE);
                    }}
                    runId={runId}
                  />
                )}
              </div>
            </section>
          ) : (
            board.run.source && (
              <p className="m-0 text-sm text-muted-foreground">
                Chưa có hồ sơ nào được chấm theo bộ tiêu chí của lượt này. Hồ sơ
                gắn phiên bản cũ được chấm theo phiên bản đó, nên chỉ có ước
                tính AI ở đây.
              </p>
            )
          )}

          <section className="grid min-w-0 gap-2.5" aria-labelledby="pending">
            <h2
              id="pending"
              className="m-0 text-base font-semibold text-foreground"
            >
              Chờ chấm ({String(pending.length)})
            </h2>
            {pending.length === 0 ? (
              <p className="m-0 text-sm text-muted-foreground">
                {board.items.length === 0
                  ? "Lượt sàng lọc chưa có hồ sơ nào."
                  : "Mọi hồ sơ trong lượt đã được chấm."}
              </p>
            ) : (
              <PendingTable
                groups={groups}
                runVersion={board.run.rubric_version}
                partialRule={board.partial_rule}
                working={working}
                onRerun={rerun}
                onRead={read}
                changes={changes}
                now={now}
                sourceTitle={board.run.source?.title ?? null}
                openGroups={effectiveBandOpen}
                onToggleGroup={toggleBand}
                bandLimits={bandLimits}
                onMoreBand={moreBand}
                runId={runId}
              />
            )}
          </section>
        </div>
      )}
    </div>
  );
}

const noSubscribe = () => () => {};
const noSnapshot = () => null;
