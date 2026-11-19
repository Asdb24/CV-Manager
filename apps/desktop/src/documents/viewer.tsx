import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@cv/ui/reference/components/ui/dialog";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?worker&url";
import { getPdf, type PdfRecord, type PdfTarget } from "./client";

// Canvas and embedded image bounds for the interactive renderer.
const MAX_PIXELS = 8_388_608;
const MAX_EDGE = 4096;

export function PdfViewer({
  session,
  target,
  record,
  close,
  onPreview,
  aside,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  record: PdfRecord;
  close: () => void;
  onPreview: (available: boolean) => void;
  /** Shown beside the pages; `goTo` opens a cited page. */
  aside?: (goTo: (page: number) => void) => ReactNode;
}) {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [painted, setPainted] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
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
          onPreview(false);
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
  }, [session, candidate_id, revision, record.id, onPreview]);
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
        const zoom = Math.min(
          (width * Math.min(devicePixelRatio, 2)) / natural.width,
          MAX_EDGE / natural.width,
          MAX_EDGE / natural.height,
          Math.sqrt(MAX_PIXELS / (natural.width * natural.height)),
        );
        const viewport = pdfPage.getViewport({ scale: zoom });
        output.width = Math.max(1, Math.floor(viewport.width));
        output.height = Math.max(1, Math.floor(viewport.height));
        rendering = pdfPage.render({
          canvas: output,
          viewport,
          annotationMode: 0,
        });
        await rendering.promise;
        if (active()) {
          setPainted(page);
          setError("");
          onPreview(true);
        }
      } catch {
        if (active()) {
          onPreview(false);
          setError("Không thể hiển thị trang PDF này.");
        }
      }
    })();
    return () => {
      paint.abort();
      rendering?.cancel();
    };
  }, [document, page, width, onPreview]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className={aside ? "pdf-viewer-dialog with-aside" : "pdf-viewer-dialog"}
        onCloseAutoFocus={(event) => {
          const trigger = window.document.getElementById(
            `pdf-preview-${record.id}`,
          );
          if (trigger) {
            event.preventDefault();
            trigger.focus();
          }
        }}
      >
        <DialogTitle className="pdf-file-name">{record.file_name}</DialogTitle>
        <DialogDescription>
          Phiên bản {record.version_number} · {record.page_count} trang
        </DialogDescription>
        <div className="pdf-viewer-body">
          <div className="pdf-viewer-pages" ref={container}>
            {error ? (
              <p role="alert">{error}</p>
            ) : (
              painted !== page && <p role="status">Đang hiển thị trang…</p>
            )}
            <canvas
              ref={canvas}
              aria-label={`Trang ${String(page)} của tài liệu PDF`}
              hidden={!!error || painted !== page}
            />
          </div>
          {aside?.((cited) => {
            if (cited >= 1 && cited <= record.page_count) setPage(cited);
          })}
        </div>
        <div className="pdf-viewer-nav">
          <Button
            variant="outline"
            disabled={!document || page <= 1}
            onClick={() => {
              setPage(page - 1);
            }}
          >
            Trang trước
          </Button>
          <span aria-live="polite">
            Trang {page} / {record.page_count}
          </span>
          <Button
            variant="outline"
            disabled={!document || page >= record.page_count}
            onClick={() => {
              setPage(page + 1);
            }}
          >
            Trang sau
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
