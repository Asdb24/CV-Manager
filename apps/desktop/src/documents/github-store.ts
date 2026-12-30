// React-free store for CV links and public GitHub lookups per (session, candidate, revision, CV, application).
// Read via `useSyncExternalStore`; memory-only and cancels all running work on dispose.
import type { MemorySessionState } from "@cv/api-client/session";
import { pdfLinks, PdfRequestError, type PdfTarget } from "./client";
import * as api from "./github-client";
import * as gh from "./github-model";
import { LINKS_FAILED, type CvLinksReport } from "./links-model";

export type GithubSummaryPhase =
  | { kind: "none" }
  | { kind: "waiting"; ahead: number }
  | {
      kind: "done";
      items: readonly gh.GithubSummaryItem[];
      matches: readonly gh.GithubCriterionMatch[] | null;
    }
  | { kind: "failed"; message: string };
export type GithubAccountPhase =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "ready";
      report: gh.GithubReport;
      summary: GithubSummaryPhase;
      reloading: boolean;
      reloadError: string | null;
      fetchSeq: number;
    };
export type GithubStoreSnapshot = {
  readonly links:
    | { kind: "idle" }
    | { kind: "loading" }
    | { kind: "ready"; report: CvLinksReport }
    | { kind: "failed"; message: string };
  readonly accounts: Readonly<Record<string, GithubAccountPhase>>;
};
export type GithubStoreScope = {
  readonly target: PdfTarget;
  readonly documentId: string;
  readonly applicationId?: string | null;
};
export type GithubStore = ReturnType<typeof createGithubStore>;

type ReadyPhase = Extract<GithubAccountPhase, { kind: "ready" }>;
type Runner = { summaryId: string | null; stopPoll: (() => void) | null };

const IDLE: GithubAccountPhase = { kind: "idle" };
const INITIAL: GithubStoreSnapshot = { links: { kind: "idle" }, accounts: {} };
let nextFetchSeq = 0;

const failText = (err: unknown): string =>
  err instanceof api.GithubRequestError
    ? err.message
    : err instanceof DOMException && err.name === "TimeoutError"
      ? gh.TEXT.fetchTimeout
      : gh.TEXT.fetchFailed;

const settledSummary = (res: gh.GithubSummaryState): GithubSummaryPhase =>
  res.state === "completed" && res.result
    ? {
        kind: "done",
        items: res.result.items,
        matches: res.result.matches ?? null,
      }
    : { kind: "failed", message: res.message ?? gh.TEXT.summaryFailed };

export function accountPhase(
  snap: GithubStoreSnapshot | null,
  account: string,
): GithubAccountPhase {
  const key = account.toLowerCase();
  if (!snap || !Object.hasOwn(snap.accounts, key)) return IDLE;
  return snap.accounts[key] ?? IDLE;
}

export const isGithubRefetchLocked = (phase: GithubAccountPhase): boolean =>
  phase.kind === "loading" ||
  (phase.kind === "ready" &&
    (phase.reloading || phase.summary.kind === "waiting"));

export function createGithubStore(
  session: MemorySessionState,
  scope: GithubStoreScope,
) {
  const { documentId, applicationId = null } = scope;
  const target: PdfTarget = { ...scope.target };
  const doc: api.GithubDoc = { target, documentId };
  const ticket = session.ticket();
  const listeners = new Set<() => void>();
  const runners = new Map<string, Runner>();
  let snap: GithubStoreSnapshot = INITIAL;
  let linksAbort: AbortController | null = null;
  let generation = 0;
  let disposed = false;

  const isStale = (gen: number, signal?: AbortSignal) =>
    (signal?.aborted ?? false) ||
    disposed ||
    gen !== generation ||
    !session.isCurrent(ticket);
  const cancel = (id: string) => {
    if (session.isCurrent(ticket))
      void api.cancelGithubSummary(session, doc, id);
  };
  const update = (next: GithubStoreSnapshot) => {
    snap = next;
    for (const fn of [...listeners]) fn();
  };
  const setAccount = (key: string, phase: GithubAccountPhase) => {
    update({ ...snap, accounts: { ...snap.accounts, [key]: phase } });
  };
  const stopRunner = (r: Runner, cancelServer: boolean) => {
    r.stopPoll?.();
    r.stopPoll = null;
    if (cancelServer && r.summaryId) cancel(r.summaryId);
    r.summaryId = null;
  };

  async function startLinks(): Promise<void> {
    linksAbort?.abort();
    const ctrl = new AbortController();
    linksAbort = ctrl;
    const gen = generation;
    update({ ...snap, links: { kind: "loading" } });
    try {
      const report = await pdfLinks(session, target, documentId, ctrl.signal);
      if (!isStale(gen, ctrl.signal))
        update({ ...snap, links: { kind: "ready", report } });
    } catch (err: unknown) {
      if (isStale(gen, ctrl.signal)) return;
      const message =
        err instanceof PdfRequestError && err.code !== "PDF_REQUEST_FAILED"
          ? err.message
          : LINKS_FAILED;
      update({ ...snap, links: { kind: "failed", message } });
    } finally {
      if (linksAbort === ctrl) linksAbort = null;
    }
  }

  function pollSummary(key: string, r: Runner, sid: string, gen: number): void {
    const ctrl = new AbortController();
    let timer: number | null = null;
    let attempt = 0;
    let failures = 0;
    r.stopPoll = () => {
      ctrl.abort();
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
    const stale = () => isStale(gen, ctrl.signal);
    const patch = (
      next: (c: ReadyPhase) => GithubAccountPhase,
      stop?: boolean,
    ) => {
      if (stop !== undefined) stopRunner(r, stop);
      const c = accountPhase(snap, key);
      if (c.kind === "ready" && c.report.summary_id === sid) {
        const updated = next(c);
        if (updated !== c) setAccount(key, updated);
      }
    };
    const onPoll = async () => {
      try {
        const res = await api.getGithubSummary(session, doc, sid, ctrl.signal);
        if (stale()) return;
        failures = 0;
        if (res.state === "queued" || res.state === "running") {
          patch((c) =>
            c.summary.kind === "waiting" && c.summary.ahead === res.queue_ahead
              ? c
              : { ...c, summary: { kind: "waiting", ahead: res.queue_ahead } },
          );
          later();
        } else patch((c) => ({ ...c, summary: settledSummary(res) }), false);
      } catch (err: unknown) {
        if (stale()) return;
        const req = err instanceof api.GithubRequestError ? err : null;
        if (req?.refused) {
          const message =
            req.code !== "GITHUB_SUMMARY_REQUEST_FAILED"
              ? req.message
              : gh.TEXT.fetchFailed;
          patch(() => ({ kind: "failed", message }), false);
        } else if (++failures < gh.MAX_SUMMARY_POLL_ERRORS) later();
        else {
          const message = req?.message ?? gh.TEXT.summaryFailed;
          patch((c) => ({ ...c, summary: { kind: "failed", message } }), true);
        }
      }
    };
    const later = () => {
      if (stale()) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (!stale()) void onPoll();
      }, gh.nextSummaryPollMs(attempt++));
    };
    later();
  }

  async function runFetch(account: string): Promise<void> {
    const key = account.toLowerCase();
    const cur = accountPhase(snap, key);
    if (isGithubRefetchLocked(cur)) return;
    const r = runners.get(key) ?? { summaryId: null, stopPoll: null };
    runners.set(key, r);
    const gen = generation;
    setAccount(
      key,
      cur.kind === "ready"
        ? { ...cur, reloading: true, reloadError: null }
        : { kind: "loading" },
    );
    try {
      // Never aborted: a store disposed meanwhile learns here which summary to cancel.
      const report = await api.readCandidateGithub(
        session,
        doc,
        account,
        undefined,
        applicationId,
      );
      const id = report.summary_id;
      if (isStale(gen)) {
        if (id) cancel(id);
        return;
      }
      stopRunner(r, true);
      r.summaryId = id;
      setAccount(key, {
        kind: "ready",
        report,
        summary: id ? { kind: "waiting", ahead: 0 } : { kind: "none" },
        reloading: false,
        reloadError: null,
        fetchSeq: ++nextFetchSeq,
      });
      if (id) pollSummary(key, r, id, gen);
    } catch (err: unknown) {
      if (isStale(gen)) return;
      const message = failText(err);
      const refused =
        err instanceof api.GithubRequestError &&
        err.refused &&
        err.code !== "GITHUB_NOT_FOUND";
      const latest = accountPhase(snap, key);
      if (refused) stopRunner(r, false);
      setAccount(
        key,
        !refused && latest.kind === "ready"
          ? { ...latest, reloading: false, reloadError: message }
          : { kind: "failed", message },
      );
    }
  }

  return {
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getSnapshot: () => snap,
    activate: () => {
      disposed = false;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      generation += 1;
      linksAbort?.abort();
      linksAbort = null;
      for (const r of runners.values()) stopRunner(r, true);
      runners.clear();
      if (snap !== INITIAL) update(INITIAL);
    },
    loadLinks: (force = false) => {
      if (
        !disposed &&
        session.isCurrent(ticket) &&
        (force || snap.links.kind === "idle")
      )
        void startLinks();
    },
    fetch: (account: string) => {
      if (!disposed && session.isCurrent(ticket)) void runFetch(account);
    },
  };
}
