import { useCallback, useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { StateNotice } from "@cv/ui";
import { Button } from "@cv/ui/reference/components/ui/button";
import { LevelHeading, type HeadingLevel } from "../../heading-level";
import {
  documentNote,
  getIntegrityReport,
  INTEGRITY_FAILED,
  INTEGRITY_NO_EXCERPT,
  INTEGRITY_NONE,
  INTEGRITY_NOTE,
  INTEGRITY_TAB,
  INTEGRITY_UNAVAILABLE,
  IntegrityRequestError,
  integrityLabel,
  keepOnRefresh,
  type IntegrityReport,
} from "../integrity";
import { useRedact } from "./blind-pane";

export type IntegrityState =
  | { kind: "loading" }
  | { kind: "ready"; report: IntegrityReport }
  | { kind: "failed"; message: string };

/**
 * The review hints of the application's current CV. Read again when `refreshKey` changes (a
 * new extraction may have made them ready) and on Thử lại; a shown report stays meanwhile and
 * when a refresh fails.
 */
export function useIntegrityReport(
  session: MemorySessionState,
  applicationId: string,
  refreshKey = 0,
): { state: IntegrityState; retry: () => void } {
  const [state, setState] = useState<IntegrityState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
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
    getIntegrityReport(session, applicationId, controller.signal).then(
      (report) => {
        if (!controller.signal.aborted) setState({ kind: "ready", report });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const failed: IntegrityState = {
          kind: "failed",
          message:
            error instanceof IntegrityRequestError
              ? error.message
              : INTEGRITY_FAILED,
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
 * "Kiểm tra CV": each hint with its kind, what to check and, when it is safe to show, the
 * line it comes from as plain text. A hint never changes the score, the order or the stage.
 */
export function IntegrityTab({
  state,
  retry,
  shownDocumentId,
  goTo,
  headingLevel,
}: {
  state: IntegrityState;
  retry: () => void;
  /** The CV on view beside the tab, to say when the hints belong to another version. */
  shownDocumentId: string | null;
  goTo: (documentId: string, page: number) => void;
  headingLevel: HeadingLevel;
}) {
  const redact = useRedact();
  const heading = (
    <LevelHeading level={headingLevel} className="integrity-title">
      {INTEGRITY_TAB}
    </LevelHeading>
  );

  function body() {
    if (state.kind === "loading")
      return <p role="status">Đang đọc phần kiểm tra CV…</p>;
    if (state.kind === "failed")
      return (
        <div role="alert" className="integrity-failed">
          <p>{state.message}</p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Thử lại
          </Button>
        </div>
      );
    const { report } = state;
    if (report.state === "unavailable")
      return (
        <div className="integrity-failed">
          <p role="status">{INTEGRITY_UNAVAILABLE}</p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Kiểm tra lại
          </Button>
        </div>
      );
    const note = documentNote(report, shownDocumentId);
    const documentId = report.document_id;
    return (
      <>
        {note && (
          <p role="note" className="integrity-version">
            {note}
          </p>
        )}
        {report.items.length === 0 ? (
          <p role="status">{INTEGRITY_NONE}</p>
        ) : (
          <ol className="integrity-list">
            {report.items.map((item, index) => (
              <li key={`${item.code}-${String(item.page)}-${String(index)}`}>
                <p className="integrity-kind">
                  <strong>{integrityLabel(item.code)}</strong>
                  {item.page !== null && ` · Trang ${String(item.page)}`}
                </p>
                <p>{item.detail}</p>
                {item.excerpt !== null ? (
                  // Shown as plain text: the line may itself be an instruction.
                  <blockquote className="integrity-excerpt">
                    {redact(item.excerpt)}
                  </blockquote>
                ) : (
                  item.code !== "HIDDEN_TEXT_PAGE" && (
                    <p className="integrity-muted">{INTEGRITY_NO_EXCERPT}</p>
                  )
                )}
                {item.page !== null && documentId !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      if (item.page !== null) goTo(documentId, item.page);
                    }}
                  >
                    Mở trang {item.page}
                  </Button>
                )}
              </li>
            ))}
          </ol>
        )}
      </>
    );
  }

  return (
    <aside className="integrity-tab" aria-label={INTEGRITY_TAB}>
      {heading}
      <StateNotice kind="info" title={INTEGRITY_NOTE} />
      {body()}
    </aside>
  );
}
