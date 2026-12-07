import { useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button, Field, Input, StateNotice } from "@cv/ui";
import { Button as LinkButton } from "@cv/ui/reference/components/ui/button";
import { CandidateDialog } from "../candidates/dialog";
import {
  readCv,
  rescoreRun,
  runAi,
  type BoardRow,
  type ScreeningBoard,
} from "./client";
import {
  awaitsReading,
  needsRunAi,
  readableNow,
  rescoreTitle,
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
  if (newer.rescore_run_id)
    return (
      <LinkButton variant="outline" asChild>
        <a href={`#screening/${encodeURIComponent(newer.rescore_run_id)}`}>
          Mở lượt chấm lại theo phiên bản {newer.rubric_version}
        </a>
      </LinkButton>
    );
  if (!canWrite) return null;
  return (
    <>
      <Button
        appearance="primary"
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
  const [title, setTitle] = useState(() =>
    rescoreTitle(board.run.title, version),
  );
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  // One key per dialog: a resent request after an unknown outcome opens the same run.
  const key = useRef(crypto.randomUUID());
  const [locked, setLocked] = useState(false);

  async function start() {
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
      if (error instanceof IntakeError && error.refused)
        key.current = crypto.randomUUID();
      else setLocked(true);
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
      onClose={onClose}
    >
      <form
        className="candidate-form"
        aria-label="Chấm lại theo bộ tiêu chí mới"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <p>
          Ứng dụng mở một lượt mới trên bộ tiêu chí phiên bản {String(version)}{" "}
          với {String(board.items.length)} hồ sơ của lượt này, rồi cho AI đọc
          lại từng hồ sơ theo bộ tiêu chí đó. Lượt hiện tại giữ nguyên.
        </p>
        <p className="screening-muted">
          Mỗi hồ sơ vẫn được nhân viên chấm theo bộ tiêu chí đã gắn khi tạo hồ
          sơ. Với hồ sơ gắn phiên bản cũ, kết quả AI theo phiên bản{" "}
          {String(version)} chỉ là ước tính để so thứ tự, không phải điểm.
        </p>
        <fieldset disabled={pending}>
          <Field
            label="Tên lượt chấm lại"
            required
            hint={
              locked
                ? "Giữ nguyên tên để bấm lại không mở thêm một lượt."
                : null
            }
          >
            <Input
              aria-label="Tên lượt chấm lại"
              value={title}
              disabled={locked}
              maxLength={120}
              onChange={(_, data) => {
                setTitle(data.value);
              }}
            />
          </Field>
        </fieldset>
        {message && <StateNotice kind="error" title={message} />}
        <div className="cv-dialog-actions">
          <Button onClick={onClose}>Đóng</Button>
          <Button
            appearance="primary"
            type="submit"
            disabled={pending || title.trim() === ""}
          >
            {pending ? "Đang tạo lượt…" : "Tạo lượt chấm lại"}
          </Button>
        </div>
      </form>
    </CandidateDialog>
  );
}

// Keys by run and application, kept while the app runs: after an unknown outcome
// the same request is resent with the same key and never queues a second job.
const keys = new Map<string, string>();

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
  onQueued,
}: {
  session: MemorySessionState;
  board: ScreeningBoard | null;
  active: boolean;
  onQueued: () => void;
}): {
  waiting: number;
  reading: number;
  paused: string | null;
  failures: ReadonlyMap<string, string>;
  resume: () => void;
  /** Try one set-aside row again; a CV whose reading failed is read again. */
  retry: (row: BoardRow) => void;
} {
  const [paused, setPaused] = useState<string | null>(null);
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const parked = useRef(new Map<string, number>());
  // CVs read during this visit: the board shows "pending" until its next read.
  const read = useRef(new Set<string>());
  // CVs whose reading is to be tried again: a reading that failed for a moment is
  // recorded as failed (the board says "failed", not "pending"), yet it is retried.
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
    if (!active || !board || !signal || paused !== null || sending.current)
      return;
    const now = Date.now();
    const free = (id: string) =>
      !failures.has(id) && (parked.current.get(id) ?? 0) <= now;
    const ask = board.items.find(
      (item) => needsRunAi(item) && free(item.application_id),
    );
    const unread = ask
      ? undefined
      : board.items.find(
          (item) =>
            readableNow(item, rereading.current.has(item.application_id)) &&
            !read.current.has(item.application_id) &&
            free(item.application_id),
        );
    const row = ask ?? unread;
    if (!row) return;
    const runId = board.run.id;
    const applicationId = row.application_id;
    const id = `${runId}:${applicationId}`;
    sending.current = true;
    const settle = (error: unknown) => {
      sending.current = false;
      if (signal.aborted) return;
      const outcome = ask
        ? runAiOutcome(error, unknown.current)
        : readCvOutcome(error, unknown.current);
      // A busy or passing answer waits its own time and does not grow the wait.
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
          if (ask) keys.delete(id);
          else {
            read.current.add(applicationId);
            rereading.current.delete(applicationId);
          }
          // The board now shows the job or the reading; reading it picks the next row.
          queued.current();
          break;
        case "park":
          // The next board read (the board's own pace) looks again.
          parked.current.set(applicationId, Date.now() + outcome.ms);
          if (!ask) rereading.current.add(applicationId);
          break;
        case "pause":
          setPaused(outcome.message);
          break;
        case "fail":
          if (ask) keys.delete(id);
          else rereading.current.delete(applicationId);
          setFailures((previous) =>
            new Map(previous).set(applicationId, outcome.message),
          );
          break;
      }
    };
    if (ask) {
      const key = keys.get(id) ?? crypto.randomUUID();
      keys.set(id, key);
      void runAi(session, runId, applicationId, key, signal).then(() => {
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
  }, [session, board, active, paused, failures]);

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
    retry: (row) => {
      const applicationId = row.application_id;
      parked.current.delete(applicationId);
      read.current.delete(applicationId);
      if (awaitsReading(row) || row.document.extraction === "failed")
        rereading.current.add(applicationId);
      setFailures((previous) => {
        const next = new Map(previous);
        next.delete(applicationId);
        return next;
      });
    },
  };
}
