import { useCallback, useEffect, useId, useRef, useState } from "react";
import { IconCheck, IconCpu } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import { Progress } from "@cv/ui/components/ui/progress";
import { focusLost } from "../focus";
import {
  doneOutcome,
  errorSuggestsImport,
  gigabytes,
  markFoundImport,
  modelMessage,
  modelsClient,
  percent,
  progressLabel,
  progressShare,
  remainingBytes,
  roleLabel,
  scanLabel,
  scanMessage,
  stateLabel,
  toldModelEnds,
  verifiedMessage,
  wasFoundImport,
  withKnownDamage,
  type ModelItem,
  type ModelsFound,
  type ModelsProgress,
  type ModelsStatus,
  type ScanProgress,
} from "./models";
import { ModelsDetailsFold } from "./models-details";
import { ModelsDevice } from "./models-device";
import { FOLDER_PICK_ERROR } from "./shell-bridge";

function badgeForModel(item: ModelItem, hasHit: boolean) {
  if (item.state === "ready") return "success" as const;
  if (item.state === "damaged") return "destructive" as const;
  if (hasHit) return "accent" as const;
  return item.partial_bytes > 0 ? ("warning" as const) : ("secondary" as const);
}

export type ModelsPanelState = {
  loaded: boolean;
  busy: boolean;
  ready: boolean;
  active: boolean;
  hasResult: boolean;
};

/**
 * Admin settings of an installed copy: the two AI model files. Scoring by hand works without
 * them; with them the AI proposals appear. Download from the pinned revisions, scan the
 * machine's drives for files already downloaded, or import a pack prepared on another machine
 * (a USB stick with a CV-Manager-models folder).
 */
export function ModelsPanel({
  onState,
  autoScan = false,
}: {
  onState?: ((state: ModelsPanelState) => void) | undefined;
  autoScan?: boolean | undefined;
}) {
  const id = useId();
  const [status, setStatus] = useState<ModelsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ModelsProgress | null>(null);
  const [message, setMessage] = useState("");
  const [folder, setFolder] = useState("");
  const [checking, setChecking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [found, setFound] = useState<ModelsFound[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const pickingRef = useRef(false);
  const folderInput = useRef<HTMLInputElement>(null);
  const focusFolderRef = useRef(false);
  // How many jobs have ended since this screen opened: a status asked before an end is older
  // than what that end brought, so it neither replaces the models shown nor marks the screen
  // busy again.
  const ended = useRef(0);
  // Whether the first status has been read; only it brings back what this screen missed.
  const opened = useRef(false);
  // Incremented on any user action in this panel so an in-flight initial status never overwrites it.
  const acted = useRef(0);
  const statusRegion = useRef<HTMLDivElement>(null);
  const wasBusy = useRef(busy);
  const busyRef = useRef(false);
  const scanningRef = useRef(false);
  const userCancelledScan = useRef(false);
  // Missing or damaged: a scan that finds every missing file still leaves a damaged one.
  const lackingRef = useRef(0);
  const autoScanned = useRef(false);
  const goneRef = useRef(false);
  const autoScanRef = useRef(autoScan);
  const onStateRef = useRef(onState);
  const prevDamaged = useRef(false);

  // The quick status compares sizes only, so it never locks "Tải AI về" or "Nhập": the runtime
  // checks every file's digest itself and fetches or copies only what is missing or damaged.
  const loaded = status !== null;
  const allReady = !!status && status.models.every((m) => m.state === "ready");
  const missingCount =
    status?.models.filter((m) => m.state === "missing").length ?? 0;
  const damagedCount =
    status?.models.filter((m) => m.state === "damaged").length ?? 0;
  const hasDamaged = damagedCount > 0;
  const active = busy || checking || scanning;
  const hasResult = message !== "";

  useEffect(() => {
    autoScanRef.current = autoScan;
    onStateRef.current = onState;
  }, [autoScan, onState]);

  useEffect(() => {
    onStateRef.current?.({
      loaded,
      busy,
      ready: allReady,
      active,
      hasResult,
    });
  }, [loaded, busy, allReady, active, hasResult]);

  useEffect(() => {
    if (hasDamaged && !prevDamaged.current) setDetailsOpen(true);
    prevDamaged.current = hasDamaged;
  }, [hasDamaged]);

  useEffect(() => {
    if (!picking && focusFolderRef.current) {
      focusFolderRef.current = false;
      folderInput.current?.focus();
    }
  }, [picking]);

  // "Dừng" leaves the page when a job ends, whether it was pressed or the job ended on its
  // own: focus that fell with it goes to the region that tells the outcome.
  useEffect(() => {
    if (wasBusy.current === busy) return;
    wasBusy.current = busy;
    if (focusLost(document.activeElement, document.body))
      statusRegion.current?.focus();
  }, [busy]);

  const applyStatus = useCallback((next: ModelsStatus) => {
    lackingRef.current = next.models.filter((m) => m.state !== "ready").length;
    setStatus(next);
    const readyRoles = new Set(
      next.models.filter((m) => m.state === "ready").map((m) => m.role),
    );
    if (readyRoles.size > 0) {
      setFound((prev) => {
        const remaining = prev.filter((entry) => !readyRoles.has(entry.role));
        return remaining.length === prev.length ? prev : remaining;
      });
    }
  }, []);

  const startScan = useCallback(async () => {
    acted.current += 1;
    userCancelledScan.current = false;
    scanningRef.current = true;
    setMessage("");
    setScanProgress(null);
    setScanning(true);
    try {
      await modelsClient.scan();
    } catch (error) {
      if (goneRef.current) return;
      const code = (error as Error).message;
      // Already scanning (started earlier): its progress and end events still come.
      if (code !== "MODELS_SCAN_BUSY") {
        scanningRef.current = false;
        setScanning(false);
      }
      setMessage(modelMessage(code));
    }
  }, []);

  const refresh = useCallback(async () => {
    const before = ended.current;
    const actedBefore = acted.current;
    const first = !opened.current;
    try {
      const next = await modelsClient.status();
      if (goneRef.current || ended.current !== before) return;
      opened.current = true;
      const applied = withKnownDamage(next, false);
      applyStatus(applied);
      const userActed = acted.current !== actedBefore;
      // A job started on an earlier visit is still running: show its progress and Stop.
      if (next.busy) {
        busyRef.current = true;
        setBusy(true);
        if (next.progress) {
          const snapshotProgress = next.progress;
          setProgress((seen) => seen ?? snapshotProgress);
        }
      } else if (
        first &&
        next.last &&
        toldModelEnds.isNew(next.last) &&
        !userActed &&
        !busyRef.current
      ) {
        // It ended while this screen was closed: say how.
        toldModelEnds.tell(next.last);
        const outcome = doneOutcome(next.last, applied, wasFoundImport());
        if (outcome.dropFound) setFound([]);
        if (!next.last.ok && errorSuggestsImport(next.last.code))
          setDetailsOpen(true);
        setMessage(outcome.message);
      }
      if (!autoScanned.current) {
        autoScanned.current = true;
        if (
          autoScanRef.current &&
          !next.busy &&
          !next.last &&
          !userActed &&
          !busyRef.current &&
          applied.models.some((m) => m.state === "missing")
        ) {
          void startScan();
        }
      }
    } catch (error) {
      if (
        goneRef.current ||
        ended.current !== before ||
        acted.current !== actedBefore
      )
        return;
      const code = (error as Error).message;
      if (errorSuggestsImport(code)) setDetailsOpen(true);
      setMessage(modelMessage(code));
    }
  }, [applyStatus, startScan]);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    goneRef.current = false;
    autoScanned.current = false;
    opened.current = false;
    void Promise.all([
      modelsClient.listen(
        (nextProgress) => {
          if (!gone) setProgress(nextProgress);
        },
        (done) => {
          if (gone) return;
          ended.current += 1;
          opened.current = true;
          busyRef.current = false;
          setBusy(false);
          setProgress(null);
          toldModelEnds.tell(done);
          const next = done.result ? withKnownDamage(done.result, false) : null;
          // A found file that cannot be used is dropped: "Tải AI về" is the way on again.
          const outcome = doneOutcome(done, next, wasFoundImport());
          if (outcome.dropFound) setFound([]);
          if (!done.ok && errorSuggestsImport(done.code)) setDetailsOpen(true);
          setMessage(outcome.message);
          if (next) applyStatus(next);
          else void refresh();
        },
      ),
      modelsClient.listenScan(
        (nextProgress) => {
          if (!gone) setScanProgress(nextProgress);
        },
        (done) => {
          if (gone) return;
          const cancelledByUser = userCancelledScan.current;
          userCancelledScan.current = false;
          scanningRef.current = false;
          setScanning(false);
          setScanProgress(null);
          if (done.ok) {
            const items = done.result?.found ?? [];
            setFound(items);
            if (!busyRef.current) {
              setMessage(scanMessage(items.length, lackingRef.current));
            }
          } else if (done.code === "MODELS_SCAN_CANCELLED") {
            if (!busyRef.current)
              setMessage(cancelledByUser ? modelMessage(done.code) : "");
          } else if (!busyRef.current) {
            setMessage(modelMessage(done.code));
          }
        },
      ),
    ]).then(([stopModels, stopScan]) => {
      if (gone) {
        stopModels();
        stopScan();
        return;
      }
      stop = () => {
        stopModels();
        stopScan();
      };
      // Listening first: a running job's or scan's end is then heard, however soon it comes.
      void refresh();
    });
    return () => {
      gone = true;
      goneRef.current = true;
      stop?.();
      if (scanningRef.current) {
        scanningRef.current = false;
        void modelsClient.cancelScan().catch(() => undefined);
      }
    };
  }, [applyStatus, refresh]);

  async function check() {
    acted.current += 1;
    setMessage("");
    setChecking(true);
    statusRegion.current?.focus();
    try {
      const next = withKnownDamage(await modelsClient.status(true), true);
      if (goneRef.current) return;
      applyStatus(next);
      if (next.models.some((m) => m.state === "damaged")) setDetailsOpen(true);
      setMessage(verifiedMessage(next));
    } catch (error) {
      if (goneRef.current) return;
      const code = (error as Error).message;
      if (errorSuggestsImport(code)) setDetailsOpen(true);
      setMessage(modelMessage(code));
    } finally {
      if (!goneRef.current) setChecking(false);
    }
  }

  async function pickFolder() {
    if (pickingRef.current) return;
    pickingRef.current = true;
    setPicking(true);
    try {
      const picked = await modelsClient.pickFolder(
        "Chọn thư mục chứa mô hình AI",
      );
      if (goneRef.current) return;
      if (picked) {
        focusFolderRef.current = true;
        setFolder(picked);
        setMessage("");
      }
    } catch {
      if (!goneRef.current) setMessage(FOLDER_PICK_ERROR);
    } finally {
      pickingRef.current = false;
      if (!goneRef.current) setPicking(false);
    }
  }

  async function begin(action: () => Promise<unknown>, fromFound = false) {
    acted.current += 1;
    setMessage("");
    userCancelledScan.current = false;
    const before = markFoundImport(fromFound);
    busyRef.current = true;
    setBusy(true);
    // The button just pressed is now disabled: focus goes where the progress is told.
    statusRegion.current?.focus();
    try {
      await action();
      if (goneRef.current) return;
      // Starting a download or import stops any running drive scan in the shell.
      scanningRef.current = false;
      setScanning(false);
      setScanProgress(null);
    } catch (error) {
      const code = (error as Error).message;
      // No new job started (busy or refused): restore what the running or previous job was.
      markFoundImport(before);
      if (goneRef.current) return;
      if (code !== "MODELS_BUSY") {
        busyRef.current = false;
        setBusy(false);
      }
      if (errorSuggestsImport(code)) setDetailsOpen(true);
      setMessage(modelMessage(code));
    }
  }

  const foundByRole = new Map(found.map((entry) => [entry.role, entry]));
  const usableFound = status
    ? found.filter((entry) =>
        status.models.some(
          (m) => m.role === entry.role && m.state === "missing",
        ),
      )
    : [];
  const foundCoversAll =
    missingCount > 0 &&
    damagedCount === 0 &&
    usableFound.length >= missingCount;

  const folderCount = scanProgress
    ? scanProgress.folders.toLocaleString("vi-VN")
    : null;
  const hasLiveStatus = busy || checking || scanning || message !== "";

  return (
    <section data-cv-screen="" aria-labelledby={`${id}-title`}>
      <Card>
        <CardHeader>
          <h2
            id={`${id}-title`}
            className="m-0 flex items-center gap-2 text-base font-semibold leading-snug text-card-foreground"
          >
            <IconCpu
              className="size-4 text-[var(--brand-text)]"
              aria-hidden="true"
            />
            Mô hình AI
          </h2>
        </CardHeader>

        <CardContent className="space-y-4">
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            AI đọc CV và đề xuất mức điểm. Cần tải một lần, khoảng 5,6 GB; sau
            đó chạy ngay trên máy, không cần mạng.
          </p>

          {status && (
            <ul className="m-0 list-none space-y-2.5 p-0">
              {status.models.map((item) => {
                const hit =
                  item.state === "missing"
                    ? foundByRole.get(item.role)
                    : undefined;
                return (
                  <li
                    key={item.role}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-muted/45 p-3.5"
                  >
                    <strong className="text-sm font-semibold text-foreground">
                      {roleLabel(item.role)}
                    </strong>
                    <Badge variant={badgeForModel(item, Boolean(hit))}>
                      {item.state === "ready" && (
                        <IconCheck aria-hidden="true" />
                      )}
                      {stateLabel(item, Boolean(hit))}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Focus lands here when a job or a check starts, as the button just pressed is then
              disabled. Only the file, the stage, the drive being scanned and the outcome are live:
              the share and folder count change frequently and are read only when someone looks. */}
          <div
            ref={statusRegion}
            tabIndex={-1}
            className={
              hasLiveStatus
                ? "space-y-2 rounded-[var(--radius)] border border-border bg-muted/45 p-3.5 outline-none"
                : "outline-none"
            }
          >
            <div
              role="status"
              aria-live="polite"
              className="space-y-1 text-sm text-foreground"
            >
              {busy && (
                <p className="m-0 font-medium">
                  {progress
                    ? progressLabel(progress)
                    : "Đang chuẩn bị tải hoặc nhập mô hình…"}
                </p>
              )}
              {checking && (
                <p className="m-0 font-medium">
                  Đang kiểm tra mã của từng tệp, có thể mất một đến vài phút…
                </p>
              )}
              {!busy && !checking && scanning && (
                <p className="m-0 font-medium">
                  {scanProgress
                    ? scanLabel(scanProgress)
                    : "Đang quét các ổ đĩa…"}
                </p>
              )}
              {message && <p className="m-0 font-medium">{message}</p>}
            </div>
            {busy && progress && (
              <div className="space-y-1.5">
                <p className="m-0 text-xs font-medium text-muted-foreground tabular-nums">
                  {progressShare(progress)}
                </p>
                <Progress
                  value={percent(progress.done, progress.total)}
                  aria-label={`Tiến độ ${progress.file}`}
                />
              </div>
            )}
            {!busy && !checking && scanning && folderCount !== null && (
              <p className="m-0 text-xs text-muted-foreground tabular-nums">
                Đã duyệt {folderCount} thư mục
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {foundCoversAll ? (
              <Button
                type="button"
                variant="default"
                disabled={busy || checking || !status}
                onClick={() => {
                  void begin(() => modelsClient.importFiles(usableFound), true);
                }}
              >
                Dùng bản có trên máy
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="default"
                  disabled={busy || checking || !status}
                  onClick={() => {
                    void begin(() => modelsClient.download());
                  }}
                >
                  Tải AI về
                  {status && !allReady
                    ? ` (${gigabytes(remainingBytes(status))})`
                    : ""}
                </Button>
                {usableFound.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || checking || !status}
                    onClick={() => {
                      void begin(
                        () => modelsClient.importFiles(usableFound),
                        true,
                      );
                    }}
                  >
                    Dùng bản có trên máy
                  </Button>
                )}
              </>
            )}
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

          {status && <ModelsDevice device={status.device} />}

          <ModelsDetailsFold
            id={id}
            open={detailsOpen}
            onToggle={() => {
              setDetailsOpen((open) => !open);
            }}
            status={status}
            foundByRole={foundByRole}
            missingCount={missingCount}
            busy={busy}
            checking={checking}
            scanning={scanning}
            picking={picking}
            folder={folder}
            folderInputRef={folderInput}
            onFolderChange={setFolder}
            onPickFolder={() => {
              void pickFolder();
            }}
            onImportFolder={() => {
              void begin(() => modelsClient.importFrom(folder.trim()));
            }}
            onToggleScan={() => {
              if (scanning) {
                acted.current += 1;
                userCancelledScan.current = true;
                void modelsClient.cancelScan().catch(() => undefined);
              } else {
                void startScan();
              }
            }}
            onCheck={() => {
              void check();
            }}
          />
        </CardContent>
      </Card>
    </section>
  );
}
