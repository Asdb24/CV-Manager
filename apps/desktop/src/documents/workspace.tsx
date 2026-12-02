import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@cv/ui/reference/components/ui/dialog";
import { Progress } from "@cv/ui/reference/components/ui/progress";
import type { MemorySessionState } from "@cv/api-client/session";
import type { Candidate } from "../candidates/client";
import { changePdf, listPdfs, pdfLimits, type PdfRecord } from "./client";
import { usePdfUploads, type UploadItem } from "./uploads";
import { PdfFacts } from "./facts";
import { PdfViewer } from "./viewer";
import "./style.css";

const phaseLabel: Record<UploadItem["phase"], string> = {
  waiting: "Đang chờ gửi",
  hashing: "Đang đọc tệp",
  sending: "Đang gửi",
  validating: "Đang kiểm tra và lưu",
  complete: "Đã lưu",
  cancelled: "Đã dừng gửi",
  failed: "Chưa lưu được",
  duplicate: "Cần kiểm tra tệp trùng",
};
const message = (error: unknown) =>
  error instanceof Error && error.name === "PdfRequestError"
    ? error.message
    : "Chưa nhận được kết quả. Hãy kiểm tra kết nối rồi thử lại.";

export function CandidatePdfs({
  session,
  candidate,
  canWrite,
  onHasPdf,
}: {
  session: MemorySessionState;
  candidate: Candidate;
  canWrite: boolean;
  /** Reports whether the listed versions hold at least one PDF. */
  onHasPdf?: (has: boolean) => void;
}) {
  const queue = usePdfUploads();
  const items = useSyncExternalStore(queue.subscribe, queue.snapshot);
  const id = useId();
  const [records, setRecords] = useState<PdfRecord[]>([]);
  const [nextAfter, setNextAfter] = useState<number | null>(null);
  const [limits, setLimits] = useState<{
    max_bytes: number;
    queue_size: number;
  }>();
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [viewer, setViewer] = useState<PdfRecord>();
  const [previews, setPreviews] = useState<Record<string, boolean>>({});
  const [action, setAction] = useState<{
    record: PdfRecord;
    name: "remove" | "restore";
  }>();
  const [acting, setActing] = useState(false);
  const alive = useRef<AbortController>(null);
  const lifecycle = useRef<AbortController>(null);
  const targetId = candidate.id;
  const revision = candidate.revision;
  const viewerId = viewer?.id;
  const viewerRevision = viewer?.revision;
  const onPreview = useCallback(
    (available: boolean) => {
      if (viewerId && viewerRevision !== undefined)
        setPreviews((previous) => {
          const key = `${viewerId}:${String(viewerRevision)}`;
          return previous[key] === available
            ? previous
            : { ...previous, [key]: available };
        });
    },
    [viewerId, viewerRevision],
  );
  const active =
    candidate.consent_status === "active" && !candidate.archived_at;
  const own = items.filter((item) => item.target.candidate_id === targetId);
  const completed = own
    .filter((item) => item.record)
    .map((item) => item.id)
    .join(":");
  const load = useCallback(
    async (signal: AbortSignal, after?: number) => {
      const page = await listPdfs(
        session,
        { candidate_id: targetId, revision },
        signal,
        after,
      );
      signal.throwIfAborted();
      setRecords((current) =>
        after === undefined
          ? page.items
          : [
              ...current,
              ...page.items.filter(
                (item) => !current.some((existing) => existing.id === item.id),
              ),
            ],
      );
      setNextAfter(page.next_after);
    },
    [session, targetId, revision],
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
    };
  }, [session, targetId, revision, active]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void load(controller.signal)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setNotice(message(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [load, completed, active]);
  const hasPdf = records.length > 0;
  useEffect(() => {
    onHasPdf?.(hasPdf);
  }, [hasPdf, onHasPdf]);
  function reload(after?: number) {
    const signal = alive.current?.signal;
    if (!signal || loading) return;
    setLoading(true);
    setNotice("");
    void load(signal, after)
      .catch((error: unknown) => {
        if (!signal.aborted) setNotice(message(error));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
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
    <section className="paper-panel candidate-pdfs" aria-labelledby={id}>
      <div className="pdf-section-heading">
        <h3 id={id}>Tài liệu CV</h3>
        <div className="pdf-actions">
          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => {
              reload();
            }}
          >
            Tải lại
          </Button>
          {canWrite && limits && (
            <>
              <input
                className="sr-only"
                type="file"
                accept=".pdf,application/pdf"
                multiple
                id={`${id}-upload`}
                aria-label="Chọn tệp PDF"
                onChange={(event) => {
                  if (event.target.files?.length) {
                    const remaining =
                      limits.queue_size -
                      items.filter((item) => item.phase !== "complete").length;
                    setNotice(
                      event.target.files.length > remaining
                        ? "Hàng đợi đã đầy. Một số tệp chưa được thêm."
                        : "",
                    );
                    queue.add(
                      { candidate_id: targetId, revision },
                      event.target.files,
                      limits.max_bytes,
                      limits.queue_size,
                    );
                  }
                  event.target.value = "";
                }}
              />
              <Button
                size="sm"
                onClick={() => document.getElementById(`${id}-upload`)?.click()}
              >
                Thêm PDF
              </Button>
            </>
          )}
        </div>
      </div>
      {notice && <p role="alert">{notice}</p>}
      {loading && <p role="status">Đang tải danh sách tài liệu…</p>}
      {own.length > 0 && (
        <ul className="pdf-list" aria-label="Tiến độ tải lên">
          {own.map((item) => (
            <li key={item.id}>
              <div className="pdf-row">
                <div className="pdf-row-details">
                  <strong className="pdf-file-name">{item.name}</strong>
                  <p role="status">
                    {phaseLabel[item.phase]}
                    {item.message && ` · ${item.message}`}
                  </p>
                </div>
                <div className="pdf-actions">
                  {["waiting", "hashing", "sending", "validating"].includes(
                    item.phase,
                  ) ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        queue.cancel(item.id);
                      }}
                    >
                      Dừng gửi
                    </Button>
                  ) : (
                    <>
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
                            Lưu thêm phiên bản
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
          ))}
        </ul>
      )}
      {!loading && !records.length && (
        <p className="cv-muted">Hồ sơ chưa có tài liệu PDF.</p>
      )}
      {records.length > 0 && (
        <ul className="pdf-list" aria-label="Phiên bản tài liệu">
          {records.map((record) => {
            const preview = previews[`${record.id}:${String(record.revision)}`];
            const viewable =
              !record.removed_at &&
              !record.invalidated_at &&
              record.security_state === "not_required";
            return (
              <li key={record.id}>
                <div className="pdf-row">
                  <div className="pdf-row-details">
                    <strong className="pdf-file-name">
                      {record.file_name}
                    </strong>
                    <p>
                      Phiên bản {record.version_number} · {record.page_count}{" "}
                      trang · Nguồn tải lên của nhân viên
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
                        Xem PDF
                      </Button>
                    )}
                    {canWrite && !record.invalidated_at && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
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
                <ul className="pdf-checklist" aria-label="Kiểm tra đầu vào">
                  <li>Đã tải xong</li>
                  <li>
                    {record.integrity_verified_at
                      ? "Đã kiểm tra toàn vẹn"
                      : "Chưa kiểm tra toàn vẹn"}
                  </li>
                  <li>
                    {record.removed_at
                      ? "Đã gỡ"
                      : record.invalidated_at
                        ? "Tệp không còn khả dụng"
                        : viewable
                          ? preview === true
                            ? "Đã mở xem trước"
                            : preview === false
                              ? "Xem trước không khả dụng"
                              : "Chưa mở xem trước"
                          : "Đang cách ly"}
                  </li>
                  {viewable && (
                    <li>
                      Mở “Xem PDF” để trích xuất và duyệt dữ kiện trong CV
                    </li>
                  )}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
      {nextAfter !== null && (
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
      )}
      {viewer && (
        <PdfViewer
          session={session}
          target={{ candidate_id: targetId, revision }}
          record={viewer}
          close={() => {
            setViewer(undefined);
          }}
          onPreview={onPreview}
          aside={(goTo) => (
            <PdfFacts
              session={session}
              target={{ candidate_id: targetId, revision }}
              documentId={viewer.id}
              canWrite={canWrite}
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
          <DialogContent showCloseButton={!acting}>
            <DialogTitle>
              {action.name === "remove" ? "Gỡ tài liệu" : "Khôi phục tài liệu"}
            </DialogTitle>
            <DialogDescription>
              {action.name === "remove"
                ? "Tài liệu sẽ bị ẩn và không thể mở cho đến khi được khôi phục."
                : "Tài liệu sẽ hiển thị lại nếu quyền xử lý còn hiệu lực và tệp còn nguyên."}
            </DialogDescription>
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
  );
}
