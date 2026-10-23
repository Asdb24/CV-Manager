import type {
  Company,
  CompanyCommand,
  CompanyCreate,
} from "@cv/api-client/company";
import type { MemorySessionState, SessionTicket } from "@cv/api-client/session";
import type { CompanyDraft } from "./form";

export type PendingCompanyCommand = {
  kind: "create" | "edit" | "archive";
  id: string | null;
  body: CompanyCreate;
  revision: number | null;
  key: string;
  base: Company | null;
  draft: CompanyDraft;
  ticket: SessionTicket;
  active: boolean;
  completion: Promise<
    { ok: true; value: CompanyCommand } | { ok: false; error: unknown }
  > | null;
};

// One unresolved command per purpose, bound to the exact in-memory realm/session.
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
      for (const [purpose, command] of captured)
        if (!session.isCurrent(command.ticket)) captured.delete(purpose);
    });
  }
  for (const [purpose, command] of store)
    if (!session.isCurrent(command.ticket)) store.delete(purpose);
  return store;
}
