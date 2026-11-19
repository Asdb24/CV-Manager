"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  IconArrowUpRight,
  IconCheck,
  IconFileText,
  IconMapPin,
  IconSearch,
  IconShieldCheck,
  IconUsers,
} from "@tabler/icons-react";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
import {
  initialCandidates,
  jobs,
  statusLabels,
  total,
  formatScore,
  type Candidate,
} from "./data";

const criteria = [
  {
    name: "React",
    weight: 60,
    index: 0,
    focus: "Component dùng chung và xử lý biểu mẫu",
  },
  {
    name: "TypeScript",
    weight: 40,
    index: 1,
    focus: "Kiểu dữ liệu trong giao diện và mô hình dữ liệu",
  },
] as const;
const frontendCandidates = initialCandidates.filter(
  (c) => c.role === "Frontend Developer",
);
const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("vi")
    .replace(/đ/g, "d");

export function ComparisonDetails({
  ids,
  onChange,
  onOpen,
}: {
  ids: string[];
  onChange: (ids: string[]) => void;
  onOpen: (candidate: Candidate, criterion: 0 | 1) => void;
}) {
  const selected = frontendCandidates.filter((c) => ids.includes(c.id));
  const [differences, setDifferences] = useState(false);
  const [overflow, setOverflow] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  const shownCriteria = criteria.filter(
    (c) =>
      !differences ||
      selected.length < 2 ||
      new Set(selected.map((candidate) => candidate.levels[c.index])).size > 1,
  );
  useLayoutEffect(() => {
    const element = region.current;
    if (!element) {
      setOverflow(false);
      return;
    }
    const measure = () => {
      setOverflow(element.scrollWidth > element.clientWidth + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => {
      observer.disconnect();
    };
  }, [ids.length, differences]);
  return (
    <div className="comparison-detail">
      <section
        className="comparison-selection"
        aria-labelledby="comparison-selection-heading"
      >
        <div className="detail-section-heading">
          <div>
            <p className="detail-overline">
              Frontend Developer · Bộ tiêu chí mẫu
            </p>
            <h2 id="comparison-selection-heading">Chọn hồ sơ đối chiếu</h2>
          </div>
          <span className="detail-count" role="status">
            {selected.length} / {frontendCandidates.length} hồ sơ
          </span>
        </div>
        <fieldset className="comparison-picks">
          <legend className="sr-only">Hồ sơ Frontend có thể đối chiếu</legend>
          {frontendCandidates.map((c) => (
            <label key={c.id} className={ids.includes(c.id) ? "is-picked" : ""}>
              {/* ai-design-check-ignore-next-line use-shared-components -- a native control inside its own label, which provides the target and the text */}
              <input
                type="checkbox"
                checked={ids.includes(c.id)}
                onChange={(e) => {
                  onChange(
                    e.target.checked
                      ? [...ids, c.id]
                      : ids.filter((id) => id !== c.id),
                  );
                }}
              />
              <span>
                <strong>{c.name}</strong>
                <small>
                  {c.id} · Phiên bản {c.version}
                </small>
              </span>
            </label>
          ))}
        </fieldset>
      </section>
      {selected.length > 0 ? (
        <>
          <section
            className="comparison-matrix"
            aria-labelledby="comparison-matrix-heading"
          >
            <div className="detail-section-heading">
              <div>
                <h2 id="comparison-matrix-heading">Điểm theo từng tiêu chí</h2>
                <p>React 60% · TypeScript 40% · Thang điểm 5</p>
              </div>
              <label className="difference-toggle">
                {/* ai-design-check-ignore-next-line use-shared-components -- a native control inside its own label, which provides the target and the text */}
                <input
                  type="checkbox"
                  checked={differences}
                  disabled={selected.length < 2}
                  onChange={(e) => {
                    setDifferences(e.target.checked);
                  }}
                />
                <span>Chỉ xem điểm khác nhau</span>
              </label>
            </div>
            {overflow && (
              <p className="matrix-scroll-hint" id="matrix-scroll-hint">
                Cuộn ngang để xem các hồ sơ còn lại{" "}
                <span aria-hidden="true">↔</span>
              </p>
            )}
            <div
              ref={region}
              className="comparison-scroll"
              role="region"
              aria-label="Bảng điểm đối chiếu ứng viên"
              tabIndex={0}
              aria-describedby={overflow ? "matrix-scroll-hint" : undefined}
            >
              <table
                className="comparison-table"
                style={{ minWidth: 180 + selected.length * 230 }}
              >
                <caption className="sr-only">
                  Điểm minh họa, trọng số và phiên bản của các hồ sơ Frontend đã
                  chọn
                </caption>
                <thead>
                  <tr>
                    <th scope="col">
                      Tiêu chí<small>Trọng số đánh giá</small>
                    </th>
                    {selected.map((c) => (
                      <th scope="col" key={c.id}>
                        <div className="matrix-person">
                          <span className="initial-circle">{c.initials}</span>
                          <div>
                            <strong>{c.name}</strong>
                            <small>{c.id}</small>
                          </div>
                        </div>
                        <span className="matrix-status">
                          {statusLabels[c.status]}
                        </span>
                        <span className="matrix-version">
                          Phiên bản {c.version} · {c.owner}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shownCriteria.map((criterion) => (
                    <tr key={criterion.name}>
                      <th scope="row">
                        <strong>{criterion.name}</strong>
                        <span className="criterion-weight">
                          {criterion.weight}%
                        </span>
                      </th>
                      {selected.map((c) => {
                        const score = c.levels[criterion.index];
                        return (
                          <td key={c.id}>
                            <strong className="matrix-score">
                              {score ?? "Chưa xác định"}
                              {score !== null && <small> / 5</small>}
                            </strong>
                            <span className="rating-track" aria-hidden="true">
                              {[1, 2, 3, 4, 5].map((value) => (
                                <i
                                  key={value}
                                  data-filled={score !== null && value <= score}
                                />
                              ))}
                            </span>
                            <small className="score-contribution">
                              {score === null
                                ? "Chưa tính điểm đóng góp"
                                : `Đóng góp ${formatScore((score * criterion.weight) / 100)} / ${formatScore((5 * criterion.weight) / 100)}`}
                            </small>
                            {/* ai-design-check-ignore-next-line use-shared-components -- an inline text link inside a matrix cell */}
                            <button
                              className="matrix-evidence-link"
                              onClick={() => {
                                onOpen(c, criterion.index);
                              }}
                            >
                              Xem đoạn dẫn{" "}
                              <IconArrowUpRight size={14} aria-hidden="true" />
                              <span className="sr-only">
                                {" "}
                                {criterion.name} của {c.name}
                              </span>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr className="matrix-total">
                    <th scope="row">
                      Tổng minh họa<small>React × 60% + TypeScript × 40%</small>
                    </th>
                    {selected.map((c) => (
                      <td key={c.id}>
                        <strong className="matrix-score">
                          {formatScore(total(c.levels))}
                          <small> / 5</small>
                        </strong>
                        <span className="matrix-completeness">
                          {c.levels.filter((value) => value !== null).length} /
                          2 tiêu chí có điểm
                        </span>
                      </td>
                    ))}
                  </tr>
                  <tr className="matrix-actions">
                    <th scope="row">Đọc hồ sơ</th>
                    {selected.map((c) => (
                      <td key={c.id}>
                        <Button
                          variant="outline"
                          onClick={() => {
                            onOpen(c, 0);
                          }}
                        >
                          Mở CV <span className="sr-only">{c.name}</span>
                          <IconArrowUpRight size={16} aria-hidden="true" />
                        </Button>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            {differences && shownCriteria.length === 0 && (
              <p className="comparison-feedback" role="status">
                Các hồ sơ đang chọn có cùng điểm ở cả hai tiêu chí. Bỏ chọn bộ
                lọc để xem toàn bộ.
              </p>
            )}
            {selected.length === 1 && (
              <p className="comparison-feedback">
                Chọn thêm một hồ sơ để xem điểm khác nhau.
              </p>
            )}
            <p className="comparison-footnote">
              <IconShieldCheck size={18} aria-hidden="true" />
              Điểm từ dữ liệu mẫu; thiếu dữ liệu không tính là 0. Không tự xếp
              hạng, tuyển hoặc loại.
            </p>
          </section>
        </>
      ) : (
        <section className="detail-empty" role="status">
          <IconUsers size={28} aria-hidden="true" />
          <h2>Chưa chọn hồ sơ đối chiếu</h2>
          <p>Chọn ít nhất một hồ sơ ở phía trên để xem điểm và bằng chứng.</p>
          <Button
            variant="outline"
            onClick={() => {
              onChange(frontendCandidates.slice(0, 2).map((c) => c.id));
            }}
          >
            Chọn hai hồ sơ đầu
          </Button>
        </section>
      )}
    </div>
  );
}

const reviewPrompts: Record<string, string[]> = {
  frontend: [
    "Component nào do ứng viên trực tiếp thiết kế và tái sử dụng?",
    "Dữ liệu API được kiểm tra trước khi hiển thị như thế nào?",
  ],
  backend: [
    "Ứng viên xử lý đầu vào không hợp lệ và lỗi API như thế nào?",
    "Giao dịch PostgreSQL được kiểm thử trong những tình huống nào?",
  ],
  qa: [
    "Một lỗi được ghi nhận có đủ bước tái hiện và kết quả mong đợi không?",
    "Ứng viên phân chia kiểm thử API và Playwright như thế nào?",
  ],
};

export function PositionDetails({
  onOpenCandidate,
  onViewCandidates,
}: {
  onOpenCandidate: (candidate: Candidate) => void;
  onViewCandidates: (title: string) => void;
}) {
  const [selectedId, setSelectedId] = useState("frontend");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("description");
  const filtered = jobs.filter((j) =>
    normalize(j.title + " " + j.tools + " " + j.location).includes(
      normalize(query),
    ),
  );
  const job = filtered.find((j) => j.id === selectedId) ?? filtered[0];
  const candidates = job
    ? initialCandidates.filter((c) => c.role === job.title)
    : [];
  return (
    <div className="positions-detail">
      <div className="positions-toolbar">
        <label className="position-search">
          <IconSearch size={18} aria-hidden="true" />
          <span className="sr-only">Tìm vị trí tuyển dụng</span>
          <Input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
            placeholder="React, Python hoặc QA"
          />
        </label>
        <span role="status">{filtered.length} vị trí trong bộ dữ liệu mẫu</span>
      </div>
      {job ? (
        <div className="positions-workbench">
          <section
            className="position-master"
            aria-labelledby="position-list-heading"
          >
            <h2 id="position-list-heading">Danh sách vị trí</h2>
            <div className="staff-position-list">
              {filtered.map((j) => {
                const count = initialCandidates.filter(
                  (c) => c.role === j.title,
                ).length;
                return (
                  // ai-design-check-ignore-next-line use-shared-components -- a full-width row with a title and meta lines, not a Button variant
                  <button
                    key={j.id}
                    className={
                      "staff-position-item " +
                      (job.id === j.id ? "is-current" : "")
                    }
                    aria-pressed={job.id === j.id}
                    onClick={() => {
                      setSelectedId(j.id);
                      setTab("description");
                    }}
                  >
                    <span className="staff-position-team">{j.team}</span>
                    <strong>{j.title}</strong>
                    <span className="staff-position-tools">{j.tools}</span>
                    <span className="staff-position-location">
                      <IconMapPin size={15} aria-hidden="true" />
                      {j.location}
                    </span>
                    <span className="staff-position-bottom">
                      <span>
                        <IconUsers size={15} aria-hidden="true" />
                        {count} hồ sơ mẫu
                      </span>
                      {job.id === j.id && (
                        <span>
                          <IconCheck size={15} aria-hidden="true" />
                          Đang xem
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
          <article
            className="staff-position-detail"
            aria-labelledby="staff-position-title"
          >
            <header className="staff-position-header">
              <p className="detail-overline">
                Mô tả công việc mẫu · {job.team}
              </p>
              <h2 id="staff-position-title">{job.title}</h2>
              <p>{job.intro}</p>
              <dl className="position-facts">
                <div>
                  <dt>Địa điểm</dt>
                  <dd>{job.location}</dd>
                </div>
                <div>
                  <dt>Hình thức</dt>
                  <dd>{job.mode}</dd>
                </div>
                <div>
                  <dt>Thời gian</dt>
                  <dd>{job.type}</dd>
                </div>
              </dl>
              <div className="staff-position-header-actions">
                <span>
                  <IconUsers size={18} aria-hidden="true" />
                  {candidates.length} hồ sơ ·{" "}
                  {candidates.filter((c) => c.status === "pending").length} chờ
                  duyệt
                </span>
                <Button
                  variant="outline"
                  onClick={() => {
                    onViewCandidates(job.title);
                  }}
                >
                  Xem hồ sơ vị trí này{" "}
                  <IconArrowUpRight size={16} aria-hidden="true" />
                </Button>
              </div>
            </header>
            <Tabs
              value={tab}
              onValueChange={setTab}
              className="review-tabs position-detail-tabs"
            >
              <TabsList variant="line" aria-label="Chi tiết vị trí tuyển dụng">
                <TabsTrigger value="description">Mô tả</TabsTrigger>
                <TabsTrigger value="criteria">Tiêu chí</TabsTrigger>
                <TabsTrigger value="applicants">
                  Hồ sơ ({candidates.length})
                </TabsTrigger>
              </TabsList>
              <TabsContent value="description">
                <section className="staff-job-section">
                  <h3>Công việc phụ trách</h3>
                  <ol className="position-task-list">
                    {job.tasks.map((task, index) => (
                      <li key={task}>
                        <span aria-hidden="true">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <p>{task}</p>
                      </li>
                    ))}
                  </ol>
                </section>
                <section className="staff-job-section">
                  <h3>Kinh nghiệm cần có</h3>
                  <ul className="position-requirement-list">
                    {job.needs.map((need) => (
                      <li key={need}>
                        <IconCheck size={17} aria-hidden="true" />
                        <span>{need}</span>
                      </li>
                    ))}
                  </ul>
                </section>
                <div className="position-tech">
                  <span className="detail-overline">Kỹ năng trong mô tả</span>
                  <p>{job.tools}</p>
                </div>
              </TabsContent>
              <TabsContent value="criteria">
                <section className="staff-job-section">
                  <h3>
                    {job.id === "frontend"
                      ? "Bộ tiêu chí đối chiếu mẫu"
                      : "Điểm cần kiểm chứng trong CV"}
                  </h3>
                  {job.id === "frontend" ? (
                    <>
                      <p className="detail-muted">
                        Hai tiêu chí đang được dùng ở phần Đánh giá và Đối
                        chiếu. Bộ mẫu chưa được phê duyệt để tuyển dụng.
                      </p>
                      <div className="position-criteria-list">
                        {criteria.map((c) => (
                          <div key={c.name}>
                            <span>
                              <strong>{c.name}</strong>
                              <small>{c.focus}</small>
                            </span>
                            <strong>{c.weight}%</strong>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="detail-muted">
                        Vị trí này chưa có bộ chấm điểm trong bản thử. Chưa gán
                        trọng số hoặc điểm tổng.
                      </p>
                      <ul className="position-requirement-list">
                        {job.needs.map((need) => (
                          <li key={need}>
                            <IconFileText size={17} aria-hidden="true" />
                            <span>{need}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </section>
                <section className="staff-job-section">
                  <h3>Câu hỏi tham khảo</h3>
                  <ol className="position-question-list">
                    {(reviewPrompts[job.id] ?? []).map((question) => (
                      <li key={question}>{question}</li>
                    ))}
                  </ol>
                </section>
              </TabsContent>
              <TabsContent value="applicants">
                <section className="staff-job-section">
                  <h3>Hồ sơ gắn với vị trí</h3>
                  <p className="detail-muted">
                    Xem người phụ trách, trạng thái và mở hồ sơ cần xử lý.
                  </p>
                  <ul className="position-applicants">
                    {candidates.map((c) => (
                      <li key={c.id}>
                        <span className="initial-circle">{c.initials}</span>
                        <div className="position-applicant-person">
                          <strong>{c.name}</strong>
                          <small>
                            {c.id} · {c.owner}
                          </small>
                          <span>
                            {statusLabels[c.status]} · Phiên bản {c.version}
                          </span>
                        </div>
                        <Button
                          variant="ghost"
                          aria-label={"Mở hồ sơ " + c.name}
                          onClick={() => {
                            onOpenCandidate(c);
                          }}
                        >
                          <IconArrowUpRight size={18} aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              </TabsContent>
            </Tabs>
            <footer className="position-detail-footer">
              <IconShieldCheck size={18} aria-hidden="true" />
              <p>
                Mô tả, câu hỏi và hồ sơ đều là dữ liệu mẫu. Chưa phát hành vị
                trí tuyển dụng thật.
              </p>
            </footer>
          </article>
        </div>
      ) : (
        <section className="detail-empty" role="status">
          <IconSearch size={28} aria-hidden="true" />
          <h2>Không có vị trí khớp từ khóa</h2>
          <p>Thử tên vị trí, kỹ năng hoặc địa điểm khác.</p>
          <Button
            variant="outline"
            onClick={() => {
              setQuery("");
            }}
          >
            Xóa từ khóa vị trí
          </Button>
        </section>
      )}
    </div>
  );
}
