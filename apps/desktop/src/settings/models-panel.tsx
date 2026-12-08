import { useCallback, useEffect, useId, useState } from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import { Progress } from "@cv/ui/reference/components/ui/progress";
import {
  gigabytes,
  modelMessage,
  modelsClient,
  percent,
  remainingBytes,
  roleLabel,
  stateLabel,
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

  const refresh = useCallback(async () => {
    try {
      setStatus(await modelsClient.status());
    } catch (error) {
      setMessage(modelMessage((error as Error).message));
    }
  }, []);

  useEffect(() => {
    void refresh();
    let stop: (() => void) | undefined;
    let gone = false;
    void modelsClient
      .listen(setProgress, (done) => {
        setBusy(false);
        setProgress(null);
        setMessage(
          done.ok
            ? "Đã xong. AI sẵn sàng sau lần kiểm tra tiếp theo của ứng dụng (vài giây)."
            : modelMessage(done.code),
        );
        if (done.result) setStatus(done.result);
        else void refresh();
      })
      .then((unlisten) => {
        if (gone) unlisten();
        else stop = unlisten;
      });
    return () => {
      gone = true;
      stop?.();
    };
  }, [refresh]);

  async function begin(action: () => Promise<unknown>) {
    setMessage("");
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setBusy(false);
      setMessage(modelMessage((error as Error).message));
    }
  }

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
      {busy && progress && (
        <div className="models-progress">
          <p role="status">
            {progress.file}: {String(percent(progress.done, progress.total))}%
          </p>
          <Progress
            value={percent(progress.done, progress.total)}
            aria-label={`Tiến độ ${progress.file}`}
          />
        </div>
      )}
      {message && <p role="status">{message}</p>}
      <div className="models-actions">
        <Button
          type="button"
          disabled={busy || allReady || !status}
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
          disabled={busy || allReady || folder.trim() === ""}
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
