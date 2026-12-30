import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IconArrowLeft } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { showIntegrityBadge } from "../applications/integrity";
import {
  BlindNotice,
  BlindToggle,
  useBlindScoring,
} from "../applications/review/blind-pane";
import { FoldButton } from "../fold-button";
import { takeScreen } from "../screen-memory";
import { CONSENT_WARNING_DAYS, consentLeft } from "../format";
import { AiStatus } from "./ai-status";
import {
  formatBoardNotice,
  type BoardNotice,
  type NoticeSubject,
} from "./board-notice";
import { canApplyInBatch } from "./apply-proposals";
import { BoardBulkApply, useBoardSelection } from "./board-selection";
import { ConfirmedTable, PendingTable } from "./board-tables";
import {
  getBoard,
  readCv,
  runBoardAi,
  type BoardRow,
  type ScreeningBoard,
} from "./client";
import {
  askableRows,
  confirmedRows,
  estimateBand,
  GROUP_PAGE_SIZE,
  hasPendingBoardProposal,
  needsAi,
  needsRereadOnly,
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
import { aiQueueNote, type AiQueueOrder } from "./queue-note";
import {
  CV_READ_FAILED,
  RescoreAction,
  useManualBoardQueue,
  useRunAiQueue,
} from "./rescore";
import { intakeFor } from "./store";
import { useBoardAccess } from "./use-board-access";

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
  const [working, setWorking] = useState<string | null>(null);
  const manual = useManualBoardQueue(runId);
  const [notice, setNotice] = useState<BoardNotice | null>(null);
  const noticeLine = useRef<HTMLParagraphElement>(null);
  const pendingHeadingRef = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const {
    access,
    retry: retryAccess,
    retryIfFailed: retryAccessIfFailed,
  } = useBoardAccess({ session, blocked, pollMs });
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
    let hadError = false;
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
      const started = performance.now();
      try {
        const board = await getBoard(session, runId, controller.signal);
        lastLoadMs = Math.max(0, performance.now() - started);
        if (controller.signal.aborted) return;
        latest = board;
        setState({ kind: "ready", board });
        setNow(Date.now());
        if (hadError) {
          hadError = false;
          retryAccessIfFailed();
        }
      } catch (error) {
        lastLoadMs = Math.max(0, performance.now() - started);
        if (controller.signal.aborted) return;
        hadError = true;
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
  }, [session, runId, blocked, pollMs, attempt, retryAccessIfFailed]);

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

  const writer = access.kind === "ready" && access.canWrite;
  const autoQueue = !!sourceId && writer && !blocked;
  const scope = useMemo(
    () => ({
      all: autoQueue,
      asked: manual.asked,
      readOnly: manual.readOnly,
    }),
    [autoQueue, manual.asked, manual.readOnly],
  );
  const sending = autoQueue || (manual.hasAny && writer && !blocked);
  const aiQueue = useRunAiQueue({
    session,
    board,
    active: sending,
    scope,
    working,
    onQueued: () => {
      setAttempt((value) => value + 1);
    },
  });

  const intakeActive = intake?.active ?? false;
  const queueBusy = queueWorking({ ...aiQueue, active: sending });
  useEffect(() => {
    activity.current = { intakeActive, queueBusy };
    if (intakeActive || queueBusy) wake.current();
  }, [intakeActive, queueBusy]);

  /** One step the staff ask for on a row; the notice line tells how it goes. */
  async function work(
    row: BoardRow,
    step: () => Promise<BoardNotice>,
    said: { started: BoardNotice; failed: string },
  ) {
    setWorking(row.application_id);
    setNotice(said.started);
    noticeLine.current?.focus();
    try {
      setNotice(await step());
      setAttempt((value) => value + 1);
    } catch (error) {
      setNotice({
        kind: "text",
        text: error instanceof IntakeError ? error.message : said.failed,
      });
    } finally {
      setWorking(null);
    }
  }

  function rerun(row: BoardRow) {
    const subject: NoticeSubject = {
      application_id: row.application_id,
      candidate_name: row.candidate_name,
    };
    void work(
      row,
      async () => {
        await runBoardAi(session, runId, row);
        aiQueue.noteAi(row.application_id, row.ai_job?.id ?? null);
        return { kind: "ai_queued", subject };
      },
      {
        started: { kind: "ai_started", subject },
        failed: "Chưa gửi được yêu cầu AI. Thử lại sau.",
      },
    );
  }

  function read(row: BoardRow) {
    const documentId = row.document.document_id;
    if (documentId === null) return;
    const subject: NoticeSubject = {
      application_id: row.application_id,
      candidate_name: row.candidate_name,
    };
    void work(
      row,
      async () => {
        const state = await readCv(session, row.candidate_id, documentId);
        if (state === "complete" || state === "partial") {
          aiQueue.noteRead(row.application_id, documentId);
          return {
            kind: needsAi(row, true) ? "read_done" : "read_done_keep_ai",
            subject,
          };
        }
        if (state === "unreadable") {
          aiQueue.noteRead(row.application_id, documentId);
          return { kind: "read_unreadable", subject };
        }
        return { kind: "text", text: CV_READ_FAILED };
      },
      {
        started: { kind: "read_started", subject },
        failed: CV_READ_FAILED,
      },
    );
  }

  const confirmed = board ? confirmedRows(board.items) : [];
  const pending = useMemo(
    () => (board ? pendingRows(board.items) : []),
    [board],
  );
  const eligible = useMemo(() => pending.filter(canApplyInBatch), [pending]);
  const closeReadingCount = pending.filter(
    (row) => hasPendingBoardProposal(row) && showIntegrityBadge(row.integrity),
  ).length;
  const selection = useBoardSelection(runId, eligible, board !== null);
  const canBulkApply = writer && eligible.length > 0;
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
  const askable = askableRows(groups);
  const rereadable = writer ? pending.filter(needsRereadOnly) : [];
  const idleActions = !queueBusy && !intakeActive && aiQueue.paused === null;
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
            {board && (
              <p className="m-0 text-sm text-muted-foreground">
                {`${board.run.position_title} · bộ tiêu chí phiên bản ${String(board.run.rubric_version)} · ${String(board.items.length)} hồ sơ`}
              </p>
            )}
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
                size="sm"
                onClick={() => {
                  onOpenPosition(board.run.company_id, board.run.position_id);
                }}
              >
                <IconArrowLeft className="size-4" aria-hidden="true" />
                Về vị trí tuyển dụng
              </Button>
            ) : (
              <Button variant="outline" size="sm" asChild>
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
              size="sm"
              onClick={() => {
                setAttempt((value) => value + 1);
                retryAccess();
              }}
            >
              Thử lại
            </Button>
          </div>
        </UiStateNotice>
      )}

      {state.kind === "ready" && access.kind === "failed" && (
        <UiStateNotice
          kind="error"
          className="my-0"
          title="Chưa xác minh được quyền thao tác. Kiểm tra kết nối rồi thử lại."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={blocked || access.retrying}
              onClick={retryAccess}
            >
              {access.retrying ? "Đang kiểm tra…" : "Thử lại"}
            </Button>
          }
        />
      )}

      {queue && intake && (
        <IntakeProgress
          session={session}
          runId={runId}
          snapshot={intake}
          note={aiQueueNote(aiQueueOrder)}
        />
      )}

      {board && (
        <AiStatus
          board={board}
          now={now}
          queue={aiQueue}
          sending={sending}
          order={aiQueueOrder}
          left={idleActions ? askable.length : 0}
          onAskAll={() => {
            if (blocked) return;
            aiQueue.resumeRows(askable.map((row) => row.application_id));
            manual.ask(askable);
          }}
          reread={idleActions ? rereadable.length : 0}
          actionsDisabled={blocked || working !== null}
          onRereadAll={() => {
            if (blocked) return;
            aiQueue.resumeRows(rereadable.map((row) => row.application_id));
            manual.reread(rereadable);
          }}
        />
      )}

      <p
        ref={noticeLine}
        role="status"
        tabIndex={-1}
        className="m-0 text-sm text-muted-foreground empty:sr-only focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {formatBoardNotice(notice, blindOn)}
      </p>

      {board && (
        <div className="grid min-w-0 gap-5">
          {endingPendingCount > 0 && (
            <p className="m-0 rounded-[var(--radius)] border border-warning/40 bg-warning-soft/50 px-3.5 py-2 text-sm font-medium text-warning">
              {`Chấm trước ${String(endingPendingCount)} hồ sơ chưa chấm sắp hết hạn đồng ý trong ${String(CONSENT_WARNING_DAYS)} ngày.`}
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
                Chưa có hồ sơ nào được chấm theo bộ tiêu chí của lượt này.
              </p>
            )
          )}

          <section className="grid min-w-0 gap-2.5" aria-labelledby="pending">
            <h2
              id="pending"
              ref={pendingHeadingRef}
              tabIndex={-1}
              className="m-0 text-base font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Chờ chấm ({String(pending.length)})
            </h2>
            <BoardBulkApply
              session={session}
              runId={runId}
              canWrite={writer}
              blocked={blocked}
              eligibleCount={eligible.length}
              closeReadingCount={closeReadingCount}
              selection={selection}
              pendingHeadingRef={pendingHeadingRef}
              onReload={() => {
                setAttempt((value) => value + 1);
              }}
            />
            {pending.length === 0 ? (
              <p className="m-0 text-sm text-muted-foreground">
                {board.items.length === 0
                  ? "Lượt sàng lọc chưa có hồ sơ nào."
                  : "Mọi hồ sơ trong lượt đã được chấm."}
              </p>
            ) : (
              <PendingTable
                groups={groups}
                working={working}
                onRerun={rerun}
                onRead={read}
                changes={changes}
                now={now}
                openGroups={effectiveBandOpen}
                onToggleGroup={toggleBand}
                bandLimits={bandLimits}
                onMoreBand={moreBand}
                runId={runId}
                selection={
                  canBulkApply
                    ? {
                        selectedIds: selection.selectedIds,
                        onToggleRow: selection.toggleRow,
                      }
                    : undefined
                }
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
