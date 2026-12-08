import { useState } from "react";
import { Button } from "@cv/ui/reference/components/ui/button";
import type { DesktopAccess } from "./access";

/**
 * Admin settings: make the five privacy policies a candidate pins, or renew them before they
 * end. The server reuses live ones and creates only the missing kinds.
 */
export function DefaultPoliciesPanel({ access }: { access: DesktopAccess }) {
  const [state, setState] = useState<"idle" | "pending" | "done" | "failed">(
    access.policiesPending ? "failed" : "idle",
  );
  return (
    <section
      className="settings-form paper-panel"
      aria-labelledby="default-policies"
    >
      <h2 id="default-policies">Chính sách riêng tư mặc định</h2>
      <p>
        Mỗi hồ sơ ứng viên gắn với năm chính sách: nguồn, đồng ý, lưu giữ, xóa
        và giới hạn tài nguyên. Bản cài tạo sẵn chúng, có hiệu lực một năm. Bấm
        lại khi sắp hết hạn để có phiên bản mới; hồ sơ cũ giữ phiên bản đã gắn.
      </p>
      {state === "failed" && (
        <p role="alert">
          Chưa tạo được chính sách mặc định, nên chưa thêm được ứng viên. Thử
          lại.
        </p>
      )}
      {state === "done" && (
        <p role="status">Chính sách mặc định đã sẵn sàng.</p>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={state === "pending"}
        onClick={() => {
          setState("pending");
          void access.ensureDefaultPolicies().then((ok) => {
            setState(ok ? "done" : "failed");
          });
        }}
      >
        {state === "pending" ? "Đang tạo…" : "Tạo hoặc gia hạn chính sách"}
      </Button>
    </section>
  );
}
