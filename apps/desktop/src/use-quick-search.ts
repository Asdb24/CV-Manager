import { useCallback, useEffect, useRef, useState } from "react";
import type { AppSearchHit } from "@cv/ui";
import type { DesktopAccess } from "./companies/access";
import {
  fetchQuickSearchHits,
  type QuickSearchNavigation,
} from "./quick-search";

/**
 * Manages lazy Ctrl+K quick-search fetching with abort-on-close, abort-on-session-change,
 * and automatic refresh clearing when blind scoring toggles.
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
  const [searchHits, setSearchHits] = useState<readonly AppSearchHit[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchAbortRef = useRef<AbortController | null>(null);
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;

  const clearSearch = useCallback(() => {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    setSearchLoading(false);
    setSearchHits([]);
  }, []);

  useEffect(() => {
    clearSearch();
  }, [sessionId, passwordChangeRequired, blindOn, clearSearch]);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
    };
  }, []);

  const handleOpenSearch = useCallback(() => {
    const currentSession = access.session;
    if (!currentSession || passwordChangeRequired) {
      clearSearch();
      return;
    }
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const startedSessionId = currentSession.identity()?.session_id;
    setSearchLoading(true);
    void fetchQuickSearchHits(
      currentSession,
      controller.signal,
      () =>
        controller.signal.aborted ||
        access.session !== currentSession ||
        access.session.identity()?.session_id !== startedSessionId,
      blindOn,
      navigationRef.current,
    )
      .then((hits) => {
        if (searchAbortRef.current === controller) {
          searchAbortRef.current = null;
          setSearchLoading(false);
        }
        if (hits !== null) {
          setSearchHits(hits);
        }
      })
      .catch(() => {
        if (searchAbortRef.current === controller) {
          searchAbortRef.current = null;
          setSearchLoading(false);
        }
      });
  }, [access, blindOn, clearSearch, passwordChangeRequired]);

  return {
    searchHits,
    searchLoading,
    handleOpenSearch,
    clearSearch,
  };
}
