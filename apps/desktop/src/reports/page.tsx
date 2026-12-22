import { useEffect, useId, useMemo, useState } from "react";
import { IconDownload, IconInfoCircle } from "@tabler/icons-react";
import {
  ReportRepository,
  ReportRequestError,
  type ReportRow,
  type ReportScope,
  type ReportSummary,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/reference/components/ui/select";
import { formatTimestamp } from "../format";
import { stageLabels } from "../applications/commands";
import { RubricHealthPanel } from "./rubric-health";
import { ReportTable } from "./table";

const ALL = "all";
const PAGES = 20;

type Choice = { id: string; label: string };

type Loaded =
  | { kind: "loading" }
  | { kind: "ready"; summary: ReportSummary; rows: ReportRow[] }
  | { kind: "failed"; message: string };

function message(error: unknown, fallback: string): string {
  return error instanceof ReportRequestError ? error.detail : fallback;
}

/** Up to PAGES pages of one list endpoint, as plain choices. */
async function choices(
  read: (after: string | null) => Promise<{
    items: Choice[];
    next: string | null;
  }>,
): Promise<Choice[]> {
  const items: Choice[] = [];
  let after: string | null = null;
  for (let page = 0; page < PAGES; page += 1) {
    const result = await read(after);
    items.push(...result.items);
    after = result.next;
    if (!after) break;
  }
  return items;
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
    <div>
      <dt>{label}</dt>
      <dd>
        {value}
        {of !== undefined && <small>{percent(value, of)}</small>}
      </dd>
    </div>
  );
}

function SummaryCards({ summary }: { summary: ReportSummary }) {
  const total = summary.applications;
  const assessed =
    summary.assessments.scored + summary.assessments.total_unknown;
  return (
    <div className="report-cards">
      <section className="report-card" aria-labelledby="report-stage-title">
        <h3 id="report-stage-title">Giai đoạn</h3>
        <p className="report-card-total">
          <strong>{total}</strong> hồ sơ trong phạm vi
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
      <section className="report-card" aria-labelledby="report-assess-title">
        <h3 id="report-assess-title">Đánh giá đã chấm</h3>
        <p className="report-card-total">
          <strong>{summary.assessments.scored}</strong> / {total} hồ sơ có tổng
          điểm
        </p>
        <dl>
          <Count
            label="Có tổng điểm"
            value={summary.assessments.scored}
            of={total}
          />
          <Count
            label="Đã chấm, tổng điểm chưa xác định"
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
      <section className="report-card" aria-labelledby="report-rec-title">
        <h3 id="report-rec-title">Khuyến nghị</h3>
        <p className="report-card-total">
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
      <section className="report-card" aria-labelledby="report-ai-title">
        <h3 id="report-ai-title">Đề xuất AI</h3>
        <p className="report-card-total">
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
  const repository = useMemo(() => new ReportRepository(session), [session]);
  const [companies, setCompanies] = useState<Choice[]>([]);
  const [positions, setPositions] = useState<Choice[]>([]);
  const [scope, setScope] = useState<ReportScope>({
    companyId: null,
    positionId: null,
  });
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [download, setDownload] = useState<
    | { kind: "idle" }
    | { kind: "busy" }
    | { kind: "done" | "failed"; text: string }
  >({ kind: "idle" });

  useEffect(() => {
    const controller = new AbortController();
    const client = session.client();
    choices(async (after) => {
      const result = await client.GET("/staff/v1/companies", {
        params: { query: after ? { after } : {} },
        signal: controller.signal,
      });
      if (!result.response.ok || !result.data) throw new Error("COMPANIES");
      return {
        items: result.data.items.map((item) => ({
          id: item.id,
          label: item.name,
        })),
        next: result.data.next_after,
      };
    }).then(setCompanies, () => {
      if (!controller.signal.aborted) setCompanies([]);
    });
    return () => {
      controller.abort();
    };
  }, [session]);

  useEffect(() => {
    const companyId = scope.companyId;
    setPositions([]);
    if (!companyId) return;
    const controller = new AbortController();
    const client = session.client();
    choices(async (after) => {
      const result = await client.GET(
        "/staff/v1/companies/{company_id}/positions",
        {
          params: {
            path: { company_id: companyId },
            query: after ? { after } : {},
          },
          signal: controller.signal,
        },
      );
      if (!result.response.ok || !result.data) throw new Error("POSITIONS");
      return {
        items: result.data.items.map((item) => ({
          id: item.id,
          label: item.title,
        })),
        next: result.data.next_after,
      };
    }).then(setPositions, () => {
      if (!controller.signal.aborted) setPositions([]);
    });
    return () => {
      controller.abort();
    };
  }, [session, scope.companyId]);

  useEffect(() => {
    const controller = new AbortController();
    setLoaded({ kind: "loading" });
    Promise.all([
      repository.summary(scope, controller.signal),
      repository.rows(scope, { signal: controller.signal }),
    ]).then(
      ([summary, rows]) => {
        setLoaded({ kind: "ready", summary, rows });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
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
  }, [repository, scope, attempt]);

  async function saveCsv() {
    setDownload({ kind: "busy" });
    try {
      const { blob, fileName } = await repository.csv(scope);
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
        text: `Đã tạo tệp ${fileName} trong thư mục Tải xuống của máy. Mở tệp bằng Excel để xem.`,
      });
    } catch (error) {
      setDownload({
        kind: "failed",
        text: message(error, "Chưa tạo được tệp CSV. Thử lại sau."),
      });
    }
  }

  const summary = loaded.kind === "ready" ? loaded.summary : null;
  return (
    <div className="report-page">
      <section
        className="paper-panel report-filters"
        aria-label="Bộ lọc báo cáo"
      >
        <div className="report-field">
          <label htmlFor={`${id}-company`}>Công ty</label>
          <Select
            value={scope.companyId ?? ALL}
            onValueChange={(value) => {
              setScope({
                companyId: value === ALL ? null : value,
                positionId: null,
              });
            }}
          >
            <SelectTrigger id={`${id}-company`}>
              <SelectValue placeholder="Tất cả công ty" />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value={ALL}>Tất cả công ty</SelectItem>
              {companies.map((company) => (
                <SelectItem key={company.id} value={company.id}>
                  {company.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="report-field">
          <label htmlFor={`${id}-position`}>Vị trí</label>
          <Select
            value={scope.positionId ?? ALL}
            disabled={!scope.companyId}
            onValueChange={(value) => {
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
            <SelectContent position="popper">
              <SelectItem value={ALL}>Tất cả vị trí</SelectItem>
              {positions.map((position) => (
                <SelectItem key={position.id} value={position.id}>
                  {position.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!scope.companyId && (
            <small id={`${id}-position-help`}>
              Chọn công ty để lọc theo vị trí.
            </small>
          )}
        </div>
        <div className="report-actions">
          <Button
            onClick={() => {
              void saveCsv();
            }}
            disabled={
              blocked || download.kind === "busy" || loaded.kind !== "ready"
            }
          >
            <IconDownload size={18} aria-hidden="true" />
            {download.kind === "busy" ? "Đang tạo tệp…" : "Tải CSV"}
          </Button>
          {(download.kind === "done" || download.kind === "failed") && (
            <p role={download.kind === "failed" ? "alert" : "status"}>
              {download.text}
            </p>
          )}
        </div>
      </section>

      {loaded.kind === "loading" && (
        <p role="status" className="detail-muted">
          Đang tổng hợp báo cáo…
        </p>
      )}
      {loaded.kind === "failed" && (
        <div role="alert" className="paper-panel report-failure">
          <p>{loaded.message}</p>
          <Button
            variant="outline"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            Thử lại
          </Button>
        </div>
      )}
      {summary && loaded.kind === "ready" && (
        <>
          <p className="report-as-of">
            Số liệu lúc {formatTimestamp(summary.as_of)}
            {summary.rubric_versions.length > 0 &&
              ` · Bộ tiêu chí phiên bản ${summary.rubric_versions.join(", ")}`}
          </p>
          <SummaryCards summary={summary} />
          <section
            className="paper-panel report-rows"
            aria-labelledby={`${id}-rows`}
          >
            <h2 id={`${id}-rows`}>Hồ sơ ứng tuyển</h2>
            {loaded.rows.length === 0 ? (
              <p className="detail-muted">
                Chưa có hồ sơ ứng tuyển trong phạm vi đã chọn.
              </p>
            ) : (
              <ReportTable
                rows={loaded.rows}
                showPosition
                label="Hồ sơ ứng tuyển trong báo cáo"
              />
            )}
          </section>
        </>
      )}
      <RubricHealthPanel
        session={session}
        companyId={scope.companyId}
        positionId={scope.positionId}
      />
      <div className="report-note">
        <IconInfoCircle size={18} stroke={1.75} aria-hidden="true" />
        <p>
          Chỉ bản đánh giá do nhân viên lưu mới được tính điểm. Mức “Chưa rõ”
          không được tính là 0, và báo cáo không tự chuyển giai đoạn hay tự
          tuyển, loại ứng viên.
        </p>
      </div>
    </div>
  );
}
