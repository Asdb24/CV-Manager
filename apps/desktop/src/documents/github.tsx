import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { FoldButton } from "../fold-button";
import { deeper, LevelHeading, type HeadingLevel } from "../heading-level";
import type { PdfTarget } from "./client";
import * as gh from "./github-model";
import * as gs from "./github-store";

const WRAP = "[overflow-wrap:anywhere]";
export const LINK_ALERT_CLASS = `m-0 min-w-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive-soft-fg ${WRAP}`;
const START = "grid min-w-0 justify-items-start gap-1.5";
export const MUTED_TEXT = `m-0 min-w-0 text-xs text-muted-foreground ${WRAP}`;
export const MUTED_NUM_TEXT = `${MUTED_TEXT} tabular-nums`;
const LIST = "m-0 grid min-w-0 list-none gap-2 p-0";
const BODY = `m-0 min-w-0 text-foreground ${WRAP}`;
const HEADING = `${BODY} text-sm font-semibold`;
const NOOP = () => () => {};
const NULL_SNAP = (): gs.GithubStoreSnapshot | null => null;

export function useSessionKey(session: MemorySessionState): string | null {
  const subscribe = useCallback(
    (cb: () => void) => session.subscribe(cb),
    [session],
  );
  const read = () => session.identity()?.session_id ?? null;
  return useSyncExternalStore(subscribe, read, read);
}

/** Creates and disposes one `GithubStore` per (session, candidate, revision, CV, application). */
export function useOwnedGithubStore(
  session: MemorySessionState,
  scope: gs.GithubStoreScope | null,
  autoLoadLinks: boolean,
): gs.GithubStore | null {
  const sessionKey = useSessionKey(session);
  const dep = scope
    ? `${scope.target.candidate_id}\0${String(scope.target.revision)}\0${scope.documentId}\0${scope.applicationId ?? "\x01"}`
    : null;
  const store = useMemo(
    () =>
      scope && sessionKey !== null
        ? gs.createGithubStore(session, scope)
        : null,
    [session, sessionKey, dep],
  );
  useEffect(() => {
    if (!store) return;
    store.activate();
    return () => {
      store.dispose();
    };
  }, [store]);
  useEffect(() => {
    if (store && autoLoadLinks) store.loadLinks();
  }, [store, autoLoadLinks]);
  return store;
}

export const useGithubSnapshot = (
  store: gs.GithubStore | null,
): gs.GithubStoreSnapshot | null =>
  useSyncExternalStore(
    store ? store.subscribe : NOOP,
    store ? store.getSnapshot : NULL_SNAP,
    store ? store.getSnapshot : NULL_SNAP,
  );

export function useLinkOpener(
  key: unknown,
  open: (url: string) => Promise<void>,
) {
  const [err, setErr] = useState<{ key: unknown; url: string } | null>(null);
  const st = useRef({ live: true, seq: 0, key });
  st.current.key = key;
  useEffect(() => {
    st.current.live = true;
    return () => {
      st.current.live = false;
    };
  }, []);
  return {
    errorUrl: key !== null && err !== null && err.key === key ? err.url : null,
    clear: () => {
      st.current.seq += 1;
      setErr(null);
    },
    openUrl: (url: string) => {
      const req = ++st.current.seq;
      setErr(null);
      void Promise.resolve()
        .then(() => open(url))
        .catch(() => {
          const s = st.current;
          if (s.live && s.seq === req && s.key === key && key !== null)
            setErr({ key, url });
        });
    },
  };
}

export const OpenErrorAlert = ({ url }: { url: string | null }) =>
  url ? (
    <p role="alert" className={LINK_ALERT_CLASS}>
      {gh.TEXT.openFailed}{" "}
      <span className="select-text break-all font-mono">{url}</span>
    </p>
  ) : null;

export function GithubSourceItem({
  name,
  url,
  onOpen,
  compact,
  children,
}: {
  name: string;
  url: string;
  onOpen: (url: string) => void;
  compact?: boolean;
  children: ReactNode;
}) {
  const box = compact
    ? "bg-card px-2.5 py-2 text-xs"
    : "bg-muted/35 p-2.5 text-sm";
  return (
    <li
      className={`grid min-w-0 gap-1 rounded-[var(--radius)] border border-border ${box}`}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <strong className={compact ? `${BODY} font-semibold` : HEADING}>
          {name}
        </strong>
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-label={`${gh.TEXT.open} ${name}`}
          onClick={() => {
            onOpen(url);
          }}
        >
          {gh.TEXT.open}
        </Button>
      </div>
      {children}
    </li>
  );
}

type PendingPhase = Exclude<gs.GithubAccountPhase, { kind: "ready" }>;

export function GithubPendingCard({
  phase,
  account,
  label,
  title,
  className = START,
  onFetch,
}: {
  phase: PendingPhase;
  account: string;
  label: string;
  title?: string | undefined;
  className?: string;
  onFetch: () => void;
}) {
  const loading = phase.kind === "loading";
  return (
    <section className={className} aria-label={label}>
      {title && (
        <span className={`${BODY} text-xs font-semibold`}>{title}</span>
      )}
      {phase.kind === "failed" ? (
        <div
          role="alert"
          className={`${LINK_ALERT_CLASS} grid w-full justify-items-start gap-2`}
        >
          <p className={`m-0 min-w-0 ${WRAP}`}>{phase.message}</p>
          <Button type="button" variant="outline" size="sm" onClick={onFetch}>
            {gh.TEXT.retry}
          </Button>
        </div>
      ) : (
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={onFetch}
          >
            {gh.TEXT.fetch}
          </Button>
          <p role={loading ? "status" : undefined} className={MUTED_TEXT}>
            {loading ? gh.TEXT.loading : gh.githubNoticeText(account)}
          </p>
        </>
      )}
    </section>
  );
}

export type GithubPanelProps = {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  account: string;
  headingLevel: HeadingLevel;
  openLink: (url: string) => Promise<void>;
  store?: gs.GithubStore;
};

const projectRow = (p: gh.GithubProject, onOpen: (url: string) => void) => {
  const meta = gh.projectMeta(p);
  return (
    <GithubSourceItem key={p.name} name={p.name} url={p.url} onOpen={onOpen}>
      {p.description && <p className={`${BODY} text-xs`}>{p.description}</p>}
      {meta.length > 0 && <p className={MUTED_NUM_TEXT}>{meta.join(" · ")}</p>}
    </GithubSourceItem>
  );
};

const contributionsBody = (
  contributions: gh.GithubProfile["contributions"],
  onOpen: (url: string) => void,
) =>
  !contributions ||
  (contributions.repositories.length === 0 && contributions.partial) ? (
    <p className={MUTED_TEXT}>{gh.TEXT.contributionsUnavailable}</p>
  ) : contributions.repositories.length === 0 ? (
    <p className={MUTED_TEXT}>{gh.TEXT.contributionsEmpty}</p>
  ) : (
    <ul className={LIST} aria-label={gh.TEXT.contributionsTitle}>
      {contributions.repositories.map((c) => (
        <GithubSourceItem
          key={c.repository}
          name={c.repository}
          url={c.url}
          onOpen={onOpen}
        >
          <p className={`${MUTED_NUM_TEXT} first-letter:uppercase`}>
            {gh.contributionCountText(
              c.merged_pull_requests,
              contributions.partial,
            )}
          </p>
          {c.titles.length > 0 && (
            <ul className="m-0 grid min-w-0 list-disc gap-0.5 ps-4 text-xs text-foreground">
              {c.titles.map((title, i) => (
                <li key={i} className={`min-w-0 ${WRAP}`}>
                  {title}
                </li>
              ))}
            </ul>
          )}
        </GithubSourceItem>
      ))}
    </ul>
  );

function summaryBody(summary: gs.GithubSummaryPhase, message: string | null) {
  if (summary.kind === "none")
    return <p className={MUTED_TEXT}>{message ?? gh.TEXT.summaryEmpty}</p>;
  if (summary.kind === "failed")
    return (
      <p role="alert" className={LINK_ALERT_CLASS}>
        {summary.message}
      </p>
    );
  if (summary.kind === "waiting")
    return (
      <p role="status" className={MUTED_TEXT}>
        {gh.summaryWaitingText(summary.ahead)}
      </p>
    );
  if (summary.items.length === 0)
    return <p className={MUTED_TEXT}>{gh.TEXT.summaryEmpty}</p>;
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

const cardSection = (title: string, level: HeadingLevel, body: ReactNode) => (
  <section
    className="grid min-w-0 gap-1.5 border-t border-border pt-2.5"
    aria-label={title}
  >
    <LevelHeading level={level} className={HEADING}>
      {title}
    </LevelHeading>
    {body}
  </section>
);

/** Staff-triggered public GitHub lookup and local AI summary; memory-only. */
export function GithubPanel({
  session,
  target,
  documentId,
  account,
  headingLevel,
  openLink,
  store: externalStore,
}: GithubPanelProps) {
  const extraId = useId();
  const ownedStore = useOwnedGithubStore(
    session,
    externalStore === undefined ? { target, documentId } : null,
    false,
  );
  const store = externalStore ?? ownedStore;
  const snapshot = useGithubSnapshot(store);
  const phase = gs.accountPhase(snapshot, account);
  const fetchSeq = phase.kind === "ready" ? phase.fetchSeq : null;
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);
  const opener = useLinkOpener(fetchSeq, openLink);
  const more = fetchSeq !== null && expandedSeq === fetchSeq;
  const refetchLocked = gs.isGithubRefetchLocked(phase);
  const load = () => {
    if (!store || refetchLocked) return;
    opener.clear();
    store.fetch(account);
  };
  if (phase.kind !== "ready")
    return (
      <GithubPendingCard
        phase={phase}
        account={account}
        label={gh.TEXT.panel}
        onFetch={load}
      />
    );

  const { profile } = phase.report;
  const primary = profile.projects.slice(0, gh.INITIAL_PROJECTS);
  const extra = profile.projects.slice(gh.INITIAL_PROJECTS);
  const showHandle =
    Boolean(profile.display_name) && profile.display_name !== profile.account;
  const renamed = gh.renamedAccountText(account, profile.account);
  const sub = deeper(headingLevel);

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
          {renamed && <p className={MUTED_TEXT}>{renamed}</p>}
          <p className={MUTED_NUM_TEXT}>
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
        <p role="status" className={MUTED_TEXT}>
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
      <OpenErrorAlert url={opener.errorUrl} />
      {profile.projects.length === 0 ? (
        <p className={MUTED_TEXT}>{gh.TEXT.noProjects}</p>
      ) : (
        <ul className={LIST} aria-label="Dự án công khai">
          {primary.map((item) => projectRow(item, opener.openUrl))}
        </ul>
      )}
      {extra.length > 0 && (
        <>
          <FoldButton
            open={more}
            onToggle={() => {
              setExpandedSeq(more ? null : phase.fetchSeq);
            }}
            controls={extraId}
            className="min-h-9 w-fit py-1 text-xs font-medium"
          >
            {gh.moreProjectsLabel(extra.length, more)}
          </FoldButton>
          <ul id={extraId} hidden={!more} className={LIST}>
            {more && extra.map((item) => projectRow(item, opener.openUrl))}
          </ul>
        </>
      )}
      {cardSection(
        gh.TEXT.contributionsTitle,
        sub,
        contributionsBody(profile.contributions, opener.openUrl),
      )}
      {cardSection(
        gh.TEXT.summaryTitle,
        sub,
        summaryBody(phase.summary, phase.report.summary_message),
      )}
      <p className={MUTED_NUM_TEXT}>
        {gh.fetchedNoticeText(profile.fetched_at)}
      </p>
    </section>
  );
}
