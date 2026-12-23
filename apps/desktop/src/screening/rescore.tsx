import { useEffect, useId, useRef, useState } from "react";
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
  awaitsReading,
  needsRunAi,
  readableNow,
  rescoreTitle,
  RUN_TITLE_CHARACTERS,
} from "./matching";
import { IntakeError, readCvOutcome, runAiOutcome } from "./orchestrator";

/** "Chấm lại theo bộ tiêu chí mới" when the position has a newer approved rubric, or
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
      <Button variant="outline" asChild>
        <a href={`#screening/${encodeURIComponent(newer.rescore_run_id)}`}>
          Mở lượt chấm lại theo phiên bản {newer.rubric_version}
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
        disabled={blocked}
        onClick={() => {
          setOpen(true);
        }}
      >
        Chấm lại theo bộ tiêu chí mới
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
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const key = useRef(crypto.randomUUID());
  const [locked, setLocked] = useState(false);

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
          : "Chưa tạo được lượt chấm lại. Kiểm tra kết nối rồi thử lại.",
      );
      setPending(false);
    }
  }

  return (
    <CandidateDialog
      title={`Chấm lại theo bộ tiêu chí phiên bản ${String(version)}`}
      pending={pending}
      onClose={onClose}
    >
      <form
        className="grid min-w-0 gap-4"
        aria-label="Chấm lại theo bộ tiêu chí mới"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <p className="m-0 text-sm text-foreground">
          Ứng dụng mở một lượt mới trên bộ tiêu chí phiên bản {String(version)}{" "}
          với {String(board.items.length)} hồ sơ của lượt này, rồi cho AI đọc
          lại từng hồ sơ theo bộ tiêu chí đó. Lượt hiện tại giữ nguyên.
        </p>
        <p className="m-0 text-sm text-muted-foreground">
          Mỗi hồ sơ vẫn được nhân viên chấm theo bộ tiêu chí đã gắn khi tạo hồ
          sơ. Với hồ sơ gắn phiên bản cũ, kết quả AI theo phiên bản{" "}
          {String(version)} chỉ là ước tính để so thứ tự, không phải điểm.
        </p>
        <fieldset
          disabled={pending}
          className="grid min-w-0 gap-2 border-0 p-0"
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={inputId}>
              Tên lượt chấm lại{" "}
              <span className="text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <Input
              id={inputId}
              aria-label="Tên lượt chấm lại"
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
            {pending ? "Đang tạo lượt…" : "Tạo lượt chấm lại"}
          </Button>
        </div>
      </form>
    </CandidateDialog>
  );
}

/**
 * A rescore run asks the AI for each of its applications on the run's rubric, one
 * request at a time, while the board is open. A CV the current parser has not read
 * yet is read first (as "Trích xuất dữ kiện" would), so the AI can be asked once it
 * is. What is left is read from the board, so leaving and coming back carries on.
 * `runAiOutcome` and `readCvOutcome` decide what an answer means: a busy or unknown
 * answer is tried again later, a row that cannot go on is set aside, and anything
 * else pauses the queue until staff resume it.
 */
export function useRunAiQueue({
  session,
  board,
  active,
  working = null,
  onQueued,
}: {
  session: MemorySessionState;
  board: ScreeningBoard | null;
  active: boolean;
  /** An application staff are acting on directly; the queue leaves it alone until done. */
  working?: string | null;
  onQueued: () => void;
}): {
  waiting: number;
  reading: number;
  paused: string | null;
  failures: ReadonlyMap<string, string>;
  resume: () => void;
  /** Record that staff read this row's CV directly, without unpausing the queue. */
  noteRead: (applicationId: string) => void;
} {
  const [paused, setPaused] = useState<string | null>(null);
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  // Counts up to look for the next row when nothing else changed.
  const [turn, setTurn] = useState(0);
  const parked = useRef(new Map<string, number>());
  const read = useRef(new Set<string>());
  const rereading = useRef(new Set<string>());
  const unknown = useRef(0);
  const sending = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const queued = useRef(onQueued);
  queued.current = onQueued;

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const signal = lifetime.current?.signal;
    if (!active || !board || !signal || paused !== null || sending.current) {
      return;
    }
    const now = Date.now();
    const parkedUntil = (item: BoardRow) =>
      parked.current.get(item.application_id) ?? 0;
    const open = board.items.filter(
      (item) =>
        item.application_id !== working &&
        !failures.has(item.application_id) &&
        (needsRunAi(item) ||
          (readableNow(item, rereading.current.has(item.application_id)) &&
            !read.current.has(item.application_id))),
    );
    const ready = open.filter((item) => parkedUntil(item) <= now);
    const ask = ready.find(needsRunAi);
    const row = ask ?? ready[0];
    if (!row) {
      if (open.length === 0) return;
      // Every row left was busy: go on when the first of them may be tried again. The board
      // itself may not change until then, and is not read at all while the window is hidden.
      const timer = setTimeout(
        () => {
          setTurn((value) => value + 1);
        },
        Math.min(...open.map(parkedUntil)) - now,
      );
      return () => {
        clearTimeout(timer);
      };
    }
    const runId = board.run.id;
    const applicationId = row.application_id;
    sending.current = true;
    const settle = (error: unknown) => {
      sending.current = false;
      if (signal.aborted) return;
      const outcome = ask
        ? runAiOutcome(error, unknown.current)
        : readCvOutcome(error, unknown.current);
      const busy =
        outcome.kind === "park" &&
        error instanceof IntakeError &&
        (error.code === "AI_BUSY" ||
          (!ask && error.refused) ||
          error.code.endsWith("_BUSY"));
      unknown.current =
        outcome.kind === "park" && !busy ? unknown.current + 1 : 0;
      switch (outcome.kind) {
        case "queued":
          if (!ask) {
            read.current.add(applicationId);
            rereading.current.delete(applicationId);
          }
          queued.current();
          break;
        case "park":
          parked.current.set(applicationId, Date.now() + outcome.ms);
          if (!ask) rereading.current.add(applicationId);
          setTurn((value) => value + 1);
          break;
        case "pause":
          setPaused(outcome.message);
          break;
        case "fail":
          if (!ask) rereading.current.delete(applicationId);
          setFailures((previous) =>
            new Map(previous).set(applicationId, outcome.message),
          );
          break;
      }
    };
    if (ask) {
      void runBoardAi(session, runId, row, signal).then(() => {
        settle(null);
      }, settle);
    } else {
      void readCv(
        session,
        row.candidate_id,
        row.document.document_id ?? "",
        signal,
      ).then(() => {
        settle(null);
      }, settle);
    }
  }, [session, board, active, working, paused, failures, turn]);

  const left = (test: (item: BoardRow) => boolean) =>
    board
      ? board.items.filter(
          (item) => test(item) && !failures.has(item.application_id),
        ).length
      : 0;
  return {
    waiting: left(needsRunAi),
    reading: left(
      (item) =>
        awaitsReading(item) || rereading.current.has(item.application_id),
    ),
    paused,
    failures,
    resume: () => {
      parked.current.clear();
      read.current.clear();
      rereading.current.clear();
      unknown.current = 0;
      setFailures(new Map());
      setPaused(null);
    },
    noteRead: (applicationId) => {
      parked.current.delete(applicationId);
      read.current.add(applicationId);
      rereading.current.delete(applicationId);
      setFailures((previous) => {
        if (!previous.has(applicationId)) return previous;
        const next = new Map(previous);
        next.delete(applicationId);
        return next;
      });
    },
  };
}
