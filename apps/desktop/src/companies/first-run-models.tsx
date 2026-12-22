import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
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
    <>
      <header className="work-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Thêm AI đề xuất điểm
          </h1>
          <p>
            {state.ready
              ? "Hai mô hình AI đã có trên máy này."
              : "Phần mềm đã sẵn sàng để chấm tay. Muốn AI đọc CV và đề xuất mức thì thêm hai tệp mô hình, khoảng 5,6 GB. Cần khoảng 6,2 GB ổ trống và từ 16 GB RAM."}
          </p>
        </div>
      </header>
      <ModelsPanel autoScan onState={handleState} />
      <div className="first-run-models-footer">
        <Button
          type="button"
          variant={!state.busy && !state.ready ? "outline" : "default"}
          onClick={onContinue}
        >
          {label}
        </Button>
        {note && <p>{note}</p>}
      </div>
    </>
  );
}
