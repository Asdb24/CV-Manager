import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type { AppSearchHit } from "@cv/ui";
import type { DesktopAccess } from "./companies/access";
import {
  fetchQuickSearchHits,
  searchQuickHits,
  type QuickSearchNavigation,
  type QuickSearchResult,
} from "./quick-search";

const TYPING_PAUSE_MS = 250;
const IDLE = {
  hits: [] as readonly AppSearchHit[],
  loading: false,
  failed: false,
};

/** One replaceable request: a newer one, a close or another account drops the older answer. */
function useLatestResult(access: DesktopAccess) {
  const [state, setState] = useState(IDLE);
  const current = useRef<AbortController | null>(null);

  const clear = useCallback(() => {
    current.current?.abort();
    current.current = null;
    setState(IDLE);
  }, []);

  const run = useCallback(
    (
      load: (
        session: MemorySessionState,
        signal: AbortSignal,
        isStale: () => boolean,
      ) => Promise<QuickSearchResult | null>,
      delayMs = 0,
    ) => {
      current.current?.abort();
      const session = access.session;
      if (!session) {
        clear();
        return;
      }
      const controller = new AbortController();
      current.current = controller;
      const startedSessionId = session.identity()?.session_id;
      const isStale = () =>
        controller.signal.aborted ||
        access.session !== session ||
        session.identity()?.session_id !== startedSessionId;
      setState((prev) => ({ ...prev, loading: true, failed: false }));
      const settle = (result: QuickSearchResult | null) => {
        if (current.current !== controller) return;
        current.current = null;
        setState(result === null ? IDLE : { ...result, loading: false });
      };
      const start = () => {
        if (isStale()) return;
        load(session, controller.signal, isStale).then(settle, () => {
          settle({ hits: [], failed: true });
        });
      };
      if (delayMs === 0) start();
      else {
        const timer = setTimeout(start, delayMs);
        controller.signal.addEventListener("abort", () => {
          clearTimeout(timer);
        });
      }
    },
    [access, clear],
  );

  useEffect(
    () => () => {
      current.current?.abort();
    },
    [],
  );

  return { state, run, clear };
}

/**
 * Ctrl+K search: a recent slice loaded on open, plus what the server matches for the typed
 * text. Everything is dropped on close, on another account and when blind scoring changes.
 */
export function useQuickSearch({
  access,
  sessionId,
  passwordChangeRequired,
  blindOn,
  navigation,
}: {
  access: DesktopAccess;
  sessionId: string | undefined;
  passwordChangeRequired: boolean;
  blindOn: boolean;
  navigation: QuickSearchNavigation;
}) {
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const {
    state: recent,
    run: runRecent,
    clear: clearRecent,
  } = useLatestResult(access);
  const {
    state: matched,
    run: runMatched,
    clear: clearMatched,
  } = useLatestResult(access);

  const clearSearch = useCallback(() => {
    clearRecent();
    clearMatched();
  }, [clearRecent, clearMatched]);

  useEffect(() => {
    clearSearch();
  }, [sessionId, passwordChangeRequired, blindOn, clearSearch]);

  const handleOpenSearch = useCallback(() => {
    if (passwordChangeRequired) {
      clearSearch();
      return;
    }
    runRecent((session, signal, isStale) =>
      fetchQuickSearchHits(
        session,
        signal,
        isStale,
        blindOn,
        navigationRef.current,
      ),
    );
  }, [blindOn, clearSearch, passwordChangeRequired, runRecent]);

  const handleSearchTermChange = useCallback(
    (value: string) => {
      const term = value.trim();
      if (!term || passwordChangeRequired) {
        clearMatched();
        return;
      }
      runMatched(
        (session, signal, isStale) =>
          searchQuickHits(
            session,
            signal,
            isStale,
            blindOn,
            navigationRef.current,
            term,
          ),
        TYPING_PAUSE_MS,
      );
    },
    [blindOn, clearMatched, passwordChangeRequired, runMatched],
  );

  const searchHits = useMemo(() => {
    const seen = new Set(matched.hits.map((hit) => hit.id));
    return [...matched.hits, ...recent.hits.filter((hit) => !seen.has(hit.id))];
  }, [matched.hits, recent.hits]);

  return {
    searchHits,
    searchLoading: recent.loading || matched.loading,
    searchFailed: recent.failed || matched.failed,
    handleOpenSearch,
    handleSearchTermChange,
    clearSearch,
  };
}
