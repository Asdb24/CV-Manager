import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import { Checkbox } from "@cv/ui/reference/components/ui/checkbox";
import {
  accountCommands,
  authorityScope,
  subscribeAuthorityScope,
  type Editor,
  type StaffAccess,
  type StaffRecord,
} from "./commands";
import { AccountDialog } from "./dialog";
import { ResetDialog } from "./reset-dialog";
import { SessionsDialog } from "./sessions-dialog";
import {
  displayNameDraft,
  resetDoneText,
  revokedText,
  staffLabel,
  staffRefusalText,
} from "./view";
import { staffRoleLabel } from "../format";
import "./style.css";

type FormEditor = Extract<Editor, { kind: "create" | "edit" }>;

/** The sentence for a refusal no specific rule words. */
function generalRefusal(status: number): string {
  return status === 401
    ? "Phiên đăng nhập không còn hiệu lực. Đăng nhập lại để tiếp tục."
    : status === 403
      ? "Bạn chưa có quyền thực hiện thay đổi này. Kiểm tra lại quyền hoặc liên hệ quản trị viên."
      : status === 429
        ? "Tạm thời chưa thể lưu. Chờ một lúc rồi thử lại."
        : "Chưa lưu được thay đổi. Tải lại danh sách rồi thử lại.";
}

function validAccess(value: StaffAccess): boolean {
  const c = value.constraints;
  return (
    [
      c.password_min_characters,
      c.password_max_characters,
      c.login_min_characters,
      c.login_max_characters,
      c.page_size,
      c.staff_limit,
    ].every((n) => Number.isSafeInteger(n) && n > 0) &&
    c.password_min_characters <= c.password_max_characters &&
    c.login_min_characters <= c.login_max_characters &&
    !!c.login_pattern &&
    new Set(value.permissions).size === value.permissions.length &&
    new Set(value.assignable_roles.map((r) => r.value)).size ===
      value.assignable_roles.length
  );
}

export function StaffAccounts({
  session,
  blocked,
  recheckMs,
}: {
  session: MemorySessionState;
  blocked: boolean;
  recheckMs: number;
}) {
  const id = useId();
  const commands = useMemo(() => accountCommands(session), [session]);
  const commandVersion = useSyncExternalStore(
    commands.subscribe,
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
      setFormError(
        staffRefusalText(outcome.status, outcome.code, "save") ??
          (outcome.code === "REVISION_CONFLICT"
            ? done.kind === "edit"
              ? "Tài khoản đã thay đổi. Tải lại danh sách và chọn “Dùng phiên bản hiện tại” trước khi lưu."
              : "Chưa tạo được tài khoản do dữ liệu đã thay đổi. Đóng biểu mẫu, tải lại danh sách rồi thử thêm lại."
            : outcome.status === 401
              ? "Phiên đăng nhập không còn hiệu lực. Đăng nhập lại trước khi lưu tài khoản."
              : outcome.status === 403
                ? "Bạn chưa có quyền thực hiện thay đổi này. Kiểm tra lại quyền hoặc liên hệ quản trị viên."
                : outcome.code === "STAFF_LIMIT"
                  ? "Đã đạt số tài khoản tối đa của cơ quan. Ngừng kích hoạt tài khoản không dùng trước khi thêm mới."
                  : outcome.code === "CONFLICT" && done.kind === "create"
                    ? "Tên đăng nhập đã được dùng. Chọn tên đăng nhập khác."
                    : outcome.status === 409
                      ? "Chưa lưu được tài khoản. Tải lại danh sách rồi kiểm tra vai trò và trạng thái trước khi thử lại."
                      : outcome.status === 429
                        ? "Tạm thời chưa thể lưu tài khoản. Chờ một lúc rồi thử lại."
                        : "Chưa lưu được tài khoản. Kiểm tra các trường trong biểu mẫu rồi thử lại."),
      );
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
  const roleLabel = (role: StaffRecord["role"]) => staffRoleLabel(role);
  const own = editor?.kind === "edit" && editor.base.user_id === ownId;

  if (blocked || !intervalValid || state === "error")
    return (
      <section className="staff-accounts" aria-label="Tài khoản nhân viên">
        <h2>Tài khoản nhân viên</h2>
        <p role="alert">
          {!intervalValid
            ? "Chưa thể quản lý tài khoản. Liên hệ quản trị viên để kiểm tra cấu hình."
            : error ||
              "Chưa thể quản lý tài khoản. Kiểm tra trạng thái đăng nhập và kết nối trước khi thử lại."}
        </p>
        <Button
          disabled={blocked || !intervalValid}
          onClick={() => {
            void refreshAccess(true);
          }}
        >
          Kiểm tra lại quyền
        </Button>
      </section>
    );
  if (state === "loading")
    return (
      <section className="staff-accounts" role="status">
        <h2>Tài khoản nhân viên</h2>
        <p>Đang xác nhận quyền quản lý…</p>
      </section>
    );
  if (!allowed)
    return (
      <section className="staff-accounts" aria-label="Tài khoản nhân viên">
        <h2>Tài khoản nhân viên</h2>
        <p>
          Bạn chưa có quyền quản lý tài khoản nhân viên. Liên hệ quản trị viên
          nếu cần thay đổi quyền.
        </p>
      </section>
    );
  return (
    <section className="staff-accounts" aria-label="Tài khoản nhân viên">
      <div className="staff-accounts-heading">
        <div>
          <h2>Tài khoản nhân viên</h2>
          <p>Quản lý vai trò và trạng thái tài khoản của nhân viên.</p>
        </div>
        <Button
          disabled={locked || !access.assignable_roles.length}
          onClick={() => {
            setEditor({ kind: "create", login: "", role: "", displayName: "" });
            setNameProblem("");
            setPassword("");
            setFormError("");
            setConflict(false);
            setConfirmedDisable(false);
          }}
        >
          Thêm tài khoản
        </Button>
      </div>
      {success && <p role="status">{success}</p>}
      {error && <p role="alert">{error}</p>}
      {command && !editor && !resetFor && !sessionsFor && (
        <div className="staff-account-notice" role="status">
          <strong>
            {command.active
              ? "Đang chờ kết quả lưu"
              : "Có thao tác tài khoản chưa xác nhận kết quả"}
          </strong>
          <p>Chọn “Thử lại thao tác” để tiếp tục lần lưu đang chờ xác nhận.</p>
          <Button
            variant="outline"
            aria-disabled={command.active}
            onClick={() => {
              if (!command.active) void commands.send(command);
            }}
          >
            {command.active ? "Đang lưu…" : "Thử lại thao tác"}
          </Button>
        </div>
      )}
      <div
        className="staff-accounts-table-wrap"
        role="region"
        aria-label="Danh sách tài khoản nhân viên, có thể cuộn ngang"
        tabIndex={0}
      >
        <table>
          <caption>
            Đã tải {rows.length} tài khoản; đây chưa phải tổng số
          </caption>
          <thead>
            <tr>
              <th scope="col">Tên đăng nhập</th>
              <th scope="col">Tên hiển thị</th>
              <th scope="col">Vai trò</th>
              <th scope="col">Trạng thái</th>
              <th scope="col">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.user_id}>
                <td>
                  <strong>{row.login_name}</strong>
                  <small>Phiên bản {row.revision}</small>
                </td>
                <td>{row.display_name ?? "Chưa đặt"}</td>
                <td>{roleLabel(row.role)}</td>
                <td>{row.active ? "Đang hoạt động" : "Đã vô hiệu hóa"}</td>
                <td>
                  <div className="staff-account-row-actions">
                    <Button
                      variant="ghost"
                      aria-label={`Chỉnh sửa tài khoản ${row.login_name}`}
                      disabled={locked}
                      onClick={() => {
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
                    >
                      Chỉnh sửa
                    </Button>
                    <Button
                      variant="ghost"
                      aria-label={`Xem phiên đăng nhập của ${staffLabel(row)}`}
                      disabled={locked}
                      onClick={() => {
                        setSessionsNotice(null);
                        setSessionsFor(row);
                      }}
                    >
                      Phiên đăng nhập
                    </Button>
                    {row.user_id !== ownId && (
                      <Button
                        variant="ghost"
                        aria-label={`Đặt lại mật khẩu cho ${staffLabel(row)}`}
                        disabled={locked}
                        onClick={() => {
                          setResetPassword("");
                          setResetRepeat("");
                          setResetError("");
                          setResetFor(row);
                        }}
                      >
                        Đặt lại mật khẩu
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && !reading && !error && (
        <p role="status">Trang hiện tại chưa có tài khoản.</p>
      )}
      {reading && <p role="status">Đang tải danh sách tài khoản…</p>}
      <div className="staff-account-actions">
        <Button
          variant="outline"
          disabled={reading}
          onClick={() => {
            void refreshAccess(true);
          }}
        >
          Tải lại danh sách
        </Button>
        <Button
          variant="outline"
          disabled={!more || reading}
          onClick={() => {
            const last = rows.at(-1);
            if (last) void loadUsers(access, last.user_id);
          }}
        >
          Tải thêm tài khoản
        </Button>
      </div>
      {editor && (
        <AccountDialog
          title={
            editor.kind === "create"
              ? "Thêm tài khoản nhân viên"
              : "Chỉnh sửa tài khoản"
          }
          pending={command?.active === true}
          onClose={closeEditor}
        >
          {editor.kind === "edit" && (
            <p>
              Tài khoản: <strong>{editor.base.login_name}</strong>
            </p>
          )}
          <form
            className="staff-account-form"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
            aria-busy={command?.active === true}
          >
            <div>
              <label htmlFor={`${id}-login`}>Tên đăng nhập</label>
              <Input
                id={`${id}-login`}
                autoFocus
                required
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                minLength={access.constraints.login_min_characters}
                maxLength={access.constraints.login_max_characters}
                pattern={access.constraints.login_pattern}
                value={
                  editor.kind === "create"
                    ? editor.login
                    : editor.base.login_name
                }
                readOnly={editor.kind === "edit"}
                disabled={locked}
                aria-describedby={`${id}-login-help`}
                onChange={(event) => {
                  if (editor.kind === "create")
                    setEditor({ ...editor, login: event.target.value });
                }}
              />
              <p id={`${id}-login-help`}>
                {editor.kind === "create"
                  ? `Từ ${String(access.constraints.login_min_characters)} đến ${String(access.constraints.login_max_characters)} ký tự, theo định dạng tên đăng nhập của công ty dịch vụ tuyển dụng.`
                  : "Tên đăng nhập không thể thay đổi."}
              </p>
            </div>
            <div>
              <label htmlFor={`${id}-display`}>
                Tên hiển thị (không bắt buộc)
              </label>
              <Input
                id={`${id}-display`}
                autoComplete="off"
                value={editor.displayName}
                disabled={locked}
                aria-invalid={nameProblem !== ""}
                aria-describedby={`${id}-display-help ${id}-display-error`}
                onChange={(event) => {
                  setEditor({ ...editor, displayName: event.target.value });
                  if (
                    nameProblem &&
                    !displayNameDraft(event.target.value).problem
                  )
                    setNameProblem("");
                }}
                onBlur={() => {
                  setNameProblem(
                    displayNameDraft(editor.displayName).problem ?? "",
                  );
                }}
              />
              <p id={`${id}-display-help`}>
                Tên mọi người thấy trên màn hình, tối đa 80 ký tự. Để trống thì
                hiện tên đăng nhập.
              </p>
              {/* Always in the page: the problem is announced when the field is left,
                  never while typing. */}
              <p id={`${id}-display-error`} aria-live="polite">
                {nameProblem}
              </p>
            </div>
            <div>
              <label htmlFor={`${id}-role`}>Vai trò</label>
              {/* ai-design-check-ignore-next-line use-shared-components -- a native select keeps the platform list, keyboard and form behaviour; the shared Select is a popover listbox */}
              <select
                id={`${id}-role`}
                required
                value={editor.role}
                disabled={locked || own}
                aria-describedby={own ? `${id}-own-help` : undefined}
                onChange={(event) => {
                  const role = access.assignable_roles.find(
                    (choice) => choice.value === event.target.value,
                  )?.value;
                  setEditor({ ...editor, role: role ?? "" });
                }}
              >
                <option value="">Chọn vai trò</option>
                {access.assignable_roles.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {staffRoleLabel(choice.value)}
                  </option>
                ))}
              </select>
            </div>
            {editor.kind === "create" ? (
              <div>
                <label htmlFor={`${id}-password`}>Mật khẩu ban đầu</label>
                <Input
                  id={`${id}-password`}
                  type={visible ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  aria-describedby={`${id}-password-help`}
                  value={password}
                  disabled={locked}
                  onChange={(event) => {
                    setPassword(event.target.value);
                  }}
                />
                <p id={`${id}-password-help`}>
                  Từ {access.constraints.password_min_characters} đến{" "}
                  {access.constraints.password_max_characters} ký tự theo chính
                  sách hiện tại.
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={locked}
                  aria-controls={`${id}-password`}
                  aria-pressed={visible}
                  onClick={() => {
                    setVisible((value) => !value);
                  }}
                >
                  {visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                </Button>
              </div>
            ) : (
              <>
                <label className="staff-account-check" htmlFor={`${id}-active`}>
                  <Checkbox
                    id={`${id}-active`}
                    checked={editor.active}
                    disabled={locked || own}
                    onCheckedChange={(checked) => {
                      setEditor({ ...editor, active: checked === true });
                      setConfirmedDisable(false);
                    }}
                  />
                  Tài khoản hoạt động
                </label>
                {!editor.active && editor.base.active && (
                  <label
                    className="staff-account-check"
                    htmlFor={`${id}-confirm-disable`}
                  >
                    <Checkbox
                      id={`${id}-confirm-disable`}
                      checked={confirmedDisable}
                      disabled={locked}
                      onCheckedChange={(checked) => {
                        setConfirmedDisable(checked === true);
                      }}
                    />
                    Xác nhận vô hiệu hóa tài khoản này
                  </label>
                )}
                {own && (
                  <p id={`${id}-own-help`}>
                    Bạn chỉ đổi được tên hiển thị của chính mình.
                  </p>
                )}
                <p>
                  Đổi vai trò hoặc trạng thái sẽ đóng mọi phiên của người này;
                  đổi tên hiển thị thì không.
                </p>
                <p>
                  Đang sửa phiên bản {editor.base.revision}. Quyền quản lý được
                  kiểm tra lại khi lưu.
                </p>
              </>
            )}
            {formError && <p role="alert">{formError}</p>}
            {command && (
              <div className="staff-account-notice" role="status">
                <strong>
                  {command.active
                    ? "Đang chờ kết quả lưu"
                    : "Chưa xác nhận kết quả thao tác"}
                </strong>
                <p>
                  Chọn “Thử lại thao tác” để tiếp tục lần lưu đang chờ xác nhận.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  aria-disabled={command.active}
                  onClick={() => {
                    if (!command.active) void commands.send(command);
                  }}
                >
                  {command.active ? "Đang lưu…" : "Thử lại thao tác"}
                </Button>
              </div>
            )}
            {conflict && (
              <div className="staff-account-notice">
                <p>
                  Bản nháp được giữ lại. Tải lại danh sách để tìm phiên bản hiện
                  tại; tải thêm nếu tài khoản nằm ở trang sau.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={reading}
                  onClick={() => {
                    void loadUsers(access);
                  }}
                >
                  Tải lại danh sách
                </Button>
                {editor.kind === "edit" && !latest && more && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={reading}
                    onClick={() => {
                      const last = rowsRef.current.at(-1);
                      if (last) void loadUsers(access, last.user_id);
                    }}
                  >
                    Tải thêm để tìm tài khoản này
                  </Button>
                )}
                {reading && <p role="status">Đang tải danh sách tài khoản…</p>}
                {error && <p role="alert">{error}</p>}
                {editor.kind === "edit" &&
                  !latest &&
                  !more &&
                  !reading &&
                  !error && (
                    <p role="status">
                      Chưa tìm thấy tài khoản trong danh sách hiện tại. Giữ bản
                      nháp và kiểm tra lại quyền hoặc tải lại danh sách.
                    </p>
                  )}
                {editor.kind === "edit" &&
                  latest &&
                  latest.revision !== editor.base.revision && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setEditor({ ...editor, base: latest });
                        setConflict(false);
                        setFormError("");
                      }}
                    >
                      Dùng phiên bản hiện tại
                    </Button>
                  )}
              </div>
            )}
            <div className="staff-account-actions">
              <Button
                type="button"
                variant="outline"
                disabled={command?.active === true}
                onClick={closeEditor}
              >
                Đóng
              </Button>
              <Button
                type="submit"
                disabled={conflict || !editor.role}
                aria-disabled={locked}
              >
                {command?.active ? "Đang lưu…" : "Lưu tài khoản"}
              </Button>
            </div>
          </form>
        </AccountDialog>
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
