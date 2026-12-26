import { useEffect, useRef, type RefObject } from "react";
import { readStaffAccess, type StaffAccess } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { authorityLost, DATA_REFRESH_MS } from "../refresh";
import {
  candidateFailure,
  type Candidate,
  type CandidateClient,
  type CandidateDuplicates,
  type CandidateFailure,
  type CandidatePage,
} from "./client";
import type { CandidateReadSlot } from "./lifecycle";
import type { CandidateListQuery } from "./list-view";

export function useCandidateRefresh({
  enabled,
  authority,
  blocked,
  selectedId,
  query,
  pageKey,
  client,
  session,
  authoritySlot,
  foregroundReadRef,
  aliveRef,
  onClearVisible,
  onRoleAccess,
  onReadRevoked,
  onWriteRevoked,
  onRecordDenied,
  onPage,
  onDetail,
  onDuplicates,
  onFailure,
  onStale,
  onSyncInactive,
  onAuthorityLost,
}: {
  enabled: boolean;
  authority: string | null;
  blocked: boolean;
  selectedId: string | null;
  query: CandidateListQuery;
  pageKey: string;
  client: CandidateClient;
  session: MemorySessionState;
  authoritySlot: CandidateReadSlot;
  foregroundReadRef: RefObject<object | null>;
  aliveRef: RefObject<boolean>;
  onClearVisible: () => void;
  onRoleAccess: (access: StaffAccess) => void;
  onReadRevoked: () => void;
  onWriteRevoked: () => void;
  onRecordDenied: (failure: CandidateFailure) => void;
  onPage: (value: { key: string; data: CandidatePage } | null) => void;
  onDetail: (value: Candidate | null) => void;
  onDuplicates: (value: CandidateDuplicates | null) => void;
  onFailure: (failure: CandidateFailure) => void;
  onStale: (stale: boolean) => void;
  onSyncInactive: (record: Candidate) => void;
  onAuthorityLost: (failure: CandidateFailure) => void;
}): void {
  const handlersRef = useRef({
    onClearVisible,
    onRoleAccess,
    onReadRevoked,
    onWriteRevoked,
    onRecordDenied,
    onPage,
    onDetail,
    onDuplicates,
    onFailure,
    onStale,
    onSyncInactive,
    onAuthorityLost,
  });
  handlersRef.current = {
    onClearVisible,
    onRoleAccess,
    onReadRevoked,
    onWriteRevoked,
    onRecordDenied,
    onPage,
    onDetail,
    onDuplicates,
    onFailure,
    onStale,
    onSyncInactive,
    onAuthorityLost,
  };

  useEffect(() => {
    if (!enabled) {
      handlersRef.current.onClearVisible();
      return;
    }
    let cancelled = false;
    const isCancelled = () => cancelled;
    let refreshing = false;
    const refresh = async () => {
      // Foreground loads clear private views and own their read lane. A later
      // foreground load cancels this lane before either result can publish.
      if (cancelled || refreshing || foregroundReadRef.current) return;
      refreshing = true;
      // The last authorized suggestions stay until this refresh answers, so a
      // routine refresh does not flicker. Any authority loss below clears them.
      try {
        const result = await authoritySlot.run(session, async (signal) => {
          const verified = await readStaffAccess(session, signal);
          if (!verified.permissions.includes("candidate.read"))
            return { verified, readable: false as const };
          const { text, archived, after } = query;
          try {
            const list =
              selectedId === null
                ? await client.list(text, archived, after, signal)
                : null;
            const record =
              selectedId !== null ? await client.get(selectedId, signal) : null;
            let matches: CandidateDuplicates | null = null;
            let matchesFailure: CandidateFailure | null = null;
            if (record?.consent_status === "active") {
              try {
                matches = await client.duplicates(record.id, signal);
              } catch (error) {
                const failure = candidateFailure(error);
                if (failure.status === 401 || failure.status === 403)
                  throw error;
                // A suggestion-only transport failure must not discard a draft.
                // The independently authorized list/detail can still be published.
                matchesFailure = failure.record;
              }
            }
            return {
              verified,
              readable: true as const,
              recordDenied: null,
              list,
              record,
              matches,
              matchesFailure,
            };
          } catch (error) {
            const readFailure = candidateFailure(error);
            if (
              selectedId !== null &&
              readFailure.status === 403 &&
              readFailure.record.code === "CANDIDATE_ACCESS_DENIED"
            ) {
              return {
                verified,
                readable: true as const,
                recordDenied: readFailure.record,
                list: null,
                record: null,
                matches: null,
                matchesFailure: null,
              };
            }
            throw error;
          }
        });
        if (!result || isCancelled() || !aliveRef.current) return;
        handlersRef.current.onStale(false);
        handlersRef.current.onRoleAccess(result.verified);
        if (!result.readable) {
          handlersRef.current.onReadRevoked();
          return;
        }
        if (!result.verified.permissions.includes("candidate.write"))
          handlersRef.current.onWriteRevoked();
        if (result.recordDenied) {
          handlersRef.current.onRecordDenied(result.recordDenied);
          return;
        }
        handlersRef.current.onPage(
          result.list ? { key: pageKey, data: result.list } : null,
        );
        handlersRef.current.onDetail(result.record);
        handlersRef.current.onDuplicates(result.matches);
        if (result.matchesFailure)
          handlersRef.current.onFailure(result.matchesFailure);
        if (result.record) handlersRef.current.onSyncInactive(result.record);
      } catch (error) {
        if (isCancelled() || !aliveRef.current) return;
        if (!authorityLost(error)) {
          // Offline, 429 or 5xx: keep the last authorized view and the draft.
          handlersRef.current.onStale(true);
          return;
        }
        handlersRef.current.onAuthorityLost(candidateFailure(error).record);
      } finally {
        refreshing = false;
      }
    };
    const trigger = () => {
      void refresh();
    };
    const timer = setInterval(trigger, DATA_REFRESH_MS);
    window.addEventListener("focus", trigger);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", trigger);
      authoritySlot.clear();
    };
  }, [
    enabled,
    authority,
    blocked,
    selectedId,
    query,
    pageKey,
    client,
    session,
    authoritySlot,
    foregroundReadRef,
    aliveRef,
  ]);
}
