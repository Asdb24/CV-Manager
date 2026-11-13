import { useId, useRef, useState } from "react";
import type {
  Application,
  ApplicationConstraints,
  ApplicationMove,
  ApplicationRequestError,
} from "@cv/api-client/application";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/reference/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/reference/components/ui/select";
import { Textarea } from "@cv/ui/reference/components/ui/textarea";
import { stageChoices, stageLabels, stageReasonRequired } from "./commands";

export function StageDialog({
  record,
  constraints,
  role,
  pending,
  locked,
  error,
  onClose,
  onReload,
  onRetry,
  onSubmit,
  onRestoreFocus,
}: {
  record: Application;
  constraints: ApplicationConstraints;
  role: string;
  pending: boolean;
  locked: boolean;
  error: ApplicationRequestError | null;
  onClose: () => void;
  onReload: () => void;
  onRetry: () => void;
  onSubmit: (body: ApplicationMove) => void;
  onRestoreFocus: () => void;
}) {
  const id = useId();
  const invoker = useRef(document.activeElement);
  const choices = stageChoices(record.stage, role);
  const [target, setTarget] = useState<ApplicationMove["target_stage"] | "">(
    "",
  );
  const [reason, setReason] = useState("");
  const required = target ? stageReasonRequired(record.stage, target) : false;
  const characters = Array.from(reason).length;
  const valid =
    !!target &&
    characters <= constraints.reason_characters &&
    (!required || reason.trim().length > 0);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        className="application-dialog"
        showCloseButton={!pending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (
            invoker.current instanceof HTMLElement &&
            invoker.current.isConnected &&
            !invoker.current.matches(":disabled")
          )
            invoker.current.focus();
          else onRestoreFocus();
        }}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Chuyển giai đoạn</DialogTitle>
          <DialogDescription>
            {record.position_title} · {record.company_name}. Giai đoạn hiện tại:{" "}
            {record.stage_label}. Chỉ thay đổi hồ sơ ứng tuyển này.
          </DialogDescription>
        </DialogHeader>
        <form
          className="application-form"
          aria-busy={pending}
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            if (locked) {
              onRetry();
              return;
            }
            if (target && valid)
              onSubmit({
                expected_revision: record.revision,
                target_stage: target,
                reason: reason.length ? reason : null,
              });
          }}
        >
          <div className="application-field">
            <label htmlFor={id + "-stage"}>Giai đoạn mới</label>
            <Select
              value={target}
              disabled={locked || pending}
              onValueChange={(value) => {
                const selected = choices.find((choice) => choice === value);
                if (selected) setTarget(selected);
              }}
            >
              <SelectTrigger id={id + "-stage"}>
                <SelectValue placeholder="Chọn giai đoạn" />
              </SelectTrigger>
              <SelectContent position="popper" className="application-options">
                {choices.map((stage) => (
                  <SelectItem key={stage} value={stage}>
                    {stageLabels[stage]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="application-field">
            <label htmlFor={id + "-reason"}>
              Lý do{required ? " (bắt buộc)" : " (không bắt buộc)"}
            </label>
            <Textarea
              id={id + "-reason"}
              value={reason}
              required={required}
              disabled={locked || pending}
              aria-describedby={id + "-reason-limit"}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
            <p id={id + "-reason-limit"} className="application-help">
              {characters}/{constraints.reason_characters} ký tự.
              {required ? " Nhập lý do để quay lại hoặc mở lại hồ sơ." : ""}
            </p>
          </div>
          {error && (
            <p role="alert" className="application-feedback">
              {error.record.message}
            </p>
          )}
          {locked && !pending && (
            <p role="status">
              Kết quả lần gửi trước chưa rõ. Thử lại sẽ xác nhận lần gửi đó.
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              Đóng
            </Button>
            {error?.status === 409 && !locked && (
              <Button type="button" variant="outline" onClick={onReload}>
                Đọc lại phiên bản hiện tại
              </Button>
            )}
            <Button type="submit" disabled={pending || (!locked && !valid)}>
              {pending
                ? "Đang xác nhận…"
                : locked
                  ? "Thử lại thao tác"
                  : "Xác nhận chuyển giai đoạn"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
