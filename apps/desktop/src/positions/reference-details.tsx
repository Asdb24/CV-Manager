import { useEffect, useId, useState, type ReactNode } from "react";
import {
  IconCheck,
  IconLoader2,
  IconSearch,
  IconShieldCheck,
} from "@tabler/icons-react";
import type {
  JD,
  Position,
  PositionPage,
  Rubric,
} from "@cv/api-client/position";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Checkbox } from "@cv/ui/reference/components/ui/checkbox";
import { Input } from "@cv/ui/reference/components/ui/input";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@cv/ui/reference/components/ui/tabs";
import "./reference-details.css";

export type LivePositionDetailsProps = {
  page: PositionPage | null;
  position: Position | null;
  jds: JD[];
  rubrics: Rubric[];
  selected: string | null;
  search: string;
  loading: boolean;
  unavailable: boolean;
  disabled: boolean;
  onSearch: (value: string) => void;
  onSelect: (id: string | null) => void;
  onNextPage: () => void;
  onFirstPage: () => void;
  hasPreviousPage: boolean;
  includeArchived: boolean;
  onArchived: (value: boolean) => void;
  authoring: ReactNode;
};

function statusLabel(status: JD["status"]): string {
  if (status === "approved") return "Đã duyệt";
  if (status === "draft") return "Bản nháp";
  return "Chưa ghi nhận trạng thái";
}

/** Presentation only. The host owns authority, reads, drafts and commands. */
export function LivePositionDetails({
  page,
  position,
  jds,
  rubrics,
  selected,
  search,
  loading,
  unavailable,
  disabled,
  onSearch,
  onSelect,
  onNextPage,
  onFirstPage,
  hasPreviousPage,
  includeArchived,
  onArchived,
  authoring,
}: LivePositionDetailsProps) {
  const id = useId();
  const [query, setQuery] = useState(search);
  const [tab, setTab] = useState("description");
  useEffect(() => {
    setQuery(search);
  }, [search]);
  useEffect(() => {
    setTab("description");
  }, [selected]);

  if (unavailable) {
    return (
      <section
        className="positions-detail live-position-details detail-empty"
        role="alert"
      >
        <IconShieldCheck size={28} aria-hidden="true" />
        <h2>Chưa thể hiển thị dữ liệu vị trí</h2>
        <p>Kiểm tra phiên, quyền truy cập và kết nối trước khi tiếp tục.</p>
      </section>
    );
  }
  const current = !loading && position?.id === selected ? position : null;
  const jd = current
    ? jds.find(
        (item) =>
          item.id === current.current_jd_id && item.position_id === current.id,
      )
    : undefined;
  const rubric = current
    ? rubrics.find(
        (item) =>
          item.id === current.readiness.rubric_id &&
          item.position_id === current.id,
      )
    : undefined;
  const matchingRubric =
    rubric && rubric.definition.jd_id === current?.current_jd_id
      ? rubric
      : undefined;
  function clearSearch() {
    if (disabled) return;
    setQuery("");
    onSearch("");
  }

  return (
    <div className="positions-detail live-position-details" aria-busy={loading}>
      <form
        className="positions-toolbar"
        aria-label="Tìm vị trí tuyển dụng"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) onSearch(query);
        }}
      >
        <label className="position-search" htmlFor={`${id}-search`}>
          <IconSearch size={18} aria-hidden="true" />
          <span className="sr-only">Tìm vị trí tuyển dụng</span>
          <Input
            id={`${id}-search`}
            type="search"
            value={query}
            maxLength={page?.constraints.search_characters}
            disabled={disabled}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            placeholder="Nhập tên vị trí"
          />
        </label>
        <Button type="submit" variant="outline" disabled={disabled}>
          Tìm
        </Button>
        <span role="status">
          {loading
            ? "Đang đọc danh sách vị trí…"
            : page
              ? `${String(page.items.length)} vị trí trong trang hiện tại`
              : "Chưa có trang vị trí được tải"}
        </span>
      </form>
      <div className="live-position-filters">
        <Checkbox
          id={`${id}-archived`}
          checked={includeArchived}
          disabled={disabled}
          onCheckedChange={(checked) => {
            onArchived(checked === true);
          }}
        />
        <label htmlFor={`${id}-archived`}>Gồm vị trí đã lưu trữ</label>
        {search && !loading && !!page?.items.length && (
          <Button
            type="button"
            variant="link"
            disabled={disabled}
            onClick={clearSearch}
          >
            Xóa từ khóa vị trí
          </Button>
        )}
      </div>
      <div className="positions-workbench">
        <section
          className="position-master"
          aria-labelledby={`${id}-list-heading`}
        >
          <h2 id={`${id}-list-heading`}>Danh sách vị trí</h2>
          <div className="staff-position-list">
            {!loading &&
              page?.items.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={`staff-position-item ${selected === item.id ? "is-current" : ""}`}
                  aria-pressed={selected === item.id}
                  disabled={disabled}
                  onClick={() => {
                    onSelect(item.id);
                  }}
                >
                  <span className="staff-position-team">
                    {item.archived_at ? "Đã lưu trữ" : "Đang hoạt động"}
                  </span>
                  <strong>{item.title}</strong>
                  <span className="staff-position-tools">
                    {item.readiness.rubric_id
                      ? "Đã có bộ tiêu chí hiện hành"
                      : "Chưa có bộ tiêu chí hiện hành"}
                  </span>
                  <span className="staff-position-bottom">
                    <span>Phiên bản {item.revision}</span>
                    {selected === item.id && (
                      <span>
                        <IconCheck size={15} aria-hidden="true" />
                        Đang xem
                      </span>
                    )}
                  </span>
                </button>
              ))}
          </div>
          {loading ? (
            <div className="detail-empty" role="status">
              <IconLoader2
                size={28}
                className="pending-spinner"
                aria-hidden="true"
              />
              <h3>Đang đọc danh sách vị trí…</h3>
            </div>
          ) : !page ? (
            <div className="detail-empty" role="status">
              <h3>Chưa có dữ liệu vị trí</h3>
              <p>Chọn công ty trong phạm vi quyền truy cập để đọc danh sách.</p>
            </div>
          ) : (
            !page.items.length && (
              <div className="detail-empty" role="status">
                <IconSearch size={28} aria-hidden="true" />
                <h3>
                  {search
                    ? "Không có vị trí khớp từ khóa"
                    : "Chưa có vị trí trong trang hiện tại"}
                </h3>
                <p>
                  {search
                    ? "Thử tên vị trí khác hoặc xóa từ khóa."
                    : "Bạn có thể quản lý vị trí trong phần bên dưới."}
                </p>
                {search && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disabled}
                    onClick={clearSearch}
                  >
                    Xóa từ khóa vị trí
                  </Button>
                )}
              </div>
            )
          )}
          <div
            className="live-position-pagination"
            aria-label="Phân trang vị trí"
          >
            <Button
              type="button"
              variant="outline"
              disabled={disabled || loading || !hasPreviousPage}
              onClick={onFirstPage}
            >
              Trang đầu
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || loading || !page?.next_after}
              onClick={onNextPage}
            >
              Trang tiếp
            </Button>
          </div>
        </section>
        {current ? (
          <article
            className="staff-position-detail"
            aria-labelledby={`${id}-title`}
          >
            <header className="staff-position-header">
              <p className="detail-overline">Thông tin vị trí</p>
              <h2 id={`${id}-title`}>{current.title}</h2>
              <p>
                Phiên bản {current.revision}. Điểm theo vị trí chưa khả dụng.
              </p>
              <dl className="position-facts">
                <div>
                  <dt>Trạng thái</dt>
                  <dd>
                    {current.archived_at ? "Đã lưu trữ" : "Đang hoạt động"}
                  </dd>
                </div>
                <div>
                  <dt>Mô tả công việc</dt>
                  <dd>
                    {jd
                      ? `Phiên bản ${String(jd.version)} · ${statusLabel(jd.status)}`
                      : current.current_jd_id
                        ? "Phiên bản hiện tại chưa được tải"
                        : "Chưa có mô tả hiện tại"}
                  </dd>
                </div>
                <div>
                  <dt>Bộ tiêu chí</dt>
                  <dd>
                    {rubric
                      ? `Phiên bản ${String(rubric.version)} · ${statusLabel(rubric.status)}`
                      : current.readiness.rubric_id
                        ? "Phiên bản hiện tại chưa được tải"
                        : "Chưa có bộ tiêu chí hiện hành"}
                  </dd>
                </div>
              </dl>
            </header>
            <Tabs
              value={tab}
              onValueChange={setTab}
              className="review-tabs position-detail-tabs"
            >
              <TabsList variant="line" aria-label="Chi tiết vị trí tuyển dụng">
                <TabsTrigger value="description">Mô tả</TabsTrigger>
                <TabsTrigger value="criteria">Tiêu chí</TabsTrigger>
                <TabsTrigger value="applicants">Hồ sơ</TabsTrigger>
              </TabsList>
              <TabsContent value="description">
                <section className="staff-job-section">
                  <h3>Mô tả công việc hiện tại</h3>
                  {jd ? (
                    <>
                      <p className="live-position-content">{jd.content}</p>
                      <dl className="live-position-provenance">
                        <div>
                          <dt>Nguồn</dt>
                          <dd>{jd.source}</dd>
                        </div>
                        <div>
                          <dt>Người ghi nhận</dt>
                          <dd>{jd.author_id}</dd>
                        </div>
                        <div>
                          <dt>Ngày tham chiếu</dt>
                          <dd>{jd.reference_date ?? "Chưa ghi nhận"}</dd>
                        </div>
                      </dl>
                    </>
                  ) : (
                    <p className="detail-muted">
                      {current.current_jd_id
                        ? "Phiên bản JD hiện tại chưa được tải trong dữ liệu đang có. Xem phần quản lý để đọc đúng phiên bản; không thay bằng một bản lịch sử khác."
                        : "Vị trí chưa có mô tả công việc hiện tại. Bạn có thể soạn JD trong phần quản lý."}
                    </p>
                  )}
                </section>
              </TabsContent>
              <TabsContent value="criteria">
                <section className="staff-job-section">
                  <h3>
                    {matchingRubric
                      ? matchingRubric.definition.title
                      : "Bộ tiêu chí hiện hành"}
                  </h3>
                  {matchingRubric ? (
                    <>
                      <p className="detail-muted">
                        Phiên bản {matchingRubric.version} ·{" "}
                        {statusLabel(matchingRubric.status)}. Định nghĩa chưa đủ
                        điều kiện thực thi chấm điểm; không suy ra điểm ứng
                        viên.
                      </p>
                      <div className="position-criteria-list">
                        {matchingRubric.definition.criteria.map((criterion) => (
                          <div key={criterion.key}>
                            <span>
                              <strong>{criterion.title}</strong>
                              <small>{criterion.description}</small>
                              <small>
                                Yêu cầu bằng chứng:{" "}
                                {criterion.evidence_requirement}
                              </small>
                              <small>
                                {criterion.mandatory
                                  ? "Tiêu chí bắt buộc"
                                  : "Tiêu chí không bắt buộc"}
                              </small>
                            </span>
                            <strong>{criterion.weight}%</strong>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="detail-muted">
                      {rubric
                        ? "Bộ tiêu chí đã đọc không khớp JD hiện tại. Xem lịch sử trong phần quản lý trước khi sử dụng."
                        : current.readiness.rubric_id
                          ? "Bộ tiêu chí hiện hành chưa được tải trong dữ liệu đang có. Không thay bằng một phiên bản lịch sử khác."
                          : "Vị trí chưa có bộ tiêu chí hiện hành. Chưa có điểm theo vị trí."}
                    </p>
                  )}
                </section>
              </TabsContent>
              <TabsContent value="applicants">
                <section className="staff-job-section">
                  <h3>Hồ sơ gắn với vị trí</h3>
                  <p className="detail-muted">
                    Chưa có chức năng đọc liên kết hồ sơ với vị trí. Không suy
                    ra liên kết hoặc số hồ sơ từ tên vị trí.
                  </p>
                </section>
              </TabsContent>
            </Tabs>
            <footer className="position-detail-footer">
              <IconShieldCheck size={18} aria-hidden="true" />
              <p>
                Thông tin được đọc từ máy chủ. Bộ tiêu chí không phải kết quả
                đánh giá; không tự liên kết hồ sơ hoặc suy ra điểm.
              </p>
            </footer>
          </article>
        ) : (
          <section className="staff-position-detail detail-empty" role="status">
            <h2>
              {loading
                ? "Đang đọc dữ liệu vị trí…"
                : selected
                  ? "Chưa đọc được vị trí đã chọn"
                  : "Chọn vị trí để xem chi tiết"}
            </h2>
            <p>
              {loading
                ? "Chi tiết sẽ hiển thị sau khi dữ liệu hiện tại được đọc xong."
                : selected
                  ? "Chi tiết hiện có không khớp vị trí đang chọn. Không hiển thị lại dữ liệu của vị trí trước."
                  : "Chọn một vị trí trong danh sách hoặc mở phần quản lý để tạo vị trí mới."}
            </p>
          </section>
        )}
      </div>
      <details className="live-position-authoring">
        <summary>Quản lý vị trí, JD và bộ tiêu chí</summary>
        {authoring}
      </details>
    </div>
  );
}
