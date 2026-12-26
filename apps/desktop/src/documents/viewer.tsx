import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?worker&url";
import { getPdf, type PdfRecord, type PdfTarget } from "./client";
import { quoteMarks, type QuoteMark } from "./quote-marks";
import "./style.css";

// Canvas and embedded image bounds for the interactive renderer.
const MAX_PIXELS = 8_388_608;
const MAX_EDGE = 4096;

/** Page width: the box width ("fit") or that width times a zoom factor. */
export type PdfZoom = "fit" | 1.25 | 1.5;

/** A cited quote to mark on the page; `seq` changes on every new jump to it. */
export type PdfQuote = { text: string; seq: number };

type PdfCanvas = {
  document: PDFDocumentProxy | undefined;
  error: string;
  painted: number;
  /** Boxes of the cited quote on the painted page; null when it was not found. */
  marks: QuoteMark[] | null;
  /** True once the painted page and quote marks match the current `page` and `quote`. */
  marksReady: boolean;
  /** CSS width of the painted page when zoomed past the box; null when it fits. */
  zoomedWidth: number | null;
  canvas: RefObject<HTMLCanvasElement | null>;
  container: RefObject<HTMLDivElement | null>;
};

/** Loads one stored PDF and paints `page` into the returned canvas. Key the caller by record. */
function usePdfCanvas(
  session: MemorySessionState,
  target: PdfTarget,
  record: PdfRecord,
  page: number,
  zoom: PdfZoom = "fit",
  quote: PdfQuote | null = null,
): PdfCanvas {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState<{
    page: number;
    quote: string;
    marks: QuoteMark[] | null;
  } | null>(null);
  const [zoomedWidth, setZoomedWidth] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const placed = useRef<{ page: number; seq: number } | null>(null);
  const [width, setWidth] = useState(0);
  const quoteText = quote?.text ?? "";
  const { candidate_id, revision } = target;
  useEffect(() => {
    const controller = new AbortController();
    const ticket = session.ticket();
    let loading: PDFDocumentLoadingTask | undefined;
    const load = async () => {
      try {
        const bytes = await getPdf(
          session,
          { candidate_id, revision },
          record.id,
          controller.signal,
        );
        const pdf = await import("pdfjs-dist");
        controller.signal.throwIfAborted();
        if (!session.isCurrent(ticket)) return;
        pdf.GlobalWorkerOptions.workerSrc = workerUrl;
        loading = pdf.getDocument({
          data: new Uint8Array(bytes),
          enableXfa: false,
          useSystemFonts: true,
          useWasm: false,
          disableFontFace: true,
          maxImageSize: MAX_PIXELS,
          stopAtErrors: true,
          verbosity: 0,
        });
        const loaded = await loading.promise;
        if (!controller.signal.aborted && session.isCurrent(ticket))
          setDocument(loaded);
      } catch (failure) {
        if (!controller.signal.aborted && session.isCurrent(ticket)) {
          setError(
            failure instanceof Error && failure.name === "PdfRequestError"
              ? failure.message
              : "Không thể mở tài liệu PDF.",
          );
        }
      }
    };
    // React's development setup/cleanup replay must not send a redundant read.
    const start = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(start);
      controller.abort();
      if (loading) void loading.destroy().catch(() => undefined);
    };
  }, [session, candidate_id, revision, record.id]);
  useEffect(() => {
    const box = container.current;
    if (!box) return;
    setWidth(box.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry?.contentRect.width ?? 0);
    });
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, [document]);
  useEffect(() => {
    const output = canvas.current;
    if (!document || !output || !width) return;
    let rendering: RenderTask | undefined;
    const paint = new AbortController();
    const active = () => !paint.signal.aborted;
    void (async () => {
      try {
        const pdfPage = await document.getPage(page);
        if (!active()) return;
        const natural = pdfPage.getViewport({ scale: 1 });
        const cssWidth = zoom === "fit" ? width : Math.round(width * zoom);
        const scale = Math.min(
          (cssWidth * Math.min(devicePixelRatio, 2)) / natural.width,
          MAX_EDGE / natural.width,
          MAX_EDGE / natural.height,
          Math.sqrt(MAX_PIXELS / (natural.width * natural.height)),
        );
        const viewport = pdfPage.getViewport({ scale });
        output.width = Math.max(1, Math.floor(viewport.width));
        output.height = Math.max(1, Math.floor(viewport.height));
        rendering = pdfPage.render({
          canvas: output,
          viewport,
          annotationMode: 0,
        });
        await rendering.promise;
        let found: QuoteMark[] | null = null;
        if (quoteText) {
          try {
            const content = await pdfPage.getTextContent();
            const pieces = content.items.flatMap((item) =>
              "str" in item
                ? [
                    {
                      str: item.str,
                      transform: item.transform as number[],
                      width: item.width,
                    },
                  ]
                : [],
            );
            found = quoteMarks(pieces, natural, quoteText);
          } catch {
            // A page without a readable text layer is still shown; only the marks are missing.
          }
        }
        if (active()) {
          setRendered({ page, quote: quoteText, marks: found });
          setZoomedWidth(zoom === "fit" ? null : cssWidth);
          setError("");
        }
      } catch {
        if (active()) {
          setError("Không thể hiển thị trang PDF này.");
        }
      }
    })();
    return () => {
      paint.abort();
      rendering?.cancel();
    };
  }, [document, page, width, zoom, quoteText]);
  const painted = rendered?.page ?? 0;
  const matched =
    !error && rendered?.page === page && rendered.quote === quoteText
      ? rendered
      : null;
  const marksReady = matched !== null;
  const marks = matched?.marks ?? null;
  // A new page starts at its top; a cited quote is scrolled into view once per jump.
  const seq = quote?.seq ?? 0;
  useEffect(() => {
    const box = container.current;
    if (!box || !marksReady) return;
    const prev = placed.current;
    if (seq === 0) {
      placed.current = { page, seq: 0 };
      if (prev?.page === page) return;
      box.scrollTo({ top: 0, left: 0 });
      return;
    }
    if (prev?.page === page && prev.seq === seq) return;
    placed.current = { page, seq };
    const first = marks?.[0];
    const frame = box.querySelector<HTMLElement>(".pdf-page-frame");
    if (first && frame) {
      const y = frame.offsetTop + first.top * frame.clientHeight;
      const x = frame.offsetLeft + first.left * frame.clientWidth;
      box.scrollTo({
        top: Math.max(0, y - box.clientHeight / 3),
        left: Math.max(0, x - 24),
      });
    } else box.scrollTo({ top: 0, left: 0 });
  }, [page, marksReady, marks, seq]);
  return {
    document,
    error,
    painted,
    marks,
    marksReady,
    zoomedWidth,
    canvas,
    container,
  };
}

function PdfPages({
  view,
  page,
  cited = false,
}: {
  view: PdfCanvas;
  page: number;
  /** A quote on this page was just cited: the page box is outlined. */
  cited?: boolean;
}) {
  const hidden = !!view.error || view.painted !== page;
  return (
    <div
      className="pdf-viewer-pages rounded-[var(--radius)] border border-border"
      ref={view.container}
      tabIndex={0}
      role="region"
      aria-label="Khung trang tài liệu PDF"
      data-cited={cited ? "true" : undefined}
    >
      {view.error ? (
        <p role="alert" className="p-4 text-sm font-medium text-destructive">
          {view.error}
        </p>
      ) : (
        view.painted !== page && (
          <p role="status" className="p-4 text-sm text-muted-foreground">
            Đang hiển thị trang…
          </p>
        )
      )}
      <div
        className="pdf-page-frame"
        hidden={hidden}
        data-zoomed={view.zoomedWidth ? "true" : undefined}
      >
        <canvas
          ref={view.canvas}
          aria-label={`Trang ${String(page)} của tài liệu PDF`}
          hidden={hidden}
          style={
            view.zoomedWidth
              ? { width: `${String(view.zoomedWidth)}px` }
              : undefined
          }
        />
        {cited &&
          view.marks?.map((mark, index) => (
            <span
              key={index}
              className="pdf-quote-mark"
              aria-hidden="true"
              style={{
                left: `${String(mark.left * 100)}%`,
                top: `${String(mark.top * 100)}%`,
                width: `${String(mark.width * 100)}%`,
                height: `${String(mark.height * 100)}%`,
              }}
            />
          ))}
      </div>
    </div>
  );
}

const ZOOMS: readonly { value: PdfZoom; label: string }[] = [
  { value: "fit", label: "Vừa khung" },
  { value: 1.25, label: "125%" },
  { value: 1.5, label: "150%" },
];

function PdfZoomControl({
  zoom,
  setZoom,
  disabled,
}: {
  zoom: PdfZoom;
  setZoom: (zoom: PdfZoom) => void;
  disabled: boolean;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-2 gap-y-2.5"
      role="group"
      aria-label="Cỡ trang CV"
    >
      {ZOOMS.map((option) => {
        const active = zoom === option.value;
        return (
          <Button
            key={option.value}
            type="button"
            variant={active ? "default" : "outline"}
            size="sm"
            aria-pressed={active}
            disabled={disabled}
            className={active ? "cv-selected-pill-25d" : undefined}
            onClick={() => {
              setZoom(option.value);
            }}
          >
            <span>{option.label}</span>
          </Button>
        );
      })}
    </div>
  );
}

function PdfPageNav({
  ready,
  page,
  pageCount,
  setPage,
}: {
  ready: boolean;
  page: number;
  pageCount: number;
  setPage: (page: number) => void;
}) {
  return (
    <div className="pdf-viewer-nav">
      <Button
        variant="outline"
        size="sm"
        disabled={!ready || page <= 1}
        onClick={() => {
          setPage(page - 1);
        }}
      >
        <IconChevronLeft className="size-4" aria-hidden="true" />
        Trang trước
      </Button>
      <span
        aria-live="polite"
        className="text-sm font-medium text-muted-foreground tabular-nums"
      >
        Trang{" "}
        <span className="font-mono">
          {page} / {pageCount}
        </span>
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={!ready || page >= pageCount}
        onClick={() => {
          setPage(page + 1);
        }}
      >
        Trang sau
        <IconChevronRight className="size-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

/**
 * The PDF shown beside other work. The host owns the page, so a cited quote elsewhere on
 * the screen can turn it. Key it by `record.id`.
 */
export function PdfPane({
  session,
  target,
  record,
  page,
  setPage,
  note,
  quote = null,
  clearQuote,
  actions,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  record: PdfRecord;
  page: number;
  setPage: (page: number) => void;
  /** Why this upload is the one shown, under its name. */
  note?: ReactNode;
  /** The quote cited on this page, shown above it and marked on it. */
  quote?: PdfQuote | null;
  clearQuote?: () => void;
  /** Extra commands beside the citation, such as a way back to the work. */
  actions?: ReactNode;
}) {
  const [zoom, setZoom] = useState<PdfZoom>("fit");
  const view = usePdfCanvas(session, target, record, page, zoom, quote);
  return (
    <div data-cv-screen="" className="pdf-pane">
      <header className="pdf-pane-heading">
        <h2 className="pdf-file-name text-foreground">{record.file_name}</h2>
        <p className="text-xs text-muted-foreground">
          Phiên bản {record.version_number} · {record.page_count} trang
        </p>
        {note}
      </header>
      {(quote || actions) && (
        <div className="pdf-quote-strip border border-border">
          {quote && (
            <p role="status">
              <span className="pdf-quote-label">Trích dẫn · trang {page}</span>
              <q>{quote.text}</q>
              {view.marksReady && !view.marks && (
                <span className="pdf-quote-missing">
                  Không định vị được đoạn này trên trang; đối chiếu theo nội
                  dung trích dẫn.
                </span>
              )}
            </p>
          )}
          <div className="pdf-quote-actions">
            {actions}
            {quote && clearQuote && (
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
      <PdfPages view={view} page={page} cited={!!quote} />
      <div className="pdf-pane-tools pt-1 pb-2.5">
        <PdfPageNav
          ready={!!view.document}
          page={page}
          pageCount={record.page_count}
          setPage={setPage}
        />
        <PdfZoomControl
          zoom={zoom}
          setZoom={setZoom}
          disabled={!view.document}
        />
      </div>
    </div>
  );
}

export function PdfViewer({
  session,
  target,
  record,
  close,
  aside,
  returnFocusTo,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  record: PdfRecord;
  close: () => void;
  /** Shown beside the pages; `goTo` opens a cited page. */
  aside?: (goTo: (page: number, quote?: string) => void) => ReactNode;
  /** Preferred control to focus on closing; falls back to this file's preview button if omitted or detached. */
  returnFocusTo?: HTMLElement | null;
}) {
  const [page, setPage] = useState(1);
  const view = usePdfCanvas(session, target, record, page);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className={aside ? "pdf-viewer-dialog with-aside" : "pdf-viewer-dialog"}
        onCloseAutoFocus={(event) => {
          const trigger = returnFocusTo?.isConnected
            ? returnFocusTo
            : window.document.getElementById(`pdf-preview-${record.id}`);
          if (trigger?.isConnected) {
            event.preventDefault();
            trigger.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="pdf-file-name">
            {record.file_name}
          </DialogTitle>
          <DialogDescription>
            Phiên bản {record.version_number} · {record.page_count} trang
          </DialogDescription>
        </DialogHeader>
        <div className="pdf-viewer-body">
          <PdfPages view={view} page={page} />
          {aside?.((cited) => {
            if (cited >= 1 && cited <= record.page_count) setPage(cited);
          })}
        </div>
        <PdfPageNav
          ready={!!view.document}
          page={page}
          pageCount={record.page_count}
          setPage={setPage}
        />
      </DialogContent>
    </Dialog>
  );
}
