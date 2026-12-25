import { useEffect, useState, type JSX } from "react";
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

  if (state.kind === "loading") {
    return (
      <p role="status" className="m-0 text-sm text-muted-foreground">
        Đang tìm hồ sơ tiếp theo…
      </p>
    );
  }

  if (state.kind === "failed") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>Chưa tìm được hồ sơ tiếp theo.</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setAttempt((value) => value + 1);
          }}
        >
          Thử lại
        </Button>
      </div>
    );
  }

  if (state.next === null) {
    return (
      <p className="m-0 text-sm text-muted-foreground">
        {runId !== null
          ? "Đã chấm hết hồ sơ của lượt này."
          : "Không còn hồ sơ chưa chấm của vị trí này."}
      </p>
    );
  }

  const { next } = state;
  const displayName = candidateName(
    {
      application_id: next.applicationId,
      candidate_name: next.candidateName,
    },
    blindOn,
    "ứng viên",
  );
  return (
    <Button
      type="button"
      size="sm"
      onClick={() => {
        open(next.applicationId);
      }}
    >
      Hồ sơ tiếp theo: {displayName}
      <IconArrowRight className="size-4" aria-hidden="true" />
    </Button>
  );
}
