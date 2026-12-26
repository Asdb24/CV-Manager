import { useEffect, useId, useMemo, useRef, useState } from "react";
import { IconDownload } from "@tabler/icons-react";
import {
  ReportRepository,
  ReportRequestError,
  type ReportRow,
  type ReportScope,
  type ReportSummary,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { stageLabels } from "../applications/commands";
import { useBlindScoring } from "../applications/review/blind-pane";
import { focusLost } from "../focus";
import { FoldButton } from "../fold-button";
import { formatTimestamp } from "../format";
import { pageMaxLimit, readAllPages } from "../read-all-pages";
import { useScreenMemory } from "../screen-memory";
import { ReportList } from "./list";
import { RubricHealthPanel } from "./rubric-health";

const ALL = "all";

type Choice = { id: string; label: string };

type Loaded =
  | { kind: "loading" }
  | { kind: "ready"; summary: ReportSummary; rows: ReportRow[] }
  | { kind: "failed"; message: string };

function message(error: unknown, fallback: string): string {
  return error instanceof ReportRequestError &&
    error.status !== 0 &&
    error.code !== "REPORT_REQUEST_FAILED"
    ? error.detail
    : fallback;
}

function percent(part: number, whole: number): string {
  if (whole === 0) return "";
  return ` (${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 }).format((part / whole) * 100)}%)`;
}

function Count({
  label,
  value,
  of,
}: {
  label: string;
  value: number;
  of?: number;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
      <dt className="text-foreground">{label}</dt>
      <dd className="m-0 whitespace-nowrap font-mono font-semibold text-foreground tabular-nums">
        {value}
        {of !== undefined && (
          <small className="font-sans font-normal text-muted-foreground">
            {percent(value, of)}
          </small>
        )}
      </dd>
    </div>
  );
}

const REPORT_CARD_CLASS =
  "flex flex-col rounded-[var(--radius-card)] border border-border bg-card px-5 py-[18px] text-card-foreground shadow-[var(--shadow-card)] [&>h3]:m-0 [&>h3]:mb-1.5 [&>h3]:text-[0.8125rem] [&>h3]:font-semibold [&>h3]:text-muted-foreground [&>dl]:m-0 [&>dl]:grid [&>dl]:gap-2 [&>dl]:border-t [&>dl]:border-border [&>dl]:pt-3";

const REPORT_CARD_TOTAL_CLASS =
  "m-0 mb-3.5 text-[0.8125rem] text-muted-foreground [&_strong]:font-mono [&_strong]:text-2xl [&_strong]:font-bold [&_strong]:text-foreground [&_strong]:tabular-nums";

function SummaryCards({ summary }: { summary: ReportSummary }) {
  const total = summary.applications;
  const assessed =
    summary.assessments.scored + summary.assessments.total_unknown;
  return (
    <div className="report-cards grid grid-cols-[repeat(auto-fit,minmax(min(100%,14.5rem),1fr))] gap-4">
      <section
        className={REPORT_CARD_CLASS}
        aria-labelledby="report-stage-title"
      >
        <h3 id="report-stage-title">Giai đoạn</h3>
        <p className={REPORT_CARD_TOTAL_CLASS}>
          <strong>{total}</strong> hồ sơ
        </p>
        <dl>
          {(Object.keys(stageLabels) as (keyof typeof stageLabels)[]).map(
            (stage) => (
              <Count
                key={stage}
                label={stageLabels[stage]}
                value={summary.stages[stage]}
                of={total}
              />
            ),
          )}
        </dl>
      </section>
      <section
        className={REPORT_CARD_CLASS}
        aria-labelledby="report-assess-title"
      >
        <h3 id="report-assess-title">Đánh giá đã chấm</h3>
        <p className={REPORT_CARD_TOTAL_CLASS}>
          <strong>{summary.assessments.scored}</strong> / {total} hồ sơ có tổng
          điểm
        </p>
        <dl>
          <Count
            label="Đã chấm nhưng còn mục Chưa rõ"
            value={summary.assessments.total_unknown}
            of={total}
          />
          <Count
            label="Chưa đánh giá"
            value={summary.assessments.not_assessed}
            of={total}
          />
        </dl>
      </section>
      <section className={REPORT_CARD_CLASS} aria-labelledby="report-rec-title">
        <h3 id="report-rec-title">Khuyến nghị</h3>
        <p className={REPORT_CARD_TOTAL_CLASS}>
          Trên <strong>{assessed}</strong> hồ sơ đã chấm
        </p>
        <dl>
          <Count
            label="Tuyển"
            value={summary.recommendations.tot}
            of={assessed}
          />
          <Count
            label="Xem xét"
            value={summary.recommendations.xem_xet}
            of={assessed}
          />
          <Count
            label="Loại"
            value={summary.recommendations.loai}
            of={assessed}
          />
          <Count
            label="Chờ bổ sung"
            value={summary.recommendations.pending}
            of={assessed}
          />
        </dl>
      </section>
      <section className={REPORT_CARD_CLASS} aria-labelledby="report-ai-title">
        <h3 id="report-ai-title">Đề xuất AI</h3>
        <p className={REPORT_CARD_TOTAL_CLASS}>
          <strong>{summary.assessments.ai_assisted}</strong> / {assessed} bản
          chấm có tham khảo AI
        </p>
        <dl>
          <Count label="Chưa chạy AI" value={summary.ai_jobs.none} of={total} />
          <Count
            label="Đang chờ hoặc đang chạy"
            value={summary.ai_jobs.queued + summary.ai_jobs.running}
            of={total}
          />
          <Count
            label="Đã có đề xuất"
            value={summary.ai_jobs.completed}
            of={total}
          />
          <Count label="Lỗi" value={summary.ai_jobs.failed} of={total} />
        </dl>
      </section>
    </div>
  );
}

/** Reports (REP-001 and the CSV part of REP-002): filter, counts, table, CSV. */
export function ReportsPage({
  session,
  blocked,
}: {
  session: MemorySessionState;
  blocked: boolean;
}) {
  const id = useId();
  const blindOn = useBlindScoring();
  const repository = useMemo(() => new ReportRepository(session), [session]);
  const [companies, setCompanies] = useState<Choice[]>([]);
  const [companiesFailed, setCompaniesFailed] = useState(false);
  const [companiesAttempt, setCompaniesAttempt] = useState(0);
  const [positions, setPositions] = useState<Choice[]>([]);
  const [positionsFailed, setPositionsFailed] = useState(false);
  const [positionsAttempt, setPositionsAttempt] = useState(0);
  const [scope, setScope] = useScreenMemory<ReportScope>(
    session,
    "reports.scope",
    {
      companyId: null,
      positionId: null,
    },
  );
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [scopeResetNote, setScopeResetNote] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [download, setDownload] = useState<
    | { kind: "idle" }
    | { kind: "busy" }
    | { kind: "done" | "failed"; text: string }
  >({ kind: "idle" });
  const [healthOpen, setHealthOpen] = useState(false);
  const csvRequest = useRef<AbortController | null>(null);
  const companyFilterRef = useRef<HTMLButtonElement>(null);
  const wasFilterAlertVisible = useRef(false);

  useEffect(() => {
    setScopeResetNote(null);
    setCompaniesFailed(false);
  }, [session]);

  useEffect(() => {
    const controller = new AbortController();
    const client = session.client();
    const readPage = async (
      after: string | null,
      limit: number | undefined,
      signal: AbortSignal,
    ) => {
      const result = await client.GET("/staff/v1/companies", {
        params: {
          query: {
            ...(after === null ? {} : { after }),
            ...(limit === undefined ? {} : { limit }),
          },
        },
        signal,
      });
      if (!result.response.ok || !result.data) throw new Error("COMPANIES");
      return {
        items: result.data.items.map((item) => ({
          id: item.id,
          label: item.name,
        })),
        next: result.data.next_after,
        maxPageSize: pageMaxLimit(result.data.constraints),
      };
    };
    readAllPages(readPage, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) {
          setCompanies(items);
          setCompaniesFailed(false);
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setCompanies([]);
          setCompaniesFailed(true);
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, companiesAttempt]);

  useEffect(() => {
    setPositions([]);
    setPositionsFailed(false);
  }, [session, scope.companyId]);

  useEffect(() => {
    const companyId = scope.companyId;
    if (!companyId) return;
    const controller = new AbortController();
    const client = session.client();
    const readPage = async (
      after: string | null,
      limit: number | undefined,
      signal: AbortSignal,
    ) => {
      const result = await client.GET(
        "/staff/v1/companies/{company_id}/positions",
        {
          params: {
            path: { company_id: companyId },
            query: {
              ...(after === null ? {} : { after }),
              ...(limit === undefined ? {} : { limit }),
            },
          },
          signal,
        },
      );
      if (!result.response.ok || !result.data) throw new Error("POSITIONS");
      return {
        items: result.data.items.map((item) => ({
          id: item.id,
          label: item.title,
        })),
        next: result.data.next_after,
        maxPageSize: pageMaxLimit(result.data.constraints),
      };
    };
    readAllPages(readPage, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) {
          setPositions(items);
          setPositionsFailed(false);
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setPositions([]);
          setPositionsFailed(true);
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, scope.companyId, positionsAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    setLoaded({ kind: "loading" });
    Promise.all([
      repository.summary(scope, controller.signal),
      repository.rows(scope, { signal: controller.signal }),
    ]).then(
      ([summary, rows]) => {
        if (!controller.signal.aborted)
          setLoaded({ kind: "ready", summary, rows });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (
          error instanceof ReportRequestError &&
          error.code === "REPORT_FILTER_NOT_FOUND" &&
          (scope.companyId !== null || scope.positionId !== null)
        ) {
          setScopeResetNote(
            "Công ty hoặc vị trí đang lọc không còn; đang hiện tất cả.",
          );
          setScope({ companyId: null, positionId: null });
          return;
        }
        setScopeResetNote(null);
        setLoaded({
          kind: "failed",
          message: message(
            error,
            "Chưa đọc được báo cáo. Kiểm tra kết nối rồi thử lại.",
          ),
        });
      },
    );
    return () => {
      controller.abort();
    };
  }, [repository, scope, attempt, setScope]);

  useEffect(() => {
    csvRequest.current?.abort();
    csvRequest.current = null;
    setDownload({ kind: "idle" });
    return () => {
      csvRequest.current?.abort();
      csvRequest.current = null;
    };
  }, [repository, scope.companyId, scope.positionId]);

  async function saveCsv() {
    csvRequest.current?.abort();
    const controller = new AbortController();
    csvRequest.current = controller;
    setDownload({ kind: "busy" });
    try {
      const { blob, fileName } = await repository.csv(
        scope,
        "total_desc",
        controller.signal,
      );
      if (controller.signal.aborted || csvRequest.current !== controller)
        return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 0);
      setDownload({
        kind: "done",
        text: `Đã lưu ${fileName} vào thư mục Tải xuống. Mở bằng Excel để xem.`,
      });
    } catch (error) {
      if (controller.signal.aborted || csvRequest.current !== controller)
        return;
      setDownload({
        kind: "failed",
        text: message(error, "Chưa tạo được tệp. Bấm lại để thử."),
      });
    } finally {
      if (csvRequest.current === controller) csvRequest.current = null;
    }
  }

  const summary = loaded.kind === "ready" ? loaded.summary : null;
  const filtersFailed = companiesFailed || positionsFailed;
  const showFilterAlert = loaded.kind === "ready" && filtersFailed;
  useEffect(() => {
    if (
      wasFilterAlertVisible.current &&
      !showFilterAlert &&
      focusLost(document.activeElement, document.body)
    ) {
      companyFilterRef.current?.focus();
    }
    wasFilterAlertVisible.current = showFilterAlert;
  }, [showFilterAlert]);
  const retryFilters = () => {
    if (companiesFailed) setCompaniesAttempt((value) => value + 1);
    if (positionsFailed) setPositionsAttempt((value) => value + 1);
  };
  const companyOptions = useMemo(() => {
    if (
      !scope.companyId ||
      companies.some((company) => company.id === scope.companyId)
    )
      return companies;
    const label =
      summary?.filter.company_id === scope.companyId &&
      summary.filter.company_name
        ? summary.filter.company_name
        : "Công ty đang lọc";
    return [{ id: scope.companyId, label }, ...companies];
  }, [companies, scope.companyId, summary]);
  const positionOptions = useMemo(() => {
    if (
      !scope.positionId ||
      positions.some((position) => position.id === scope.positionId)
    )
      return positions;
    const label =
      summary?.filter.position_id === scope.positionId &&
      summary.filter.position_title
        ? summary.filter.position_title
        : "Vị trí đang lọc";
    return [{ id: scope.positionId, label }, ...positions];
  }, [positions, scope.positionId, summary]);
  return (
    <div
      data-cv-screen=""
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
    >
      <section
        className="grid grid-cols-1 items-start gap-4 rounded-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-card)] md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        aria-label="Bộ lọc báo cáo"
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-company`}>Công ty</Label>
          <Select
            value={scope.companyId ?? ALL}
            onValueChange={(value) => {
              setScopeResetNote(null);
              setScope({
                companyId: value === ALL ? null : value,
                positionId: null,
              });
            }}
          >
            <SelectTrigger id={`${id}-company`} ref={companyFilterRef}>
              <SelectValue placeholder="Tất cả công ty" />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              <SelectItem value={ALL}>Tất cả công ty</SelectItem>
              {companyOptions.map((company) => (
                <SelectItem key={company.id} value={company.id}>
                  {company.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-position`}>Vị trí</Label>
          <Select
            value={scope.positionId ?? ALL}
            disabled={!scope.companyId}
            onValueChange={(value) => {
              setScopeResetNote(null);
              setScope({
                companyId: scope.companyId,
                positionId: value === ALL ? null : value,
              });
            }}
          >
            <SelectTrigger
              id={`${id}-position`}
              aria-describedby={
                scope.companyId ? undefined : `${id}-position-help`
              }
            >
              <SelectValue placeholder="Tất cả vị trí" />
            </SelectTrigger>
            <SelectContent data-cv-screen="" position="popper">
              <SelectItem value={ALL}>Tất cả vị trí</SelectItem>
              {positionOptions.map((position) => (
                <SelectItem key={position.id} value={position.id}>
                  {position.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!scope.companyId && (
            <small
              id={`${id}-position-help`}
              className="text-xs text-muted-foreground"
            >
              Chọn công ty để lọc theo vị trí.
            </small>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span
            aria-hidden="true"
            className="hidden text-sm font-semibold leading-snug select-none md:block"
          >
            &nbsp;
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-3 md:justify-end">
            <Button
              onClick={() => {
                void saveCsv();
              }}
              aria-describedby={blindOn ? `${id}-csv-names` : undefined}
              disabled={
                blocked || download.kind === "busy" || loaded.kind !== "ready"
              }
            >
              <IconDownload className="size-4" aria-hidden="true" />
              {download.kind === "busy"
                ? "Đang tạo tệp…"
                : "Tải bảng Excel (.csv)"}
            </Button>
          </div>
          {blindOn && (
            <p
              id={`${id}-csv-names`}
              className="m-0 text-xs text-muted-foreground md:text-right"
            >
              Đang ẩn tên khi chấm, nhưng tệp tải về vẫn ghi tên thật của ứng
              viên.
            </p>
          )}
          {(download.kind === "done" || download.kind === "failed") && (
            <p
              role={download.kind === "failed" ? "alert" : "status"}
              className={
                download.kind === "failed"
                  ? "m-0 text-[0.8125rem] font-medium text-destructive md:text-right"
                  : "m-0 text-[0.8125rem] font-medium text-success md:text-right"
              }
            >
              {download.text}
            </p>
          )}
        </div>
        {showFilterAlert && (
          <div
            role="alert"
            className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-destructive-soft-fg md:col-span-3"
          >
            <p className="m-0 text-sm font-medium">
              Chưa tải được danh sách bộ lọc. Kiểm tra kết nối rồi thử lại.
            </p>
            <Button variant="outline" size="sm" onClick={retryFilters}>
              Thử lại
            </Button>
          </div>
        )}
      </section>

      {scopeResetNote && loaded.kind !== "failed" && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {scopeResetNote}
        </p>
      )}
      {loaded.kind === "loading" && (
        <p role="status" className="text-sm text-muted-foreground">
          Đang tổng hợp báo cáo…
        </p>
      )}
      {loaded.kind === "failed" && (
        <div
          role="alert"
          className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-destructive/35 bg-destructive-soft px-4 py-3.5 text-destructive-soft-fg shadow-[var(--shadow-card)]"
        >
          <p className="m-0 text-sm font-medium">{loaded.message}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setAttempt((value) => value + 1);
              retryFilters();
            }}
          >
            Thử lại
          </Button>
        </div>
      )}
      {summary && loaded.kind === "ready" && (
        <>
          <p className="m-0 text-[0.8125rem] text-muted-foreground tabular-nums">
            Số liệu lúc {formatTimestamp(summary.as_of)}
          </p>
          <SummaryCards summary={summary} />
          <section
            className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-card)] border border-border bg-card p-5 text-card-foreground shadow-[var(--shadow-card)]"
            aria-labelledby={`${id}-rows`}
          >
            <h2
              id={`${id}-rows`}
              className="m-0 text-[1.0625rem] font-bold text-foreground"
            >
              Hồ sơ ứng tuyển
            </h2>
            {loaded.rows.length === 0 ? (
              <p className="m-0 text-sm text-muted-foreground">
                Chưa có hồ sơ ứng tuyển trong phạm vi đã chọn.
              </p>
            ) : (
              <ReportList
                session={session}
                memoryKey="reports.list"
                rows={loaded.rows}
                showPosition
                label="Hồ sơ ứng tuyển trong báo cáo"
                initialFilter="all"
                comparable={false}
              />
            )}
          </section>
        </>
      )}
      <div className="flex min-w-0 flex-col gap-3">
        <FoldButton
          open={healthOpen}
          onToggle={() => {
            setHealthOpen((open) => !open);
          }}
          controls={`${id}-rubric-health`}
          className="self-start"
        >
          Nâng cao: kiểm tra bộ tiêu chí
        </FoldButton>
        <div id={`${id}-rubric-health`} hidden={!healthOpen}>
          {healthOpen && (
            <RubricHealthPanel
              session={session}
              companyId={scope.companyId}
              positionId={scope.positionId}
            />
          )}
        </div>
      </div>
    </div>
  );
}
