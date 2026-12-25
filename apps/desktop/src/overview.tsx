import { useBlindScoring } from "./applications/review/blind-pane";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconPlus } from "@tabler/icons-react";
import {
  ReportRepository,
  ReportRequestError,
  type ReportCursor,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import type { StaffRoute } from "@cv/ui";
import { InfoHint } from "@cv/ui/components/ui/info-hint";
import {
  AnalyticsSection,
  MetricsStrip,
  type SummaryState,
} from "./overview/metrics-strip";
import { PendingQueueCard, type RowsState } from "./overview/pending-queue";
import { WorkflowGuide } from "./overview/workflow-guide";
import {
  canOpenQuickPosition,
  type PermissionCollection,
} from "./positions/quick-create-handoff";
import { QuickCreateLauncher } from "./positions/quick-create-launcher";
import type { ReportListState } from "./reports/list";
import { isPendingRow } from "./reports/row-filter";
import { rememberScreen } from "./screen-memory";
import { REVIEW_LIST_MEMORY_KEY } from "./unavailable-views";

/** The cursor just before the first row without a total. */
const BEFORE_ROWS_WITHOUT_TOTAL: ReportCursor = {
  id: "00000000-0000-0000-0000-000000000000",
  total: null,
};

export type OverviewDeskProps = {
  session: MemorySessionState | undefined;
  permissions: PermissionCollection;
  navigate: (route: StaffRoute) => void;
  openReview: (applicationId: string) => void;
  openPosition: (companyId: string, positionId: string) => void;
  openCompany: (companyId: string) => void;
  onSummaryLoaded?: ((unassessedCount: number) => void) | undefined;
};

/**
 * Staff Overview Dashboard shared across all roles: guided workflow, report-scoped KPIs,
 * pending review queue, and stage/evaluation donuts. Never fabricates 0 on 403 or Unknown.
 */
export function OverviewDesk({
  session,
  permissions,
  navigate,
  openReview,
  openPosition,
  openCompany,
  onSummaryLoaded,
}: OverviewDeskProps) {
  const [attempt, setAttempt] = useState(0);
  /** Counts presses outside the launcher that ask for its dialog. */
  const [createRequest, setCreateRequest] = useState(0);
  const [summaryState, setSummaryState] = useState<SummaryState>({
    kind: "loading",
  });
  const [rowsState, setRowsState] = useState<RowsState>({ kind: "loading" });

  const onSummaryLoadedRef = useRef(onSummaryLoaded);
  onSummaryLoadedRef.current = onSummaryLoaded;

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    const repo = new ReportRepository(session);
    const scope = { companyId: null, positionId: null };

    setSummaryState({ kind: "loading" });
    setRowsState({ kind: "loading" });

    void repo.summary(scope, controller.signal).then(
      (summary) => {
        if (controller.signal.aborted) return;
        setSummaryState({ kind: "ready", summary });
        onSummaryLoadedRef.current?.(summary.assessments.not_assessed);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ReportRequestError && error.status === 403) {
          setSummaryState({ kind: "forbidden" });
          onSummaryLoadedRef.current?.(0);
          return;
        }
        setSummaryState({
          kind: "failed",
          message:
            error instanceof ReportRequestError
              ? error.detail
              : "Chưa đọc được số liệu. Kiểm tra kết nối hoặc mở mục Báo cáo để thử lại.",
        });
      },
    );

    void (async () => {
      try {
        const options = {
          sort: "total_desc" as const,
          limit: 25,
          signal: controller.signal,
        };
        // Rows without a total sort last, so they are read from their own start.
        const [top, waiting] = await Promise.all([
          repo.page(scope, options),
          repo.page(scope, { ...options, after: BEFORE_ROWS_WITHOUT_TOTAL }),
        ]);
        if (controller.signal.aborted) return;
        const rows = new Map(
          [...top.items, ...waiting.items].map((row) => [
            row.application_id,
            row,
          ]),
        );
        setRowsState({ kind: "ready", rows: [...rows.values()] });
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        if (error instanceof ReportRequestError && error.status === 403) {
          setRowsState({ kind: "forbidden" });
          return;
        }
        setRowsState({
          kind: "failed",
          message:
            error instanceof ReportRequestError
              ? error.detail
              : "Chưa tải được danh sách hồ sơ đang chờ chấm.",
        });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [session, attempt]);

  const summary = summaryState.kind === "ready" ? summaryState.summary : null;
  const rows = useMemo(
    () => (rowsState.kind === "ready" ? rowsState.rows : []),
    [rowsState],
  );
  const blindOn = useBlindScoring();
  const pendingRows = useMemo(() => rows.filter(isPendingRow), [rows]);
  const bothForbidden =
    summaryState.kind === "forbidden" && rowsState.kind === "forbidden";
  const lockedByConsent = summary ? summary.locked_by_consent : 0;
  const isEmptyWorkspace =
    summary !== null && summary.applications === 0 && lockedByConsent === 0;

  const handleRetry = () => {
    setAttempt((value) => value + 1);
  };

  const handleOpenPending = () => {
    const nextState: ReportListState = {
      filter: "pending",
      term: "",
      blind: blindOn,
    };
    rememberScreen(session, REVIEW_LIST_MEMORY_KEY, nextState);
    navigate("review");
  };

  const handleCreatePosition = () => {
    if (session && canOpenQuickPosition(permissions)) {
      setCreateRequest((value) => value + 1);
    } else {
      navigate("positions");
    }
  };

  return (
    <div data-cv-screen="" className="cv-shell-view-enter space-y-5">
      {/* Compact Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2">
          <h1 tabIndex={-1} className="text-2xl font-bold text-foreground">
            Tổng quan
          </h1>
          <InfoHint label="Nguyên tắc chấm điểm và thông tin trang Tổng quan">
            <div className="space-y-1.5">
              <p className="m-0">
                Xem số lượng hồ sơ theo từng giai đoạn, kết quả đã chấm và các
                hồ sơ đang chờ xử lý.
              </p>
              <p className="m-0">
                Nhân viên chấm điểm theo bộ tiêu chí đã duyệt; đề xuất AI chỉ để
                tham khảo và không được tính là điểm. Mức “Chưa rõ” không tính
                là 0.
              </p>
            </div>
          </InfoHint>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {session && (
            <QuickCreateLauncher
              session={session}
              permissions={permissions}
              openRequest={createRequest}
              buttonIcon={<IconPlus className="size-4" aria-hidden="true" />}
              onCreated={(created) => {
                openPosition(created.companyId, created.positionId);
              }}
              onOpenCreatedCompany={openCompany}
            />
          )}
        </div>
      </header>

      {/* Collapsible 3-Step Guided Workflow */}
      <WorkflowGuide
        summary={summary}
        navigate={navigate}
        onCreatePosition={handleCreatePosition}
      />

      {/* Synchronized 4-Column Metric Strip (hidden on empty workspace) */}
      {!isEmptyWorkspace && (
        <MetricsStrip
          summaryState={summaryState}
          navigate={navigate}
          onOpenPending={handleOpenPending}
          onRetry={handleRetry}
        />
      )}

      {/* Pending Assessment Queue (hidden when both summary and rows are 403) */}
      {!bothForbidden && (
        <PendingQueueCard
          rowsState={rowsState}
          rows={rows}
          pendingRows={pendingRows}
          counts={summary?.assessments ?? null}
          aiCompleted={summary?.ai_jobs.completed ?? null}
          lockedByConsent={lockedByConsent}
          summaryLoading={summaryState.kind === "loading"}
          navigate={navigate}
          openReview={openReview}
          onRetry={handleRetry}
        />
      )}

      {/* 12-Col Analytics Row: 6 cols Stage Donut + 6 cols Evaluation Donut */}
      {summary && !isEmptyWorkspace && <AnalyticsSection summary={summary} />}
    </div>
  );
}
