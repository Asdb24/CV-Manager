/**
 * Pure decisions of the intake: which stored CV may be reused, which candidates
 * are exact duplicates, and whether a row of the confirm table may be filed.
 * Type imports only, so the client tests run it directly.
 */

import type { Candidate } from "../candidates/client";
import type { BoardRow, ScreeningBoard } from "./client";
import type { IntakePerson } from "./orchestrator";

export type StoredPdf = Readonly<{
  document_id: string | null;
  content_digest: string;
  version_number: number;
  removed_at: string | null;
  invalidated_at: string | null;
}>;

export type PdfChoice =
  | { kind: "reuse"; documentId: string }
  | { kind: "upload"; duplicate: boolean };

/**
 * Reuse a stored PDF only when it is the newest one staff can open: that is
 * the version the AI job reads (`cv.ai_source_upload_v1` without a document).
 * The same bytes as an older version are uploaded again as the newest, with
 * the duplicate confirmation the server asks for, so extraction, the AI and the
 * board all read the CV staff confirmed in the batch.
 */
export function pdfChoice(
  items: readonly StoredPdf[],
  digest: string,
): PdfChoice {
  const open = items.filter(
    (item) => item.removed_at === null && item.invalidated_at === null,
  );
  const newest = open.reduce<StoredPdf | null>(
    (best, item) =>
      best === null || item.version_number > best.version_number ? item : best,
    null,
  );
  if (newest?.content_digest === digest && newest.document_id !== null)
    return { kind: "reuse", documentId: newest.document_id };
  // The server's duplicate check counts every upload that is not quarantined, removed
  // ones included (cv.staff_pdf_admit_v1), so the confirmation must count them too.
  return {
    kind: "upload",
    duplicate: items.some(
      (item) => item.invalidated_at === null && item.content_digest === digest,
    ),
  };
}

/** Read every page of a cursor list, at most `cap` pages; null when the cap
 * stops it first, so a caller never concludes from a partial list. */
export async function allPages<T, C>(
  read: (
    after: C | null,
  ) => Promise<{ items: readonly T[]; next_after: C | null }>,
  cap: number,
): Promise<T[] | null> {
  const found: T[] = [];
  let after: C | null = null;
  for (let page = 0; page < cap; page += 1) {
    const result = await read(after);
    found.push(...result.items);
    if (result.next_after === null) return found;
    after = result.next_after;
  }
  return null;
}

export type Contact = Readonly<{
  id: string;
  email: string | null;
  phone: string | null;
}>;

export const contactKey = {
  email: (value: string) => value.trim().toLocaleLowerCase("en"),
  phone: (value: string) => value.replace(/\D/gu, ""),
};

/** The searches a duplicate check sends: each contact cut to the candidate
 * search limit (longer queries are refused), at least 3 characters. The full
 * contact is still compared exactly against what comes back. */
export function searchTerms(
  person: Readonly<{ email: string; phone: string }>,
  limit: number,
): string[] {
  return [contactKey.email(person.email), contactKey.phone(person.phone)]
    .map((term) => term.slice(0, Math.max(limit, 0)))
    .filter((term) => term.length >= 3);
}

/** Candidates whose email or phone equals the person's, not merely contains it. */
export function exactContacts<T extends Contact>(
  items: readonly T[],
  person: Readonly<{ email: string; phone: string }>,
): T[] {
  const email = contactKey.email(person.email);
  const phone = contactKey.phone(person.phone);
  const found = new Map<string, T>();
  for (const item of items) {
    const sameEmail = !!email && contactKey.email(item.email ?? "") === email;
    const samePhone = !!phone && contactKey.phone(item.phone ?? "") === phone;
    if (sameEmail || samePhone) found.set(item.id, item);
  }
  return [...found.values()];
}

// --- Confirm table rows ---------------------------------------------------------

/** Where the duplicate check of a row stands. `stale`: the email or phone
 * changed since the last check, which no longer says anything about them. */
export type DuplicateCheck = "running" | "failed" | "stale" | "done";

/** One dropped CV before anything is stored: what staff confirmed for it. */
export type DraftRow = Readonly<{
  id: string;
  file: File;
  person: IntakePerson;
  /** Active candidates with the same email or phone, from the last finished check. */
  matches: readonly Candidate[] | null;
  check: DuplicateCheck;
  /** Why the last duplicate check failed, if it failed. */
  checkError: string | null;
  /** "" until chosen when there are matches, "new", or a matching candidate id. */
  choice: string;
  /** Why the preview could not prefill the row, if it could not. */
  note: string | null;
  /** The server refused the file itself: it can never be stored, so the row
   * cannot be filed (the candidate would exist without its CV). */
  blocked: string | null;
  /** Confirm-table group assigned by `regroup`; null before first grouping. */
  group: "fix" | "ready" | null;
}>;

/** Why the upload would refuse this file before reading it, or null: an empty
 * file, one over the byte limit, or a name PdfReservation.validate_name refuses
 * (spaces at either end, a slash or backslash, control or invisible format
 * characters). */
export function fileProblem(
  file: Readonly<{ name: string; size: number }>,
  maxBytes: number,
): string | null {
  if (file.size === 0) return "Tệp rỗng.";
  if (file.size > maxBytes)
    return `Tệp lớn hơn giới hạn ${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(maxBytes / 1048576)} MB.`;
  const name = file.name.normalize("NFC");
  if (
    name.length === 0 ||
    Array.from(name).length > 255 ||
    name !== name.trim() ||
    /[/\\\p{C}]/u.test(name)
  )
    return "Tên tệp có ký tự không hợp lệ hoặc khoảng trắng thừa. Đổi tên tệp rồi thả lại.";
  return null;
}

export function draftRow(
  id: string,
  file: File,
  person: IntakePerson,
  note: string | null,
  blocked: string | null,
): DraftRow {
  return {
    id,
    file,
    person,
    matches: null,
    check: "running",
    checkError: null,
    choice: "",
    note,
    blocked,
    group: null,
  };
}

/** A new person for the row. A changed email or phone drops the old check and
 * choice: the row waits for a check of the values it will be filed with. */
export function withPerson(row: DraftRow, person: IntakePerson): DraftRow {
  const same =
    contactKey.email(row.person.email) === contactKey.email(person.email) &&
    contactKey.phone(row.person.phone) === contactKey.phone(person.phone);
  return same
    ? { ...row, person }
    : {
        ...row,
        person,
        matches: null,
        choice: "",
        check: "stale",
        checkError: null,
      };
}

/** Another row of the batch that is the same person: through an exact email
 * or phone (`contact`), or the same chosen existing candidate (`candidate`). */
export type BatchConflict = Readonly<{
  file: string;
  kind: "contact" | "candidate";
}>;

/** Rows that share an exact email or phone, or the same chosen existing
 * candidate, with an earlier row of the batch, mapped to that row's file name
 * and how they clash: one person must not be filed twice. */
export function batchConflicts(
  rows: readonly DraftRow[],
): Map<string, BatchConflict> {
  const seen = new Map<string, string>();
  const conflicts = new Map<string, BatchConflict>();
  for (const row of rows) {
    if (row.blocked !== null) continue;
    // The same existing candidate chosen in two rows is one person too, even
    // when the rows found it through different contacts.
    const existing =
      row.choice !== "" && row.choice !== "new" ? row.choice : "";
    const keys = [
      `email:${contactKey.email(row.person.email)}`,
      `phone:${contactKey.phone(row.person.phone)}`,
      `candidate:${existing}`,
    ].filter((key) => !key.endsWith(":"));
    const clash = keys.find((key) => seen.has(key));
    if (clash)
      conflicts.set(row.id, {
        file: seen.get(clash) ?? "",
        kind: clash.startsWith("candidate:") ? "candidate" : "contact",
      });
    for (const key of keys) if (!seen.has(key)) seen.set(key, row.file.name);
  }
  return conflicts;
}

export type RowControl =
  "display_name" | "email" | "check" | "choice" | "remove";

export type RowProblem = Readonly<{ text: string; at: RowControl }>;

/** What still blocks the row and which control fixes it; null when nothing blocks. */
export function rowProblem(
  row: DraftRow,
  conflict: BatchConflict | null,
): RowProblem | null {
  if (row.blocked !== null)
    return { text: `${row.blocked} Bỏ tệp này khỏi lô.`, at: "remove" };
  if (conflict?.kind === "contact")
    return {
      text: `Trùng liên hệ với ${conflict.file}. Bỏ một dòng hoặc sửa email, số điện thoại.`,
      at: "email",
    };
  if (conflict?.kind === "candidate")
    return {
      text: `Trùng ứng viên với ${conflict.file}. Bỏ một dòng, chọn ứng viên khác hay Tạo mới.`,
      at: "choice",
    };
  if (!row.person.display_name.trim())
    return { text: "Nhập họ và tên.", at: "display_name" };
  if (!row.person.email.trim() && !row.person.phone.trim())
    return { text: "Nhập email hoặc số điện thoại.", at: "email" };
  if (row.check === "failed")
    return {
      text:
        row.checkError ??
        "Chưa kiểm tra được ứng viên trùng. Bấm Kiểm tra lại.",
      at: "check",
    };
  if (row.check === "running" || row.check === "stale") return null;
  if ((row.matches?.length ?? 0) > 0 && row.choice === "")
    return { text: "Chọn dùng ứng viên có sẵn hay tạo mới.", at: "choice" };
  return null;
}

/** Whether a duplicate check is still pending for this row; refused files never check. */
export function rowChecking(row: DraftRow): boolean {
  return (
    row.blocked === null && (row.check === "running" || row.check === "stale")
  );
}

/** Assign `"fix"` or `"ready"` to each row, keeping the held row's group and any
 * already-grouped row whose duplicate check is still running. Returns `rows` unchanged
 * when no row changes group. */
export function regroup(
  rows: readonly DraftRow[],
  held: string | null,
): readonly DraftRow[] {
  const conflicts = batchConflicts(rows);
  const next = rows.map((row) => {
    const problem = rowProblem(row, conflicts.get(row.id) ?? null);
    const group: "fix" | "ready" =
      row.id === held && row.group !== null
        ? row.group
        : problem !== null
          ? "fix"
          : rowChecking(row) && row.group !== null
            ? row.group
            : "ready";
    return row.group === group ? row : { ...row, group };
  });
  return next.some((row, index) => row !== rows[index]) ? next : rows;
}

/** Rows with one clear existing-candidate match that no other row chose or shares. */
export function reusableRows(
  rows: readonly DraftRow[],
): readonly Readonly<{ id: string; candidate: Candidate }>[] {
  const conflicts = batchConflicts(rows);
  const chosen = new Set<string>();
  const eligible: { id: string; candidate: Candidate }[] = [];
  const singleCounts = new Map<string, number>();

  for (const row of rows) {
    if (row.blocked !== null) continue;
    if (row.choice !== "" && row.choice !== "new") {
      chosen.add(row.choice);
      continue;
    }
    if (
      row.check === "done" &&
      row.choice === "" &&
      row.matches?.length === 1 &&
      !conflicts.has(row.id)
    ) {
      const candidate = row.matches[0];
      if (candidate) {
        eligible.push({ id: row.id, candidate });
        singleCounts.set(
          candidate.id,
          (singleCounts.get(candidate.id) ?? 0) + 1,
        );
      }
    }
  }

  return eligible.filter(
    (item) =>
      !chosen.has(item.candidate.id) &&
      singleCounts.get(item.candidate.id) === 1,
  );
}

/** Set the choice of every row returned by `reusableRows(rows)` to its single match. */
export function withReused(rows: readonly DraftRow[]): readonly DraftRow[] {
  const picks = new Map(
    reusableRows(rows).map((item) => [item.id, item.candidate.id]),
  );
  if (picks.size === 0) return rows;
  return rows.map((row) => {
    const candidateId = picks.get(row.id);
    return candidateId === undefined ? row : { ...row, choice: candidateId };
  });
}

/** Footer summary of remaining issues and in-flight duplicate checks. */
export function startNote(
  counts: Readonly<{ fix: number; checking: number }>,
): string {
  const parts: string[] = [];
  if (counts.fix > 0) parts.push(`Còn ${String(counts.fix)} CV cần xử lý`);
  if (counts.checking > 0)
    parts.push(`Đang kiểm tra trùng ${String(counts.checking)} CV`);
  return parts.join(" · ");
}

type DraftSummary = Readonly<{
  fix: number;
  checking: number;
  firstBlocking: Readonly<{ row: DraftRow; problem: RowProblem }> | null;
  trackedMessage: string;
}>;

/** Single-pass summary of blocking rows, pending checks and one tracked row's error. */
export function summarizeDrafts(
  rows: readonly DraftRow[],
  trackedId: string | null = null,
): DraftSummary {
  if (rows.length === 0)
    return {
      fix: 0,
      checking: 0,
      firstBlocking: null,
      trackedMessage: "",
    };
  const conflicts = batchConflicts(rows);
  let fix = 0;
  let checking = 0;
  let firstBlocking: Readonly<{ row: DraftRow; problem: RowProblem }> | null =
    null;
  let trackedMessage = "";
  for (const row of rows) {
    const problem = rowProblem(row, conflicts.get(row.id) ?? null);
    if (problem !== null) {
      fix += 1;
      firstBlocking ??= { row, problem };
      if (row.id === trackedId)
        trackedMessage = `${row.file.name}: ${problem.text}`;
    } else if (rowChecking(row)) {
      checking += 1;
    }
  }
  return { fix, checking, firstBlocking, trackedMessage };
}

// --- Board order ------------------------------------------------------------------

type Exact = Readonly<{ numerator: bigint; denominator: bigint }>;

/** An exact total as the server writes it (scoring.exact_total_text): a finite
 * decimal such as "3.5" or a fraction such as "10/3". Null when unreadable. */
export function exactValue(text: string | null | undefined): Exact | null {
  if (text == null) return null;
  const fraction = /^(-?\d+)\/(\d+)$/u.exec(text);
  if (fraction) {
    const denominator = BigInt(fraction[2] ?? "0");
    return denominator === 0n
      ? null
      : { numerator: BigInt(fraction[1] ?? "0"), denominator };
  }
  const decimal = /^(-?)(\d+)(?:\.(\d+))?$/u.exec(text);
  if (!decimal) return null;
  const digits = decimal[3] ?? "";
  const magnitude = BigInt(`${decimal[2] ?? "0"}${digits}`);
  return {
    numerator: decimal[1] === "-" ? -magnitude : magnitude,
    denominator: 10n ** BigInt(digits.length),
  };
}

/** Higher exact total first, compared by cross-multiplication, never through a
 * float or the rounded total: two totals that round alike still order. Rows
 * without a total go last. */
export function byExactTotalDesc(
  left: string | null | undefined,
  right: string | null | undefined,
): number {
  const a = exactValue(left);
  const b = exactValue(right);
  if (a === null || b === null) return a === null ? (b === null ? 0 : 1) : -1;
  const difference = b.numerator * a.denominator - a.numerator * b.denominator;
  return difference > 0n ? 1 : difference < 0n ? -1 : 0;
}

/** Staff-confirmed rows by their exact confirmed total, as reports order them;
 * rows without a total come last, then in the order they came in. */
export function confirmedRows(rows: readonly BoardRow[]): BoardRow[] {
  return rows
    .filter((row) => row.confirmed)
    .sort(
      (a, b) =>
        byExactTotalDesc(a.confirmed?.exact_total, b.confirmed?.exact_total) ||
        Date.parse(a.added_at) - Date.parse(b.added_at),
    );
}

/** The groups of the pending table: 0 has an AI estimate (on every criterion or
 * on the known ones), 1 an AI reading too thin to estimate, 2 no usable AI
 * proposal on the run's rubric. Kept here, not in estimate.ts, because node runs
 * this file without a bundler: it may import types only. */
export type EstimateBand = 0 | 1 | 2;

type Estimated = Pick<
  BoardRow,
  "ai_estimate" | "ai_partial_estimate" | "ai_coverage" | "added_at"
>;

export function estimateBand(row: Estimated): EstimateBand {
  if (row.ai_estimate || row.ai_partial_estimate) return 0;
  return row.ai_coverage ? 1 : 2;
}

/** The known criteria's exact share of the weight; a full estimate knows all of it. */
function knownShare(row: Estimated): string | undefined {
  return row.ai_estimate ? "1" : row.ai_coverage?.exact_share;
}

/** Group first. In group 0 the higher exact estimate first, then the larger known
 * share (a full estimate before a partial one of the same value); in group 1 the
 * larger known share. Then the order the rows came in. Each key is compared
 * exactly (cross-multiplied fractions), so the order is total and transitive. */
export function compareEstimated(a: Estimated, b: Estimated): number {
  const band = estimateBand(a) - estimateBand(b);
  if (band !== 0) return band;
  const value =
    estimateBand(a) === 0
      ? byExactTotalDesc(
          a.ai_estimate?.exact_total ?? a.ai_partial_estimate?.exact_value,
          b.ai_estimate?.exact_total ?? b.ai_partial_estimate?.exact_value,
        )
      : 0;
  return (
    value ||
    byExactTotalDesc(knownShare(a), knownShare(b)) ||
    Date.parse(a.added_at) - Date.parse(b.added_at)
  );
}

/** Unconfirmed rows in their groups and order (compareEstimated). */
export function pendingRows(rows: readonly BoardRow[]): BoardRow[] {
  return rows.filter((row) => !row.confirmed).sort(compareEstimated);
}

// --- Rescoring ------------------------------------------------------------------------

/** The largest run title the server takes. */
export const RUN_TITLE_CHARACTERS = 120;

/** The rescore run's default title: the source title, cut to fit, and the version. */
export function rescoreTitle(sourceTitle: string, version: number): string {
  const suffix = ` · xếp lại theo phiên bản ${String(version)}`;
  const room = RUN_TITLE_CHARACTERS - Array.from(suffix).length;
  const head = Array.from(sourceTitle.trim()).slice(0, room).join("").trimEnd();
  return `${head}${suffix}`;
}

/** The job the intake asks for: on the run's rubric, or, for an application of an
 * earlier rubric, on that rubric (the one staff score it on). */
export function intakeJob(
  row:
    Pick<BoardRow, "rubric_matches_run" | "ai_job" | "pinned_job"> | undefined,
): BoardRow["ai_job"] | undefined {
  if (!row) return undefined;
  return row.rubric_matches_run ? row.ai_job : row.pinned_job;
}

function readableCv({ document }: BoardRow): boolean {
  return (
    document.upload === "ready" &&
    (document.extraction === "complete" || document.extraction === "partial")
  );
}

/** Whether an AI job is active or completed (not a prior failure). */
export function aiJobActiveOrDone(
  job: Pick<NonNullable<BoardRow["ai_job"]>, "state"> | null | undefined,
): boolean {
  return (
    job?.state === "queued" ||
    job?.state === "running" ||
    job?.state === "completed"
  );
}

/** Whether the job read an earlier CV than the one currently stored. */
function jobStaleForCv(
  job: BoardRow["ai_job"] | undefined,
  document: BoardRow["document"],
): boolean {
  return (
    job?.state === "completed" &&
    document.document_id != null &&
    job.source_document_id != null &&
    job.source_document_id !== document.document_id
  );
}

/** The run's latest completed AI job read an earlier CV than the one currently stored. */
function aiJobStaleForCv(row: BoardRow): boolean {
  return jobStaleForCv(row.ai_job, row.document);
}

/** Whether the application has a usable AI proposal on the rubric staff score it on,
 * and staff have not saved a score yet. */
export function hasPendingBoardProposal(row: BoardRow): boolean {
  if (row.confirmed || row.confirmed_elsewhere) return false;
  const job = intakeJob(row);
  if (job?.state !== "completed") return false;
  if (jobStaleForCv(job, row.document)) return false;
  if (job.source_document_id != null && row.document.document_id == null)
    return false;
  if (
    row.rubric_matches_run &&
    (row.ai_proposal?.source_state === "replaced" ||
      row.ai_proposal?.source_state === "unavailable")
  )
    return false;
  return true;
}

/** Whether an unconfirmed row still needs an AI run on the run's rubric for the
 * current CV: no AI job on the run's rubric, a completed job from an earlier CV,
 * or (when staff explicitly ask) a failed job. A row with a queued, running or
 * completed job for the current CV never needs AI or an auto-read for AI. */
export function needsAi(row: BoardRow, includeFailed = false): boolean {
  if (row.confirmed) return false;
  if (!row.ai_job || aiJobStaleForCv(row)) return true;
  return includeFailed && row.ai_job.state === "failed";
}

/** Whether an unconfirmed row already has a usable AI proposal on the current CV
 * and does not need an AI run, so only a current-parser CV reading may be missing. */
function proposalWithoutAiNeed(row: BoardRow): boolean {
  return hasPendingBoardProposal(row) && !needsAi(row, true);
}

/** Rows needing a CV re-read after a parser update while keeping their AI proposal. */
export function needsRereadOnly(row: BoardRow): boolean {
  return proposalWithoutAiNeed(row) && readableNow(row, false);
}

/** Rows the AI has not read for the current CV on the run's rubric yet and could
 * read now: an unconfirmed row with a readable CV and either no job on the run's
 * rubric or a completed job from an earlier CV (a failed job waits for staff). */
export function needsRunAi(row: BoardRow): boolean {
  return needsAi(row) && readableCv(row);
}

/** The rows staff sent to the AI together, by application, each with the AI job the
 * board showed then (null: none). */
export type AskedRows = ReadonlyMap<string, string | null>;

/** Staff asked for this row and no newer job has answered them yet. */
function stillAsked(row: BoardRow, asked: AskedRows): boolean {
  return (
    needsAi(row, true) &&
    asked.get(row.application_id) === (row.ai_job?.id ?? null)
  );
}

/** What the queue does by itself: the whole run (a rescore run), the rows staff asked
 * for AI, and rows staff asked to re-read without running AI. */
export type QueueScope = Readonly<{
  all: boolean;
  asked: AskedRows;
  readOnly?: ReadonlySet<string>;
}>;

/** The queue asks the AI for this row now. */
export function queueAsks(row: BoardRow, scope: QueueScope): boolean {
  return (
    readableCv(row) &&
    ((scope.all && needsAi(row)) || stillAsked(row, scope.asked))
  );
}

/** The queue reads this row's CV: before asking the AI, or when staff asked to
 * re-read upgraded CVs without running AI. */
export function queueReads(
  row: BoardRow,
  scope: QueueScope,
  retrying: boolean,
): boolean {
  if (scope.all && needsAi(row) && readableNow(row, retrying)) return true;
  if (
    stillAsked(row, scope.asked) &&
    readableNow(row, retrying || row.document.extraction === "failed")
  )
    return true;
  return (
    scope.readOnly?.has(row.application_id) === true &&
    proposalWithoutAiNeed(row) &&
    readableNow(row, retrying)
  );
}

/** A stored CV nothing has read under the current parser: the AI cannot be asked
 * until staff have its facts extracted. */
export function awaitsReading(row: BoardRow): boolean {
  return (
    row.document.upload === "ready" && row.document.extraction === "pending"
  );
}

export type RowActions = Readonly<{
  rerun: boolean;
  ask: boolean;
  read: boolean;
}>;

/** Staff actions available on one pending board row. */
export function rowActions(
  row: BoardRow,
  state: Readonly<{
    canWrite: boolean;
    autoQueue: boolean;
    intakeActive: boolean;
    failure: string | null;
  }>,
): RowActions {
  const byHand =
    state.canWrite &&
    (state.failure !== null || (!state.autoQueue && !state.intakeActive));
  const unread = awaitsReading(row) || row.document.extraction === "failed";
  const rerun = state.canWrite && !unread && row.ai_job?.state === "failed";
  const ask = byHand && needsRunAi(row);
  const autoReads = state.autoQueue && needsAi(row);
  const read =
    unread &&
    row.document.document_id !== null &&
    (byHand ||
      (state.canWrite &&
        !state.intakeActive &&
        (row.document.extraction === "failed" || !autoReads)));
  return { rerun, ask, read };
}

/** Whether the row asks for staff action or has an unreadable CV. */
export function needsStaff(row: BoardRow, actions: RowActions): boolean {
  return (
    actions.rerun ||
    actions.ask ||
    actions.read ||
    row.document.extraction === "unreadable"
  );
}

/** Rows eligible for the bulk "Chạy AI cho N hồ sơ" action. */
export function askableRows(groups: readonly PendingGroup[]): BoardRow[] {
  return groups.flatMap(({ items }) =>
    items.flatMap(({ row, actions }) =>
      (actions.rerun || actions.ask || actions.read) && needsAi(row, true)
        ? [row]
        : [],
    ),
  );
}

/** How many rows each screening list or group renders at a time so large batches stay responsive. */
export const GROUP_PAGE_SIZE = 50;

export type PendingItem = Readonly<{
  row: BoardRow;
  failure: string | null;
  actions: RowActions;
  needsStaff: boolean;
}>;

export type PendingGroup = Readonly<{
  band: EstimateBand;
  items: readonly PendingItem[];
  waiting: number;
}>;

/** Pending rows split into their groups, with each row's actions and staff count computed once. */
export function pendingGroups(
  rows: readonly BoardRow[],
  state: Readonly<{
    canWrite: boolean;
    autoQueue: boolean;
    intakeActive: boolean;
    failures: ReadonlyMap<string, string>;
  }>,
): PendingGroup[] {
  const groups: {
    band: EstimateBand;
    items: PendingItem[];
    waiting: number;
  }[] = [];
  for (const row of rows) {
    const band = estimateBand(row);
    const failure = state.failures.get(row.application_id) ?? null;
    const actions = rowActions(row, {
      canWrite: state.canWrite,
      autoQueue: state.autoQueue,
      intakeActive: state.intakeActive,
      failure,
    });
    const item: PendingItem = {
      row,
      failure,
      actions,
      needsStaff: needsStaff(row, actions),
    };
    const last = groups.at(-1);
    if (last?.band === band) {
      last.items.push(item);
      if (item.needsStaff) last.waiting += 1;
    } else {
      groups.push({ band, items: [item], waiting: item.needsStaff ? 1 : 0 });
    }
  }
  return groups;
}

/**
 * First `limit` items plus up to `GROUP_PAGE_SIZE` actionable items beyond `limit`,
 * keeping the original order so rows needing staff stay reachable without blowing up
 * the table when an entire large batch needs action.
 */
export function shownRows<T extends Readonly<{ needsStaff: boolean }>>(
  items: readonly T[],
  limit: number,
): T[] {
  const result: T[] = [];
  let extra = 0;
  for (const [index, item] of items.entries()) {
    if (index < limit) {
      result.push(item);
    } else if (item.needsStaff && extra < GROUP_PAGE_SIZE) {
      result.push(item);
      extra += 1;
    }
  }
  return result;
}

/** Next page limit for a group using `shownRows`, ensuring "Hiện thêm" reveals a full page. */
export function nextShownLimit(
  items: readonly Readonly<{ needsStaff: boolean }>[],
  limit: number,
): number {
  const start = Math.max(limit, 0);
  if (start >= items.length) return start;
  let remainingStaff = 0;
  for (let index = start; index < items.length; index += 1) {
    if (items[index]?.needsStaff) remainingStaff += 1;
  }
  let shown = start + Math.min(GROUP_PAGE_SIZE, remainingStaff);
  const target = Math.min(items.length, shown + GROUP_PAGE_SIZE);
  let next = start;
  while (next < items.length && shown < target) {
    if (items[next]?.needsStaff) {
      remainingStaff -= 1;
      if (remainingStaff >= GROUP_PAGE_SIZE) shown += 1;
    } else {
      shown += 1;
    }
    next += 1;
  }
  return next;
}

/**
 * Record groups that should open: the first group shown, the estimate group (band 0),
 * or any group whose waiting count is above 0. Groups with no entry stay closed until
 * one of those holds; explicit entries (opened or closed by staff) are never overridden.
 * Returns `known` unchanged when nothing opens.
 */
export function openBands(
  known: ReadonlyMap<EstimateBand, boolean>,
  groups: readonly Readonly<{ band: EstimateBand; waiting: number }>[],
): ReadonlyMap<EstimateBand, boolean> {
  let next: Map<EstimateBand, boolean> | null = null;
  for (const [index, group] of groups.entries()) {
    if (known.has(group.band)) continue;
    if (index === 0 || group.band === 0 || group.waiting > 0) {
      next ??= new Map(known);
      next.set(group.band, true);
    }
  }
  return next ?? known;
}

/** A CV the queue may read now: one nothing has read yet, or one whose last
 * reading failed for a moment (`retrying`). The API records such a reading as failed,
 * so the board says "failed", yet it is read again. */
export function readableNow(row: BoardRow, retrying: boolean): boolean {
  const { document } = row;
  return (
    document.document_id !== null &&
    (awaitsReading(row) ||
      (retrying &&
        document.upload === "ready" &&
        document.extraction === "failed"))
  );
}

/** Snapshot of a row's step when a row-level queue failure is recorded, so board
 * refreshes clear the failure only once that step has moved past it. */
export type QueueStepMark =
  | Readonly<{ step: "read"; documentId: string | null }>
  | Readonly<{ step: "ai"; jobId: string | null }>;

/** Whether the row's current CV has a finished reading under the current parser. */
export function hasCurrentReading(row: BoardRow): boolean {
  const { document } = row;
  return (
    document.upload === "ready" &&
    (document.extraction === "complete" ||
      document.extraction === "partial" ||
      document.extraction === "unreadable")
  );
}

/** Whether a CV reading step has reached a final state (or the CV changed/left),
 * leaving `"failed"` and `"running"` open so neither real read failures nor
 * in-flight reads are dropped early. */
export function readStepSettled(
  row: BoardRow | undefined,
  documentId?: string | null,
): boolean {
  if (!row || row.confirmed) return true;
  const { document } = row;
  if (document.upload !== "ready" || document.document_id === null) return true;
  if (documentId !== undefined && document.document_id !== documentId)
    return true;
  return hasCurrentReading(row);
}

/** Whether a recorded row-level queue failure is superseded by the current board row. */
export function queueFailureSettled(
  row: BoardRow | undefined,
  mark: QueueStepMark,
): boolean {
  if (!row || row.confirmed) return true;
  if (mark.step === "read") return readStepSettled(row, mark.documentId);
  return (row.ai_job?.id ?? null) !== mark.jobId || !readableCv(row);
}

// --- Polling ----------------------------------------------------------------------------

/** The longest wait between two board reads while nothing is running. */
export const IDLE_POLL_MAX_MS = 60_000;

/** The board shows work in progress: an AI job queued or running, a CV still being
 * received or read. A CV nothing has read yet ("pending") is not: it may wait for
 * staff for a long time. */
function boardBusy(board: Pick<ScreeningBoard, "items">): boolean {
  return board.items.some(
    (row) =>
      [row.ai_job, row.pinned_job].some(
        (job) => job?.state === "queued" || job?.state === "running",
      ) ||
      row.document.upload === "receiving" ||
      row.document.extraction === "running",
  );
}

/** The AI queue is at work: it runs in this window (a rescore run or rows staff sent
 * together, a staff member who may write, the board not blocked), is not paused waiting for staff, and has rows
 * left to send to the AI or to read. Rows it only counts are not work: a normal run, a
 * read-only staff member or a pause leaves them as they are, so the board may wait. */
export function queueWorking(
  queue: Readonly<{
    active: boolean;
    paused: string | null;
    waiting: number;
    reading: number;
  }>,
): boolean {
  return (
    queue.active && queue.paused === null && queue.waiting + queue.reading > 0
  );
}

/** Minimum wait relative to the previous board read so large boards never poll back-to-back. */
const POLL_DURATION_FACTOR = 4;

/** The wait before the next board read: `pollMs` while something runs (on the
 * board, in this window's intake or in the rescore queue), otherwise six times
 * that, at least 30 s and at most IDLE_POLL_MAX_MS, and always at least 4 times
 * the previous fetch duration, at most IDLE_POLL_MAX_MS. */
export function nextPollMs(
  board: Pick<ScreeningBoard, "items"> | null,
  activity: Readonly<{ intakeActive: boolean; queueBusy: boolean }>,
  pollMs: number,
  lastLoadMs = 0,
): number {
  const floor =
    Number.isFinite(lastLoadMs) && lastLoadMs > 0
      ? Math.min(lastLoadMs * POLL_DURATION_FACTOR, IDLE_POLL_MAX_MS)
      : 0;
  const base =
    activity.intakeActive || activity.queueBusy || !board || boardBusy(board)
      ? pollMs
      : Math.min(Math.max(pollMs * 6, 30_000), IDLE_POLL_MAX_MS);
  return Math.max(base, floor);
}

export type RankChange = Readonly<{ before: number; after: number }>;

/**
 * How the AI order moved between two runs, for the applications both of them
 * estimate (fully or on the known criteria): each run's pending order (the
 * board's), narrowed to those
 * applications and numbered from 1. A row without an estimate in either run, or
 * confirmed in either, has no change: an estimate is never compared with a score.
 */
export function rankChanges(
  current: readonly BoardRow[],
  previous: readonly BoardRow[],
): Map<string, RankChange> {
  const estimated = (rows: readonly BoardRow[]) =>
    pendingRows(rows)
      .filter((row) => row.ai_estimate || row.ai_partial_estimate)
      .map((row) => row.application_id);
  const before = estimated(previous);
  const after = estimated(current);
  const both = new Set(before.filter((id) => after.includes(id)));
  const rank = (ids: string[]) =>
    new Map(ids.filter((id) => both.has(id)).map((id, at) => [id, at + 1]));
  const was = rank(before);
  const now = rank(after);
  const changes = new Map<string, RankChange>();
  for (const id of both)
    changes.set(id, { before: was.get(id) ?? 0, after: now.get(id) ?? 0 });
  return changes;
}

/** The change in words; it never relies on an arrow or a colour alone. */
export function rankChangeText(change: RankChange | undefined): string {
  if (!change) return "Chưa so được";
  const moved = change.before - change.after;
  if (moved > 0) return `Lên ${String(moved)} bậc`;
  if (moved < 0) return `Xuống ${String(-moved)} bậc`;
  return "Giữ nguyên";
}

/** Both ranks, shown in the cell under the change rather than only in a hover title. */
export function rankDetailText(change: RankChange | undefined): string | null {
  if (!change) return null;
  return `Trước thứ ${String(change.before)}, nay thứ ${String(change.after)}`;
}

// --- Board status ------------------------------------------------------------------

/** What the row is waiting for, in the order the intake fills it in. */
// How long a step has run, in whole minutes: the board is read every few seconds, so a
// seconds count would jump.
function elapsedText(since: string | null | undefined, now: number): string {
  if (!since) return "";
  const ms = now - Date.parse(since);
  if (!Number.isFinite(ms)) return "";
  const minutes = Math.floor(Math.max(ms, 0) / 60_000);
  return minutes < 1 ? " · chưa đến 1 phút" : ` · đã ${String(minutes)} phút`;
}

// A running job's step, as the local AI runner reports it (AiJobStep); `rubric` names the
// rubric when it is not the run's. A step with no model turn running has no elapsed time. A
// job with no step (before its first turn, or after a turn that did not end normally) reads
// as running only, as `plain` says.
function runningText(
  job: NonNullable<BoardRow["ai_job"]>,
  now: number | undefined,
  plain: string,
  rubric = "",
): string {
  const elapsed =
    now === undefined ? "" : elapsedText(job.step_started_at, now);
  switch (job.step) {
    case "quotes":
      return `AI bước 1/2: tìm câu trích trong CV${rubric}${elapsed}`;
    case "quotes_done":
      return `AI xong bước 1/2${rubric}, chờ bước 2`;
    case "levels":
      return `AI bước 2/2: đề xuất mức cho từng tiêu chí${rubric}${elapsed}`;
    case "levels_done":
      return `AI xong bước 2/2${rubric}, đang chờ lưu kết quả`;
    default:
      return plain;
  }
}

export interface AiBatchProgress {
  done: number;
  total: number;
  percent: number;
}

/** The run's current wave of AI work (the jobs on the run's rubric, as the time estimate
 * counts them): the jobs waiting now, and every finished job whose time from queued to
 * finished overlaps the wave's, step by step back. A job queued while others ran joins the
 * wave and keeps the jobs that finished before it in; jobs that ended before the wave began
 * are not counted, so a job queued mid-wave does not make `done` go down. Only jobs already
 * queued count: `total` grows as more are sent to the AI, and a row run again counts once,
 * as its new job (a row's ai_job is its newest). Failed jobs count as done: the AI is through
 * with them. Null when none waits. */
export function aiBatchProgress(
  rows: readonly BoardRow[],
): AiBatchProgress | null {
  const jobs = rows.flatMap((row) => (row.ai_job ? [row.ai_job] : []));
  const waiting = jobs.filter(
    (job) => job.state === "queued" || job.state === "running",
  );
  if (waiting.length === 0) return null;
  const finished = jobs
    .filter(
      (job) =>
        (job.state === "completed" || job.state === "failed") &&
        job.finished_at !== null,
    )
    .map((job) => ({
      queued: Date.parse(job.created_at),
      finished: Date.parse(job.finished_at ?? ""),
    }))
    .sort((a, b) => b.finished - a.finished);
  let start = Math.min(...waiting.map((job) => Date.parse(job.created_at)));
  let done = 0;
  // Latest finish first: a job that finished after the wave began joins it and may move the
  // beginning back; the first one that finished before it ends the wave.
  for (const job of finished) {
    if (!(job.finished >= start)) break;
    done += 1;
    start = Math.min(start, job.queued);
  }
  const total = done + waiting.length;
  return { done, total, percent: Math.floor((done * 100) / total) };
}

export function aiBatchProgressText(progress: AiBatchProgress): string {
  return `AI đã xong ${String(progress.done)}/${String(progress.total)} hồ sơ (${String(progress.percent)}%)`;
}

export function progressText(row: BoardRow, now?: number): string {
  const { document, ai_job: job } = row;
  if (document.upload === "none") return "Chưa có CV";
  if (document.upload === "receiving") return "Đang tải CV lên";
  if (document.upload === "held")
    return "CV đang chờ hoặc không qua kiểm tra an toàn, chưa đọc được";
  const currentProposal =
    hasPendingBoardProposal(row) ||
    (job?.state === "completed" &&
      !aiJobStaleForCv(row) &&
      row.ai_proposal?.source_state !== "replaced" &&
      row.ai_proposal?.source_state !== "unavailable");
  // "pending": no reading under the current parser yet (one may be about to start).
  if (document.extraction === null || document.extraction === "pending")
    return currentProposal ? "Có đề xuất AI · cần đọc lại CV" : "Chờ đọc CV";
  if (document.extraction === "running")
    return currentProposal ? "Có đề xuất AI · đang đọc lại CV" : "Đang đọc CV";
  if (document.extraction === "failed" && currentProposal)
    return "Có đề xuất AI · chưa đọc lại được CV";
  if (document.extraction === "unreadable" || document.extraction === "failed")
    return "Không đọc được CV, cần chấm tay";
  if (!job) {
    // An application of an earlier rubric: the AI read it on that rubric, for scoring.
    const pinned = row.rubric_matches_run ? null : row.pinned_job;
    if (pinned?.state === "running")
      return runningText(
        pinned,
        now,
        "AI đang đọc theo bộ tiêu chí của hồ sơ",
        " (theo bộ tiêu chí của hồ sơ)",
      );
    if (pinned?.state === "queued")
      return "AI đang đọc theo bộ tiêu chí của hồ sơ";
    if (pinned?.state === "completed")
      return "Có đề xuất AI theo bộ tiêu chí của hồ sơ, chưa ước tính theo lượt";
    return "Chưa yêu cầu AI";
  }
  if (job.state === "queued") return "Chờ AI đọc";
  if (job.state === "running") return runningText(job, now, "AI đang đọc");
  if (job.state === "failed")
    return job.error_code === "AI_INTERRUPTED"
      ? "AI bị gián đoạn khi ứng dụng đóng"
      : "AI chưa đọc được hồ sơ này";
  const proposal = row.ai_proposal;
  if (proposal?.source_state === "replaced")
    return "Đề xuất AI theo CV cũ, không ước tính";
  if (proposal?.source_state === "unavailable")
    return "CV AI đã đọc không còn mở được, không ước tính";
  if (proposal && !row.ai_estimate) {
    if (row.ai_partial_estimate || row.ai_coverage) return "AI đã đọc";
    return "Đề xuất AI không dùng được để ước tính";
  }
  return "Có đề xuất AI";
}

// --- Draft rows and their duplicate checks ---------------------------------------

/**
 * The confirm table's rows, kept outside React so a duplicate check started
 * before a render reads and writes the latest rows. A check reads the row's
 * person when it starts; only the newest check of a row may write its result,
 * and only while the row is still waiting for it (an edit makes it stale).
 */
export class DraftRows {
  #rows: readonly DraftRow[] = [];
  #held: string | null = null;
  #frozen = false;
  #checks = new Map<string, number>();
  readonly #listener: (rows: readonly DraftRow[]) => void;

  constructor(listener: (rows: readonly DraftRow[]) => void) {
    this.#listener = listener;
  }

  rows(): readonly DraftRow[] {
    return this.#rows;
  }

  freeze(on: boolean): void {
    if (this.#frozen === on) return;
    this.#frozen = on;
    if (on) return;
    const next = regroup(this.#rows, this.#held);
    if (next !== this.#rows) {
      this.#rows = next;
      this.#listener(this.#rows);
    }
  }

  hold(id: string | null): void {
    if (this.#held === id) return;
    this.#held = id;
    if (this.#frozen) return;
    const next = regroup(this.#rows, this.#held);
    if (next !== this.#rows) {
      this.#rows = next;
      this.#listener(this.#rows);
    }
  }

  update(change: (rows: readonly DraftRow[]) => readonly DraftRow[]): void {
    const changed = change(this.#rows);
    const next = this.#frozen ? changed : regroup(changed, this.#held);
    if (next === this.#rows) return;
    this.#rows = next;
    this.#listener(this.#rows);
  }

  /** Start checks for several rows in one update, avoiding quadratic regrouping. */
  beginChecks(
    ids: readonly string[],
  ): readonly Readonly<{ id: string; person: IntakePerson; token: number }>[] {
    const idSet = new Set(ids);
    const started: { id: string; person: IntakePerson; token: number }[] = [];
    for (const row of this.#rows) {
      if (!idSet.has(row.id) || row.blocked !== null) continue;
      const token = (this.#checks.get(row.id) ?? 0) + 1;
      this.#checks.set(row.id, token);
      started.push({ id: row.id, person: row.person, token });
    }
    if (started.length === 0) return started;
    const startedIds = new Set(started.map((item) => item.id));
    this.update((rows) =>
      rows.map((item) =>
        startedIds.has(item.id)
          ? {
              ...item,
              matches: null,
              choice: "",
              check: "running",
              checkError: null,
            }
          : item,
      ),
    );
    return started;
  }

  /** Whether `token` is still the row's newest check. */
  newest(id: string, token: number): boolean {
    return this.#checks.get(id) === token;
  }

  /** Write a check's result (null: it failed) if it is still the one the row waits for. */
  endCheck(
    id: string,
    token: number,
    matches: readonly Candidate[] | null,
    error: string | null = null,
  ): void {
    if (!this.newest(id, token)) return;
    this.update((rows) =>
      rows.map((item) =>
        item.id === id && item.check === "running"
          ? {
              ...item,
              matches,
              check: matches === null ? "failed" : "done",
              checkError: matches === null ? error : null,
            }
          : item,
      ),
    );
  }
}
