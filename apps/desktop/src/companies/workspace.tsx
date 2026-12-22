import { useCallback, useEffect, useId, useRef, useState } from "react";
import { IconArrowLeft } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import {
  CompanyRepository,
  CompanyRequestScope,
  companyQueryKey,
  companyFailure,
  type Company,
  type CompanyPage,
  staffAuthorityKey,
  staffAccessMatches,
  readStaffAccess,
  type StaffAccess,
  type CompanyOwner,
  type CompanyFailure,
  type CompanyCommand,
  type CompanyRestoreCommand,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import type { DesktopAccess } from "./access";
import { describeRestore } from "../restore-summary";
import { draftOf, type CompanyDraft } from "./form";
import { PositionWorkspace } from "../positions/workspace";
import { authorityLost, dataRefreshMs } from "../refresh";
import {
  companyCommands,
  pendingCompanyCommand,
  newCompanyCommand,
  type PendingCompanyCommand as Pending,
} from "./commands";
import { CompanyDetailCard } from "./detail-card";
import { CompanyEditorDialogs, type CompanyEditor } from "./editor-dialogs";
import { CompanyListView, type CompanyListQuery } from "./list-view";
import {
  CompanyBlockedNotice,
  CompanyLoadingNotice,
  CompanyWorkspaceBanners,
} from "./status-banners";

export function CompanyWorkspace({
  session,
  access,
  selectedId,
  onSelect,
  blocked,
  presentation = "companies",
  onCreatePosition,
}: {
  session: MemorySessionState;
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  blocked: boolean;
  presentation?: "companies" | "positions";
  onCreatePosition?: ((companyId: string) => void) | undefined;
}) {
  const repository = useRef(new CompanyRepository(session)).current;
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
  const [owners, setOwners] = useState<CompanyOwner[]>([]);
  const [ownerAfter, setOwnerAfter] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState<CompanyListQuery>({
    q: "",
    archived: false,
    after: null,
    serial: 0,
  });
  const [page, setPage] = useState<CompanyPage | null>(null);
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
    mutations.clear();
    command.current = null;
    submitting.current = false;
    activeMutation.current = null;
    setPending(false);
    setEditor(null);
    if (selectedId !== successTarget.current) {
      setSuccess("");
      setRestoreSummary(null);
      setSuggestions([]);
    }
    setConflict(null);
  }, [selectedId, authority, mutations]);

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
        setEditor(null);
        setDraft(draftOf(null));
        command.current = null;
      }
    } catch (error) {
      if (alive.current) {
        setRoleAccess(null);
        setPage(null);
        setCompany(null);
        setOwners([]);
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
  }, [blocked, metadata, session, remembered]);
  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  const load = useCallback(async () => {
    scope.clear();
    if (!canRead) {
      setPage(null);
      setCompany(null);
      return;
    }
    setLoading(true);
    setFailure(null);
    setPage(null);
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
          selectedId
            ? repository.get(selectedId, signal)
            : Promise.resolve(null),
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
      setPage(result.list);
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
    authority,
    blocked,
    selectedId,
    query,
    scope,
    session,
    repository,
  ]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!canRead) return;
    let cancelled = false;
    const isCancelled = () => cancelled;
    let validating = false;
    // One controller per effect run: leaving the view cancels the access read.
    const lifetime = new AbortController();
    const refresh = async () => {
      if (cancelled || validating || submitting.current) return;
      validating = true;
      const ticket = session.ticket();
      try {
        const verified = await readStaffAccess(session, lifetime.signal);
        if (isCancelled() || !session.isCurrent(ticket)) return;
        setRoleAccess(verified);
        if (!verified.permissions.includes("company.write")) {
          remembered.clear();
          setEditor(null);
          setDraft(draftOf(null));
          command.current = null;
        }
        if (!verified.permissions.includes("company.read")) {
          setPage(null);
          setCompany(null);
          setOwners([]);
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
        setStale(false);
        if ("id" in value) {
          setCompany(value);
          const editing = editorRef.current;
          // A newer revision may be our own write with an unconfirmed reply.
          if (
            editing &&
            editing.base &&
            !command.current &&
            value.revision !== editing.base.revision
          )
            setConflict(value);
        } else setPage(value);
      } catch (error) {
        if (!isCancelled() && session.isCurrent(ticket)) {
          if (!authorityLost(error)) {
            // Offline, 429 or 5xx: keep the last authorized view and draft.
            setStale(true);
            return;
          }
          setFailure(companyFailure(error).record);
          setPage(null);
          setCompany(null);
          setRoleAccess(null);
          setOwners([]);
          setEditor(null);
          setDraft(draftOf(null));
        }
      } finally {
        validating = false;
      }
    };
    const timer = setInterval(() => {
      void refresh();
    }, dataRefreshMs(access.configuration));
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
    canRead,
    authority,
    blocked,
    selectedId,
    query,
    access,
    session,
    repository,
    scope,
    remembered,
  ]);

  function closeEditor() {
    if (editor?.kind !== "restore" && (submitting.current || pending)) return;
    mutations.clear();
    command.current = null;
    submitting.current = false;
    activeMutation.current = null;
    setPending(false);
    setUncertain(false);
    setEditor(null);
    setFormError(null);
    setConflict(null);
    header.current?.focus();
  }
  function matchesAction(operation: Pending, kind: CompanyEditor["kind"]) {
    return (
      operation.kind === kind &&
      operation.id === (kind === "create" ? null : selectedId)
    );
  }
  function actionProps(kind: CompanyEditor["kind"]) {
    const waiting =
      unresolved !== undefined && !matchesAction(unresolved, kind);
    return {
      disabled:
        !canWrite ||
        !page ||
        loading ||
        waiting ||
        (kind !== "create" && company?.id !== selectedId),
      "aria-describedby":
        waiting && showPendingNotice ? pendingNoticeId : undefined,
    };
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
      if (!operation.completion || (!operation.active && !recovered)) {
        operation.active = true;
        // The session transport still bounds time and cancels on logout. Form
        // disposal must not abort a command whose server outcome may be committed.
        const signal = new AbortController().signal;
        operation.completion = (async () => {
          if (operation.kind === "create")
            return repository.create(operation.body, operation.key, signal);
          if (!operation.id || operation.revision === null || !operation.guard)
            throw new Error("REVISION_REQUIRED");
          if (operation.kind === "restore")
            return repository.restore(
              operation.id,
              operation.guard,
              operation.key,
              signal,
            );
          if (operation.kind === "archive")
            return repository.archive(
              operation.id,
              operation.guard,
              operation.key,
              signal,
            );
          return repository.update(
            operation.id,
            { ...operation.body, expected_revision: operation.revision },
            operation.key,
            signal,
          );
        })().then(
          (value) => {
            operation.active = false;
            return { ok: true as const, value };
          },
          (error: unknown) => {
            operation.active = false;
            return { ok: false as const, error };
          },
        );
      }
      const attempt = operation.completion;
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
      if (failure.status > 0 && failure.status < 500) setUncertain(false);
      if (failure.status === 409 && operation.id) {
        const companyId = operation.id;
        try {
          const current = await mutations.run(
            companyQueryKey(session, "conflict", { id: operation.id }),
            (signal) => repository.get(companyId, signal),
          );
          if (current && isCurrent()) {
            setConflict(current);
            setCompany(current);
          }
        } catch (refreshError) {
          if (isCurrent()) setFormError(companyFailure(refreshError).record);
        }
        // Keep this command current until its conflict read is applied. The 409
        // is definitive, so only this exact rejected operation can then be removed.
        if (command.current === operation) command.current = null;
        if (remembered.get(operation.target) === operation)
          remembered.delete(operation.target);
      } else if (failure.status === 0 || failure.status >= 500) {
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
    setSuccess(
      "restore" in result
        ? describeRestore(result.restore, result.company.archived_at !== null)
        : kind === "create"
          ? "Đã tạo công ty."
          : kind === "archive"
            ? "Đã lưu trữ công ty."
            : "Đã cập nhật công ty.",
    );
    setSuggestions(
      "duplicate_suggestions" in result ? result.duplicate_suggestions : [],
    );
    if (selectedId !== result.company.id) onSelect(result.company.id);
    else setQuery((previous) => ({ ...previous, serial: previous.serial + 1 }));
  }
  async function moreOwners() {
    if (
      !canWrite ||
      !ownerAfter ||
      !page ||
      owners.length >= page.constraints.max_page_size
    )
      return;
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
        setOwners((previous) =>
          [...previous, ...result.items].slice(
            0,
            page.constraints.max_page_size,
          ),
        );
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

  if (blocked)
    return (
      <CompanyBlockedNotice
        onRecheck={() => {
          void access.recheck();
        }}
      />
    );

  const resumeWaiting =
    unresolved !== undefined &&
    (unresolved.id === null || unresolved.id === selectedId) &&
    (!page ||
      loading ||
      (unresolved.id !== null && company?.id !== selectedId));

  return (
    <div className="company-workspace min-w-0 space-y-5">
      <CompanyWorkspaceBanners
        presentation={presentation}
        selectedId={selectedId}
        company={company}
        headerRef={header}
        canRead={canRead}
        canWrite={canWrite}
        accessLoading={accessLoading}
        actionProps={actionProps}
        onOpenCreate={() => {
          open("create");
        }}
        showPendingNotice={showPendingNotice}
        pendingNoticeId={pendingNoticeId}
        resumeWaiting={resumeWaiting}
        onResumePending={() => {
          const previous = pendingCompanyCommand(session);
          if (!previous) return;
          if (previous.id !== null && previous.id !== selectedId)
            onSelect(previous.id);
          else open(previous.kind);
        }}
        successMessage={successMessage}
        stale={stale}
        suggestions={suggestions}
        failure={failure}
        onReloadAll={() => {
          void loadAccess();
          void load();
        }}
        onReloadAccess={() => {
          void loadAccess();
        }}
      />
      {canRead && (
        <>
          {selectedId ? (
            <div className="sketch-panel-switch space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button
                  variant="outline"
                  onClick={() => {
                    onSelect(null);
                  }}
                >
                  <IconArrowLeft className="size-4" aria-hidden="true" />
                  {presentation === "positions"
                    ? "Đổi công ty"
                    : "Về danh sách"}
                </Button>
              </div>
              {company && presentation === "companies" && (
                <CompanyDetailCard
                  company={company}
                  owners={owners}
                  canWrite={canWrite}
                  actionProps={actionProps}
                  onOpen={open}
                  onCreatePosition={canWrite ? onCreatePosition : undefined}
                />
              )}
              {company && (
                <PositionWorkspace
                  key={JSON.stringify([authority, company.id])}
                  session={session}
                  access={roleAccess}
                  companyId={company.id}
                  archived={company.archived_at !== null}
                  appearance={
                    presentation === "positions" ? "reference" : "authoring"
                  }
                />
              )}
            </div>
          ) : (
            <CompanyListView
              search={search}
              onSearchChange={setSearch}
              query={query}
              onSearchSubmit={() => {
                setSuccess("");
                setQuery((previous) => ({
                  ...previous,
                  q: search,
                  after: null,
                  serial: previous.serial + 1,
                }));
              }}
              onToggleArchived={(archived) => {
                setSuccess("");
                setQuery((previous) => ({
                  ...previous,
                  archived,
                  after: null,
                }));
              }}
              onPageChange={(after) => {
                setQuery((previous) => ({ ...previous, after }));
              }}
              page={page}
              owners={owners}
              canWrite={canWrite}
              onSelect={onSelect}
            />
          )}
          {loading && <CompanyLoadingNotice />}
        </>
      )}
      {editor && page && canWrite && (
        <CompanyEditorDialogs
          editor={editor}
          page={page}
          owners={owners}
          ownerAfter={ownerAfter}
          draft={draft}
          setDraft={setDraft}
          pending={pending}
          uncertain={uncertain}
          formError={formError}
          conflict={conflict}
          onSubmit={() => {
            void submit();
          }}
          onReapply={() => {
            void submit(true);
          }}
          onClose={closeEditor}
          onReloadCompany={() => {
            closeEditor();
            void load();
          }}
          onReloadRestoreConflict={() => {
            if (!conflict) return;
            setEditor({ ...editor, base: conflict });
            setCompany(conflict);
            setConflict(null);
            setFormError(null);
            command.current = null;
            setUncertain(false);
          }}
          onReloadEditConflict={() => {
            if (!conflict) return;
            setEditor({ ...editor, base: conflict });
            setDraft(draftOf(conflict));
            setConflict(null);
            setFormError(null);
            command.current = null;
          }}
          onMoreOwners={() => {
            void moreOwners();
          }}
        />
      )}
    </div>
  );
}
