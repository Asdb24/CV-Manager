import { useEffect, useId, useRef, useState } from "react";
import { IconRefresh } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Label } from "@cv/ui/components/ui/label";
import { Progress } from "@cv/ui/components/ui/progress";
import {
  updateClient,
  updateMessage,
  updatePercent,
  updateText,
  updateTitle,
  type UpdatePhase,
  type UpdateState,
  type UpdateStatus,
} from "./updates";

/** For as long as the application is open: the one check it makes by itself, and the phase in
 * which the person chose “Để sau” (a later phase is news again). */
let checkedByItself = false;
let postponed: UpdatePhase | null = null;

function useUpdate() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [message, setMessage] = useState("");
  const [acting, setActing] = useState(false);
  const actingRef = useRef(false);
  const stateEpoch = useRef(0);

  useEffect(() => {
    let live = true;
    // Listen first, and keep what was heard: a change while the first answer is on its way
    // would otherwise be missed.
    let heard: UpdateState | null = null;
    let last: UpdateState | null = null;
    const listening = updateClient.listen((update) => {
      if (!live) return;
      const previous = last;
      last = update;
      heard = update;
      if (
        previous !== null &&
        (previous.phase !== update.phase ||
          previous.version !== update.version ||
          update.code !== null)
      ) {
        stateEpoch.current += 1;
        setMessage("");
      }
      setStatus((before) => before && { ...before, update });
    });
    void listening
      .then(() => updateClient.status())
      .then(
        (found) => {
          if (!live) return;
          const next = heard ? { ...found, update: heard } : found;
          last = next.update;
          setStatus(next);
        },
        () => undefined,
      );
    return () => {
      live = false;
      void listening.then((stop) => {
        stop();
      });
    };
  }, []);

  /** True when the shell did it; its refusal is shown otherwise. */
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    const epoch = stateEpoch.current;
    setMessage("");
    try {
      await action();
      return true;
    } catch (error) {
      if (stateEpoch.current === epoch)
        setMessage(updateMessage((error as Error).message));
      return false;
    }
  }

  async function act(action: () => Promise<unknown>): Promise<void> {
    if (actingRef.current) return;
    actingRef.current = true;
    setActing(true);
    try {
      await run(action);
    } finally {
      actingRef.current = false;
      setActing(false);
    }
  }

  async function setAutomatic(automatic: boolean) {
    if (await run(() => updateClient.setAutomatic(automatic)))
      setStatus((before) => before && { ...before, automatic });
  }

  return { status, message, acting, run, act, setAutomatic };
}

function UpdateChoices({
  status,
  message,
  busy,
  act,
  onPostpone,
}: {
  status: UpdateStatus;
  message: string;
  busy: boolean;
  act: (action: () => Promise<unknown>) => Promise<void>;
  onPostpone?: () => void;
}) {
  const { update, current } = status;
  const shown = message || (update.code ? updateMessage(update.code) : "");
  const percent = updatePercent(update);
  const text = updateText(update, current);
  return (
    <div className="grid min-w-0 gap-3 rounded-[var(--radius)] border border-border bg-muted/45 px-4 py-3">
      <div role="status" className="min-w-0 space-y-1">
        <p className="m-0 text-sm font-semibold text-foreground">
          {updateTitle(update)}
        </p>
        {update.phase !== "downloading" && text && (
          <p className="m-0 text-sm text-muted-foreground">{text}</p>
        )}
      </div>
      {update.phase === "downloading" && (
        <>
          {text && <p className="m-0 text-sm text-muted-foreground">{text}</p>}
          <Progress value={percent ?? 0} aria-label={updateTitle(update)} />
        </>
      )}
      {shown && (
        <p role="alert" className="m-0 text-sm font-medium text-warning">
          {shown}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2.5">
        {update.phase === "offered" && (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => void act(updateClient.download)}
          >
            Cập nhật ngay
          </Button>
        )}
        {update.phase === "downloading" && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void act(updateClient.cancel)}
          >
            Dừng tải
          </Button>
        )}
        {update.phase === "ready" && (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => void act(updateClient.install)}
          >
            Cài và mở lại
          </Button>
        )}
        {onPostpone &&
          (update.phase === "offered" || update.phase === "ready") && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onPostpone}
            >
              Để sau
            </Button>
          )}
      </div>
    </div>
  );
}

/** Above every screen of an installed copy, once a newer version is found. */
export function UpdateNotice() {
  const { status, message, acting, act } = useUpdate();
  const [later, setLater] = useState(postponed);
  const automatic = status?.automatic === true;

  useEffect(() => {
    if (!automatic || checkedByItself) return;
    checkedByItself = true;
    // Working without the Internet is normal here: a check nobody asked for fails silently.
    updateClient.check().catch(() => undefined);
  }, [automatic]);

  if (!status) return null;
  const { phase } = status.update;
  if (phase === "none" || phase === later) return null;
  return (
    <div data-cv-screen="" className="mb-4">
      <UpdateChoices
        status={status}
        message={message}
        busy={acting}
        act={act}
        onPostpone={() => {
          postponed = phase;
          setLater(phase);
        }}
      />
    </div>
  );
}

export function UpdatePanel() {
  const id = useId();
  const { status, message, acting, run, act, setAutomatic } = useUpdate();
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  if (!status) return null;
  const { phase } = status.update;

  return (
    <section aria-labelledby={`${id}-title`}>
      <Card>
        <CardHeader>
          <h2
            id={`${id}-title`}
            className="m-0 flex items-center gap-2 text-base font-semibold leading-snug text-card-foreground"
          >
            <IconRefresh
              className="size-4 text-[var(--brand-text)]"
              aria-hidden="true"
            />
            Cập nhật phần mềm
          </h2>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="m-0 text-sm text-foreground">
            Phiên bản đang dùng: <strong>{status.current}</strong>
          </p>
          {phase !== "none" && (
            <UpdateChoices
              status={status}
              message={message}
              busy={acting}
              act={act}
            />
          )}
          {phase === "none" && (message || checked) && (
            <p role="status" className="m-0 text-sm text-foreground">
              {message || "Bạn đang dùng phiên bản mới nhất."}
            </p>
          )}
          {(phase === "none" || phase === "offered") && (
            <Button
              type="button"
              variant="outline"
              disabled={checking}
              onClick={() => {
                setChecking(true);
                setChecked(false);
                void run(updateClient.check).then((done) => {
                  setChecking(false);
                  setChecked(done);
                });
              }}
            >
              {checking ? "Đang kiểm tra…" : "Kiểm tra phiên bản mới"}
            </Button>
          )}
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <Checkbox
                id={`${id}-automatic`}
                checked={status.automatic}
                aria-describedby={`${id}-automatic-help`}
                onCheckedChange={(value) => void setAutomatic(value === true)}
              />
              <Label htmlFor={`${id}-automatic`} className="cursor-pointer">
                Tự kiểm tra phiên bản mới sau khi đăng nhập
              </Label>
            </div>
            <p
              id={`${id}-automatic-help`}
              className="m-0 text-xs text-muted-foreground"
            >
              Chỉ hỏi trang phát hành trên GitHub, không gửi dữ liệu của bạn.
            </p>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
