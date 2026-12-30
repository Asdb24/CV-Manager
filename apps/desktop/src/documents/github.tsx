import { useEffect, useId, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { FoldButton } from "../fold-button";
import { deeper, LevelHeading, type HeadingLevel } from "../heading-level";
import type { PdfTarget } from "./client";
import * as api from "./github-client";
import * as gh from "./github-model";

const WRAP = "[overflow-wrap:anywhere]";
export const LINK_ALERT_CLASS = `m-0 min-w-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive-soft-fg ${WRAP}`;
const START = "grid min-w-0 justify-items-start gap-1.5";
const MUTED = `m-0 min-w-0 text-xs text-muted-foreground ${WRAP}`;
const MUTED_NUM = `${MUTED} tabular-nums`;
const LIST = "m-0 grid min-w-0 list-none gap-2 p-0";
const BODY = `m-0 min-w-0 text-foreground ${WRAP}`;
const HEADING = `${BODY} text-sm font-semibold`;

type Summary =
  | { kind: "none" }
  | { kind: "waiting"; ahead: number }
  | { kind: "done"; items: readonly gh.GithubSummaryItem[] }
  | { kind: "failed"; message: string };
type Phase =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "ready";
      report: gh.GithubReport;
      summary: Summary;
      reloading: boolean;
      reloadError: string | null;
    };
export type GithubPanelProps = {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  account: string;
  headingLevel: HeadingLevel;
  openLink: (url: string) => Promise<void>;
};
const IDLE: Phase = { kind: "idle" };

const failText = (err: unknown): string => {
  if (err instanceof api.GithubRequestError) return err.message;
  if (err instanceof DOMException && err.name === "TimeoutError")
    return gh.TEXT.fetchTimeout;
  return gh.TEXT.fetchFailed;
};

const isAccessRefused = (err: unknown): boolean =>
  err instanceof api.GithubRequestError &&
  err.refused &&
  err.code !== "GITHUB_NOT_FOUND";

function settleSummary(next: gh.GithubSummaryState): Summary {
  if (next.state === "completed" && next.result)
    return { kind: "done", items: next.result.items };
  return { kind: "failed", message: next.message ?? gh.TEXT.summaryFailed };
}

function projectRow(p: gh.GithubProject, onOpen: (url: string) => void) {
  const meta = gh.projectMeta(p);
  return (
    <li
      key={p.name}
      className="grid min-w-0 gap-1 rounded-[var(--radius)] border border-border bg-muted/35 p-2.5 text-sm"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <strong className={HEADING}>{p.name}</strong>
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-label={`${gh.TEXT.open} ${p.name}`}
          onClick={() => {
            onOpen(p.url);
          }}
        >
          {gh.TEXT.open}
        </Button>
      </div>
      {p.description && <p className={`${BODY} text-xs`}>{p.description}</p>}
      {meta.length > 0 && <p className={MUTED_NUM}>{meta.join(" · ")}</p>}
    </li>
  );
}

function summaryBody(summary: Summary, message: string | null) {
  if (summary.kind === "none")
    return <p className={MUTED}>{message ?? gh.TEXT.summaryEmpty}</p>;
  if (summary.kind === "failed")
    return (
      <p role="alert" className={LINK_ALERT_CLASS}>
        {summary.message}
      </p>
    );
  if (summary.kind === "waiting") {
    const ahead = gh.queueAheadText(summary.ahead);
    return (
      <p role="status" className={MUTED}>
        {gh.TEXT.summaryWaiting}
        {ahead ? ` ${ahead}` : ""}
      </p>
    );
  }
  if (summary.items.length === 0)
    return <p className={MUTED}>{gh.TEXT.summaryEmpty}</p>;
  return (
    <ul className="m-0 grid min-w-0 list-disc gap-1.5 ps-5 text-sm text-foreground">
      {summary.items.map((item, i) => (
        <li key={`${item.project}-${String(i)}`} className={`min-w-0 ${WRAP}`}>
          <strong>{item.project}:</strong> {item.text_vi}{" "}
          <span className="text-muted-foreground">“{item.quote}”</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Staff-triggered public GitHub lookup and local AI summary; memory-only.
 * Relies on `CvLinksSection` for blind-mode hiding and keyed remounts.
 */
export function GithubPanel({
  session,
  target,
  documentId,
  account,
  headingLevel,
  openLink,
}: GithubPanelProps) {
  const { candidate_id, revision } = target;
  const extraId = useId();
  const [phase, setPhase] = useState<Phase>(IDLE);
  const [more, setMore] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const loading = useRef(false);
  /** Cancels the summary the server is still writing for this card. */
  const cancelSummary = useRef<(() => void) | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelSummary.current?.();
      cancelSummary.current = null;
    };
  }, []);

  const summaryId =
    phase.kind === "ready" && phase.summary.kind === "waiting"
      ? phase.report.summary_id
      : null;

  useEffect(() => {
    if (!summaryId) return;
    const ctrl = new AbortController();
    const doc = { target: { candidate_id, revision }, documentId };
    let timer: number | undefined;
    let attempt = 0;
    let failures = 0;
    const apply = (summary: Summary) => {
      if (summary.kind !== "waiting") cancelSummary.current = null;
      setPhase((cur) =>
        cur.kind === "ready" && cur.report.summary_id === summaryId
          ? { ...cur, summary }
          : cur,
      );
    };
    const later = () => {
      timer = window.setTimeout(() => {
        timer = undefined;
        api.getGithubSummary(session, doc, summaryId, ctrl.signal).then(
          (next) => {
            if (ctrl.signal.aborted) return;
            failures = 0;
            if (next.state === "queued" || next.state === "running") {
              apply({ kind: "waiting", ahead: next.queue_ahead });
              later();
              return;
            }
            apply(settleSummary(next));
          },
          (err: unknown) => {
            if (ctrl.signal.aborted) return;
            if (err instanceof api.GithubRequestError && err.refused) {
              const message =
                err.code !== "GITHUB_SUMMARY_REQUEST_FAILED"
                  ? err.message
                  : gh.TEXT.fetchFailed;
              setPhase((cur) =>
                cur.kind === "ready" && cur.report.summary_id === summaryId
                  ? { kind: "failed", message }
                  : cur,
              );
              return;
            }
            failures += 1;
            if (failures >= gh.MAX_SUMMARY_POLL_ERRORS) {
              cancelSummary.current?.();
              apply({
                kind: "failed",
                message:
                  err instanceof api.GithubRequestError
                    ? err.message
                    : gh.TEXT.summaryFailed,
              });
              return;
            }
            later();
          },
        );
      }, gh.nextSummaryPollMs(attempt++));
    };
    later();
    return () => {
      ctrl.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [session, candidate_id, revision, documentId, summaryId]);

  const refetchLocked =
    phase.kind === "ready" &&
    (phase.reloading || phase.summary.kind === "waiting");

  function load() {
    if (loading.current || refetchLocked) return;
    loading.current = true;
    setOpenError(null);
    setPhase((cur) =>
      cur.kind === "ready"
        ? { ...cur, reloading: true, reloadError: null }
        : { kind: "loading" },
    );
    const doc = { target: { candidate_id, revision }, documentId };
    // Never aborted: a card closed meanwhile learns here which summary to cancel.
    api.readCandidateGithub(session, doc, account).then(
      (report) => {
        const id = report.summary_id;
        const cancel = id
          ? () => void api.cancelGithubSummary(session, doc, id)
          : null;
        if (!mounted.current) {
          cancel?.();
          return;
        }
        loading.current = false;
        cancelSummary.current = cancel;
        setMore(false);
        setOpenError(null);
        const summary: Summary = report.summary_id
          ? { kind: "waiting", ahead: 0 }
          : { kind: "none" };
        setPhase({
          kind: "ready",
          report,
          summary,
          reloading: false,
          reloadError: null,
        });
      },
      (err: unknown) => {
        if (!mounted.current) return;
        loading.current = false;
        const message = failText(err);
        if (isAccessRefused(err)) {
          setOpenError(null);
          setPhase({ kind: "failed", message });
          return;
        }
        setPhase((cur) =>
          cur.kind === "ready"
            ? { ...cur, reloading: false, reloadError: message }
            : { kind: "failed", message },
        );
      },
    );
  }

  async function openProject(url: string): Promise<void> {
    setOpenError(null);
    try {
      await openLink(url);
    } catch {
      if (mounted.current) setOpenError(url);
    }
  }

  if (phase.kind === "failed")
    return (
      <section className={START} aria-label={gh.TEXT.panel}>
        <div
          role="alert"
          className={`${LINK_ALERT_CLASS} grid justify-items-start gap-2`}
        >
          <p className={`m-0 min-w-0 ${WRAP}`}>{phase.message}</p>
          <Button type="button" variant="outline" size="sm" onClick={load}>
            {gh.TEXT.retry}
          </Button>
        </div>
      </section>
    );
  if (phase.kind !== "ready") {
    const loading = phase.kind === "loading";
    return (
      <section className={START} aria-label={gh.TEXT.panel}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={load}
        >
          {gh.TEXT.fetch}
        </Button>
        <p role={loading ? "status" : undefined} className={MUTED}>
          {loading ? gh.TEXT.loading : gh.githubNoticeText(account)}
        </p>
      </section>
    );
  }

  const { profile } = phase.report;
  const primary = profile.projects.slice(0, gh.INITIAL_PROJECTS);
  const extra = profile.projects.slice(gh.INITIAL_PROJECTS);
  const showHandle =
    Boolean(profile.display_name) && profile.display_name !== profile.account;
  const renamed = gh.renamedAccountText(account, profile.account);
  const onOpenProject = (url: string) => {
    void openProject(url);
  };

  return (
    <section
      className="grid min-w-0 gap-2.5 rounded-[var(--radius)] border border-border bg-card p-3"
      aria-label={gh.TEXT.panel}
    >
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 gap-0.5">
          <LevelHeading
            level={headingLevel}
            className={`${BODY} text-sm font-bold`}
          >
            {profile.display_name ?? profile.account}
            {showHandle && (
              <span className="ms-2 text-xs font-normal text-muted-foreground">
                {" "}
                {profile.account}
              </span>
            )}
          </LevelHeading>
          {renamed && <p className={MUTED}>{renamed}</p>}
          <p className={MUTED_NUM}>
            <time dateTime={profile.created_at}>
              {gh.createdDateText(profile.created_at)}
            </time>{" "}
            · {gh.publicReposText(profile.public_repositories)}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={refetchLocked}
          onClick={load}
        >
          {gh.TEXT.refetch}
        </Button>
      </header>
      {phase.reloading && (
        <p role="status" className={MUTED}>
          {gh.TEXT.loading}
        </p>
      )}
      {phase.reloadError && (
        <p role="alert" className={LINK_ALERT_CLASS}>
          {phase.reloadError}
        </p>
      )}
      {profile.bio && <p className={`${BODY} text-sm`}>{profile.bio}</p>}
      {profile.languages.length > 0 && (
        <ul
          className="m-0 flex min-w-0 list-none flex-wrap gap-1.5 p-0"
          aria-label="Ngôn ngữ"
        >
          {profile.languages.map((lang) => (
            <li key={lang} className="min-w-0 max-w-full">
              <Badge size="sm" className={WRAP}>
                {lang}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {openError && (
        <p role="alert" className={LINK_ALERT_CLASS}>
          {gh.TEXT.openFailed}{" "}
          <span className="select-text break-all font-mono">{openError}</span>
        </p>
      )}
      {profile.projects.length === 0 ? (
        <p className={MUTED}>{gh.TEXT.noProjects}</p>
      ) : (
        <ul className={LIST} aria-label="Dự án công khai">
          {primary.map((item) => projectRow(item, onOpenProject))}
        </ul>
      )}
      {extra.length > 0 && (
        <>
          <FoldButton
            open={more}
            onToggle={() => {
              setMore((open) => !open);
            }}
            controls={extraId}
            className="min-h-9 w-fit py-1 text-xs font-medium"
          >
            {gh.moreProjectsLabel(extra.length, more)}
          </FoldButton>
          <ul id={extraId} hidden={!more} className={LIST}>
            {more && extra.map((item) => projectRow(item, onOpenProject))}
          </ul>
        </>
      )}
      <section
        className="grid min-w-0 gap-1.5 border-t border-border pt-2.5"
        aria-label={gh.TEXT.summaryTitle}
      >
        <LevelHeading level={deeper(headingLevel)} className={HEADING}>
          {gh.TEXT.summaryTitle}
        </LevelHeading>
        {summaryBody(phase.summary, phase.report.summary_message)}
      </section>
      <p className={MUTED_NUM}>{gh.fetchedNoticeText(profile.fetched_at)}</p>
    </section>
  );
}
