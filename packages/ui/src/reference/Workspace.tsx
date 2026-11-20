"use client";

import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  IconArrowUpRight as ArrowUpRight,
  IconArrowLeft as ArrowLeft,
  IconSearch as Search,
  IconCheck as Check,
  IconShieldCheck as ShieldCheck,
  IconChevronRight as ChevronRight,
} from "@tabler/icons-react";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./components/ui/tabs";
import {
  initialCandidates,
  statusLabels,
  total,
  formatScore,
  jobs,
} from "./data";
import "./layers.css";
import { Login } from "./Login";
import { AnimatedNavigation } from "./AnimatedNavigation";
import {
  BrandMark,
  OverviewIcon as LayoutDashboard,
  CandidatesIcon as Users,
  CompaniesIcon as Building2,
  PositionsIcon as BriefcaseBusiness,
  ReviewIcon as ClipboardCheck,
  CompareIcon as Columns3,
  ReportsIcon as ChartNoAxesCombined,
  SettingsIcon as Settings,
  LogoutIcon as LogOut,
} from "./BrandAssets";
import { ComparisonDetails, PositionDetails } from "./RecruitmentDetails";
const links = [
  ["overview", "Tổng quan", LayoutDashboard],
  ["candidates", "Ứng viên", Users],
  ["positions", "Vị trí tuyển dụng", BriefcaseBusiness],
  ["companies", "Công ty", Building2],
  ["review", "Đánh giá hồ sơ", ClipboardCheck],
  ["compare", "Đối chiếu", Columns3],
  ["reports", "Báo cáo", ChartNoAxesCombined],
] as const;
const labels: Record<string, string> = {
  ...Object.fromEntries(links.map(([id, label]) => [id, label])),
  login: "Đăng nhập",
  profile: "Hồ sơ ứng viên",
  settings: "Cài đặt",
};
export default function Workspace() {
  const [route, setRoute] = useState(() =>
    labels[location.hash.slice(1)] ? location.hash.slice(1) : "overview",
  );
  const [selected, setSelected] = useState(initialCandidates[0]);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState("");
  const [admin, setAdmin] = useState(false);
  const [network, setNetwork] = useState("online");
  const [saved, setSaved] = useState(false);
  const [compare, setCompare] = useState<string[]>([
    initialCandidates[0].id,
    initialCandidates[1].id,
  ]);
  const [criterion, setCriterion] = useState(0);
  const lastFocus = useRef<HTMLElement | null>(null);
  function go(next: string) {
    setRoute(next);
    location.hash = next;
    setQuery("");
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>("main h1")?.focus(),
    );
  }
  function open(kind: string) {
    lastFocus.current = document.activeElement as HTMLElement;
    setDialog(kind);
  }
  useEffect(() => {
    document.documentElement.classList.remove("dark");
    const fn = () => {
      if (labels[location.hash.slice(1)]) setRoute(location.hash.slice(1));
    };
    addEventListener("hashchange", fn);
    return () => {
      removeEventListener("hashchange", fn);
    };
  }, []);
  useEffect(() => {
    document.title = (labels[route] ?? "Tổng quan") + " — Hồ sơ tuyển dụng";
    setSaved(false);
  }, [route]);
  const filtered = initialCandidates.filter((c) =>
    (c.name + " " + c.role + " " + c.id)
      .toLocaleLowerCase("vi")
      .includes(query.toLocaleLowerCase("vi")),
  );
  const action = (text: string) => {
    setNotice(text);
  };
  function exportCSV() {
    const blob = new Blob(
      [
        "\uFEFFỨng viên,Vị trí,Trạng thái\n" +
          filtered
            .map((c) => `${c.name},${c.role},${statusLabels[c.status]}`)
            .join("\n"),
      ],
      { type: "text/csv;charset=utf-8" },
    );
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u;
    a.download = "bao-cao-du-lieu-mau.csv";
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(u);
    }, 1000);
  }
  const head = (description: string, actions?: ReactNode) => (
    <header className="work-heading">
      <div>
        <h1 tabIndex={-1}>{labels[route]}</h1>
        <p>{description}</p>
      </div>
      <div className="heading-actions">{actions}</div>
    </header>
  );
  const table = (compact = false) => (
    <div
      className={
        "candidate-table-block " + (compact ? "is-compact" : "is-full")
      }
    >
      <p className="table-scroll-hint">
        Cuộn ngang để xem các cột còn lại <span aria-hidden="true">↔</span>
      </p>
      <div
        className="new-table-wrap"
        role="region"
        aria-label="Danh sách hồ sơ, cuộn ngang khi cần"
        tabIndex={0}
      >
        <table
          className={"new-table " + (compact ? "table-compact" : "table-full")}
        >
          <caption className="sr-only">Hồ sơ ứng viên tổng hợp</caption>
          <colgroup>
            <col className="col-person" />
            <col className="col-position" />
            {!compact && <col className="col-owner" />}
            <col className="col-status" />
            <col className="col-action" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Ứng viên</th>
              <th scope="col">Vị trí ứng tuyển</th>
              {!compact && <th scope="col">Phụ trách</th>}
              <th scope="col">Trạng thái</th>
              <th scope="col">
                <span className="sr-only">Thao tác</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(compact
              ? filtered.filter(
                  (c) => c.owner === "Linh Nguyễn" && c.status !== "approved",
                )
              : filtered
            ).map((c) => (
              <tr key={c.id}>
                <td>
                  {/* ai-design-check-ignore-next-line use-shared-components -- a person name link inside a table cell */}
                  <button
                    className="person-link"
                    onClick={() => {
                      setSelected(c);
                      go("profile");
                    }}
                  >
                    <span className="initial-circle">{c.initials}</span>
                    <span>
                      <strong>{c.name}</strong>
                      <small>{c.id}</small>
                    </span>
                  </button>
                </td>
                <td>
                  {c.role}
                  <small>{c.source}</small>
                </td>
                {!compact && <td>{c.owner}</td>}
                <td>
                  <span className={"status-label " + c.status}>
                    {statusLabels[c.status]}
                  </span>
                </td>
                <td>
                  <Button
                    variant="ghost"
                    aria-label={"Xem hồ sơ " + c.name}
                    onClick={() => {
                      setSelected(c);
                      go("profile");
                    }}
                  >
                    <ChevronRight size={18} />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <div className="blank-state" role="status">
            Không tìm thấy hồ sơ. Hãy thử tên hoặc mã khác.
          </div>
        )}
      </div>
    </div>
  );
  return (
    <div className="new-workspace">
      <a className="skip-link" href="#workspace-main">
        Đến nội dung chính
      </a>
      <div className="demo-strip">
        <span>Bản thiết kế tương tác · Dữ liệu tổng hợp</span>
        <span>Không tiếp nhận hồ sơ thật</span>
      </div>
      <header className="global-header">
        {/* ai-design-check-ignore-next-line use-shared-components -- the brand mark is a home link, not a Button variant */}
        <button
          className="new-brand"
          onClick={() => {
            go("overview");
          }}
        >
          <span className="logo-mark">
            <BrandMark size={38} />
          </span>
          <span>
            Hồ sơ<span className="brand-caption">Quản lý tuyển dụng</span>
          </span>
        </button>
        {route === "login" ? (
          <span className="signin-label">Phiên làm việc mẫu</span>
        ) : (
          // ai-design-check-ignore-next-line use-shared-components -- the account chip combines an avatar with a name and a role line
          <button
            className="account-button"
            onClick={() => {
              go("login");
            }}
          >
            <span className="initial-circle">LN</span>
            <span>
              Linh Nguyễn<small>Phiên làm việc mẫu</small>
            </span>
          </button>
        )}
      </header>
      {route === "login" ? (
        <Login
          onEnter={() => {
            action("Đã vào không gian hồ sơ mẫu");
            go("overview");
          }}
          onSettings={() => {
            go("settings");
          }}
        />
      ) : (
        <div className="workspace-layout">
          <aside className="workspace-nav">
            <span className="nav-section-label">Hồ sơ tuyển dụng</span>
            <AnimatedNavigation route={route}>
              {links.map(([id, label, Icon]) => (
                // ai-design-check-ignore-next-line use-shared-components -- a navigation item with an icon and the current-page state, styled by the shared navigation
                <button
                  key={id}
                  aria-current={route === id ? "page" : undefined}
                  onClick={() => {
                    go(id);
                  }}
                >
                  <Icon size={19} />
                  {label}
                  {id === "review" && <span className="small-count">2</span>}
                </button>
              ))}
            </AnimatedNavigation>
            <div className="nav-meta">
              <p>
                <span className="connection-dot" />
                {network === "online"
                  ? "Đang kết nối"
                  : network === "offline"
                    ? "Ngoại tuyến · 18 giờ còn lại"
                    : "Quyền offline hết hạn"}
              </p>
              <Button
                variant="ghost"
                onClick={() => {
                  go("settings");
                }}
              >
                <Settings size={18} />
                Cài đặt
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  go("login");
                }}
              >
                <LogOut size={18} />
                Thoát phiên mẫu
              </Button>
            </div>
          </aside>
          <main id="workspace-main" className="workspace-main">
            <div className="context-line">
              <span>
                Không gian mẫu <ChevronRight size={14} /> {labels[route]}
              </span>
              <span>
                {admin ? "Quản trị" : "Nhân viên"} · Dữ liệu trong bộ nhớ
              </span>
            </div>
            {route === "overview" && (
              <>
                {head(
                  "Xem hồ sơ được giao và mở bản đánh giá đang chờ duyệt.",
                  <Button
                    onClick={() => {
                      go("candidates");
                    }}
                  >
                    Mở danh sách hồ sơ <ArrowUpRight size={16} />
                  </Button>,
                )}
                <section
                  className="work-priority"
                  aria-label="Công việc cần tiếp tục"
                >
                  <div className="priority-lead">
                    <div className="priority-label">
                      <ClipboardCheck size={19} aria-hidden="true" />
                      Chờ quản trị duyệt
                    </div>
                    <h2>
                      {
                        initialCandidates.filter((c) => c.status === "pending")
                          .length
                      }
                      {" bản đánh giá"}
                      <br />
                      cần được xem xét.
                    </h2>
                    <p>
                      {
                        initialCandidates.find((c) => c.status === "pending")
                          ?.name
                      }{" "}
                      · Frontend Developer
                    </p>
                    <Button
                      onClick={() => {
                        const pendingCandidate = initialCandidates.find(
                          (c) => c.status === "pending",
                        );
                        if (!pendingCandidate) return;
                        setSelected(pendingCandidate);
                        go("review");
                      }}
                    >
                      Mở bản đánh giá <ArrowUpRight size={17} />
                    </Button>
                  </div>
                  <div className="priority-context">
                    <div>
                      <span>Hồ sơ được giao cho bạn</span>
                      <strong>
                        {
                          initialCandidates.filter(
                            (c) => c.owner === "Linh Nguyễn",
                          ).length
                        }
                      </strong>
                    </div>
                    <div>
                      <span>Hồ sơ chưa phân công</span>
                      <strong>
                        {
                          initialCandidates.filter(
                            (c) => c.owner === "Chưa phân công",
                          ).length
                        }
                      </strong>
                    </div>
                    <p>
                      Các số liệu lấy từ {initialCandidates.length} hồ sơ tổng
                      hợp của bản thử.
                    </p>
                  </div>
                </section>
                <div className="overview-content">
                  <section>
                    <div className="section-head">
                      <h2>Hồ sơ bạn đang xử lý</h2>
                      <Button
                        variant="link"
                        onClick={() => {
                          go("candidates");
                        }}
                      >
                        Xem danh sách ứng viên
                      </Button>
                    </div>
                    {table(true)}
                  </section>
                </div>
              </>
            )}
            {route === "candidates" && (
              <>
                {head("Tìm ứng viên theo tên, vị trí ứng tuyển hoặc mã hồ sơ.")}
                <div className="filter-bar">
                  <label>
                    <Search size={18} />
                    <Input
                      aria-label="Tìm ứng viên"
                      placeholder="Ví dụ: Minh An, Frontend, HS-0042"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                      }}
                    />
                  </label>
                  <span>{filtered.length} hồ sơ mẫu</span>
                  <Button
                    variant="outline"
                    onClick={() => {
                      go("compare");
                    }}
                  >
                    Đối chiếu hồ sơ
                  </Button>
                </div>
                {table()}
              </>
            )}
            {route === "profile" && (
              <>
                {head(
                  "Xem vị trí ứng tuyển, người phụ trách và trạng thái đánh giá.",
                  <Button
                    onClick={() => {
                      go("review");
                    }}
                  >
                    Mở bàn đánh giá <ArrowUpRight size={16} />
                  </Button>,
                )}
                <Button
                  variant="link"
                  onClick={() => {
                    go("candidates");
                  }}
                >
                  <ArrowLeft size={16} />
                  Danh sách ứng viên
                </Button>
                <div className="profile-banner">
                  <span className="initial-circle big">
                    {selected.initials}
                  </span>
                  <div>
                    <h2>{selected.name}</h2>
                    <p>
                      {selected.role} · {selected.id}
                    </p>
                  </div>
                  <span className="status-label">
                    {statusLabels[selected.status]}
                  </span>
                </div>
                <div className="profile-columns">
                  <section className="paper-panel">
                    <h2>Thông tin hồ sơ</h2>
                    <dl>
                      <dt>Nguồn tiếp nhận</dt>
                      <dd>{selected.source}</dd>
                      <dt>Người phụ trách</dt>
                      <dd>{selected.owner}</dd>
                      <dt>Liên hệ</dt>
                      <dd>Chưa cung cấp trong dữ liệu mẫu</dd>
                    </dl>
                    <h3>Trích đoạn CV minh họa</h3>
                    <p>
                      Phát triển giao diện React và TypeScript. Phối hợp với
                      thiết kế và backend trong dự án tổng hợp.
                    </p>
                    <p className="fineprint">
                      Nội dung tổng hợp, không phải hồ sơ cá nhân thật.
                    </p>
                  </section>
                  <section className="paper-panel">
                    <h2>Theo dõi xử lý</h2>
                    <ol className="activity-list">
                      <li>Tiếp nhận từ website mẫu</li>
                      <li>Phân công: {selected.owner}</li>
                      <li>
                        {statusLabels[selected.status]} · phiên bản{" "}
                        {selected.version}
                      </li>
                    </ol>
                    <Button
                      variant="outline"
                      disabled={!admin}
                      onClick={() => {
                        open("assign");
                      }}
                    >
                      Đổi người phụ trách
                    </Button>
                    {!admin && (
                      <p className="fineprint">
                        Cần vai trò quản trị để phân công.
                      </p>
                    )}
                  </section>
                </div>
              </>
            )}
            {route === "review" && (
              <>
                {head(
                  "Chọn tiêu chí để đọc đoạn dẫn trong CV. Ghi lý do khi sửa đánh giá.",
                  <Button
                    disabled={
                      network === "expired" ||
                      (selected.owner !== "Linh Nguyễn" && !admin) ||
                      selected.status === "approved"
                    }
                    onClick={() => {
                      open("review");
                    }}
                  >
                    Sửa đánh giá
                  </Button>,
                )}
                <div className="review-person">
                  {/* ai-design-check-ignore-next-line use-shared-components -- a native select keeps the platform list, keyboard and form behaviour; the shared Select is a popover listbox */}
                  <select
                    aria-label="Chọn hồ sơ đánh giá"
                    value={selected.id}
                    onChange={(e) => {
                      const candidate = initialCandidates.find(
                        (c) => c.id === e.target.value,
                      );
                      if (candidate) setSelected(candidate);
                    }}
                  >
                    {initialCandidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {c.id}
                      </option>
                    ))}
                  </select>
                  <span className="status-label">
                    {statusLabels[selected.status]}
                  </span>
                  <span>Phiên bản {selected.version}</span>
                </div>
                {network === "expired" ? (
                  <div className="blank-state">
                    <ShieldCheck />
                    <h2>Quyền xem hồ sơ đã hết hạn</h2>
                    <p>
                      CV bị khóa. Bản chờ được giữ; sản phẩm thật cần server xác
                      nhận lại quyền.
                    </p>
                    <Button
                      onClick={() => {
                        go("settings");
                      }}
                    >
                      Xem kết nối
                    </Button>
                  </div>
                ) : (
                  <div className="analysis-grid">
                    <section className="document-column">
                      <div className="section-head">
                        <h2>CV minh họa · Trích đoạn văn bản</h2>
                        <span>01 trang</span>
                      </div>
                      <article className="document-paper">
                        <span className="section-kicker">Hồ sơ tổng hợp</span>
                        <h2>{selected.name}</h2>
                        <p>{selected.role}</p>
                        <hr />
                        <h3>Kinh nghiệm</h3>
                        <h4>Frontend Developer · 2022–2025</h4>
                        <p className={criterion === 0 ? "quoted-evidence" : ""}>
                          Phát triển giao diện React cho hệ thống quản lý nội
                          bộ. Xây dựng component dùng chung, xử lý biểu mẫu và
                          kiểm thử các luồng quan trọng.
                        </p>
                        <h3>Kỹ năng</h3>
                        <p className={criterion === 1 ? "quoted-evidence" : ""}>
                          React, TypeScript, JavaScript, HTML, CSS, Git. Sử dụng
                          TypeScript cho giao diện và mô hình dữ liệu.
                        </p>
                        <h3>Cần hỏi thêm</h3>
                        <p>
                          Vai trò cụ thể trong thiết kế component và phạm vi sở
                          hữu kiểm thử.
                        </p>
                        <footer>
                          Đây là văn bản tổng hợp, không phải PDF đã tải lên.
                        </footer>
                      </article>
                    </section>
                    <section className="evaluation-column">
                      <Tabs defaultValue="score" className="review-tabs">
                        <TabsList
                          variant="line"
                          aria-label="Nội dung đánh giá hồ sơ"
                        >
                          <TabsTrigger value="score">Đánh giá</TabsTrigger>
                          <TabsTrigger value="questions">Câu hỏi</TabsTrigger>
                          <TabsTrigger value="history">Lịch sử</TabsTrigger>
                        </TabsList>
                        <TabsContent value="score">
                          <div className="evaluation-score">
                            <span>Điểm tổng minh họa</span>
                            <strong>
                              {formatScore(total(selected.levels))}
                              <small>
                                {total(selected.levels) !== null ? " / 5" : ""}
                              </small>
                            </strong>
                            <p>
                              Điểm từ dữ liệu mẫu, chưa chạy AI. Tiêu chí thiếu
                              dữ liệu không được tính là 0.
                            </p>
                          </div>
                          <h3>Tiêu chí và bằng chứng</h3>
                          {["React", "TypeScript"].map((name, i) => (
                            // ai-design-check-ignore-next-line use-shared-components -- a selectable evidence card holding a quote and its check state
                            <button
                              key={name}
                              className={
                                "evidence-card " +
                                (criterion === i ? "chosen" : "")
                              }
                              aria-pressed={criterion === i}
                              onClick={() => {
                                setCriterion(i);
                              }}
                            >
                              <span>
                                <strong>{name}</strong>
                                {criterion === i && (
                                  <span className="selection-text">
                                    Đang đối chiếu
                                  </span>
                                )}
                                <small>Trọng số {i ? 40 : 60}%</small>
                              </span>
                              <b>
                                {selected.levels[i] ?? "Chưa xác định"}
                                {selected.levels[i] !== null ? " / 5" : ""}
                              </b>
                              <p>
                                {i
                                  ? "TypeScript trong giao diện và mô hình dữ liệu."
                                  : "React và component dùng chung trong dự án."}
                              </p>
                              <span className="underlined">
                                Xem đoạn dẫn trong CV <ArrowUpRight size={15} />
                              </span>
                            </button>
                          ))}
                          <div className="inline-note">
                            <ShieldCheck />
                            <p>
                              {selected.status === "approved"
                                ? "Bản đã duyệt được khóa. Điều chỉnh cần tạo phiên bản mới."
                                : "Nhân viên kiểm tra trước khi gửi quản trị duyệt."}
                            </p>
                          </div>
                        </TabsContent>
                        <TabsContent value="questions">
                          <h3>Chuẩn bị phỏng vấn</h3>
                          <ol className="activity-list">
                            <li>
                              Bạn tổ chức component dùng chung như thế nào?
                            </li>
                            <li>
                              Bạn kiểm tra dữ liệu API trước khi hiển thị ra
                              sao?
                            </li>
                          </ol>
                          <p>
                            Hai câu hỏi tham khảo cho trích đoạn CV React và
                            TypeScript; chưa chạy AI.
                          </p>
                        </TabsContent>
                        <TabsContent value="history">
                          <h3>Phiên bản {selected.version}</h3>
                          <p>
                            {selected.owner} · {statusLabels[selected.status]}
                          </p>
                          <p>
                            Chưa có lịch sử thay đổi. Bản thử chỉ hiển thị phiên
                            bản trong dữ liệu mẫu.
                          </p>
                        </TabsContent>
                      </Tabs>
                    </section>
                  </div>
                )}
                <div className="review-bottom">
                  <span>
                    <ShieldCheck size={18} />
                    Không tự loại hoặc công bố kết quả
                  </span>
                  <Button
                    variant="outline"
                    onClick={() => {
                      open("revision");
                    }}
                    disabled={
                      network === "expired" ||
                      (!admin && selected.owner !== "Linh Nguyễn")
                    }
                  >
                    Tạo phiên bản mới
                  </Button>
                </div>
              </>
            )}
            {route === "positions" && (
              <>
                {head(
                  "Đọc mô tả công việc, bộ tiêu chí và hồ sơ gắn với từng vị trí.",
                )}
                <PositionDetails
                  onOpenCandidate={(candidate) => {
                    setSelected(candidate);
                    go("profile");
                  }}
                  onViewCandidates={(title) => {
                    go("candidates");
                    setQuery(title);
                  }}
                />
              </>
            )}
            {route === "companies" && (
              <>
                {head(
                  "Xem thông tin công ty và các vị trí đang có trong bộ dữ liệu mẫu.",
                )}
                <div className="profile-columns">
                  <section className="paper-panel">
                    <Building2 size={30} />
                    <h2>Công ty Mẫu</h2>
                    <p>
                      Công ty giả định dùng để thử liên kết với vị trí tuyển
                      dụng.
                    </p>
                    <dl>
                      <dt>Nhu cầu</dt>
                      <dd>Kỹ thuật và chất lượng phần mềm</dd>
                      <dt>Liên hệ</dt>
                      <dd>Chưa có dữ liệu thực tế</dd>
                    </dl>
                  </section>
                  <section className="paper-panel">
                    <h2>Nhu cầu tuyển dụng</h2>
                    {jobs.map((j) => (
                      // ai-design-check-ignore-next-line use-shared-components -- a full-width row with a title and meta lines, not a Button variant
                      <button
                        className="line-action"
                        key={j.id}
                        onClick={() => {
                          go("positions");
                        }}
                      >
                        <span>
                          {j.title}
                          <small>{j.location}</small>
                        </span>
                        <ChevronRight />
                      </button>
                    ))}
                  </section>
                </div>
              </>
            )}
            {route === "compare" && (
              <>
                {head(
                  "Đối chiếu điểm, phiên bản và đoạn dẫn của các hồ sơ Frontend theo cùng bộ tiêu chí.",
                )}
                <ComparisonDetails
                  ids={compare}
                  onChange={setCompare}
                  onOpen={(candidate, index) => {
                    setSelected(candidate);
                    setCriterion(index);
                    go("review");
                  }}
                />
              </>
            )}
            {route === "reports" && (
              <>
                {head(
                  "Tải danh sách ứng viên, vị trí ứng tuyển và trạng thái dưới dạng CSV.",
                  <Button onClick={exportCSV}>Tải báo cáo CSV mẫu</Button>,
                )}
                <div className="report-intro">
                  <ChartNoAxesCombined size={32} />
                  <div>
                    <h2>Phạm vi: {filtered.length} hồ sơ mẫu</h2>
                    <p>
                      Trạng thái và người phụ trách trong bộ dữ liệu tổng hợp.
                      Không phải số liệu hoạt động thực tế.
                    </p>
                  </div>
                </div>
                {table()}
                <p className="fineprint">
                  Tệp CSV chỉ chứa dữ liệu mẫu đang hiển thị; chưa có xác nhận
                  từ máy chủ.
                </p>
              </>
            )}
            {route === "settings" && (
              <>
                {head(
                  "Đổi vai trò và trạng thái kết nối để thử quyền xem, sửa và phân công hồ sơ.",
                )}
                <form
                  className="settings-form paper-panel"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setSaved(true);
                  }}
                >
                  <h2>Phiên kiểm tra</h2>
                  <label>
                    Vai trò mẫu
                    {/* ai-design-check-ignore-next-line use-shared-components -- a native select keeps the platform list, keyboard and form behaviour; the shared Select is a popover listbox */}
                    <select
                      value={admin ? "admin" : "staff"}
                      onChange={(e) => {
                        setAdmin(e.target.value === "admin");
                      }}
                    >
                      <option value="staff">Nhân viên</option>
                      <option value="admin">Quản trị</option>
                    </select>
                  </label>
                  <label>
                    Trạng thái kết nối
                    {/* ai-design-check-ignore-next-line use-shared-components -- a native select keeps the platform list, keyboard and form behaviour; the shared Select is a popover listbox */}
                    <select
                      value={network}
                      onChange={(e) => {
                        setNetwork(e.target.value);
                      }}
                    >
                      <option value="online">Đang kết nối</option>
                      <option value="offline">Ngoại tuyến còn hạn</option>
                      <option value="expired">Hết hạn offline</option>
                    </select>
                  </label>
                  <p>
                    Mô phỏng quyền ngoại tuyến trong 24 giờ kể từ khi máy chủ
                    cấp quyền. Dữ liệu cục bộ thuộc không gian riêng.
                  </p>
                  <Button type="submit">Áp dụng cho phiên mẫu</Button>
                  {saved && (
                    <p role="status">Đã áp dụng trong bộ nhớ phiên này.</p>
                  )}
                </form>
              </>
            )}
          </main>
        </div>
      )}
      {notice && (
        <div className="new-notice" role="status">
          <Check />
          <span>{notice}</span>
          <Button
            variant="outline"
            onClick={() => {
              setNotice("");
            }}
          >
            Đóng
          </Button>
        </div>
      )}
      <Dialog
        open={!!dialog}
        onOpenChange={(v) => {
          if (!v) setDialog("");
        }}
      >
        <DialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            lastFocus.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {dialog.startsWith("position:")
                ? "Mô tả công việc"
                : dialog === "assign"
                  ? "Phân công hồ sơ"
                  : dialog === "revision"
                    ? "Tạo phiên bản điều chỉnh"
                    : "Sửa đánh giá mẫu"}
            </DialogTitle>
            <DialogDescription>
              {dialog.startsWith("position:")
                ? "Mô tả công việc minh họa, chưa được duyệt để tuyển dụng."
                : selected.name +
                  " · Thử nhập thông tin; bản thử chưa lưu thay đổi."}
            </DialogDescription>
          </DialogHeader>
          {dialog.startsWith("position:") ? (
            <section>
              <h3>{jobs.find((j) => j.id === dialog.split(":")[1])?.title}</h3>
              <ul>
                {jobs
                  .find((j) => j.id === dialog.split(":")[1])
                  ?.tasks.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
              </ul>
              <p>JD tổng hợp dùng cho bản thiết kế.</p>
            </section>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setDialog("");
                action(
                  dialog === "assign"
                    ? "Đã kết thúc thử phân công. Người phụ trách chưa thay đổi."
                    : "Đã kết thúc thử chỉnh sửa. Lý do và phiên bản chưa được lưu.",
                );
              }}
            >
              {dialog === "assign" ? (
                <label>
                  Người phụ trách
                  {/* ai-design-check-ignore-next-line use-shared-components -- a native select keeps the platform list, keyboard and form behaviour; the shared Select is a popover listbox */}
                  <select required>
                    <option>Linh Nguyễn</option>
                    <option>Hoàng Vũ</option>
                  </select>
                </label>
              ) : (
                <>
                  <label>
                    Lý do thay đổi (bắt buộc)
                    {/* ai-design-check-ignore-next-line use-shared-components -- a native resizable note field; the shared Textarea auto-sizes and blocks resizing */}
                    <textarea required rows={4} />
                  </label>
                  <p>
                    Bản đã duyệt giữ nguyên. Phiên bản mới cần quản trị duyệt và
                    server xác nhận trước công bố.
                  </p>
                </>
              )}
              <DialogFooter>
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => {
                    setDialog("");
                  }}
                >
                  Hủy
                </Button>
                <Button type="submit">
                  {dialog === "assign"
                    ? "Kết thúc thử phân công"
                    : "Kết thúc thử chỉnh sửa"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
