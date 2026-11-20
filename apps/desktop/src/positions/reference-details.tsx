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
import { formatDate } from "../format";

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
  canCreate: boolean;
  onCreate: () => void;
  onRefresh: () => void;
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
  canCreate,
  onCreate,
  onRefresh,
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
        <p>
          Kiểm tra kết nối và đăng nhập lại. Nếu vẫn không xem được, liên hệ
          quản trị viên để kiểm tra quyền truy cập.
        </p>
        <Button
          variant="outline"
          disabled={disabled || loading}
          onClick={onRefresh}
        >
          Tải lại vị trí
        </Button>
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
      <div className="live-position-topbar">
        {selected && canCreate && (
          <Button
            type="button"
            disabled={disabled || loading}
            onClick={onCreate}
          >
            Tạo vị trí mới
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={disabled || loading}
          onClick={onRefresh}
        >
          Tải lại vị trí
        </Button>
      </div>
      {!selected && <div className="live-position-create">{authoring}</div>}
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
            ? "Đang tải danh sách vị trí…"
            : page
              ? `${String(page.items.length)} vị trí trong trang hiện tại`
              : "Chưa tải danh sách vị trí"}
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
                // ai-design-check-ignore-next-line use-shared-components -- a full-width row with a title and meta lines, not a Button variant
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
              <h3>Đang tải danh sách vị trí…</h3>
            </div>
          ) : !page ? (
            <div className="detail-empty" role="status">
              <h3>Chưa có dữ liệu vị trí</h3>
              <p>Chọn một công ty bạn được phép xem để tải danh sách vị trí.</p>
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
                    : "Tạo vị trí ở đầu trang hoặc kiểm tra bộ lọc lưu trữ."}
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
                          <dd>
                            Chưa có tên hiển thị
                            <details className="record-technical-details">
                              <summary>Thông tin người ghi nhận</summary>
                              <p>Mã người ghi nhận: {jd.author_id}</p>
                            </details>
                          </dd>
                        </div>
                        <div>
                          <dt>Ngày tham chiếu</dt>
                          <dd>{formatDate(jd.reference_date)}</dd>
                        </div>
                      </dl>
                    </>
                  ) : (
                    <p className="detail-muted">
                      {current.current_jd_id
                        ? "Chưa tải được mô tả công việc hiện tại. Mở phần quản lý bên dưới để xem đúng phiên bản."
                        : "Chưa có mô tả công việc hiện tại. Mở phần quản lý bên dưới để soạn mô tả."}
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
                        {statusLabel(matchingRubric.status)}. Chức năng chấm
                        điểm chưa khả dụng; bộ tiêu chí này chưa có điểm ứng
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
                        ? "Bộ tiêu chí không khớp mô tả công việc hiện tại. Mở phần quản lý bên dưới để kiểm tra lịch sử trước khi sử dụng."
                        : current.readiness.rubric_id
                          ? "Chưa tải được bộ tiêu chí hiện hành. Mở phần quản lý bên dưới để xem đúng phiên bản."
                          : "Vị trí chưa có bộ tiêu chí hiện hành. Chưa có điểm theo vị trí."}
                    </p>
                  )}
                </section>
              </TabsContent>
              <TabsContent value="applicants">
                <section className="staff-job-section">
                  <h3>Hồ sơ gắn với vị trí</h3>
                  <p className="detail-muted">
                    Chức năng xem hồ sơ theo vị trí chưa khả dụng. Chưa có danh
                    sách hoặc số hồ sơ được xác nhận cho vị trí này.
                  </p>
                </section>
              </TabsContent>
            </Tabs>
            <footer className="position-detail-footer">
              <IconShieldCheck size={18} aria-hidden="true" />
              <p>
                Bộ tiêu chí chưa phải kết quả đánh giá. Hồ sơ và điểm theo vị
                trí chưa khả dụng.
              </p>
            </footer>
          </article>
        ) : (
          <section className="staff-position-detail detail-empty" role="status">
            <h2>
              {loading
                ? "Đang tải thông tin vị trí…"
                : selected
                  ? "Chưa tải được vị trí đã chọn"
                  : "Chọn vị trí để xem chi tiết"}
            </h2>
            <p>
              {loading
                ? "Đang tải chi tiết cho vị trí bạn đã chọn."
                : selected
                  ? "Chọn lại vị trí trong danh sách để tải chi tiết. Nếu vẫn lỗi, kiểm tra kết nối và đăng nhập lại."
                  : "Chọn một vị trí trong danh sách hoặc tạo vị trí ở đầu trang."}
            </p>
          </section>
        )}
      </div>
      {selected && (
        <details className="live-position-authoring">
          <summary>Quản lý vị trí, mô tả công việc và bộ tiêu chí</summary>
          {authoring}
        </details>
      )}
    </div>
  );
}
