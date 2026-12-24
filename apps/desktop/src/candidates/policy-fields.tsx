import { useId, useState, type ReactNode } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { Textarea } from "@cv/ui/components/ui/textarea";
import type { CandidateFailure, CandidateMetadata } from "./client";
import {
  chosenPolicies,
  policyKinds,
  policyLabels,
  sourceLabels,
  withSourceKind,
  type CandidateDraft,
} from "./draft";
import { FoldButton } from "../fold-button";
import {
  formatTimestamp,
  localDateTimeOf,
  paragraphLength,
  policyOwnerRoleLabel,
  zonedTimestampOf,
} from "../format";
import { ParagraphCount } from "../paragraph-count";

/** Source, policies and consent: the candidate form and the batch intake share
 * them. `children` goes at the end of the consent fieldset. */
export function CandidatePolicyFields({
  draft,
  onChange,
  metadata,
  syntheticAttestation,
  busy,
  failure,
  onPoliciesMore,
  policiesPending,
  children,
}: {
  draft: CandidateDraft;
  onChange: (draft: CandidateDraft) => void;
  metadata: CandidateMetadata;
  syntheticAttestation: boolean;
  busy: boolean;
  failure: CandidateFailure | null;
  onPoliciesMore: () => void;
  policiesPending: boolean;
  children?: ReactNode;
}) {
  const idPrefix = useId();
  function change<K extends keyof CandidateDraft>(
    key: K,
    value: CandidateDraft[K],
  ) {
    onChange({ ...draft, [key]: value });
  }
  const error = (field: CandidateFailure["field"]) =>
    failure?.errors?.find((item) => item.field === field)?.message ?? null;
  const chosen = chosenPolicies(draft, metadata);
  const hasPolicyError = policyKinds.some(
    (kind) => error(`${kind}_policy_id`) !== null,
  );
  const [policiesOpen, setPoliciesOpen] = useState(
    () => chosen === null || hasPolicyError,
  );
  if (!policiesOpen && (chosen === null || hasPolicyError)) {
    setPoliciesOpen(true);
  }
  const open = policiesOpen || chosen === null || hasPolicyError;

  const selectedSource = metadata.policies.find(
    (item) => item.id === draft.source_policy_id && item.kind === "source",
  );
  const kinds = metadata.source_kinds.filter((kind) =>
    selectedSource?.source_kinds.includes(kind),
  );
  const limits = metadata.constraints;

  const sourceKindId = `${idPrefix}-source_kind`;
  const sourceDescId = `${idPrefix}-source_description`;
  const policiesPanelId = `${idPrefix}-policies`;
  const expiresId = `${idPrefix}-consent_expires_at`;
  const consentConfirmId = `${idPrefix}-consent_confirmed`;
  const syntheticId = `${idPrefix}-synthetic`;

  const sourceKindError = error("source_kind");
  const sourceDescError = error("source_description");
  const expiresError = error("consent_expires_at");
  const consentError = error("consent_confirmed");
  const syntheticError = error("synthetic");
  const sourceTooLong =
    paragraphLength(draft.source_description) > limits.source_characters;
  const earliestExpiry =
    chosen?.reduce<string | null>((earliest, item) => {
      if (earliest === null) return item.expires_at;
      return Date.parse(item.expires_at) < Date.parse(earliest)
        ? item.expires_at
        : earliest;
    }, null) ?? null;

  return (
    <>
      <fieldset disabled={busy} className="m-0 grid min-w-0 gap-4 border-0 p-0">
        <legend className="mb-3 p-0 text-base leading-6 font-semibold text-foreground">
          Nguồn hồ sơ
        </legend>
        <div className="grid min-w-0 max-w-full grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={sourceKindId} className="text-base">
              CV này từ đâu có?
              <span aria-hidden="true" className="text-destructive">
                *
              </span>
            </Label>
            <Select
              value={draft.source_kind}
              disabled={busy || !selectedSource}
              onValueChange={(value) => {
                const selected = kinds.find((kind) => kind === value);
                onChange(withSourceKind(draft, selected ?? ""));
              }}
            >
              <SelectTrigger
                id={sourceKindId}
                data-field="source_kind"
                aria-label="CV này từ đâu có?"
                aria-required="true"
                aria-invalid={sourceKindError ? true : undefined}
                aria-describedby={
                  [
                    sourceKindError ? `${sourceKindId}-error` : null,
                    !selectedSource ? `${sourceKindId}-hint` : null,
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                className="text-base aria-invalid:border-destructive"
              >
                <SelectValue placeholder="Chọn nguồn" />
              </SelectTrigger>
              <SelectContent data-cv-screen="" position="popper">
                {kinds.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {sourceLabels[kind]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {sourceKindError && (
              <p
                id={`${sourceKindId}-error`}
                role="alert"
                className="m-0 text-base font-medium leading-snug text-destructive"
              >
                {sourceKindError}
              </p>
            )}
            {!selectedSource && (
              <p
                id={`${sourceKindId}-hint`}
                className="m-0 text-sm leading-snug text-muted-foreground"
              >
                Chọn chính sách nguồn ở phần dưới trước.
              </p>
            )}
          </div>
          <div className="col-span-full flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={sourceDescId} className="text-base">
              Ghi rõ thêm về nguồn
              <span aria-hidden="true" className="text-destructive">
                *
              </span>
            </Label>
            <Textarea
              id={sourceDescId}
              data-field="source_description"
              aria-label="Ghi rõ thêm về nguồn"
              aria-required="true"
              aria-invalid={
                sourceDescError !== null || sourceTooLong ? true : undefined
              }
              aria-describedby={
                sourceDescError
                  ? `${sourceDescId}-error ${sourceDescId}-hint`
                  : `${sourceDescId}-hint`
              }
              value={draft.source_description}
              onChange={(event) => {
                change("source_description", event.target.value);
              }}
              className="resize-y text-base sm:text-base"
            />
            {sourceDescError && (
              <p
                id={`${sourceDescId}-error`}
                role="alert"
                className="m-0 text-base font-medium leading-snug text-destructive"
              >
                {sourceDescError}
              </p>
            )}
            <ParagraphCount
              id={`${sourceDescId}-hint`}
              text={draft.source_description}
              limit={limits.source_characters}
            />
          </div>
        </div>
      </fieldset>
      <fieldset
        disabled={busy}
        className="m-0 grid min-w-0 gap-4 border-0 border-t border-border p-0 pt-4"
      >
        <legend className="mb-3 p-0 text-base leading-6 font-semibold text-foreground">
          Chính sách và đồng ý
        </legend>
        {chosen && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 px-3.5 py-2">
            <p className="m-0 text-sm leading-snug text-foreground">
              <span className="font-medium">
                Áp dụng {String(policyKinds.length)} chính sách hiện hành
              </span>
              {" · "}
              <span className="text-muted-foreground">
                Hạn sớm nhất: {formatTimestamp(earliestExpiry)}.
              </span>
            </p>
            <FoldButton
              open={open}
              onToggle={() => {
                setPoliciesOpen((was) => !was);
              }}
              controls={policiesPanelId}
              className="shrink-0 text-sm font-medium"
            >
              {open ? "Thu gọn chính sách" : "Xem hoặc đổi chính sách"}
            </FoldButton>
          </div>
        )}
        <div id={policiesPanelId} hidden={!open} className="grid min-w-0 gap-4">
          {open && (
            <>
              {metadata.next_after && (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={policiesPending}
                    onClick={onPoliciesMore}
                  >
                    {policiesPending
                      ? "Đang tải chính sách…"
                      : "Chính sách tiếp"}
                  </Button>
                </div>
              )}
              <div className="grid min-w-0 max-w-full grid-cols-1 gap-4 md:grid-cols-2">
                {policyKinds.map((kind) => {
                  const field = `${kind}_policy_id` as const;
                  const selectId = `${idPrefix}-${field}`;
                  const fieldError = error(field);
                  const choices = metadata.policies.filter(
                    (item) => item.kind === kind,
                  );
                  const choice = choices.find(
                    (item) => item.id === draft[field],
                  );
                  const hintText = choice
                    ? `${choice.description}. Vai trò phụ trách: ${policyOwnerRoleLabel(choice.owner_role)}. Hết hạn: ${formatTimestamp(choice.expires_at)}.`
                    : "Chọn chính sách đang được phép sử dụng.";
                  return (
                    <div key={kind} className="flex min-w-0 flex-col gap-1.5">
                      <Label htmlFor={selectId} className="text-base">
                        {policyLabels[kind]}
                        <span aria-hidden="true" className="text-destructive">
                          *
                        </span>
                      </Label>
                      <Select
                        value={draft[field]}
                        disabled={busy}
                        onValueChange={(value) => {
                          const next = { ...draft, [field]: value };
                          if (kind === "source") {
                            const nextSource = metadata.policies.find(
                              (item) =>
                                item.id === value && item.kind === "source",
                            );
                            if (
                              !next.source_kind ||
                              !nextSource?.source_kinds.includes(
                                next.source_kind,
                              ) ||
                              !metadata.source_kinds.includes(next.source_kind)
                            ) {
                              next.source_kind = "";
                            }
                          }
                          onChange(next);
                        }}
                      >
                        <SelectTrigger
                          id={selectId}
                          data-field={field}
                          aria-label={policyLabels[kind]}
                          aria-required="true"
                          aria-invalid={fieldError ? true : undefined}
                          aria-describedby={
                            [
                              fieldError ? `${selectId}-error` : null,
                              `${selectId}-hint`,
                            ]
                              .filter(Boolean)
                              .join(" ") || undefined
                          }
                          className="text-base aria-invalid:border-destructive"
                        >
                          <SelectValue placeholder="Chọn chính sách" />
                        </SelectTrigger>
                        <SelectContent data-cv-screen="" position="popper">
                          {choices.map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              {item.description} · {item.version}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {fieldError && (
                        <p
                          id={`${selectId}-error`}
                          role="alert"
                          className="m-0 text-base font-medium leading-snug text-destructive"
                        >
                          {fieldError}
                        </p>
                      )}
                      <p
                        id={`${selectId}-hint`}
                        className="m-0 text-sm leading-snug text-muted-foreground"
                      >
                        {hintText}
                      </p>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={expiresId} className="text-base">
            Được dùng hồ sơ đến
            <span aria-hidden="true" className="text-destructive">
              *
            </span>
          </Label>
          <Input
            id={expiresId}
            data-field="consent_expires_at"
            aria-label="Được dùng hồ sơ đến"
            aria-required="true"
            aria-invalid={expiresError ? true : undefined}
            aria-describedby={
              [expiresError ? `${expiresId}-error` : null, `${expiresId}-hint`]
                .filter(Boolean)
                .join(" ") || undefined
            }
            type="datetime-local"
            step={60}
            value={localDateTimeOf(draft.consent_expires_at)}
            onChange={(event) => {
              change(
                "consent_expires_at",
                zonedTimestampOf(event.target.value),
              );
            }}
            className="text-base sm:text-base"
          />
          {expiresError && (
            <p
              id={`${expiresId}-error`}
              role="alert"
              className="m-0 text-base font-medium leading-snug text-destructive"
            >
              {expiresError}
            </p>
          )}
          <p
            id={`${expiresId}-hint`}
            className="m-0 text-sm leading-snug text-muted-foreground"
          >
            Chọn ngày giờ theo giờ máy này. Tối đa 7 ngày kể từ hôm nay và không
            quá hạn của chính sách đã chọn. Hết hạn thì hồ sơ tạm khóa cho tới
            khi gia hạn đồng ý.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="inline-flex min-h-11 items-center gap-2.5">
            <Checkbox
              id={consentConfirmId}
              data-field="consent_confirmed"
              checked={draft.consent_confirmed}
              aria-invalid={consentError ? true : undefined}
              aria-describedby={
                consentError ? `${consentConfirmId}-error` : undefined
              }
              className="aria-invalid:border-destructive"
              onCheckedChange={(checked) => {
                change("consent_confirmed", checked === true);
              }}
            />
            <Label
              htmlFor={consentConfirmId}
              className="cursor-pointer text-sm font-medium leading-snug text-foreground"
            >
              Ứng viên đã đồng ý cho dùng hồ sơ này để tuyển dụng, theo các
              chính sách ở trên.
            </Label>
          </div>
          {consentError && (
            <p
              id={`${consentConfirmId}-error`}
              role="alert"
              className="m-0 text-base font-medium leading-snug text-destructive"
            >
              {consentError}
            </p>
          )}
        </div>
        {syntheticAttestation && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="inline-flex min-h-11 items-center gap-2.5">
              <Checkbox
                id={syntheticId}
                data-field="synthetic"
                checked={draft.synthetic}
                aria-invalid={syntheticError ? true : undefined}
                aria-describedby={
                  syntheticError ? `${syntheticId}-error` : undefined
                }
                className="aria-invalid:border-destructive"
                onCheckedChange={(checked) => {
                  change("synthetic", checked === true);
                }}
              />
              <Label
                htmlFor={syntheticId}
                className="cursor-pointer text-sm font-medium leading-snug text-foreground"
              >
                Đây là dữ liệu giả để thử phần mềm, không phải người thật.
              </Label>
            </div>
            {syntheticError && (
              <p
                id={`${syntheticId}-error`}
                role="alert"
                className="m-0 text-base font-medium leading-snug text-destructive"
              >
                {syntheticError}
              </p>
            )}
          </div>
        )}
        {children}
      </fieldset>
    </>
  );
}
