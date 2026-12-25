import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  createQuickCreateCheckpoint,
  type QuickCreateCheckpoint,
} from "./quick-create-flow";
import type {
  QuickPositionCreated,
  QuickPositionDraft,
  QuickPositionProgressStore,
} from "./quick-create-types";
import {
  keepQuickPositionFailure,
  keepQuickPositionProgress,
  keptQuickPositionProgress,
  pendingQuickPositionRun,
  quickPositionFailure,
  quickPositionProgressStore,
} from "./workspace-store";

export interface UseQuickCreateProgressOptions {
  onBeforeOpen?: (() => void) | undefined;
  onPartialSaved?: ((checkpoint: QuickCreateCheckpoint) => void) | undefined;
  onBackgroundSettled?:
    | ((created: QuickPositionCreated | null) => void)
    | undefined;
}

/**
 * Owns kept progress, in-flight runs and post-unmount failures for one quick-create
 * scope (a company workspace or the Overview launcher).
 */
export function useQuickCreateProgress(
  session: MemorySessionState,
  authority: string | null,
  scope: string,
  options?: UseQuickCreateProgressOptions,
) {
  const onBeforeOpenRef = useRef(options?.onBeforeOpen);
  onBeforeOpenRef.current = options?.onBeforeOpen;
  const onPartialSavedRef = useRef(options?.onPartialSaved);
  onPartialSavedRef.current = options?.onPartialSaved;
  const onBackgroundSettledRef = useRef(options?.onBackgroundSettled);
  onBackgroundSettledRef.current = options?.onBackgroundSettled;

  const syncedRef = useRef({ session, scope });

  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [keptInitial] = useState(() =>
    keptQuickPositionProgress(session, scope),
  );
  const [quickCreateCheckpoint, setQuickCreateCheckpoint] =
    useState<QuickCreateCheckpoint>(
      () => keptInitial?.checkpoint ?? createQuickCreateCheckpoint(),
    );
  const [quickCreateDraft, setQuickCreateDraft] =
    useState<QuickPositionDraft | null>(() => keptInitial?.draft ?? null);
  const [quickRun, setQuickRun] = useState(() =>
    pendingQuickPositionRun(session, scope),
  );
  const quickRunPending = quickRun !== null;
  const [quickRunFailure, setQuickRunFailure] = useState(() =>
    quickPositionFailure(session, scope),
  );

  // Reload kept state when the same launcher instance switches scope or session.
  useEffect(() => {
    if (
      syncedRef.current.session === session &&
      syncedRef.current.scope === scope
    ) {
      return;
    }
    syncedRef.current = { session, scope };
    const kept = keptQuickPositionProgress(session, scope);
    setQuickCreateOpen(false);
    setQuickCreateCheckpoint(
      kept?.checkpoint ?? createQuickCreateCheckpoint(),
    );
    setQuickCreateDraft(kept?.draft ?? null);
    setQuickRun(pendingQuickPositionRun(session, scope));
    setQuickRunFailure(quickPositionFailure(session, scope));
  }, [session, scope]);

  const quickProgressStore = useMemo<QuickPositionProgressStore>(
    () => ({
      ...quickPositionProgressStore(session, authority, scope),
      leftRunning() {
        const run = pendingQuickPositionRun(session, scope);
        if (run === null) return;
        setQuickCreateOpen(false);
        setQuickRun(run);
      },
    }),
    [session, authority, scope],
  );

  useEffect(() => {
    if (
      syncedRef.current.session !== session ||
      syncedRef.current.scope !== scope
    ) {
      return;
    }
    if (pendingQuickPositionRun(session, scope) !== null) return;
    keepQuickPositionProgress(session, authority, scope, {
      checkpoint: quickCreateCheckpoint,
      draft: quickCreateDraft,
    });
  }, [session, authority, scope, quickCreateCheckpoint, quickCreateDraft]);

  useEffect(() => {
    if (quickRun === null) return;
    let active = true;
    void quickRun.then((created) => {
      if (!active) return;
      const kept = keptQuickPositionProgress(session, scope);
      setQuickCreateCheckpoint(
        kept?.checkpoint ?? createQuickCreateCheckpoint(),
      );
      setQuickCreateDraft(kept?.draft ?? null);
      setQuickRunFailure(quickPositionFailure(session, scope));
      setQuickRun(null);
      onBackgroundSettledRef.current?.(created);
    });
    return () => {
      active = false;
    };
  }, [quickRun, session, scope]);

  const openQuickCreate = useCallback(
    (blocked = false) => {
      if (blocked || quickRunPending) return;
      keepQuickPositionFailure(session, authority, scope, null);
      setQuickRunFailure(null);
      onBeforeOpenRef.current?.();
      setQuickCreateOpen(true);
    },
    [session, authority, scope, quickRunPending],
  );

  const handleQuickPartialClose = useCallback(
    (nextCheckpoint: QuickCreateCheckpoint) => {
      keepQuickPositionProgress(session, authority, scope, {
        checkpoint: nextCheckpoint,
        draft: quickCreateDraft,
      });
      setQuickCreateCheckpoint(nextCheckpoint);
      setQuickCreateOpen(false);
      if (
        nextCheckpoint.companyId !== null ||
        nextCheckpoint.positionId !== null
      ) {
        onPartialSavedRef.current?.(nextCheckpoint);
      }
    },
    [session, authority, scope, quickCreateDraft],
  );

  const clearQuickProgress = useCallback(() => {
    keepQuickPositionProgress(session, authority, scope, null);
    keepQuickPositionFailure(session, authority, scope, null);
    setQuickCreateOpen(false);
    setQuickCreateCheckpoint(createQuickCreateCheckpoint());
    setQuickCreateDraft(null);
    setQuickRunFailure(null);
  }, [session, authority, scope]);

  return {
    quickCreateOpen,
    setQuickCreateOpen,
    quickCreateCheckpoint,
    setQuickCreateCheckpoint,
    quickCreateDraft,
    setQuickCreateDraft,
    quickRunPending,
    quickRunFailure,
    quickProgressStore,
    openQuickCreate,
    handleQuickPartialClose,
    clearQuickProgress,
  };
}
