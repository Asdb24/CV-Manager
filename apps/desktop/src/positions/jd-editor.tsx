import { useEffect, useId, useRef, useState } from "react";
import type { JD, Position, PositionPage } from "@cv/api-client/position";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { FoldButton } from "../fold-button";
import { formatDate } from "../format";
import { DEFAULT_JD_SOURCE, jdLengthProblem } from "./jd-source";

export function JdHistoryDetails({
  position,
  jds,
  disabled,
  onUseJd,
}: {
  position: Position;
  jds: JD[];
  disabled: boolean;
  onUseJd: (jd: JD) => void;
}) {
  return (
    <details className="rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
        <span>JD đã lưu và lịch sử</span>
        <Badge variant="secondary" size="sm">
          <span className="font-mono tabular-nums">{jds.length}</span> bản
        </Badge>
      </summary>
      <div className="mt-3 grid gap-3">
        {jds.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">
            Chưa có phiên bản JD nào được lưu cho vị trí này.
          </p>
        ) : (
          jds.map((jd) => (
            <article
              key={jd.id}
              className="grid gap-2.5 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="m-0 text-sm font-semibold text-foreground">
                  JD {jd.version}:{" "}
                  {jd.status === "approved" ? "đã duyệt" : "nháp"}
                  {position.current_jd_id === jd.id ? " (đang dùng)" : ""}
                </h4>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant={jd.status === "approved" ? "success" : "secondary"}
                    size="sm"
                  >
                    {jd.status === "approved" ? "Đã duyệt" : "Bản nháp"}
                  </Badge>
                  {position.current_jd_id === jd.id && (
                    <Badge variant="accent" size="sm">
                      Đang dùng
                    </Badge>
                  )}
                </div>
              </div>
              <pre className="m-0 overflow-x-auto rounded-[var(--radius,0.5rem)] border border-border bg-card p-3 font-sans text-sm leading-relaxed whitespace-pre-wrap text-foreground">
                {jd.content}
              </pre>
              <p className="m-0 text-xs text-muted-foreground">
                Nguồn: {jd.source ?? "Chưa có thuộc tính nguồn lịch sử"}. Ngày
                tham chiếu:{" "}
                {jd.reference_date
                  ? formatDate(jd.reference_date)
                  : "Không dùng ngày"}
                .
              </p>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => {
                    onUseJd(jd);
                  }}
                >
                  Soạn bản mới từ JD {jd.version}
                </Button>
              </div>
            </article>
          ))
        )}
      </div>
    </details>
  );
}

export function JdComposerFieldset({
  disabled,
  jdContent,
  jdSource,
  referenceDate,
  constraints,
  currentJd = null,
  currentJdUnapproved = false,
  hasCurrentJd = false,
  hasUnsaved = false,
  saveSerial = 0,
  openSerial = 0,
  onUseCurrentJd,
  onClearJdDraft,
  onJdContentChange,
  onJdSourceChange,
  onReferenceDateChange,
  onRequestSave,
}: {
  disabled: boolean;
  jdContent: string;
  jdSource: string;
  referenceDate: string;
  constraints: PositionPage["constraints"] | undefined;
  currentJd?: JD | null | undefined;
  currentJdUnapproved?: boolean | undefined;
  hasCurrentJd?: boolean | undefined;
  hasUnsaved?: boolean | undefined;
  saveSerial?: number | undefined;
  openSerial?: number | undefined;
  onUseCurrentJd?: ((jd: JD) => void) | undefined;
  onClearJdDraft?: (() => void) | undefined;
  onJdContentChange: (value: string) => void;
  onJdSourceChange: (value: string) => void;
  onReferenceDateChange: (value: string) => void;
  onRequestSave: (status: "draft" | "approved") => void;
}) {
  const idPrefix = useId();
  const composerId = `${idPrefix}-composer`;
  const advancedId = `${idPrefix}-advanced`;
  const lengthProblemId = `${idPrefix}-length-problem`;
  const lengthProblem = jdLengthProblem(
    jdContent,
    constraints?.jd_content_characters,
  );
  const [open, setOpen] = useState(
    () => !hasCurrentJd || hasUnsaved || currentJdUnapproved,
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [prevSaveSerial, setPrevSaveSerial] = useState(saveSerial);
  const [prevOpenSerial, setPrevOpenSerial] = useState(openSerial);
  const lastSaveSerial = useRef(saveSerial);
  const foldButtonRef = useRef<HTMLButtonElement>(null);
  const prefilledJdId = useRef<string | null>(null);
  const fieldsEmpty = !jdContent && !jdSource && !referenceDate;
  const fieldsEmptyRef = useRef(fieldsEmpty);
  fieldsEmptyRef.current = fieldsEmpty;
  const onUseCurrentJdRef = useRef(onUseCurrentJd);
  onUseCurrentJdRef.current = onUseCurrentJd;

  if (saveSerial !== prevSaveSerial) {
    setPrevSaveSerial(saveSerial);
    setOpen(false);
  }
  if (openSerial !== prevOpenSerial) {
    setPrevOpenSerial(openSerial);
    setOpen(true);
  }

  useEffect(() => {
    if (saveSerial !== lastSaveSerial.current) {
      lastSaveSerial.current = saveSerial;
      foldButtonRef.current?.focus();
    }
  }, [saveSerial]);

  useEffect(() => {
    if (
      !open ||
      !currentJdUnapproved ||
      !currentJd ||
      prefilledJdId.current === currentJd.id
    ) {
      return;
    }
    prefilledJdId.current = currentJd.id;
    if (fieldsEmptyRef.current) {
      onUseCurrentJdRef.current?.(currentJd);
    }
  }, [open, currentJdUnapproved, currentJd]);

  const fieldset = (
    <fieldset
      disabled={disabled}
      className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4"
    >
      <legend className="px-1.5 text-sm font-semibold text-foreground">
        Soạn phiên bản JD mới
      </legend>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${idPrefix}-content`}>Nội dung JD</Label>
        <Textarea
          id={`${idPrefix}-content`}
          data-next-step-target=""
          rows={5}
          value={jdContent}
          aria-invalid={lengthProblem !== null || undefined}
          aria-describedby={
            lengthProblem === null ? undefined : lengthProblemId
          }
          onChange={(event) => {
            onJdContentChange(event.target.value);
          }}
        />
        {lengthProblem !== null && (
          <p
            id={lengthProblemId}
            role="alert"
            className="m-0 text-xs font-medium text-destructive"
          >
            {lengthProblem}
          </p>
        )}
      </div>
      <div className="rounded-[var(--radius,0.5rem)] border border-border bg-muted/20">
        <FoldButton
          open={advancedOpen}
          onToggle={() => {
            setAdvancedOpen((was) => !was);
          }}
          controls={advancedId}
          data-fold="jd-advanced"
          className="w-full px-3 py-2"
        >
          <span>Nâng cao</span>
        </FoldButton>
        <div
          id={advancedId}
          hidden={!advancedOpen}
          className="grid gap-3 border-t border-border p-3 sm:grid-cols-2"
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-source`}>Nguồn JD</Label>
            <Input
              id={`${idPrefix}-source`}
              value={jdSource}
              maxLength={constraints?.jd_source_characters}
              placeholder={`Mặc định: ${DEFAULT_JD_SOURCE}`}
              onChange={(event) => {
                onJdSourceChange(event.target.value);
              }}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-ref-date`}>
              Tính số năm kinh nghiệm đến ngày
            </Label>
            <Input
              id={`${idPrefix}-ref-date`}
              type="date"
              value={referenceDate}
              onChange={(event) => {
                onReferenceDateChange(event.target.value);
              }}
            />
            <p className="m-0 text-xs text-muted-foreground">
              Để trống nếu không cần.
            </p>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || lengthProblem !== null}
          onClick={() => {
            onRequestSave("draft");
          }}
        >
          Lưu nháp JD
        </Button>
        <Button
          type="button"
          variant="default"
          disabled={disabled || lengthProblem !== null}
          onClick={() => {
            onRequestSave("approved");
          }}
        >
          Duyệt JD mới
        </Button>
      </div>
    </fieldset>
  );

  if (!hasCurrentJd) {
    return fieldset;
  }

  return (
    <div className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card">
      <FoldButton
        ref={foldButtonRef}
        open={open}
        onToggle={() => {
          const next = !open;
          setOpen(next);
          if (next && currentJd && fieldsEmpty) {
            onUseCurrentJd?.(currentJd);
          } else if (
            !next &&
            currentJd &&
            jdContent === currentJd.content &&
            jdSource === (currentJd.source ?? "") &&
            referenceDate === (currentJd.reference_date ?? "")
          ) {
            onClearJdDraft?.();
          }
        }}
        controls={composerId}
        data-fold="jd-editor"
        className="w-full px-4 py-2.5"
      >
        <span>Sửa JD</span>
      </FoldButton>
      <div id={composerId} hidden={!open}>
        {open ? (
          <div className="border-t border-border p-4">{fieldset}</div>
        ) : null}
      </div>
    </div>
  );
}
