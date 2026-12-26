import type {
  Application,
  ApplicationCreate,
  ApplicationMove,
  ApplicationResult,
  ApplicationStage,
} from "@cv/api-client/application";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState, SessionTicket } from "@cv/api-client/session";
import type { Candidate } from "../candidates/client";
import { CandidateCommandVault } from "../candidates/lifecycle";

export const stageLabels: Record<ApplicationStage, string> = {
  received: "Đã nhận",
  evaluating: "Đang đánh giá",
  interview: "Phỏng vấn",
  hired: "Đã tuyển",
  not_continuing: "Không tiếp tục",
};

/** Presentation of the canonical transition table; the server decides authority. */
export function stageChoices(
  stage: ApplicationStage,
  role: string,
): ApplicationStage[] {
  switch (stage) {
    case "received":
      return ["evaluating", "not_continuing"];
    case "evaluating":
      return ["interview", "received", "not_continuing"];
    case "interview":
      return ["hired", "evaluating", "not_continuing"];
    case "hired":
    case "not_continuing":
      return role === "admin" ? ["received"] : [];
  }
}

export function stageReasonRequired(
  from: ApplicationStage,
  to: ApplicationStage,
): boolean {
  return (
    ((from === "hired" || from === "not_continuing") && to === "received") ||
    (from === "evaluating" && to === "received") ||
    (from === "interview" && to === "evaluating")
  );
}

export type ApplicationCommandCompletion =
  | { ok: true; value: ApplicationResult; settled: boolean }
  | { ok: false; error: unknown; settled: boolean };

export type ApplicationCommand = {
  key: string;
  authority: string;
  ticket: SessionTicket;
  candidateId: string;
  scopeId: string;
  privacyEpoch: string;
  selectionAtStart: string | null;
  active: boolean;
  completion: Promise<ApplicationCommandCompletion> | null;
} & (
  | { kind: "create"; body: ApplicationCreate }
  | { kind: "move"; id: string; base: Application; body: ApplicationMove }
);

export type SettledApplicationCommand = {
  operation: ApplicationCommand;
  result: ApplicationCommandCompletion;
};

type CandidateScope = Pick<
  Candidate,
  "id" | "scope_id" | "privacy_epoch" | "consent_status" | "archived_at"
>;

const settledSubscribed = new WeakSet<MemorySessionState>();
const settledCommands = new WeakMap<
  MemorySessionState,
  { scope: string; settled: SettledApplicationCommand }
>();

function activeSettled(
  session: MemorySessionState,
): SettledApplicationCommand | null {
  const scope = staffAuthorityKey(session);
  const entry = settledCommands.get(session);
  if (!scope || !entry) {
    settledCommands.delete(session);
    return null;
  }
  if (
    entry.scope !== scope ||
    entry.settled.operation.authority !== scope ||
    !session.isCurrent(entry.settled.operation.ticket)
  ) {
    settledCommands.delete(session);
    return null;
  }
  return entry.settled;
}

class CommandVault extends CandidateCommandVault<ApplicationCommand> {
  begin(
    session: MemorySessionState,
    target: string,
    command: ApplicationCommand,
  ): boolean {
    const started = super.begin(session, target, command);
    if (started) settledCommands.delete(session);
    return started;
  }

  purge(session: MemorySessionState): void {
    settledCommands.delete(session);
    super.purge(session);
  }
}

export const applicationCommands = new CommandVault();

const commandListeners = new WeakMap<MemorySessionState, Set<() => void>>();

/** Subscribes a mounted view to command vault changes for this session. */
export function subscribeApplicationCommands(
  session: MemorySessionState,
  listener: () => void,
): () => void {
  const existing = commandListeners.get(session);
  const set = existing ?? new Set<() => void>();
  if (!existing) commandListeners.set(session, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) commandListeners.delete(session);
  };
}

/** Notifies mounted views after a command begins, updates, completes, or is purged. */
export function notifyApplicationCommands(session: MemorySessionState): void {
  const set = commandListeners.get(session);
  if (!set) return;
  for (const listener of [...set]) listener();
}

/** Records a settled command outcome for one-time delivery once a view can receive it. */
export function recordSettledApplicationCommand(
  session: MemorySessionState,
  operation: ApplicationCommand,
  result: ApplicationCommandCompletion,
): void {
  const scope = staffAuthorityKey(session);
  if (
    !scope ||
    operation.authority !== scope ||
    !session.isCurrent(operation.ticket)
  ) {
    settledCommands.delete(session);
    return;
  }
  settledCommands.set(session, { scope, settled: { operation, result } });
  if (!settledSubscribed.has(session)) {
    settledSubscribed.add(session);
    session.subscribe(() => {
      const current = settledCommands.get(session);
      if (
        current &&
        (current.scope !== staffAuthorityKey(session) ||
          !session.isCurrent(current.settled.operation.ticket))
      ) {
        settledCommands.delete(session);
      }
    });
  }
}

export function commandValidForCandidate(
  command: ApplicationCommand,
  candidate: CandidateScope,
): boolean {
  return (
    command.candidateId !== candidate.id ||
    (command.scopeId === candidate.scope_id &&
      command.privacyEpoch === candidate.privacy_epoch &&
      candidate.consent_status === "active" &&
      candidate.archived_at === null)
  );
}

/** Consumes a settled command outcome once for its matching active candidate scope. */
export function takeSettledApplicationCommand(
  session: MemorySessionState,
  candidate: CandidateScope,
  expectedOperation?: ApplicationCommand,
): SettledApplicationCommand | null {
  const settled = activeSettled(session);
  if (!settled) return null;
  const { operation } = settled;
  if (operation.candidateId !== candidate.id) return null;
  if (!commandValidForCandidate(operation, candidate)) {
    settledCommands.delete(session);
    return null;
  }
  if (expectedOperation !== undefined && operation !== expectedOperation) {
    return null;
  }
  settledCommands.delete(session);
  return settled;
}

/** Removes any stored command or undelivered outcome owned by an unavailable candidate or application. */
export function clearApplicationCommandFor(
  session: MemorySessionState,
  target: { candidateId?: string; applicationId?: string },
): void {
  const matches = (command: ApplicationCommand) =>
    (target.candidateId !== undefined &&
      command.candidateId === target.candidateId) ||
    (target.applicationId !== undefined &&
      command.kind === "move" &&
      command.id === target.applicationId);
  const settled = activeSettled(session);
  if (settled && matches(settled.operation)) {
    settledCommands.delete(session);
  }
  const command = applicationCommands.current(session);
  if (command && matches(command)) {
    if (applicationCommands.complete(session, command.candidateId, command)) {
      notifyApplicationCommands(session);
    }
  }
}

/** Reads the active command without mutating or notifying subscribers during render. */
export function peekApplicationCommand(
  session: MemorySessionState,
  candidate: Candidate,
): ApplicationCommand | null {
  const command = applicationCommands.current(session);
  return command && commandValidForCandidate(command, candidate)
    ? command
    : null;
}

/** A new privacy scope never inherits an unresolved command or its private data. */
export function currentApplicationCommand(
  session: MemorySessionState,
  candidate: Candidate,
): ApplicationCommand | null {
  const settled = activeSettled(session);
  if (settled && !commandValidForCandidate(settled.operation, candidate)) {
    settledCommands.delete(session);
  }
  const command = applicationCommands.activate(session);
  if (command && !commandValidForCandidate(command, candidate)) {
    applicationCommands.purge(session);
    notifyApplicationCommands(session);
    return null;
  }
  return command;
}
