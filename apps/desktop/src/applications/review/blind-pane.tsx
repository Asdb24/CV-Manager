import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { IconEyeOff } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  BLIND_FAILED,
  BlindRequestError,
  blindPieces,
  blindScoring,
  getBlindPages,
  setBlindScoring,
  subscribeBlindScoring,
  type BlindPagesReport,
} from "../blind";

export function useBlindScoring(): boolean {
  return useSyncExternalStore(subscribeBlindScoring, blindScoring);
}

/** Turns blind scoring on or off for every scoring screen of this computer. */
export function BlindToggle() {
  const on = useBlindScoring();
  return (
    <Button
      type="button"
      variant={on ? "default" : "outline"}
      aria-pressed={on}
      onClick={() => {
        setBlindScoring(!on);
      }}
    >
      <IconEyeOff aria-hidden="true" />
      Chấm ẩn danh
    </Button>
  );
}

type BlindState =
  | { kind: "loading" }
  | { kind: "ready"; report: BlindPagesReport }
  | { kind: "failed"; message: string };

/**
 * The left pane while blind scoring is on: the application's current CV as the AI reads it,
 * page by page, the hidden parts marked. A citation scrolls to its page and marks the quote.
 */
export function BlindPane({
  session,
  applicationId,
  refreshKey,
  page,
  quote,
  clearQuote,
  actions,
}: {
  session: MemorySessionState;
  applicationId: string;
  refreshKey: number;
  page: number;
  quote: { text: string; seq: number } | null;
  clearQuote: () => void;
  actions?: ReactNode;
}) {
  const [state, setState] = useState<BlindState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const pages = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    setState((previous) =>
      previous.kind === "ready" ? previous : { kind: "loading" },
    );
    getBlindPages(session, applicationId, controller.signal).then(
      (report) => {
        if (!controller.signal.aborted) setState({ kind: "ready", report });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          kind: "failed",
          message:
            error instanceof BlindRequestError ? error.message : BLIND_FAILED,
        });
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, applicationId, refreshKey, attempt]);
  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const report = state.kind === "ready" ? state.report : null;
  const seq = quote?.seq ?? 0;
  useEffect(() => {
    if (!report) return;
    const target = pages.current?.querySelector<HTMLElement>(
      seq > 0 ? ".blind-quote" : `[data-page="${String(page)}"]`,
    );
    target?.scrollIntoView({ block: seq > 0 ? "center" : "start" });
  }, [report, page, seq]);

  if (state.kind === "loading")
    return (
      <p role="status" className="review-loading">
        Đang đọc bản chữ của CV…
      </p>
    );
  if (state.kind === "failed")
    return (
      <div className="review-document-empty" role="alert">
        <h2>Chưa mở được bản chữ của CV</h2>
        <p>{state.message}</p>
        <Button type="button" variant="outline" onClick={retry}>
          Thử lại
        </Button>
      </div>
    );
  if (state.report.state === "unavailable")
    return (
      <div className="review-document-empty">
        <h2>Chưa có bản chữ của CV</h2>
        <p>
          CV hiện tại chưa được đọc nên chưa có bản chữ để chấm ẩn danh. Tắt
          chấm ẩn danh để xem tệp PDF và đọc CV ở tab Dữ kiện.
        </p>
      </div>
    );

  const { marker } = state.report;
  const quotePage = quote ? page : null;
  const found =
    quote !== null &&
    state.report.pages.some(
      (item) =>
        item.page === quotePage &&
        blindPieces(item.text, marker, quote.text).some(
          (piece) => piece.kind === "quote",
        ),
    );
  return (
    <div className="pdf-pane blind-pane">
      <header className="pdf-pane-heading">
        <h2 className="pdf-file-name">Bản chữ AI đọc</h2>
        <p>
          Phiên bản {state.report.version_number} · {state.report.pages.length}{" "}
          trang
        </p>
        <p className="pdf-pane-note">
          Phần “{marker}” là chỗ đã ẩn: tên, liên hệ và các dòng thông tin cá
          nhân có nhãn.
        </p>
      </header>
      {(quote || actions) && (
        <div className="pdf-quote-strip">
          {quote && (
            <p role="status">
              <span className="pdf-quote-label">Trích dẫn · trang {page}</span>
              <q>{quote.text}</q>
              {!found && (
                <span className="pdf-quote-missing">
                  Không định vị được đoạn này trong bản chữ; đối chiếu theo nội
                  dung trích dẫn.
                </span>
              )}
            </p>
          )}
          <div className="pdf-quote-actions">
            {actions}
            {quote && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearQuote}
              >
                Bỏ chọn
              </Button>
            )}
          </div>
        </div>
      )}
      <div ref={pages} className="pdf-viewer-pages blind-pages">
        {state.report.pages.map((item) => (
          <section
            key={item.page}
            data-page={item.page}
            className="blind-page"
            aria-label={`Trang ${String(item.page)}`}
          >
            <h3>Trang {item.page}</h3>
            <p>
              {blindPieces(
                item.text,
                marker,
                item.page === quotePage ? (quote?.text ?? null) : null,
              ).map((piece, index) =>
                piece.kind === "hidden" ? (
                  <span key={index} className="blind-hidden">
                    {piece.text}
                  </span>
                ) : piece.kind === "quote" ? (
                  <mark key={index} className="blind-quote">
                    {piece.text}
                  </mark>
                ) : (
                  piece.text
                ),
              )}
            </p>
          </section>
        ))}
      </div>
    </div>
  );
}
