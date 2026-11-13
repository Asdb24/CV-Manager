import { useLayoutEffect, useRef } from "react";
import { Button } from "@cv/ui";
import type { CandidateDuplicates } from "./client";

/** Keep layout, never prior people's data, while authorization is rechecked. */
export function CandidateDuplicateReview({
  duplicates,
  onSelect,
}: {
  duplicates: CandidateDuplicates | null;
  onSelect: (id: string) => void;
}) {
  const section = useRef<HTMLElement>(null);
  const measuredHeight = useRef(0);
  useLayoutEffect(() => {
    const element = section.current;
    if (!element || !duplicates) return;
    const measure = () => {
      measuredHeight.current = element.getBoundingClientRect().height;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [duplicates]);
  return (
    <section
      ref={section}
      className="candidate-duplicate-review"
      aria-label={duplicates ? "Rà soát hồ sơ có liên hệ trùng" : undefined}
      style={duplicates ? undefined : { minBlockSize: measuredHeight.current }}
    >
      <h3>Liên hệ có thể trùng</h3>
      <p className="cv-muted">
        Chỉ hiển thị hồ sơ bạn được phép xem trong cơ quan hiện tại. Kiểm tra
        từng hồ sơ; hệ thống không tự gộp ứng viên.
      </p>
      {!duplicates ? (
        <p className="cv-muted">
          Gợi ý đang chờ xác nhận quyền và dữ liệu hiện tại.
        </p>
      ) : duplicates.items.length ? (
        <ul className="candidate-history">
          {duplicates.items.map((item) => (
            <li key={item.id}>
              <strong>{item.display_name}</strong>
              <p>
                Trùng{" "}
                {item.matched_fields
                  .map((field) =>
                    field === "email" ? "email" : "số điện thoại",
                  )
                  .join(", ")}
              </p>
              <Button
                aria-label={`Xem hồ sơ để rà soát: ${item.display_name}`}
                onClick={() => {
                  onSelect(item.id);
                }}
              >
                Xem hồ sơ để rà soát
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p>Không có gợi ý trùng trong phạm vi được phép.</p>
      )}
    </section>
  );
}
