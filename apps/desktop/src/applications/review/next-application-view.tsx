import { useEffect, useRef, useState, type JSX } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconArrowRight } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import { candidateName } from "../blind";
import { useBlindScoring } from "./blind-pane";
import { findNextApplication, type NextApplication } from "./next-application";

type NextState =
  | { kind: "loading" }
  | { kind: "ready"; next: NextApplication | null }
  | { kind: "failed" };

export function NextApplicationLine({
  session,
  current,
  runId,
  open,
}: {
  session: MemorySessionState;
  current: { applicationId: string; positionId: string };
  runId: string | null;
  open: (applicationId: string) => void;
}): JSX.Element {
  const [state, setState] = useState<NextState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const blindOn = useBlindScoring();
  const { applicationId, positionId } = current;

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    void findNextApplication(
      session,
      { applicationId, positionId },
      runId,
      controller.signal,
    ).then(
      (next) => {
        if (!controller.signal.aborted) setState({ kind: "ready", next });
      },
      () => {
        if (!controller.signal.aborted) setState({ kind: "failed" });
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, applicationId, positionId, runId, attempt]);

  const statusText =
    state.kind === "loading"
      ? "Đang tìm hồ sơ tiếp theo…"
      : state.kind === "failed"
        ? "Chưa tìm được hồ sơ tiếp theo."
        : state.next === null
          ? runId !== null
            ? "Không còn hồ sơ nào cần chấm tiếp trong lượt này."
            : "Không còn hồ sơ nào cần chấm tiếp ở vị trí này."
          : "";
  const next = state.kind === "ready" ? state.next : null;

  return (
    <div className="relative flex flex-wrap items-center gap-2">
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className={
          statusText
            ? "m-0 text-sm text-muted-foreground focus-visible:rounded-[var(--radius)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
            : "sr-only"
        }
      >
        {statusText}
      </p>
      {state.kind === "failed" && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            statusRef.current?.focus();
            setAttempt((value) => value + 1);
          }}
        >
          Thử lại
        </Button>
      )}
      {next !== null && (
        <Button
          type="button"
          size="sm"
          onClick={() => {
            open(next.applicationId);
          }}
        >
          Hồ sơ tiếp theo:{" "}
          {candidateName(
            {
              application_id: next.applicationId,
              candidate_name: next.candidateName,
            },
            blindOn,
            "ứng viên",
          )}
          <IconArrowRight className="size-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
