import type { RefObject } from "react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { FoldButton } from "../fold-button";
import { formatTimestamp } from "../format";
import {
  byteSize,
  changesAfterText,
  compatibilityLabel,
  formatCount,
  restorable,
  type FoundBackup,
} from "./backup";

export function BackupRestoreFold({
  id,
  open,
  onToggle,
  source,
  onSourceChange,
  busy,
  checking,
  restoring,
  picking,
  restoreMessage,
  found,
  sourceInputRef,
  restoreStatusRef,
  onPickFolder,
  onCheck,
  onRestore,
}: {
  id: string;
  open: boolean;
  onToggle: () => void;
  source: string;
  onSourceChange: (value: string) => void;
  busy: boolean;
  checking: boolean;
  restoring: boolean;
  picking: boolean;
  restoreMessage: string;
  found: readonly FoundBackup[] | null;
  sourceInputRef: RefObject<HTMLInputElement | null>;
  restoreStatusRef: RefObject<HTMLDivElement | null>;
  onPickFolder: () => void;
  onCheck: () => void;
  onRestore: (item: FoundBackup) => void;
}) {
  return (
    <div className="border-t border-border pt-2">
      <h3 className="m-0">
        <FoldButton
          open={open}
          onToggle={onToggle}
          controls={`${id}-restore`}
          className="w-full"
        >
          Khôi phục từ bản sao lưu…
        </FoldButton>
      </h3>
      <div id={`${id}-restore`} hidden={!open}>
        {open && (
          <div className="space-y-3 pt-2">
            <p className="m-0 text-sm leading-relaxed text-muted-foreground">
              Khôi phục sẽ thay toàn bộ dữ liệu hiện tại bằng dữ liệu lúc sao
              lưu.
            </p>
            <p className="m-0 rounded-[var(--radius)] border border-warning/45 bg-warning-soft px-3.5 py-2.5 text-sm leading-relaxed text-foreground">
              Mật khẩu cũng trở về như lúc sao lưu: tài khoản nào đã đổi mật
              khẩu sau đó thì cần đổi lại.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-source`}>Thư mục chứa bản sao lưu</Label>
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <Input
                  ref={sourceInputRef}
                  id={`${id}-source`}
                  className="flex-1"
                  value={source}
                  placeholder="Ví dụ: E:\Sao lưu CV Manager"
                  spellCheck={false}
                  disabled={checking || restoring}
                  onChange={(event) => {
                    onSourceChange(event.target.value);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={checking || restoring}
                  aria-disabled={picking || undefined}
                  onClick={onPickFolder}
                >
                  Chọn thư mục…
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={checking || restoring || source.trim() === ""}
                  onClick={onCheck}
                >
                  Kiểm tra
                </Button>
              </div>
            </div>
            <div
              ref={restoreStatusRef}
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
                            onRestore(item);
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
          </div>
        )}
      </div>
    </div>
  );
}
