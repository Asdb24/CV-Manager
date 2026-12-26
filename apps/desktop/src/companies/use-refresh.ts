import { useEffect, useRef, type RefObject } from "react";
import {
  companyFailure,
  companyQueryKey,
  readStaffAccess,
  staffAuthorityKey,
  type Company,
  type CompanyFailure,
  type CompanyPage,
  type CompanyRepository,
  type CompanyRequestScope,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { authorityLost, DATA_REFRESH_MS } from "../refresh";
import type { PendingCompanyCommand as Pending } from "./commands";
import type { CompanyEditor } from "./editor-dialogs";
import type { CompanyListQuery } from "./list-view";

export function useCompanyRefresh({
  enabled,
  authority,
  blocked,
  selectedId,
  query,
  pageKey,
  session,
  repository,
  scope,
  remembered,
  submittingRef,
  editorRef,
  commandRef,
  onRoleAccess,
  onWriteRevoked,
  onReadRevoked,
  onCompany,
  onPage,
  onConflict,
  onStale,
  onAuthorityLost,
}: {
  enabled: boolean;
  authority: string | null;
  blocked: boolean;
  selectedId: string | null;
  query: CompanyListQuery;
  pageKey: string;
  session: MemorySessionState;
  repository: CompanyRepository;
  scope: CompanyRequestScope;
  remembered: Map<string, Pending>;
  submittingRef: RefObject<boolean>;
  editorRef: RefObject<CompanyEditor | null>;
  commandRef: RefObject<Pending | null>;
  onRoleAccess: (access: StaffAccess) => void;
  onWriteRevoked: () => void;
  onReadRevoked: () => void;
  onCompany: (value: Company) => void;
  onPage: (value: { key: string; data: CompanyPage }) => void;
  onConflict: (value: Company) => void;
  onStale: (stale: boolean) => void;
  onAuthorityLost: (failure: CompanyFailure) => void;
}): void {
  const handlersRef = useRef({
    onRoleAccess,
    onWriteRevoked,
    onReadRevoked,
    onCompany,
    onPage,
    onConflict,
    onStale,
    onAuthorityLost,
  });
  handlersRef.current = {
    onRoleAccess,
    onWriteRevoked,
    onReadRevoked,
    onCompany,
    onPage,
    onConflict,
    onStale,
    onAuthorityLost,
  };

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const isCancelled = () => cancelled;
    let validating = false;
    // One controller per effect run: leaving the view cancels the access read.
    const lifetime = new AbortController();
    const refresh = async () => {
      if (cancelled || validating || submittingRef.current) return;
      validating = true;
      const ticket = session.ticket();
      try {
        const verified = await readStaffAccess(session, lifetime.signal);
        if (isCancelled() || !session.isCurrent(ticket)) return;
        handlersRef.current.onRoleAccess(verified);
        if (!verified.permissions.includes("company.write")) {
          remembered.clear();
          handlersRef.current.onWriteRevoked();
        }
        if (!verified.permissions.includes("company.read")) {
          handlersRef.current.onReadRevoked();
          return;
        }
        const value = await scope.run<Company | CompanyPage>(
          companyQueryKey(session, "rights", { selectedId }),
          (signal) =>
            selectedId
              ? repository.get(selectedId, signal)
              : repository.list(query.q, query.archived, query.after, signal),
        );
        if (
          isCancelled() ||
          !value ||
          !session.isCurrent(ticket) ||
          authority !== staffAuthorityKey(session)
        )
          return;
        handlersRef.current.onStale(false);
        if ("id" in value) {
          handlersRef.current.onCompany(value);
          const editing = editorRef.current;
          // A newer revision may be our own write with an unconfirmed reply.
          if (
            editing?.base &&
            !commandRef.current &&
            value.revision !== editing.base.revision
          )
            handlersRef.current.onConflict(value);
        } else handlersRef.current.onPage({ key: pageKey, data: value });
      } catch (error) {
        if (!isCancelled() && session.isCurrent(ticket)) {
          if (!authorityLost(error)) {
            // Offline, 429 or 5xx: keep the last authorized view and draft.
            handlersRef.current.onStale(true);
            return;
          }
          handlersRef.current.onAuthorityLost(companyFailure(error).record);
        }
      } finally {
        validating = false;
      }
    };
    const timer = setInterval(() => {
      void refresh();
    }, DATA_REFRESH_MS);
    const focus = () => {
      void refresh();
    };
    window.addEventListener("focus", focus);
    return () => {
      cancelled = true;
      lifetime.abort();
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [
    enabled,
    authority,
    blocked,
    selectedId,
    query,
    pageKey,
    session,
    repository,
    scope,
    remembered,
    submittingRef,
    editorRef,
    commandRef,
  ]);
}
