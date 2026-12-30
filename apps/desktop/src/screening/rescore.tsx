import { useEffect, useId, useRef, useState } from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { CandidateDialog } from "../candidates/dialog";
import {
  readCv,
  rescoreRun,
  runBoardAi,
  type BoardRow,
  type ScreeningBoard,
} from "./client";
import {
  needsAi,
  queueAsks,
  queueFailureSettled,
  queueReads,
  readStepSettled,
  rescoreTitle,
  RUN_TITLE_CHARACTERS,
  type AskedRows,
  type QueueScope,
  type QueueStepMark,
} from "./matching";
import { IntakeError, readCvOutcome, runAiOutcome } from "./orchestrator";

/** "Xem thứ tự theo tiêu chí mới" when the position has a newer approved rubric, or
 * the way to the run already rescored on it. */
export function RescoreAction({
  session,
  board,
  canWrite,
  blocked,
}: {
  session: MemorySessionState;
  board: ScreeningBoard;
  canWrite: boolean;
  blocked: boolean;
}) {
  const [open, setOpen] = useState(false);
  const newer = board.newer_rubric;
  if (!newer) return null;
  if (newer.rescore_run_id) {
    return (
      <Button variant="outline" size="sm" asChild>
        <a href={`#screening/${encodeURIComponent(newer.rescore_run_id)}`}>
          Mở lượt xếp lại theo phiên bản {newer.rubric_version}
        </a>
      </Button>
    );
  }
  if (!canWrite) return null;
  return (
    <>
      <Button
        type="button"
        variant="default"
        size="sm"
        disabled={blocked}
        onClick={() => {
          setOpen(true);
        }}
      >
        Xem thứ tự theo tiêu chí mới
      </Button>
      {open && (
        <RescoreDialog
          session={session}
          board={board}
          version={newer.rubric_version}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function RescoreDialog({
  session,
  board,
  version,
  onClose,
}: {
  session: MemorySessionState;
  board: ScreeningBoard;
  version: number;
  onClose: () => void;
}) {
  const inputId = useId();
  const hintId = useId();
  const [title, setTitle] = useState(() =>
    rescoreTitle(board.run.title, version),
  );
  const [editingName, setEditingName] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const key = useRef(crypto.randomUUID());
  const inputRef = useRef<HTMLInputElement>(null);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (editingName && !locked) inputRef.current?.focus();
  }, [editingName, locked]);

  async function start() {
    if (pending || title.trim() === "") return;
    setPending(true);
    setMessage("");
    try {
      const result = await rescoreRun(
        session,
        board.run.id,
        title.trim(),
        key.current,
      );
      window.location.hash = `screening/${encodeURIComponent(result.run.id)}`;
    } catch (error) {
      if (error instanceof IntakeError && error.refused) {
        key.current = crypto.randomUUID();
      } else {
        setLocked(true);
      }
      setMessage(
        error instanceof IntakeError
          ? error.message
          : "Chưa tạo được lượt mới. Kiểm tra kết nối rồi thử lại.",
      );
      setPending(false);
    }
  }

  return (
    <CandidateDialog
      title="Cho AI xếp lại theo bộ tiêu chí mới"
      pending={pending}
      onClose={onClose}
    >
      <form
        className="grid min-w-0 gap-4"
        aria-label="Cho AI xếp lại theo bộ tiêu chí mới"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <p className="m-0 text-sm text-foreground">
          AI sẽ đọc lại {String(board.items.length)} hồ sơ theo bộ tiêu chí mới
          trong lượt riêng.
        </p>
        <fieldset
          disabled={pending}
          className="grid min-w-0 gap-2 border-0 p-0"
        >
          {editingName ? (
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={inputId}>
                Tên lượt mới{" "}
                <span className="text-destructive" aria-hidden="true">
                  *
                </span>
              </Label>
              <Input
                ref={inputRef}
                id={inputId}
                aria-label="Tên lượt mới"
                required
                value={title}
                disabled={locked}
                maxLength={RUN_TITLE_CHARACTERS}
                aria-describedby={locked ? hintId : undefined}
                onChange={(event) => {
                  setTitle(event.target.value);
                }}
              />
              {locked && (
                <p id={hintId} className="m-0 text-xs text-muted-foreground">
                  Giữ nguyên tên để bấm lại không mở thêm một lượt.
                </p>
              )}
            </div>
          ) : (
            <div className="grid min-w-0 gap-1.5">
              <span className="text-sm font-medium text-foreground">
                Tên lượt mới
              </span>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 px-3 py-2">
                <span className="min-w-0 break-words text-sm text-foreground">
                  {title}
                </span>
                {!locked && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      setEditingName(true);
                    }}
                  >
                    Đổi tên
                  </Button>
                )}
              </div>
              {locked && (
                <p id={hintId} className="m-0 text-xs text-muted-foreground">
                  Giữ nguyên tên để bấm lại không mở thêm một lượt.
                </p>
              )}
            </div>
          )}
        </fieldset>
        {message && (
          <UiStateNotice kind="error" className="my-0" title={message} />
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            Đóng
          </Button>
          <Button
            type="submit"
            variant="default"
            disabled={pending || title.trim() === ""}
          >
            {pending ? "Đang tạo lượt…" : "Tạo lượt mới"}
          </Button>
        </div>
      </form>
    </CandidateDialog>
  );
}

type QueueStep = "ai" | "read";

export const CV_READ_FAILED = "Chưa đọc được CV. Thử lại sau.";

function stepOpen(
  item: BoardRow,
  step: QueueStep,
  scope: QueueScope,
  rereading: ReadonlyMap<string, string>,
): boolean {
  const docId = item.document.document_id;
  return step === "ai"
    ? queueAsks(item, scope)
    : queueReads(
        item,
        scope,
        docId !== null && rereading.get(item.application_id) === docId,
      );
}

type PausedState = Readonly<{ message: string; readOnly: boolean }>;

export type RunAiQueue = Readonly<{
  waiting: number;
  reading: number;
  readingOnly: boolean;
  paused: string | null;
  pausedReadOnly: boolean;
  failures: ReadonlyMap<string, string>;
  resume: () => void;
  /** Clear queue state for specific applications only, without touching unrelated failures. */
  resumeRows: (ids: readonly string[]) => void;
  /** Record that staff read this row's CV directly, without unpausing the queue. */
  noteRead: (applicationId: string, documentId: string) => void;
  /** Record that staff queued AI for this row directly, without unpausing the queue. */
  noteAi: (applicationId: string, jobId: string | null) => void;
}>;

/**
 * Asks the AI, one request at a time while the board is open, for each row of the scope: a
 * whole rescore run, and the rows staff sent together. A CV the current parser has not read
 * yet is read first (as "Đọc CV" would), so the AI can be asked once it
 * is. What is left is read from the board, so leaving and coming back carries on.
 * `runAiOutcome` and `readCvOutcome` decide what an answer means: a busy or unknown
 * answer is tried again later, a row that cannot go on is set aside, and anything
 * else pauses the queue until staff resume it.
 */
export function useRunAiQueue({
  session,
  board,
  active,
  scope,
  working = null,
  onQueued,
}: {
  session: MemorySessionState;
  board: ScreeningBoard | null;
  active: boolean;
  /** Which rows are the queue's; the same object until they change. */
  scope: QueueScope;
  /** An application staff are acting on directly; the queue leaves it alone until done. */
  working?: string | null;
  onQueued: () => void;
}): RunAiQueue {
  const [paused, setPaused] = useState<PausedState | null>(null);
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  // Counts up to look for the next row when nothing else changed.
  const [turn, setTurn] = useState(0);
  const parked = useRef(new Map<string, number>());
  // Remembers each application whose last queued step ("read" or "ai") succeeded,
  // until a reloaded board reflects that result (or the run/session changes).
  const sent = useRef(new Map<string, QueueStepMark>());
  const rereading = useRef(new Map<string, string>());
  const failureMeta = useRef(new Map<string, QueueStepMark>());
  const unknown = useRef(0);
  const sending = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const queued = useRef(onQueued);
  queued.current = onQueued;
  const authority = staffAuthorityKey(session);
  const boardRunId = board?.run.id ?? null;

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    parked.current.clear();
    sent.current.clear();
    rereading.current.clear();
    failureMeta.current.clear();
    unknown.current = 0;
    sending.current = false;
    setPaused(null);
    setFailures((previous) => (previous.size === 0 ? previous : new Map()));
    return () => {
      controller.abort();
      sending.current = false;
    };
  }, [session, authority, boardRunId]);

  useEffect(() => {
    if (
      !board ||
      (sent.current.size === 0 &&
        rereading.current.size === 0 &&
        failureMeta.current.size === 0)
    ) {
      return;
    }
    const byId = new Map<string, BoardRow>();
    for (const item of board.items) byId.set(item.application_id, item);
    for (const [applicationId, documentId] of [...rereading.current]) {
      if (readStepSettled(byId.get(applicationId), documentId)) {
        rereading.current.delete(applicationId);
      }
    }
    for (const [applicationId, mark] of sent.current) {
      const item = byId.get(applicationId);
      if (
        !item ||
        queueFailureSettled(item, mark) ||
        !stepOpen(item, mark.step, scope, rereading.current)
      ) {
        sent.current.delete(applicationId);
      }
    }
    const cleared: string[] = [];
    for (const [applicationId, mark] of failureMeta.current) {
      if (queueFailureSettled(byId.get(applicationId), mark)) {
        failureMeta.current.delete(applicationId);
        cleared.push(applicationId);
      }
    }
    if (cleared.length > 0) {
      setFailures((previous) => {
        let next: Map<string, string> | null = null;
        for (const id of cleared) {
          if (previous.has(id)) {
            next ??= new Map(previous);
            next.delete(id);
          }
        }
        return next ?? previous;
      });
    }
  }, [board, scope]);

  useEffect(() => {
    const signal = lifetime.current?.signal;
    if (!active || !board || !signal || paused !== null || sending.current) {
      return;
    }
    // Monotonic clock: system clock rollbacks never stall or overflow waits.
    const now = performance.now();
    const parkedUntil = (item: BoardRow) =>
      parked.current.get(item.application_id) ?? 0;
    const pendingStep = (item: BoardRow, step: QueueStep) => {
      const mark = sent.current.get(item.application_id);
      if (
        mark !== undefined &&
        mark.step === step &&
        !queueFailureSettled(item, mark)
      ) {
        return false;
      }
      return stepOpen(item, step, scope, rereading.current);
    };
    const open = board.items.filter(
      (item) =>
        item.application_id !== working &&
        !failures.has(item.application_id) &&
        (pendingStep(item, "ai") || pendingStep(item, "read")),
    );
    const ready = open.filter((item) => parkedUntil(item) <= now);
    const ask = ready.find((item) => pendingStep(item, "ai"));
    const row = ask ?? ready[0];
    if (!row) {
      if (open.length === 0) return;
      // Every row left was busy: go on when the first of them may be tried again. The board
      // itself may not change until then, and is not read at all while the window is hidden.
      const timer = setTimeout(
        () => {
          setTurn((value) => value + 1);
        },
        Math.max(0, Math.min(...open.map(parkedUntil)) - now),
      );
      return () => {
        clearTimeout(timer);
      };
    }
    const runId = board.run.id;
    const applicationId = row.application_id;
    const step: QueueStep = ask ? "ai" : "read";
    const mark: QueueStepMark =
      step === "read"
        ? { step: "read", documentId: row.document.document_id }
        : { step: "ai", jobId: row.ai_job?.id ?? null };
    sending.current = true;
    const settle = (error: unknown) => {
      if (signal.aborted) return;
      sending.current = false;
      const outcome =
        step === "ai"
          ? runAiOutcome(error, unknown.current)
          : readCvOutcome(error, unknown.current);
      const busy =
        outcome.kind === "park" &&
        error instanceof IntakeError &&
        (error.code === "AI_BUSY" ||
          (step === "read" && error.refused) ||
          error.code.endsWith("_BUSY"));
      unknown.current =
        outcome.kind === "park" && !busy ? unknown.current + 1 : 0;
      switch (outcome.kind) {
        case "queued":
          parked.current.delete(applicationId);
          sent.current.set(applicationId, mark);
          rereading.current.delete(applicationId);
          queued.current();
          break;
        case "park":
          parked.current.set(applicationId, performance.now() + outcome.ms);
          if (step === "read" && row.document.document_id !== null) {
            rereading.current.set(applicationId, row.document.document_id);
          }
          setTurn((value) => value + 1);
          break;
        case "pause":
          setPaused({
            message: outcome.message,
            readOnly: step === "read" && !needsAi(row, true),
          });
          break;
        case "fail":
          parked.current.delete(applicationId);
          if (step === "read") rereading.current.delete(applicationId);
          failureMeta.current.set(applicationId, mark);
          setFailures((previous) =>
            new Map(previous).set(applicationId, outcome.message),
          );
          break;
      }
    };
    if (step === "ai") {
      void runBoardAi(session, runId, row, signal).then(() => {
        settle(null);
      }, settle);
    } else {
      void readCv(
        session,
        row.candidate_id,
        row.document.document_id ?? "",
        signal,
      ).then((state) => {
        if (
          state === "complete" ||
          state === "partial" ||
          state === "unreadable"
        ) {
          settle(null);
        } else {
          settle(
            new IntakeError("PDF_EXTRACTION_FAILED", CV_READ_FAILED, true),
          );
        }
      }, settle);
    }
  }, [
    session,
    authority,
    board,
    active,
    scope,
    working,
    paused,
    failures,
    turn,
  ]);

  const left = (test: (item: BoardRow) => boolean) =>
    board
      ? board.items.filter(
          (item) => test(item) && !failures.has(item.application_id),
        ).length
      : 0;
  const markManual = (applicationId: string, mark: QueueStepMark) => {
    parked.current.delete(applicationId);
    sent.current.set(applicationId, mark);
    rereading.current.delete(applicationId);
    failureMeta.current.delete(applicationId);
    setFailures((previous) => {
      if (!previous.has(applicationId)) return previous;
      const next = new Map(previous);
      next.delete(applicationId);
      return next;
    });
  };
  const openAi = (item: BoardRow) =>
    stepOpen(item, "ai", scope, rereading.current);
  const openRead = (item: BoardRow) =>
    stepOpen(item, "read", scope, rereading.current);
  const waiting = left(openAi);
  const reading = left(openRead);
  const readingOnly =
    reading > 0 && left((item) => openRead(item) && needsAi(item, true)) === 0;
  return {
    waiting,
    reading,
    readingOnly,
    paused: paused?.message ?? null,
    pausedReadOnly: paused?.readOnly === true,
    failures,
    resume: () => {
      parked.current.clear();
      sent.current.clear();
      rereading.current.clear();
      failureMeta.current.clear();
      unknown.current = 0;
      setFailures(new Map());
      setPaused(null);
    },
    resumeRows: (ids) => {
      const target = new Set(ids);
      for (const id of target) {
        parked.current.delete(id);
        sent.current.delete(id);
        rereading.current.delete(id);
        failureMeta.current.delete(id);
      }
      unknown.current = 0;
      setFailures((previous) => {
        let next: Map<string, string> | null = null;
        for (const id of target) {
          if (previous.has(id)) {
            next ??= new Map(previous);
            next.delete(id);
          }
        }
        return next ?? previous;
      });
      setPaused(null);
    },
    noteRead: (applicationId, documentId) => {
      markManual(applicationId, { step: "read", documentId });
    },
    noteAi: (applicationId, jobId) => {
      markManual(applicationId, { step: "ai", jobId });
    },
  };
}

const EMPTY_ASKED: AskedRows = new Map();
const EMPTY_IDS: ReadonlySet<string> = new Set();

/** Per-run manual bulk queue targets (AI ask-all or read-only CV re-read). */
export function useManualBoardQueue(runId: string) {
  const [state, setState] = useState<
    Readonly<{
      runId: string;
      asked: AskedRows;
      readOnly: ReadonlySet<string>;
    }>
  >(() => ({ runId, asked: EMPTY_ASKED, readOnly: EMPTY_IDS }));
  const asked = state.runId === runId ? state.asked : EMPTY_ASKED;
  const readOnly = state.runId === runId ? state.readOnly : EMPTY_IDS;
  return {
    asked,
    readOnly,
    hasAny: asked.size > 0 || readOnly.size > 0,
    ask: (rows: readonly BoardRow[]) => {
      setState({
        runId,
        asked: new Map(
          rows.map((row) => [row.application_id, row.ai_job?.id ?? null]),
        ),
        readOnly: EMPTY_IDS,
      });
    },
    reread: (rows: readonly BoardRow[]) => {
      setState({
        runId,
        asked: EMPTY_ASKED,
        readOnly: new Set(rows.map((row) => row.application_id)),
      });
    },
  };
}
