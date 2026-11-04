"use client";

import { useEffect, useState } from "react";
import { PublicPages } from "./PublicPages";
import { demoReceipt, type Receipt } from "./data";
import "./app.css";
import "./workspace.css";
import "./preset-accessibility.css";
import "./flat-ui.css";
import "./redesign.css";
import "./refinement.css";
import "./details.css";
import "./brand.css";
const routes = ["jobs", "apply", "receipt", "tracking"] as const;
type PublicRoute = (typeof routes)[number];
export default function Website() {
  const valid = (s: string): s is PublicRoute =>
    routes.includes(s as PublicRoute);
  const [route, setRoute] = useState<PublicRoute>(() =>
    valid(location.hash.slice(1))
      ? (location.hash.slice(1) as PublicRoute)
      : "jobs",
  );
  const [receipt, setReceipt] = useState<Receipt>(demoReceipt);
  const [applicationJob, setApplicationJob] = useState<string | null>(
    "frontend",
  );
  const [notice, setNotice] = useState("");
  function navigate(next: string) {
    if (!valid(next)) return;
    setRoute(next);
    location.hash = next;
    requestAnimationFrame(() => {
      const h = document.querySelector<HTMLElement>("main h1");
      h?.setAttribute("tabindex", "-1");
      h?.focus();
      window.scrollTo(0, 0);
    });
  }
  useEffect(() => {
    const fn = () => {
      const next = location.hash.slice(1);
      if (valid(next)) setRoute(next);
    };
    addEventListener("hashchange", fn);
    return () => {
      removeEventListener("hashchange", fn);
    };
  }, []);
  useEffect(() => {
    document.title =
      {
        jobs: "Việc làm",
        apply: "Ứng tuyển",
        receipt: "Biên nhận",
        tracking: "Tra cứu hồ sơ",
      }[route] + " — Website tuyển dụng";
  }, [route]);
  return (
    <div className="new-workspace public-website">
      <a className="skip-link" href="#public-content">
        Đến nội dung chính
      </a>
      <div className="demo-strip">
        <span>Website tuyển dụng · Bản thiết kế với dữ liệu mẫu</span>
        <span>Không tiếp nhận hồ sơ thật</span>
      </div>
      <PublicPages
        route={route}
        navigate={navigate}
        receipt={receipt}
        setReceipt={setReceipt}
        lookupState="reviewing"
        setLookupState={() => {}}
        applicationJob={applicationJob}
        setApplicationJob={setApplicationJob}
        notify={setNotice}
      />
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
