import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  accountCommands,
  authorityScope,
  subscribeAuthorityScope,
  type StaffAccess,
  type StaffRecord,
} from "./commands";
import {
  AccountEditorDialog,
  generalRefusal,
  saveRefusalMessage,
  validAccess,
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
  displayNameDraft,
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
  const [rows, setRows] = useState<StaffRecord[]>([]);
  const rowsRef = useRef<StaffRecord[]>([]);
  const [more, setMore] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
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
  const alive = useRef(false);
  const accessGeneration = useRef(0);
  const listGeneration = useRef(0);
  const accessAbort = useRef<AbortController | null>(null);
  const listAbort = useRef<AbortController | null>(null);
  const intervalValid =
    Number.isSafeInteger(recheckMs) &&
    recheckMs > 0 &&
    recheckMs <= 2_147_483_647;

  const clearView = useCallback(() => {
    accessRef.current = null;
    setAccess(null);
    setRows([]);
    rowsRef.current = [];
    setMore(false);
    setReading(false);
    setEditor(null);
    setPassword("");
    setVisible(false);
    setResetFor(null);
    setResetPassword("");
    setResetRepeat("");
    setSessionsFor(null);
    accessGeneration.current += 1;
    listGeneration.current += 1;
    accessAbort.current?.abort();
    listAbort.current?.abort();
  }, []);

  const loadUsers = useCallback(
    async (metadata: StaffAccess, after: string | null = null) => {
      if (blockedRef.current || !metadata.permissions.includes("staff.manage"))
        return;
      const scope = authorityScope(session);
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
        scope === authorityScope(session) &&
        accessRef.current?.permissions.includes("staff.manage") === true;
      setReading(true);
      setError("");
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
        setRows(nextRows);
        setMore(page.length === metadata.constraints.page_size);
      } catch {
        if (current()) {
          rowsRef.current = [];
          setRows([]);
          setMore(false);
          setError(
            "Chưa tải được danh sách tài khoản. Kiểm tra kết nối rồi chọn “Tải lại danh sách”.",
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
      const scope = authorityScope(session);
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
        scope === authorityScope(session);
      try {
        const result = await session
          .client()
          .GET("/staff/v1/access", { signal: controller.signal });
        if (!current()) return;
        if (!result.response.ok || !result.data || !validAccess(result.data))
          throw new Error("STAFF_ACCESS_UNAVAILABLE");
        const identity = session.identity();
        const metadata = result.data;
        const identityFields = [
          "instance_id",
          "tenant_id",
          "user_id",
          "session_id",
          "role",
          "expires_at",
          "login_name",
        ] as const;
        if (
          !identity ||
          identityFields.some((key) => metadata.identity[key] !== identity[key])
        ) {
          session.clear();
          return;
        }
        accessRef.current = metadata;
        setAccess(metadata);
        setError("");
        if (!metadata.permissions.includes("staff.manage")) {
          commands.purge();
          rowsRef.current = [];
          setRows([]);
          setMore(false);
          setEditor(null);
          setPassword("");
          setResetFor(null);
          setResetPassword("");
          setResetRepeat("");
          setSessionsFor(null);
          setState("denied");
          return;
        }
        setState("ready");
        if (loadList) await loadUsers(metadata);
      } catch {
        if (current()) {
          clearView();
          setState("error");
          setError(
            "Chưa xác nhận được quyền quản lý tài khoản. Kiểm tra kết nối rồi chọn “Kiểm tra lại quyền”. Nếu vẫn lỗi, đăng nhập lại.",
          );
        }
      }
    },
    [session, intervalValid, clearView, commands, loadUsers],
  );

  useEffect(() => {
    alive.current = true;
    clearView();
    setState("loading");
    if (blocked || !intervalValid) {
      setState("error");
      return () => {
        alive.current = false;
      };
    }
    void refreshAccess(true);
    const refresh = () => {
      void refreshAccess();
    };
    // recheckMs is the data-refresh interval (refresh.ts), separate from session checks.
    const timer = setInterval(refresh, recheckMs);
    const identity = session.identity();
    const expiry = identity
      ? setTimeout(
          refresh,
          Math.max(0, Date.parse(identity.expires_at) - Date.now()),
        )
      : undefined;
    window.addEventListener("focus", refresh);
    const unsubscribe = subscribeAuthorityScope(session, {
      onSameScope: () => {
        void refreshAccess(true);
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
      clearInterval(timer);
      if (expiry !== undefined) clearTimeout(expiry);
      window.removeEventListener("focus", refresh);
      unsubscribe();
    };
  }, [session, blocked, intervalValid, recheckMs, refreshAccess, clearView]);

  useEffect(() => {
    const command = commands.command;
    if (
      blocked ||
      state !== "ready" ||
      !access ||
      !command ||
      command.active ||
      !command.outcome ||
      command.scope !== authorityScope(session)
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
          ? "Đã tạo tài khoản."
          : done.base.user_id === access.identity.user_id
            ? "Đã cập nhật tài khoản. Tên mới hiện trên nút tài khoản từ lần đăng nhập sau."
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
  const allowed =
    !blocked &&
    state === "ready" &&
    access?.permissions.includes("staff.manage") === true;
  const locked = !!command;
  const ownId = access?.identity.user_id ?? null;

  function closeEditor() {
    setEditor(null);
    setPassword("");
    setVisible(false);
    setFormError("");
    setNameProblem("");
  }

  function closeReset() {
    setResetFor(null);
    setResetPassword("");
    setResetRepeat("");
    setResetError("");
  }

  function submitReset() {
    if (!allowed || !resetFor || locked || resetFor.user_id === ownId) return;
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
    if (!allowed || !sessionsFor || locked || sessionsFor.user_id === ownId)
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
    if (!allowed || !editor || locked || conflict) return;
    if (
      !editor.role ||
      !access.assignable_roles.some((choice) => choice.value === editor.role)
    ) {
      setFormError("Chọn một vai trò trong danh sách.");
      return;
    }
    const name = displayNameDraft(editor.displayName);
    if (name.problem) {
      setNameProblem(name.problem);
      setFormError(name.problem);
      return;
    }
    if (editor.kind === "create") {
      const c = access.constraints;
      let loginMatches = false;
      try {
        loginMatches = new RegExp(c.login_pattern, "u").test(editor.login);
      } catch {
        setFormError(
          "Chưa kiểm tra được tên đăng nhập. Đóng biểu mẫu, tải lại danh sách rồi thử lại. Nếu vẫn lỗi, liên hệ quản trị viên.",
        );
        return;
      }
      if (
        editor.login.length < c.login_min_characters ||
        editor.login.length > c.login_max_characters ||
        !loginMatches
      ) {
        setFormError(
          `Tên đăng nhập cần từ ${String(c.login_min_characters)} đến ${String(c.login_max_characters)} ký tự và đúng định dạng do công ty dịch vụ tuyển dụng quy định.`,
        );
        return;
      }
      const count = Array.from(password).length;
      if (
        !password.isWellFormed() ||
        count < c.password_min_characters ||
        count > c.password_max_characters
      ) {
        setFormError(
          `Mật khẩu cần từ ${String(c.password_min_characters)} đến ${String(c.password_max_characters)} ký tự hợp lệ.`,
        );
        return;
      }
    } else if (!editor.active && editor.base.active && !confirmedDisable) {
      setFormError("Xác nhận vô hiệu hóa tài khoản trước khi lưu.");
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

  if (blocked || !intervalValid || state === "error") {
    return (
      <StaffAccountsErrorCard
        intervalValid={intervalValid}
        blocked={blocked}
        error={error}
        onRecheck={() => {
          void refreshAccess(true);
        }}
      />
    );
  }
  if (state === "loading") return <StaffAccountsStatusCard loading />;
  if (!allowed) return <StaffAccountsStatusCard loading={false} />;

  return (
    <section data-cv-screen="" aria-label="Tài khoản nhân viên">
      <StaffAccountsCard
        access={access}
        rows={rows}
        ownId={ownId}
        more={more}
        reading={reading}
        locked={locked}
        success={success}
        error={error}
        pendingCommand={
          command && !editor && !resetFor && !sessionsFor ? command : null
        }
        onCreate={() => {
          setEditor({ kind: "create", login: "", role: "", displayName: "" });
          setNameProblem("");
          setPassword("");
          setFormError("");
          setConflict(false);
          setConfirmedDisable(false);
        }}
        onEdit={(row) => {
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
          setSessionsNotice(null);
          setSessionsFor(row);
        }}
        onOpenReset={(row) => {
          setResetPassword("");
          setResetRepeat("");
          setResetError("");
          setResetFor(row);
        }}
        onRetryCommand={() => {
          if (command && !command.active) void commands.send(command);
        }}
        onReload={() => {
          void refreshAccess(true);
        }}
        onLoadMore={() => {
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
          password={password}
          visible={visible}
          nameProblem={nameProblem}
          formError={formError}
          conflict={conflict}
          confirmedDisable={confirmedDisable}
          command={command}
          reading={reading}
          error={error}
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
            if (command && !command.active) void commands.send(command);
          }}
          onReloadList={() => {
            void loadUsers(access);
          }}
          onLoadMore={() => {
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
          onSubmit={submitReset}
          onRetry={() => {
            if (command) void commands.send(command);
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
          reloadToken={sessionsReload}
          notice={sessionsNotice}
          onRevokeAll={revokeAll}
          onRetry={() => {
            if (command) void commands.send(command);
          }}
          onClose={() => {
            setSessionsFor(null);
            setSessionsNotice(null);
          }}
        />
      )}
    </section>
  );
}
