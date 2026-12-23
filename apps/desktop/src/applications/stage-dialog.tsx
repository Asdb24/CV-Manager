import { useId, useRef, useState } from "react";
import type {
  Application,
  ApplicationConstraints,
  ApplicationMove,
  ApplicationRequestError,
} from "@cv/api-client/application";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { normalizeParagraph, paragraphLength } from "../format";
import { ParagraphCount } from "../paragraph-count";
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
  const invoker = useRef(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const choices = stageChoices(record.stage, role);
  const [target, setTarget] = useState<ApplicationMove["target_stage"] | "">(
    "",
  );
  const [reason, setReason] = useState("");
  const required = target ? stageReasonRequired(record.stage, target) : false;
  const length = paragraphLength(reason);
  const overLimit = length > constraints.reason_characters;
  const valid = !!target && !overLimit && (!required || length > 0);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] overflow-y-auto font-sans text-sm leading-[1.6] [&_[data-slot=cv-dialog-footer]]:flex-wrap [&_:is(p,label,h2)]:[overflow-wrap:anywhere]"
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
          className="grid min-w-0 gap-4"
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
                reason: normalizeParagraph(reason) || null,
              });
          }}
        >
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={id + "-stage"}>Giai đoạn mới</Label>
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
              <SelectContent
                data-cv-screen=""
                position="popper"
                className="max-w-[calc(100vw-2rem)] text-sm [&_[data-slot=cv-select-item]]:whitespace-normal [&_[data-slot=cv-select-item]]:[overflow-wrap:anywhere]"
              >
                {choices.map((stage) => (
                  <SelectItem key={stage} value={stage}>
                    {stageLabels[stage]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={id + "-reason"}>
              Lý do{required ? " (bắt buộc)" : " (không bắt buộc)"}
            </Label>
            <Textarea
              id={id + "-reason"}
              className="m-0 min-h-24 max-h-[40dvh] resize-y"
              value={reason}
              required={required}
              disabled={locked || pending}
              aria-invalid={overLimit ? true : undefined}
              aria-describedby={id + "-reason-limit"}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
            <ParagraphCount
              id={id + "-reason-limit"}
              text={reason}
              limit={constraints.reason_characters}
            >
              {required && "Nhập lý do để quay lại hoặc mở lại hồ sơ."}
            </ParagraphCount>
          </div>
          {error && (
            <p
              role="alert"
              className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
            >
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
