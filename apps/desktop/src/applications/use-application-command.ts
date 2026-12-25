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
  currentApplicationCommand,
  type ApplicationCommand,
} from "./commands";

export type ApplicationRequest =
  | { kind: "create"; positionId: string }
  | { kind: "move"; base: Application; body: ApplicationMove };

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
  const [command, setCommand] = useState<ApplicationCommand | null>(() =>
    currentApplicationCommand(session, candidate),
  );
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
    setFailure(null);
    setFailedCommand(null);
  }, [session, authority, candidate.id, candidate.privacy_epoch]);

  async function observe(operation: ApplicationCommand) {
    const started = current.current;
    if (
      watched.current === operation ||
      !session.isCurrent(operation.ticket) ||
      !started.canWrite ||
      operation.authority !== started.authority ||
      operation.candidateId !== started.candidate.id ||
      operation.scopeId !== started.candidate.scope_id ||
      operation.privacyEpoch !== started.candidate.privacy_epoch
    )
      return;
    watched.current = operation;
    setWorking(true);
    setFailure(null);
    setFailedCommand(null);
    if (operation.completion === null) {
      operation.active = true;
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
      operation.completion = request
        .then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        )
        .finally(() => {
          operation.active = false;
        });
    }
    const result = await operation.completion;
    const finished = current.current;
    const stillWatching = watched.current === operation;
    if (stillWatching) watched.current = null;
    if (
      !alive.current ||
      applicationCommands.current(session) !== operation ||
      !session.isCurrent(operation.ticket) ||
      !finished.canRead ||
      !finished.canWrite ||
      finished.authority !== operation.authority ||
      finished.candidate.id !== operation.candidateId ||
      finished.candidate.scope_id !== operation.scopeId ||
      finished.candidate.privacy_epoch !== operation.privacyEpoch
    ) {
      if (alive.current && stillWatching) setWorking(false);
      return;
    }
    setWorking(false);
    if (result.ok) {
      applicationCommands.complete(session, operation.candidateId, operation);
      setCommand(null);
      setFailure(null);
      setFailedCommand(null);
      finished.onDone(operation, result.value);
      return;
    }
    const error = applicationFailure(result.error);
    if (outcomeUnknown(error.status)) {
      operation.completion = null;
      setCommand(operation);
      setFailure(error);
      setFailedCommand(operation);
    } else {
      applicationCommands.complete(session, operation.candidateId, operation);
      setCommand(null);
      setFailure(error);
      setFailedCommand(operation);
      finished.onFailed(error);
    }
  }

  useEffect(() => {
    const previous = currentApplicationCommand(session, candidate);
    setCommand(previous);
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
  ]);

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
    setCommand(operation);
    void observe(operation);
    return true;
  }

  function retry(): "sent" | "other-candidate" | "none" {
    const previous = currentApplicationCommand(session, candidate);
    if (!previous) {
      setCommand(null);
      return "none";
    }
    setCommand(previous);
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
