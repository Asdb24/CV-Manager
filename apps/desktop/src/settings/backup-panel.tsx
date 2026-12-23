import { useCallback, useEffect, useId, useRef, useState } from "react";
import { IconAlertTriangle, IconDatabaseExport } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { Progress } from "@cv/ui/components/ui/progress";
import { focusLost } from "../focus";
import { formatTimestamp } from "../format";
import {
  backupClient,
  backupMessage,
  byteSize,
  changesAfterText,
  compatibilityLabel,
  doneOutcome,
  formatCount,
  inspectionOutcome,
  parentFolder,
  progressCount,
  progressLabel,
  progressPercent,
  reminderText,
  restorable,
  staleBackups,
  staleNote,
  toldBackupEnds,
  type BackupProgress,
  type BackupResult,
  type BackupStatus,
  type FoundBackup,
  type KnownBackup,
} from "./backup";

type StatusApply = {
  backup: boolean;
  lastBackup: boolean;
  inspect: boolean;
  lastInspect: boolean;
};

/**
 * Admin settings of an installed copy: back up to a folder, and restore a backup in place.
 * A backup runs in the background while everyone keeps working. A restore is only asked for
 * here: the shell confirms it natively, the application closes, and the next open restores
 * before the data opens. Backups are not encrypted and the application never deletes them;
 * backups it made that are older than 30 days are named here for the admin to delete.
 */
export function BackupPanel() {
  const id = useId();
  const [known, setKnown] = useState<KnownBackup[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [made, setMade] = useState<BackupResult | null>(null);
  const [message, setMessage] = useState("");
  const [folder, setFolder] = useState("");
  const [source, setSource] = useState("");
  const [found, setFound] = useState<FoundBackup[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState("");
  // A check started before this screen opened: asked again until it ends.
  const [waitingCheck, setWaitingCheck] = useState(false);
  const backupStatus = useRef<HTMLDivElement>(null);
  const restoreStatus = useRef<HTMLDivElement>(null);
  // "Dừng" leaves the page when a backup ends, whether it was pressed or the backup ended
  // on its own: focus that fell with it goes to the region that tells the outcome.
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current === busy) return;
    wasBusy.current = busy;
    if (focusLost(document.activeElement, document.body))
      backupStatus.current?.focus();
  }, [busy]);
  // How many backups have ended since this screen opened: a status asked before an end is
  // older than what that end brought, so it neither replaces the list nor marks the screen
  // busy again.
  const ended = useRef(0);
  // Backup starts and completions on this screen: an earlier status reply cannot overwrite
  // what the user just started or saw fail.
  const backupOp = useRef(0);
  // Folder checks and restore requests on this screen: an earlier status reply or poll
  // cannot overwrite what the user just asked for.
  const inspectOp = useRef(0);
  // Whether the first status has been read; only it brings back what this screen missed.
  const opened = useRef(false);
  const goneRef = useRef(false);

  const apply = useCallback((next: BackupStatus, scope: StatusApply) => {
    setKnown(next.backups);
    // The newest backup's place is offered again.
    const newest = next.backups[next.backups.length - 1];
    if (newest) setFolder((typed) => typed || parentFolder(newest.folder));
    if (scope.backup) {
      if (next.busy) {
        // A backup started on an earlier visit is still running: its stage, and Stop.
        setBusy(true);
        setMessage("");
        if (next.progress) setProgress((seen) => seen ?? next.progress);
      } else if (
        scope.lastBackup &&
        next.last &&
        toldBackupEnds.isNew(next.last)
      ) {
        // It ended while this screen was closed: say how.
        toldBackupEnds.tell(next.last);
        const outcome = doneOutcome(next.last);
        setMade(outcome.made);
        setMessage(outcome.message);
      }
    }
    if (scope.inspect) {
      if (next.checking) {
        const checkingFolder = next.checking;
        setChecking(true);
        setWaitingCheck(true);
        setSource((typed) => typed || checkingFolder);
      } else if (scope.lastInspect && next.inspection) {
        const record = next.inspection;
        const outcome = inspectionOutcome(record);
        setSource((typed) => typed || record.folder);
        setFound(outcome.found);
        setRestoreMessage(outcome.message);
      }
    }
  }, []);

  const refresh = useCallback(async () => {
    const beforeEnded = ended.current;
    const beforeBackup = backupOp.current;
    const beforeInspect = inspectOp.current;
    const first = !opened.current;
    try {
      const next = await backupClient.status();
      if (goneRef.current || ended.current !== beforeEnded) return;
      opened.current = true;
      apply(next, {
        backup: backupOp.current === beforeBackup,
        lastBackup: first && beforeBackup === 0,
        inspect: beforeInspect === 0 && inspectOp.current === 0,
        lastInspect: first,
      });
    } catch (error) {
      if (
        goneRef.current ||
        ended.current !== beforeEnded ||
        backupOp.current !== beforeBackup
      )
        return;
      setMessage(backupMessage((error as Error).message));
    }
  }, [apply]);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    goneRef.current = false;
    void backupClient
      .listen(
        (nextProgress) => {
          if (!gone) setProgress(nextProgress);
        },
        (done) => {
          if (gone) return;
          ended.current += 1;
          backupOp.current += 1;
          setBusy(false);
          setProgress(null);
          toldBackupEnds.tell(done);
          const outcome = doneOutcome(done);
          setMade(outcome.made);
          setMessage(outcome.message);
          void refresh();
        },
      )
      .then((unlisten) => {
        if (gone) {
          unlisten();
          return;
        }
        stop = unlisten;
        // Listening first: a running backup's end is then heard, however soon it comes.
        void refresh();
      });
    return () => {
      gone = true;
      goneRef.current = true;
      stop?.();
    };
  }, [refresh]);

  // A check started on an earlier visit has no answer for this screen: ask until it ends.
  useEffect(() => {
    if (!waitingCheck) return;
    let cancelled = false;
    const timer = setInterval(() => {
      const beforeInspect = inspectOp.current;
      void backupClient
        .status()
        .then((next) => {
          if (
            cancelled ||
            goneRef.current ||
            inspectOp.current !== beforeInspect
          )
            return;
          if (next.checking) return;
          setWaitingCheck(false);
          setChecking(false);
          if (next.inspection) {
            const outcome = inspectionOutcome(next.inspection);
            setFound(outcome.found);
            setRestoreMessage(outcome.message);
          }
        })
        .catch(() => undefined);
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [waitingCheck]);

  async function begin() {
    backupOp.current += 1;
    const op = backupOp.current;
    setMessage("");
    setMade(null);
    setBusy(true);
    // The button just pressed is now disabled: focus goes where the progress is told.
    backupStatus.current?.focus();
    try {
      await backupClient.create(folder.trim());
    } catch (error) {
      if (goneRef.current || backupOp.current !== op) return;
      const code = (error as Error).message;
      // Already running (started on an earlier visit): its progress and its end still come.
      if (code !== "BACKUP_BUSY") setBusy(false);
      setMessage(backupMessage(code));
    }
  }

  async function check() {
    inspectOp.current += 1;
    const op = inspectOp.current;
    setWaitingCheck(false);
    setRestoreMessage("");
    setFound(null);
    setChecking(true);
    restoreStatus.current?.focus();
    try {
      const inspection = await backupClient.inspect(source.trim(), true);
      if (goneRef.current || inspectOp.current !== op) return;
      setFound(inspection.backups);
      if (inspection.backups.length === 0)
        setRestoreMessage("Không tìm thấy bản sao lưu trong thư mục này.");
    } catch (error) {
      if (goneRef.current || inspectOp.current !== op) return;
      setRestoreMessage(backupMessage((error as Error).message));
    } finally {
      if (!goneRef.current && inspectOp.current === op) setChecking(false);
    }
  }

  async function restore(item: FoundBackup) {
    inspectOp.current += 1;
    const op = inspectOp.current;
    setRestoreMessage("");
    setRestoring(true);
    try {
      await backupClient.restore(item.folder);
      if (goneRef.current || inspectOp.current !== op) return;
      setRestoreMessage("Đang đóng ứng dụng để khôi phục…");
    } catch (error) {
      if (goneRef.current || inspectOp.current !== op) return;
      setRestoreMessage(backupMessage((error as Error).message));
      setRestoring(false);
    }
  }

  const stale = staleBackups(known, new Date());
  const percent = progress ? progressPercent(progress) : null;
  const counted = progress ? progressCount(progress) : null;

  return (
    <section data-cv-screen="" aria-labelledby={`${id}-title`}>
      <Card>
        <CardHeader>
          <h2
            id={`${id}-title`}
            className="m-0 flex items-center gap-2 text-base font-semibold leading-snug text-card-foreground"
          >
            <IconDatabaseExport
              className="size-4 text-[var(--brand-text)]"
              aria-hidden="true"
            />
            Sao lưu và khôi phục
          </h2>
        </CardHeader>

        <CardContent className="space-y-5">
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            Bản sao lưu gồm cơ sở dữ liệu, các tệp CV và nhật ký xóa dữ liệu,
            lưu vào một thư mục bạn chọn. Chỉ khôi phục được tại chỗ: trên đúng
            máy, đúng tài khoản Windows và đúng thư mục dữ liệu đã tạo ra bản
            sao lưu.
          </p>

          <div className="flex items-start gap-3 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-3.5 text-sm leading-relaxed text-foreground">
            <IconAlertTriangle
              className="mt-0.5 size-5 shrink-0 text-warning"
              aria-hidden="true"
            />
            <p className="m-0">
              <strong>Bản sao lưu không được mã hóa.</strong> Thư mục sao lưu
              chứa dữ liệu cá nhân thật (hồ sơ, CV, tài khoản) và mã băm mật
              khẩu của mọi tài khoản ứng dụng ở dạng đọc được. Ai có thư mục này
              là đọc được dữ liệu và có thể thử đoán mật khẩu. Hãy cất nó ở nơi
              chỉ người có trách nhiệm mở được, và tự xóa khi không còn cần; ứng
              dụng không bao giờ tự xóa bản sao lưu.
            </p>
          </div>

          {stale.length > 0 && (
            <div className="space-y-2.5 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-4">
              <p className="m-0 text-sm font-medium text-foreground">
                {reminderText(stale)}
              </p>
              <ul className="m-0 list-none space-y-2 p-0">
                {stale.map((item) => (
                  <li
                    key={item.folder}
                    className="rounded-[var(--radius)] bg-card p-3 text-xs"
                  >
                    <strong className="block break-all font-semibold text-foreground">
                      {item.folder}
                    </strong>
                    <span className="mt-1 block text-muted-foreground">
                      {staleNote(item, formatTimestamp(item.created))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-3 border-t border-border pt-4">
            <h3 className="m-0 text-sm font-bold text-foreground">Sao lưu</h3>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-folder`}>Thư mục lưu bản sao lưu</Label>
              <Input
                id={`${id}-folder`}
                value={folder}
                placeholder="Ví dụ: E:\Sao lưu CV Manager"
                spellCheck={false}
                disabled={busy}
                onChange={(event) => {
                  setFolder(event.target.value);
                }}
              />
            </div>
            <p className="m-0 text-sm text-muted-foreground">
              Tốt nhất là thư mục có sẵn trên một ổ đĩa khác, không nằm trong
              thư mục dữ liệu hay thư mục cài. Mọi người vẫn làm việc bình
              thường trong lúc sao lưu.
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                disabled={busy || restoring || folder.trim() === ""}
                onClick={() => {
                  void begin();
                }}
              >
                Sao lưu ngay
              </Button>
              {busy && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    void backupClient.cancel();
                  }}
                >
                  Dừng
                </Button>
              )}
            </div>
            {/* Focus lands here when a backup starts. Only the stage and the outcome are live:
                the file count changes after every file and is read only when someone looks. */}
            <div
              ref={backupStatus}
              tabIndex={-1}
              className="space-y-1.5 outline-none"
            >
              <div
                role="status"
                aria-live="polite"
                className="space-y-1.5 text-sm text-foreground"
              >
                {busy && (
                  <p className="m-0 font-medium">
                    {progress ? progressLabel(progress) : "Đang sao lưu…"}
                  </p>
                )}
                {!busy && made && (
                  <p className="m-0 rounded-[var(--radius)] border border-success/45 bg-success-soft px-3.5 py-2.5 font-medium text-success">
                    Đã sao lưu lúc {formatTimestamp(made.created)} vào{" "}
                    <code className="break-all font-sans font-semibold text-foreground">
                      {made.folder}
                    </code>
                    : {byteSize(made.bytes)}, {formatCount(made.documents)} tệp
                    CV.
                  </p>
                )}
                {message && (
                  <p className="m-0 rounded-[var(--radius)] border border-border bg-muted/50 px-3.5 py-2.5 font-medium">
                    {message}
                  </p>
                )}
              </div>
              {busy && counted !== null && (
                <p className="m-0 text-xs text-muted-foreground tabular-nums">
                  {counted}
                </p>
              )}
            </div>
            {busy && percent !== null && (
              <Progress value={percent} aria-label="Tiến độ sao lưu" />
            )}
            {!busy && made && !made.protected && (
              <p className="m-0 rounded-[var(--radius)] border border-warning/45 bg-warning-soft px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
                Thư mục này không giới hạn quyền đọc (ổ USB định dạng FAT hay
                exFAT, hoặc thư mục chia sẻ trên mạng): ai mở được ổ hay thư mục
                chia sẻ là đọc được bản sao lưu. Hãy cất ở nơi an toàn.
              </p>
            )}
          </div>

          <div className="space-y-3 border-t border-border pt-4">
            <h3 className="m-0 text-sm font-bold text-foreground">Khôi phục</h3>
            <p className="m-0 text-sm leading-relaxed text-muted-foreground">
              Khôi phục thay toàn bộ dữ liệu hiện tại (hồ sơ, CV, tài khoản,
              phiên đăng nhập) bằng dữ liệu lúc sao lưu. Những thay đổi tài
              khoản sau thời điểm đó (khóa tài khoản, đặt lại mật khẩu, mật khẩu
              đã tự đổi, tên hiển thị, thêm người dùng) sẽ mất; hãy làm lại sau
              khi khôi phục. Ứng dụng sẽ đóng, lần mở sau khôi phục rồi mọi
              người phải đăng nhập lại.
            </p>
            <p className="m-0 rounded-[var(--radius)] border border-warning/45 bg-warning-soft px-3.5 py-2.5 text-sm leading-relaxed text-foreground">
              Mật khẩu cũ (kể cả mật khẩu đã đặt lại hoặc đã tự đổi vì bị lộ) sẽ
              dùng được trở lại. Ứng dụng không nhắc lại được sau khi khôi phục,
              nên trước khi khôi phục hãy ghi lại những tài khoản đã đặt lại
              hoặc tự đổi mật khẩu sau thời điểm sao lưu để đặt lại hoặc đổi lại
              lần nữa.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-source`}>Thư mục chứa bản sao lưu</Label>
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <Input
                  id={`${id}-source`}
                  className="flex-1"
                  value={source}
                  placeholder="Ví dụ: E:\Sao lưu CV Manager"
                  spellCheck={false}
                  disabled={checking || restoring}
                  onChange={(event) => {
                    setSource(event.target.value);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={checking || restoring || source.trim() === ""}
                  onClick={() => {
                    void check();
                  }}
                >
                  Kiểm tra
                </Button>
              </div>
            </div>
            <div
              ref={restoreStatus}
              role="status"
              aria-live="polite"
              tabIndex={-1}
              className="text-sm text-foreground outline-none"
            >
              {checking && (
                <p className="m-0 text-muted-foreground">
                  Đang kiểm tra mã của từng tệp trong bản sao lưu, có thể mất
                  vài phút…
                </p>
              )}
              {!checking && restoreMessage && (
                <p className="m-0 rounded-[var(--radius)] border border-border bg-muted/50 px-3.5 py-2.5 font-medium">
                  {restoreMessage}
                </p>
              )}
            </div>
            {found && found.length > 0 && (
              <ul className="m-0 list-none space-y-2.5 p-0">
                {found.map((item) => (
                  <li
                    key={item.folder}
                    className="space-y-2 rounded-[var(--radius)] border border-border bg-muted/45 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm font-semibold text-foreground">
                        {item.created
                          ? `Sao lưu lúc ${formatTimestamp(item.created)}`
                          : item.folder}
                      </strong>
                      <Badge
                        variant={restorable(item) ? "success" : "destructive"}
                      >
                        {restorable(item)
                          ? "Khôi phục được"
                          : "Không khôi phục được"}
                      </Badge>
                    </div>
                    <span className="block break-words text-xs text-muted-foreground tabular-nums">
                      {item.created && (
                        <>
                          <code className="break-all font-sans font-medium text-foreground">
                            {item.folder}
                          </code>{" "}
                          ·{" "}
                        </>
                      )}
                      {item.documents !== undefined &&
                        `${formatCount(item.documents)} tệp CV · `}
                      {item.bytes !== undefined && `${byteSize(item.bytes)} · `}
                      {compatibilityLabel(item.compatible)}
                    </span>
                    {restorable(item) && (
                      <span className="block text-xs text-foreground">
                        {changesAfterText(item.changes_after)}
                      </span>
                    )}
                    {restorable(item) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          aria-label={
                            item.created
                              ? `Khôi phục bản sao lưu lúc ${formatTimestamp(item.created)}`
                              : `Khôi phục bản sao lưu ${item.folder}`
                          }
                          disabled={busy || checking || restoring}
                          onClick={() => {
                            void restore(item);
                          }}
                        >
                          Khôi phục…
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">
              Bản sao lưu cũ vẫn chứa dữ liệu của người đã bị xóa sau thời điểm
              sao lưu, cùng tin nhắn và thông báo quản trị viên đã xóa sau đó,
              cho tới khi bạn tự xóa thư mục đó. Khi khôi phục bằng ứng dụng
              này, những người đó, những tin nhắn và thông báo đó được xóa lại,
              những lần rút đồng ý và thu hồi chính sách được áp lại trước khi
              dữ liệu mở ra. Nếu ai đó tự đưa bản sao lưu vào PostgreSQL bằng
              công cụ khác, bước này không xảy ra. Phần dữ liệu đã xóa có thể
              còn trên vùng trống của ổ đĩa.
            </p>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
