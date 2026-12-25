import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { IconEyeOff } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import {
  BLIND_FAILED,
  BLIND_NOTE,
  BLIND_NOTE_DETAIL,
  BlindRequestError,
  blindPieces,
  blindScoring,
  getBlindPages,
  setBlindScoring,
  subscribeBlindScoring,
  withoutName,
  type BlindPagesReport,
} from "../blind";

export function useBlindScoring(): boolean {
  return useSyncExternalStore(
    subscribeBlindScoring,
    blindScoring,
    blindScoring,
  );
}

/** The candidate's name on the screen below it, for the blind redaction of CV text. */
const BlindName = createContext<string | null>(null);
export const BlindNameProvider = BlindName.Provider;

/**
 * What a component runs CV text through before showing it (a quote, a fact, an excerpt, AI
 * text): while blind scoring is on, the candidate's name becomes the marker.
 */
export function useRedact(): (text: string) => string {
  const on = useBlindScoring();
  const name = useContext(BlindName);
  return useCallback(
    (text: string) => (on && name ? withoutName(text, name) : text),
    [on, name],
  );
}

/** Turns blind scoring on or off for every scoring screen of this computer. */
export function BlindToggle({
  on: override,
}: {
  on?: boolean | undefined;
} = {}) {
  const storedOn = useBlindScoring();
  const on = override ?? storedOn;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="shrink-0"
      onClick={() => {
        setBlindScoring(!on);
      }}
    >
      <IconEyeOff className="size-4" aria-hidden="true" />
      {on ? "Hiện lại tên ứng viên" : "Ẩn tên khi chấm"}
    </Button>
  );
}

/** Notice shown while blind scoring is on, with details and the toggle right beside it. */
export function BlindNotice({
  on,
  className,
}: {
  on?: boolean | undefined;
  className?: string | undefined;
} = {}) {
  const storedOn = useBlindScoring();
  const active = on ?? storedOn;
  if (!active) return null;
  return (
    <div
      className={
        className ??
        "flex flex-wrap items-start justify-between gap-2 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--brand-mark)_25%,var(--border))] bg-[color-mix(in_oklab,var(--accent)_55%,var(--card))] px-3 py-2 text-xs text-foreground"
      }
    >
      <div className="grid min-w-0 flex-[1_1_16rem] gap-1">
        <p className="m-0 font-medium text-[var(--brand-text)]">{BLIND_NOTE}</p>
        <details className="text-xs text-muted-foreground">
          <summary className="w-fit cursor-pointer font-medium text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
            Chi tiết
          </summary>
          <p className="mt-1 mb-0 leading-[1.5]">{BLIND_NOTE_DETAIL}</p>
        </details>
      </div>
      <BlindToggle on={active} />
    </div>
  );
}

type BlindState =
  | { kind: "loading" }
  | { kind: "ready"; report: BlindPagesReport }
  | { kind: "failed"; message: string };

/**
 * The left pane while blind scoring is on: the application's current CV as the AI reads it,
 * page by page, the hidden parts marked. A citation of that CV scrolls to its page and marks
 * the quote; a citation of another version only names its page, since its text is not here.
 */
export function BlindPane({
  session,
  applicationId,
  refreshKey,
  documentId,
  page,
  jump,
  quote,
  aiSource,
  clearQuote,
  actions,
  onDocument,
}: {
  session: MemorySessionState;
  applicationId: string;
  refreshKey: number;
  /** The CV upload the screen is on (a citation's), or null for the current one. */
  documentId: string | null;
  page: number;
  /** Counts the jumps to a page; each one scrolls once. */
  jump: number;
  quote: string | null;
  /** The upload the latest AI proposal read, if any. */
  aiSource: { documentId: string; version: number } | null;
  clearQuote: () => void;
  actions?: ReactNode;
  /** Reports which CV document this pane currently renders (null when unavailable/failed). */
  onDocument?: ((documentId: string | null) => void) | undefined;
}) {
  const [state, setState] = useState<BlindState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const pages = useRef<HTMLDivElement>(null);
  const placed = useRef<string | null>(null);
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    if (shownFor.current !== applicationId) {
      shownFor.current = applicationId;
      setState({ kind: "loading" });
    } else {
      setState((previous) =>
        previous.kind === "ready" ? previous : { kind: "loading" },
      );
    }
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
  useEffect(() => {
    if (state.kind === "loading") return;
    onDocument?.(
      state.kind === "ready" && state.report.state === "ready"
        ? state.report.document_id
        : null,
    );
  }, [state, onDocument]);
  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const redact = useRedact();
  const report = state.kind === "ready" ? state.report : null;
  const here =
    report?.state === "ready" &&
    (documentId === null || documentId === report.document_id);
  // A quote may hold the name the blind text hides: shown and looked for with it hidden too.
  const cited = here && quote !== null ? redact(quote) : null;
  const found =
    cited !== null &&
    !!report?.pages.some(
      (item) =>
        item.page === page &&
        blindPieces(item.text, report.marker, cited).some(
          (piece) => piece.kind === "quote",
        ),
    );
  // Once per jump: a refreshed text keeps the place the reader scrolled to.
  useEffect(() => {
    const box = pages.current;
    if (!report || !box || !here) return;
    const key = `${String(report.document_id)}:${String(jump)}:${String(page)}`;
    if (placed.current === key) return;
    placed.current = key;
    const target =
      (found ? box.querySelector<HTMLElement>(".blind-quote") : null) ??
      box.querySelector<HTMLElement>(`[data-page="${String(page)}"]`);
    if (target)
      box.scrollTo({ top: Math.max(0, target.offsetTop - (found ? 64 : 8)) });
  }, [report, here, page, jump, found]);

  if (state.kind === "loading")
    return (
      <p role="status" className="m-0 p-4 text-sm text-muted-foreground">
        Đang đọc bản chữ của CV…
      </p>
    );
  if (state.kind === "failed")
    return (
      <div className="grid justify-items-start gap-2 p-2" role="alert">
        <h2 className="m-0 text-base font-semibold text-foreground">
          Chưa mở được bản chữ của CV
        </h2>
        <p className="m-0 text-muted-foreground">{state.message}</p>
        <Button type="button" variant="outline" onClick={retry}>
          Thử lại
        </Button>
      </div>
    );
  if (state.report.state === "unavailable")
    return (
      <div className="grid justify-items-start gap-2 p-2">
        <h2 className="m-0 text-base font-semibold text-foreground">
          Chưa có bản chữ của CV
        </h2>
        <p className="m-0 text-muted-foreground">
          CV hiện tại chưa được đọc nên chưa có bản chữ để chấm ẩn danh. Tắt
          chấm ẩn danh để xem tệp PDF và đọc CV ở tab Dữ kiện.
        </p>
      </div>
    );

  const { marker } = state.report;
  const aiElsewhere =
    aiSource !== null && aiSource.documentId !== state.report.document_id;
  return (
    <div className="pdf-pane">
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
        {aiElsewhere && (
          <p className="pdf-pane-note">
            Đây là bản CV hiện tại; đề xuất AI gần nhất đọc phiên bản{" "}
            {aiSource.version}.
          </p>
        )}
      </header>
      {(quote || actions) && (
        <div className="pdf-quote-strip">
          {quote && (
            <p role="status">
              <span className="pdf-quote-label">Trích dẫn · trang {page}</span>
              <q>{redact(quote)}</q>
              {!here ? (
                <span className="pdf-quote-missing">
                  Trích dẫn này thuộc một phiên bản CV khác với bản chữ đang
                  hiện; đối chiếu theo nội dung trích dẫn.
                </span>
              ) : (
                !found && (
                  <span className="pdf-quote-missing">
                    Không định vị được đoạn này trong bản chữ; đối chiếu theo
                    nội dung trích dẫn.
                  </span>
                )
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
      <div
        ref={pages}
        tabIndex={0}
        role="region"
        aria-label="Khung trang bản chữ AI đọc"
        className="pdf-viewer-pages relative grid content-start gap-3"
      >
        {state.report.pages.map((item) => (
          <section
            key={item.page}
            data-page={item.page}
            className="rounded-[var(--radius)] border border-border bg-card p-4 shadow-[var(--shadow-xs)]"
            aria-label={`Trang ${String(item.page)}`}
          >
            <h3 className="mt-0 mb-2 text-xs font-semibold text-muted-foreground tabular-nums">
              Trang {item.page}
            </h3>
            <p className="m-0 text-sm leading-[1.65] whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
              {blindPieces(
                item.text,
                marker,
                item.page === page ? cited : null,
              ).map((piece, index) =>
                piece.kind === "hidden" ? (
                  <span
                    key={index}
                    className="rounded-[var(--radius-badge)] bg-muted px-1 py-px text-[0.8125rem] font-medium text-muted-foreground"
                  >
                    {piece.text}
                  </span>
                ) : piece.kind === "quote" ? (
                  <mark
                    key={index}
                    className="blind-quote rounded-[var(--radius-badge)] bg-accent px-[3px] py-px text-accent-foreground outline-1 outline-[var(--brand-mark)] forced-colors:outline-[Highlight]"
                  >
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
