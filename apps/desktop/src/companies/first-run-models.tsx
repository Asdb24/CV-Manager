import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { ModelsPanel } from "../settings/models-panel";

type PanelState = { busy: boolean; ready: boolean };

/**
 * Shown right after creating the first administrator on an installed copy: offers to reuse
 * models already on the machine, download them, import from a folder, or continue without AI.
 */
export function FirstRunModels({ onContinue }: { onContinue: () => void }) {
  const [state, setState] = useState({ busy: false, ready: false });
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const handleState = useCallback((next: PanelState) => {
    setState((prev) =>
      prev.busy === next.busy && prev.ready === next.ready ? prev : next,
    );
  }, []);

  const label = state.busy
    ? "Vào phần mềm, tiếp tục chạy nền"
    : state.ready
      ? "Bắt đầu sử dụng"
      : "Để sau";
  const note = state.busy
    ? "Giữ ứng dụng mở cho tới khi xong. Lỡ đóng thì vào Cài đặt > Mô hình AI để làm tiếp."
    : state.ready
      ? null
      : "Có thể thêm sau ở Cài đặt > Mô hình AI.";

  return (
    <div data-cv-screen="" className="cv-shell-view-enter space-y-5">
      <header className="space-y-1.5">
        <h1
          ref={heading}
          tabIndex={-1}
          className="m-0 text-2xl font-bold text-foreground"
        >
          Thêm AI đề xuất điểm
        </h1>
        <p className="m-0 max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          {state.ready
            ? "Hai mô hình AI đã có trên máy này."
            : "Phần mềm đã sẵn sàng để chấm tay. Muốn AI đọc CV và đề xuất mức thì thêm hai tệp mô hình, khoảng 5,6 GB. Cần khoảng 6,2 GB ổ trống và từ 16 GB RAM."}
        </p>
      </header>
      <div data-cv-legacy="">
        <ModelsPanel autoScan onState={handleState} />
      </div>
      <div className="first-run-models-footer flex flex-wrap items-center gap-3 pt-1">
        <Button
          type="button"
          variant={!state.busy && !state.ready ? "outline" : "default"}
          onClick={onContinue}
        >
          {label}
        </Button>
        {note && <p className="m-0 text-sm text-muted-foreground">{note}</p>}
      </div>
    </div>
  );
}
