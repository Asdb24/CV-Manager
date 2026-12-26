import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  StaffAccessUnavailable,
  staffAccessMatches,
  staffAuthorityKey,
} from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { authorityLost } from "../refresh";
import {
  accountCommands,
  subscribeAuthorityScope,
  type StaffAccess,
  type StaffListed,
  type StaffRecord,
} from "./commands";
import {
  AccountEditorDialog,
  generalRefusal,
  saveRefusalMessage,
  validAccess,
  validateAccountForm,
  type FormEditor,
} from "./editor-dialog";
import { ResetDialog } from "./reset-dialog";
import { SessionsDialog } from "./sessions-dialog";
import {
  StaffAccountsCard,
  StaffAccountsErrorCard,
  StaffAccountsStatusCard,
} from "./table-view";
import {
  resetDoneText,
  revokedText,
  staffLabel,
  staffRefusalText,
} from "./view";

export function StaffAccounts({
  session,
  blocked,
  recheckMs,
}: {
  session: MemorySessionState;
  blocked: boolean;
  recheckMs: number;
}) {
  const commands = useMemo(() => accountCommands(session), [session]);
  const commandVersion = useSyncExternalStore(
    commands.subscribe,
    commands.version,
    commands.version,
  );
  const [access, setAccess] = useState<StaffAccess | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "denied" | "error">(
    "loading",
  );
  const [rows, setRows] = useState<StaffListed[]>([]);
  const rowsRef = useRef<StaffListed[]>([]);
  const [more, setMore] = useState(false);
  const [reading, setReading] = useState(false);
  const [stale, setStale] = useState(false);
  const [accessError, setAccessError] = useState("");
  const [listError, setListError] = useState("");
  const [success, setSuccess] = useState("");
  const [editor, setEditor] = useState<FormEditor | null>(null);
  const [nameProblem, setNameProblem] = useState("");
  const [resetFor, setResetFor] = useState<StaffRecord | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetRepeat, setResetRepeat] = useState("");
  const [resetError, setResetError] = useState("");
  const [sessionsFor, setSessionsFor] = useState<StaffRecord | null>(null);
  const [sessionsNotice, setSessionsNotice] = useState<{
    text: string;
    alert: boolean;
  } | null>(null);
  const [sessionsReload, setSessionsReload] = useState(0);
  // Read by the outcome effect: a committed revoke-all is reported in the dialog when it is
  // open, else on the page.
  const sessionsForRef = useRef<StaffRecord | null>(null);
  sessionsForRef.current = sessionsFor;
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [formError, setFormError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [confirmedDisable, setConfirmedDisable] = useState(false);
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const accessRef = useRef<StaffAccess | null>(null);
  const listLoadedRef = useRef(false);
  const alive = useRef(false);
  const accessGeneration = useRef(0);
  const listGeneration = useRef(0);
  const accessAbort = useRef<AbortController | null>(null);
  const listAbort = useRef<AbortController | null>(null);
  const intervalValid =
    Number.isSafeInteger(recheckMs) &&
    recheckMs > 0 &&
    recheckMs <= 2_147_483_647;

  const closeEditor = useCallback(() => {
    setEditor(null);
    setPassword("");
    setVisible(false);
    setFormError("");
    setNameProblem("");
  }, []);

  const closeReset = useCallback(() => {
    setResetFor(null);
    setResetPassword("");
    setResetRepeat("");
    setResetError("");
  }, []);

  const closeSessions = useCallback(() => {
    setSessionsFor(null);
    setSessionsNotice(null);
  }, []);

  const resetDialogs = useCallback(() => {
    closeEditor();
    setConflict(false);
    setConfirmedDisable(false);
    closeReset();
    closeSessions();
  }, [closeEditor, closeReset, closeSessions]);

  const clearView = useCallback(() => {
    accessRef.current = null;
    listLoadedRef.current = false;
    setAccess(null);
    setStale(false);
    setAccessError("");
    setListError("");
    setRows([]);
    rowsRef.current = [];
    setMore(false);
    setReading(false);
    resetDialogs();
    accessGeneration.current += 1;
    listGeneration.current += 1;
    accessAbort.current?.abort();
    listAbort.current?.abort();
  }, [resetDialogs]);

  const loadUsers = useCallback(
    async (metadata: StaffAccess, after: string | null = null) => {
      if (blockedRef.current || !metadata.permissions.includes("staff.manage"))
        return;
      const scope = staffAuthorityKey(session);
      if (!scope) return;
      const ticket = session.ticket();
      const generation = ++listGeneration.current;
      listAbort.current?.abort();
      const controller = new AbortController();
      listAbort.current = controller;
      const current = () =>
        alive.current &&
        !blockedRef.current &&
        !controller.signal.aborted &&
        generation === listGeneration.current &&
        session.isCurrent(ticket) &&
        scope === staffAuthorityKey(session) &&
        accessRef.current?.permissions.includes("staff.manage") === true;
      if (after === null) listLoadedRef.current = false;
      setReading(true);
      try {
        const result = await session.client().GET("/staff/v1/users", {
          signal: controller.signal,
          params: { query: after ? { after } : {} },
        });
        if (!current()) return;
        if (!result.response.ok || !result.data)
          throw new Error("STAFF_READ_FAILED");
        const page = result.data;
        const nextRows = after
          ? [
              ...rowsRef.current.filter(
                (old) => !page.some((next) => next.user_id === old.user_id),
              ),
              ...page,
            ]
          : page;
        if (
          page.length > metadata.constraints.page_size ||
          nextRows.length > metadata.constraints.staff_limit
        )
          throw new Error("STAFF_PAGE_CONSTRAINT_INVALID");
        rowsRef.current = nextRows;
        listLoadedRef.current = true;
        setRows(nextRows);
        setMore(page.length === metadata.constraints.page_size);
        setListError("");
      } catch {
        if (current()) {
          listLoadedRef.current = false;
          rowsRef.current = [];
          setRows([]);
          setMore(false);
          setListError(
            "Chưa tải được danh sách tài khoản. Kiểm tra kết nối rồi thử lại.",
          );
        }
      } finally {
        if (current()) setReading(false);
      }
    },
    [session],
  );

  const refreshAccess = useCallback(
    async (loadList = false) => {
      if (blockedRef.current || !intervalValid) return;
      const scope = staffAuthorityKey(session);
      if (!scope) {
        clearView();
        setState("error");
        return;
      }
      const ticket = session.ticket();
      const generation = ++accessGeneration.current;
      accessAbort.current?.abort();
      const controller = new AbortController();
      accessAbort.current = controller;
      const current = () =>
        alive.current &&
        !blockedRef.current &&
        !controller.signal.aborted &&
        generation === accessGeneration.current &&
        session.isCurrent(ticket) &&
        scope === staffAuthorityKey(session);
      try {
        const result = await session
          .client()
          .GET("/staff/v1/access", { signal: controller.signal });
        if (!current()) return;
        if (!result.response.ok) {
          throw new StaffAccessUnavailable(result.response.status);
        }
        if (!result.data || !validAccess(result.data)) {
          throw new Error("STAFF_ACCESS_INVALID");
        }
        const metadata = result.data;
        if (!staffAccessMatches(session, metadata)) {
          session.clear();
          return;
        }
        const hadManage =
          accessRef.current?.permissions.includes("staff.manage") === true;
        accessRef.current = metadata;
        setAccess(metadata);
        setStale(false);
        setAccessError("");
        if (!metadata.permissions.includes("staff.manage")) {
          commands.purge();
          listLoadedRef.current = false;
          rowsRef.current = [];
          setRows([]);
          setMore(false);
          setListError("");
          resetDialogs();
          setState("denied");
          return;
        }
        setState("ready");
        if (loadList || !hadManage || !listLoadedRef.current)
          await loadUsers(metadata);
      } catch (err) {
        if (!current()) return;
        if (authorityLost(err) || !accessRef.current) {
          clearView();
          setState("error");
          setAccessError(
            "Chưa xác nhận được quyền quản lý. Thử kiểm tra lại quyền hoặc đăng nhập lại.",
          );
          return;
        }
        setStale(true);
      }
    },
    [session, intervalValid, clearView, resetDialogs, commands, loadUsers],
  );

  useEffect(() => {
    alive.current = true;
    clearView();
    if (!intervalValid) {
      setState("error");
      return () => {
        alive.current = false;
      };
    }
    setState(blockedRef.current ? "error" : "loading");
    const unsubscribe = subscribeAuthorityScope(session, {
      onSameScope: () => {
        listLoadedRef.current = false;
        if (!blockedRef.current) void refreshAccess(true);
      },
      onScopeLost: () => {
        clearView();
        setState("error");
      },
    });
    return () => {
      alive.current = false;
      accessGeneration.current += 1;
      listGeneration.current += 1;
      accessAbort.current?.abort();
      listAbort.current?.abort();
      unsubscribe();
    };
  }, [session, intervalValid, clearView, refreshAccess]);

  useEffect(() => {
    if (!intervalValid) return;
    if (blocked) {
      accessGeneration.current += 1;
      listGeneration.current += 1;
      accessAbort.current?.abort();
      listAbort.current?.abort();
      setReading(false);
      if (!accessRef.current) setState("error");
      return;
    }
    if (!accessRef.current) setState("loading");
    void refreshAccess(accessRef.current === null || !listLoadedRef.current);
    const refresh = () => {
      void refreshAccess();
    };
    // recheckMs is DATA_REFRESH_MS (refresh.ts), separate from session checks.
    const timer = setInterval(refresh, recheckMs);
    const identity = session.identity();
    const expiry = identity
      ? setTimeout(
          refresh,
          Math.max(0, Date.parse(identity.expires_at) - Date.now()),
        )
      : undefined;
    window.addEventListener("focus", refresh);
    return () => {
      accessGeneration.current += 1;
      listGeneration.current += 1;
      accessAbort.current?.abort();
      listAbort.current?.abort();
      clearInterval(timer);
      if (expiry !== undefined) clearTimeout(expiry);
      window.removeEventListener("focus", refresh);
    };
  }, [session, blocked, intervalValid, recheckMs, refreshAccess]);

  useEffect(() => {
    const command = commands.command;
    if (
      blocked ||
      state !== "ready" ||
      !access ||
      !command ||
      command.active ||
      !command.outcome ||
      command.scope !== staffAuthorityKey(session)
    )
      return;
    const outcome = command.outcome;
    if (outcome.kind === "uncertain") return;
    setPassword("");
    setVisible(false);
    const done = command.editor;
    if (done.kind === "reset" || done.kind === "revoke-all") {
      const label = staffLabel(done.base);
      setResetPassword("");
      setResetRepeat("");
      if (outcome.kind === "committed") {
        if (done.kind === "reset") {
          setResetFor(null);
          setResetError("");
          setSuccess(resetDoneText(label));
        } else {
          const text = revokedText(outcome.revoked ?? 0, label);
          if (sessionsForRef.current) {
            setSessionsNotice({ text, alert: false });
            setSessionsReload((value) => value + 1);
          } else setSuccess(text);
        }
        commands.acknowledge(command);
        void loadUsers(access);
        return;
      }
      const text =
        staffRefusalText(
          outcome.status,
          outcome.code,
          done.kind === "reset" ? "reset" : "revoke",
        ) ?? generalRefusal(outcome.status);
      if (done.kind === "reset") {
        setResetFor(done.base);
        setResetError(text);
      } else {
        setSessionsFor(done.base);
        setSessionsNotice({ text, alert: true });
      }
      commands.acknowledge(command);
      return;
    }
    if (outcome.kind === "committed") {
      setEditor(null);
      setNameProblem("");
      setSuccess(
        done.kind === "create"
          ? "Đã tạo tài khoản. Nhân viên đăng nhập trên máy này."
          : done.base.user_id === access.identity.user_id
            ? "Đã cập nhật tài khoản. Tên mới sẽ hiện từ lần đăng nhập sau."
            : "Đã cập nhật tài khoản.",
      );
      commands.acknowledge(command);
      void loadUsers(access);
    } else {
      setEditor(done);
      setConflict(outcome.code === "REVISION_CONFLICT");
      setFormError(saveRefusalMessage(done, outcome.status, outcome.code));
      commands.acknowledge(command);
    }
  }, [commandVersion, commands, session, access, blocked, state, loadUsers]);

  const command = commands.command;
  const canManage =
    state === "ready" && access?.permissions.includes("staff.manage") === true;
  const locked = !!command;
  const ownId = access?.identity.user_id ?? null;

  function submitReset() {
    if (
      blocked ||
      !canManage ||
      !resetFor ||
      locked ||
      resetFor.user_id === ownId
    )
      return;
    const pending = commands.begin(
      { kind: "reset", base: resetFor },
      resetPassword,
    );
    if (pending) {
      setResetPassword("");
      setResetRepeat("");
      setResetError("");
      setSuccess("");
      void commands.send(pending);
    }
  }

  function revokeAll() {
    if (
      blocked ||
      !canManage ||
      !sessionsFor ||
      locked ||
      sessionsFor.user_id === ownId
    )
      return;
    const pending = commands.begin(
      { kind: "revoke-all", base: sessionsFor },
      "",
    );
    if (pending) {
      setSessionsNotice(null);
      setSuccess("");
      void commands.send(pending);
    }
  }

  function submit() {
    if (blocked || !access || !canManage || !editor || locked || conflict)
      return;
    const problem = validateAccountForm(
      editor,
      access,
      password,
      confirmedDisable,
    );
    if (problem) {
      if (problem.nameProblem !== undefined) {
        setNameProblem(problem.nameProblem);
      }
      setFormError(problem.formError);
      return;
    }
    const pending = commands.begin(editor, password);
    if (pending) {
      setPassword("");
      setFormError("");
      setSuccess("");
      void commands.send(pending);
    }
  }

  const latest =
    editor?.kind === "edit"
      ? rows.find((row) => row.user_id === editor.base.user_id)
      : undefined;
  const own = editor?.kind === "edit" && editor.base.user_id === ownId;

  if (!intervalValid || state === "error" || (blocked && !access)) {
    return (
      <StaffAccountsErrorCard
        intervalValid={intervalValid}
        blocked={blocked}
        error={accessError}
        onRecheck={() => {
          void refreshAccess(true);
        }}
      />
    );
  }
  if (state === "loading") return <StaffAccountsStatusCard />;
  if (!access || !canManage) return null;

  return (
    <section data-cv-screen="" aria-label="Tài khoản nhân viên">
      <StaffAccountsCard
        access={access}
        rows={rows}
        ownId={ownId}
        more={more}
        reading={reading}
        locked={locked}
        blocked={blocked}
        stale={stale}
        success={success}
        error={listError}
        pendingCommand={
          command && !editor && !resetFor && !sessionsFor ? command : null
        }
        onCreate={() => {
          if (blocked) return;
          setEditor({
            kind: "create",
            login: "",
            role: access.assignable_roles.some(
              (choice) => choice.value === "recruiter",
            )
              ? "recruiter"
              : "",
            displayName: "",
          });
          setNameProblem("");
          setPassword("");
          setFormError("");
          setConflict(false);
          setConfirmedDisable(false);
        }}
        onEdit={(row) => {
          if (blocked) return;
          setEditor({
            kind: "edit",
            base: row,
            role: access.assignable_roles.some(
              (choice) => choice.value === row.role,
            )
              ? row.role
              : "",
            active: row.active,
            displayName: row.display_name ?? "",
          });
          setPassword("");
          setFormError("");
          setNameProblem("");
          setConflict(false);
          setConfirmedDisable(false);
        }}
        onOpenSessions={(row) => {
          if (blocked) return;
          setSessionsNotice(null);
          setSessionsFor(row);
        }}
        onOpenReset={(row) => {
          if (blocked) return;
          setResetPassword("");
          setResetRepeat("");
          setResetError("");
          setResetFor(row);
        }}
        onRetryCommand={() => {
          if (command && !command.active && !blocked)
            void commands.send(command);
        }}
        onReload={() => {
          if (!blocked) void refreshAccess(true);
        }}
        onLoadMore={() => {
          if (blocked) return;
          const last = rows.at(-1);
          if (last) void loadUsers(access, last.user_id);
        }}
      />

      {editor && (
        <AccountEditorDialog
          editor={editor}
          access={access}
          own={own}
          locked={locked}
          blocked={blocked}
          stale={stale}
          password={password}
          visible={visible}
          nameProblem={nameProblem}
          formError={formError}
          conflict={conflict}
          confirmedDisable={confirmedDisable}
          command={command}
          reading={reading}
          error={listError}
          more={more}
          latest={latest}
          onEditorChange={setEditor}
          onPasswordChange={setPassword}
          onToggleVisible={() => {
            setVisible((value) => !value);
          }}
          onNameProblemChange={setNameProblem}
          onConfirmedDisableChange={setConfirmedDisable}
          onSubmit={submit}
          onRetryCommand={() => {
            if (command && !command.active && !blocked)
              void commands.send(command);
          }}
          onReloadList={() => {
            if (!blocked) void loadUsers(access);
          }}
          onLoadMore={() => {
            if (blocked) return;
            const last = rowsRef.current.at(-1);
            if (last) void loadUsers(access, last.user_id);
          }}
          onUseLatest={(nextBase) => {
            if (editor.kind === "edit") {
              setEditor({ ...editor, base: nextBase });
              setConflict(false);
              setFormError("");
            }
          }}
          onClose={closeEditor}
        />
      )}
      {resetFor && (
        <ResetDialog
          base={resetFor}
          limits={access.constraints}
          password={resetPassword}
          repeat={resetRepeat}
          onPassword={setResetPassword}
          onRepeat={setResetRepeat}
          error={resetError}
          command={command?.editor.kind === "reset" ? command : null}
          locked={locked}
          blocked={blocked}
          stale={stale}
          onSubmit={submitReset}
          onRetry={() => {
            if (command && !blocked) void commands.send(command);
          }}
          onClose={closeReset}
        />
      )}
      {sessionsFor && (
        <SessionsDialog
          session={session}
          base={sessionsFor}
          own={sessionsFor.user_id === ownId}
          command={command?.editor.kind === "revoke-all" ? command : null}
          blocked={blocked}
          stale={stale}
          reloadToken={sessionsReload}
          notice={sessionsNotice}
          onRevokeAll={revokeAll}
          onRevoked={() => {
            if (blockedRef.current) listLoadedRef.current = false;
            else if (accessRef.current) void loadUsers(accessRef.current);
          }}
          onRetry={() => {
            if (command && !blocked) void commands.send(command);
          }}
          onClose={closeSessions}
        />
      )}
    </section>
  );
}
