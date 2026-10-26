import {
  lazy,
  Suspense,
  StrictMode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import { Button, UIProvider, StatusMessage } from "@cv/ui";
import { staffClient } from "@cv/api-client/staff";
import "@cv/ui/styles.css";
import { CompanyArea } from "./companies";
import { DesktopAccess } from "./companies/access";
import { CandidateArea } from "./candidates";
import { candidateAdapter } from "./candidate-adapter";

const configuration = __CLIENT_CONFIGURATION__;
const access = new DesktopAccess(configuration);
window.addEventListener("beforeunload", () => {
  access.dispose();
});
window.addEventListener("focus", () => {
  void access.recheck();
});
function companyRoute(): string | null {
  if (!window.location.hash.startsWith("#companies/")) return null;
  try {
    return decodeURIComponent(window.location.hash.slice("#companies/".length));
  } catch {
    return null;
  }
}
function candidateRoute(): string | null {
  if (!window.location.hash.startsWith("#candidates/")) return null;
  try {
    return decodeURIComponent(
      window.location.hash.slice("#candidates/".length),
    );
  } catch {
    return null;
  }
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
    />
  );
}
const DesignPreview = lazy(async () => {
  const module = await import("@cv/ui/preview");
  return { default: module.DesignPreview };
});
const client = staffClient(
  configuration.api_origin,
  configuration.request_timeout_ms,
);

function Shell() {
  const [page, setPage] = useState<
    "overview" | "connection" | "design" | "companies" | "candidates"
  >(() =>
    ["development", "test"].includes(configuration.profile) &&
    window.location.hash === "#design-preview"
      ? "design"
      : window.location.hash.startsWith("#companies")
        ? "companies"
        : window.location.hash.startsWith("#candidates")
          ? "candidates"
          : "overview",
  );
  const [companyId, setCompanyId] = useState<string | null>(companyRoute);
  const [candidateId, setCandidateId] = useState<string | null>(candidateRoute);
  const [state, setState] = useState<
    "idle" | "loading" | "responded" | "error"
  >("idle");
  const [message, setMessage] = useState(
    "Chưa kiểm tra kết nối. Chọn Công ty để đăng nhập.",
  );
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  function select(
    next: "overview" | "connection" | "design" | "companies" | "candidates",
  ) {
    pending.current?.abort();
    pending.current = null;
    setState("idle");
    setMessage("Chưa kiểm tra kết nối. Chọn Công ty để đăng nhập.");
    setPage(next);
    window.location.hash = next === "design" ? "design-preview" : next;
  }
  useEffect(() => {
    const change = () => {
      const hash = window.location.hash;
      if (hash.startsWith("#companies")) {
        setPage("companies");
        setCompanyId(companyRoute());
      } else if (hash.startsWith("#candidates")) {
        setPage("candidates");
        setCandidateId(candidateRoute());
      } else if (hash === "#overview" || hash === "#connection") {
        setPage(hash === "#overview" ? "overview" : "connection");
      }
    };
    window.addEventListener("hashchange", change);
    return () => {
      window.removeEventListener("hashchange", change);
    };
  }, []);
  async function check() {
    if (state === "loading" || pending.current) return;
    const operation = new AbortController();
    pending.current = operation;
    setState("loading");
    setMessage("Đang kiểm tra kết nối…");
    try {
      const result = await client.GET("/live", { signal: operation.signal });
      if (pending.current !== operation || operation.signal.aborted) return;
      if (!result.data?.alive) throw new Error("SERVICE_UNAVAILABLE");
      setState("responded");
      setMessage(
        "Dịch vụ có phản hồi. Chọn Công ty để đăng nhập; kiểm tra này chưa xác nhận quyền truy cập dữ liệu. CV và đánh giá chưa khả dụng.",
      );
    } catch {
      if (pending.current !== operation || operation.signal.aborted) return;
      setState("error");
      setMessage("Không kết nối được dịch vụ. Kiểm tra kết nối và thử lại.");
    } finally {
      if (pending.current === operation) pending.current = null;
    }
  }
  return (
    <div className="desktop-layout">
      <aside className="sidebar">
        <div className="brand">Hồ sơ tuyển dụng</div>
        <nav aria-label="Điều hướng">
          <Button
            appearance={page === "overview" ? "primary" : "subtle"}
            onClick={() => {
              select("overview");
            }}
          >
            Tổng quan
          </Button>
          <Button
            appearance={page === "companies" ? "primary" : "subtle"}
            onClick={() => {
              select("companies");
            }}
          >
            Công ty
          </Button>
          <Button
            appearance={page === "candidates" ? "primary" : "subtle"}
            onClick={() => {
              select("candidates");
            }}
          >
            Ứng viên
          </Button>
          {["development", "test"].includes(configuration.profile) && (
            <Button
              appearance={page === "design" ? "primary" : "subtle"}
              onClick={() => {
                select("design");
              }}
            >
              Xem mẫu thiết kế
            </Button>
          )}
          <Button
            appearance={page === "connection" ? "primary" : "subtle"}
            onClick={() => {
              select("connection");
            }}
          >
            Kết nối
          </Button>
        </nav>
      </aside>
      <main className="workspace">
        <header className="workspace-header">
          <span>
            {configuration.execution_mode === "standalone"
              ? "Không gian cục bộ"
              : "Không gian kết nối"}
          </span>
          <span className="shell-label">
            {page === "design"
              ? "Mẫu thiết kế"
              : page === "companies"
                ? "Quản lý công ty"
                : page === "candidates"
                  ? "Ứng viên và nguồn tuyển dụng"
                  : "Bản khung giao diện"}
          </span>
        </header>
        {page === "companies" ? (
          <CompanyArea
            access={access}
            selectedId={companyId}
            onSelect={(id) => {
              setCompanyId(id);
              window.location.hash = id
                ? `companies/${encodeURIComponent(id)}`
                : "companies";
            }}
          />
        ) : page === "candidates" ? (
          <CandidateSection
            selectedId={candidateId}
            onSelect={(id) => {
              setCandidateId(id);
              window.location.hash = id
                ? `candidates/${encodeURIComponent(id)}`
                : "candidates";
            }}
          />
        ) : page === "design" ? (
          <Suspense
            fallback={
              <StatusMessage state="loading" message="Đang tải mẫu thiết kế…" />
            }
          >
            <DesignPreview surface="desktop" />
          </Suspense>
        ) : (
          <>
            <section className="content-heading">
              <h1>
                {page === "overview"
                  ? "Quản lý hồ sơ tuyển dụng"
                  : "Kết nối dịch vụ"}
              </h1>
              <p>Chuẩn bị không gian làm việc cho đội ngũ tuyển dụng.</p>
            </section>
            <section className="empty-content">
              <h2>
                {page === "overview"
                  ? "Chức năng hồ sơ chưa khả dụng"
                  : "Kiểm tra trước khi làm việc"}
              </h2>
              <p>
                Chọn Công ty để đăng nhập và làm việc. Tải CV và đánh giá ứng
                viên chưa khả dụng.
              </p>
              <Button
                appearance="primary"
                onClick={() => {
                  void check();
                }}
                disabled={state === "loading"}
              >
                Kiểm tra kết nối
              </Button>
              <StatusMessage state={state} message={message} />
            </section>
          </>
        )}
      </main>
    </div>
  );
}

const element = document.getElementById("root");
if (!element) throw new Error("SHELL_ROOT_MISSING");
createRoot(element).render(
  <StrictMode>
    <UIProvider>
      <Shell />
    </UIProvider>
  </StrictMode>,
);
