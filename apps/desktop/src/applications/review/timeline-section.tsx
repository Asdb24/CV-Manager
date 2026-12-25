import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@cv/ui/components/ui/tooltip";
import { LevelHeading, type HeadingLevel } from "../../heading-level";
import {
  formatMonth,
  getCvTimeline,
  layout,
  keepOnRefresh,
  NOTE_LABELS,
  notesOmittedText,
  omittedText,
  SPAN_HINTS,
  SPAN_LABELS,
  spanLabel,
  spanRange,
  TIMELINE_EMPTY,
  TIMELINE_FAILED,
  TIMELINE_NO_NOTES,
  TIMELINE_NOTE,
  TIMELINE_SOURCE,
  TIMELINE_TITLE,
  TIMELINE_UNAVAILABLE,
  timelineDocumentNote,
  TimelineRequestError,
  workSummary,
  type TimelineReport,
} from "../timeline";
import { useRedact } from "./blind-pane";

export type TimelineState =
  | { kind: "loading" }
  | { kind: "ready"; report: TimelineReport }
  | { kind: "failed"; message: string };

/**
 * The timeline of the application's current CV. Read again when `refreshKey` changes (a new
 * extraction may have made it ready); the last timeline stays on screen meanwhile.
 */
export function useCvTimeline(
  session: MemorySessionState,
  applicationId: string,
  refreshKey: number,
): { state: TimelineState; retry: () => void } {
  const [state, setState] = useState<TimelineState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    // Another application starts blank. A refresh of the same one keeps a timeline on
    // screen and, if it fails, keeps showing it (a fact review cannot change it); after a
    // failure, Thử lại shows that it is reading again.
    if (shownFor.current !== applicationId) {
      shownFor.current = applicationId;
      setState({ kind: "loading" });
    } else {
      setState((previous) =>
        previous.kind === "ready" && keepOnRefresh(previous.report)
          ? previous
          : { kind: "loading" },
      );
    }
    getCvTimeline(session, applicationId, controller.signal).then(
      (report) => {
        if (!controller.signal.aborted) setState({ kind: "ready", report });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const failed: TimelineState = {
          kind: "failed",
          message:
            error instanceof TimelineRequestError
              ? error.message
              : TIMELINE_FAILED,
        };
        setState((previous) =>
          previous.kind === "ready" && keepOnRefresh(previous.report)
            ? previous
            : failed,
        );
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, applicationId, refreshKey, attempt]);
  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);
  return { state, retry };
}

/**
 * "Dòng thời gian", below the CV's facts: one row per kind of dated line, the gaps and the
 * jobs held at once shaded behind them, and the notes as plain questions for the interview.
 * A bar opens its line in the CV.
 */
export function TimelineSection({
  state,
  retry,
  shownDocumentId,
  goTo,
  headingLevel,
}: {
  state: TimelineState;
  retry: () => void;
  /** The CV on view, to say when the timeline belongs to another version. */
  shownDocumentId: string | null;
  goTo: (documentId: string, page: number, quote: string) => void;
  headingLevel: HeadingLevel;
}) {
  const redact = useRedact();
  const heading = (
    <LevelHeading
      level={headingLevel}
      className="m-0 text-base font-bold text-foreground"
    >
      {TIMELINE_TITLE}
    </LevelHeading>
  );

  function body() {
    if (state.kind === "loading")
      return (
        <p role="status" className="m-0">
          Đang dựng dòng thời gian…
        </p>
      );
    if (state.kind === "failed")
      return (
        <div role="alert" className="grid justify-items-start gap-2">
          <p className="m-0">{state.message}</p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Thử lại
          </Button>
        </div>
      );
    const { report } = state;
    if (report.state === "unavailable")
      return (
        <div className="grid justify-items-start gap-2">
          <p role="status" className="m-0">
            {TIMELINE_UNAVAILABLE}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Dựng lại
          </Button>
        </div>
      );
    const placed = layout(report);
    const documentId = report.document_id;
    const note = timelineDocumentNote(report, shownDocumentId);
    const summary = workSummary(report);
    const omitted = omittedText(report.omitted);
    const notesOmitted = notesOmittedText(report.notes_omitted);
    return (
      <>
        {note && (
          <p role="note" className="m-0 text-[0.8125rem] text-muted-foreground">
            {note}
          </p>
        )}
        {summary && (
          <p className="m-0 font-semibold text-foreground">{summary}</p>
        )}
        {omitted && (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            {omitted}
          </p>
        )}
        {placed ? (
          <div className="grid gap-1.5 [--timeline-label:84px] [--timeline-lane:28px]">
            <div
              className="relative ms-[var(--timeline-label)] h-[1.1rem] font-mono text-xs text-muted-foreground tabular-nums"
              aria-hidden="true"
            >
              {placed.years.map(({ year, left }) => (
                <span
                  key={year}
                  className="absolute top-0 border-s border-border ps-0.5"
                  style={{ insetInlineStart: `${String(left)}%` }}
                >
                  {year}
                </span>
              ))}
            </div>
            {placed.rows.map((row) => (
              <div
                key={row.kind}
                className="grid grid-cols-[var(--timeline-label)_1fr] items-center"
                data-kind={row.kind}
              >
                <span
                  className="text-[0.8125rem] font-medium text-foreground"
                  title={SPAN_HINTS[row.kind]}
                >
                  {SPAN_LABELS[row.kind]}
                </span>
                <ul
                  className="relative m-0 h-[calc(var(--timeline-lanes,1)*var(--timeline-lane))] list-none rounded-[var(--radius-badge)] bg-muted p-0"
                  style={{ "--timeline-lanes": row.lanes } as CSSProperties}
                  aria-label={`${SPAN_LABELS[row.kind]}: ${SPAN_HINTS[row.kind]}`}
                >
                  {placed.bands
                    // Two jobs at once concern the work row only; a gap spans every row.
                    .filter(
                      ({ item }) => item.code === "GAP" || row.kind === "work",
                    )
                    .map(({ item, left, width }, index) => (
                      <li
                        key={`band-${String(index)}`}
                        aria-hidden="true"
                        className="absolute inset-y-0 [background:repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklab,var(--foreground)_14%,transparent)_4px_6px)]"
                        data-code={item.code}
                        style={{
                          insetInlineStart: `${String(left)}%`,
                          width: `${String(width)}%`,
                        }}
                      />
                    ))}
                  {row.spans.map(({ item, left, width, lane }, index) => (
                    <li
                      key={`${item.quote}-${String(index)}`}
                      className="absolute h-[var(--timeline-lane)] px-[1px] py-[3px]"
                      style={{
                        insetInlineStart: `${String(left)}%`,
                        insetBlockStart: `calc(${String(lane)} * var(--timeline-lane))`,
                        width: `${String(width)}%`,
                      }}
                    >
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            data-cv-primitive=""
                            className="relative block size-full min-h-0 min-w-1 cursor-pointer rounded-[3px] border border-transparent bg-[var(--timeline-bar)] p-0 [--timeline-bar:var(--primary)] after:absolute after:-inset-y-0.5 after:inset-x-0 after:content-[''] hover:not-disabled:bg-[var(--timeline-bar)] hover:not-disabled:text-inherit hover:not-disabled:brightness-[0.88] focus-visible:outline-[3px] focus-visible:outline-ring focus-visible:outline-offset-2 disabled:cursor-default data-[approximate=true]:opacity-70 data-[kind=education]:[--timeline-bar:color-mix(in_oklab,var(--primary)_45%,var(--background))] data-[kind=other]:border-dashed data-[kind=other]:border-foreground data-[kind=other]:[--timeline-bar:var(--background)] data-[open=true]:[border-inline-end:3px_solid_var(--foreground)] forced-colors:border-[CanvasText] forced-colors:bg-[Highlight] forced-colors:data-[kind=other]:bg-[Canvas]"
                            data-kind={item.kind}
                            data-open={item.open_ended ? "true" : undefined}
                            data-approximate={
                              item.approximate ? "true" : undefined
                            }
                            aria-label={spanLabel(item, redact)}
                            disabled={documentId === null}
                            onClick={() => {
                              if (documentId !== null)
                                goTo(documentId, item.page, item.quote);
                            }}
                          />
                        </TooltipTrigger>
                        <TooltipContent
                          data-cv-screen=""
                          className="grid max-w-[320px] gap-0.5 [overflow-wrap:anywhere]"
                        >
                          <strong>{spanRange(item)}</strong>
                          <span>{redact(item.quote)}</span>
                        </TooltipContent>
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <p
              className="my-0 me-0 ms-[var(--timeline-label)] flex justify-between font-mono text-xs text-muted-foreground tabular-nums"
              aria-hidden="true"
            >
              <span>{formatMonth(placed.first)}</span>
              <span>{formatMonth(placed.last)}</span>
            </p>
          </div>
        ) : (
          <p role="status" className="m-0">
            {TIMELINE_EMPTY}
          </p>
        )}
        {report.notes.length > 0 ? (
          <ol
            className="m-0 grid list-none gap-2 p-0"
            aria-label="Điểm có thể hỏi thêm"
          >
            {report.notes.map((item, index) => (
              <li
                key={`${item.code}-${String(index)}`}
                data-code={item.code}
                className="grid gap-0.5 border-s-2 border-border ps-2.5"
              >
                <strong>{NOTE_LABELS[item.code]}</strong>
                <span>{redact(item.text)}</span>
              </li>
            ))}
          </ol>
        ) : (
          placed && (
            <p className="m-0 text-[0.8125rem] text-muted-foreground">
              {TIMELINE_NO_NOTES}
            </p>
          )
        )}
        {notesOmitted && (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            {notesOmitted}
          </p>
        )}
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          {TIMELINE_SOURCE}
        </p>
      </>
    );
  }

  return (
    <section
      className="mt-4 grid min-w-0 grid-cols-1 gap-2.5 border-t border-border pt-4"
      aria-label={TIMELINE_TITLE}
    >
      {heading}
      <UiStateNotice kind="info" title={TIMELINE_NOTE} />
      {body()}
    </section>
  );
}
