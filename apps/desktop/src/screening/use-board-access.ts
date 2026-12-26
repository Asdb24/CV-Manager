import { useCallback, useEffect, useRef, useState } from "react";
import {
  readStaffAccess,
  staffAccessMatches,
  staffAuthorityKey,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { authorityLost } from "../refresh";
import { IDLE_POLL_MAX_MS } from "./matching";

type BoardAccessState =
  | { kind: "loading" }
  | { kind: "ready"; canWrite: boolean }
  | { kind: "failed"; retrying: boolean };

/**
 * Checks whether the current session may write on a screening board.
 * Transient failures stay `"failed"` and retry on a bounded backoff (and when
 * the tab becomes visible or the board recovers), while real read-only or
 * 401/403 answers settle as read-only without retrying.
 */
export function useBoardAccess({
  session,
  blocked,
  pollMs,
}: {
  session: MemorySessionState;
  blocked: boolean;
  pollMs: number;
}): {
  access: BoardAccessState;
  retry: () => void;
  retryIfFailed: () => void;
} {
  const authority = staffAuthorityKey(session);
  const [access, setAccess] = useState<BoardAccessState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [failures, setFailures] = useState(0);
  const failedRef = useRef(false);
  const inFlightRef = useRef(false);
  const lastAuthorityRef = useRef(authority);

  const retry = useCallback(() => {
    if (blocked) return;
    failedRef.current = false;
    setFailures(0);
    setAccess((previous) =>
      previous.kind === "failed" && !previous.retrying
        ? { kind: "failed", retrying: true }
        : previous,
    );
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setAttempt((value) => value + 1);
  }, [blocked]);

  const retryIfFailed = useCallback(() => {
    if (blocked || !failedRef.current || inFlightRef.current) return;
    failedRef.current = false;
    inFlightRef.current = true;
    setAttempt((value) => value + 1);
  }, [blocked]);

  useEffect(() => {
    const authorityChanged = lastAuthorityRef.current !== authority;
    if (authorityChanged) {
      lastAuthorityRef.current = authority;
      failedRef.current = false;
      setFailures(0);
      setAccess({ kind: "loading" });
    }
    if (blocked) {
      inFlightRef.current = false;
      setAccess((previous) =>
        previous.kind === "failed" && previous.retrying
          ? { kind: "failed", retrying: false }
          : previous,
      );
      return;
    }
    const controller = new AbortController();
    failedRef.current = false;
    inFlightRef.current = true;
    void readStaffAccess(session, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        inFlightRef.current = false;
        failedRef.current = false;
        setFailures(0);
        setAccess({
          kind: "ready",
          canWrite:
            staffAccessMatches(session, result) &&
            result.permissions.includes("candidate.write"),
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        inFlightRef.current = false;
        if (authorityLost(error) || !session.identity()) {
          failedRef.current = false;
          setFailures(0);
          setAccess({ kind: "ready", canWrite: false });
        } else {
          failedRef.current = true;
          setFailures((count) => count + 1);
          setAccess((previous) =>
            previous.kind === "failed" && !previous.retrying
              ? previous
              : { kind: "failed", retrying: false },
          );
        }
      },
    );
    return () => {
      controller.abort();
      inFlightRef.current = false;
    };
  }, [session, authority, blocked, attempt]);

  useEffect(() => {
    if (blocked || failures === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const step = Math.min(failures - 1, 10);
    const wait = Math.min(Math.max(pollMs, 0) * 2 ** step, IDLE_POLL_MAX_MS);
    const onVisibility = () => {
      if (document.hidden) {
        clearTimeout(timer);
        return;
      }
      clearTimeout(timer);
      retryIfFailed();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden) {
      timer = setTimeout(retryIfFailed, wait);
    }
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [blocked, failures, pollMs, retryIfFailed]);

  return { access, retry, retryIfFailed };
}
