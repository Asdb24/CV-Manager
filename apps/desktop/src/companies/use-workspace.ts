import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CompanyRepository,
  CompanyRequestScope,
  companyFailure,
  companyQueryKey,
  readStaffAccess,
  staffAccessMatches,
  staffAuthorityKey,
  type Company,
  type CompanyCommand,
  type CompanyFailure,
  type CompanyOwner,
  type CompanyPage,
  type CompanyRestoreCommand,
  type StaffAccess,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { FIRST_PAGE, firstPage } from "../cursor-pages";
import { authorityLost } from "../refresh";
import { describeRestore } from "../restore-summary";
import { useScreenMemory } from "../screen-memory";
import { describeCompanySuccess } from "./commands";
import type { CompanyListQuery } from "./list-view";
import { readCompanyView } from "./read-view";
import { useCompanyEditor } from "./use-editor";
import { useCompanyRefresh } from "./use-refresh";

export type CompanyListStatus = "idle" | "loading" | "ready" | "failed";

export function useCompanyWorkspace({
  session,
  selectedId,
  onSelect,
  blocked,
  presentation = "companies",
}: {
  session: MemorySessionState;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  blocked: boolean;
  presentation?: "companies" | "positions" | undefined;
}) {
  const repository = useMemo(() => new CompanyRepository(session), [session]);
  const scope = useRef(new CompanyRequestScope()).current;
  const metadata = useRef(new CompanyRequestScope()).current;
  const [roleAccess, setRoleAccess] = useState<StaffAccess | null>(null);
  const [accessLoading, setAccessLoading] = useState(true);
  const authority = staffAuthorityKey(session);
  const canRead =
    !blocked &&
    !!roleAccess &&
    staffAccessMatches(session, roleAccess) &&
    roleAccess.permissions.includes("company.read");
  const canWrite = canRead && roleAccess.permissions.includes("company.write");
  // Permanent deletion is an admin power (staff.manage), checked again by the server.
  const canDelete = canRead && roleAccess.permissions.includes("staff.manage");
  // The company just deleted, while its view is still being left: not asked for again.
  const [deletedId, setDeletedId] = useState<string | null>(null);
  const leavingDeleted = selectedId !== null && selectedId === deletedId;
  const [owners, setOwners] = useState<CompanyOwner[]>([]);
  const [ownerAfter, setOwnerAfter] = useState<string | null>(null);
  const [search, setSearch] = useScreenMemory(session, "companies.search", "");
  const [query, setQueryState] = useScreenMemory<CompanyListQuery>(
    session,
    "companies.query",
    { ...FIRST_PAGE, q: "", archived: false, serial: 0 },
  );
  const queryRef = useRef(query);
  queryRef.current = query;
  const pageKey = JSON.stringify([
    authority,
    query.q,
    query.archived,
    query.after,
  ]);
  const [loadedPage, setLoadedPage] = useState<{
    key: string;
    data: CompanyPage;
  } | null>(null);
  const [listRead, setListRead] = useState<{
    key: string;
    status: "ready" | "failed";
  } | null>(null);
  const page =
    selectedId === null && loadedPage?.key === pageKey ? loadedPage.data : null;
  const [loadedConstraints, setLoadedConstraints] = useState<{
    authority: string | null;
    data: CompanyPage["constraints"];
  } | null>(null);
  const constraints =
    loadedConstraints?.authority === authority ? loadedConstraints.data : null;
  const constraintsRef = useRef(constraints);
  constraintsRef.current = constraints;
  const [company, setCompany] = useState<Company | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<CompanyFailure | null>(null);
  const [success, setSuccess] = useState("");
  const [stale, setStale] = useState(false);
  const [restoreSummary, setRestoreSummary] = useState<
    CompanyRestoreCommand["restore"] | null
  >(null);
  const [suggestions, setSuggestions] = useState<
    CompanyCommand["duplicate_suggestions"]
  >([]);
  const successTarget = useRef<string | null>(null);
  const successMessage =
    selectedId === successTarget.current
      ? restoreSummary && company?.id === selectedId
        ? describeRestore(restoreSummary, company.archived_at !== null)
        : success
      : "";
  const currentAuthority = useRef(authority);
  currentAuthority.current = authority;
  const previousAuthority = useRef(authority);
  const writeAllowed = useRef(canWrite);
  writeAllowed.current = canWrite;
  const alive = useRef(true);
  const header = useRef<HTMLHeadingElement>(null);

  const editorState = useCompanyEditor({
    session,
    repository,
    authority,
    selectedId,
    blocked,
    canWrite,
    canDelete,
    constraints,
    company,
    loading,
    presentation,
    onCompany: setCompany,
    onFailure: setFailure,
    onOpenStarted: () => {
      setSuccess("");
      setRestoreSummary(null);
    },
    onConfirmed: (result, kind) => {
      scope.clear();
      successTarget.current = result.company.id;
      setCompany(result.company);
      setRestoreSummary("restore" in result ? result.restore : null);
      setSuccess(describeCompanySuccess(result, kind));
      setSuggestions(
        "duplicate_suggestions" in result ? result.duplicate_suggestions : [],
      );
      if (selectedId !== result.company.id) onSelect(result.company.id);
      else
        setQueryState((previous) => ({
          ...previous,
          serial: previous.serial + 1,
        }));
    },
  });
  const {
    remembered,
    submittingRef,
    editorRef,
    commandRef,
    setConflict,
    discardDraft,
    clearWrite,
  } = editorState;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      scope.clear();
      metadata.clear();
    };
  }, [scope, metadata]);

  useEffect(() => {
    const authorityChanged = previousAuthority.current !== authority;
    previousAuthority.current = authority;
    if (authorityChanged || selectedId !== successTarget.current) {
      successTarget.current = null;
      setSuccess("");
      setRestoreSummary(null);
      setSuggestions([]);
    }
    setDeletedId(null);
  }, [selectedId, authority]);

  const clearView = useCallback(() => {
    setLoadedPage(null);
    setListRead(null);
    setLoadedConstraints(null);
    setCompany(null);
    setOwners([]);
  }, []);

  const setQuery = useCallback(
    (
      next:
        CompanyListQuery | ((previous: CompanyListQuery) => CompanyListQuery),
    ) => {
      const resolved =
        typeof next === "function" ? next(queryRef.current) : next;
      if (!Object.is(resolved, queryRef.current)) {
        queryRef.current = resolved;
        if (canRead && !leavingDeleted) setLoading(true);
        setQueryState(resolved);
      }
    },
    [canRead, leavingDeleted, setQueryState],
  );

  const loadAccess = useCallback(async () => {
    metadata.clear();
    if (blocked) {
      setRoleAccess(null);
      setAccessLoading(false);
      return;
    }
    setAccessLoading(true);
    try {
      const value = await metadata.run(
        companyQueryKey(session, "access", {}),
        (signal) => readStaffAccess(session, signal),
      );
      if (!value || !alive.current) return;
      setRoleAccess(value);
      if (!value.permissions.includes("company.write")) {
        remembered.clear();
        clearWrite();
      }
    } catch (error) {
      if (alive.current) {
        setRoleAccess(null);
        clearView();
        // An outage keeps the draft; only a lost authority discards it.
        if (authorityLost(error)) discardDraft();
        setFailure(companyFailure(error).record);
      }
    } finally {
      if (alive.current) setAccessLoading(false);
    }
  }, [
    blocked,
    metadata,
    session,
    remembered,
    clearView,
    clearWrite,
    discardDraft,
  ]);

  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  const listQ = selectedId === null ? query.q : "";
  const listArchived = selectedId === null ? query.archived : false;
  const listAfter = selectedId === null ? query.after : null;
  const listPageKey = selectedId === null ? pageKey : "";
  const reloadSerial = query.serial;
  const listRequestKey =
    selectedId === null && canRead && !leavingDeleted
      ? JSON.stringify([listPageKey, reloadSerial])
      : null;
  const listStatus: CompanyListStatus =
    listRequestKey === null
      ? "idle"
      : listRead?.key === listRequestKey
        ? listRead.status
        : "loading";

  const load = useCallback(async () => {
    scope.clear();
    setListRead(null);
    if (!canRead || leavingDeleted) {
      setLoadedPage(null);
      if (!canRead) setLoadedConstraints(null);
      setCompany(null);
      return;
    }
    setLoading(true);
    setFailure(null);
    setLoadedPage(null);
    setCompany(null);
    const ticket = session.ticket();
    try {
      const key = companyQueryKey(session, "view", {
        presentation,
        selectedId,
        q: listQ,
        after: listAfter,
        archived: listArchived,
        serial: String(reloadSerial),
      });
      const result = await scope.run(key, (signal) =>
        readCompanyView(
          repository,
          {
            presentation,
            selectedId,
            q: listQ,
            archived: listArchived,
            after: listAfter,
            needConstraints: constraintsRef.current === null,
          },
          signal,
        ),
      );
      if (
        !result ||
        !alive.current ||
        !session.isCurrent(ticket) ||
        authority !== staffAuthorityKey(session)
      )
        return;
      setLoadedPage(
        result.list ? { key: listPageKey, data: result.list } : null,
      );
      if (listRequestKey !== null && result.list !== null) {
        setListRead({ key: listRequestKey, status: "ready" });
      }
      if (result.constraints !== null)
        setLoadedConstraints({ authority, data: result.constraints });
      if (result.roster !== null) {
        setOwners(result.roster.items);
        setOwnerAfter(result.roster.next_after);
      }
      setCompany(result.detail);
      setStale(false);
      setLoading(false);
    } catch (error) {
      if (
        alive.current &&
        session.isCurrent(ticket) &&
        authority === staffAuthorityKey(session)
      ) {
        setFailure(companyFailure(error).record);
        if (listRequestKey !== null) {
          setListRead({ key: listRequestKey, status: "failed" });
        }
        setLoading(false);
      }
    }
  }, [
    canRead,
    leavingDeleted,
    authority,
    blocked,
    presentation,
    selectedId,
    listQ,
    listArchived,
    listAfter,
    listPageKey,
    listRequestKey,
    reloadSerial,
    scope,
    session,
    repository,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRefreshedPage = useCallback(
    (entry: { key: string; data: CompanyPage }) => {
      setLoadedPage(entry);
      setLoadedConstraints({ authority, data: entry.data.constraints });
    },
    [authority],
  );

  useCompanyRefresh({
    enabled: canRead && !leavingDeleted,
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
    onRoleAccess: setRoleAccess,
    onWriteRevoked: clearWrite,
    onReadRevoked: clearView,
    onCompany: setCompany,
    onPage: handleRefreshedPage,
    onConflict: setConflict,
    onStale: setStale,
    onAuthorityLost: (record) => {
      setFailure(record);
      clearView();
      setRoleAccess(null);
      discardDraft();
    },
  });

  function deleted(ids: readonly string[]) {
    if (ids.length === 0) return;
    setRestoreSummary(null);
    setSuggestions([]);
    successTarget.current = null;
    setSuccess(
      ids.length === 1
        ? "Đã xóa vĩnh viễn công ty."
        : `Đã xóa vĩnh viễn ${String(ids.length)} công ty.`,
    );
    setQueryState((previous) => ({
      ...firstPage(previous),
      serial: previous.serial + 1,
    }));
    if (selectedId !== null && ids.includes(selectedId)) {
      setDeletedId(selectedId);
      onSelect(null);
    }
  }

  async function moreOwners() {
    if (!canWrite || !ownerAfter || !constraints) return;
    const limit = constraints.max_page_size;
    if (owners.length >= limit) return;
    try {
      const result = await scope.run(
        companyQueryKey(session, "owners", { after: ownerAfter }),
        (signal) => repository.owners(ownerAfter, signal),
      );
      if (
        result &&
        alive.current &&
        currentAuthority.current === authority &&
        authority === staffAuthorityKey(session) &&
        writeAllowed.current
      ) {
        setOwners((previous) => [...previous, ...result.items].slice(0, limit));
        setOwnerAfter(result.next_after);
      }
    } catch (error) {
      if (
        alive.current &&
        currentAuthority.current === authority &&
        authority === staffAuthorityKey(session)
      )
        setFailure(companyFailure(error).record);
    }
  }

  const bulkDisabled = !canDelete || loading || editorState.hasUnresolved;

  return {
    repository,
    roleAccess,
    accessLoading,
    authority,
    canRead,
    canWrite,
    canDelete,
    bulkDisabled,
    owners,
    ownerAfter,
    search,
    setSearch,
    query,
    setQuery,
    page,
    listStatus,
    constraints,
    company,
    loading,
    failure,
    setSuccess,
    stale,
    suggestions,
    successMessage,
    editor: editorState.editor,
    draft: editorState.draft,
    setDraft: editorState.setDraft,
    formError: editorState.formError,
    conflict: editorState.conflict,
    pending: editorState.pending,
    uncertain: editorState.uncertain,
    pendingNoticeId: editorState.pendingNoticeId,
    showPendingNotice: editorState.showPendingNotice,
    resumeWaiting: editorState.resumeWaiting,
    header,
    loadAccess,
    load,
    closeEditor: editorState.closeEditor,
    actionProps: editorState.actionProps,
    deleted,
    open: editorState.open,
    submit: editorState.submit,
    moreOwners,
    reloadConflict: editorState.reloadConflict,
    reloadEditConflict: editorState.reloadEditConflict,
  };
}
