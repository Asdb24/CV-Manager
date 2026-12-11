import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import { Progress } from "@cv/ui/reference/components/ui/progress";
import { formatTimestamp } from "../format";
import {
  backupClient,
  backupMessage,
  byteSize,
  changesAfterText,
  compatibilityLabel,
  formatCount,
  parentFolder,
  progressLabel,
  progressPercent,
  reminderText,
  restorable,
  staleBackups,
  type BackupProgress,
  type BackupResult,
  type FoundBackup,
  type KnownBackup,
} from "./backup";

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
  // How many backups have ended since this screen opened: a status asked before an end is
  // older than what that end brought, so it neither replaces the list nor marks the screen
  // busy again.
  const ended = useRef(0);

  const refresh = useCallback(async () => {
    const before = ended.current;
    try {
      const next = await backupClient.status();
      if (ended.current !== before) return;
      setKnown(next.backups);
      // The newest backup's place is offered again.
      const newest = next.backups[next.backups.length - 1];
      if (newest) setFolder((typed) => typed || parentFolder(newest.folder));
      // A backup started on an earlier visit is still running: show its progress and Stop.
      if (next.busy) setBusy(true);
    } catch (error) {
      setMessage(backupMessage((error as Error).message));
    }
  }, []);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void backupClient
      .listen(setProgress, (done) => {
        ended.current += 1;
        setBusy(false);
        setProgress(null);
        const result = done.ok ? (done.result?.backup ?? null) : null;
        setMade(result);
        setMessage(result ? "" : backupMessage(done.code));
        void refresh();
      })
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
      stop?.();
    };
  }, [refresh]);

  async function begin() {
    setMessage("");
    setMade(null);
    setBusy(true);
    try {
      await backupClient.create(folder.trim());
    } catch (error) {
      const code = (error as Error).message;
      // Already running (started on an earlier visit): its progress and its end still come.
      if (code !== "BACKUP_BUSY") setBusy(false);
      setMessage(backupMessage(code));
    }
  }

  async function check() {
    setRestoreMessage("");
    setFound(null);
    setChecking(true);
    try {
      const inspection = await backupClient.inspect(source.trim(), true);
      setFound(inspection.backups);
      if (inspection.backups.length === 0)
        setRestoreMessage("Không tìm thấy bản sao lưu trong thư mục này.");
    } catch (error) {
      setRestoreMessage(backupMessage((error as Error).message));
    } finally {
      setChecking(false);
    }
  }

  async function restore(item: FoundBackup) {
    setRestoreMessage("");
    setRestoring(true);
    try {
      await backupClient.restore(item.folder);
      setRestoreMessage("Đang đóng ứng dụng để khôi phục…");
    } catch (error) {
      setRestoreMessage(backupMessage((error as Error).message));
      setRestoring(false);
    }
  }

  const stale = staleBackups(known, new Date());
  const percent = progress ? progressPercent(progress) : null;
  return (
    <section
      className="settings-form paper-panel"
      aria-labelledby={`${id}-title`}
    >
      <h2 id={`${id}-title`}>Sao lưu và khôi phục</h2>
      <p>
        Bản sao lưu gồm cơ sở dữ liệu, các tệp CV và nhật ký xóa dữ liệu, lưu
        vào một thư mục bạn chọn. Chỉ khôi phục được tại chỗ: trên đúng máy,
        đúng tài khoản Windows và đúng thư mục dữ liệu đã tạo ra bản sao lưu.
      </p>
      <p>
        <strong>Bản sao lưu không được mã hóa.</strong> Thư mục sao lưu chứa dữ
        liệu cá nhân thật (hồ sơ, CV, tài khoản) và mã băm mật khẩu của mọi tài
        khoản ứng dụng ở dạng đọc được. Ai có thư mục này là đọc được dữ liệu và
        có thể thử đoán mật khẩu. Hãy cất nó ở nơi chỉ người có trách nhiệm mở
        được, và tự xóa khi không còn cần; ứng dụng không bao giờ tự xóa bản sao
        lưu.
      </p>
      {stale.length > 0 && (
        <div className="models-progress">
          <p role="status">{reminderText(stale)}</p>
          <ul className="models-list">
            {stale.map((item) => (
              <li key={item.folder}>
                <strong>{item.folder}</strong>
                <span>Tạo lúc {formatTimestamp(item.created)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <h3>Sao lưu</h3>
      <div className="signin-field">
        <label htmlFor={`${id}-folder`}>Thư mục lưu bản sao lưu</label>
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
      <p>
        Tốt nhất là thư mục có sẵn trên một ổ đĩa khác, không nằm trong thư mục
        dữ liệu hay thư mục cài. Mọi người vẫn làm việc bình thường trong lúc
        sao lưu.
      </p>
      <div className="models-actions">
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
      {busy && progress && (
        <div className="models-progress">
          <p role="status">{progressLabel(progress)}</p>
          {percent !== null && (
            <Progress value={percent} aria-label="Tiến độ sao lưu" />
          )}
        </div>
      )}
      {busy && !progress && <p role="status">Đang chuẩn bị sao lưu…</p>}
      {made && (
        <div className="models-progress">
          <p role="status">
            Đã sao lưu lúc {formatTimestamp(made.created)} vào{" "}
            <code>{made.folder}</code>: {byteSize(made.bytes)},{" "}
            {formatCount(made.documents)} tệp CV.
          </p>
          {!made.protected && (
            <p>
              Thư mục này không giới hạn quyền đọc (ổ USB định dạng FAT hay
              exFAT, hoặc thư mục chia sẻ trên mạng): ai mở được ổ hay thư mục
              chia sẻ là đọc được bản sao lưu. Hãy cất ở nơi an toàn.
            </p>
          )}
        </div>
      )}
      {message && <p role="status">{message}</p>}

      <h3>Khôi phục</h3>
      <p>
        Khôi phục thay toàn bộ dữ liệu hiện tại (hồ sơ, CV, tài khoản, phiên
        đăng nhập) bằng dữ liệu lúc sao lưu. Những thay đổi tài khoản sau thời
        điểm đó (khóa tài khoản, đổi mật khẩu, thêm người dùng) sẽ mất; hãy làm
        lại sau khi khôi phục. Ứng dụng sẽ đóng, lần mở sau khôi phục rồi mọi
        người phải đăng nhập lại.
      </p>
      <div className="signin-field">
        <label htmlFor={`${id}-source`}>Thư mục chứa bản sao lưu</label>
        <Input
          id={`${id}-source`}
          value={source}
          placeholder="Ví dụ: E:\Sao lưu CV Manager"
          spellCheck={false}
          disabled={checking || restoring}
          onChange={(event) => {
            setSource(event.target.value);
          }}
        />
      </div>
      <div className="models-actions">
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
      {checking && (
        <p role="status">
          Đang kiểm tra mã của từng tệp trong bản sao lưu, có thể mất vài phút…
        </p>
      )}
      {found && found.length > 0 && (
        <ul className="models-list">
          {found.map((item) => (
            <li key={item.folder}>
              <strong>
                {item.created
                  ? `Sao lưu lúc ${formatTimestamp(item.created)}`
                  : item.folder}
              </strong>
              <span>
                {item.created && (
                  <>
                    <code>{item.folder}</code> ·{" "}
                  </>
                )}
                {item.documents !== undefined &&
                  `${formatCount(item.documents)} tệp CV · `}
                {item.bytes !== undefined && `${byteSize(item.bytes)} · `}
                {compatibilityLabel(item.compatible)}
              </span>
              {restorable(item) && (
                <span>{changesAfterText(item.changes_after)}</span>
              )}
              {restorable(item) && (
                <div className="models-actions">
                  <Button
                    type="button"
                    variant="outline"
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
      {restoreMessage && <p role="status">{restoreMessage}</p>}
      <p>
        Bản sao lưu cũ vẫn chứa dữ liệu của người đã bị xóa sau thời điểm sao
        lưu cho tới khi bạn tự xóa thư mục đó. Khi khôi phục bằng ứng dụng này,
        những người đó được xóa lại và những lần rút đồng ý được áp lại trước
        khi dữ liệu mở ra. Nếu ai đó tự đưa bản sao lưu vào PostgreSQL bằng công
        cụ khác, bước này không xảy ra. Phần dữ liệu đã xóa có thể còn trên vùng
        trống của ổ đĩa.
      </p>
    </section>
  );
}
