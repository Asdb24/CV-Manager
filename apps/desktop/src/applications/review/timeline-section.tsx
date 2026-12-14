import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { StateNotice } from "@cv/ui";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@cv/ui/reference/components/ui/tooltip";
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
 * "Dòng thời gian", above the CV's facts: one row per kind of dated line, the gaps and the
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
    <LevelHeading level={headingLevel} className="timeline-title">
      {TIMELINE_TITLE}
    </LevelHeading>
  );

  function body() {
    if (state.kind === "loading")
      return <p role="status">Đang dựng dòng thời gian…</p>;
    if (state.kind === "failed")
      return (
        <div role="alert" className="timeline-failed">
          <p>{state.message}</p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Thử lại
          </Button>
        </div>
      );
    const { report } = state;
    if (report.state === "unavailable")
      return (
        <div className="timeline-failed">
          <p role="status">{TIMELINE_UNAVAILABLE}</p>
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
          <p role="note" className="timeline-muted">
            {note}
          </p>
        )}
        {summary && <p className="timeline-summary">{summary}</p>}
        {omitted && <p className="timeline-muted">{omitted}</p>}
        {placed ? (
          <div className="timeline-strip">
            <div className="timeline-axis" aria-hidden="true">
              {placed.years.map(({ year, left }) => (
                <span
                  key={year}
                  style={{ insetInlineStart: `${String(left)}%` }}
                >
                  {year}
                </span>
              ))}
            </div>
            {placed.rows.map((row) => (
              <div key={row.kind} className="timeline-row" data-kind={row.kind}>
                <span
                  className="timeline-row-label"
                  title={SPAN_HINTS[row.kind]}
                >
                  {SPAN_LABELS[row.kind]}
                </span>
                <ul
                  className="timeline-track"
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
                        className="timeline-band"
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
                      className="timeline-slot"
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
                            className="timeline-bar"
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
                        <TooltipContent className="timeline-tip">
                          <strong>{spanRange(item)}</strong>
                          <span>{redact(item.quote)}</span>
                        </TooltipContent>
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <p className="timeline-ends" aria-hidden="true">
              <span>{formatMonth(placed.first)}</span>
              <span>{formatMonth(placed.last)}</span>
            </p>
          </div>
        ) : (
          <p role="status">{TIMELINE_EMPTY}</p>
        )}
        {report.notes.length > 0 ? (
          <ol className="timeline-notes" aria-label="Điểm có thể hỏi thêm">
            {report.notes.map((item, index) => (
              <li key={`${item.code}-${String(index)}`} data-code={item.code}>
                <strong>{NOTE_LABELS[item.code]}</strong>
                <span>{item.text}</span>
              </li>
            ))}
          </ol>
        ) : (
          placed && <p className="timeline-muted">{TIMELINE_NO_NOTES}</p>
        )}
        {notesOmitted && <p className="timeline-muted">{notesOmitted}</p>}
        <p className="timeline-muted">{TIMELINE_SOURCE}</p>
      </>
    );
  }

  return (
    <section className="timeline-section" aria-label={TIMELINE_TITLE}>
      {heading}
      <StateNotice kind="info" title={TIMELINE_NOTE} />
      {body()}
    </section>
  );
}
