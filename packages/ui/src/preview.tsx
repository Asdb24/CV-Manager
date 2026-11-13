"use client";

import { useEffect, useId, useRef, useState, type SyntheticEvent } from "react";
import { Button } from "@fluentui/react-button";
import {
  MagnifyingGlassIcon,
  FileTextIcon,
  ChevronRightIcon,
} from "@radix-ui/react-icons";
import {
  Checkbox,
  Field,
  Input,
  PreviewBoundary,
  RecordTable,
  ReviewDialog,
  ReviewPane,
  Select,
  StateNotice,
  PatternTabs,
  TextField,
  type PreviewRecord,
} from "./controls";
import { usePresentation } from "./index";
import {
  exampleStateLabels,
  exampleStates,
  readExampleState,
  type ExampleState,
} from "./presentation";
import {
  candidateExamples,
  companyExamples,
  positionExamples,
  publicJobExamples,
} from "./preview-fixtures";

type Panel =
  | "companies"
  | "positions"
  | "candidates"
  | "document"
  | "login"
  | "controls"
  | "browse"
  | "apply";
const panelLabels: Record<Panel, string> = {
  companies: "Công ty",
  positions: "Vị trí",
  candidates: "Ứng viên",
  document: "PDF và đánh giá",
  login: "Đăng nhập",
  controls: "Thành phần",
  browse: "Việc làm",
  apply: "Ứng tuyển",
};
const panelDescriptions: Record<Panel, string> = {
  companies: "Bảng và biểu mẫu dùng chung cho hồ sơ công ty.",
  positions: "Vị trí, nội dung JD và trạng thái bản nháp.",
  candidates: "Hồ sơ ứng viên và bước tuyển dụng được tách riêng.",
  document: "Bố cục tài liệu, bằng chứng và đánh giá riêng biệt.",
  login: "Biểu mẫu nhận diện nhân viên trước khi mở dữ liệu.",
  controls: "Thao tác, thông báo và lựa chọn hiển thị dùng chung.",
  browse: "Tìm vị trí và xem thông tin đã được công bố.",
  apply: "Thông tin liên hệ, PDF và mục đích tuyển dụng.",
};

function ExampleFeedback({ state }: { state: ExampleState }) {
  if (state === "ready") return null;
  const details: Record<Exclude<ExampleState, "ready">, string> = {
    loading: "Giữ bố cục trong lúc chờ. Thao tác gửi được khóa để tránh lặp.",
    empty: "Chưa có mục nào trong ví dụ này. Bạn có thể quay lại nội dung mẫu.",
    validation:
      "Thông báo được đặt cạnh trường cần sửa và có liên kết nhãn rõ ràng.",
    denied: "Ẩn nội dung khi quyền truy cập không còn hợp lệ.",
    expired: "Ẩn nội dung của phiên cũ và yêu cầu đăng nhập lại.",
    conflict:
      "Giữ nội dung đang nhập; yêu cầu đọc phiên bản hiện tại trước khi thử lại.",
    unavailable:
      "Giữ nguyên chế độ làm việc. Không tự chuyển sang dữ liệu cục bộ.",
    confirmed:
      "Mẫu cách trình bày phản hồi đã được máy chủ xác nhận. Không có thao tác thật ở đây.",
  };
  const kind =
    state === "loading"
      ? "loading"
      : state === "empty"
        ? "empty"
        : state === "denied" || state === "expired"
          ? "denied"
          : state === "conflict"
            ? "conflict"
            : state === "confirmed"
              ? "success"
              : "error";
  return (
    <StateNotice kind={kind} title={exampleStateLabels[state]} preview>
      {details[state]}
    </StateNotice>
  );
}

export function PresentationControls() {
  const { preference, change } = usePresentation();
  return (
    <div className="cv-preferences">
      <Field label="Giao diện">
        <Select
          value={preference.theme}
          onChange={(event) => {
            change({ ...preference, theme: event.target.value });
          }}
        >
          <option value="system">Theo hệ thống</option>
          <option value="light">Sáng</option>
          <option value="dark">Tối</option>
        </Select>
      </Field>
      <Field label="Khoảng cách">
        <Select
          value={preference.density}
          onChange={(event) => {
            change({ ...preference, density: event.target.value });
          }}
        >
          <option value="comfortable">Thoáng</option>
          <option value="compact">Gọn</option>
        </Select>
      </Field>
    </div>
  );
}

function FormExample({
  kind,
  state,
}: {
  kind: "login" | "company" | "position" | "candidate" | "apply";
  state: ExampleState;
}) {
  const [name, setName] = useState("");
  const [secondary, setSecondary] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [fileName, setFileName] = useState("");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const fileId = useId();
  useEffect(() => {
    if (Object.keys(errors).length)
      form.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
  }, [errors]);
  const blocked = state === "loading";
  const nameLabel =
    kind === "login"
      ? "Tên đăng nhập"
      : kind === "company"
        ? "Tên công ty"
        : kind === "position"
          ? "Tên vị trí"
          : "Họ và tên";
  const secondaryLabel =
    kind === "login"
      ? "Mật khẩu"
      : kind === "apply"
        ? "Email"
        : kind === "candidate"
          ? "Nguồn hồ sơ"
          : kind === "position"
            ? "Địa điểm"
            : "Thông tin liên hệ mẫu";
  function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    const next: Record<string, string> = {};
    if (!name.trim())
      next["name"] = `Nhập ${nameLabel.toLocaleLowerCase("vi")}.`;
    if (kind === "login" && !secondary)
      next["secondary"] = "Nhập mật khẩu mẫu, không dùng mật khẩu thật.";
    if (kind === "apply") {
      if (!secondary.trim() && !phone.trim())
        next["secondary"] = "Cung cấp email hoặc số điện thoại mẫu.";
      const email = form.current?.querySelector<HTMLInputElement>(
        'input[type="email"]',
      );
      if (secondary && email && !email.validity.valid)
        next["secondary"] = "Kiểm tra định dạng email mẫu.";
      if (!fileName)
        next["file"] = "Chọn tệp PDF tổng hợp để xem mẫu biểu mẫu.";
      if (!consent)
        next["consent"] = "Ví dụ yêu cầu chấp thuận mục đích tuyển dụng.";
    }
    setErrors(next);
    setFeedback(Object.keys(next).length === 0);
  }
  return (
    <form
      ref={form}
      onSubmit={submit}
      noValidate
      className="cv-form-example"
      aria-label={`Biểu mẫu ${panelLabels[kind === "company" ? "companies" : kind === "position" ? "positions" : kind === "candidate" ? "candidates" : kind]} mẫu`}
    >
      <div className="cv-form-heading">
        <h2>
          {kind === "login"
            ? "Đăng nhập nhân viên"
            : kind === "apply"
              ? "Thông tin ứng tuyển"
              : "Thông tin mẫu"}
        </h2>
        <p>Chỉ kiểm tra cách tương tác. Không gửi hoặc lưu thông tin.</p>
      </div>
      {Object.keys(errors).length > 0 && (
        <StateNotice kind="error" title="Cần bổ sung thông tin">
          Kiểm tra các trường có thông báo bên dưới.
        </StateNotice>
      )}
      <TextField
        label={nameLabel}
        value={name}
        onChange={setName}
        required
        error={errors["name"]}
      />
      <TextField
        label={secondaryLabel}
        value={secondary}
        onChange={setSecondary}
        type={
          kind === "login" ? "password" : kind === "apply" ? "email" : "text"
        }
        required={kind === "login"}
        error={errors["secondary"]}
        hint={
          kind === "login"
            ? "Không dùng thông tin đăng nhập thật trong bản mẫu."
            : kind === "apply"
              ? "Email hoặc số điện thoại là bắt buộc trong luồng thật."
              : undefined
        }
      />
      {kind === "apply" && (
        <TextField label="Số điện thoại" value={phone} onChange={setPhone} />
      )}
      {kind !== "login" && (
        <TextField
          label={kind === "position" ? "Nội dung JD mẫu" : "Ghi chú mẫu"}
          value={notes}
          onChange={setNotes}
          multiline
        />
      )}
      {kind === "apply" && (
        <>
          <Field
            label={{ children: "CV dạng PDF", htmlFor: fileId }}
            required
            validationState={errors["file"] ? "error" : "none"}
            validationMessage={
              errors["file"]
                ? { id: `${fileId}-error`, children: errors["file"] }
                : null
            }
            hint={{
              id: `${fileId}-hint`,
              children:
                "Chỉ xem tên tệp. Không đọc, tải lên hoặc phân tích PDF.",
            }}
          >
            <input
              id={fileId}
              aria-label="CV dạng PDF"
              type="file"
              accept=".pdf,application/pdf"
              aria-required="true"
              aria-invalid={errors["file"] ? true : undefined}
              aria-describedby={`${fileId}-hint${errors["file"] ? ` ${fileId}-error` : ""}`}
              onChange={(event) => {
                setFileName(event.target.files?.[0]?.name ?? "");
              }}
            />
          </Field>
          {fileName && (
            <p className="cv-file-name">
              Tệp được chọn trong ví dụ: {fileName}
            </p>
          )}
          <Field
            validationState={errors["consent"] ? "error" : "none"}
            validationMessage={errors["consent"] ?? null}
            hint="Nội dung và phiên bản chính sách thật phải do máy chủ cung cấp ở phase nộp hồ sơ."
          >
            <Checkbox
              label="Ví dụ chấp thuận mục đích tuyển dụng"
              checked={consent}
              onChange={(_, data) => {
                setConsent(data.checked === true);
              }}
            />
          </Field>
        </>
      )}
      {feedback && (
        <StateNotice kind="info" title="Ví dụ phản hồi biểu mẫu">
          Không có thông tin đăng nhập, hồ sơ hay chấp thuận nào được gửi hoặc
          lưu.
        </StateNotice>
      )}
      <div className="cv-form-actions">
        <Button appearance="primary" type="submit" disabled={blocked}>
          Xem phản hồi
        </Button>
        <span className="cv-muted">Thao tác mẫu</span>
      </div>
    </form>
  );
}

function RecordsExample({
  panel,
  state,
}: {
  panel: "companies" | "positions" | "candidates";
  state: ExampleState;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<PreviewRecord | null>(null);
  const [feedback, setFeedback] = useState(false);
  const records =
    panel === "companies"
      ? companyExamples
      : panel === "positions"
        ? positionExamples
        : candidateExamples;
  const filtered =
    state === "empty"
      ? []
      : records.filter((row) =>
          row.name
            .toLocaleLowerCase("vi")
            .includes(query.toLocaleLowerCase("vi")),
        );
  return (
    <>
      <div className="cv-table-toolbar">
        <Field label={`Tìm ${panelLabels[panel].toLocaleLowerCase("vi")} mẫu`}>
          <Input
            value={query}
            contentBefore={<MagnifyingGlassIcon aria-hidden="true" />}
            onChange={(_, data) => {
              setQuery(data.value);
              setSelected(null);
            }}
          />
        </Field>
        <ReviewDialog
          trigger="Thêm mẫu"
          title={`Biểu mẫu ${panelLabels[panel].toLocaleLowerCase("vi")}`}
          onConfirm={() => {
            setFeedback(true);
          }}
        >
          <p>
            Ví dụ cửa sổ có khóa focus. Enter kích hoạt nút, Escape đóng và trả
            focus về nút mở.
          </p>
          <FormExample
            kind={
              panel === "companies"
                ? "company"
                : panel === "positions"
                  ? "position"
                  : "candidate"
            }
            state={state}
          />
        </ReviewDialog>
      </div>
      {feedback && (
        <StateNotice kind="info" title="Phản hồi mẫu">
          Không có bản ghi nào được tạo.
        </StateNotice>
      )}
      {state === "loading" ? (
        <div
          className="cv-skeleton"
          role="status"
          aria-label="Ví dụ bảng đang tải"
        >
          <div />
          <div />
          <div />
        </div>
      ) : filtered.length ? (
        <RecordTable
          title={`Danh sách ${panelLabels[panel].toLocaleLowerCase("vi")} mẫu`}
          records={filtered}
          onSelect={setSelected}
        />
      ) : (
        <StateNotice kind="empty" title="Chưa có mục phù hợp">
          Đổi từ khóa hoặc quay lại nội dung mẫu.
        </StateNotice>
      )}
      {selected && (
        <section className="cv-record-detail" aria-label="Chi tiết mẫu">
          <div className="cv-detail-header">
            <h2>{selected.name}</h2>
            <Button
              onClick={() => {
                setSelected(null);
              }}
            >
              Đóng chi tiết
            </Button>
          </div>
          <p>{selected.description}</p>
          <FormExample
            kind={
              panel === "companies"
                ? "company"
                : panel === "positions"
                  ? "position"
                  : "candidate"
            }
            state={state}
          />
        </section>
      )}
    </>
  );
}

function DocumentExample() {
  return (
    <ReviewPane
      document={
        <>
          <div className="cv-document-toolbar">
            <FileTextIcon aria-hidden="true" />
            <strong>Tài liệu tổng hợp</strong>
            <span>Mẫu bố cục</span>
          </div>
          <article className="cv-document-page">
            <h2>Hồ sơ mẫu</h2>
            <p>Nguyễn An Minh (nhân vật tổng hợp)</p>
            <h3>Kinh nghiệm</h3>
            <p>
              Ví dụ nội dung văn bản và vị trí bằng chứng. Đây là thành phần
              giao diện, không phải PDF đã được tải hoặc phân tích.
            </p>
            <mark>Đoạn bằng chứng mẫu cần được nhân viên kiểm tra.</mark>
            <h3>Thông tin chưa xác nhận</h3>
            <p>
              Chi tiết công việc và thời gian cần được kiểm tra với ứng viên.
            </p>
          </article>
        </>
      }
      evidence={
        <>
          <h2>Đánh giá và bằng chứng</h2>
          <StateNotice kind="info" title="Chưa đủ thông tin">
            Unknown được hiển thị là chưa xác định. Không có tổng điểm hoặc kết
            quả tính toán trong mẫu.
          </StateNotice>
          <dl className="cv-evidence-list">
            <div>
              <dt>Tiêu chí công việc</dt>
              <dd>Ví dụ kỹ năng đã được yêu cầu trong JD</dd>
            </div>
            <div>
              <dt>Đánh giá</dt>
              <dd>Chưa xác định</dd>
            </div>
            <div>
              <dt>Điều kiện bắt buộc</dt>
              <dd>Chưa xác định, tách riêng tổng điểm</dd>
            </div>
            <div>
              <dt>Bước tuyển dụng</dt>
              <dd>Đã nhận (mẫu). Nhân viên quyết định bước tiếp theo.</dd>
            </div>
          </dl>
          <h3>Thông tin cần làm rõ</h3>
          <p>
            Mẫu câu hỏi trung tính: Bạn có thể mô tả trách nhiệm ở công việc
            được nêu trong hồ sơ?
          </p>
          <p className="cv-muted">
            Không chạy AI, xác nhận sự thật, thay đổi điểm hoặc bước tuyển dụng.
          </p>
        </>
      }
    />
  );
}

function BrowseExample({
  openApply,
  state,
}: {
  openApply: () => void;
  state: ExampleState;
}) {
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("all");
  const [detail, setDetail] = useState<string | null>(null);
  const jobs =
    state === "empty"
      ? []
      : publicJobExamples.filter(
          (job) =>
            job.title
              .toLocaleLowerCase("vi")
              .includes(query.toLocaleLowerCase("vi")) &&
            (location === "all" || location === job.location),
        );
  return (
    <>
      <div className="cv-public-filters">
        <Field label="Tìm việc làm mẫu">
          <Input
            value={query}
            contentBefore={<MagnifyingGlassIcon aria-hidden="true" />}
            onChange={(_, data) => {
              setQuery(data.value);
            }}
          />
        </Field>
        <Field label="Địa điểm">
          <Select
            value={location}
            onChange={(event) => {
              setLocation(event.target.value);
            }}
          >
            <option value="all">Tất cả địa điểm mẫu</option>
            {publicJobExamples.map((job) => (
              <option key={job.key} value={job.location}>
                {job.location}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {jobs.length ? (
        <div className="cv-job-list">
          {jobs.map((job) => (
            <article className="cv-job-row" key={job.key}>
              <div>
                <h2>{job.title}</h2>
                <p>{job.company}</p>
                <ul className="cv-job-meta">
                  <li>{job.location}</li>
                  <li>{job.arrangement}</li>
                  <li>{job.type}</li>
                </ul>
                {detail === job.key && <p>{job.description}</p>}
              </div>
              <div className="cv-job-actions">
                <Button
                  icon={<ChevronRightIcon />}
                  iconPosition="after"
                  onClick={() => {
                    setDetail(detail === job.key ? null : job.key);
                  }}
                >
                  Xem JD mẫu
                </Button>
                <Button appearance="primary" onClick={openApply}>
                  Xem biểu mẫu
                </Button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <StateNotice kind="empty" title="Chưa có vị trí phù hợp">
          Đổi từ khóa hoặc địa điểm trong ví dụ.
        </StateNotice>
      )}
    </>
  );
}

function ControlExamples() {
  const [feedback, setFeedback] = useState("");
  return (
    <section className="cv-control-examples">
      <h2>Thao tác và thông báo</h2>
      <div className="cv-action-row">
        <Button
          appearance="primary"
          onClick={() => {
            setFeedback("Đã kích hoạt nút chính trong mẫu.");
          }}
        >
          Thao tác chính
        </Button>
        <Button
          onClick={() => {
            setFeedback("Đã kích hoạt nút phụ trong mẫu.");
          }}
        >
          Thao tác phụ
        </Button>
        <Button disabled>Đang chờ</Button>
      </div>
      {feedback && (
        <StateNotice kind="info" title="Phản hồi nút mẫu">
          {feedback}
        </StateNotice>
      )}
      <StateNotice kind="info" title="Thông tin có ngữ cảnh">
        Nhãn, biểu tượng và nội dung cùng thể hiện ý nghĩa.
      </StateNotice>
      <StateNotice kind="error" title="Thông báo lỗi mẫu">
        Chỉ nêu việc cần sửa. Không hiển thị SQL, bí mật hay nội dung CV.
      </StateNotice>
      <ReviewDialog
        trigger="Mở cửa sổ mẫu"
        title="Kiểm tra thao tác bàn phím"
        onConfirm={() => {
          setFeedback("Đã kích hoạt phản hồi cửa sổ mẫu.");
        }}
      >
        <p>
          Tab và Shift+Tab giữ focus trong cửa sổ. Escape đóng và trả focus về
          nút mở.
        </p>
      </ReviewDialog>
    </section>
  );
}

export function DesignPreview({ surface }: { surface: "desktop" | "public" }) {
  const panels: Panel[] =
    surface === "desktop"
      ? [
          "companies",
          "positions",
          "candidates",
          "document",
          "login",
          "controls",
        ]
      : ["browse", "apply"];
  const [panel, setPanel] = useState<Panel>(
    surface === "desktop" ? "companies" : "browse",
  );
  const [state, setState] = useState<ExampleState>("ready");
  const hidden = state === "denied" || state === "expired";
  function choose(next: Panel) {
    setPanel(next);
    setState("ready");
  }
  return (
    <div className={`cv-design-preview cv-preview-${surface}`}>
      <PreviewBoundary />
      <PatternTabs
        selected={panel}
        label={surface === "desktop" ? "Ví dụ desktop" : "Ví dụ website"}
        items={panels.map((item) => ({ key: item, label: panelLabels[item] }))}
        onSelect={(key) => {
          const next = panels.find((item) => item === key);
          if (next) choose(next);
        }}
      />
      {panels
        .filter((item) => item !== panel)
        .map((item) => (
          <section
            key={item}
            hidden
            role="tabpanel"
            id={`design-panel-${item}`}
            aria-labelledby={`design-tab-${item}`}
          />
        ))}
      <section
        role="tabpanel"
        id={`design-panel-${panel}`}
        aria-labelledby={`design-tab-${panel}`}
      >
        <header className="cv-pattern-heading">
          <h1>{panelLabels[panel]}</h1>
          <p>{panelDescriptions[panel]}</p>
        </header>
        <div className="cv-example-options">
          <Field label="Ví dụ trạng thái">
            <Select
              value={state}
              onChange={(event) => {
                setState(readExampleState(event.target.value));
              }}
            >
              {exampleStates.map((item) => (
                <option key={item} value={item}>
                  {exampleStateLabels[item]}
                </option>
              ))}
            </Select>
          </Field>
          {panel === "controls" && <PresentationControls />}
        </div>
        <ExampleFeedback state={state} />
        {!hidden && (
          <div
            key={panel}
            className="cv-pattern-content"
            aria-busy={state === "loading"}
          >
            {panel === "companies" ||
            panel === "positions" ||
            panel === "candidates" ? (
              <RecordsExample panel={panel} state={state} />
            ) : panel === "document" ? (
              <DocumentExample />
            ) : panel === "login" ? (
              <div className="cv-login-layout">
                <FormExample kind="login" state={state} />
                <aside>
                  <h2>Không gian nhân viên</h2>
                  <p>
                    Chỉ luồng xác thực thật mới mở dữ liệu. Mẫu không chọn cơ
                    quan, tạo phiên hoặc đổi chế độ làm việc.
                  </p>
                </aside>
              </div>
            ) : panel === "controls" ? (
              <ControlExamples />
            ) : panel === "browse" ? (
              <BrowseExample
                state={state}
                openApply={() => {
                  choose("apply");
                }}
              />
            ) : (
              <div className="cv-apply-layout">
                <FormExample kind="apply" state={state} />
                <aside>
                  <h2>Vị trí mẫu</h2>
                  <p>Kỹ sư phát triển ứng dụng Windows</p>
                  <p>
                    Thông tin công bố, giới hạn PDF và chính sách thật do máy
                    chủ cung cấp.
                  </p>
                </aside>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
