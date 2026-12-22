import {
  useCallback,
  StrictMode,
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import {
  readStaffAccess,
  staffAuthorityKey,
  StaffAccessUnavailable,
  type StaffAccess,
} from "@cv/api-client/company";
import { UIProvider } from "@cv/ui";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  StaffFrame,
  staffLabels,
  type StaffRoute,
} from "@cv/ui/reference/StaffFrame";
import "@cv/ui/styles.css";
import { CompanyArea } from "./companies";
import { CompanyLogin } from "./companies/login";
import { FirstRunSetup } from "./companies/setup";
import { FirstRunModels } from "./companies/first-run-models";
import { DefaultPoliciesPanel } from "./companies/default-policies";
import { ModelsPanel } from "./settings/models-panel";
import { modelsAvailable } from "./settings/models";
import { BackupPanel } from "./settings/backup-panel";
import { backupAvailable } from "./settings/backup";
import { DesktopAccess } from "./companies/access";
import { CandidateArea } from "./candidates";
import { candidateAdapter } from "./candidate-adapter";
import { StaffAccounts } from "./accounts";
import {
  DEFAULT_PASSWORD_LIMITS,
  PASSWORD_CHANGE_SUCCESS,
  didMandatoryChangeComplete,
  shouldAcceptMandatoryCompletion,
} from "./accounts/password-change";
import {
  PasswordChangeDialog,
  PasswordChangeScreen,
} from "./accounts/password-change-form";
import { staffLabel } from "./accounts/view";
import { ReviewStart } from "./unavailable-views";
import { ComparePage } from "./compare/page";
import { parseCompareTarget, type CompareTarget } from "./compare/model";
import { ReportsPage } from "./reports/page";
import { ReviewScreen } from "./applications/review";
import "@cv/ui/reference/staff.css";
import "./reference-live.css";
import { OverviewDesk } from "./overview";
import { PdfUploads } from "./documents/uploads";
import { ScreeningBoardPage } from "./screening/board";
import { SupportWorkspace } from "./support/workspace";
import {
  resolveUnreadRejection,
  useSupportUnread,
} from "./support/unread-poller";
import {
  createShellAccessRetryController,
  type ShellAccessRetryController,
} from "./support/shell-access-retry";
import { AnnouncementsWorkspace } from "./announcements/workspace";
import { formatTimestamp, staffRoleLabel } from "./format";
import { dataRefreshMs, developmentProfile } from "./refresh";
import { clientConfiguration } from "./client-configuration";

const configuration = clientConfiguration();
const developmentBuild = developmentProfile(configuration);
const access = new DesktopAccess(configuration);
const ReferenceWorkspace = lazy(() => import("@cv/ui/reference/Workspace"));
// A reload keeps the session: the next load resumes it once the server confirms it.
// "pagehide", not "beforeunload": a batch intake may ask to stay, and staying
// must keep the access listeners.
window.addEventListener("pagehide", () => {
  access.unload();
});
window.addEventListener("focus", () => {
  void access.recheck();
});

type Navigation = {
  page: StaffRoute;
  companyId: string | null;
  candidateId: string | null;
  applicationId: string | null;
  /** `#compare/<positionId>/<a,b,c>`; a bare `#compare` lists applications to pick. */
  compare: CompareTarget;
  runId: string | null;
  supportThreadId: string | null;
};
/** The hash is the single source of route truth; state is always parsed from it. */
function parseRoute(hash: string): Navigation {
  const [name, encoded, rest] = hash.replace(/^#/u, "").split("/");
  const named: StaffRoute =
    name && Object.hasOwn(staffLabels, name)
      ? (name as StaffRoute)
      : name === "connection"
        ? "settings"
        : "overview";
  let id: string | null = null;
  try {
    id = encoded ? decodeURIComponent(encoded) : null;
  } catch {
    /* Invalid deep link stays on the list. */
  }
  const candidateId = named === "candidates" || named === "profile" ? id : null;
  return {
    // A selected candidate is the profile view, however the link spelled it.
    page: named === "candidates" && candidateId ? "profile" : named,
    companyId: named === "companies" || named === "positions" ? id : null,
    candidateId,
    applicationId: named === "review" ? id : null,
    compare:
      named === "compare"
        ? parseCompareTarget(encoded, rest)
        : { positionId: null, applicationIds: [] },
    runId: named === "screening" ? id : null,
    supportThreadId: named === "support" ? id : null,
  };
}
function readRoute(): Navigation {
  return parseRoute(window.location.hash);
}
function companyHash(page: "companies" | "positions", id: string | null) {
  return id ? `${page}/${encodeURIComponent(id)}` : page;
}
function candidateHash(id: string | null) {
  return id ? `candidates/${encodeURIComponent(id)}` : "candidates";
}
function CandidateSection({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const snapshot = useSyncExternalStore(access.subscribe, access.snapshot);
  const session = access.session;
  const client = useMemo(
    () => candidateAdapter(session),
    [session, snapshot.identity?.session_id],
  );
  return (
    <CandidateArea
      access={access}
      client={client}
      selectedId={selectedId}
      onSelect={onSelect}
      showIdentity={false}
    />
  );
}
function Heading({
  route,
  description,
}: {
  route: StaffRoute;
  description: string;
}) {
  return (
    <header className="work-heading">
      <div>
        <h1 tabIndex={-1}>{staffLabels[route]}</h1>
        <p>{description}</p>
      </div>
    </header>
  );
}
/** Rechecks the session on request and says how long it still lasts. */
function SessionRecheck({ message }: { message: string }) {
  const [checked, setChecked] = useState("");
  return (
    <>
      <Button
        onClick={() => {
          setChecked("");
          void access.recheck().then((valid) => {
            const expires = access.snapshot().identity?.expires_at;
            if (valid && expires)
              setChecked(
                `Phiên vẫn còn hiệu lực đến ${formatTimestamp(expires)}.`,
              );
          });
        }}
      >
        Kiểm tra lại phiên
      </Button>
      {message ? (
        <p role="status">{message}</p>
      ) : (
        checked && <p role="status">{checked}</p>
      )}
    </>
  );
}
function ActiveShell() {
  useSyncExternalStore(access.subscribe, access.snapshot);
  return (
    <PdfUploads
      session={access.session}
      progressIntervalMs={configuration.company_ui.session_recheck_ms}
    >
      <Shell />
    </PdfUploads>
  );
}
function Shell() {
  const snapshot = useSyncExternalStore(access.subscribe, access.snapshot);
  const [navigation, setNavigation] = useState(readRoute);
  const [passwordChangedNotice, setPasswordChangedNotice] = useState("");
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [firstRunModels, setFirstRunModels] = useState(false);
  useEffect(() => {
    void access.initialize();
    const change = () => {
      setNavigation(readRoute());
    };
    window.addEventListener("hashchange", change);
    return () => {
      window.removeEventListener("hashchange", change);
    };
  }, []);
  const passwordChangeRequired = Boolean(
    snapshot.identity?.password_change_required,
  );
  const page = snapshot.identity
    ? passwordChangeRequired
      ? "login"
      : navigation.page === "login"
        ? "overview"
        : navigation.page
    : "login";
  useEffect(() => {
    document.title = passwordChangeRequired
      ? "Đổi mật khẩu — Hồ sơ tuyển dụng"
      : `${staffLabels[page]} — Hồ sơ tuyển dụng`;
  }, [page, passwordChangeRequired]);
  // Clear the deep link when a session ends, so the next account does not
  // open the previous account's record.
  const sessionId = snapshot.identity?.session_id;
  const previousSession = useRef(sessionId);
  useEffect(() => {
    if (previousSession.current !== sessionId) {
      setPasswordChangedNotice("");
      setPasswordDialogOpen(false);
    }
    if (previousSession.current && !sessionId) {
      setFirstRunModels(false);
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
      setNavigation(readRoute());
    }
    previousSession.current = sessionId;
  }, [sessionId]);
  useEffect(() => {
    if (!passwordChangeRequired) return;
    setPasswordDialogOpen(false);
    setPasswordChangedNotice("");
  }, [passwordChangeRequired]);
  const previousMandatory = useRef({
    sessionId,
    required: passwordChangeRequired,
  });
  useEffect(() => {
    const previous = previousMandatory.current;
    previousMandatory.current = {
      sessionId,
      required: passwordChangeRequired,
    };
    if (
      didMandatoryChangeComplete(previous, {
        sessionId,
        required: passwordChangeRequired,
      })
    ) {
      setPasswordChangedNotice(PASSWORD_CHANGE_SUCCESS);
      go("overview");
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("main h1")?.focus(),
      );
    }
  }, [sessionId, passwordChangeRequired]);
  useEffect(() => {
    if (page !== "settings") setPasswordDialogOpen(false);
  }, [page]);
  function go(hash: string) {
    setFirstRunModels(false);
    if (window.location.hash !== `#${hash}`) window.location.hash = hash;
    setNavigation(parseRoute(hash));
  }
  function navigate(next: StaffRoute) {
    if (passwordChangeRequired) return;
    go(next);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>("main h1")?.focus(),
    );
  }
  function selectCompany(id: string | null) {
    go(
      companyHash(
        navigation.page === "positions" ? "positions" : "companies",
        id,
      ),
    );
  }
  function selectCandidate(id: string | null) {
    go(candidateHash(id));
  }
  function selectSupportThread(
    id: string | null,
    options?: { replace?: boolean },
  ) {
    const hash = id ? `support/${encodeURIComponent(id)}` : "support";
    if (options?.replace) {
      if (window.location.hash !== `#${hash}`) {
        window.history.replaceState(null, "", `#${hash}`);
      }
      setNavigation(parseRoute(hash));
      return;
    }
    go(hash);
  }
  const authorityKey =
    snapshot.identity && access.session && !passwordChangeRequired
      ? staffAuthorityKey(access.session)
      : null;
  const [shellAccess, setShellAccess] = useState<{
    authority: string | null;
    state: "loading" | "ready" | "error";
    value: StaffAccess | null;
    errorMessage: string;
  }>({
    authority: null,
    state: "loading",
    value: null,
    errorMessage: "",
  });
  const refreshShellAccess = useCallback(
    async (signal?: AbortSignal): Promise<StaffAccess | null> => {
      const currentSession = access.session;
      const key = currentSession ? staffAuthorityKey(currentSession) : null;
      if (
        !currentSession ||
        !key ||
        currentSession.identity()?.password_change_required
      ) {
        setShellAccess({
          authority: null,
          state: "loading",
          value: null,
          errorMessage: "",
        });
        return null;
      }
      const ownController = signal ? null : new AbortController();
      const effectiveSignal =
        signal ?? ownController?.signal ?? new AbortController().signal;
      try {
        const value = await readStaffAccess(currentSession, effectiveSignal);
        setShellAccess({
          authority: key,
          state: "ready",
          value,
          errorMessage: "",
        });
        return value;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return null;
        }
        if (err instanceof StaffAccessUnavailable && err.status === 401) {
          void access.recheck();
        }
        if (currentSession.identity()?.password_change_required) return null;
        setShellAccess((prev) =>
          prev.authority === key && prev.value
            ? prev
            : {
                authority: key,
                state: "error",
                value: null,
                errorMessage: "Chưa kiểm tra được quyền truy cập.",
              },
        );
        return null;
      }
    },
    [],
  );
  const recheckAccess = useCallback(async () => {
    const sessionValid = await access.recheck();
    if (!sessionValid) return false;
    return (await refreshShellAccess()) !== null;
  }, [refreshShellAccess]);
  useEffect(() => {
    if (!authorityKey) {
      setShellAccess({
        authority: null,
        state: "loading",
        value: null,
        errorMessage: "",
      });
      return;
    }
    setShellAccess({
      authority: authorityKey,
      state: "loading",
      value: null,
      errorMessage: "",
    });
    const controller = new AbortController();
    void refreshShellAccess(controller.signal);
    const onFocus = () => {
      void refreshShellAccess();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      controller.abort();
      window.removeEventListener("focus", onFocus);
    };
  }, [authorityKey, refreshShellAccess]);
  const activeShellAccess =
    authorityKey && shellAccess.authority === authorityKey
      ? shellAccess
      : {
          authority: authorityKey,
          state: "loading" as const,
          value: null,
          errorMessage: "",
        };
  const shellRetryBlocked = Boolean(snapshot.message);
  const shellRetryRef = useRef<ShellAccessRetryController | null>(null);
  useEffect(() => {
    const ctrl = createShellAccessRetryController({
      retry: (signal) => refreshShellAccess(signal),
    });
    shellRetryRef.current = ctrl;
    return () => {
      ctrl.dispose();
      if (shellRetryRef.current === ctrl) {
        shellRetryRef.current = null;
      }
    };
  }, [refreshShellAccess]);
  useEffect(() => {
    shellRetryRef.current?.sync({
      authorityKey,
      blocked: shellRetryBlocked,
      accessState: activeShellAccess.state,
      hasValue: Boolean(activeShellAccess.value),
    });
  }, [
    refreshShellAccess,
    authorityKey,
    shellRetryBlocked,
    activeShellAccess.state,
    activeShellAccess.value,
  ]);
  const { unread, livePollTick, refreshNow } = useSupportUnread({
    session: access.session ?? null,
    permissions: activeShellAccess.value?.permissions ?? null,
    authorityKey,
    route: page,
    blocked: !!snapshot.message,
    onAccessRejected: (status) =>
      resolveUnreadRejection(status, {
        identity: () => access.session?.identity(),
        recheckSession: () => access.recheck(),
        refreshPermissions: async () =>
          (await refreshShellAccess())?.permissions ?? null,
        recheckAccess: () => {
          void recheckAccess();
        },
      }),
  });
  const mandatorySessionId = sessionId ?? null;
  const showFirstRunModels =
    firstRunModels &&
    snapshot.identity?.role === "admin" &&
    !passwordChangeRequired;
  const role = snapshot.identity ? staffRoleLabel(snapshot.identity.role) : "";
  // A message here is an outage: the access layer keeps rechecking on schedule.
  // Only a signed-in screen's message is an outage; setup and sign-in messages are answers.
  const connection =
    snapshot.state === "active" && snapshot.message
      ? "Mất kết nối tạm thời, đang thử lại"
      : configuration.execution_mode === "standalone"
        ? "Dữ liệu lưu trên máy này"
        : "Dữ liệu lưu trên máy chủ của đơn vị";
  return (
    <StaffFrame
      route={page}
      navigate={navigate}
      account={
        snapshot.identity && !passwordChangeRequired
          ? staffLabel(snapshot.identity)
          : null
      }
      statusLabel={
        snapshot.identity && passwordChangeRequired
          ? `Đổi mật khẩu cho ${staffLabel(snapshot.identity)}`
          : undefined
      }
      role={role}
      connection={connection}
      notice={
        developmentBuild
          ? "Bản chạy thử · dữ liệu giả định"
          : // Every configuration is synthetic-only (settings.py), the installed copy too.
            "Chỉ dùng dữ liệu tổng hợp"
      }
      // The review screen puts the CV beside the assessment and needs the width.
      compactNavigation={page === "review" && !!navigation.applicationId}
      permissions={activeShellAccess.value?.permissions ?? null}
      unreadBadges={{
        support: unread.messages,
        announcements: unread.announcements,
      }}
      logout={() => {
        void access.logout();
      }}
    >
      {passwordChangeRequired && access.session ? (
        <PasswordChangeScreen
          key={sessionId}
          session={access.session}
          limits={access.passwordLimits ?? DEFAULT_PASSWORD_LIMITS}
          onCompleted={() => {
            if (
              !shouldAcceptMandatoryCompletion(
                mandatorySessionId,
                access.session?.identity()?.session_id ?? null,
              )
            )
              return;
            setPasswordChangedNotice(PASSWORD_CHANGE_SUCCESS);
            go("overview");
            requestAnimationFrame(() =>
              document.querySelector<HTMLElement>("main h1")?.focus(),
            );
          }}
          onLogout={() => {
            void access.logout();
          }}
        />
      ) : page === "login" ? (
        snapshot.state === "setup" ? (
          <FirstRunSetup
            access={access}
            snapshot={snapshot}
            onCreated={() => {
              if (configuration.profile === "standalone" && modelsAvailable())
                setFirstRunModels(true);
            }}
          />
        ) : (
          <CompanyLogin access={access} snapshot={snapshot} />
        )
      ) : (
        <div key={snapshot.identity?.session_id} className="live-content">
          {passwordChangedNotice && (
            <div role="status" className="password-changed-banner">
              <p>{passwordChangedNotice}</p>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setPasswordChangedNotice("");
                }}
              >
                Đóng
              </Button>
            </div>
          )}
          {page === "companies" && (
            <CompanyArea
              access={access}
              showIdentity={false}
              selectedId={navigation.companyId}
              onSelect={selectCompany}
            />
          )}
          {(page === "candidates" || page === "profile") && (
            <CandidateSection
              selectedId={navigation.candidateId}
              onSelect={selectCandidate}
            />
          )}
          {page === "positions" && (
            <>
              <Heading
                route={page}
                description="Chọn công ty để đọc và quản lý vị trí, mô tả công việc và bộ tiêu chí."
              />
              <CompanyArea
                access={access}
                showIdentity={false}
                presentation="positions"
                selectedId={navigation.companyId}
                onSelect={selectCompany}
              />
            </>
          )}
          {page === "overview" &&
            (showFirstRunModels ? (
              <FirstRunModels
                onContinue={() => {
                  setFirstRunModels(false);
                  requestAnimationFrame(() =>
                    document.querySelector<HTMLElement>("main h1")?.focus(),
                  );
                }}
              />
            ) : (
              <OverviewDesk
                session={access.session}
                navigate={navigate}
                account={snapshot.identity ? staffLabel(snapshot.identity) : ""}
                role={role}
                connection={connection}
              />
            ))}
          {page === "settings" && (
            <>
              <Heading
                route={page}
                description="Xem tài khoản, quyền và nơi lưu dữ liệu của phiên làm việc."
              />
              <section className="settings-form paper-panel">
                <h2>Phiên làm việc</h2>
                <dl>
                  <dt>Tài khoản</dt>
                  <dd>{snapshot.identity?.login_name}</dd>
                  {snapshot.identity?.display_name && (
                    <>
                      <dt>Tên hiển thị</dt>
                      <dd>{snapshot.identity.display_name}</dd>
                    </>
                  )}
                  <dt>Vai trò</dt>
                  <dd>{role}</dd>
                  <dt>Dữ liệu</dt>
                  <dd>{connection}</dd>
                </dl>
                <p>Tài khoản và vai trò do quản trị viên quản lý.</p>
                <SessionRecheck message={snapshot.message} />
                {access.session && (
                  <div className="staff-account-actions">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setPasswordDialogOpen(true);
                      }}
                    >
                      Đổi mật khẩu
                    </Button>
                  </div>
                )}
              </section>
              {passwordDialogOpen && access.session && (
                <PasswordChangeDialog
                  key={sessionId}
                  session={access.session}
                  limits={
                    activeShellAccess.value?.constraints ??
                    access.passwordLimits ??
                    DEFAULT_PASSWORD_LIMITS
                  }
                  onCompleted={() => {
                    if (
                      !shouldAcceptMandatoryCompletion(
                        mandatorySessionId,
                        access.session?.identity()?.session_id ?? null,
                      )
                    )
                      return;
                    setPasswordDialogOpen(false);
                    setPasswordChangedNotice(PASSWORD_CHANGE_SUCCESS);
                  }}
                  onClose={() => {
                    setPasswordDialogOpen(false);
                  }}
                />
              )}
              {snapshot.identity?.role === "admin" && (
                <DefaultPoliciesPanel access={access} />
              )}
              {snapshot.identity?.role === "admin" &&
                configuration.profile === "standalone" &&
                modelsAvailable() && <ModelsPanel />}
              {snapshot.identity?.role === "admin" &&
                configuration.profile === "standalone" &&
                backupAvailable() && <BackupPanel />}
              {access.session && (
                <StaffAccounts
                  session={access.session}
                  blocked={!!snapshot.message}
                  recheckMs={dataRefreshMs(configuration)}
                />
              )}
            </>
          )}
          {page === "review" &&
            (navigation.applicationId && access.session ? (
              // Its own compact heading: the split view starts high on the screen.
              <ReviewScreen
                key={navigation.applicationId}
                session={access.session}
                applicationId={navigation.applicationId}
                blocked={!!snapshot.message}
              />
            ) : (
              <>
                <Heading
                  route={page}
                  description="Đọc CV bên cạnh bảng chấm theo tiêu chí và đề xuất AI của hồ sơ ứng tuyển."
                />
                <ReviewStart
                  session={access.session}
                  openCandidates={() => {
                    navigate("candidates");
                  }}
                />
              </>
            ))}
          {page === "screening" &&
            (navigation.runId && access.session ? (
              <ScreeningBoardPage
                key={navigation.runId}
                session={access.session}
                runId={navigation.runId}
                blocked={!!snapshot.message}
                pollMs={configuration.screening.board_poll_ms}
                aiQueueOrder={configuration.screening.ai_queue_order}
              />
            ) : (
              <Heading
                route={page}
                description="Mở một vị trí tuyển dụng rồi chọn Sàng lọc lô để nạp nhiều CV."
              />
            ))}
          {page === "compare" && (
            <>
              <Heading
                route={page}
                description="Đặt 2–4 hồ sơ cùng vị trí cạnh nhau theo từng tiêu chí của cùng bộ tiêu chí."
              />
              {access.session && (
                <ComparePage
                  key={`${navigation.compare.positionId ?? ""}/${navigation.compare.applicationIds.join(",")}`}
                  session={access.session}
                  positionId={navigation.compare.positionId}
                  applicationIds={navigation.compare.applicationIds}
                />
              )}
            </>
          )}
          {page === "reports" && (
            <>
              <Heading
                route={page}
                description="Số liệu hồ sơ theo công ty và vị trí, tổng điểm đã chấm và tệp CSV trong phạm vi được cấp quyền."
              />
              {access.session && (
                <ReportsPage
                  session={access.session}
                  blocked={!!snapshot.message}
                />
              )}
            </>
          )}
          {page === "support" && (
            <>
              <Heading
                route={page}
                description="Trao đổi trực tiếp giữa nhân viên tuyển dụng và quản trị viên trung tâm."
              />
              {access.session && (
                <SupportWorkspace
                  session={access.session}
                  accessSnapshot={activeShellAccess.value}
                  accessState={activeShellAccess.state}
                  accessErrorMessage={activeShellAccess.errorMessage}
                  selectedThreadId={navigation.supportThreadId}
                  onSelectThread={selectSupportThread}
                  blocked={!!snapshot.message}
                  onAccessRecheck={recheckAccess}
                  onUnreadChanged={refreshNow}
                  livePollTick={livePollTick}
                />
              )}
            </>
          )}
          {page === "announcements" && (
            <>
              <Heading
                route={page}
                description="Thông báo chính thức của trung tâm gửi tới các tài khoản nhân viên."
              />
              {access.session && (
                <AnnouncementsWorkspace
                  session={access.session}
                  accessSnapshot={activeShellAccess.value}
                  accessState={activeShellAccess.state}
                  accessErrorMessage={activeShellAccess.errorMessage}
                  blocked={!!snapshot.message}
                  onAccessRecheck={recheckAccess}
                  onUnreadChanged={refreshNow}
                  unreadAnnouncementsCount={unread.announcements}
                />
              )}
            </>
          )}
        </div>
      )}
    </StaffFrame>
  );
}
const element = document.getElementById("root");
if (!element) throw new Error("SHELL_ROOT_MISSING");
const referenceOnly =
  developmentBuild && window.location.hash === "#design-preview";
createRoot(element).render(
  <StrictMode>
    {referenceOnly ? (
      <Suspense fallback={<p role="status">Đang tải giao diện mẫu…</p>}>
        <ReferenceWorkspace />
      </Suspense>
    ) : (
      <UIProvider appearance="reference">
        <ActiveShell />
      </UIProvider>
    )}
  </StrictMode>,
);
