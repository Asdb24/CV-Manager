import type { RefObject } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { FoldButton } from "../fold-button";
import {
  gigabytes,
  modelDisplayName,
  roleLabel,
  type ModelsFound,
  type ModelsStatus,
} from "./models";

export function ModelsDetailsFold({
  id,
  open,
  onToggle,
  status,
  foundByRole,
  missingCount,
  busy,
  checking,
  scanning,
  picking,
  folder,
  folderInputRef,
  onFolderChange,
  onPickFolder,
  onImportFolder,
  onToggleScan,
  onCheck,
}: {
  id: string;
  open: boolean;
  onToggle: () => void;
  status: ModelsStatus | null;
  foundByRole: ReadonlyMap<string, ModelsFound>;
  missingCount: number;
  busy: boolean;
  checking: boolean;
  scanning: boolean;
  picking: boolean;
  folder: string;
  folderInputRef: RefObject<HTMLInputElement | null>;
  onFolderChange: (value: string) => void;
  onPickFolder: () => void;
  onImportFolder: () => void;
  onToggleScan: () => void;
  onCheck: () => void;
}) {
  return (
    <div className="border-t border-border pt-2">
      <FoldButton
        open={open}
        onToggle={onToggle}
        controls={`${id}-details`}
        className="w-full"
      >
        Cách khác và chi tiết
      </FoldButton>
      <div id={`${id}-details`} hidden={!open}>
        {open && (
          <div className="space-y-4 pt-2">
            <p className="m-0 text-sm leading-relaxed text-muted-foreground">
              Chấm tay dùng được khi chưa có mô hình. Hai tệp mô hình nặng tổng
              khoảng 5,6 GB: tải từ Hugging Face đúng phiên bản đã kiểm, hoặc
              nhập từ USB có thư mục{" "}
              <code className="rounded-[var(--radius-badge)] bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                CV-Manager-models
              </code>{" "}
              chép từ một máy khác. Đã có sẵn trên máy (ví dụ tải bằng LM
              Studio) thì bấm quét để dùng lại, khỏi tải. Quét máy chỉ đọc tên
              và kích thước tệp, không mở nội dung tệp.
            </p>

            {status && (
              <ul className="m-0 list-none space-y-2 p-0">
                {status.models.map((item) => {
                  const hit =
                    item.state === "missing"
                      ? foundByRole.get(item.role)
                      : undefined;
                  const modelName = modelDisplayName(item.role);
                  return (
                    <li
                      key={item.role}
                      className="space-y-1.5 rounded-[var(--radius)] border border-border bg-muted/35 p-3"
                    >
                      <strong className="block text-xs font-semibold text-foreground">
                        {roleLabel(item.role)}
                        {modelName ? ` (${modelName})` : ""}
                      </strong>
                      <span className="block break-words text-xs text-muted-foreground tabular-nums">
                        {gigabytes(item.bytes)} · giấy phép {item.license} (
                        {item.repo})
                      </span>
                      {hit && (
                        <code className="block break-all rounded-[var(--radius-badge)] bg-card px-2.5 py-1.5 font-sans text-xs text-foreground">
                          {hit.path}
                        </code>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              {(missingCount > 0 || scanning) && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || checking}
                  onClick={onToggleScan}
                >
                  {scanning ? "Dừng quét" : "Quét máy tìm mô hình"}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={busy || checking || scanning || !status}
                onClick={onCheck}
              >
                Kiểm tra tệp
              </Button>
            </div>

            <div className="space-y-2 border-t border-border pt-3.5">
              <Label htmlFor={`${id}-folder`}>Nhập từ thư mục</Label>
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <Input
                  ref={folderInputRef}
                  id={`${id}-folder`}
                  className="flex-1"
                  value={folder}
                  placeholder="Ví dụ: E:\CV-Manager-models"
                  spellCheck={false}
                  disabled={busy}
                  onChange={(event) => {
                    onFolderChange(event.target.value);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || checking}
                  aria-disabled={picking || undefined}
                  onClick={onPickFolder}
                >
                  Chọn thư mục…
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || checking || folder.trim() === ""}
                  onClick={onImportFolder}
                >
                  Nhập
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
