import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  IconEye,
  IconFileText,
  IconFileUpload,
  IconRefresh,
} from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Progress } from "@cv/ui/components/ui/progress";
import type { MemorySessionState } from "@cv/api-client/session";
import type { Candidate } from "../candidates/client";
import type { PdfPresence } from "../candidates/use-pdf-presence";
import {
  changePdf,
  listPdfs,
  pdfLimits,
  pdfReadingState,
  viewablePdf,
  type PdfReadingState,
  type PdfRecord,
} from "./client";
import { usePdfUploads, type UploadItem } from "./uploads";
import { PdfFacts } from "./facts";
import { PdfViewer } from "./viewer";
import "./style.css";

const phaseLabel: Record<UploadItem["phase"], string> = {
  waiting: "Đang chờ gửi",
  hashing: "Đang đọc tệp",
  sending: "Đang gửi",
  validating: "Đang kiểm tra và lưu",
  reading: "Đang đọc CV",
  complete: "Đã đọc xong",
  unreadable: "Đã lưu CV",
  read_failed: "Đã lưu CV",
  cancelled: "Đã dừng gửi",
  failed: "Chưa lưu được",
  duplicate: "CV này đã có",
};
const message = (error: unknown) =>
  error instanceof Error && error.name === "PdfRequestError"
    ? error.message
    : "Chưa nhận được kết quả. Hãy kiểm tra kết nối rồi thử lại.";

function phaseBadgeVariant(phase: UploadItem["phase"]) {
  if (phase === "complete") return "success" as const;
  if (phase === "failed") return "destructive" as const;
  if (["duplicate", "cancelled", "unreadable", "read_failed"].includes(phase))
    return "warning" as const;
  return "accent" as const;
}

function pdfProblem(
  record: PdfRecord,
  readingState: PdfReadingState | undefined,
): string | null {
  if (record.removed_at) return "Đã gỡ";
  if (record.invalidated_at) return "Tệp này không còn mở được. Tải lại CV.";
  if (!viewablePdf(record)) return "Đang kiểm tra tệp, chưa mở được.";
  if (!record.integrity_verified_at) return "Tệp chưa được kiểm tra.";
  if (readingState === "unreadable") return "Không đọc được chữ trong CV này.";
  if (readingState === "failed") return "Chưa đọc được chữ trong CV này.";
  return null;
}

export function CandidatePdfs({
  session,
  candidate,
  canWrite,
  onPdfPresence,
}: {
  session: MemorySessionState;
  candidate: Candidate;
  canWrite: boolean;
  /** Reports the current PDF presence check state for this record. */
  onPdfPresence?: (presence: PdfPresence) => void;
}) {
  const queue = usePdfUploads();
  const items = useSyncExternalStore(
    queue.subscribe,
    queue.snapshot,
    queue.snapshot,
  );
  const id = useId();
  const [records, setRecords] = useState<PdfRecord[]>([]);
  const [nextAfter, setNextAfter] = useState<number | null>(null);
  const [limits, setLimits] = useState<{
    max_bytes: number;
    queue_size: number;
  }>();
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [listFailed, setListFailed] = useState(false);
  const [viewer, setViewer] = useState<PdfRecord>();
  const [readingStates, setReadingStates] = useState<
    Record<string, PdfReadingState>
  >({});
  const [action, setAction] = useState<{
    record: PdfRecord;
    name: "remove" | "restore";
  }>();
  const [acting, setActing] = useState(false);
  const actionOpener = useRef<HTMLElement | null>(null);
  const alive = useRef<AbortController>(null);
  const lifecycle = useRef<AbortController>(null);
  const readingCheck = useRef<AbortController>(null);
  const targetId = candidate.id;
  const revision = candidate.revision;
  const active =
    candidate.consent_status === "active" && !candidate.archived_at;
  const own = items.filter((item) => item.target.candidate_id === targetId);
  const readingInQueue = (documentId: string) =>
    own.some(
      (item) =>
        item.record?.id === documentId &&
        (item.phase === "waiting" || item.phase === "reading"),
    );
  const readingStateOf = (documentId: string): PdfReadingState | undefined =>
    readingInQueue(documentId) ? "running" : readingStates[documentId];
  const completed = own
    .filter((item) => item.record)
    .map((item) => `${item.id}:${item.phase}`)
    .join("|");
  const refreshReadingStates = useCallback(
    (batch: readonly PdfRecord[], replace: boolean) => {
      const base = alive.current?.signal;
      if (!base || base.aborted) return;
      if (replace) {
        readingCheck.current?.abort();
        readingCheck.current = new AbortController();
        const ids = new Set(batch.map((item) => item.id));
        setReadingStates((current) => {
          const kept: Record<string, PdfReadingState> = {};
          let changed = false;
          for (const [key, value] of Object.entries(current)) {
            if (ids.has(key)) kept[key] = value;
            else changed = true;
          }
          return changed ? kept : current;
        });
      }
      const signal = readingCheck.current
        ? AbortSignal.any([base, readingCheck.current.signal])
        : base;
      void (async () => {
        for (const record of batch) {
          if (signal.aborted) return;
          if (!viewablePdf(record)) continue;
          try {
            const state = await pdfReadingState(
              session,
              { candidate_id: targetId, revision },
              record.id,
              signal,
            );
            signal.throwIfAborted();
            setReadingStates((current) =>
              current[record.id] === state
                ? current
                : { ...current, [record.id]: state },
            );
          } catch {
            // Transient failures do not hide the CV or mark it broken.
          }
        }
      })();
    },
    [session, targetId, revision],
  );
  const load = useCallback(
    (signal: AbortSignal, after?: number) => {
      setLoading(true);
      if (after === undefined) setListFailed(false);
      void listPdfs(
        session,
        { candidate_id: targetId, revision },
        signal,
        after,
      )
        .then((page) => {
          signal.throwIfAborted();
          setRecords((current) =>
            after === undefined
              ? page.items
              : [
                  ...current,
                  ...page.items.filter(
                    (item) =>
                      !current.some((existing) => existing.id === item.id),
                  ),
                ],
          );
          setNextAfter(page.next_after);
          refreshReadingStates(page.items, after === undefined);
        })
        .catch((error: unknown) => {
          if (!signal.aborted) {
            if (after === undefined) setListFailed(true);
            setNotice(message(error));
          }
        })
        .finally(() => {
          if (!signal.aborted) setLoading(false);
        });
    },
    [session, targetId, revision, refreshReadingStates],
  );
  useEffect(() => {
    const controller = new AbortController();
    alive.current = controller;
    if (active) {
      void pdfLimits(
        session,
        { candidate_id: targetId, revision },
        controller.signal,
      )
        .then((value) => {
          if (!controller.signal.aborted) setLimits(value);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setNotice(message(error));
        });
    }
    return () => {
      controller.abort();
      lifecycle.current?.abort();
      readingCheck.current?.abort();
    };
  }, [session, targetId, revision, active]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    load(controller.signal);
    return () => {
      controller.abort();
    };
  }, [load, completed, active]);
  const hasUploaded = own.some((item) => item.record !== undefined);
  const presence: PdfPresence =
    records.length > 0 || hasUploaded
      ? "present"
      : loading
        ? "loading"
        : listFailed
          ? "failed"
          : "empty";
  useEffect(() => {
    if (active) onPdfPresence?.(presence);
  }, [active, presence, onPdfPresence]);
  function reload(after?: number) {
    const signal = alive.current?.signal;
    if (!signal || loading) return;
    setNotice("");
    load(signal, after);
  }
  async function confirm() {
    if (!action || lifecycle.current) return;
    const request = new AbortController();
    lifecycle.current = request;
    setActing(true);
    setNotice("");
    try {
      const updated = await changePdf(
        session,
        { candidate_id: targetId, revision },
        action.record,
        action.name,
        request.signal,
      );
      if (request.signal.aborted) return;
      setRecords((current) =>
        current.map((record) => (record.id === updated.id ? updated : record)),
      );
      if (viewablePdf(updated)) refreshReadingStates([updated], false);
      setAction(undefined);
    } catch (error) {
      if (!request.signal.aborted) {
        setAction(undefined);
        setNotice(message(error));
      }
    } finally {
      lifecycle.current = null;
      if (!request.signal.aborted) setActing(false);
    }
  }
  if (!active) return null;
  return (
    <Card data-cv-screen="">
      <section className="candidate-pdfs" aria-labelledby={id}>
        <CardHeader className="pb-3">
          <div className="pdf-section-heading">
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-[var(--radius)] bg-accent text-accent-foreground">
                <IconFileText className="size-4" aria-hidden="true" />
              </span>
              <h3
                id={id}
                className="m-0 text-base font-semibold leading-snug text-card-foreground"
              >
                Tài liệu CV
              </h3>
            </div>
            <div className="pdf-actions">
              <Button
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() => {
                  reload();
                }}
              >
                <IconRefresh className="size-4" aria-hidden="true" />
                Tải lại
              </Button>
              {canWrite && limits && (
                <>
                  <input
                    className="sr-only w-px! min-w-0! p-0!"
                    type="file"
                    accept=".pdf,application/pdf"
                    multiple
                    id={`${id}-upload`}
                    aria-label="Chọn tệp PDF"
                    onChange={(event) => {
                      if (event.target.files?.length) {
                        const rejected = queue.add(
                          { candidate_id: targetId, revision },
                          event.target.files,
                          limits.max_bytes,
                          limits.queue_size,
                        );
                        setNotice(
                          rejected > 0
                            ? "Hàng đợi đã đầy. Một số tệp chưa được thêm."
                            : "",
                        );
                      }
                      event.target.value = "";
                    }}
                  />
                  <Button
                    size="sm"
                    variant="default"
                    onClick={() =>
                      document.getElementById(`${id}-upload`)?.click()
                    }
                  >
                    <IconFileUpload className="size-4" aria-hidden="true" />
                    Thêm PDF
                  </Button>
                </>
              )}
            </div>
          </div>
          {canWrite && limits && presence === "empty" && (
            <p className="text-xs text-muted-foreground">
              Kiểm tra tên và liên hệ trước khi tải CV; sau đó không sửa được.
            </p>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {notice && (
            <p
              role="alert"
              className="rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
            >
              {notice}
            </p>
          )}
          {loading && (
            <p role="status" className="text-sm text-muted-foreground">
              Đang tải danh sách tài liệu…
            </p>
          )}
          {own.length > 0 && (
            <ul className="pdf-list space-y-2.5" aria-label="Tiến độ tải lên">
              {own.map((item) => {
                const label =
                  item.phase === "waiting" && item.record
                    ? "Đang chờ đọc CV"
                    : phaseLabel[item.phase];
                return (
                  <li
                    key={item.id}
                    className="space-y-2 rounded-[var(--radius)] border border-border bg-muted/45 p-3.5"
                  >
                    <div className="pdf-row">
                      <div className="pdf-row-details space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="pdf-file-name text-sm font-semibold text-foreground">
                            {item.name}
                          </strong>
                          <Badge variant={phaseBadgeVariant(item.phase)}>
                            {label}
                          </Badge>
                        </div>
                        <p
                          role="status"
                          className="text-xs text-muted-foreground"
                        >
                          {(item.phase === "read_failed" ||
                            item.phase === "unreadable") &&
                          item.message
                            ? item.message
                            : item.message
                              ? `${label} · ${item.message}`
                              : label}
                        </p>
                      </div>
                      <div className="pdf-actions">
                        {[
                          "waiting",
                          "hashing",
                          "sending",
                          "validating",
                        ].includes(item.phase) && !item.record ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              queue.cancel(item.id);
                            }}
                          >
                            Dừng gửi
                          </Button>
                        ) : item.phase === "reading" ||
                          (item.phase === "waiting" && item.record) ? null : (
                          <>
                            {item.phase === "read_failed" &&
                              item.record &&
                              canWrite && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    queue.retry(item.id);
                                  }}
                                >
                                  Đọc lại
                                </Button>
                              )}
                            {item.file &&
                              canWrite &&
                              item.target.revision === revision &&
                              ["failed", "cancelled"].includes(item.phase) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    queue.retry(item.id);
                                  }}
                                >
                                  Thử lại
                                </Button>
                              )}
                            {item.phase === "duplicate" &&
                              canWrite &&
                              item.target.revision === revision && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    queue.retry(item.id, true);
                                  }}
                                >
                                  Vẫn lưu tệp này
                                </Button>
                              )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                queue.dismiss(item.id);
                              }}
                            >
                              Ẩn tiến độ
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    {["sending", "validating"].includes(item.phase) && (
                      <Progress
                        value={
                          item.loaded > 0
                            ? Math.floor((item.loaded / item.size) * 100)
                            : null
                        }
                        aria-label={`Máy chủ đã nhận ${item.name}`}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {!loading && !listFailed && !records.length && (
            <p className="rounded-[var(--radius)] border border-dashed border-border bg-muted/40 p-5 text-center text-sm text-muted-foreground">
              Hồ sơ chưa có tài liệu PDF.
            </p>
          )}
          {records.length > 0 && (
            <ul
              className="pdf-list space-y-2.5"
              aria-label="Phiên bản tài liệu"
            >
              {records.map((record) => {
                const viewable = viewablePdf(record);
                const problem = pdfProblem(record, readingStateOf(record.id));
                const multipleVersions =
                  records.length >= 2 || nextAfter !== null;
                return (
                  <li
                    key={record.id}
                    className="space-y-2 rounded-[var(--radius)] border border-border bg-muted/35 p-3.5"
                  >
                    <div className="pdf-row">
                      <div className="pdf-row-details space-y-0.5">
                        <strong className="pdf-file-name block text-sm font-semibold text-foreground">
                          {record.file_name}
                        </strong>
                        <p className="text-xs text-muted-foreground">
                          {record.page_count} trang
                          {multipleVersions &&
                            ` · bản ${String(record.version_number)}`}
                        </p>
                      </div>
                      <div className="pdf-actions">
                        {viewable && (
                          <Button
                            id={`pdf-preview-${record.id}`}
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setViewer(record);
                            }}
                          >
                            <IconEye className="size-4" aria-hidden="true" />
                            Xem CV
                          </Button>
                        )}
                        {canWrite && !record.invalidated_at && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={(event) => {
                              actionOpener.current = event.currentTarget;
                              setAction({
                                record,
                                name: record.removed_at ? "restore" : "remove",
                              });
                            }}
                          >
                            {record.removed_at ? "Khôi phục" : "Gỡ"}
                          </Button>
                        )}
                      </div>
                    </div>
                    {problem && (
                      <p
                        className={
                          record.removed_at
                            ? "text-xs text-muted-foreground"
                            : "text-xs font-medium text-destructive"
                        }
                      >
                        {problem}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {nextAfter !== null && (
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() => {
                  reload(nextAfter);
                }}
              >
                Tải thêm phiên bản
              </Button>
            </div>
          )}
        </CardContent>
        {viewer && (
          <PdfViewer
            session={session}
            target={{ candidate_id: targetId, revision }}
            record={viewer}
            close={() => {
              setViewer(undefined);
              reload();
            }}
            aside={(goTo) => (
              <PdfFacts
                session={session}
                target={{ candidate_id: targetId, revision }}
                documentId={viewer.id}
                canWrite={canWrite}
                reading={readingInQueue(viewer.id)}
                goTo={goTo}
              />
            )}
          />
        )}
        <Dialog
          open={!!action}
          onOpenChange={(open) => {
            if (!open && !lifecycle.current) setAction(undefined);
          }}
        >
          {action && (
            <DialogContent
              data-cv-screen=""
              showCloseButton={!acting}
              className="max-w-lg"
              onEscapeKeyDown={(event) => {
                if (acting) event.preventDefault();
              }}
              onInteractOutside={(event) => {
                if (acting) event.preventDefault();
              }}
              onCloseAutoFocus={(event) => {
                if (actionOpener.current?.isConnected) {
                  event.preventDefault();
                  actionOpener.current.focus();
                }
              }}
            >
              <DialogHeader>
                <DialogTitle>
                  {action.name === "remove"
                    ? "Gỡ tài liệu"
                    : "Khôi phục tài liệu"}
                </DialogTitle>
                <DialogDescription>
                  {action.name === "remove"
                    ? "Tài liệu sẽ bị ẩn và không thể mở cho đến khi được khôi phục."
                    : "Tài liệu sẽ hiển thị lại nếu quyền xử lý còn hiệu lực và tệp còn nguyên."}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={acting}
                  onClick={() => {
                    setAction(undefined);
                  }}
                >
                  Quay lại
                </Button>
                <Button
                  disabled={acting}
                  variant={action.name === "remove" ? "destructive" : "default"}
                  onClick={() => {
                    void confirm();
                  }}
                >
                  {acting
                    ? "Đang xử lý…"
                    : action.name === "remove"
                      ? "Gỡ tài liệu"
                      : "Khôi phục"}
                </Button>
              </DialogFooter>
            </DialogContent>
          )}
        </Dialog>
      </section>
    </Card>
  );
}
