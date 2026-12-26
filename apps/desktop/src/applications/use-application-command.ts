import { useCallback, useEffect, useRef, useState } from "react";
import {
  applicationFailure,
  type Application,
  type ApplicationMove,
  type ApplicationRepository,
  type ApplicationRequestError,
  type ApplicationResult,
} from "@cv/api-client/application";
import { staffAuthorityKey } from "@cv/api-client/company";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import type { Candidate } from "../candidates/client";
import {
  applicationCommands,
  commandValidForCandidate,
  currentApplicationCommand,
  notifyApplicationCommands,
  peekApplicationCommand,
  recordSettledApplicationCommand,
  subscribeApplicationCommands,
  takeSettledApplicationCommand,
  type ApplicationCommand,
  type ApplicationCommandCompletion,
} from "./commands";

export type ApplicationRequest =
  | { kind: "create"; positionId: string }
  | { kind: "move"; base: Application; body: ApplicationMove };

function matchesTarget(
  session: MemorySessionState,
  operation: ApplicationCommand,
  state: { authority: string | null; candidate: Candidate },
): boolean {
  return (
    session.isCurrent(operation.ticket) &&
    state.authority === operation.authority &&
    state.candidate.id === operation.candidateId &&
    state.candidate.scope_id === operation.scopeId &&
    state.candidate.privacy_epoch === operation.privacyEpoch &&
    state.candidate.consent_status === "active" &&
    state.candidate.archived_at === null
  );
}

/**
 * Checks whether an idle unresolved command belonging to another candidate still
 * points to an existing, active candidate in the same scope; clears it otherwise.
 */
async function verifyForeignCommand(
  session: MemorySessionState,
  operation: ApplicationCommand,
  signal: AbortSignal,
): Promise<void> {
  try {
    const result = await session
      .client()
      .GET("/staff/v1/candidates/{candidate_id}", {
        params: { path: { candidate_id: operation.candidateId } },
        signal,
      });
    if (
      signal.aborted ||
      !session.isCurrent(operation.ticket) ||
      applicationCommands.current(session) !== operation ||
      operation.active ||
      operation.completion !== null
    ) {
      return;
    }
    const status = result.response.status;
    const gone =
      (status === 404 && result.error?.code === "CANDIDATE_NOT_FOUND") ||
      status === 403 ||
      (result.response.ok &&
        result.data !== undefined &&
        !commandValidForCandidate(operation, result.data));
    if (gone) {
      applicationCommands.complete(session, operation.candidateId, operation);
      notifyApplicationCommands(session);
    }
  } catch {
    // Keep the unresolved command intact on transient network or abort errors.
  }
}

/**
 * Shared command runner for creating an application or moving its stage.
 * Keeps `applicationCommands` and `currentApplicationCommand` as the single
 * source of truth so an in-flight or uncertain command survives navigation
 * between the candidate profile and the review screen.
 */
export function useApplicationCommand(options: {
  session: MemorySessionState;
  repository: ApplicationRepository;
  candidate: Candidate;
  canRead: boolean;
  canWrite: boolean;
  selection: string | null;
  onDone: (operation: ApplicationCommand, result: ApplicationResult) => void;
  onFailed: (error: ApplicationRequestError) => void;
}): {
  command: ApplicationCommand | null;
  working: boolean;
  failure: ApplicationRequestError | null;
  failedCommand: ApplicationCommand | null;
  begin: (request: ApplicationRequest) => boolean;
  retry: () => "sent" | "other-candidate" | "none";
  clearFailure: () => void;
} {
  const {
    session,
    repository,
    candidate,
    canRead,
    canWrite,
    selection,
    onDone,
    onFailed,
  } = options;
  const authority = staffAuthorityKey(session);
  const [snapshot, setSnapshot] = useState<{
    command: ApplicationCommand | null;
    active: boolean;
  }>(() => {
    const existing = peekApplicationCommand(session, candidate);
    return { command: existing, active: existing?.active ?? false };
  });
  const command = snapshot.command;
  const syncCommand = useCallback((next: ApplicationCommand | null) => {
    const active = next?.active ?? false;
    setSnapshot((previous) =>
      previous.command === next && previous.active === active
        ? previous
        : { command: next, active },
    );
  }, []);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApplicationRequestError | null>(null);
  const [failedCommand, setFailedCommand] = useState<ApplicationCommand | null>(
    null,
  );
  const watched = useRef<ApplicationCommand | null>(null);
  const alive = useRef(true);
  const current = useRef({
    authority,
    canRead,
    canWrite,
    candidate,
    repository,
    onDone,
    onFailed,
  });
  current.current = {
    authority,
    canRead,
    canWrite,
    candidate,
    repository,
    onDone,
    onFailed,
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // An unresolved write may have committed. Its exact key/body stay in memory.
    };
  }, []);

  useEffect(() => {
    return subscribeApplicationCommands(session, () => {
      const next = peekApplicationCommand(session, current.current.candidate);
      if (watched.current !== null && !watched.current.active) {
        // The watched command just settled; observe() delivers the outcome and
        // clears command/working/failure together in one update.
        return;
      }
      syncCommand(next);
      if (watched.current !== null && next !== watched.current) {
        setWorking(false);
      }
    });
  }, [session, syncCommand]);

  useEffect(() => {
    setFailure(null);
    setFailedCommand(null);
  }, [session, authority, candidate.id, candidate.privacy_epoch]);

  const deliver = useCallback(
    (operation: ApplicationCommand, result: ApplicationCommandCompletion) => {
      const finished = current.current;
      setWorking(false);
      if (result.ok) {
        syncCommand(null);
        setFailure(null);
        setFailedCommand(null);
        finished.onDone(operation, result.value);
        return;
      }
      const error = applicationFailure(result.error);
      if (outcomeUnknown(error.status)) {
        syncCommand(operation);
        setFailure(error);
        setFailedCommand(operation);
      } else {
        syncCommand(null);
        setFailure(error);
        setFailedCommand(operation);
        finished.onFailed(error);
      }
    },
    [syncCommand],
  );

  async function observe(operation: ApplicationCommand) {
    const started = current.current;
    if (
      watched.current === operation ||
      !started.canWrite ||
      !matchesTarget(session, operation, started)
    )
      return;
    watched.current = operation;
    setWorking(true);
    setFailure(null);
    setFailedCommand(null);
    if (operation.completion === null) {
      operation.active = true;
      syncCommand(operation);
      notifyApplicationCommands(session);
      const signal = new AbortController().signal;
      const request =
        operation.kind === "create"
          ? started.repository.create(operation.body, operation.key, signal)
          : started.repository.move(
              operation.id,
              operation.body,
              operation.key,
              signal,
            );
      operation.completion = request.then(
        (value) => {
          operation.active = false;
          const settled =
            applicationCommands.current(session) === operation &&
            session.isCurrent(operation.ticket);
          const result = { ok: true as const, value, settled };
          if (settled) {
            recordSettledApplicationCommand(session, operation, result);
            applicationCommands.complete(
              session,
              operation.candidateId,
              operation,
            );
            notifyApplicationCommands(session);
          }
          return result;
        },
        (error: unknown) => {
          operation.active = false;
          const settled =
            applicationCommands.current(session) === operation &&
            session.isCurrent(operation.ticket);
          const result = { ok: false as const, error, settled };
          if (settled) {
            const observed = applicationFailure(error);
            if (outcomeUnknown(observed.status)) {
              operation.completion = null;
            } else {
              recordSettledApplicationCommand(session, operation, result);
              applicationCommands.complete(
                session,
                operation.candidateId,
                operation,
              );
            }
            notifyApplicationCommands(session);
          }
          return result;
        },
      );
    }
    const result = await operation.completion;
    const finished = current.current;
    const stillWatching = watched.current === operation;
    if (stillWatching) watched.current = null;
    if (
      !alive.current ||
      !result.settled ||
      !matchesTarget(session, operation, finished)
    ) {
      if (alive.current && stillWatching) {
        setWorking(false);
        syncCommand(peekApplicationCommand(session, finished.candidate));
      }
      return;
    }
    if (!finished.canRead || !finished.canWrite) {
      if (stillWatching) {
        setWorking(false);
        syncCommand(peekApplicationCommand(session, finished.candidate));
      }
      return;
    }
    if (result.ok || !outcomeUnknown(applicationFailure(result.error).status)) {
      const taken = takeSettledApplicationCommand(
        session,
        finished.candidate,
        operation,
      );
      if (!taken) {
        if (stillWatching) {
          setWorking(false);
          syncCommand(peekApplicationCommand(session, finished.candidate));
        }
        return;
      }
    }
    deliver(operation, result);
  }

  useEffect(() => {
    const previous = currentApplicationCommand(session, candidate);
    if (canRead && canWrite) {
      const settled = takeSettledApplicationCommand(session, candidate);
      if (settled) {
        deliver(settled.operation, settled.result);
        return;
      }
    }
    syncCommand(previous);
    if (
      canRead &&
      canWrite &&
      previous?.candidateId === candidate.id &&
      previous.completion
    ) {
      if (watched.current === previous) setWorking(true);
      else void observe(previous);
      return;
    }
    setWorking(false);
  }, [
    session,
    authority,
    canRead,
    canWrite,
    candidate.id,
    candidate.scope_id,
    candidate.privacy_epoch,
    candidate.consent_status,
    candidate.archived_at,
    syncCommand,
    deliver,
  ]);

  useEffect(() => {
    if (
      !canRead ||
      !canWrite ||
      !command ||
      command.candidateId === candidate.id ||
      command.active ||
      command.completion !== null
    )
      return;
    const controller = new AbortController();
    void verifyForeignCommand(session, command, controller.signal);
    return () => {
      controller.abort();
    };
  }, [session, canRead, canWrite, candidate.id, command, snapshot.active]);

  function begin(request: ApplicationRequest): boolean {
    if (
      !canWrite ||
      !authority ||
      currentApplicationCommand(session, candidate)
    )
      return false;
    const common = {
      key: crypto.randomUUID(),
      authority,
      ticket: session.ticket(),
      candidateId: candidate.id,
      scopeId: candidate.scope_id,
      privacyEpoch: candidate.privacy_epoch,
      selectionAtStart: selection,
      active: false,
      completion: null,
    };
    const operation: ApplicationCommand =
      request.kind === "create"
        ? {
            ...common,
            kind: "create",
            body: {
              candidate_id: candidate.id,
              position_id: request.positionId,
            },
          }
        : {
            ...common,
            kind: "move",
            id: request.base.id,
            base: request.base,
            body: request.body,
          };
    if (!applicationCommands.begin(session, candidate.id, operation))
      return false;
    syncCommand(operation);
    notifyApplicationCommands(session);
    void observe(operation);
    return true;
  }

  function retry(): "sent" | "other-candidate" | "none" {
    const previous = currentApplicationCommand(session, candidate);
    if (!previous) {
      syncCommand(null);
      return "none";
    }
    syncCommand(previous);
    if (previous.candidateId !== candidate.id) return "other-candidate";
    void observe(previous);
    return "sent";
  }

  const clearFailure = useCallback(() => {
    setFailure(null);
    setFailedCommand(null);
  }, []);

  return {
    command,
    working,
    failure,
    failedCommand,
    begin,
    retry,
    clearFailure,
  };
}
