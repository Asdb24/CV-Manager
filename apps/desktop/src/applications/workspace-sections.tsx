import { useId, useState } from "react";
import type {
  Application,
  ApplicationHistory,
} from "@cv/api-client/application";
import { IconArrowRight } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { FoldButton } from "../fold-button";
import { formatTimestamp } from "../format";
import { stageChoices, stageLabels } from "./commands";
import { reviewHash } from "./review-route";

/** Selectable list of one candidate's applications, inside the candidate profile. */
export function ApplicationsTable({
  items,
  selected,
  onSelect,
  onMove,
  canWrite,
  role,
}: {
  items: readonly Application[];
  selected: string | null;
  onSelect: (id: string) => void;
  onMove: (application: Application) => void;
  canWrite: boolean;
  role?: string | undefined;
}) {
  return (
    <div
      className="my-4 max-w-full overflow-x-auto rounded-[var(--radius-card)] border border-border bg-card focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      role="region"
      aria-label="Danh sách ứng tuyển, có thể cuộn ngang"
      tabIndex={0}
    >
      <table className="w-full min-w-[420px] border-collapse text-start [&_tbody_tr:last-child_td]:border-b-0">
        <caption className="border-b border-border px-3.5 py-2.5 text-start text-[0.8125rem] text-muted-foreground">
          Ứng tuyển trong phạm vi quyền hiện tại
        </caption>
        <thead>
          <tr>
            <th
              scope="col"
              className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_85%,var(--card))] px-3.5 py-3 text-start align-middle text-xs font-semibold text-muted-foreground"
            >
              Vị trí và công ty
            </th>
            <th
              scope="col"
              className="border-b border-border bg-[color-mix(in_oklab,var(--muted)_85%,var(--card))] px-3.5 py-3 text-start align-middle text-xs font-semibold text-muted-foreground"
            >
              Giai đoạn
            </th>
            <th
              scope="col"
              className="w-[1%] border-b border-border bg-[color-mix(in_oklab,var(--muted)_85%,var(--card))] px-3.5 py-3 text-end align-middle text-xs font-semibold whitespace-nowrap text-muted-foreground"
            >
              Thao tác
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr
              key={item.id}
              aria-selected={item.id === selected}
              className="aria-selected:bg-accent forced-colors:aria-selected:outline-2 forced-colors:aria-selected:outline-[Highlight]"
            >
              <td className="border-b border-border px-3.5 py-3 text-start align-middle">
                <strong>{item.position_title}</strong>
                <span className="mt-0.5 block text-[0.8125rem] text-muted-foreground">
                  {item.company_name}
                </span>
              </td>
              <td className="border-b border-border px-3.5 py-3 text-start align-middle">
                <Badge variant="secondary" className="whitespace-nowrap">
                  {item.stage_label}
                </Badge>
              </td>
              <td className="w-[1%] border-b border-border px-3.5 py-3 text-end align-middle whitespace-nowrap">
                <div className="flex flex-col items-stretch gap-1 [&>[data-slot=cv-button]]:justify-center [&>[data-slot=cv-button]]:whitespace-nowrap [&>[data-slot=cv-button]]:[overflow-wrap:normal]">
                  <Button variant="default" size="sm" asChild>
                    <a
                      href={`#${reviewHash(item.id)}`}
                      aria-label={`Chấm điểm — ${item.position_title}`}
                    >
                      Chấm điểm
                      <IconArrowRight className="size-4" aria-hidden="true" />
                    </a>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      !canWrite ||
                      !stageChoices(item.stage, role ?? "recruiter").length
                    }
                    aria-label={`Chuyển giai đoạn — ${item.position_title}`}
                    onClick={() => {
                      onMove(item);
                    }}
                  >
                    Chuyển giai đoạn
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Chi tiết và lịch sử — ${item.position_title}`}
                    aria-pressed={item.id === selected}
                    onClick={() => {
                      onSelect(item.id);
                    }}
                  >
                    Chi tiết và lịch sử
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Selected application details and stage history. */
export function ApplicationDetailSection({
  detail,
  history,
  role,
  canWrite,
  hasCommand,
  working,
  hasPage,
  loadingHistory,
  onMove,
  onMoreHistory,
}: {
  detail: Application;
  history: ApplicationHistory | null;
  role: string;
  canWrite: boolean;
  hasCommand: boolean;
  working: boolean;
  hasPage: boolean;
  loadingHistory: boolean;
  onMove: (base: Application) => void;
  onMoreHistory: () => void;
}) {
  const choices = stageChoices(detail.stage, role);
  const versionPanelId = useId();
  const [versionOpen, setVersionOpen] = useState(false);
  return (
    <section
      className="mt-5 border-t border-border pt-5"
      aria-label="Chi tiết ứng tuyển"
    >
      <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="mt-0 mb-1 text-base font-semibold leading-[1.4] text-foreground">
            {detail.position_title}
          </h4>
          <p className="m-0 text-muted-foreground">{detail.company_name}</p>
        </div>
        <Button
          type="button"
          disabled={
            !canWrite || hasCommand || working || !hasPage || !choices.length
          }
          onClick={() => {
            onMove(detail);
          }}
        >
          Chuyển giai đoạn
        </Button>
      </header>
      <dl className="my-4 rounded-[var(--radius)] border border-border bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))] px-4 py-3.5">
        <div>
          <dt className="text-xs font-semibold text-muted-foreground">
            Giai đoạn hiện tại
          </dt>
          <dd className="mt-1 mb-0 font-semibold text-foreground">
            {detail.stage_label}
          </dd>
        </div>
      </dl>
      <div className="my-3 rounded-[var(--radius)] border border-border bg-card px-3.5 py-0.5">
        <FoldButton
          open={versionOpen}
          onToggle={() => {
            setVersionOpen((was) => !was);
          }}
          controls={versionPanelId}
          className="w-full text-xs"
        >
          Thông tin phiên bản
        </FoldButton>
        <div id={versionPanelId} hidden={!versionOpen}>
          {versionOpen && (
            <dl className="m-0 grid grid-cols-1 gap-x-5 gap-y-3 border-t border-border pt-3 pb-3 md:grid-cols-3">
              <div>
                <dt className="text-xs font-semibold text-muted-foreground">
                  Phiên bản ứng tuyển
                </dt>
                <dd className="mt-1 mb-0 font-semibold text-foreground tabular-nums">
                  {detail.revision}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-muted-foreground">
                  Mô tả công việc đã ghim
                </dt>
                <dd className="mt-1 mb-0 font-semibold text-foreground">
                  {detail.jd_version === null
                    ? "Chưa có bản ghim trong lịch sử"
                    : "Phiên bản " + String(detail.jd_version)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-muted-foreground">
                  Bộ tiêu chí đã ghim
                </dt>
                <dd className="mt-1 mb-0 font-semibold text-foreground">
                  {detail.rubric_version === null
                    ? "Chưa có bản ghim trong lịch sử"
                    : "Phiên bản " + String(detail.rubric_version)}
                </dd>
              </div>
            </dl>
          )}
        </div>
      </div>
      {!choices.length && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          Chỉ quản trị viên có quyền mở lại hồ sơ đã tuyển hoặc không tiếp tục,
          kèm lý do.
        </p>
      )}
      <h4 className="mt-4 mb-2 text-base font-semibold leading-[1.4] text-foreground">
        Lịch sử giai đoạn
      </h4>
      {history && (
        <ol className="m-0 ps-5">
          {history.items.map((event) => (
            <li key={event.id} className="py-2">
              <strong>
                {event.from_stage
                  ? stageLabels[event.from_stage] + " → "
                  : "Tạo hồ sơ · "}
                {stageLabels[event.to_stage]}
              </strong>
              <p className="my-1 text-muted-foreground">
                {event.actor_login_name} · Phiên bản {event.revision} ·{" "}
                <time dateTime={event.created_at} title={event.created_at}>
                  {formatTimestamp(event.created_at)}
                </time>
              </p>
              {event.reason && (
                <p className="my-1 whitespace-pre-wrap text-foreground">
                  {event.reason}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
      {history && !history.items.length && (
        <p>Chưa có sự kiện giai đoạn trong phần lịch sử được trả về.</p>
      )}
      {history?.next_after_revision && (
        <Button
          type="button"
          variant="outline"
          disabled={loadingHistory}
          onClick={onMoreHistory}
        >
          {loadingHistory ? "Đang tải lịch sử…" : "Xem thêm lịch sử giai đoạn"}
        </Button>
      )}
    </section>
  );
}
