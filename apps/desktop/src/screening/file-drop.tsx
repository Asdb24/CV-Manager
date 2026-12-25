import { useRef, useState } from "react";
import { IconUpload } from "@tabler/icons-react";
import { cn } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";
import { Progress } from "@cv/ui/components/ui/progress";

export type ReadingState = Readonly<{
  done: number;
  total: number;
  name: string;
}>;

/** Drop zone and file picker for batch intake, with in-memory preview progress. */
export function FileDrop({
  reading,
  disabled,
  onFiles,
  onStopReading,
}: {
  reading: ReadingState | null;
  disabled: boolean;
  onFiles: (files: readonly File[]) => void;
  onStopReading: () => void;
}) {
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  return (
    <div className="grid min-w-0 gap-2.5">
      <div
        data-over={over}
        className={cn(
          "grid justify-items-start gap-2.5 rounded-[var(--radius,0.5rem)] border-2 border-dashed p-4 transition-colors motion-reduce:transition-none",
          over
            ? "border-primary bg-accent/55 forced-colors:outline-2 forced-colors:outline-[Highlight]"
            : "border-border bg-card",
        )}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => {
          setOver(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const files = [...event.dataTransfer.files];
          if (files.length > 0) onFiles(files);
        }}
      >
        <p className="m-0 text-sm text-muted-foreground">
          Thả các tệp PDF vào đây. CV chỉ được đọc tạm để điền sẵn; chưa lưu gì
          cho đến khi bạn bấm Bắt đầu.
        </p>
        {/* The native picker shows the browser's English text: hide it and
            open it from a Vietnamese button. The input keeps its label. */}
        <input
          ref={picker}
          className="sr-only w-px! min-w-0! p-0!"
          tabIndex={-1}
          type="file"
          aria-label="Chọn tệp CV dạng PDF"
          accept="application/pdf,.pdf"
          multiple
          disabled={disabled}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            onFiles(files);
          }}
        />
        <Button
          type="button"
          variant="outline"
          data-choose-files=""
          disabled={disabled}
          onClick={() => {
            picker.current?.click();
          }}
        >
          <IconUpload className="size-4" aria-hidden="true" />
          Chọn tệp CV dạng PDF
        </Button>
      </div>

      <p className="m-0 text-xs text-muted-foreground">
        AI đọc lần lượt từng CV. Lô nhiều CV có thể mất nhiều giờ; bạn vẫn dùng
        ứng dụng bình thường trong lúc chờ, chỉ cần đừng tắt ứng dụng.
      </p>

      <p role="status" aria-live="polite" className="sr-only">
        {reading ? `Đang đọc ${String(reading.total)} CV.` : ""}
      </p>

      {reading && (
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="m-0 text-sm text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
              Đang đọc {String(Math.min(reading.done + 1, reading.total))}/
              {String(reading.total)} · {reading.name}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onStopReading}
            >
              Dừng đọc
            </Button>
          </div>
          <Progress
            value={reading.done}
            max={reading.total}
            aria-label="Tiến độ đọc CV"
          />
        </div>
      )}
    </div>
  );
}
