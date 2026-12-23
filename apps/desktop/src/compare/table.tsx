import { useCallback, useId, useState } from "react";
import type { AiQuote, AssessmentContext } from "@cv/api-client/assessment";
import { IconArrowRight, IconArrowsDiff } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  BlindNameProvider,
  useRedact,
} from "../applications/review/blind-pane";
import { mandatoryText } from "../applications/review/criterion-row";
import { totalLabel, type Criterion } from "../applications/review/draft";
import { FactChips } from "../applications/review/fact-chips";
import {
  missingSourceText,
  MISSING_UPLOAD,
} from "../applications/review/quote-pdf";
import { CvPageTarget, type CvPageRequest } from "../documents/page-target";
import { recommendationLabel } from "../format";
import {
  aiItem,
  compareHash,
  confirmedFacts,
  confirmedLevel,
  confirmedRecord,
  levelSpread,
  MIN_COMPARED,
  RUBRIC_MISMATCH,
  rubricGroups,
  topQuote,
  widestCriteria,
  type ConfirmedLevel,
} from "./model";

/** One compared application: its context and the name the list gives its candidate. */
export type Column = {
  context: AssessmentContext;
  name: string;
  /** The candidate's own name, hidden in CV text while blind scoring is on. */
  realName: string | null;
};

export type ComparePdfActions = {
  opening: boolean;
  open: (
    applicationId: string,
    request: CvPageRequest,
    missing: string,
  ) => void;
  refuse: (notice: string | null) => void;
};

const LONG_QUOTE = 140;

export function RubricMismatch({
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
      <p role="alert" className="m-0 text-sm font-medium text-foreground">
        {RUBRIC_MISMATCH}. Các hồ sơ đã chọn được chấm theo những phiên bản khác
        nhau; chọn một nhóm bên dưới.
      </p>
      <ul
        className="mt-3 mb-0 grid list-none grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-3 p-0"
        aria-label="Hồ sơ theo phiên bản bộ tiêu chí"
      >
        {groups.map((group) => {
          const label =
            group.rubricId === null
              ? "Chưa gắn bộ tiêu chí"
              : `Bộ tiêu chí phiên bản ${String(group.version ?? "?")}`;
          return (
            <li
              key={group.rubricId ?? "none"}
              aria-label={label}
              className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-border bg-muted/45 p-3.5"
            >
              <h3 className="m-0 text-[0.9375rem] font-semibold text-foreground">
                {label}
              </h3>
              <ul className="m-0 pl-5 text-sm text-foreground">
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
                <small className="m-0 text-sm text-muted-foreground">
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
    <th
      scope="col"
      className="border-b border-border bg-muted/80 px-3 py-3 text-left align-bottom whitespace-normal [overflow-wrap:break-word] [&>*]:block"
    >
      <a
        href={`#review/${encodeURIComponent(column.context.application_id)}`}
        className="text-[0.9375rem] font-bold text-foreground no-underline hover:text-[var(--brand-text)] hover:underline hover:underline-offset-[3px]"
        title={column.name}
        aria-label={`${column.name} — mở màn hình đánh giá`}
      >
        {column.name}
      </a>
      <span className="mt-1">
        <small className="block font-sans text-xs font-medium text-muted-foreground">
          Tổng điểm đã chấm
        </small>
        {total !== null ? (
          <span className="font-mono text-[0.9375rem] font-bold whitespace-nowrap text-[var(--brand-text)] tabular-nums">
            {total}
          </span>
        ) : (
          <span className="text-[0.8125rem] font-medium text-muted-foreground">
            Chưa đủ dữ liệu
          </span>
        )}
      </span>
      {record ? (
        <Badge
          variant={
            record.recommendation === "tot"
              ? "success"
              : record.recommendation === "loai"
                ? "destructive"
                : record.recommendation === "pending"
                  ? "warning"
                  : "accent"
          }
          className="mt-1.5 !inline-flex"
        >
          {recommendationLabel(record.recommendation)}
        </Badge>
      ) : (
        <span className="m-0 mt-1.5 text-xs font-medium text-muted-foreground">
          Chưa đánh giá
        </span>
      )}
    </th>
  );
}

function StaffLevel({ level }: { level: ConfirmedLevel }) {
  if (level === "none")
    return (
      <span className="inline-flex w-fit min-w-14 items-baseline gap-0.5 rounded-[var(--radius)] border border-dashed border-border bg-muted/55 px-2.5 py-0.5 text-[0.8125rem] font-medium leading-[1.8] text-muted-foreground">
        Chưa đánh giá
      </span>
    );
  if (level === null)
    return (
      <span className="compare-level-unknown score-unknown-hatch inline-flex w-fit min-w-14 items-baseline gap-0.5 rounded-[var(--radius)] border border-border px-2.5 py-1 text-sm font-semibold leading-[1.6] text-foreground [background-image:repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklab,var(--foreground)_10%,transparent)_4px_6px)]">
        Chưa rõ
      </span>
    );
  // A span has no name of its own: hidden text lets screen readers say "Mức 4 trên 5".
  return (
    <div className="flex flex-col gap-1.5">
      <span className="inline-flex w-fit min-w-14 items-baseline gap-0.5 rounded-[var(--radius)] border border-border bg-card px-2.5 py-0.5 font-mono text-[1.375rem] font-bold leading-[1.3] text-foreground tabular-nums">
        <span className="sr-only">Mức </span>
        {level}
        <small
          aria-hidden="true"
          className="text-[0.8125rem] font-normal text-muted-foreground"
        >
          /5
        </small>
        <span className="sr-only"> trên 5</span>
      </span>
      <div className="flex max-w-[7.5rem] gap-1" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((segment) => (
          <span
            key={segment}
            className={
              segment <= level
                ? "h-1.5 flex-1 rounded-[var(--radius-badge)] bg-primary"
                : "h-1.5 flex-1 rounded-[var(--radius-badge)] bg-muted"
            }
          />
        ))}
      </div>
    </div>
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
  const text = redact(quote.text);
  const long = text.length > LONG_QUOTE;
  return (
    <figure className="m-0">
      <blockquote
        id={id}
        className={
          long && !expanded
            ? "m-0 line-clamp-3 border-l-[3px] border-border pl-2.5 text-[0.8125rem] leading-normal text-foreground"
            : "m-0 border-l-[3px] border-border pl-2.5 text-[0.8125rem] leading-normal text-foreground"
        }
      >
        {text}
      </blockquote>
      <figcaption className="mt-0.5 flex flex-wrap gap-1">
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
  pdf: ComparePdfActions;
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
    <td className="border-b border-border px-3 py-3 text-left align-top [overflow-wrap:break-word] [&>*+*]:mt-2">
      <BlindNameProvider value={column.realName}>
        <StaffLevel level={level} />
        {ai && (
          <Badge variant="estimate" className="inline-flex w-fit">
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

export function CompareTable({
  columns,
  pdf,
}: {
  columns: Column[];
  pdf: ComparePdfActions;
}) {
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
  const tableMinWidth = columns.length >= 4 ? "min-w-[44rem]" : "min-w-0";
  return (
    <div
      className="compare-scroll max-w-full overflow-x-auto rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-xs)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      tabIndex={0}
      role="region"
      aria-label="Bảng đối chiếu hồ sơ theo tiêu chí, có thể cuộn ngang"
    >
      <table
        className={`w-full ${tableMinWidth} table-fixed border-collapse [&_.fact-chip]:rounded-[var(--radius)] [&_.fact-chip]:pr-2.5 [&_.fact-chip-text]:max-w-full [&_.fact-chip-label]:whitespace-normal [&_.fact-chip-label]:[overflow-wrap:anywhere] [&_tbody_tr:last-child_th]:border-b-0 [&_tbody_tr:last-child_td]:border-b-0`}
        data-columns={columns.length}
        aria-label={`So sánh ${String(columns.length)} hồ sơ theo tiêu chí`}
      >
        <thead>
          <tr>
            <th
              scope="col"
              className="w-[11.5rem] border-b border-border bg-muted/80 px-3 py-3 text-left align-bottom whitespace-normal [overflow-wrap:break-word] lg:w-[13rem]"
            >
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <IconArrowsDiff
                  className="size-4 text-primary"
                  aria-hidden="true"
                />
                Tiêu chí
              </span>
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
                className={
                  wide
                    ? "compare-widest [&>*]:bg-accent/45 [&>th]:shadow-[inset_3px_0_0_var(--brand-mark)]"
                    : undefined
                }
              >
                <th
                  scope="row"
                  className="w-[11.5rem] border-b border-border px-3 py-3 text-left align-top whitespace-normal [overflow-wrap:break-word] lg:w-[13rem]"
                >
                  <span className="block font-semibold text-foreground">
                    {criterion.title}
                  </span>
                  <span className="mt-0.5 block text-[0.8125rem] font-normal text-muted-foreground tabular-nums">
                    Trọng số {criterion.weight.replace(".", ",")}%
                    {mandatory ? ` · ${mandatory}` : ""}
                  </span>
                  {wide && spread !== null && (
                    <Badge variant="warning" className="mt-2">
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
      <div
        className="flex flex-wrap gap-2 border-t border-border bg-muted/55 px-3.5 py-3"
        role="group"
        aria-label="Mở màn hình chấm điểm"
      >
        {columns.map((column) => (
          <Button
            key={column.context.application_id}
            variant="outline"
            size="sm"
            asChild
          >
            <a
              href={`#review/${encodeURIComponent(column.context.application_id)}`}
            >
              Đánh giá: {column.name}
              <IconArrowRight className="size-4" aria-hidden="true" />
            </a>
          </Button>
        ))}
      </div>
    </div>
  );
}
