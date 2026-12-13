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
  type AiQuote,
  type AssessmentContext,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/reference/components/ui/badge";
import { Button } from "@cv/ui/reference/components/ui/button";
import { candidateName } from "../applications/blind";
import { QuotePdfDialog } from "../applications/review/ai-tab";
import {
  BlindNameProvider,
  useBlindScoring,
  useRedact,
} from "../applications/review/blind-pane";
import { mandatoryText } from "../applications/review/criterion-row";
import type { Criterion } from "../applications/review/draft";
import { totalLabel } from "../applications/review/draft";
import { FactChips } from "../applications/review/fact-chips";
import {
  findApplicationPdf,
  missingSourceText,
  MISSING_UPLOAD,
  type QuoteViewer,
} from "../applications/review/quote-pdf";
import { CvPageTarget, type CvPageRequest } from "../documents/page-target";
import { recommendationLabel } from "../format";
import { ReportTable } from "../reports/table";
import { useReportRows, type ReportRows } from "../reports/use-rows";
import {
  aiItem,
  compareHash,
  confirmedFacts,
  confirmedLevel,
  confirmedRecord,
  levelSpread,
  MAX_COMPARED,
  MIN_COMPARED,
  RUBRIC_MISMATCH,
  rubricGroups,
  sameRubric,
  topQuote,
  widestCriteria,
  type ConfirmedLevel,
} from "./model";
import { CompareBar, useCompareSelection } from "./selection";
import "../applications/style.css";
import "./style.css";

type Contexts =
  | { kind: "loading" }
  | { kind: "ready"; contexts: AssessmentContext[] }
  | { kind: "failed"; message: string };

/** One compared application: its context and the name the list gives its candidate. */
type Column = {
  context: AssessmentContext;
  name: string;
  /** The candidate's own name, hidden in CV text while blind scoring is on. */
  realName: string | null;
};

const LONG_QUOTE = 140;

/**
 * `#compare`, `#compare/<positionId>` and `#compare/<positionId>/<a,b,c>`: with two to four
 * applications, their staff-confirmed levels side by side per criterion; otherwise a list to
 * pick them from.
 */
export function ComparePage({
  session,
  positionId,
  applicationIds,
}: {
  session: MemorySessionState;
  positionId: string | null;
  applicationIds: string[];
}) {
  return applicationIds.length >= MIN_COMPARED ? (
    <Comparison
      session={session}
      positionId={positionId}
      applicationIds={applicationIds}
    />
  ) : (
    <CompareStart session={session} positionId={positionId} />
  );
}

function Failure({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div role="alert" className="report-failure">
      <p>{message}</p>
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
}: {
  session: MemorySessionState;
  positionId: string | null;
}) {
  const { state, retry } = useReportRows(session, positionId);
  const rows = state.kind === "ready" ? state.rows : [];
  const { chosen, select, refused, clear } = useCompareSelection(rows);
  return (
    <section
      className="paper-panel report-rows"
      aria-label="Chọn hồ sơ để so sánh"
    >
      <h2>Chọn hồ sơ để so sánh</h2>
      <p>
        Đánh dấu {MIN_COMPARED}–{MAX_COMPARED} hồ sơ ứng tuyển cùng vị trí và
        cùng phiên bản bộ tiêu chí. Bảng so sánh đặt mức đã chấm của từng tiêu
        chí cạnh nhau.
      </p>
      {state.kind === "loading" && (
        <p role="status" className="detail-muted">
          Đang tải hồ sơ ứng tuyển…
        </p>
      )}
      {state.kind === "failed" && (
        <Failure message={state.message} retry={retry} />
      )}
      {state.kind === "ready" &&
        (rows.length < MIN_COMPARED ? (
          <p className="detail-muted">
            Cần ít nhất {MIN_COMPARED} hồ sơ ứng tuyển cùng vị trí để so sánh.
          </p>
        ) : (
          <>
            <CompareBar chosen={chosen} clear={clear} refused={refused} />
            <ReportTable
              rows={rows}
              showPosition={positionId === null}
              label="Hồ sơ ứng tuyển có thể so sánh"
              select={select}
            />
          </>
        ))}
      <p className="comparison-footnote">
        So sánh chỉ dùng các bản đánh giá nhân viên đã lưu. Mức “Chưa rõ” không
        được tính là 0. Phần mềm không tự tuyển hoặc loại ứng viên.
      </p>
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
        setState({ kind: "ready", contexts });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          kind: "failed",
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
  }, [repository, key, attempt]);
  return {
    state,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}

/** Candidate names from the position's list; a missing list leaves numbered names. */
function columnsOf(
  contexts: AssessmentContext[],
  rows: ReportRows,
  blindOn: boolean,
): Column[] {
  return contexts.map((context, index) => {
    const row =
      rows.kind === "ready"
        ? rows.rows.find(
            (item) => item.application_id === context.application_id,
          )
        : undefined;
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

function foreignRows(contexts: AssessmentContext[], rows: ReportRows): boolean {
  if (rows.kind !== "ready") return false;
  return contexts.some(
    (context) =>
      !rows.rows.some((row) => row.application_id === context.application_id),
  );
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
  const { state: rows } = useReportRows(session, positionId);
  const blindOn = useBlindScoring();
  const pdf = usePdfDialog(session, blindOn);
  const title =
    rows.kind === "ready" ? (rows.rows[0]?.position_title ?? null) : null;
  const again = `#${compareHash(positionId)}`;
  return (
    <section className="paper-panel compare-panel" aria-label="So sánh hồ sơ">
      <div className="compare-heading">
        <h2>
          So sánh {applicationIds.length} hồ sơ
          {title ? ` · ${title}` : ""}
        </h2>
        <Button variant="outline" asChild>
          <a href={again}>Chọn lại hồ sơ</a>
        </Button>
      </div>
      {!positionId && (
        <p role="alert">
          Đường dẫn chưa nêu vị trí tuyển dụng. Chọn lại hồ sơ từ danh sách.
        </p>
      )}
      {positionId && state.kind === "loading" && (
        <p role="status" className="detail-muted">
          Đang tải bản đánh giá của các hồ sơ…
        </p>
      )}
      {positionId && state.kind === "failed" && (
        <Failure message={state.message} retry={retry} />
      )}
      {positionId &&
        state.kind === "ready" &&
        (foreignRows(state.contexts, rows) ? (
          <p role="alert">
            Có hồ sơ không thuộc vị trí này hoặc bạn không có quyền xem. Chọn
            lại hồ sơ từ danh sách của vị trí.
          </p>
        ) : sameRubric(state.contexts) ? (
          <CompareTable
            columns={columnsOf(state.contexts, rows, blindOn)}
            pdf={pdf}
          />
        ) : (
          <RubricMismatch
            positionId={positionId}
            columns={columnsOf(state.contexts, rows, blindOn)}
          />
        ))}
      {pdf.notice && (
        <p role="alert" className="compare-notice">
          {pdf.notice}
        </p>
      )}
      <p className="comparison-footnote">
        Mức lớn trong mỗi ô là mức nhân viên đã xác nhận; “Chưa rõ” không được
        tính là 0. Nhãn “AI đề xuất” chỉ để tham khảo, không phải điểm. Phần mềm
        không tự tuyển hoặc loại ứng viên.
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
  const open = useCallback(
    (applicationId: string, request: CvPageRequest, missing: string) => {
      pending.current?.abort();
      if (blindOn) {
        // The PDF shows who the candidate is; the review screen shows the text the AI read.
        setNotice(
          "Đang chấm ẩn danh nên màn so sánh không mở tệp CV. Mở màn hình đánh giá của hồ sơ để xem bản chữ AI đọc.",
        );
        return;
      }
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

type PdfDialog = ReturnType<typeof usePdfDialog>;

function RubricMismatch({
  positionId,
  columns,
}: {
  positionId: string;
  columns: Column[];
}) {
  const groups = rubricGroups(columns.map((column) => column.context));
  const nameOf = (id: string) =>
    columns.find((column) => column.context.application_id === id)?.name ?? "";
  return (
    <div className="compare-mismatch">
      <p role="alert">
        {RUBRIC_MISMATCH}. Các hồ sơ đã chọn được chấm theo những phiên bản khác
        nhau; chọn một nhóm bên dưới.
      </p>
      <ul
        className="compare-groups"
        aria-label="Hồ sơ theo phiên bản bộ tiêu chí"
      >
        {groups.map((group) => {
          const label =
            group.rubricId === null
              ? "Chưa gắn bộ tiêu chí"
              : `Bộ tiêu chí phiên bản ${String(group.version ?? "?")}`;
          return (
            <li key={group.rubricId ?? "none"} aria-label={label}>
              <h3>{label}</h3>
              <ul>
                {group.applicationIds.map((id) => (
                  <li key={id}>{nameOf(id)}</li>
                ))}
              </ul>
              {group.rubricId !== null &&
              group.applicationIds.length >= MIN_COMPARED ? (
                <Button variant="outline" size="sm" asChild>
                  <a href={`#${compareHash(positionId, group.applicationIds)}`}>
                    So sánh {group.applicationIds.length} hồ sơ này
                  </a>
                </Button>
              ) : (
                <small className="detail-muted">
                  Cần ít nhất {MIN_COMPARED} hồ sơ cùng phiên bản để so sánh.
                </small>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CandidateHead({ column }: { column: Column }) {
  const record = confirmedRecord(column.context);
  const total = record ? totalLabel(record.total) : null;
  return (
    <th scope="col" className="compare-candidate">
      <a
        href={`#review/${encodeURIComponent(column.context.application_id)}`}
        className="compare-candidate-name"
        aria-label={`${column.name} — mở màn hình đánh giá`}
      >
        {column.name}
      </a>
      <span className="compare-total">
        <small>Tổng điểm đã chấm</small>
        {total ?? <span className="compare-insufficient">Chưa đủ dữ liệu</span>}
      </span>
      {record ? (
        <Badge
          variant={
            record.recommendation === "tot"
              ? "default"
              : record.recommendation === "loai"
                ? "destructive"
                : "outline"
          }
        >
          {recommendationLabel(record.recommendation)}
        </Badge>
      ) : (
        <span className="detail-muted">Chưa đánh giá</span>
      )}
    </th>
  );
}

function StaffLevel({ level }: { level: ConfirmedLevel }) {
  if (level === "none")
    return (
      <span className="compare-level compare-level-none">Chưa đánh giá</span>
    );
  if (level === null)
    return <span className="compare-level compare-level-unknown">Chưa rõ</span>;
  // A span has no name of its own: the words a screen reader says are hidden text, so the
  // level reads "Mức 4 trên 5" while the eye sees 4/5.
  return (
    <span className="compare-level">
      <span className="sr-only">Mức </span>
      {level}
      <small aria-hidden="true">/5</small>
      <span className="sr-only"> trên 5</span>
    </span>
  );
}

function QuoteBlock({
  quote,
  name,
  disabled,
  open,
}: {
  quote: AiQuote;
  name: string;
  disabled: boolean;
  open: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const redact = useRedact();
  const long = quote.text.length > LONG_QUOTE;
  return (
    <figure className="compare-quote">
      <blockquote
        id={id}
        className={long && !expanded ? "compare-quote-clamped" : undefined}
      >
        {redact(quote.text)}
      </blockquote>
      <figcaption>
        {long && (
          <Button
            type="button"
            variant="link"
            size="sm"
            aria-expanded={expanded}
            aria-controls={id}
            onClick={() => {
              setExpanded((value) => !value);
            }}
          >
            {expanded ? "Thu gọn" : "Xem đầy đủ"}
          </Button>
        )}
        <Button
          type="button"
          variant="link"
          size="sm"
          disabled={disabled}
          aria-label={`Mở CV của ${name} tại trang ${String(quote.page)}`}
          onClick={open}
        >
          Trang {quote.page}
        </Button>
      </figcaption>
    </figure>
  );
}

function CriterionCell({
  column,
  criterion,
  pdf,
}: {
  column: Column;
  criterion: Criterion;
  pdf: PdfDialog;
}) {
  const { context, name } = column;
  const level = confirmedLevel(context, criterion.key);
  const ai = aiItem(context, criterion.key);
  const quote = topQuote(ai);
  const cited = confirmedFacts(context, criterion.key);
  const source = context.proposal?.source ?? null;
  const applicationId = context.application_id;
  const openPdf = pdf.open;
  const showPage = useCallback(
    (request: CvPageRequest) => {
      openPdf(applicationId, request, MISSING_UPLOAD);
    },
    [openPdf, applicationId],
  );
  return (
    <td className="compare-cell">
      <BlindNameProvider value={column.realName}>
        <StaffLevel level={level} />
        {ai && (
          <Badge variant="outline" className="compare-ai">
            AI đề xuất:{" "}
            {ai.level === null ? "Chưa rõ" : `Mức ${String(ai.level)}`}
          </Badge>
        )}
        {quote && source && (
          <QuoteBlock
            quote={quote}
            name={name}
            disabled={pdf.opening}
            open={() => {
              if (source.state === "unavailable")
                pdf.refuse(missingSourceText(source));
              else
                pdf.open(
                  applicationId,
                  {
                    documentId: source.document_id,
                    page: quote.page,
                    quote: quote.text,
                  },
                  missingSourceText(source),
                );
            }}
          />
        )}
        {cited.length > 0 && (
          <CvPageTarget.Provider value={showPage}>
            <FactChips
              context={context}
              title={`${criterion.title} của ${name}`}
              cited={cited.map((fact) => fact.review_id)}
              pool={cited}
              disabled
            />
          </CvPageTarget.Provider>
        )}
      </BlindNameProvider>
    </td>
  );
}

function CompareTable({ columns, pdf }: { columns: Column[]; pdf: PdfDialog }) {
  const criteria = columns[0]?.context.criteria ?? [];
  const spreads = new Map(
    criteria.map((criterion) => [
      criterion.key,
      levelSpread(
        columns.map((column) => confirmedLevel(column.context, criterion.key)),
      ),
    ]),
  );
  const widest = widestCriteria(spreads);
  return (
    <div className="compare-scroll">
      <table
        className="compare-table"
        data-columns={columns.length}
        aria-label={`So sánh ${String(columns.length)} hồ sơ theo tiêu chí`}
      >
        <thead>
          <tr>
            <th scope="col" className="compare-criterion">
              Tiêu chí
            </th>
            {columns.map((column) => (
              <CandidateHead
                key={column.context.application_id}
                column={column}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {criteria.map((criterion) => {
            const mandatory = mandatoryText(criterion);
            const spread = spreads.get(criterion.key) ?? null;
            const wide = widest.has(criterion.key);
            return (
              <tr
                key={criterion.key}
                className={wide ? "compare-widest" : undefined}
              >
                <th scope="row" className="compare-criterion">
                  <span className="criterion-title">{criterion.title}</span>
                  <span className="criterion-meta">
                    Trọng số {criterion.weight.replace(".", ",")}%
                    {mandatory ? ` · ${mandatory}` : ""}
                  </span>
                  {wide && spread !== null && (
                    <Badge variant="secondary" className="compare-spread">
                      Chênh lệch lớn nhất: {spread} mức
                    </Badge>
                  )}
                </th>
                {columns.map((column) => (
                  <CriterionCell
                    key={column.context.application_id}
                    column={column}
                    criterion={criterion}
                    pdf={pdf}
                  />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
