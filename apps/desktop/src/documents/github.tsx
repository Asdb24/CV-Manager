import { useEffect, useId, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { useBlindScoring } from "../applications/review/blind-pane";
import { FoldButton } from "../fold-button";
import { deeper, LevelHeading, type HeadingLevel } from "../heading-level";
import type { PdfTarget } from "./client";
import * as api from "./github-client";
import * as gh from "./github-model";

export const LINK_ALERT_CLASS =
  "m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive-soft-fg";
const START = "grid justify-items-start gap-1.5";
const MUTED = "m-0 text-xs text-muted-foreground";
const MUTED_NUM = `${MUTED} tabular-nums`;
const LIST = "m-0 grid list-none gap-2 p-0";
const WRAP = "[overflow-wrap:anywhere]";
const BODY = `m-0 text-foreground ${WRAP}`;
const HEADING = `${BODY} text-sm font-semibold`;

type OpenLink = (url: string) => Promise<void>;
type Summary =
  | { kind: "none" }
  | { kind: "waiting"; state: gh.GithubSummaryState | null }
  | { kind: "done"; items: readonly gh.GithubSummaryItem[] }
  | { kind: "failed"; message: string };
type Phase =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; report: gh.GithubReport; summary: Summary };
export type GithubPanelProps = {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  account: string;
  headingLevel: HeadingLevel;
  openLink: OpenLink;
};
const IDLE: Phase = { kind: "idle" };

const failText = (err: unknown): string =>
  err instanceof api.GithubRequestError ? err.message : gh.TEXT.fetchFailed;

function settleSummary(next: gh.GithubSummaryState): Summary {
  if (next.state === "completed")
    return { kind: "done", items: next.result?.items ?? [] };
  return { kind: "failed", message: next.message ?? gh.TEXT.summaryFailed };
}

function projectRow(p: gh.GithubProject, openLink: OpenLink) {
  const meta = gh.projectMeta(p);
  return (
    <li
      key={p.name}
      className="grid gap-1 rounded-[var(--radius)] border border-border bg-muted/35 p-2.5 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className={HEADING}>{p.name}</strong>
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-label={`${gh.TEXT.open} ${p.name}`}
          onClick={() => {
            void openLink(p.url);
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
    const ahead = gh.queueAheadText(summary.state?.queue_ahead ?? 0);
    const line = gh.TEXT.summaryWaiting + (ahead ? ` ${ahead}` : "");
    return (
      <p role="status" className={MUTED}>
        {line}
      </p>
    );
  }
  if (summary.items.length === 0)
    return <p className={MUTED}>{gh.TEXT.summaryEmpty}</p>;
  return (
    <ul className="m-0 grid list-disc gap-1.5 ps-5 text-sm text-foreground">
      {summary.items.map((item, i) => (
        <li key={`${item.project}-${String(i)}`} className={WRAP}>
          <strong>{item.project}:</strong> {item.text_vi}{" "}
          <span className="text-muted-foreground">“{item.quote}”</span>
        </li>
      ))}
    </ul>
  );
}

/** Staff-triggered public GitHub lookup and local AI summary; memory-only. */
export function GithubPanel(p: GithubPanelProps) {
  const { session, target, documentId, account, headingLevel, openLink } = p;
  const { candidate_id, revision } = target;
  const blindOn = useBlindScoring();
  const scope = blindOn
    ? "blind"
    : `${candidate_id}:${String(revision)}:${documentId}:${account}`;
  const extraId = useId();
  const [phase, setPhase] = useState<Phase>(IDLE);
  const [more, setMore] = useState(false);
  const owner = useRef({ session, scope });
  const fetchAbort = useRef<AbortController | null>(null);
  const same =
    owner.current.session === session && owner.current.scope === scope;
  const active = same ? phase : IDLE;
  const moreOpen = same && more;

  useEffect(() => {
    const stop = () => {
      fetchAbort.current?.abort();
      fetchAbort.current = null;
    };
    owner.current = { session, scope };
    stop();
    setPhase((prev) => (prev.kind === "idle" ? prev : IDLE));
    setMore(false);
    return stop;
  }, [session, scope]);

  const summaryId =
    active.kind === "ready" && active.summary.kind === "waiting"
      ? active.report.summary_id
      : null;

  useEffect(() => {
    if (!summaryId) return;
    const ctrl = new AbortController();
    const doc = { target: { candidate_id, revision }, documentId };
    let timer: number | undefined;
    let attempt = 0;
    const apply = (summary: Summary) => {
      setPhase((cur) => (cur.kind === "ready" ? { ...cur, summary } : cur));
    };
    const later = () => {
      timer = window.setTimeout(() => {
        timer = undefined;
        api.getGithubSummary(session, doc, summaryId, ctrl.signal).then(
          (next) => {
            if (ctrl.signal.aborted) return;
            if (next.state === "queued" || next.state === "running") {
              apply({ kind: "waiting", state: next });
              later();
              return;
            }
            apply(settleSummary(next));
          },
          (err: unknown) => {
            if (ctrl.signal.aborted) return;
            if (err instanceof api.GithubRequestError && err.refused) {
              apply({ kind: "failed", message: err.message });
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
  }, [session, scope, candidate_id, revision, documentId, summaryId]);

  function load() {
    if (blindOn || fetchAbort.current) return;
    const ctrl = new AbortController();
    fetchAbort.current = ctrl;
    setPhase({ kind: "loading" });
    setMore(false);
    const doc = { target: { candidate_id, revision }, documentId };
    api.readCandidateGithub(session, doc, account, ctrl.signal).then(
      (report) => {
        if (ctrl.signal.aborted) return;
        fetchAbort.current = null;
        const summary: Summary = report.summary_id
          ? { kind: "waiting", state: null }
          : { kind: "none" };
        setPhase({ kind: "ready", report, summary });
      },
      (err: unknown) => {
        if (ctrl.signal.aborted) return;
        fetchAbort.current = null;
        setPhase({ kind: "failed", message: failText(err) });
      },
    );
  }

  if (blindOn) return null;

  if (active.kind === "failed")
    return (
      <section className={START} aria-label={gh.TEXT.panel}>
        <div
          role="alert"
          className={`${LINK_ALERT_CLASS} grid justify-items-start gap-2`}
        >
          <p className="m-0">{active.message}</p>
          <Button type="button" variant="outline" size="sm" onClick={load}>
            {gh.TEXT.retry}
          </Button>
        </div>
      </section>
    );
  if (active.kind !== "ready") {
    const loading = active.kind === "loading";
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

  const { profile } = active.report;
  const primary = profile.projects.slice(0, gh.INITIAL_PROJECTS);
  const extra = profile.projects.slice(gh.INITIAL_PROJECTS);
  const showHandle =
    Boolean(profile.display_name) && profile.display_name !== profile.account;

  return (
    <section
      className="grid min-w-0 gap-2.5 rounded-[var(--radius)] border border-border bg-card p-3"
      aria-label={gh.TEXT.panel}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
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
          <p className={MUTED_NUM}>
            <time dateTime={profile.created_at}>
              {gh.createdDateText(profile.created_at)}
            </time>{" "}
            · {gh.publicReposText(profile.public_repositories)}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={load}>
          {gh.TEXT.refetch}
        </Button>
      </header>
      {profile.bio && <p className={`${BODY} text-sm`}>{profile.bio}</p>}
      {profile.languages.length > 0 && (
        <ul
          className="m-0 flex list-none flex-wrap gap-1.5 p-0"
          aria-label="Ngôn ngữ"
        >
          {profile.languages.map((lang) => (
            <li key={lang}>
              <Badge size="sm">{lang}</Badge>
            </li>
          ))}
        </ul>
      )}
      {profile.projects.length === 0 ? (
        <p className={MUTED}>{gh.TEXT.noProjects}</p>
      ) : (
        <ul className={LIST} aria-label="Dự án công khai">
          {primary.map((item) => projectRow(item, openLink))}
        </ul>
      )}
      {extra.length > 0 && (
        <>
          <FoldButton
            open={moreOpen}
            onToggle={() => {
              setMore((open) => !open);
            }}
            controls={extraId}
            className="min-h-9 w-fit py-1 text-xs font-medium"
          >
            {gh.moreProjectsLabel(extra.length, moreOpen)}
          </FoldButton>
          <ul id={extraId} hidden={!moreOpen} className={LIST}>
            {moreOpen && extra.map((item) => projectRow(item, openLink))}
          </ul>
        </>
      )}
      <section
        className="grid gap-1.5 border-t border-border pt-2.5"
        aria-label={gh.TEXT.summaryTitle}
      >
        <LevelHeading level={deeper(headingLevel)} className={HEADING}>
          {gh.TEXT.summaryTitle}
        </LevelHeading>
        {summaryBody(active.summary, active.report.summary_message)}
      </section>
      <p className={MUTED_NUM}>{gh.fetchedNoticeText(profile.fetched_at)}</p>
    </section>
  );
}
