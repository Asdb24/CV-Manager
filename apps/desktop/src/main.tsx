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
  AppShell,
  UIProvider,
  applyDisplayPreferences,
  defaultDisplayPreferences,
  loadDisplayPreferences,
  useDisplayPreferences,
} from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { staffLabels, type StaffRoute } from "@cv/ui/reference/StaffFrame";
import "@cv/ui/styles.css";
import { CompanyArea } from "./companies";
import type { PositionOpenRequest } from "./positions/workspace";
import { CompanyLogin } from "./companies/login";
import { FirstRunSetup } from "./companies/setup";
import { FirstRunModels } from "./companies/first-run-models";
import { modelsAvailable } from "./settings/models";
import { SettingsSection } from "./settings/shell-settings";
import { UpdateNotice } from "./settings/update-panel";
import { updatesAvailable } from "./settings/updates";
import { DesktopAccess } from "./companies/access";
import {
  DEFAULT_PASSWORD_LIMITS,
  PASSWORD_CHANGE_SUCCESS,
  didMandatoryChangeComplete,
  shouldAcceptMandatoryCompletion,
} from "./accounts/password-change";
import { PasswordChangeScreen } from "./accounts/password-change-form";
import { staffLabel } from "./accounts/view";
import { parseCompareTarget, type CompareTarget } from "./compare/model";
import { reviewHash } from "./applications/review-route";
import { useBlindScoring } from "./applications/review/blind-pane";
import "@cv/ui/reference/staff.css";
import "./reference-live.css";
import "./app-shell.css";
import { OverviewDesk } from "./overview";
import { PdfUploads } from "./documents/uploads";
import {
  resolveUnreadRejection,
  useSupportUnread,
} from "./support/unread-poller";
import { staffRoleLabel } from "./format";
import { focusScreenHeading } from "./focus";
import { developmentProfile } from "./refresh";
import { clientConfiguration } from "./client-configuration";
import { buildNavGroups } from "./nav-groups";
import {
  buildBreadcrumbTrail,
  loadSidebarCollapsed,
  resolveEffectiveSidebarCollapsed,
  saveSidebarCollapsed,
} from "./shell-preferences";
import {
  CandidateSection,
  RouteHeading,
  SecondaryRouteContent,
} from "./shell-workspace-routes";
import { ReportRepository } from "@cv/api-client/report";
import { clearScreenMemory } from "./screen-memory";
import { useQuickSearch } from "./use-quick-search";
import { useShellAccess } from "./use-shell-access";
import { UnsavedDraftProvider, useGuardedRoute } from "./unsaved-guard";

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
  reviewRunId: string | null;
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
  const decodePart = (part: string | undefined): string | null => {
    if (!part) return null;
    try {
      const value = decodeURIComponent(part);
      return value === "" ? null : value;
    } catch {
      /* Invalid deep link stays on the list. */
      return null;
    }
  };
  const id = decodePart(encoded);
  const candidateId = named === "candidates" || named === "profile" ? id : null;
  const applicationId = named === "review" ? id : null;
  return {
    // A selected candidate is the profile view, however the link spelled it.
    page: named === "candidates" && candidateId ? "profile" : named,
    companyId: named === "companies" || named === "positions" ? id : null,
    candidateId,
    applicationId,
    reviewRunId: named === "review" && applicationId ? decodePart(rest) : null,
    compare:
      named === "compare"
        ? parseCompareTarget(encoded, rest)
        : { positionId: null, applicationIds: [] },
    runId: named === "screening" ? id : null,
    supportThreadId: named === "support" ? id : null,
  };
}
function companyHash(page: "companies" | "positions", id: string | null) {
  return id ? `${page}/${encodeURIComponent(id)}` : page;
}
function candidateHash(id: string | null) {
  return id ? `candidates/${encodeURIComponent(id)}` : "candidates";
}
/** After the next paint, when the new screen's heading is there. */
function focusHeading() {
  requestAnimationFrame(focusScreenHeading);
}
function ActiveShell() {
  useSyncExternalStore(access.subscribe, access.snapshot);
  return (
    <PdfUploads
      session={access.session}
      progressIntervalMs={configuration.company_ui.session_recheck_ms}
    >
      <UnsavedDraftProvider>
        <Shell />
      </UnsavedDraftProvider>
    </PdfUploads>
  );
}
function Shell() {
  const snapshot = useSyncExternalStore(access.subscribe, access.snapshot);
  const { resolvedTheme, updatePreferences } = useDisplayPreferences();
  const blindOn = useBlindScoring();
  const {
    route: navigation,
    open: openRoute,
    replace: replaceRoute,
  } = useGuardedRoute(parseRoute);
  const [positionRequest, setPositionRequest] =
    useState<PositionOpenRequest | null>(null);
  const clearPositionRequest = useCallback(() => {
    setPositionRequest(null);
  }, []);
  // A request nobody took is dropped once the user goes somewhere else.
  useEffect(() => {
    setPositionRequest((request) =>
      request !== null &&
      navigation.page === "positions" &&
      navigation.companyId === request.companyId
        ? request
        : null,
    );
  }, [navigation]);
  const [passwordChangedNotice, setPasswordChangedNotice] = useState("");
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [firstRunModels, setFirstRunModels] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    loadSidebarCollapsed(),
  );
  const [reviewSidebarOverride, setReviewSidebarOverride] = useState<
    boolean | null
  >(null);
  const [unassessedCount, setUnassessedCount] = useState(0);

  useEffect(() => {
    void access.initialize();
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
  const isReviewDetail = page === "review" && Boolean(navigation.applicationId);

  useEffect(() => {
    setReviewSidebarOverride(null);
  }, [isReviewDetail]);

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
      clearScreenMemory();
      setPasswordChangedNotice("");
      setPasswordDialogOpen(false);
      setUnassessedCount(0);
    }
    if (previousSession.current && !sessionId) {
      setFirstRunModels(false);
      replaceRoute("");
    }
    previousSession.current = sessionId;
  }, [sessionId, replaceRoute]);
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
      go("overview", focusHeading);
    }
  }, [sessionId, passwordChangeRequired]);
  useEffect(() => {
    if (page !== "settings") setPasswordDialogOpen(false);
  }, [page]);

  function go(route: string, then?: () => void) {
    openRoute(route, () => {
      setFirstRunModels(false);
      then?.();
    });
  }
  function navigate(next: StaffRoute) {
    if (passwordChangeRequired) return;
    go(next, focusHeading);
  }
  function selectCompany(id: string | null) {
    go(
      companyHash(
        navigation.page === "positions" ? "positions" : "companies",
        id,
      ),
    );
  }
  function openPosition(companyId: string, positionId: string) {
    go(companyHash("positions", companyId), () => {
      setPositionRequest({ companyId, positionId });
      focusHeading();
    });
  }
  function openReview(applicationId: string, runId: string | null = null) {
    go(reviewHash(applicationId, runId), focusHeading);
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
      replaceRoute(hash);
      return;
    }
    go(hash);
  }

  const handleToggleSidebarCollapse = useCallback(() => {
    if (isReviewDetail) {
      setReviewSidebarOverride((prev) => !(prev ?? true));
      return;
    }
    setSidebarCollapsed((prev) => {
      const next = !prev;
      saveSidebarCollapsed(next);
      return next;
    });
  }, [isReviewDetail]);

  const {
    searchHits,
    searchLoading,
    searchFailed,
    handleOpenSearch,
    handleSearchTermChange,
    clearSearch,
  } = useQuickSearch({
    access,
    sessionId,
    passwordChangeRequired,
    blindOn,
    navigation: {
      openCandidate: (candidateId) => {
        go(candidateHash(candidateId), focusHeading);
      },
      openPosition,
      openCompany: (companyId) => {
        go(companyHash("companies", companyId), focusHeading);
      },
      openReview: (applicationId) => {
        go(reviewHash(applicationId), focusHeading);
      },
    },
  });

  const { authorityKey, activeShellAccess, refreshShellAccess, recheckAccess } =
    useShellAccess(access, snapshot, passwordChangeRequired);

  // The overview reports its own count; every other screen reads it when it opens, so the
  // badge is there after a reload and follows the assessments just saved.
  useEffect(() => {
    const session = access.session;
    if (!session || !authorityKey || page === "overview") return;
    const controller = new AbortController();
    void new ReportRepository(session)
      .summary({ companyId: null, positionId: null }, controller.signal)
      .then(
        (summary) => {
          if (!controller.signal.aborted)
            setUnassessedCount(summary.assessments.not_assessed);
        },
        () => {
          // The badge is a hint: keep the last known count.
        },
      );
    return () => {
      controller.abort();
    };
  }, [access, authorityKey, page, navigation.applicationId]);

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
  const navGroups = useMemo(
    () =>
      buildNavGroups(activeShellAccess.value?.permissions ?? null, {
        unassessedCount,
        unreadSupportMessages: unread.messages,
        unreadAnnouncements: unread.announcements,
      }),
    [
      activeShellAccess.value?.permissions,
      unassessedCount,
      unread.messages,
      unread.announcements,
    ],
  );
  const breadcrumbTrail = useMemo(
    () =>
      buildBreadcrumbTrail({
        page,
        hasReviewDetail: isReviewDetail,
        hasCandidateDetail:
          page === "profile" && Boolean(navigation.candidateId),
        hasScreeningRun: page === "screening" && Boolean(navigation.runId),
        labels: staffLabels,
      }),
    [page, isReviewDetail, navigation.candidateId, navigation.runId],
  );
  const effectiveSidebarCollapsed = resolveEffectiveSidebarCollapsed(
    sidebarCollapsed,
    isReviewDetail,
    reviewSidebarOverride,
  );
  const mandatorySessionId = sessionId ?? null;
  const showFirstRunModels =
    firstRunModels &&
    snapshot.identity?.role === "admin" &&
    !passwordChangeRequired;
  const role = snapshot.identity ? staffRoleLabel(snapshot.identity.role) : "";
  // A message here is an outage: the access layer keeps rechecking on schedule.
  // Only a signed-in screen's message is an outage; setup and sign-in messages are answers.
  const connectionLost = snapshot.state === "active" && !!snapshot.message;
  const connection = connectionLost
    ? "Mất kết nối tạm thời, đang thử lại"
    : configuration.execution_mode === "standalone"
      ? "Dữ liệu lưu trên máy này"
      : "Dữ liệu lưu trên máy chủ của đơn vị";
  return (
    <AppShell
      route={page}
      breadcrumbTrail={breadcrumbTrail}
      collapsed={effectiveSidebarCollapsed}
      onToggleCollapse={handleToggleSidebarCollapse}
      theme={resolvedTheme}
      onToggleTheme={() => {
        updatePreferences({
          theme: resolvedTheme === "dark" ? "light" : "dark",
        });
      }}
      onNavigate={navigate}
      onLogout={() => {
        void access.logout();
      }}
      account={
        snapshot.identity && !passwordChangeRequired
          ? staffLabel(snapshot.identity)
          : null
      }
      statusLabel={
        snapshot.identity && passwordChangeRequired
          ? `Đổi mật khẩu cho ${staffLabel(snapshot.identity)}`
          : snapshot.state === "setup"
            ? "Thiết lập lần đầu"
            : undefined
      }
      role={role}
      connection={connection}
      connectionLost={connectionLost}
      notice={
        developmentBuild
          ? "Bản chạy thử · dữ liệu giả định"
          : // Every configuration is synthetic-only (settings.py), the installed copy too.
            "Bản thử: chỉ nhập dữ liệu giả"
      }
      navGroups={navGroups}
      searchHits={searchHits}
      searchLoading={searchLoading}
      searchFailed={searchFailed}
      onSearchTermChange={handleSearchTermChange}
      onOpenSearch={handleOpenSearch}
      onCloseSearch={clearSearch}
      hasOwnMain={Boolean(passwordChangeRequired && access.session)}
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
            go("overview", focusHeading);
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
            <div
              data-cv-screen=""
              role="status"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-success/45 bg-success-soft px-4 py-2.5 text-sm font-medium text-success"
            >
              <p className="m-0">{passwordChangedNotice}</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPasswordChangedNotice("");
                }}
              >
                Đóng
              </Button>
            </div>
          )}
          {/* The settings screen has the same choices in its own panel. */}
          {page !== "settings" &&
            configuration.profile === "standalone" &&
            updatesAvailable() && <UpdateNotice />}
          {page === "companies" && (
            <CompanyArea
              access={access}
              showIdentity={false}
              selectedId={navigation.companyId}
              onSelect={selectCompany}
              onOpenPosition={openPosition}
            />
          )}
          {(page === "candidates" || page === "profile") && (
            <CandidateSection
              access={access}
              selectedId={navigation.candidateId}
              onSelect={selectCandidate}
            />
          )}
          {page === "positions" && (
            <>
              <RouteHeading
                route={page}
                description="Chọn công ty để đọc và quản lý vị trí, mô tả công việc và bộ tiêu chí."
              />
              <CompanyArea
                access={access}
                showIdentity={false}
                presentation="positions"
                positionRequest={positionRequest}
                onPositionRequestTaken={clearPositionRequest}
                selectedId={navigation.companyId}
                onSelect={selectCompany}
                onOpenPosition={openPosition}
              />
            </>
          )}
          {page === "overview" &&
            (showFirstRunModels ? (
              <FirstRunModels
                onContinue={() => {
                  setFirstRunModels(false);
                  focusHeading();
                }}
              />
            ) : (
              <OverviewDesk
                session={access.session}
                permissions={activeShellAccess.value?.permissions ?? []}
                navigate={navigate}
                openReview={(applicationId) => {
                  go(reviewHash(applicationId));
                }}
                openPosition={openPosition}
                openCompany={(companyId) => {
                  go(companyHash("positions", companyId), focusHeading);
                }}
                onSummaryLoaded={setUnassessedCount}
              />
            ))}
          {page === "settings" && (
            <SettingsSection
              access={access}
              configuration={configuration}
              snapshot={snapshot}
              shellAccessValue={activeShellAccess.value}
              role={role}
              sessionId={sessionId}
              passwordDialogOpen={passwordDialogOpen}
              onOpenPasswordDialog={() => {
                setPasswordDialogOpen(true);
              }}
              onClosePasswordDialog={() => {
                setPasswordDialogOpen(false);
              }}
              onPasswordChanged={() => {
                setPasswordDialogOpen(false);
                setPasswordChangedNotice(PASSWORD_CHANGE_SUCCESS);
              }}
            />
          )}
          <SecondaryRouteContent
            page={page}
            access={access}
            configuration={configuration}
            snapshot={snapshot}
            activeShellAccess={activeShellAccess}
            applicationId={navigation.applicationId}
            reviewRunId={navigation.reviewRunId}
            runId={navigation.runId}
            compare={navigation.compare}
            supportThreadId={navigation.supportThreadId}
            unreadAnnouncementsCount={unread.announcements}
            livePollTick={livePollTick}
            navigate={navigate}
            openReview={openReview}
            onOpenPosition={openPosition}
            onSelectSupportThread={selectSupportThread}
            onAccessRecheck={recheckAccess}
            onUnreadChanged={refreshNow}
          />
        </div>
      )}
    </AppShell>
  );
}
// Apply saved display preferences before first paint so dark mode never flashes light.
applyDisplayPreferences(
  loadDisplayPreferences(undefined, defaultDisplayPreferences("reference")),
);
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
