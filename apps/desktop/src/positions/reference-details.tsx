import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  IconArchive,
  IconEdit,
  IconRefresh,
  IconRestore,
  IconSearch,
  IconShieldCheck,
} from "@tabler/icons-react";
import type {
  JD,
  Position,
  PositionPage,
  Rubric,
} from "@cv/api-client/position";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@cv/ui/components/ui/tabs";
import { formatDate } from "../format";
import { positionNextStep, positionStatusBadge } from "./readiness";
import { PositionMasterList } from "./reference-master-list";
import { usePositionTab, type PositionTab } from "./use-position-tab";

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
  canWrite?: boolean;
  canIntake?: boolean | undefined;
  companyArchived?: boolean;
  dirty?: boolean;
  requestedTab?: PositionTab | null | undefined;
  jdPanel?: ReactNode;
  sourcesPanel?: ReactNode;
  rubricPanel?: ReactNode;
  currentRubricHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  applicants: ReactNode;
  onSearch: (value: string) => void;
  onSelect: (id: string | null) => void;
  onNextPage: () => void;
  onFirstPage: () => void;
  hasPreviousPage: boolean;
  includeArchived: boolean;
  onArchived: (value: boolean) => void;
  onRefresh: () => void;
  onOpenJd?: (() => void) | undefined;
  onRename?: () => void;
  onArchive?: () => void;
  onRestore?: () => void;
};

function statusLabel(status: JD["status"]): string {
  if (status === "approved") return "Đã duyệt";
  if (status === "draft") return "Bản nháp";
  return "Chưa ghi nhận trạng thái";
}

const keptPanel = {
  forceMount: true as const,
  className: "grid gap-4 data-[state=inactive]:hidden",
};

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
  canWrite = false,
  canIntake,
  companyArchived = false,
  dirty = false,
  requestedTab = null,
  jdPanel,
  sourcesPanel,
  rubricPanel,
  currentRubricHeadingRef,
  applicants,
  onSearch,
  onSelect,
  onNextPage,
  onFirstPage,
  hasPreviousPage,
  includeArchived,
  onArchived,
  onRefresh,
  onOpenJd,
  onRename,
  onArchive,
  onRestore,
}: LivePositionDetailsProps) {
  const id = useId();
  const [query, setQuery] = useState(search);
  const panelRefs = useRef<Partial<Record<PositionTab, HTMLDivElement | null>>>(
    {},
  );
  const pendingNextStepTab = useRef<PositionTab | null>(null);
  const [nextStepSerial, setNextStepSerial] = useState(0);

  const panelRef = (name: PositionTab) => (node: HTMLDivElement | null) => {
    panelRefs.current[name] = node;
  };

  useEffect(() => {
    setQuery(search);
  }, [search]);

  useEffect(() => {
    pendingNextStepTab.current = null;
  }, [selected]);

  // The position already on screen stays mounted while it is read again or when that read
  // fails: its panels hold typed text and the assistant's exchange.
  const current = position?.id === selected ? position : null;
  const { tab, setTab } = usePositionTab(
    selected,
    current?.readiness ?? null,
    requestedTab,
  );

  useEffect(() => {
    const targetTab = pendingNextStepTab.current;
    if (targetTab === null || tab !== targetTab) return;
    const panel = panelRefs.current[tab];
    if (!panel) return;
    const candidates = [
      ...panel.querySelectorAll<HTMLElement>("[data-next-step-target]"),
    ];
    const target =
      candidates.find(
        (node) => !node.closest("[hidden]") && !node.matches(":disabled"),
      ) ?? candidates.find((node) => !node.closest("[hidden]"));
    if (!target) return;
    pendingNextStepTab.current = null;
    target.scrollIntoView({ block: "nearest" });
    target.focus();
  }, [nextStepSerial, tab, loading, jdPanel, rubricPanel, applicants]);
  const unavailableNotice = unavailable ? (
    <UiStateNotice
      kind="error"
      className="my-0"
      title="Chưa thể hiển thị dữ liệu vị trí"
    >
      <p className="m-0 text-sm text-muted-foreground">
        Kiểm tra kết nối và đăng nhập lại. Nếu vẫn không xem được, liên hệ quản
        trị viên để kiểm tra quyền truy cập.
      </p>
      <div className="mt-3">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || loading}
          onClick={onRefresh}
        >
          <IconRefresh className="size-4" aria-hidden="true" />
          Tải lại vị trí
        </Button>
      </div>
    </UiStateNotice>
  ) : null;
  if (unavailableNotice && !current) return unavailableNotice;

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
  const statusBadge = current ? positionStatusBadge(current) : null;
  const nextStep =
    current && !current.archived_at
      ? positionNextStep(current.readiness)
      : null;
  const showNextAction =
    current !== null &&
    !current.archived_at &&
    !companyArchived &&
    (nextStep !== null ? canWrite : (canIntake ?? canWrite));

  function pendingText(settled: string) {
    return loading ? "Đang tải…" : settled;
  }

  function clearSearch() {
    if (disabled) return;
    setQuery("");
    onSearch("");
  }

  return (
    <div className="grid min-w-0 gap-4" aria-busy={loading}>
      {unavailableNotice}
      <Card>
        <CardContent className="grid gap-3 pt-4 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <form
              className="flex flex-[1_1_26rem] flex-wrap items-center gap-2.5"
              aria-label="Tìm vị trí tuyển dụng"
              onSubmit={(event) => {
                event.preventDefault();
                if (!disabled) onSearch(query);
              }}
            >
              <div className="relative flex-[1_1_14rem]">
                <IconSearch
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Label htmlFor={`${id}-search`} className="sr-only">
                  Tìm vị trí tuyển dụng
                </Label>
                <Input
                  id={`${id}-search`}
                  type="search"
                  className="pl-9"
                  value={query}
                  maxLength={page?.constraints.search_characters}
                  disabled={disabled}
                  onChange={(event) => {
                    setQuery(event.target.value);
                  }}
                  placeholder="Nhập tên vị trí"
                />
              </div>
              <Button type="submit" variant="outline" disabled={disabled}>
                Tìm
              </Button>
              <span role="status" className="text-xs text-muted-foreground">
                {loading
                  ? "Đang tải danh sách vị trí…"
                  : page
                    ? `${String(page.items.length)} vị trí trong trang hiện tại`
                    : "Chưa tải danh sách vị trí"}
              </span>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={disabled || loading}
                onClick={onRefresh}
              >
                <IconRefresh className="size-4" aria-hidden="true" />
                Tải lại vị trí
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2.5">
              <Checkbox
                id={`${id}-archived`}
                checked={includeArchived}
                disabled={disabled}
                onCheckedChange={(checked) => {
                  onArchived(checked === true);
                }}
              />
              <Label
                htmlFor={`${id}-archived`}
                className="cursor-pointer font-medium"
              >
                Gồm vị trí đã lưu trữ
              </Label>
            </div>
            {search && !loading && !!page?.items.length && (
              <Button
                type="button"
                variant="link"
                size="sm"
                disabled={disabled}
                onClick={clearSearch}
              >
                Xóa từ khóa vị trí
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid min-w-0 gap-5 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)] lg:items-start">
        <PositionMasterList
          headingId={`${id}-list-heading`}
          page={page}
          selected={selected}
          search={search}
          loading={loading}
          disabled={disabled}
          hasPreviousPage={hasPreviousPage}
          onSelect={onSelect}
          onClearSearch={clearSearch}
          onFirstPage={onFirstPage}
          onNextPage={onNextPage}
        />

        {current ? (
          <Card className="min-w-0">
            <article aria-labelledby={`${id}-title`} className="grid min-w-0">
              <CardHeader className="gap-4 border-b border-border pb-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="grid min-w-0 gap-1">
                    <p className="m-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Thông tin vị trí
                    </p>
                    <h2
                      id={`${id}-title`}
                      data-position-detail-heading=""
                      tabIndex={-1}
                      className="m-0 text-xl font-bold leading-snug text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      {current.title}
                    </h2>
                    <p className="m-0 text-sm text-muted-foreground">
                      Hồ sơ ứng tuyển được chấm theo bộ tiêu chí đã duyệt.
                    </p>
                  </div>

                  {canWrite && (
                    <div className="flex flex-wrap items-center gap-2">
                      {!current.archived_at ? (
                        <>
                          {onRename && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={disabled || companyArchived}
                              onClick={onRename}
                            >
                              <IconEdit className="size-4" aria-hidden="true" />
                              Sửa tên
                            </Button>
                          )}
                          {onArchive && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={disabled || companyArchived}
                              onClick={onArchive}
                            >
                              <IconArchive
                                className="size-4"
                                aria-hidden="true"
                              />
                              Lưu trữ vị trí
                            </Button>
                          )}
                        </>
                      ) : (
                        onRestore && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={disabled || companyArchived}
                            onClick={onRestore}
                          >
                            <IconRestore
                              className="size-4"
                              aria-hidden="true"
                            />
                            Khôi phục vị trí
                          </Button>
                        )
                      )}
                    </div>
                  )}
                </div>

                {current.archived_at && (
                  <UiStateNotice
                    kind="info"
                    live={false}
                    className="my-0"
                    title="Vị trí đã lưu trữ"
                  >
                    <p className="m-0 text-sm text-muted-foreground">
                      Lịch sử được giữ theo quyền hiện tại. Hồ sơ ứng tuyển liên
                      quan giữ trạng thái riêng.
                    </p>
                    {companyArchived && (
                      <p className="mt-1 mb-0 text-sm text-muted-foreground">
                        Cần khôi phục công ty trước khi khôi phục vị trí.
                      </p>
                    )}
                  </UiStateNotice>
                )}

                {statusBadge && (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Badge variant={statusBadge.variant} size="sm">
                      {statusBadge.label}
                    </Badge>
                    {!current.archived_at && nextStep !== null && (
                      <p className="m-0 text-sm text-muted-foreground">
                        Còn: {nextStep.missing.join(", ")}.
                      </p>
                    )}
                    {showNextAction && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled}
                        onClick={() => {
                          const targetTab: PositionTab = nextStep
                            ? nextStep.tab
                            : "applicants";
                          setTab(targetTab);
                          if (targetTab === "description") onOpenJd?.();
                          pendingNextStepTab.current = targetTab;
                          setNextStepSerial((value) => value + 1);
                        }}
                      >
                        {nextStep ? nextStep.action : "Nạp CV"}
                      </Button>
                    )}
                  </div>
                )}

                {dirty && (
                  <div>
                    <Badge variant="warning">Có nội dung chưa lưu.</Badge>
                  </div>
                )}
              </CardHeader>

              <CardContent className="grid min-w-0 gap-4 pt-4">
                <Tabs
                  value={tab}
                  onValueChange={(next) => {
                    if (
                      next === "description" ||
                      next === "sources" ||
                      next === "criteria" ||
                      next === "applicants"
                    ) {
                      pendingNextStepTab.current = null;
                      setTab(next);
                    }
                  }}
                >
                  <TabsList
                    variant="line"
                    aria-label="Chi tiết vị trí tuyển dụng"
                  >
                    <TabsTrigger value="description">Mô tả</TabsTrigger>
                    <TabsTrigger value="sources">Nguồn</TabsTrigger>
                    <TabsTrigger value="criteria">Tiêu chí</TabsTrigger>
                    <TabsTrigger value="applicants">Hồ sơ</TabsTrigger>
                  </TabsList>

                  {/* Mounted while another tab shows, so an exchange with the assistant, an
                      opened history and typed text survive a look at another tab. */}
                  <TabsContent
                    value="description"
                    ref={panelRef("description")}
                    {...keptPanel}
                  >
                    <section className="grid gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="m-0 text-base font-semibold text-foreground">
                          Mô tả công việc hiện tại
                        </h3>
                        {current.current_jd_id !== null &&
                          current.readiness.authored_requirements !==
                            "approved" && (
                            <Badge variant="secondary" size="sm">
                              {statusLabel(jd?.status ?? "draft")}
                            </Badge>
                          )}
                      </div>
                      {jd ? (
                        <>
                          <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap text-foreground">
                            {jd.content}
                          </p>
                          <dl className="m-0 grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
                            <div>
                              <dt className="text-xs font-semibold text-muted-foreground">
                                Nguồn
                              </dt>
                              <dd className="mt-0.5 ml-0 text-sm text-foreground">
                                {jd.source ??
                                  "Chưa có thuộc tính nguồn lịch sử"}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-xs font-semibold text-muted-foreground">
                                Ngày tham chiếu
                              </dt>
                              <dd className="mt-0.5 ml-0 text-sm text-foreground">
                                {jd.reference_date
                                  ? formatDate(jd.reference_date)
                                  : "Không dùng ngày"}
                              </dd>
                            </div>
                          </dl>
                        </>
                      ) : (
                        <p className="m-0 text-sm text-muted-foreground">
                          {current.current_jd_id
                            ? pendingText(
                                "Chưa tải được mô tả công việc hiện tại. Xem danh sách lịch sử bên dưới để đối chiếu đúng phiên bản.",
                              )
                            : "Chưa có mô tả công việc hiện tại. Soạn phiên bản JD mới ngay bên dưới."}
                        </p>
                      )}
                    </section>
                    {jdPanel}
                  </TabsContent>

                  <TabsContent value="sources" {...keptPanel}>
                    <section className="grid gap-3">
                      <h3 className="m-0 text-base font-semibold text-foreground">
                        Nguồn năng lực và kiến thức của vị trí
                      </h3>
                      {sourcesPanel}
                    </section>
                  </TabsContent>

                  <TabsContent
                    value="criteria"
                    ref={panelRef("criteria")}
                    {...keptPanel}
                  >
                    <section className="grid gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-4">
                      <h3
                        ref={currentRubricHeadingRef}
                        tabIndex={-1}
                        className="m-0 text-base font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        {matchingRubric
                          ? matchingRubric.definition.title
                          : "Bộ tiêu chí hiện hành"}
                      </h3>
                      {matchingRubric ? (
                        <>
                          <p className="m-0 text-sm text-muted-foreground">
                            Phiên bản {matchingRubric.version} ·{" "}
                            {statusLabel(matchingRubric.status)}. Hồ sơ ứng
                            tuyển ghim bộ tiêu chí đã duyệt khi được tạo; nhân
                            viên chấm từng tiêu chí trong màn hình đánh giá hồ
                            sơ.
                          </p>
                          <div className="grid gap-2.5">
                            {matchingRubric.definition.criteria.map(
                              (criterion) => (
                                <div
                                  key={criterion.key}
                                  className="flex flex-wrap items-start justify-between gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-card p-3"
                                >
                                  <div className="grid min-w-0 flex-1 gap-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <strong className="text-sm font-semibold text-foreground">
                                        {criterion.title}
                                      </strong>
                                      <Badge
                                        variant={
                                          criterion.mandatory
                                            ? "warning"
                                            : "secondary"
                                        }
                                        size="sm"
                                      >
                                        {criterion.mandatory
                                          ? "Tiêu chí bắt buộc"
                                          : "Tiêu chí không bắt buộc"}
                                      </Badge>
                                    </div>
                                    <small className="text-xs text-foreground">
                                      {criterion.description}
                                    </small>
                                    <small className="text-xs text-muted-foreground">
                                      Yêu cầu bằng chứng:{" "}
                                      {criterion.evidence_requirement}
                                    </small>
                                  </div>
                                  <strong className="font-mono text-sm font-semibold text-foreground tabular-nums">
                                    {criterion.weight}%
                                  </strong>
                                </div>
                              ),
                            )}
                          </div>
                        </>
                      ) : (
                        <p className="m-0 text-sm text-muted-foreground">
                          {rubric
                            ? "Bộ tiêu chí không khớp mô tả công việc hiện tại. Kiểm tra lịch sử bộ tiêu chí bên dưới trước khi sử dụng."
                            : current.readiness.rubric_id
                              ? pendingText(
                                  "Chưa tải được bộ tiêu chí hiện hành. Xem lịch sử bên dưới để kiểm tra đúng phiên bản.",
                                )
                              : "Vị trí chưa có bộ tiêu chí hiện hành. Chưa có điểm theo vị trí."}
                        </p>
                      )}
                    </section>
                    {rubricPanel}
                  </TabsContent>

                  <TabsContent
                    value="applicants"
                    ref={panelRef("applicants")}
                    className="grid gap-4"
                  >
                    {loading ? null : applicants}
                  </TabsContent>
                </Tabs>
              </CardContent>

              <footer className="flex items-start gap-2.5 border-t border-border bg-muted/30 px-5 py-3.5 text-xs text-muted-foreground">
                <IconShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <p className="m-0">
                  Bộ tiêu chí chưa phải kết quả đánh giá. Chỉ bản đánh giá do
                  nhân viên lưu mới được tính điểm; đề xuất AI không được tính.
                </p>
              </footer>
            </article>
          </Card>
        ) : (
          <Card>
            <section
              className="grid justify-items-center gap-2 p-8 text-center"
              role="status"
            >
              <h2
                data-position-detail-heading=""
                tabIndex={-1}
                className="m-0 text-lg font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {loading
                  ? "Đang tải thông tin vị trí…"
                  : selected
                    ? "Chưa tải được vị trí đã chọn"
                    : "Chọn vị trí để xem chi tiết"}
              </h2>
              <p className="m-0 max-w-md text-sm text-muted-foreground">
                {loading
                  ? "Đang tải chi tiết cho vị trí bạn đã chọn."
                  : selected
                    ? "Chọn lại vị trí trong danh sách để tải chi tiết. Nếu vẫn lỗi, kiểm tra kết nối và đăng nhập lại."
                    : "Chọn một vị trí trong danh sách bên trái, hoặc bấm Tạo vị trí."}
              </p>
            </section>
          </Card>
        )}
      </div>
    </div>
  );
}
