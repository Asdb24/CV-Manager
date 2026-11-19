"use client";

import { useState, type SubmitEvent } from "react";
import {
  IconArrowUpRight,
  IconArrowLeft,
  IconArrowDown,
  IconArrowRight,
  IconMapPin,
  IconSearch,
  IconFileText,
  IconCheck,
  IconDownload,
  IconKey,
  IconClock,
  IconX,
} from "@tabler/icons-react";
import { Button } from "./components/ui/button";
import { BrandMark } from "./BrandAssets";
import { jobs, type Receipt } from "./data";
type Route =
  | "review"
  | "inbox"
  | "approvals"
  | "batch"
  | "jobs"
  | "apply"
  | "receipt"
  | "tracking"
  | "concepts";
type Props = {
  route: "jobs" | "apply" | "receipt" | "tracking";
  navigate: (r: Route) => void;
  receipt: Receipt;
  setReceipt: (r: Receipt) => void;
  lookupState: string;
  setLookupState: (s: string) => void;
  applicationJob: string | null;
  setApplicationJob: (s: string | null) => void;
  notify: (s: string) => void;
};
const searchText = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("vi")
    .replace(/đ/g, "d");
export function PublicPages(p: Props) {
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("all");
  const [selected, setSelected] = useState(
    () => jobs.find((j) => j.id === p.applicationJob) ?? jobs[0],
  );
  const [result, setResult] = useState(false);
  const [error, setError] = useState("");
  const [fileName, setFileName] = useState("");
  const filtered = jobs.filter(
    (j) =>
      searchText(j.title + " " + j.tools).includes(searchText(query)) &&
      (city === "all" || j.location === city),
  );
  const appliedJob = jobs.find((j) => j.id === p.applicationJob);
  const currentJob =
    filtered.find((j) => j.id === selected.id) ?? filtered[0] ?? selected;
  function startApplication() {
    p.setApplicationJob(currentJob.id);
    p.navigate("apply");
  }
  function apply(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const name = d.get("name");
    p.setReceipt({
      id: "BN-MAU-0029",
      key: "khoa-minh-hoa-0029",
      name: typeof name === "string" ? name : "",
      role: appliedJob?.title ?? "Hồ sơ tự do",
    });
    p.navigate("receipt");
  }
  function lookup(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const ok = d.get("code") === p.receipt.id && d.get("key") === p.receipt.key;
    setResult(ok);
    setError(ok ? "" : "Mã hoặc khóa chưa đúng. Kiểm tra lại biên nhận mẫu.");
  }
  function download() {
    const u = URL.createObjectURL(
      new Blob(
        [
          `BIÊN NHẬN MẪU - KHÔNG CÓ GIÁ TRỊ XÁC NHẬN\n${p.receipt.id}\n${p.receipt.key}`,
        ],
        { type: "text/plain;charset=utf-8" },
      ),
    );
    const a = document.createElement("a");
    a.href = u;
    a.download = "bien-nhan-mau.txt";
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(u);
    }, 1000);
  }
  return (
    <main id="public-content" className="careers-main">
      <nav className="careers-nav" aria-label="Website ứng tuyển">
        {/* ai-design-check-ignore-next-line use-shared-components -- the brand mark is a home link, not a Button variant */}
        <button
          className="careers-brand"
          onClick={() => {
            p.navigate("jobs");
          }}
        >
          <BrandMark size={38} />
          <span>
            Hồ sơ<span>Cơ hội nghề nghiệp</span>
          </span>
        </button>
        <div className="careers-nav-links">
          {/* ai-design-check-ignore-next-line use-shared-components -- a navigation item with an icon and the current-page state, styled by the shared navigation */}
          <button
            aria-current={p.route === "jobs" ? "page" : undefined}
            onClick={() => {
              p.navigate("jobs");
            }}
          >
            Tìm việc làm
          </button>
          {/* ai-design-check-ignore-next-line use-shared-components -- a navigation item with an icon and the current-page state, styled by the shared navigation */}
          <button
            aria-current={p.route === "tracking" ? "page" : undefined}
            onClick={() => {
              p.navigate("tracking");
            }}
          >
            Tra cứu hồ sơ <IconArrowUpRight size={16} aria-hidden="true" />
          </button>
        </div>
      </nav>
      {p.route === "jobs" && (
        <>
          <header className="careers-hero">
            <div className="hero-title-group">
              <p className="careers-context">Kỹ thuật · Chất lượng phần mềm</p>
              <h1>
                Việc làm React,
                <br />
                <span>Python và kiểm thử.</span>
              </h1>
              <p>
                Đọc yêu cầu của từng vị trí trước khi gửi CV. Bạn không cần tạo
                tài khoản.
              </p>
              <a className="browse-link" href="#open-positions">
                Xem vị trí tuyển dụng{" "}
                <IconArrowDown size={18} aria-hidden="true" />
              </a>
            </div>
            <aside
              className="application-guide"
              aria-label="Hướng dẫn ứng tuyển"
            >
              <span className="guide-icon">
                <IconFileText size={26} aria-hidden="true" />
              </span>
              <h2>
                Chuẩn bị một CV
                <br />
                có nội dung văn bản.
              </h2>
              <p>
                Chọn tệp PDF, điền thông tin liên hệ và xác nhận mục đích sử
                dụng hồ sơ.
              </p>
              <div className="guide-receipt">
                <IconKey size={20} aria-hidden="true" />
                <p>Sau khi nộp, lưu mã và khóa tra cứu để theo dõi hồ sơ.</p>
              </div>
            </aside>
          </header>
          <section
            id="open-positions"
            className="open-positions"
            aria-labelledby="open-heading"
          >
            <div className="catalog-heading">
              <h2 id="open-heading">Vị trí tuyển dụng</h2>
              <span>{jobs.length} vị trí minh họa</span>
            </div>
            <div className="careers-filters">
              <label className="search-control">
                <IconSearch size={20} aria-hidden="true" />
                <span className="sr-only">Tìm theo chức danh hoặc kỹ năng</span>
                {/* ai-design-check-ignore-next-line use-shared-components -- the search control frames this bare field and its clear button; the shared Input would add a second frame */}
                <input
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                  }}
                  placeholder="Ví dụ: React, Python, QA"
                />
                {query && (
                  // ai-design-check-ignore-next-line use-shared-components -- an icon-only clear control drawn inside the search field
                  <button
                    aria-label="Xóa từ khóa"
                    onClick={() => {
                      setQuery("");
                    }}
                  >
                    <IconX size={18} />
                  </button>
                )}
              </label>
              <label className="city-filter" htmlFor="job-city">
                <span>Địa điểm</span>
                {/* ai-design-check-ignore-next-line use-shared-components -- a native select keeps the platform list, keyboard and form behaviour; the shared Select is a popover listbox */}
                <select
                  id="job-city"
                  aria-label="Địa điểm"
                  value={city}
                  onChange={(e) => {
                    setCity(e.target.value);
                  }}
                >
                  <option value="all">Tất cả địa điểm</option>
                  <option>TP. Hồ Chí Minh</option>
                  <option>Hà Nội</option>
                </select>
              </label>
            </div>
            <div className="careers-catalog">
              <div>
                <div className="position-list" aria-label="Danh sách vị trí">
                  {filtered.map((j) => (
                    // ai-design-check-ignore-next-line use-shared-components -- a full-width row with a title and meta lines, not a Button variant
                    <button
                      className={
                        "position-row " +
                        (currentJob.id === j.id ? "is-current" : "")
                      }
                      aria-pressed={currentJob.id === j.id}
                      key={j.id}
                      onClick={() => {
                        setSelected(j);
                      }}
                    >
                      <span className="position-index" aria-hidden="true">
                        {String(jobs.indexOf(j) + 1).padStart(2, "0")}
                      </span>
                      <span className="position-row-body">
                        <small>{j.team}</small>
                        <strong>{j.title}</strong>
                        <span>
                          {j.location} · {j.mode}
                        </span>
                        <small>{j.tools}</small>
                        {currentJob.id === j.id && (
                          <span className="current-position">
                            <IconCheck size={15} aria-hidden="true" />
                            Đang xem
                          </span>
                        )}
                      </span>
                      <IconArrowUpRight size={22} aria-hidden="true" />
                    </button>
                  ))}
                  {!filtered.length && (
                    <div className="catalog-empty" role="status">
                      <IconSearch size={26} aria-hidden="true" />
                      <h3>Chưa có vị trí khớp bộ lọc</h3>
                      <p>Thử một kỹ năng khác hoặc chọn tất cả địa điểm.</p>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setQuery("");
                          setCity("all");
                        }}
                      >
                        Xóa bộ lọc
                      </Button>
                    </div>
                  )}
                </div>
                <div className="general-application">
                  <h3>Ứng tuyển không chọn vị trí</h3>
                  <p>
                    Dùng biểu mẫu hồ sơ tự do nếu CV của bạn không gắn với một
                    trong ba vị trí trên.
                  </p>
                  <Button
                    variant="link"
                    onClick={() => {
                      p.setApplicationJob(null);
                      p.navigate("apply");
                    }}
                  >
                    Ứng tuyển tự do{" "}
                    <IconArrowRight size={18} aria-hidden="true" />
                  </Button>
                </div>
              </div>
              <article
                className="position-description"
                aria-label={"Mô tả vị trí " + currentJob.title}
              >
                <header>
                  <p className="position-team">
                    {currentJob.team} / {currentJob.type}
                  </p>
                  <h2>{currentJob.title}</h2>
                  <p className="location-line">
                    <IconMapPin size={17} aria-hidden="true" />
                    {currentJob.location}
                    <span>{currentJob.mode}</span>
                  </p>
                </header>
                <p className="position-intro">{currentJob.intro}</p>
                <section>
                  <h3>Công việc phụ trách</h3>
                  <ul>
                    {currentJob.tasks.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </section>
                <section>
                  <h3>Kinh nghiệm cần có</h3>
                  <ul>
                    {currentJob.needs.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </section>
                <footer>
                  <Button onClick={startApplication}>
                    Ứng tuyển vị trí này{" "}
                    <IconArrowUpRight size={18} aria-hidden="true" />
                  </Button>
                  <p>CV PDF · Không cần tài khoản</p>
                </footer>
              </article>
            </div>
          </section>
        </>
      )}
      {p.route === "apply" && (
        <>
          {/* ai-design-check-ignore-next-line use-shared-components -- a text back link with an arrow, not a Button variant */}
          <button
            className="back-to-jobs"
            onClick={() => {
              p.navigate("jobs");
            }}
          >
            <IconArrowLeft size={17} aria-hidden="true" />
            Về danh sách việc làm
          </button>
          <header className="process-heading">
            <p>Ứng tuyển / {appliedJob ? "Theo vị trí" : "Hồ sơ tự do"}</p>
            <h1>Gửi hồ sơ ứng tuyển.</h1>
          </header>
          <div className="application-layout">
            <aside className="application-context">
              <IconFileText size={26} aria-hidden="true" />
              <h2>{appliedJob?.title ?? "Hồ sơ tự do"}</h2>
              {appliedJob && (
                <p>
                  {appliedJob.location} · {appliedJob.type}
                </p>
              )}
              <h3>Trước khi gửi</h3>
              <p>Chuẩn bị CV PDF có lớp văn bản và email bạn đang sử dụng.</p>
              <h3>Sau khi gửi</h3>
              <p>
                Lưu mã biên nhận và khóa tra cứu. Kết quả chỉ được hiển thị sau
                khi có phê duyệt và xác nhận của máy chủ.
              </p>
              <p className="prototype-context">
                Bản thử không tải tệp lên máy chủ. Chỉ dùng thông tin và CV tổng
                hợp.
              </p>
            </aside>
            <form className="application-fields" onSubmit={apply}>
              <div className="form-section-heading">
                <h2>Thông tin liên hệ</h2>
                <p>Các trường có ghi “bắt buộc” cần được điền.</p>
              </div>
              <label htmlFor="applicant-name">
                Họ và tên <span>(bắt buộc)</span>
              </label>
              {/* ai-design-check-ignore-next-line use-shared-components -- the public form styles its bare field; the shared Input would add a second frame and height */}
              <input
                id="applicant-name"
                name="name"
                autoComplete="name"
                placeholder="Ví dụ: Nguyễn Minh An"
                required
              />
              <label htmlFor="applicant-email">
                Email liên hệ <span>(bắt buộc)</span>
              </label>
              {/* ai-design-check-ignore-next-line use-shared-components -- the public form styles its bare field; the shared Input would add a second frame and height */}
              <input
                id="applicant-email"
                type="email"
                name="email"
                autoComplete="email"
                placeholder="ten@vidu.vn"
                required
              />
              <label id="applicant-cv-label" htmlFor="applicant-cv">
                CV dạng PDF có văn bản <span>(bắt buộc)</span>
              </label>
              <div className="cv-file-field">
                <IconFileText size={22} aria-hidden="true" />
                <span className="file-pick-text">Chọn tệp PDF</span>
                <span className="file-pick-note">
                  {fileName || "Chưa chọn tệp"}
                </span>
                <input
                  aria-labelledby="applicant-cv-label"
                  id="applicant-cv"
                  type="file"
                  accept="application/pdf,.pdf"
                  required
                  aria-describedby="cv-file-help"
                  onChange={(e) => {
                    setFileName(e.target.files?.[0]?.name ?? "");
                  }}
                />
              </div>
              <p id="cv-file-help">
                {fileName
                  ? "Đã chọn: " + fileName
                  : "Tệp chỉ được chọn trên thiết bị, chưa tải lên máy chủ."}
              </p>
              <label className="consent-field">
                {/* ai-design-check-ignore-next-line use-shared-components -- a native control inside its own label, which provides the target and the text */}
                <input type="checkbox" required />
                <span>
                  Tôi đồng ý dùng thông tin trong hồ sơ cho mục đích tuyển dụng
                  này.
                </span>
              </label>
              <Button type="submit">
                Xem biên nhận mẫu{" "}
                <IconArrowRight size={18} aria-hidden="true" />
              </Button>
              <p className="form-footnote">
                Biên nhận mẫu không xác nhận máy chủ đã nhận hồ sơ.
              </p>
            </form>
          </div>
        </>
      )}
      {p.route === "tracking" && (
        <>
          <header className="process-heading">
            <p>Hồ sơ đã nộp</p>
            <h1>Tra cứu hồ sơ.</h1>
          </header>
          <div className="tracking-layout">
            <section className="tracking-explainer">
              <IconKey size={28} aria-hidden="true" />
              <h2>
                Mã hồ sơ và khóa
                <br />
                trên biên nhận của bạn.
              </h2>
              <p>
                Nhập cả hai để xem trạng thái xử lý. Khóa tra cứu không phải mật
                khẩu tài khoản.
              </p>
              <details className="sample-credentials">
                <summary>Thông tin dùng để thử giao diện</summary>
                <dl>
                  <dt>Mã hồ sơ mẫu</dt>
                  <dd>{p.receipt.id}</dd>
                  <dt>Khóa mẫu</dt>
                  <dd>{p.receipt.key}</dd>
                </dl>
              </details>
            </section>
            <div>
              <form className="tracking-fields" onSubmit={lookup}>
                <label htmlFor="tracking-code">Mã hồ sơ</label>
                {/* ai-design-check-ignore-next-line use-shared-components -- the public form styles its bare field; the shared Input would add a second frame and height */}
                <input
                  id="tracking-code"
                  name="code"
                  placeholder="Ví dụ: BN-MAU-0028"
                  required
                  onChange={() => {
                    setResult(false);
                    setError("");
                  }}
                />
                <label htmlFor="tracking-key">Khóa tra cứu</label>
                {/* ai-design-check-ignore-next-line use-shared-components -- the public form styles its bare field; the shared Input would add a second frame and height */}
                <input
                  id="tracking-key"
                  name="key"
                  type="password"
                  required
                  autoComplete="off"
                  placeholder="Khóa ghi trên biên nhận"
                  onChange={() => {
                    setResult(false);
                    setError("");
                  }}
                />
                <Button type="submit">
                  Tra cứu mẫu <IconArrowRight size={18} aria-hidden="true" />
                </Button>
                {error && (
                  <p className="lookup-error" role="alert">
                    {error}
                  </p>
                )}
              </form>
              {result && (
                <section className="tracking-result" aria-live="polite">
                  <span className="result-icon">
                    <IconClock size={24} aria-hidden="true" />
                  </span>
                  <div>
                    <h2>
                      {p.lookupState === "reviewing"
                        ? "Đang rà soát"
                        : "Phỏng vấn"}
                    </h2>
                    {p.lookupState === "reviewing" ? (
                      <p>
                        Hồ sơ đang được kiểm tra. Điểm và kết quả chưa được công
                        bố.
                      </p>
                    ) : (
                      <p>
                        Thông báo mẫu đã duyệt: Hồ sơ đang được xem xét cho bước
                        trao đổi tiếp theo. Điểm tổng chưa xác định.
                      </p>
                    )}
                    <small>Dữ liệu tổng hợp của bản thử.</small>
                  </div>
                </section>
              )}
            </div>
          </div>
        </>
      )}
      {p.route === "receipt" && (
        <>
          <header className="process-heading">
            <p>Biên nhận / Bản thử</p>
            <h1>Lưu thông tin tra cứu.</h1>
          </header>
          <section className="receipt-redesign">
            <div className="receipt-heading">
              <IconCheck size={26} aria-hidden="true" />
              <div>
                <h2>Biên nhận minh họa</h2>
                <p>Chưa có hồ sơ nào được gửi hoặc lưu trên máy chủ.</p>
              </div>
            </div>
            <dl>
              <dt>Ứng viên</dt>
              <dd>{p.receipt.name}</dd>
              <dt>Vị trí</dt>
              <dd>{p.receipt.role}</dd>
              <dt>Mã hồ sơ</dt>
              <dd>
                <code>{p.receipt.id}</code>
              </dd>
              <dt>Khóa tra cứu</dt>
              <dd>
                <code>{p.receipt.key}</code>
              </dd>
            </dl>
            <div className="receipt-actions">
              <Button onClick={download}>
                <IconDownload size={18} aria-hidden="true" />
                Tải biên nhận mẫu
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  p.navigate("tracking");
                }}
              >
                Tra cứu hồ sơ
              </Button>
            </div>
            <p>Giữ kín mã và khóa. Chỉ lưu trên thiết bị bạn tin cậy.</p>
          </section>
        </>
      )}
      <footer className="careers-footer">
        <span>Hồ sơ / Tuyển dụng</span>
        <p>Dữ liệu minh họa cho thiết kế. Chưa tiếp nhận CV thật.</p>
      </footer>
    </main>
  );
}
