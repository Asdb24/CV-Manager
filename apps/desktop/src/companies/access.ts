import { staffClient } from "@cv/api-client/staff";
import {
  MemorySessionState,
  type SessionIdentity,
  type SessionPersistence,
  type SessionTicket,
} from "@cv/api-client/session";
import type { ClientConfiguration } from "@cv/api-client/configuration";

export type PasswordLimits = {
  password_min_characters: number;
  password_max_characters: number;
};

export const DEFAULT_PASSWORD_LIMITS: PasswordLimits = {
  password_min_characters: 15,
  password_max_characters: 128,
};

export function passwordPolicyText(
  limits: PasswordLimits,
  includeControlHint = false,
): string {
  const range = `Mật khẩu từ ${String(limits.password_min_characters)} đến ${String(limits.password_max_characters)} ký tự`;
  return includeControlHint
    ? `${range}, không có ký tự điều khiển.`
    : `${range}.`;
}

/** Whether this page load reloads the same document (F5), not a new or reopened tab. */
function reloaded(): boolean {
  try {
    const entry = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined;
    return entry?.type === "reload";
  } catch {
    return false;
  }
}

/**
 * Keeps the session for this window only: it survives a reload and ends with
 * the window. A browser brings sessionStorage back for a tab reopened after it
 * was closed, so only a reload may resume; anything else forgets the entry.
 * Storage can be blocked or full; every failure means "nothing kept".
 */
export function windowSessionStorage(key: string): SessionPersistence {
  return {
    read() {
      try {
        if (!reloaded()) {
          window.sessionStorage.removeItem(key);
          return null;
        }
        return window.sessionStorage.getItem(key);
      } catch {
        return null;
      }
    },
    write(value) {
      try {
        window.sessionStorage.setItem(key, value);
      } catch {
        // Not kept; the user signs in again after a reload.
      }
    },
    remove() {
      try {
        window.sessionStorage.removeItem(key);
      } catch {
        // Nothing to remove.
      }
    },
  };
}

export type AccessSnapshot = Readonly<{
  /** `setup`: an installed copy with no administrator yet shows the first-run screen. */
  state: "idle" | "connecting" | "setup" | "login" | "active" | "error";
  message: string;
  pending: boolean;
  identity?: SessionIdentity;
  /** The password was right but the account holds its maximum of sessions. */
  sessionLimit?: boolean;
}>;

/**
 * Asks the desktop shell for the one-time authority to create the first administrator. The
 * shell gets it from its supervised runtime (docs/architecture/PACKAGING.md, section 7);
 * nothing else can issue it.
 */
export type BootstrapProof = () => Promise<string>;

type TauriGlobal = {
  core?: { invoke?: (command: string) => Promise<unknown> };
};

export const shellBootstrapProof: BootstrapProof = async () => {
  const tauri = (globalThis as { __TAURI__?: TauriGlobal }).__TAURI__;
  const invoke = tauri?.core?.invoke;
  if (!invoke) throw new Error("BOOTSTRAP_PROOF_UNAVAILABLE");
  const proof = await invoke("bootstrap_proof");
  if (typeof proof !== "string" || !proof)
    throw new Error("BOOTSTRAP_PROOF_UNAVAILABLE");
  return proof;
};

/** Profiles whose desktop signs staff in directly against the configured local API. */
const SIGN_IN_PROFILES = ["development", "test", "standalone"];

/** Matches backend `LoginName` contract (`auth_contracts.py`). */
export const LOGIN_NAME_MAX_LENGTH = 64;
export const LOGIN_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
/** The `login_pattern` sent by `/staff/v1/access` for `LoginName` (`auth_contracts.py`). */
export const STAFF_LOGIN_PATTERN = "^[a-z0-9][a-z0-9._\\-]*$";

export function isKnownLoginPattern(pattern: string): boolean {
  return (
    pattern === STAFF_LOGIN_PATTERN || pattern === LOGIN_NAME_PATTERN.source
  );
}

export function validSetupLoginName(value: string): boolean {
  return LOGIN_NAME_PATTERN.test(value);
}

export function loginNameRule(min = 1, max = LOGIN_NAME_MAX_LENGTH): string {
  return `Tên đăng nhập ${String(min)}–${String(max)} ký tự, chỉ dùng chữ thường không dấu, số, . _ - và bắt đầu bằng chữ hoặc số.`;
}

export const SETUP_MESSAGES: Readonly<Record<string, string>> = {
  PASSWORD_POLICY: passwordPolicyText(DEFAULT_PASSWORD_LIMITS, true),
  INPUT_INVALID:
    "Kiểm tra lại: tên công ty 1–200 ký tự, tên đăng nhập 1–64 ký tự chữ thường không dấu, số và . _ -.",
  BOOTSTRAP_DENIED: "Mã thiết lập đã hết hạn. Bấm tạo lại để thử mã mới.",
  BOOTSTRAP_CLOSED: "Bản cài này đã có quản trị viên. Hãy đăng nhập.",
  BOOTSTRAP_PROOF_UNAVAILABLE:
    "Không lấy được mã thiết lập. Mở lại ứng dụng rồi thử lại.",
};

const LOGIN_MESSAGES = {
  SESSION_LIMIT:
    "Tài khoản đang có quá nhiều phiên mở. Bấm “Đóng phiên cũ nhất và đăng nhập” bên dưới.",
  AUTH_BUSY: "Hệ thống đang bận xử lý đăng nhập. Chờ một lát rồi thử lại.",
  TOO_MANY_REQUESTS:
    "Bạn gửi yêu cầu đăng nhập quá nhanh. Chờ một phút rồi thử lại.",
  SERVICE_ERROR: "Dịch vụ đăng nhập tạm gián đoạn. Thử lại sau ít phút.",
  INVALID_CREDENTIALS:
    "Không đăng nhập được. Kiểm tra tên đăng nhập và mật khẩu, hoặc chờ một phút nếu đã sai nhiều lần.",
} as const;

/** Developer and installed-copy identity UI; the connected realm is out of scope. */
export class DesktopAccess {
  readonly configuration: ClientConfiguration;
  readonly bootstrapProof: BootstrapProof;
  session: MemorySessionState | undefined;
  /** The installed password policy; a forced change cannot read it from /staff/v1/access. */
  passwordLimits: PasswordLimits | undefined;
  /** Default policies could not be made after setup; the admin retries from Settings. */
  get policiesPending(): boolean {
    const current = this.session?.identity()?.session_id;
    return current !== undefined && current === this.#policiesFailedFor;
  }
  #policiesFailedFor: string | undefined;
  #policiesFor: string | undefined;
  #instanceId: string | undefined;
  #snapshot: AccessSnapshot = { state: "idle", message: "", pending: false };
  #listeners = new Set<() => void>();
  #request: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #recheck:
    | {
        session: MemorySessionState;
        ticket: SessionTicket;
        sessionId: string;
        promise: Promise<boolean>;
      }
    | undefined;
  #loggingOut = false;
  #unsub: (() => void) | undefined;

  constructor(
    configuration: ClientConfiguration,
    bootstrapProof: BootstrapProof = shellBootstrapProof,
  ) {
    this.configuration = configuration;
    this.bootstrapProof = bootstrapProof;
  }
  snapshot = (): AccessSnapshot => this.#snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  #publish(snapshot: AccessSnapshot): void {
    this.#snapshot = Object.freeze(snapshot);
    this.#listeners.forEach((listener) => {
      listener();
    });
  }
  async initialize(): Promise<void> {
    if (this.session || this.#request) return;
    if (!SIGN_IN_PROFILES.includes(this.configuration.profile)) {
      this.#publish({
        state: "error",
        message: "Bản cài đặt này chưa hỗ trợ đăng nhập.",
        pending: false,
      });
      return;
    }
    const operation = new AbortController();
    this.#request = operation;
    this.#publish({
      state: "connecting",
      message: "Đang mở không gian làm việc…",
      pending: false,
    });
    try {
      const result = await staffClient(
        this.configuration.api_origin,
        this.configuration.request_timeout_ms,
      ).GET("/auth/v1/instance", { signal: operation.signal });
      if (operation.signal.aborted) return;
      if (
        !result.data ||
        !result.response.ok ||
        result.data.realm_key !== this.configuration.realm_key
      ) {
        throw new Error("WORKSPACE_UNAVAILABLE");
      }
      this.passwordLimits = result.data.password_limits ?? undefined;
      if (
        result.data.state === "new" &&
        this.configuration.profile === "standalone"
      ) {
        // A fresh installed copy: its first administrator is created on this screen.
        this.#instanceId = result.data.instance_id;
        this.#publish({ state: "setup", message: "", pending: false });
        return;
      }
      if (result.data.state !== "initialized")
        throw new Error("WORKSPACE_UNAVAILABLE");
      await this.#open(result.data.instance_id);
    } catch {
      if (!operation.signal.aborted)
        this.#publish({
          state: "error",
          message:
            "Chưa mở được không gian đã cấu hình. Kiểm tra dịch vụ và thử lại.",
          pending: false,
        });
    } finally {
      if (this.#request === operation) this.#request = undefined;
    }
  }
  /** The workspace exists: keep a session for it and resume one kept for this window. */
  async #open(instanceId: string): Promise<void> {
    const session = new MemorySessionState(
      {
        instanceId,
        realmKey: this.configuration.realm_key,
        mode: this.configuration.execution_mode,
        origin: this.configuration.api_origin,
        timeoutMs: this.configuration.request_timeout_ms,
      },
      windowSessionStorage(
        `cv.session.${this.configuration.realm_key}.${instanceId}`,
      ),
    );
    this.session = session;
    this.#unsub = session.subscribe(() => {
      const identity = session.identity();
      if (!identity) {
        if (this.#timer) clearTimeout(this.#timer);
        const wasActive = this.#snapshot.state === "active";
        this.#publish({
          state: "login",
          // A deliberate logout is not an error; only an unexpected end of
          // an active session explains itself.
          message:
            wasActive && !this.#loggingOut
              ? "Phiên đã đóng hoặc quyền không còn hợp lệ. Đăng nhập lại để tiếp tục."
              : "",
          pending: false,
        });
      } else {
        this.#publish({
          state: "active",
          identity,
          message: "",
          pending: false,
        });
        this.#schedule();
        // An installed copy has no seed: whichever way an administrator's session starts
        // (setup, a later sign-in, a reload), the policies a candidate needs are made or
        // renewed once for it. The server reuses live ones.
        if (
          this.configuration.profile === "standalone" &&
          identity.role === "admin" &&
          !identity.password_change_required &&
          this.#policiesFor !== identity.session_id
        ) {
          this.#policiesFor = identity.session_id;
          void this.ensureDefaultPolicies();
        }
      }
    });
    // A reload keeps the signed-in session when the server still accepts it.
    if (!(await session.restore()))
      this.#publish({ state: "login", message: "", pending: false });
  }
  /**
   * First run of an installed copy: create the agency and its administrator, sign in, and
   * make the default privacy policies a candidate needs. Resolves true once signed in.
   */
  async setup(
    agency: string,
    login: string,
    password: string,
  ): Promise<boolean> {
    const instanceId = this.#instanceId;
    if (
      this.#snapshot.state !== "setup" ||
      this.#snapshot.pending ||
      !instanceId
    )
      return false;
    this.#publish({ state: "setup", message: "", pending: true });
    // Set only when the server answered with a refusal; anything else (a lost reply, a time
    // out, an unexpected status) may have created the administrator anyway.
    let code: string | undefined;
    try {
      let proof: string;
      try {
        proof = await this.bootstrapProof();
      } catch {
        code = "BOOTSTRAP_PROOF_UNAVAILABLE";
        throw new Error(code);
      }
      const result = await staffClient(
        this.configuration.api_origin,
        this.configuration.request_timeout_ms,
      ).POST("/auth/v1/bootstrap", {
        params: { header: { "X-Bootstrap-Authority": proof } },
        body: {
          instance_id: instanceId,
          login_name: login,
          password,
          agency_name: agency,
        },
      });
      if (!result.response.ok) {
        const reply = result.error as { code?: unknown } | undefined;
        if (typeof reply?.code === "string" && reply.code in SETUP_MESSAGES)
          code = reply.code;
        else if (result.response.status === 422) code = "INPUT_INVALID";
        throw new Error(code ?? "BOOTSTRAP_UNCERTAIN");
      }
    } catch {
      if (
        code !== "PASSWORD_POLICY" &&
        code !== "INPUT_INVALID" &&
        (await this.#initializedNow(instanceId))
      ) {
        // The administrator exists (this attempt's reply was lost, or another one won):
        // signing in is all that is left.
        this.#instanceId = undefined;
        await this.#open(instanceId);
        this.#publish({
          state: "login",
          message: SETUP_MESSAGES.BOOTSTRAP_CLOSED ?? "",
          pending: false,
        });
        return false;
      }
      this.#publish({
        state: "setup",
        message:
          (code === undefined ? undefined : SETUP_MESSAGES[code]) ??
          "Không kết nối được dịch vụ để thiết lập. Thử lại.",
        pending: false,
      });
      return false;
    }
    this.#instanceId = undefined;
    await this.#open(instanceId);
    await this.login(login, password);
    return !!this.session?.identity();
  }
  /** Whether the workspace has its administrator now, read again from the server. */
  async #initializedNow(instanceId: string): Promise<boolean> {
    try {
      const result = await staffClient(
        this.configuration.api_origin,
        this.configuration.request_timeout_ms,
      ).GET("/auth/v1/instance");
      return (
        result.data?.instance_id === instanceId &&
        result.data.realm_key === this.configuration.realm_key &&
        result.data.state === "initialized"
      );
    } catch {
      return false;
    }
  }
  /**
   * The five privacy policies a candidate pins (admins only). The server reuses live ones
   * and creates the missing kinds, so this also renews them before they end.
   */
  async ensureDefaultPolicies(): Promise<boolean> {
    const session = this.session;
    const asked = session?.identity()?.session_id;
    if (!session || asked === undefined) return false;
    let made = false;
    try {
      const result = await session
        .client()
        .POST("/staff/v1/policies/defaults", {});
      made = result.response.ok;
    } catch {
      // No answer: the administrator tries again from Settings.
    }
    // The answer is about the session that asked, not one signed in since.
    if (this.session?.identity()?.session_id !== asked) return false;
    this.#policiesFailedFor = made ? undefined : asked;
    this.#publish({ ...this.#snapshot });
    return made;
  }
  /**
   * Sign in. `replaceOldest` closes the account's oldest live session when the
   * limit is reached; the server honours it only after the password is proven.
   * Resolves true when the password should stay in the form for that retry.
   */
  async login(
    login: string,
    password: string,
    replaceOldest = false,
  ): Promise<boolean> {
    if (!this.session || this.#snapshot.pending || this.#request) return false;
    const session = this.session;
    const ticket = session.ticket();
    const operation = new AbortController();
    this.#request = operation;
    this.#publish({ state: "login", message: "", pending: true });
    try {
      const result = await session.client().POST("/auth/v1/login", {
        signal: operation.signal,
        body: {
          instance_id: session.context.instanceId,
          login_name: login,
          password,
          replace_oldest_session: replaceOldest,
        },
      });
      if (operation.signal.aborted) return false;
      if (
        !result.data ||
        !result.response.ok ||
        !session.accept(ticket, result.data)
      )
        return this.#refuseLogin(result.error, result.response.status);
    } catch {
      if (operation.signal.aborted) return false;
      // A wrong-credential 401 clears the (empty) session, which also aborts
      // reading the reply. That is a refusal, not a connection failure.
      if (!session.isCurrent(ticket)) this.#refuseLogin();
      else
        this.#publish({
          state: "login",
          message: "Không kết nối được dịch vụ để đăng nhập.",
          pending: false,
        });
    } finally {
      if (this.#request === operation) this.#request = undefined;
    }
    return false;
  }
  #refuseLogin(error?: unknown, status?: number): boolean {
    if (this.session?.identity()) return false;
    const reply =
      typeof error === "object" && error !== null
        ? (error as { code?: unknown; message?: unknown })
        : undefined;
    // The session limit is the one refusal a staff member can resolve alone.
    // The server speaks of other devices; on one computer the open sessions
    // are usually earlier runs of this app that never logged out.
    const limited =
      reply?.code === "AUTH_SESSION_LIMIT" && typeof reply.message === "string";
    let message: string;
    if (limited) {
      message = LOGIN_MESSAGES.SESSION_LIMIT;
    } else if (reply?.code === "AUTH_BUSY") {
      message = LOGIN_MESSAGES.AUTH_BUSY;
    } else if (status === 429) {
      message = LOGIN_MESSAGES.TOO_MANY_REQUESTS;
    } else if (status !== undefined && status >= 500) {
      message = LOGIN_MESSAGES.SERVICE_ERROR;
    } else {
      message = LOGIN_MESSAGES.INVALID_CREDENTIALS;
    }
    this.#publish({
      state: "login",
      message,
      pending: false,
      sessionLimit: limited,
    });
    return limited;
  }
  #schedule(): void {
    if (this.#timer) clearTimeout(this.#timer);
    const identity = this.session?.identity();
    if (!identity) return;
    const delay = Math.min(
      this.configuration.company_ui.session_recheck_ms,
      Date.parse(identity.expires_at) - Date.now(),
    );
    this.#timer = setTimeout(
      () => {
        void this.recheck();
      },
      Math.max(0, delay),
    );
  }
  recheck(): Promise<boolean> {
    const session = this.session;
    const identity = session?.identity();
    if (!session || !identity) return Promise.resolve(false);
    const ticket = session.ticket();
    const pending = this.#recheck;
    if (
      pending &&
      pending.session === session &&
      session.isCurrent(pending.ticket) &&
      pending.sessionId === identity.session_id
    ) {
      return pending.promise;
    }
    const promise = this.#runRecheck(session, ticket).finally(() => {
      if (this.#recheck?.promise === promise) this.#recheck = undefined;
      if (this.session === session && session.isCurrent(ticket)) {
        this.#schedule();
      }
    });
    this.#recheck = {
      session,
      ticket,
      sessionId: identity.session_id,
      promise,
    };
    return promise;
  }
  async #runRecheck(
    session: MemorySessionState,
    ticket: SessionTicket,
  ): Promise<boolean> {
    const beforeIdentity = this.#snapshot.identity;
    try {
      const result = await session.client().GET("/auth/v1/session");
      if (!session.isCurrent(ticket)) return false;
      if (!result.data || !result.response.ok) {
        // Only 401 proves the session is dead (the client already cleared it).
        // 429/5xx/other are outages: keep the session and retry on schedule.
        if (result.response.status === 401) session.clear();
        else if (session.isCurrent(ticket))
          this.#publish({
            ...this.#snapshot,
            message: "Kết nối gián đoạn. Chưa thể xác nhận quyền hiện tại.",
            pending: false,
          });
        return false;
      }
      const previous = this.#snapshot.identity;
      if (
        !previous ||
        result.data.user_id !== previous.user_id ||
        result.data.tenant_id !== previous.tenant_id ||
        result.data.instance_id !== session.context.instanceId ||
        result.data.session_id !== previous.session_id ||
        result.data.role !== previous.role ||
        result.data.expires_at !== previous.expires_at ||
        result.data.login_name !== previous.login_name
      ) {
        session.clear();
        return false;
      }
      if (previous !== beforeIdentity) return true;
      const flag = (value: unknown) => Boolean(value);
      if (
        flag(result.data.password_change_required) !==
        flag(previous.password_change_required)
      ) {
        session.updateIdentity(ticket, result.data);
      } else if (this.#snapshot.message)
        this.#publish({
          state: "active",
          identity: result.data,
          message: "",
          pending: false,
        });
      return true;
    } catch {
      if (session.isCurrent(ticket))
        this.#publish({
          ...this.#snapshot,
          message: "Kết nối gián đoạn. Chưa thể xác nhận quyền hiện tại.",
          pending: false,
        });
      return false;
    }
  }
  async logout(): Promise<void> {
    const session = this.session;
    this.#request?.abort();
    this.#request = undefined;
    // session.logout() clears synchronously, so the listener sees this flag.
    this.#loggingOut = true;
    let request: Promise<void> | undefined;
    try {
      request = session?.logout();
    } finally {
      this.#loggingOut = false;
    }
    try {
      await request;
    } catch {
      /* Local closure is unconditional; server expiry remains bounded. */
    }
  }
  /**
   * The page is going away: stop timers and listeners but keep the stored session
   * for a reload. Requests are not aborted: the navigation cancels them, and an
   * abort seen by a pending check would clear the session it is meant to keep.
   */
  unload(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#unsub?.();
    this.#listeners.clear();
  }

  dispose(): void {
    this.#request?.abort();
    if (this.#timer) clearTimeout(this.#timer);
    this.#unsub?.();
    this.session?.clear();
    this.#listeners.clear();
  }
}
