import type {
  Company,
  CompanyCommand,
  CompanyCreate,
  CompanyRepository,
  CompanyRestore,
  CompanyRestoreCommand,
} from "@cv/api-client/company";
import type { MemorySessionState, SessionTicket } from "@cv/api-client/session";
import { describeRestore } from "../restore-summary";
import type { CompanyDraft } from "./form";
import { staffAuthorityKey } from "@cv/api-client/company";

export type PendingCompanyCommand = {
  kind: "create" | "edit" | "archive" | "restore";
  id: string | null;
  body: CompanyCreate;
  revision: number | null;
  guard: CompanyRestore | null;
  key: string;
  scope: string;
  target: string;
  base: Company | null;
  draft: CompanyDraft;
  ticket: SessionTicket;
  active: boolean;
  completion: Promise<
    | { ok: true; value: CompanyCommand | CompanyRestoreCommand }
    | { ok: false; error: unknown }
  > | null;
};

// Unresolved commands retain their record/create target and exact authority.
// Closing or unmounting a form cannot create a second operation key. Nothing is persisted.
const stores = new WeakMap<
  MemorySessionState,
  Map<string, PendingCompanyCommand>
>();
export function companyCommands(session: MemorySessionState) {
  let store = stores.get(session);
  if (!store) {
    store = new Map<string, PendingCompanyCommand>();
    stores.set(session, store);
    const captured = store;
    session.subscribe(() => {
      for (const [target, command] of captured)
        if (
          !session.isCurrent(command.ticket) ||
          command.scope !== staffAuthorityKey(session)
        )
          captured.delete(target);
    });
  }
  for (const [target, command] of store)
    if (
      !session.isCurrent(command.ticket) ||
      command.scope !== staffAuthorityKey(session)
    )
      store.delete(target);
  return store;
}

export function pendingCompanyCommand(
  session: MemorySessionState,
): PendingCompanyCommand | undefined {
  return companyCommands(session).values().next().value;
}

export function newCompanyCommand(
  session: MemorySessionState,
  kind: PendingCompanyCommand["kind"],
  base: Company | null,
  draft: CompanyDraft,
): PendingCompanyCommand {
  const scope = staffAuthorityKey(session);
  if (!scope) throw new Error("SESSION_REQUIRED");
  const key = crypto.randomUUID();
  return {
    kind,
    id: base?.id ?? null,
    revision: base?.revision ?? null,
    guard: base ? { expected_revision: base.revision } : null,
    key,
    scope,
    target: base?.id ?? key,
    base,
    draft: structuredClone(draft),
    ticket: session.ticket(),
    active: false,
    completion: null,
    body: {
      name: draft.name,
      office_location: draft.office_location.trim()
        ? draft.office_location
        : null,
      contact_email: draft.contact_email.trim() ? draft.contact_email : null,
      contact_phone: draft.contact_phone.trim() ? draft.contact_phone : null,
      recruiter_owner_id: draft.recruiter_owner_id || null,
    },
  };
}

async function executeCompanyCommand(
  repository: CompanyRepository,
  operation: PendingCompanyCommand,
  signal: AbortSignal,
): Promise<CompanyCommand | CompanyRestoreCommand> {
  if (operation.kind === "create")
    return repository.create(operation.body, operation.key, signal);
  if (!operation.id || operation.revision === null || !operation.guard)
    throw new Error("REVISION_REQUIRED");
  if (operation.kind === "restore")
    return repository.restore(
      operation.id,
      operation.guard,
      operation.key,
      signal,
    );
  if (operation.kind === "archive")
    return repository.archive(
      operation.id,
      operation.guard,
      operation.key,
      signal,
    );
  return repository.update(
    operation.id,
    { ...operation.body, expected_revision: operation.revision },
    operation.key,
    signal,
  );
}

export function startCompanyCommand(
  repository: CompanyRepository,
  operation: PendingCompanyCommand,
): NonNullable<PendingCompanyCommand["completion"]> {
  if (!operation.completion) {
    operation.active = true;
    // The session transport still bounds time and cancels on logout. Form
    // disposal must not abort a command whose server outcome may be committed.
    const signal = new AbortController().signal;
    operation.completion = executeCompanyCommand(
      repository,
      operation,
      signal,
    ).then(
      (value) => {
        operation.active = false;
        return { ok: true as const, value };
      },
      (error: unknown) => {
        operation.active = false;
        return { ok: false as const, error };
      },
    );
  }
  return operation.completion;
}

export function describeCompanySuccess(
  result: CompanyCommand | CompanyRestoreCommand,
  kind: PendingCompanyCommand["kind"],
): string {
  if ("restore" in result)
    return describeRestore(result.restore, result.company.archived_at !== null);
  if (kind === "create") return "Đã tạo công ty.";
  if (kind === "archive") return "Đã lưu trữ công ty.";
  return "Đã cập nhật công ty.";
}
