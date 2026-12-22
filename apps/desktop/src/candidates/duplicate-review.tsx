import { useLayoutEffect, useRef } from "react";
import { IconAlertTriangle } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@cv/ui/components/ui/card";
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
    <Card>
      <section
        ref={section}
        className="candidate-duplicate-review"
        aria-label={duplicates ? "Rà soát hồ sơ có liên hệ trùng" : undefined}
        style={
          duplicates ? undefined : { minBlockSize: measuredHeight.current }
        }
      >
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Liên hệ có thể trùng</CardTitle>
            {duplicates && duplicates.items.length > 0 && (
              <Badge variant="warning">
                <IconAlertTriangle aria-hidden="true" />
                {duplicates.items.length} hồ sơ cần rà soát
              </Badge>
            )}
          </div>
          <p className="cv-muted m-0 text-sm text-muted-foreground">
            Chỉ hiển thị hồ sơ bạn được phép xem trong cơ quan hiện tại. Kiểm
            tra từng hồ sơ; hệ thống không tự gộp ứng viên.
          </p>
        </CardHeader>
        <CardContent>
          {!duplicates ? (
            <p className="cv-muted m-0 text-sm text-muted-foreground">
              Gợi ý đang chờ xác nhận quyền và dữ liệu hiện tại.
            </p>
          ) : duplicates.items.length ? (
            <ul className="candidate-history m-0 list-none space-y-2.5 p-0 [overflow-wrap:anywhere]">
              {duplicates.items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-warning/35 bg-warning-soft/50 p-3.5"
                >
                  <div className="min-w-0">
                    <strong className="block text-sm font-semibold text-foreground">
                      {item.display_name}
                    </strong>
                    <p className="m-0 mt-0.5 text-xs text-muted-foreground">
                      Trùng{" "}
                      {item.matched_fields
                        .map((field) =>
                          field === "email" ? "email" : "số điện thoại",
                        )
                        .join(", ")}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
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
            <p className="m-0 text-sm text-muted-foreground">
              Không có gợi ý trùng trong phạm vi được phép.
            </p>
          )}
        </CardContent>
      </section>
    </Card>
  );
}
