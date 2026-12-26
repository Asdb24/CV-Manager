import { useCallback, useEffect, useRef, useState } from "react";
import {
  advance,
  newRun,
  type DeleteOutcome,
  type DeleteRun,
  type DeleteTarget,
} from "./run";

export function useDeleteRun(
  remove: (target: DeleteTarget, retried: boolean) => Promise<DeleteOutcome>,
): {
  run: DeleteRun | null;
  running: boolean;
  stopping: boolean;
  start: (targets: readonly DeleteTarget[]) => Promise<DeleteRun>;
  resume: () => Promise<DeleteRun>;
  stop: () => void;
} {
  const [run, setRun] = useState<DeleteRun | null>(null);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);

  const removeRef = useRef(remove);
  removeRef.current = remove;
  const runRef = useRef<DeleteRun | null>(null);
  const runningRef = useRef(false);
  const stopRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stopRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (!running || typeof window === "undefined") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [running]);

  const execute = useCallback(
    async (initial: DeleteRun): Promise<DeleteRun> => {
      if (runningRef.current) return runRef.current ?? initial;
      runningRef.current = true;
      stopRef.current = false;
      runRef.current = initial;
      if (aliveRef.current) {
        setRun(initial);
        setRunning(true);
        setStopping(false);
      }
      try {
        const result = await advance(
          initial,
          (target, retried) => removeRef.current(target, retried),
          () => stopRef.current,
          (next) => {
            runRef.current = next;
            if (aliveRef.current) setRun(next);
          },
        );
        runRef.current = result;
        if (aliveRef.current) setRun(result);
        return result;
      } finally {
        runningRef.current = false;
        if (aliveRef.current) {
          setRunning(false);
          setStopping(false);
        }
      }
    },
    [],
  );

  const start = useCallback(
    (targets: readonly DeleteTarget[]) => execute(newRun(targets)),
    [execute],
  );

  const resume = useCallback(() => {
    const current = runRef.current;
    if (!current) return Promise.resolve(newRun([]));
    return execute(current);
  }, [execute]);

  const stop = useCallback(() => {
    stopRef.current = true;
    if (aliveRef.current && runningRef.current) setStopping(true);
  }, []);

  return { run, running, stopping, start, resume, stop };
}
