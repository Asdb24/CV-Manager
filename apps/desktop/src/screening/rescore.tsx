import { useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button, Field, Input, StateNotice } from "@cv/ui";
import { Button as LinkButton } from "@cv/ui/reference/components/ui/button";
import { CandidateDialog } from "../candidates/dialog";
import { rescoreRun, runAi, type ScreeningBoard } from "./client";
import { needsRunAi, rescoreTitle } from "./matching";
import { IntakeError, runAiOutcome } from "./orchestrator";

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
 * request at a time, while the board is open. What is left is read from the board,
 * so leaving and coming back carries on. `runAiOutcome` decides what an answer
 * means: an application busy with another job or an unknown outcome is asked again
 * later, an application that cannot be read is set aside, and anything else pauses
 * the queue until staff resume it.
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
  paused: string | null;
  failures: ReadonlyMap<string, string>;
  resume: () => void;
} {
  const [paused, setPaused] = useState<string | null>(null);
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const parked = useRef(new Map<string, number>());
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
    const row = board.items.find(
      (item) =>
        needsRunAi(item) &&
        !failures.has(item.application_id) &&
        (parked.current.get(item.application_id) ?? 0) <= now,
    );
    if (!row) return;
    const runId = board.run.id;
    const applicationId = row.application_id;
    const id = `${runId}:${applicationId}`;
    const key = keys.get(id) ?? crypto.randomUUID();
    keys.set(id, key);
    sending.current = true;
    const settle = (error: unknown) => {
      sending.current = false;
      if (signal.aborted) return;
      const outcome = runAiOutcome(error, unknown.current);
      unknown.current =
        outcome.kind === "park" &&
        !(error instanceof IntakeError && error.code === "AI_BUSY")
          ? unknown.current + 1
          : 0;
      switch (outcome.kind) {
        case "queued":
          keys.delete(id);
          // The board now shows the job; reading it picks the next application.
          queued.current();
          break;
        case "park":
          // The next board read (the board's own pace) looks again.
          parked.current.set(applicationId, Date.now() + outcome.ms);
          break;
        case "pause":
          setPaused(outcome.message);
          break;
        case "fail":
          keys.delete(id);
          setFailures((previous) =>
            new Map(previous).set(applicationId, outcome.message),
          );
          break;
      }
    };
    void runAi(session, runId, applicationId, key, signal).then(() => {
      settle(null);
    }, settle);
  }, [session, board, active, paused, failures]);

  const waiting = board
    ? board.items.filter(
        (item) => needsRunAi(item) && !failures.has(item.application_id),
      ).length
    : 0;
  return {
    waiting,
    paused,
    failures,
    resume: () => {
      parked.current.clear();
      unknown.current = 0;
      setFailures(new Map());
      setPaused(null);
    },
  };
}
