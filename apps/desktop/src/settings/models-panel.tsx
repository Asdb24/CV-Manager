import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import { Progress } from "@cv/ui/reference/components/ui/progress";
import { focusLost } from "../focus";
import {
  forgetDamage,
  gigabytes,
  modelMessage,
  modelsClient,
  percent,
  progressLabel,
  progressShare,
  remainingBytes,
  roleLabel,
  stateLabel,
  verifiedMessage,
  withKnownDamage,
  type ModelsProgress,
  type ModelsStatus,
} from "./models";

/**
 * Admin settings of an installed copy: the two AI model files. Scoring by hand works without
 * them; with them the AI proposals appear. Download from the pinned revisions, or import a
 * pack prepared on another machine (a USB stick with a CV-Manager-models folder).
 */
export function ModelsPanel() {
  const id = useId();
  const [status, setStatus] = useState<ModelsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ModelsProgress | null>(null);
  const [message, setMessage] = useState("");
  const [folder, setFolder] = useState("");
  const [checking, setChecking] = useState(false);
  // How many jobs have ended since this screen opened: a status asked before an end is older
  // than what that end brought, so it neither replaces the models shown nor marks the screen
  // busy again.
  const ended = useRef(0);
  const statusRegion = useRef<HTMLDivElement>(null);
  // "Dừng" leaves the page when a job ends, whether it was pressed or the job ended on its
  // own: focus that fell with it goes to the region that tells the outcome.
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current === busy) return;
    wasBusy.current = busy;
    if (focusLost(document.activeElement, document.body))
      statusRegion.current?.focus();
  }, [busy]);

  const refresh = useCallback(async () => {
    const before = ended.current;
    try {
      const next = await modelsClient.status();
      if (ended.current !== before) return;
      setStatus(withKnownDamage(next, false));
      // A job started on an earlier visit is still running: show its progress and Stop.
      if (next.busy) setBusy(true);
    } catch (error) {
      setMessage(modelMessage((error as Error).message));
    }
  }, []);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void modelsClient
      .listen(setProgress, (done) => {
        ended.current += 1;
        setBusy(false);
        setProgress(null);
        setMessage(
          done.ok
            ? "Đã xong. AI sẵn sàng sau lần kiểm tra tiếp theo của ứng dụng (vài giây)."
            : modelMessage(done.code),
        );
        if (done.ok) forgetDamage();
        if (done.result) setStatus(withKnownDamage(done.result, false));
        else void refresh();
      })
      .then((unlisten) => {
        if (gone) {
          unlisten();
          return;
        }
        stop = unlisten;
        // Listening first: a running job's end is then heard, however soon it comes.
        void refresh();
      });
    return () => {
      gone = true;
      stop?.();
    };
  }, [refresh]);

  async function check() {
    setMessage("");
    setChecking(true);
    statusRegion.current?.focus();
    try {
      const next = withKnownDamage(await modelsClient.status(true), true);
      setStatus(next);
      setMessage(verifiedMessage(next));
    } catch (error) {
      setMessage(modelMessage((error as Error).message));
    } finally {
      setChecking(false);
    }
  }

  async function begin(action: () => Promise<unknown>) {
    setMessage("");
    setBusy(true);
    // The button just pressed is now disabled: focus goes where the progress is told.
    statusRegion.current?.focus();
    try {
      await action();
    } catch (error) {
      const code = (error as Error).message;
      // Already running (started on an earlier visit): its progress and its end still come.
      if (code !== "MODELS_BUSY") setBusy(false);
      setMessage(modelMessage(code));
    }
  }

  // The quick status compares sizes only, so it never locks "Tải về" or "Nhập": the runtime
  // checks every file's digest itself and fetches or copies only what is missing or damaged.
  const allReady = !!status && status.models.every((m) => m.state === "ready");
  return (
    <section
      className="settings-form paper-panel"
      aria-labelledby={`${id}-title`}
    >
      <h2 id={`${id}-title`}>Mô hình AI</h2>
      <p>
        Chấm tay dùng được khi chưa có mô hình. Hai tệp mô hình nặng tổng khoảng
        5,6 GB: tải từ Hugging Face đúng phiên bản đã kiểm, hoặc nhập từ USB có
        thư mục <code>CV-Manager-models</code> chép từ một máy khác.
      </p>
      {status && (
        <ul className="models-list">
          {status.models.map((item) => (
            <li key={item.role}>
              <strong>{roleLabel(item.role)}</strong>
              <span>
                {gigabytes(item.bytes)} · {stateLabel(item)} · giấy phép{" "}
                {item.license} ({item.repo})
              </span>
            </li>
          ))}
        </ul>
      )}
      {/* Focus lands here when a job or a check starts, as the button just pressed is then
          disabled. Only the file, the stage and the outcome are live: the share changes
          about a hundred times per file and is read only when someone looks. */}
      <div ref={statusRegion} tabIndex={-1} className="models-progress">
        <div role="status" aria-live="polite">
          {busy && (
            <p>
              {progress
                ? progressLabel(progress)
                : "Đang chuẩn bị tải hoặc nhập mô hình…"}
            </p>
          )}
          {checking && (
            <p>Đang kiểm tra mã của từng tệp, có thể mất một đến vài phút…</p>
          )}
          {message && <p>{message}</p>}
        </div>
        {busy && progress && (
          <>
            <p>{progressShare(progress)}</p>
            <Progress
              value={percent(progress.done, progress.total)}
              aria-label={`Tiến độ ${progress.file}`}
            />
          </>
        )}
      </div>
      <div className="models-actions">
        <Button
          type="button"
          disabled={busy || checking || !status}
          onClick={() => {
            void begin(() => modelsClient.download());
          }}
        >
          Tải về
          {status && !allReady ? ` (${gigabytes(remainingBytes(status))})` : ""}
        </Button>
        {busy && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void modelsClient.cancel();
            }}
          >
            Dừng
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={busy || checking || !status}
          onClick={() => {
            void check();
          }}
        >
          Kiểm tra tệp
        </Button>
      </div>
      <div className="signin-field">
        <label htmlFor={`${id}-folder`}>Nhập từ thư mục</label>
        <Input
          id={`${id}-folder`}
          value={folder}
          placeholder="Ví dụ: E:\CV-Manager-models"
          spellCheck={false}
          disabled={busy}
          onChange={(event) => {
            setFolder(event.target.value);
          }}
        />
      </div>
      <div className="models-actions">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            void modelsClient
              .find()
              .then(({ packs }) => {
                if (packs[0]) setFolder(packs[0]);
                setMessage(
                  packs[0]
                    ? `Tìm thấy gói mô hình ở ${packs[0]}.`
                    : "Không thấy thư mục CV-Manager-models ở gốc ổ USB nào.",
                );
              })
              .catch((error: unknown) => {
                setMessage(modelMessage((error as Error).message));
              });
          }}
        >
          Tìm trên USB
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || checking || folder.trim() === ""}
          onClick={() => {
            void begin(() => modelsClient.importFrom(folder.trim()));
          }}
        >
          Nhập
        </Button>
      </div>
    </section>
  );
}
