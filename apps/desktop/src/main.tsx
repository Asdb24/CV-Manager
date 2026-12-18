import {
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
import { DefaultPoliciesPanel } from "./companies/default-policies";
import { ModelsPanel } from "./settings/models-panel";
import { modelsAvailable } from "./settings/models";
import { BackupPanel } from "./settings/backup-panel";
import { backupAvailable } from "./settings/backup";
import { DesktopAccess } from "./companies/access";
import { CandidateArea } from "./candidates";
import { candidateAdapter } from "./candidate-adapter";
import { StaffAccounts } from "./accounts";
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
  const page = snapshot.identity
    ? navigation.page === "login"
      ? "overview"
      : navigation.page
    : "login";
  useEffect(() => {
    document.title = `${staffLabels[page]} — Hồ sơ tuyển dụng`;
  }, [page]);
  // Clear the deep link when a session ends, so the next account does not
  // open the previous account's record.
  const sessionId = snapshot.identity?.session_id;
  const previousSession = useRef(sessionId);
  useEffect(() => {
    if (previousSession.current && !sessionId) {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
      setNavigation(readRoute());
    }
    previousSession.current = sessionId;
  }, [sessionId]);
  function go(hash: string) {
    if (window.location.hash !== `#${hash}`) window.location.hash = hash;
    setNavigation(parseRoute(hash));
  }
  function navigate(next: StaffRoute) {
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
      account={snapshot.identity ? staffLabel(snapshot.identity) : null}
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
      logout={() => {
        void access.logout();
      }}
    >
      {page === "login" ? (
        snapshot.state === "setup" ? (
          <FirstRunSetup access={access} snapshot={snapshot} />
        ) : (
          <CompanyLogin access={access} snapshot={snapshot} />
        )
      ) : (
        <div key={snapshot.identity?.session_id} className="live-content">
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
          {page === "overview" && (
            <OverviewDesk
              session={access.session}
              navigate={navigate}
              account={snapshot.identity ? staffLabel(snapshot.identity) : ""}
              role={role}
              connection={connection}
            />
          )}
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
              </section>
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
