import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  PdfRequestError,
  uploadPdf,
  type PdfRecord,
  type PdfTarget,
} from "./client";

type Phase =
  | "waiting"
  | "hashing"
  | "sending"
  | "validating"
  | "complete"
  | "cancelled"
  | "failed"
  | "duplicate";
export type UploadItem = {
  id: string;
  target: PdfTarget;
  file: File | undefined;
  name: string;
  size: number;
  operation: string;
  duplicate: boolean;
  phase: Phase;
  loaded: number;
  message: string | undefined;
  record?: PdfRecord;
};

class UploadQueue {
  items: readonly UploadItem[] = [];
  private active: { id: string; abort: AbortController } | undefined;
  private listeners = new Set<() => void>();
  constructor(
    private readonly session: MemorySessionState | null | undefined,
    private readonly progressIntervalMs: number,
  ) {}
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  };
  snapshot = () => this.items;
  private update(items: readonly UploadItem[]) {
    this.items = items;
    this.listeners.forEach((listener) => {
      listener();
    });
  }
  private patch(id: string, value: Partial<UploadItem>) {
    this.update(
      this.items.map((item) => (item.id === id ? { ...item, ...value } : item)),
    );
  }
  add(target: PdfTarget, files: FileList, maxBytes: number, queueSize: number) {
    if (!this.session?.identity()) return;
    const existing = this.items.filter((item) => item.phase !== "complete");
    const available = Math.max(0, queueSize - existing.length);
    const accepted = Array.from(files)
      .slice(0, available)
      .map((file): UploadItem => {
        const valid = file.size > 0 && file.size <= maxBytes;
        return {
          id: crypto.randomUUID(),
          operation: crypto.randomUUID(),
          target,
          file: valid ? file : undefined,
          name: file.name,
          size: file.size,
          duplicate: false,
          phase: valid ? "waiting" : "failed",
          loaded: 0,
          message: valid
            ? undefined
            : "Tệp rỗng hoặc vượt giới hạn kích thước.",
        };
      });
    this.update([...existing, ...accepted]);
    void this.advance();
  }
  cancel(id: string) {
    if (this.active?.id === id) this.active.abort.abort();
    this.patch(id, {
      phase: "cancelled",
      message: "Đã dừng gửi. Thử lại để xác nhận nếu máy chủ đã nhận tệp.",
    });
  }
  retry(id: string, duplicate = false) {
    const item = this.items.find((entry) => entry.id === id);
    if (
      !item?.file ||
      !["cancelled", "failed", "duplicate"].includes(item.phase)
    )
      return;
    this.patch(id, {
      phase: "waiting",
      loaded: 0,
      message: undefined,
      ...(duplicate ? { operation: crypto.randomUUID(), duplicate: true } : {}),
    });
    void this.advance();
  }
  dismiss(id: string) {
    this.update(this.items.filter((item) => item.id !== id));
  }
  clear() {
    this.active?.abort.abort();
    this.active = undefined;
    this.update([]);
  }
  private async advance() {
    const session = this.session;
    if (!session?.identity() || this.active) return;
    const next = this.items.find((item) => item.phase === "waiting");
    const file = next?.file;
    if (!next || !file) return;
    const abort = new AbortController();
    const pending = { id: next.id, abort };
    this.active = pending;
    const current = () => this.active === pending && !abort.signal.aborted;
    try {
      this.patch(next.id, { phase: "hashing" });
      const bytes = await file.arrayBuffer();
      abort.signal.throwIfAborted();
      const hash = await crypto.subtle.digest("SHA-256", bytes);
      abort.signal.throwIfAborted();
      this.patch(next.id, { phase: "sending" });
      const digest = Array.from(new Uint8Array(hash), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const record = await uploadPdf(
        session,
        next.target,
        file,
        digest,
        next.operation,
        next.duplicate,
        abort.signal,
        this.progressIntervalMs,
        (loaded) => {
          if (current())
            this.patch(next.id, {
              loaded,
              phase: loaded >= file.size ? "validating" : "sending",
            });
        },
      );
      if (current())
        this.patch(next.id, {
          phase: "complete",
          loaded: file.size,
          record,
          file: undefined,
        });
    } catch (error) {
      if (current()) {
        const message =
          error instanceof PdfRequestError
            ? error.message
            : "Chưa nhận được kết quả. Thử lại cùng tệp để kiểm tra lần gửi.";
        this.patch(next.id, {
          phase:
            error instanceof PdfRequestError &&
            error.code === "PDF_DUPLICATE_REVIEW"
              ? "duplicate"
              : "failed",
          message,
        });
      }
    } finally {
      if (this.active === pending) {
        this.active = undefined;
        void this.advance();
      }
    }
  }
}

const Uploads = createContext<UploadQueue | null>(null);

export function PdfUploads({
  session,
  progressIntervalMs,
  children,
}: PropsWithChildren<{
  session: MemorySessionState | null | undefined;
  progressIntervalMs: number;
}>) {
  const [identity, setIdentity] = useState(
    () => session?.identity()?.session_id,
  );
  const queue = useMemo(
    () => new UploadQueue(session, progressIntervalMs),
    [session, identity, progressIntervalMs],
  );
  useEffect(() => {
    const sync = () => {
      const next = session?.identity()?.session_id;
      if (next !== identity) queue.clear();
      setIdentity(next);
    };
    sync();
    const unsubscribe = session?.subscribe(sync);
    return () => {
      unsubscribe?.();
      queue.clear();
    };
  }, [session, identity, queue]);
  return <Uploads.Provider value={queue}>{children}</Uploads.Provider>;
}

export function usePdfUploads() {
  const queue = useContext(Uploads);
  if (!queue) throw new Error("PDF_QUEUE_CONTEXT_REQUIRED");
  return queue;
}
