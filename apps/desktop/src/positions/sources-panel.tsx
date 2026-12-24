import { useId } from "react";
import type { Bounds, JobSource } from "@cv/api-client/position";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { formatTimestamp } from "../format";
import type { SourceDraft } from "./workspace-store";

const SOURCE_FIELDS = [
  { key: "title", label: "Tên nguồn", rows: 2 },
  { key: "content", label: "Nội dung nguồn", rows: 4 },
  { key: "provenance", label: "Xuất xứ nguồn", rows: 2 },
  { key: "license", label: "Giấy phép / quyền sử dụng", rows: 2 },
] as const;

export function SourcesDetails({
  sources,
  sourceAfter,
  sourceDraft,
  sourceBase,
  bounds,
  disabled,
  collapsible = true,
  onUseSource,
  onMore,
  onDraftChange,
  onSave,
}: {
  sources: JobSource[];
  sourceAfter: number | null;
  sourceDraft: SourceDraft;
  sourceBase: string | null;
  bounds: Bounds | null;
  disabled: boolean;
  collapsible?: boolean;
  onUseSource: (source: JobSource) => void;
  onMore: () => void;
  onDraftChange: (patch: Partial<SourceDraft>) => void;
  onSave: (status: "draft" | "approved") => void;
}) {
  const idPrefix = useId();

  const content = (
    <div className="grid min-w-0 gap-4">
      {sources.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">
          Vị trí chưa có nguồn năng lực và kiến thức nào. Thêm nguồn bên dưới để
          gắn vào tiêu chí đánh giá.
        </p>
      ) : (
        <div className="grid gap-3">
          {sources.map((source) => (
            <article
              key={source.id}
              className="grid gap-2.5 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="m-0 text-sm font-semibold text-foreground">
                  {source.title}, bản {source.version} (
                  {source.status === "approved" ? "đã duyệt" : "nháp"})
                </h4>
                <Badge
                  variant={
                    source.status === "approved" ? "success" : "secondary"
                  }
                  size="sm"
                >
                  {source.status === "approved" ? "Đã duyệt" : "Bản nháp"}
                </Badge>
              </div>
              <pre className="m-0 overflow-x-auto rounded-[var(--radius,0.5rem)] border border-border bg-card p-3 font-sans text-sm leading-relaxed whitespace-pre-wrap text-foreground">
                {source.content}
              </pre>
              <p className="m-0 text-xs text-muted-foreground">
                Xuất xứ: {source.provenance}. Giấy phép: {source.license}.
              </p>
              <details className="rounded-[var(--radius,0.5rem)] border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
                <summary className="flex min-h-9 cursor-pointer items-center font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
                  Thông tin phiên bản nguồn {source.version}
                </summary>
                <div className="mt-2 grid gap-1 [overflow-wrap:anywhere]">
                  <p className="m-0">
                    Mã phiên bản: <span className="font-mono">{source.id}</span>
                    . Bản trước:{" "}
                    {source.previous_id ? (
                      <span className="font-mono">{source.previous_id}</span>
                    ) : (
                      "không có"
                    )}
                    .
                  </p>
                  <p className="m-0">
                    Mã người soạn:{" "}
                    <span className="font-mono">{source.author_id}</span>. Mã
                    người duyệt:{" "}
                    {source.approved_by ? (
                      <span className="font-mono">{source.approved_by}</span>
                    ) : (
                      "chưa có"
                    )}
                    .
                  </p>
                  <p className="m-0">
                    Thời điểm ghi nhận:{" "}
                    <time
                      dateTime={source.created_at}
                      title={source.created_at}
                    >
                      {formatTimestamp(source.created_at)}
                    </time>
                    . Dấu nội dung:{" "}
                    <span className="font-mono">
                      {source.definition_digest}
                    </span>
                    .
                  </p>
                </div>
              </details>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => {
                    onUseSource(source);
                  }}
                >
                  Soạn bản nguồn mới
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      {sourceAfter !== null && (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={onMore}>
            Thêm lịch sử nguồn
          </Button>
        </div>
      )}

      <fieldset
        disabled={disabled}
        className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4"
      >
        <legend className="px-1.5 text-sm font-semibold text-foreground">
          {sourceBase ? "Phiên bản nguồn mới" : "Nguồn mới"}
        </legend>
        {SOURCE_FIELDS.map((field) => {
          const fieldId = `${idPrefix}-${field.key}`;
          return (
            <div key={field.key} className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={fieldId}>{field.label}</Label>
              <Textarea
                id={fieldId}
                rows={field.rows}
                value={sourceDraft[field.key]}
                maxLength={bounds?.text_characters}
                onChange={(event) => {
                  onDraftChange({ [field.key]: event.target.value });
                }}
              />
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              onSave("draft");
            }}
          >
            Lưu nháp nguồn
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={disabled}
            onClick={() => {
              onSave("approved");
            }}
          >
            Duyệt nguồn mới
          </Button>
        </div>
      </fieldset>
    </div>
  );

  if (!collapsible) {
    return content;
  }

  return (
    <details className="rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
        <span>Nguồn năng lực và kiến thức của vị trí</span>
        <Badge variant="secondary" size="sm">
          <span className="font-mono tabular-nums">{sources.length}</span> nguồn
        </Badge>
      </summary>
      <div className="mt-3">{content}</div>
    </details>
  );
}
