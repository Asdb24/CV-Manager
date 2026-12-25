import { useState } from "react";
import {
  IconArrowRight,
  IconBriefcase2,
  IconChevronDown,
  IconChevronUp,
  IconClipboardCheck,
  IconUpload,
} from "@tabler/icons-react";
import type { ReportSummary } from "@cv/api-client/report";
import type { StaffRoute } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card } from "@cv/ui/components/ui/card";
import { cn } from "@cv/ui/lib/utils";
import {
  GUIDE_CLOSED_STORAGE_KEY,
  loadFlag,
  saveFlag,
} from "../shell-preferences";

export function WorkflowGuide({
  summary,
  navigate,
  onCreatePosition,
}: {
  summary: ReportSummary | null;
  navigate: (route: StaffRoute) => void;
  onCreatePosition?: (() => void) | undefined;
}) {
  const [guideOpen, setGuideOpen] = useState(
    () => !loadFlag(GUIDE_CLOSED_STORAGE_KEY),
  );
  const pendingCount = summary ? summary.assessments.not_assessed : 0;

  const workflowSteps = [
    {
      step: "1",
      title: "Tạo vị trí tuyển dụng",
      description: "Chọn hoặc thêm công ty, dán mô tả công việc.",
      icon: IconBriefcase2,
      onClick: () => {
        if (onCreatePosition) {
          onCreatePosition();
        } else {
          navigate("positions");
        }
      },
      badgeCount: 0,
    },
    {
      step: "2",
      title: "Nạp CV",
      description: "Mở vị trí, chọn tab Hồ sơ rồi bấm Nạp CV.",
      icon: IconUpload,
      onClick: () => {
        navigate("positions");
      },
      badgeCount: 0,
    },
    {
      step: "3",
      title: "Chấm điểm",
      description: "Đọc CV, chọn mức cho từng tiêu chí rồi lưu.",
      icon: IconClipboardCheck,
      onClick: () => {
        navigate("review");
      },
      badgeCount: pendingCount,
    },
  ];

  return (
    <Card className="border-border bg-card shadow-[var(--shadow-card)]">
      <div className="px-5 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-sm font-semibold text-foreground">
            Bắt đầu từ đây
          </h2>
          <Button
            variant="outline"
            size="sm"
            aria-expanded={guideOpen}
            onClick={() => {
              const nextOpen = !guideOpen;
              setGuideOpen(nextOpen);
              saveFlag(GUIDE_CLOSED_STORAGE_KEY, !nextOpen);
            }}
          >
            {guideOpen ? (
              <>
                Thu gọn
                <IconChevronUp className="size-4" aria-hidden="true" />
              </>
            ) : (
              <>
                Mở
                <IconChevronDown className="size-4" aria-hidden="true" />
              </>
            )}
          </Button>
        </div>
        <div
          aria-hidden={!guideOpen}
          className={cn(
            "grid transition-[grid-template-rows,opacity,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
            guideOpen
              ? "mt-3 grid-rows-[1fr] opacity-100"
              : "pointer-events-none mt-0 grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden">
            <ol className="m-0 grid list-none grid-cols-1 gap-2.5 p-0 sm:grid-cols-2 xl:grid-cols-3">
              {workflowSteps.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.step} className="min-w-0">
                    <button
                      type="button"
                      tabIndex={guideOpen ? undefined : -1}
                      onClick={item.onClick}
                      className="flex h-full min-h-11 w-full cursor-pointer items-start gap-2.5 rounded-[var(--radius)] border border-border bg-card px-3 py-2.5 text-left text-foreground shadow-[var(--shadow-xs)] transition-[background-color,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-primary hover:bg-accent hover:text-accent-foreground hover:shadow-[var(--shadow-card)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-[var(--radius-badge)] border border-[var(--brand-mark)]/30 bg-accent font-mono text-xs font-bold text-accent-foreground">
                        {item.step}
                      </span>
                      <span className="min-w-0 flex-1 space-y-0.5">
                        <span className="flex items-center gap-1.5 text-sm font-semibold">
                          <Icon
                            className="size-4 shrink-0 text-[var(--brand-text)]"
                            aria-hidden="true"
                          />
                          <span className="truncate">{item.title}</span>
                          {item.badgeCount > 0 ? (
                            <Badge
                              variant="accent"
                              size="compact"
                              className="font-mono tabular-nums"
                            >
                              {item.badgeCount}
                            </Badge>
                          ) : null}
                        </span>
                        <span className="block text-xs font-normal leading-relaxed text-muted-foreground">
                          {item.description}
                        </span>
                      </span>
                      <IconArrowRight
                        className="mt-1 size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>
    </Card>
  );
}
