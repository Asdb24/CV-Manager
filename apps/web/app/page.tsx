"use client";

import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@cv/ui/reference/BrandAssets";
import { IconArrowUpRight } from "@tabler/icons-react";
import { PublicViews, type PublicRoute } from "./PublicViews";
import { skipToContent } from "@cv/ui/reference/skip-to-content";
const routes: PublicRoute[] = ["jobs", "apply", "receipt", "tracking"];
const routeTitles: Record<PublicRoute, string> = {
  jobs: "Tìm việc làm",
  apply: "Gửi hồ sơ",
  receipt: "Biên nhận",
  tracking: "Tra cứu hồ sơ",
};

export default function PublicShell() {
  const [route, setRoute] = useState<PublicRoute>("jobs");
  useEffect(() => {
    document.title = `${routeTitles[route]} · Hồ sơ tuyển dụng`;
  }, [route]);
  useEffect(() => {
    const read = () => {
      const next = window.location.hash.slice(1);
      if (routes.includes(next as PublicRoute)) setRoute(next as PublicRoute);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => {
      window.removeEventListener("hashchange", read);
    };
  }, []);
  function navigate(next: PublicRoute) {
    setRoute(next);
    window.location.hash = next;
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>("main h1")?.focus();
      window.scrollTo(0, 0);
    });
  }
  const [state, setState] = useState<
    "idle" | "loading" | "responded" | "error"
  >("idle");
  const [message, setMessage] = useState(
    "Danh sách vị trí và biểu mẫu ứng tuyển chưa khả dụng.",
  );
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  async function check() {
    if (state === "loading" || pending.current) return;
    const operation = new AbortController();
    pending.current = operation;
    setState("loading");
    setMessage("Đang kiểm tra kết nối…");
    try {
      const timeout = Number(process.env["NEXT_PUBLIC_REQUEST_TIMEOUT_MS"]);
      if (!Number.isSafeInteger(timeout) || timeout <= 0)
        throw new Error("CONFIGURATION_INVALID");
      const response = await fetch("/api/status", {
        signal: AbortSignal.any([
          operation.signal,
          AbortSignal.timeout(timeout),
        ]),
        credentials: "omit",
        redirect: "error",
      });
      if (operation.signal.aborted || pending.current !== operation) return;
      if (!response.ok) throw new Error("PUBLIC_SERVICE_UNAVAILABLE");
      setState("responded");
      setMessage("Dịch vụ có phản hồi. Tra cứu và ứng tuyển chưa khả dụng.");
    } catch {
      if (operation.signal.aborted || pending.current !== operation) return;
      setState("error");
      setMessage("Không kết nối được dịch vụ. Vui lòng thử lại sau.");
    } finally {
      if (pending.current === operation) pending.current = null;
    }
  }
  return (
    <div className="new-workspace public-website">
      <a className="skip-link" href="#public-content" onClick={skipToContent}>
        Đến nội dung chính
      </a>
      <div className="demo-strip">
        <span>Website tuyển dụng</span>
        <span>Chưa tiếp nhận hồ sơ</span>
      </div>
      <main className="careers-main">
        <nav className="careers-nav" aria-label="Website ứng tuyển">
          <button
            className="careers-brand"
            onClick={() => {
              navigate("jobs");
            }}
          >
            <BrandMark size={38} />
            <span>
              Hồ sơ<span>Cơ hội nghề nghiệp</span>
            </span>
          </button>
          <div className="careers-nav-links">
            <button
              aria-current={route === "jobs" ? "page" : undefined}
              onClick={() => {
                navigate("jobs");
              }}
            >
              Tìm việc làm
            </button>
            <button
              aria-current={route === "tracking" ? "page" : undefined}
              onClick={() => {
                navigate("tracking");
              }}
            >
              Tra cứu hồ sơ <IconArrowUpRight size={16} aria-hidden="true" />
            </button>
          </div>
        </nav>
        <div id="public-content" tabIndex={-1}>
          <PublicViews
            route={route}
            navigate={navigate}
            check={() => {
              void check();
            }}
            loading={state === "loading"}
            message={message}
            error={state === "error"}
          />
        </div>
        <footer className="careers-footer">
          <span>Hồ sơ / Tuyển dụng</span>
          <p>Trang này chưa nhận thông tin liên hệ hoặc CV.</p>
        </footer>
      </main>
    </div>
  );
}
