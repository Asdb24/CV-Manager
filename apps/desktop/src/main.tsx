import {
  StrictMode,
  Suspense,
  lazy,
  useEffect,
  useMemo,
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
import { DesktopAccess } from "./companies/access";
import { CandidateArea } from "./candidates";
import { candidateAdapter } from "./candidate-adapter";
import { StaffAccounts } from "./accounts";
import {
  UnavailableReview,
  UnavailableComparison,
  UnavailableReports,
} from "./unavailable-views";
import "@cv/ui/reference/staff.css";
import "./reference-live.css";

const configuration = __CLIENT_CONFIGURATION__;
const access = new DesktopAccess(configuration);
const ReferenceWorkspace = lazy(() => import("@cv/ui/reference/Workspace"));
window.addEventListener("beforeunload", () => {
  access.dispose();
});
window.addEventListener("focus", () => {
  void access.recheck();
});

type Navigation = {
  page: StaffRoute;
  companyId: string | null;
  candidateId: string | null;
};
function readRoute(): Navigation {
  const [name, encoded] = window.location.hash.slice(1).split("/");
  const page: StaffRoute =
    name && name in staffLabels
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
  return {
    page,
    companyId: page === "companies" || page === "positions" ? id : null,
    candidateId: page === "candidates" || page === "profile" ? id : null,
  };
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
  function navigate(next: StaffRoute) {
    setNavigation((current) => ({ ...current, page: next }));
    window.location.hash = next;
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>("main h1")?.focus(),
    );
  }
  function selectCompany(id: string | null) {
    setNavigation((current) => ({
      ...current,
      page: current.page === "positions" ? "positions" : "companies",
      companyId: id,
    }));
    const route = navigation.page === "positions" ? "positions" : "companies";
    window.location.hash = id ? `${route}/${encodeURIComponent(id)}` : route;
  }
  function selectCandidate(id: string | null) {
    setNavigation((current) => ({
      ...current,
      page: id ? "profile" : "candidates",
      candidateId: id,
    }));
    window.location.hash = id
      ? `candidates/${encodeURIComponent(id)}`
      : "candidates";
  }
  const role =
    snapshot.identity?.role === "admin"
      ? "Quản trị viên"
      : "Nhân viên tuyển dụng";
  const connection = snapshot.message
    ? "Cần kiểm tra phiên"
    : configuration.execution_mode === "standalone"
      ? "Không gian cục bộ"
      : "Không gian máy chủ";
  return (
    <StaffFrame
      route={page}
      navigate={navigate}
      account={snapshot.identity?.login_name ?? null}
      role={role}
      connection={connection}
      notice="Không gian phát triển · Quyền truy cập theo phiên đã xác thực"
      logout={() => {
        void access.logout();
      }}
    >
      {page === "login" ? (
        <CompanyLogin access={access} snapshot={snapshot} />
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
            <>
              <Heading
                route={page}
                description="Xem hồ sơ ứng viên và tiếp tục công việc trong phạm vi được cấp quyền."
              />
              <section className="work-priority">
                <div className="priority-lead">
                  <span className="priority-label">Đánh giá hồ sơ</span>
                  <h2>Chưa có bản đánh giá</h2>
                  <p>Chức năng đánh giá chưa khả dụng. Điểm chưa xác định.</p>
                  <Button
                    onClick={() => {
                      navigate("candidates");
                    }}
                  >
                    Mở danh sách hồ sơ
                  </Button>
                </div>
                <div className="priority-context">
                  <div>
                    <span>Hồ sơ được giao cho bạn</span>
                    <strong>—</strong>
                  </div>
                  <div>
                    <span>Hồ sơ chưa phân công</span>
                    <strong>—</strong>
                  </div>
                  <p>
                    Chưa có dữ liệu phân công. Không tính tổng từ một trang danh
                    sách.
                  </p>
                </div>
              </section>
              <section className="overview-content">
                <div>
                  <div className="section-head">
                    <h2>Hồ sơ bạn đang xử lý</h2>
                    <Button
                      variant="link"
                      onClick={() => {
                        navigate("candidates");
                      }}
                    >
                      Xem danh sách ứng viên
                    </Button>
                  </div>
                  <div
                    className="new-table-wrap"
                    role="region"
                    aria-label="Hồ sơ bạn đang xử lý, cuộn ngang khi cần"
                    tabIndex={0}
                  >
                    <table className="new-table table-compact">
                      <caption className="sr-only">
                        Hồ sơ theo người phụ trách chưa khả dụng
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Ứng viên</th>
                          <th scope="col">Vị trí ứng tuyển</th>
                          <th scope="col">Trạng thái</th>
                          <th scope="col">
                            <span className="sr-only">Mở hồ sơ</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td colSpan={4}>
                            Danh sách theo người phụ trách chưa khả dụng. Mở
                            danh sách ứng viên để xem hồ sơ được cấp quyền trong
                            cơ quan hiện tại.
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            </>
          )}
          {page === "settings" && (
            <>
              <Heading
                route={page}
                description="Xem không gian và quyền hiện tại của phiên làm việc."
              />
              <section className="settings-form paper-panel">
                <h2>Phiên làm việc</h2>
                <dl>
                  <dt>Tài khoản</dt>
                  <dd>{snapshot.identity?.login_name}</dd>
                  <dt>Vai trò</dt>
                  <dd>{role}</dd>
                  <dt>Không gian</dt>
                  <dd>{connection}</dd>
                </dl>
                <p>
                  Vai trò do máy chủ xác nhận. Không thể tự đổi vai trò hoặc cấp
                  quyền ngoại tuyến tại đây.
                </p>
                <Button
                  onClick={() => {
                    void access.recheck();
                  }}
                >
                  Kiểm tra lại phiên
                </Button>
                {snapshot.message && <p role="status">{snapshot.message}</p>}
              </section>
              {access.session && (
                <StaffAccounts
                  session={access.session}
                  blocked={!!snapshot.message}
                  recheckMs={configuration.company_ui.session_recheck_ms}
                />
              )}
            </>
          )}
          {page === "review" && (
            <>
              <Heading
                route={page}
                description="Đọc bằng chứng và xem bản đánh giá của hồ sơ được chọn."
              />
              <UnavailableReview />
            </>
          )}
          {page === "compare" && (
            <>
              <Heading
                route={page}
                description="Đối chiếu hồ sơ theo cùng vị trí và bộ tiêu chí."
              />
              <UnavailableComparison
                openCandidates={() => {
                  navigate("candidates");
                }}
              />
            </>
          )}
          {page === "reports" && (
            <>
              <Heading
                route={page}
                description="Xuất báo cáo trong phạm vi được cấp quyền."
              />
              <UnavailableReports />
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
  ["development", "test"].includes(configuration.profile) &&
  window.location.hash === "#design-preview";
createRoot(element).render(
  <StrictMode>
    {referenceOnly ? (
      <Suspense fallback={<p role="status">Đang tải giao diện mẫu…</p>}>
        <ReferenceWorkspace />
      </Suspense>
    ) : (
      <UIProvider appearance="reference">
        <Shell />
      </UIProvider>
    )}
  </StrictMode>,
);
