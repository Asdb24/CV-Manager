import { useCallback, useState } from "react";
import { positionNextStep, type PositionReadiness } from "./readiness";

export type PositionTab = "description" | "sources" | "criteria" | "applicants";

function defaultTabFor(
  readiness: PositionReadiness | null,
  requestedTab: PositionTab | null,
): PositionTab {
  if (requestedTab) return requestedTab;
  if (!readiness) return "description";
  const next = positionNextStep(readiness);
  return next ? next.tab : "applicants";
}

/**
 * Decides the opening tab of a position once per load: a requested tab wins,
 * else the tab of the next missing step, else "Hồ sơ" when the position can accept CVs.
 * Never jumps tabs afterwards when the same position refreshes.
 */
export function usePositionTab(
  positionId: string | null,
  readiness: PositionReadiness | null,
  requestedTab: PositionTab | null = null,
): { tab: PositionTab; setTab: (tab: PositionTab) => void } {
  const [state, setState] = useState<{
    positionId: string | null;
    settled: boolean;
    requestedTab: PositionTab | null;
    tab: PositionTab;
  }>(() => ({
    positionId,
    settled:
      positionId !== null && (requestedTab !== null || readiness !== null),
    requestedTab,
    tab: defaultTabFor(readiness, requestedTab),
  }));

  let current = state;
  if (state.positionId !== positionId) {
    current = {
      positionId,
      settled:
        positionId !== null && (requestedTab !== null || readiness !== null),
      requestedTab,
      tab: defaultTabFor(readiness, requestedTab),
    };
    setState(current);
  } else if (requestedTab !== null && state.requestedTab !== requestedTab) {
    current = {
      positionId,
      settled: true,
      requestedTab,
      tab: requestedTab,
    };
    setState(current);
  } else if (requestedTab === null && state.requestedTab !== null) {
    current = {
      ...state,
      requestedTab: null,
    };
    setState(current);
  } else if (!state.settled && positionId !== null && readiness !== null) {
    current = {
      positionId,
      settled: true,
      requestedTab: state.requestedTab,
      tab: defaultTabFor(readiness, requestedTab),
    };
    setState(current);
  }

  const setTab = useCallback((next: PositionTab) => {
    setState((old) => ({ ...old, settled: true, tab: next }));
  }, []);

  return { tab: current.tab, setTab };
}
