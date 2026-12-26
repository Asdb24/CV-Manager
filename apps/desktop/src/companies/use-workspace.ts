import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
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
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import { FIRST_PAGE, firstPage } from "../cursor-pages";
import { describeRestore } from "../restore-summary";
import { useScreenMemory } from "../screen-memory";
import { draftOf, type CompanyDraft } from "./form";
import { authorityLost } from "../refresh";
import {
  companyCommands,
  describeCompanySuccess,
  newCompanyCommand,
  pendingCompanyCommand,
  startCompanyCommand,
  type PendingCompanyCommand as Pending,
} from "./commands";
import type { CompanyActionKind } from "./detail-card";
import type { CompanyEditor } from "./editor-dialogs";
import type { CompanyListQuery } from "./list-view";
import { useCompanyRefresh } from "./use-refresh";

export function useCompanyWorkspace({
  session,
  selectedId,
  onSelect,
  blocked,
}: {
  session: MemorySessionState;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  blocked: boolean;
}) {
  const repository = useMemo(() => new CompanyRepository(session), [session]);
  const scope = useRef(new CompanyRequestScope()).current;
  const metadata = useRef(new CompanyRequestScope()).current;
  const mutations = useRef(new CompanyRequestScope()).current;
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
  const page = loadedPage?.key === pageKey ? loadedPage.data : null;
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
  const [editor, setEditor] = useState<CompanyEditor | null>(null);
  const [draft, setDraft] = useState<CompanyDraft>(draftOf(null));
  const [formError, setFormError] = useState<CompanyFailure | null>(null);
  const [conflict, setConflict] = useState<Company | null>(null);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const command = useRef<Pending | null>(null);
  const remembered = companyCommands(session);
  const unresolved = remembered.values().next().value;
  const pendingNoticeId = useId();
  const showPendingNotice = !editor && canWrite && unresolved !== undefined;
  const currentAuthority = useRef(authority);
  currentAuthority.current = authority;
  const previousAuthority = useRef(authority);
  const currentSelected = useRef(selectedId);
  currentSelected.current = selectedId;
  const writeAllowed = useRef(canWrite);
  writeAllowed.current = canWrite;
  const submitting = useRef(false);
  const activeMutation = useRef<symbol | null>(null);
  const alive = useRef(true);
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const header = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      scope.clear();
      metadata.clear();
      mutations.clear();
      command.current = null;
    };
  }, [scope, mutations, metadata]);

  useEffect(() => {
    const authorityChanged = previousAuthority.current !== authority;
    previousAuthority.current = authority;
    mutations.clear();
    command.current = null;
    submitting.current = false;
    activeMutation.current = null;
    setPending(false);
    setEditor(null);
    if (authorityChanged || selectedId !== successTarget.current) {
      successTarget.current = null;
      setSuccess("");
      setRestoreSummary(null);
      setSuggestions([]);
    }
    setConflict(null);
    setDeletedId(null);
  }, [selectedId, authority, mutations]);

  const clearView = useCallback(() => {
    setLoadedPage(null);
    setCompany(null);
    setOwners([]);
  }, []);
  const clearWrite = useCallback(() => {
    setEditor(null);
    setDraft(draftOf(null));
    command.current = null;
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
        if (authorityLost(error)) {
          setEditor(null);
          setDraft(draftOf(null));
        }
        setFailure(companyFailure(error).record);
      }
    } finally {
      if (alive.current) setAccessLoading(false);
    }
  }, [blocked, metadata, session, remembered, clearView, clearWrite]);

  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  const load = useCallback(async () => {
    scope.clear();
    if (!canRead || leavingDeleted) {
      setLoadedPage(null);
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
        selectedId,
        q: query.q,
        after: query.after,
        archived: query.archived,
      });
      const result = await scope.run(key, async (signal) => {
        const [list, roster, detail] = await Promise.all([
          repository.list(query.q, query.archived, query.after, signal),
          repository.owners(null, signal),
          selectedId ? repository.get(selectedId, signal) : null,
        ]);
        return { list, roster, detail };
      });
      if (
        !result ||
        !alive.current ||
        !session.isCurrent(ticket) ||
        authority !== staffAuthorityKey(session)
      )
        return;
      setLoadedPage({ key: pageKey, data: result.list });
      setOwners(result.roster.items);
      setOwnerAfter(result.roster.next_after);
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
        setLoading(false);
      }
    }
  }, [
    canRead,
    leavingDeleted,
    authority,
    blocked,
    selectedId,
    query,
    pageKey,
    scope,
    session,
    repository,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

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
    submittingRef: submitting,
    editorRef,
    commandRef: command,
    onRoleAccess: setRoleAccess,
    onWriteRevoked: clearWrite,
    onReadRevoked: clearView,
    onCompany: setCompany,
    onPage: setLoadedPage,
    onConflict: setConflict,
    onStale: setStale,
    onAuthorityLost: (record) => {
      setFailure(record);
      clearView();
      setRoleAccess(null);
      setEditor(null);
      setDraft(draftOf(null));
    },
  });

  const effectivePending = pending || command.current?.completion != null;

  function closeEditor() {
    if (editor?.kind !== "restore" && (submitting.current || effectivePending))
      return;
    mutations.clear();
    command.current = null;
    submitting.current = false;
    activeMutation.current = null;
    setPending(false);
    setUncertain(false);
    setEditor(null);
    setFormError(null);
    setConflict(null);
  }

  function matchesAction(operation: Pending, kind: CompanyActionKind) {
    return (
      operation.kind === kind &&
      operation.id === (kind === "create" ? null : selectedId)
    );
  }

  function actionProps(kind: CompanyActionKind) {
    const waiting =
      unresolved !== undefined && !matchesAction(unresolved, kind);
    return {
      disabled:
        !(kind === "delete" ? canDelete : canWrite) ||
        !page ||
        loading ||
        waiting ||
        (kind !== "create" && company?.id !== selectedId),
      "aria-describedby":
        waiting && showPendingNotice ? pendingNoticeId : undefined,
    };
  }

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

  function open(kind: CompanyEditor["kind"]) {
    if (
      !canWrite ||
      !page ||
      loading ||
      (kind !== "create" && company?.id !== selectedId)
    )
      return;
    const previous = pendingCompanyCommand(session);
    if (previous && matchesAction(previous, kind)) {
      command.current = previous;
      setDraft(previous.draft);
      setEditor({ kind: previous.kind, base: previous.base });
      setFormError(null);
      setConflict(null);
      setUncertain(!previous.active);
      void submit(false, previous);
      return;
    }
    if (previous) {
      setFailure({
        code: "COMMAND_UNCONFIRMED",
        message:
          "Tiếp tục thao tác đang chờ xác nhận trước khi gửi yêu cầu khác.",
        field: null,
        action: "retry_same_key",
      });
      return;
    }
    command.current = null;
    setFormError(null);
    setConflict(null);
    setUncertain(false);
    setSuccess("");
    setRestoreSummary(null);
    setDraft(draftOf(kind === "create" ? null : company));
    setEditor({ kind, base: kind === "create" ? null : company });
  }

  function confirmed(
    result: CompanyCommand | CompanyRestoreCommand,
    kind: CompanyEditor["kind"],
  ) {
    scope.clear();
    successTarget.current = result.company.id;
    command.current = null;
    setUncertain(false);
    setEditor(null);
    setConflict(null);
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
  }

  async function submit(reapply = false, recovered?: Pending) {
    const editing = recovered
      ? { kind: recovered.kind, base: recovered.base }
      : editor;
    if (!editing || !page || submitting.current || !canWrite) return;
    if (
      !recovered &&
      editing.kind !== "archive" &&
      editing.kind !== "restore" &&
      !draft.name.trim()
    )
      return;
    if (conflict && !reapply) return;
    const choice =
      reapply && conflict ? { ...editing, base: conflict } : editing;
    if (reapply) {
      command.current = null;
      setEditor(choice);
      setConflict(null);
    }
    const operation: Pending =
      recovered ??
      command.current ??
      (choice.base
        ? remembered.get(choice.base.id)
        : [...remembered.values()].find(
            (operation) => operation.id === null,
          )) ??
      newCompanyCommand(session, choice.kind, choice.base, draft);
    const expectedSelected = selectedId;
    command.current = operation;
    remembered.set(operation.target, operation);
    submitting.current = true;
    const owner = Symbol();
    activeMutation.current = owner;
    setPending(true);
    setFormError(null);
    const ticket = operation.ticket;
    const isCurrent = () =>
      alive.current &&
      session.isCurrent(ticket) &&
      currentAuthority.current === operation.scope &&
      currentSelected.current === expectedSelected &&
      writeAllowed.current &&
      command.current === operation &&
      remembered.get(operation.target) === operation;
    try {
      const attempt = startCompanyCommand(repository, operation);
      const outcome = await attempt;
      if (!isCurrent() || operation.completion !== attempt) return;
      if (!outcome.ok) throw outcome.error;
      const result = outcome.value;
      remembered.delete(operation.target);
      confirmed(result, operation.kind);
    } catch (error) {
      if (!isCurrent()) return;
      const failure = companyFailure(error);
      setFormError(failure.record);
      const unknown = outcomeUnknown(failure.status);
      if (!unknown) setUncertain(false);
      if (failure.status === 409 && operation.id) {
        const companyId = operation.id;
        try {
          const current = await mutations.run(
            companyQueryKey(session, "conflict", { id: operation.id }),
            (signal) => repository.get(companyId, signal),
          );
          if (current && isCurrent()) {
            setCompany(current);
            if (
              operation.revision !== null &&
              current.revision !== operation.revision
            )
              setConflict(current);
          }
        } catch (refreshError) {
          if (isCurrent()) setFormError(companyFailure(refreshError).record);
        }
        // Keep this command current until its conflict read is applied. The 409
        // is definitive, so only this exact rejected operation can then be removed.
        if (command.current === operation) command.current = null;
        if (remembered.get(operation.target) === operation)
          remembered.delete(operation.target);
      } else if (unknown) {
        operation.completion = null;
        setUncertain(true);
      } else {
        command.current = null;
        remembered.delete(operation.target);
      }
    } finally {
      if (
        alive.current &&
        session.isCurrent(ticket) &&
        currentAuthority.current === operation.scope &&
        currentSelected.current === expectedSelected &&
        activeMutation.current === owner
      ) {
        activeMutation.current = null;
        submitting.current = false;
        setPending(false);
      }
    }
  }

  useEffect(() => {
    if (blocked || !canWrite || !page || submitting.current) return;
    const pendingCommand = command.current;
    if (
      pendingCommand?.completion != null &&
      pendingCommand.scope === authority &&
      session.isCurrent(pendingCommand.ticket) &&
      remembered.get(pendingCommand.target) === pendingCommand
    ) {
      void submit(false, pendingCommand);
    }
  }, [
    blocked,
    canWrite,
    page,
    pending,
    authority,
    selectedId,
    session,
    remembered,
  ]);

  async function moreOwners() {
    const limit = page?.constraints.max_page_size ?? 0;
    if (!canWrite || !ownerAfter || !page || owners.length >= limit) return;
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

  function reloadConflict() {
    if (!editor || !conflict) return;
    setEditor({ ...editor, base: conflict });
    setCompany(conflict);
    setConflict(null);
    setFormError(null);
    command.current = null;
    setUncertain(false);
  }

  function reloadEditConflict() {
    if (!editor || !conflict) return;
    reloadConflict();
    setDraft(draftOf(conflict));
  }

  const resumeWaiting =
    unresolved !== undefined &&
    (unresolved.id === null || unresolved.id === selectedId) &&
    (!page ||
      loading ||
      (unresolved.id !== null && company?.id !== selectedId));

  const bulkDisabled = !canDelete || loading || unresolved !== undefined;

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
    company,
    loading,
    failure,
    setSuccess,
    stale,
    suggestions,
    successMessage,
    editor,
    draft,
    setDraft,
    formError,
    conflict,
    pending: effectivePending,
    uncertain,
    pendingNoticeId,
    showPendingNotice,
    resumeWaiting,
    header,
    loadAccess,
    load,
    closeEditor,
    actionProps,
    deleted,
    open,
    submit,
    moreOwners,
    reloadConflict,
    reloadEditConflict,
  };
}
