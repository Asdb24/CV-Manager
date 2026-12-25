import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CompanyRepository } from "@cv/api-client/company";
import type { Position, Rubric } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { formatTimestamp } from "../format";
import { StickyDialogFooter } from "../sticky-dialog-footer";
import { readQuickCreateErrorMessage } from "./quick-create-handoff";
import type { ReusedRubric } from "./rubric-reuse";
import { usePagedSearch } from "./use-paged-search";
import { fetchPositionPage, fetchRubric } from "./workspace-commands";
import { RequestFailure } from "./workspace-store";

export const REUSED_NOTICE_ID = "rubric-reused-notice";

const PREVIEW_FAILURE =
  "Chưa tải được bộ tiêu chí. Kiểm tra kết nối rồi thử lại.";

function previewSummary(rubric: Rubric): string {
  return `${String(rubric.definition.criteria.length)} tiêu chí, bản ${String(rubric.version)}, duyệt ${formatTimestamp(rubric.created_at)}`;
}

function PickList({
  searchLabel,
  listLabel,
  moreLabel,
  emptyLabel,
  loadingLabel,
  query,
  maxLength,
  loading,
  error,
  hasMore,
  count,
  onQueryChange,
  onMore,
  onRetry,
  children,
}: {
  searchLabel: string;
  listLabel: string;
  moreLabel: string;
  emptyLabel: string;
  loadingLabel: string;
  query: string;
  maxLength: number | undefined;
  loading: boolean;
  error: string;
  hasMore: boolean;
  count: number;
  onQueryChange: (value: string) => void;
  onMore: () => void;
  onRetry: () => void;
  children: ReactNode;
}) {
  const searchId = useId();
  return (
    <div className="grid min-w-0 content-start gap-2.5">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={searchId}>{searchLabel}</Label>
        <Input
          id={searchId}
          value={query}
          maxLength={maxLength}
          onChange={(event) => {
            onQueryChange(event.target.value);
          }}
        />
      </div>
      {error !== "" && (
        <UiStateNotice
          kind="error"
          className="my-0"
          title={error}
          action={
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Thử lại
            </Button>
          }
        />
      )}
      {loading && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {loadingLabel}
        </p>
      )}
      {count > 0 ? (
        <ul
          aria-label={listLabel}
          className="m-0 grid max-h-64 list-none gap-1.5 overflow-y-auto p-0"
        >
          {children}
        </ul>
      ) : (
        !loading &&
        error === "" && (
          <p className="m-0 text-sm text-muted-foreground">{emptyLabel}</p>
        )
      )}
      {hasMore && (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={onMore}
          >
            {moreLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

function PositionPicker({
  session,
  companyId,
  openPositionId,
  selectedPositionId,
  onSelect,
}: {
  session: MemorySessionState;
  companyId: string;
  openPositionId: string;
  selectedPositionId: string | null;
  onSelect: (position: Position) => void;
}) {
  const loadPositions = useCallback(
    (query: string, after: string | null, signal: AbortSignal) =>
      fetchPositionPage(
        session,
        companyId,
        { after, query, includeArchived: true },
        signal,
      ),
    [session, companyId],
  );
  const search = usePagedSearch(
    session,
    loadPositions,
    "Chưa tải được danh sách vị trí. Kiểm tra kết nối rồi thử lại.",
  );
  const visible = search.items.filter((item) => item.id !== openPositionId);
  return (
    <PickList
      searchLabel="Tìm vị trí để chép"
      listLabel="Vị trí của công ty đã chọn"
      moreLabel="Thêm vị trí khác"
      emptyLabel="Công ty này không có vị trí nào khác. Chọn công ty khác để chép."
      loadingLabel="Đang tải danh sách vị trí…"
      query={search.query}
      maxLength={search.maxLength}
      loading={search.loading}
      error={search.error}
      hasMore={search.hasMore}
      count={visible.length}
      onQueryChange={search.setQuery}
      onMore={search.more}
      onRetry={search.retry}
    >
      {visible.map((item) => {
        const hasRubric = item.readiness.rubric_id !== null;
        const pressed = selectedPositionId === item.id;
        return (
          <li key={item.id}>
            <Button
              type="button"
              variant="outline"
              aria-pressed={pressed}
              disabled={!hasRubric}
              className={
                pressed
                  ? "h-auto w-full flex-col items-start gap-1 border-primary bg-accent px-3 py-2 text-left"
                  : "h-auto w-full flex-col items-start gap-1 px-3 py-2 text-left"
              }
              onClick={() => {
                onSelect(item);
              }}
            >
              <span className="flex w-full flex-wrap items-center gap-2">
                <span className="font-semibold">{item.title}</span>
                {item.archived_at !== null && (
                  <Badge variant="secondary" size="sm">
                    Đã lưu trữ
                  </Badge>
                )}
              </span>
              {!hasRubric && (
                <span className="text-xs font-normal text-muted-foreground">
                  Chưa có bộ tiêu chí hiện hành
                </span>
              )}
            </Button>
          </li>
        );
      })}
    </PickList>
  );
}

function RubricPreview({
  selectedPosition,
  companyName,
  loading,
  error,
  rubric,
  onRetry,
}: {
  selectedPosition: Position | null;
  companyName: string | null;
  loading: boolean;
  error: string;
  rubric: Rubric | null;
  onRetry: () => void;
}) {
  if (selectedPosition === null) {
    return (
      <p className="m-0 text-sm text-muted-foreground">
        Chọn một vị trí để xem bộ tiêu chí.
      </p>
    );
  }
  if (loading) {
    return (
      <p className="m-0 text-sm text-muted-foreground">Đang tải bộ tiêu chí…</p>
    );
  }
  if (error !== "") {
    return (
      <UiStateNotice
        kind="error"
        className="my-0"
        title={error}
        action={
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Thử lại
          </Button>
        }
      />
    );
  }
  if (rubric === null) return null;
  return (
    <div className="grid gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-3.5 text-sm">
      <p className="m-0 text-sm text-muted-foreground">
        Vị trí:{" "}
        <span className="font-medium text-foreground">
          {selectedPosition.title}
        </span>
        {companyName !== null ? ` — ${companyName}` : ""}
      </p>
      <p className="m-0 font-semibold text-foreground">
        {previewSummary(rubric)}
      </p>
      <ul className="m-0 grid list-none gap-2 p-0">
        {rubric.definition.criteria.map((criterion) => (
          <li
            key={criterion.key}
            className="grid gap-1 rounded-[var(--radius,0.5rem)] border border-border bg-card p-2.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-foreground">
                {criterion.title}: trọng số{" "}
                <span className="font-mono tabular-nums">
                  {criterion.weight}
                </span>
              </span>
              {criterion.mandatory && (
                <Badge variant="warning" size="sm">
                  Bắt buộc
                </Badge>
              )}
            </div>
            <p className="m-0 text-xs text-muted-foreground">
              {criterion.description}
            </p>
          </li>
        ))}
      </ul>
      {companyName !== null && (
        <UiStateNotice
          kind="info"
          live={false}
          className="my-0"
          title="Bộ này của công ty khác: đọc lại từng tiêu chí và bỏ tên khách hàng cũ trước khi duyệt."
        />
      )}
      <div className="grid gap-1 text-xs text-muted-foreground">
        <p className="m-0">
          Sẽ chép: tên, yêu cầu, các mức, cách ghi nhận bằng chứng, trọng số,
          điều kiện bắt buộc và chính sách khuyến nghị.
        </p>
        <p className="m-0">
          Không chép: mô tả công việc, nguồn, tên bộ tiêu chí và mã cấu hình
          chấm điểm. Biểu mẫu dùng mô tả và nguồn đã duyệt của vị trí đang mở.
        </p>
      </div>
    </div>
  );
}

function RubricReuseDialog({
  session,
  companyId,
  position,
  rubricDirty,
  disabled,
  onReuse,
  onClose,
}: {
  session: MemorySessionState;
  companyId: string;
  position: Position;
  rubricDirty: boolean;
  disabled: boolean;
  onReuse: (rubric: Rubric, from: ReusedRubric) => unknown;
  onClose: () => void;
}) {
  const openerRef = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const appliedRef = useRef(false);
  const previewSeqRef = useRef(0);

  const [pickedCompany, setPickedCompany] = useState<{
    id: string;
    name: string | null;
  }>({ id: companyId, name: null });
  const [pickedPosition, setPickedPosition] = useState<Position | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [previewRubric, setPreviewRubric] = useState<Rubric | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);

  const loadCompanies = useCallback(
    (query: string, after: string | null, signal: AbortSignal) =>
      new CompanyRepository(session).list(query, true, after, signal),
    [session],
  );
  const companies = usePagedSearch(
    session,
    loadCompanies,
    "Chưa tải được danh sách công ty. Kiểm tra kết nối rồi thử lại.",
  );

  const selectedPositionId = pickedPosition?.id ?? null;
  const selectedRubricId = pickedPosition?.readiness.rubric_id ?? null;

  useEffect(() => {
    if (selectedPositionId === null || selectedRubricId === null) {
      previewSeqRef.current += 1;
      setPreviewLoading(false);
      setPreviewError("");
      setPreviewRubric(null);
      return;
    }
    const controller = new AbortController();
    const seq = ++previewSeqRef.current;
    const ticket = session.ticket();
    setPreviewLoading(true);
    setPreviewError("");
    setPreviewRubric(null);

    void (async () => {
      try {
        const record = await fetchRubric(
          session,
          pickedCompany.id,
          selectedPositionId,
          selectedRubricId,
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          !session.isCurrent(ticket) ||
          previewSeqRef.current !== seq
        ) {
          return;
        }
        if (record.status !== "approved") {
          setPreviewError(PREVIEW_FAILURE);
          setPreviewLoading(false);
          return;
        }
        setPreviewRubric(record);
        setPreviewLoading(false);
      } catch (reason: unknown) {
        if (
          controller.signal.aborted ||
          !session.isCurrent(ticket) ||
          previewSeqRef.current !== seq
        ) {
          return;
        }
        setPreviewError(
          reason instanceof RequestFailure
            ? reason.message
            : readQuickCreateErrorMessage(reason, PREVIEW_FAILURE),
        );
        setPreviewLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    session,
    pickedCompany.id,
    selectedPositionId,
    selectedRubricId,
    previewAttempt,
  ]);

  const previewCompanyName =
    pickedCompany.id === companyId ? null : pickedCompany.name;
  const previewStatus =
    pickedPosition === null || previewError !== ""
      ? ""
      : previewLoading
        ? "Đang tải bộ tiêu chí…"
        : previewRubric !== null
          ? previewSummary(previewRubric)
          : "";

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="max-w-3xl"
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (appliedRef.current) {
            event.preventDefault();
            const notice =
              typeof document === "undefined"
                ? null
                : document.getElementById(REUSED_NOTICE_ID);
            if (notice instanceof HTMLElement) {
              notice.focus();
            }
            return;
          }
          if (
            openerRef.current instanceof HTMLElement &&
            openerRef.current.isConnected
          ) {
            event.preventDefault();
            openerRef.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Dùng lại bộ tiêu chí của vị trí khác</DialogTitle>
          <DialogDescription>
            Chọn một vị trí đã có bộ tiêu chí được duyệt. Nội dung chỉ được chép
            vào biểu mẫu để bạn đọc, sửa rồi tự lưu và duyệt.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-2">
          <PickList
            searchLabel="Tìm công ty"
            listLabel="Danh sách công ty"
            moreLabel="Thêm công ty khác"
            emptyLabel="Không có công ty phù hợp."
            loadingLabel="Đang tải danh sách công ty…"
            query={companies.query}
            maxLength={companies.maxLength}
            loading={companies.loading}
            error={companies.error}
            hasMore={companies.hasMore}
            count={companies.items.length}
            onQueryChange={companies.setQuery}
            onMore={companies.more}
            onRetry={companies.retry}
          >
            {companies.items.map((company) => {
              const pressed = pickedCompany.id === company.id;
              return (
                <li key={company.id}>
                  <Button
                    type="button"
                    variant="outline"
                    aria-pressed={pressed}
                    className={
                      pressed
                        ? "h-auto w-full justify-between gap-2 border-primary bg-accent px-3 py-2 text-left"
                        : "h-auto w-full justify-between gap-2 px-3 py-2 text-left"
                    }
                    onClick={() => {
                      if (company.id !== pickedCompany.id) {
                        setPickedCompany({
                          id: company.id,
                          name: company.id === companyId ? null : company.name,
                        });
                        setPickedPosition(null);
                      }
                    }}
                  >
                    <span className="font-semibold">{company.name}</span>
                    {company.archived_at !== null && (
                      <Badge variant="secondary" size="sm">
                        Đã lưu trữ
                      </Badge>
                    )}
                  </Button>
                </li>
              );
            })}
          </PickList>

          <div className="grid min-w-0 content-start gap-2.5">
            <p className="m-0 text-sm text-muted-foreground">
              Công ty đang chọn:{" "}
              <span className="font-medium text-foreground">
                {pickedCompany.name ?? "công ty của vị trí đang mở"}
              </span>
            </p>
            <PositionPicker
              key={pickedCompany.id}
              session={session}
              companyId={pickedCompany.id}
              openPositionId={position.id}
              selectedPositionId={selectedPositionId}
              onSelect={setPickedPosition}
            />
          </div>
        </div>

        <p role="status" aria-live="polite" className="sr-only">
          {previewStatus}
        </p>

        <RubricPreview
          selectedPosition={pickedPosition}
          companyName={previewCompanyName}
          loading={previewLoading}
          error={previewError}
          rubric={previewRubric}
          onRetry={() => {
            setPreviewAttempt((count) => count + 1);
          }}
        />

        {rubricDirty && (
          <UiStateNotice
            kind="info"
            live={false}
            className="my-0"
            title="Biểu mẫu đang có nội dung chưa lưu. Đưa bộ tiêu chí này vào sẽ thay nội dung đó."
          />
        )}

        <StickyDialogFooter>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Đóng
            </Button>
            <Button
              type="button"
              disabled={disabled || previewRubric === null}
              onClick={() => {
                if (previewRubric === null || pickedPosition === null) return;
                const accepted = onReuse(previewRubric, {
                  companyName:
                    pickedCompany.id === companyId ? null : pickedCompany.name,
                  positionTitle: pickedPosition.title,
                  version: previewRubric.version,
                });
                if (accepted === false) return;
                appliedRef.current = true;
                onClose();
              }}
            >
              Đưa vào biểu mẫu
            </Button>
          </div>
        </StickyDialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RubricReuse({
  session,
  companyId,
  position,
  rubricDirty,
  disabled,
  disabledDescribedBy,
  onReuse,
}: {
  session: MemorySessionState;
  companyId: string;
  position: Position;
  rubricDirty: boolean;
  disabled: boolean;
  disabledDescribedBy?: string | undefined;
  onReuse: (rubric: Rubric, from: ReusedRubric) => unknown;
}) {
  const [open, setOpen] = useState(false);
  const noJd = position.current_jd_id === null;
  const noJdId = useId();
  const describedBy =
    [noJd ? noJdId : null, disabledDescribedBy ?? null]
      .filter((value): value is string => value !== null)
      .join(" ") || undefined;

  return (
    <div className="grid gap-1">
      <div>
        <Button
          type="button"
          variant="link"
          disabled={disabled || noJd}
          aria-describedby={describedBy}
          onClick={() => {
            setOpen(true);
          }}
        >
          Dùng lại bộ tiêu chí của vị trí khác
        </Button>
      </div>
      {noJd && (
        <p id={noJdId} className="m-0 text-sm text-muted-foreground">
          Vị trí cần có mô tả công việc trước khi dùng lại bộ tiêu chí. Lưu mô
          tả ở thẻ Mô tả.
        </p>
      )}
      {open && !noJd && (
        <RubricReuseDialog
          session={session}
          companyId={companyId}
          position={position}
          rubricDirty={rubricDirty}
          disabled={disabled}
          onReuse={onReuse}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
