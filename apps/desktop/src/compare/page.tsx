import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AssessmentRepository,
  AssessmentRequestError,
  type AssessmentContext,
} from "@cv/api-client/assessment";
import type { ReportRow } from "@cv/api-client/report";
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
import { candidateName } from "../applications/blind";
import { QuotePdfDialog } from "../applications/review/ai-tab";
import { useBlindScoring } from "../applications/review/blind-pane";
import {
  findApplicationPdf,
  type QuoteViewer,
} from "../applications/review/quote-pdf";
import type { CvPageRequest } from "../documents/page-target";
import { focusedControl } from "../focus";
import { ReportList } from "../reports/list";
import { isPendingRow } from "../reports/row-filter";
import { useReportRows, type ReportRows } from "../reports/use-rows";
import { rememberScreen, useScreenMemory } from "../screen-memory";
import { compareHash, MAX_COMPARED, MIN_COMPARED, sameRubric } from "./model";
import { ShortlistPrintControls } from "./shortlist-print";
import { CompareTable, RubricMismatch, type Column } from "./table";

type Contexts =
  | { kind: "loading" }
  | {
      kind: "ready";
      key: string;
      session: MemorySessionState;
      contexts: AssessmentContext[];
    }
  | {
      kind: "failed";
      key: string;
      session: MemorySessionState;
      message: string;
    };

/**
 * `#compare`, `#compare/<positionId>` and `#compare/<positionId>/<a,b,c>`: with two to four
 * applications, their staff-confirmed levels side by side per criterion; otherwise a list to
 * pick them from.
 */
export function ComparePage({
  session,
  positionId,
  applicationIds,
  onGoReview,
}: {
  session: MemorySessionState;
  positionId: string | null;
  applicationIds: string[];
  onGoReview: () => void;
}) {
  return applicationIds.length >= MIN_COMPARED ? (
    <Comparison
      session={session}
      positionId={positionId}
      applicationIds={applicationIds}
    />
  ) : (
    <CompareStart
      session={session}
      positionId={positionId}
      onGoReview={onGoReview}
    />
  );
}

type PositionOption = {
  id: string;
  title: string;
  company: string;
  scored: number;
  total: number;
};

function positionOptions(rows: readonly ReportRow[]): PositionOption[] {
  const map = new Map<string, PositionOption>();
  for (const row of rows) {
    const existing = map.get(row.position_id);
    const scored = row.assessment !== null ? 1 : 0;
    if (existing) {
      existing.scored += scored;
      existing.total += 1;
    } else {
      map.set(row.position_id, {
        id: row.position_id,
        title: row.position_title,
        company: row.company_name,
        scored,
        total: 1,
      });
    }
  }
  return Array.from(map.values());
}

function pickDefaultPosition(
  positions: readonly PositionOption[],
): string | null {
  let best: PositionOption | null = null;
  for (const pos of positions) {
    if (
      !best ||
      pos.scored > best.scored ||
      (pos.scored === best.scored && pos.total > best.total)
    ) {
      best = pos;
    }
  }
  return best?.id ?? null;
}

function TooFewScored({ onGoReview }: { onGoReview: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-muted/45 px-4 py-4">
      <p className="m-0 text-sm text-muted-foreground">
        Vị trí này chưa đủ 2 hồ sơ đã chấm.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={onGoReview}>
        Đi chấm điểm
      </Button>
    </div>
  );
}

function Failure({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-destructive/35 bg-destructive-soft px-4 py-3.5 text-destructive-soft-fg"
    >
      <p className="m-0 text-sm font-medium">{message}</p>
      <Button variant="outline" onClick={retry}>
        Thử lại
      </Button>
    </div>
  );
}

/** The applications to choose from: one position's, or every readable one's. */
function CompareStart({
  session,
  positionId,
  onGoReview,
}: {
  session: MemorySessionState;
  positionId: string | null;
  onGoReview: () => void;
}) {
  const posSelectId = useId();
  const { state, retry } = useReportRows(session, positionId);
  const rows = state.kind === "ready" ? state.rows : [];
  const [chosenPosition, setChosenPosition] = useScreenMemory<string | null>(
    session,
    "compare.position",
    null,
  );
  const positions = useMemo(
    () => (positionId === null ? positionOptions(rows) : []),
    [positionId, rows],
  );
  const defaultPositionId = useMemo(
    () => pickDefaultPosition(positions),
    [positions],
  );
  const activePositionId =
    chosenPosition !== null &&
    positions.some((pos) => pos.id === chosenPosition)
      ? chosenPosition
      : defaultPositionId;
  const effectivePositionId = positionId ?? activePositionId;
  const compareMemoryKey = `compare.chosen:${effectivePositionId ?? "all"}`;
  const listedRows = useMemo(
    () =>
      positionId !== null
        ? rows
        : activePositionId
          ? rows.filter((row) => row.position_id === activePositionId)
          : [],
    [positionId, activePositionId, rows],
  );
  const scoredCount = useMemo(
    () => listedRows.filter((row) => row.assessment !== null).length,
    [listedRows],
  );
  const totalCount = useMemo(
    () => listedRows.filter((row) => !isPendingRow(row)).length,
    [listedRows],
  );
  const initialFilter =
    positionId === null && totalCount >= MIN_COMPARED ? "scored" : "all";
  const firstRow = positionId !== null ? rows[0] : undefined;

  return (
    <section
      data-cv-screen=""
      className="flex min-w-0 flex-col gap-3.5 rounded-[var(--radius-card)] border border-border bg-card p-5 text-card-foreground shadow-[var(--shadow-card)]"
      aria-label="Chọn hồ sơ để so sánh"
    >
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-lg font-bold text-foreground">
          Chọn hồ sơ để so sánh
        </h2>
        <p className="m-0 text-sm text-muted-foreground">
          Chọn {MIN_COMPARED}–{MAX_COMPARED} người cùng vị trí để xem điểm từng
          tiêu chí cạnh nhau.
        </p>
      </div>
      {state.kind === "loading" && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          Đang tải hồ sơ ứng tuyển…
        </p>
      )}
      {state.kind === "failed" && (
        <Failure message={state.message} retry={retry} />
      )}
      {state.kind === "ready" && (
        <>
          {positionId === null ? (
            positions.length > 0 &&
            activePositionId !== null && (
              <div className="flex max-w-md min-w-0 flex-col gap-1.5">
                <Label htmlFor={posSelectId}>Vị trí</Label>
                <Select
                  value={activePositionId}
                  onValueChange={(value) => {
                    setChosenPosition(value);
                  }}
                >
                  <SelectTrigger id={posSelectId}>
                    <SelectValue placeholder="Chọn vị trí" />
                  </SelectTrigger>
                  <SelectContent data-cv-screen="" position="popper">
                    {positions.map((pos) => (
                      <SelectItem key={pos.id} value={pos.id}>
                        {pos.title} · {pos.company}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-muted/45 px-3.5 py-2.5">
              <p className="m-0 text-sm text-foreground">
                <span className="font-semibold text-muted-foreground">
                  Vị trí:{" "}
                </span>
                {firstRow ? (
                  <span className="font-semibold">
                    {firstRow.position_title} · {firstRow.company_name}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    Chưa có hồ sơ cho vị trí này
                  </span>
                )}
              </p>
              <Button variant="outline" size="sm" asChild>
                <a
                  href="#compare"
                  onClick={() => {
                    rememberScreen(session, "compare.position", positionId);
                  }}
                >
                  Đổi vị trí
                </a>
              </Button>
            </div>
          )}
          {listedRows.length < MIN_COMPARED ? (
            <TooFewScored onGoReview={onGoReview} />
          ) : (
            <>
              {scoredCount < MIN_COMPARED && (
                <TooFewScored onGoReview={onGoReview} />
              )}
              <ReportList
                key={`compare.list:${effectivePositionId ?? "all"}`}
                session={session}
                memoryKey={`compare.list:${effectivePositionId ?? "all"}`}
                compareMemoryKey={compareMemoryKey}
                rows={listedRows}
                showPosition={false}
                label="Hồ sơ ứng tuyển có thể so sánh"
                initialFilter={initialFilter}
                comparable
                compareOpenByDefault
              />
            </>
          )}
        </>
      )}
    </section>
  );
}

function useContexts(session: MemorySessionState, applicationIds: string[]) {
  const repository = useMemo(
    () => new AssessmentRepository(session),
    [session],
  );
  const [state, setState] = useState<Contexts>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const key = applicationIds.join(",");
  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    Promise.all(
      key.split(",").map((id) => repository.context(id, controller.signal)),
    ).then(
      (contexts) => {
        if (!controller.signal.aborted)
          setState({ kind: "ready", key, session, contexts });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          kind: "failed",
          key,
          session,
          message:
            error instanceof AssessmentRequestError && error.status !== 0
              ? error.status === 404 || error.status === 403
                ? "Không tìm thấy một hồ sơ ứng tuyển đã chọn hoặc bạn không có quyền xem."
                : error.detail
              : "Chưa đọc được bản đánh giá của hồ sơ. Kiểm tra kết nối rồi thử lại.",
        });
      },
    );
    return () => {
      controller.abort();
    };
  }, [repository, session, key, attempt]);
  const currentState: Contexts =
    state.kind !== "loading" && (state.key !== key || state.session !== session)
      ? { kind: "loading" }
      : state;
  return {
    state: currentState,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}

/** Candidate names from the position's rows; falls back to numbered names. */
function columnsOf(
  contexts: AssessmentContext[],
  rows: readonly ReportRow[],
  blindOn: boolean,
): Column[] {
  return contexts.map((context, index) => {
    const row = rows.find(
      (item) => item.application_id === context.application_id,
    );
    return {
      context,
      name: candidateName(
        {
          application_id: context.application_id,
          candidate_name: row?.candidate_name,
        },
        blindOn,
        `Hồ sơ ${String(index + 1)}`,
      ),
      realName: row?.candidate_name ?? null,
    };
  });
}

function foreignRows(
  contexts: AssessmentContext[],
  rows: readonly ReportRow[],
): boolean {
  return contexts.some(
    (context) =>
      !rows.some((row) => row.application_id === context.application_id),
  );
}

/** Opens a cited page of one application's CV in a dialog, as the review panel does. */
function usePdfDialog(session: MemorySessionState, blindOn: boolean) {
  const [viewer, setViewer] = useState<QuoteViewer | null>(null);
  const [opening, setOpening] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!blindOn) return;
    pending.current?.abort();
    setOpening(false);
    setViewer(null);
  }, [blindOn]);
  const open = useCallback(
    (applicationId: string, request: CvPageRequest, missing: string) => {
      pending.current?.abort();
      if (blindOn) {
        // The PDF shows who the candidate is; the review screen shows the text the AI read.
        setNotice(
          "Đang ẩn tên khi chấm nên màn So sánh không mở tệp CV. Mở màn Chấm điểm của hồ sơ để xem bản chữ AI đọc.",
        );
        return;
      }
      const opener = focusedControl();
      const controller = new AbortController();
      pending.current = controller;
      setNotice(null);
      setOpening(true);
      findApplicationPdf(
        session,
        applicationId,
        request.documentId,
        missing,
        controller.signal,
      )
        .then((found) => {
          if (controller.signal.aborted) return;
          if (found.found)
            setViewer({
              target: found.target,
              record: found.record,
              page: request.page,
              opener,
            });
          else setNotice(found.message);
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setNotice("Chưa mở được tài liệu PDF. Hãy thử lại.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setOpening(false);
        });
    },
    [session, blindOn],
  );
  return {
    viewer,
    opening,
    notice,
    open,
    refuse: setNotice,
    close: () => {
      setViewer(null);
    },
  };
}

function Comparison({
  session,
  positionId,
  applicationIds,
}: {
  session: MemorySessionState;
  positionId: string | null;
  applicationIds: string[];
}) {
  const { state, retry } = useContexts(session, applicationIds);
  const { state: rawRows, retry: retryRows } = useReportRows(
    session,
    positionId,
  );
  const rows: ReportRows =
    rawRows.kind === "ready" &&
    positionId !== null &&
    rawRows.rows.some((row) => row.position_id !== positionId)
      ? { kind: "loading" }
      : rawRows;
  const blindOn = useBlindScoring();
  const pdf = usePdfDialog(session, blindOn);
  const matchedRow =
    rows.kind === "ready"
      ? (rows.rows.find((row) => applicationIds.includes(row.application_id)) ??
        rows.rows[0])
      : undefined;
  const title = matchedRow?.position_title ?? null;
  const companyName = matchedRow?.company_name ?? null;
  const readyColumns =
    positionId &&
    state.kind === "ready" &&
    rows.kind === "ready" &&
    !foreignRows(state.contexts, rows.rows) &&
    sameRubric(state.contexts)
      ? columnsOf(state.contexts, rows.rows, blindOn)
      : null;
  const again = `#${compareHash(positionId)}`;
  return (
    <section
      data-cv-screen=""
      className="flex min-w-0 flex-col gap-3.5 rounded-[var(--radius-card)] border border-border bg-card p-5 text-card-foreground shadow-[var(--shadow-card)]"
      aria-label="So sánh hồ sơ"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="m-0 text-lg font-bold text-foreground">
          So sánh {applicationIds.length} hồ sơ
          {title ? ` · ${title}` : ""}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {readyColumns && (
            <ShortlistPrintControls
              key={compareHash(positionId, applicationIds)}
              positionTitle={title?.trim() || "Vị trí tuyển dụng"}
              companyName={companyName}
              columns={readyColumns}
              blindOn={blindOn}
            />
          )}
          <Button variant="outline" size="sm" asChild>
            <a
              href={again}
              onClick={() => {
                if (positionId) {
                  rememberScreen(session, "compare.position", positionId);
                  rememberScreen(
                    session,
                    `compare.chosen:${positionId}`,
                    applicationIds,
                  );
                }
              }}
            >
              Chọn lại hồ sơ
            </a>
          </Button>
        </div>
      </div>
      {!positionId && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-3 text-sm font-medium text-destructive-soft-fg"
        >
          Đường dẫn chưa nêu vị trí tuyển dụng. Chọn lại hồ sơ từ danh sách.
        </p>
      )}
      {positionId && state.kind === "failed" && (
        <Failure message={state.message} retry={retry} />
      )}
      {positionId && state.kind !== "failed" && rows.kind === "failed" && (
        <Failure message={rows.message} retry={retryRows} />
      )}
      {positionId &&
        state.kind !== "failed" &&
        rows.kind !== "failed" &&
        (state.kind === "loading" || rows.kind === "loading") && (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            Đang tải bản đánh giá của các hồ sơ…
          </p>
        )}
      {positionId &&
        state.kind === "ready" &&
        rows.kind === "ready" &&
        (foreignRows(state.contexts, rows.rows) ? (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-3 text-sm font-medium text-destructive-soft-fg"
          >
            Có hồ sơ không thuộc vị trí này hoặc bạn không có quyền xem. Chọn
            lại hồ sơ từ danh sách của vị trí.
          </p>
        ) : readyColumns ? (
          <CompareTable columns={readyColumns} pdf={pdf} />
        ) : (
          <RubricMismatch
            positionId={positionId}
            columns={columnsOf(state.contexts, rows.rows, blindOn)}
          />
        ))}
      {pdf.notice && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-3 text-sm font-medium text-destructive-soft-fg"
        >
          {pdf.notice}
        </p>
      )}
      <p className="m-0 text-[0.8125rem] leading-relaxed text-muted-foreground">
        Điểm là mức nhân viên đã chấm. “AI đề xuất” chỉ để tham khảo.
      </p>
      <QuotePdfDialog
        viewer={pdf.viewer}
        close={pdf.close}
        session={session}
        canWrite={false}
      />
    </section>
  );
}
