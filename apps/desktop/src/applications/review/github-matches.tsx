import { useMemo } from "react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import * as gUi from "../../documents/github";
import * as gh from "../../documents/github-model";
import * as gs from "../../documents/github-store";
import { githubAccountsOf, openLink } from "../../documents/links-model";
import type { Criterion } from "./draft";

const STRIP =
  "grid min-w-0 gap-1.5 rounded-[var(--radius)] border border-border bg-muted/35 px-3 py-2.5";

const linkedAccounts = (snap: gs.GithubStoreSnapshot | null): string[] =>
  snap?.links.kind === "ready" ? githubAccountsOf(snap.links.report) : [];

function GithubAccountStrip({
  account,
  phase,
  onFetch,
}: {
  account: string;
  phase: gs.GithubAccountPhase;
  onFetch: () => void;
}) {
  if (phase.kind !== "ready") {
    const label = gh.githubAccountLabel(account);
    return (
      <gUi.GithubPendingCard
        phase={phase}
        account={account}
        label={label}
        title={phase.kind !== "idle" ? label : undefined}
        className={`${STRIP} justify-items-start`}
        onFetch={onFetch}
      />
    );
  }

  const { profile, summary_message: msg } = phase.report;
  const label = gh.githubAccountLabel(profile.account);
  const renamed = gh.renamedAccountText(account, profile.account);
  const status = phase.reloading ? (
    gh.TEXT.loading
  ) : phase.summary.kind === "waiting" ? (
    gh.summaryWaitingText(phase.summary.ahead)
  ) : (
    <>
      <time dateTime={profile.fetched_at}>
        {gh.fetchedTimeText(profile.fetched_at)}
      </time>{" "}
      {gh.TEXT.reviewDisclaimer}
    </>
  );
  const missing =
    !phase.reloading &&
    (phase.summary.kind === "failed" ||
      (phase.summary.kind === "done" && !phase.summary.matches));
  return (
    <section className={STRIP} aria-label={label}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 text-xs font-semibold text-foreground [overflow-wrap:anywhere]">
          {label}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={gs.isGithubRefetchLocked(phase)}
          onClick={onFetch}
        >
          {gh.TEXT.refetch}
        </Button>
      </div>
      {renamed && <p className={gUi.MUTED_TEXT}>{renamed}</p>}
      <p role="status" className={gUi.MUTED_NUM_TEXT}>
        {status}
      </p>
      {phase.reloadError && (
        <p role="alert" className={gUi.LINK_ALERT_CLASS}>
          {phase.reloadError}
        </p>
      )}
      {!phase.reloading && phase.summary.kind === "none" && (
        <p className={gUi.MUTED_TEXT}>{msg || gh.TEXT.matchesUnavailable}</p>
      )}
      {missing && (
        <p role="alert" className={gUi.LINK_ALERT_CLASS}>
          {gh.TEXT.matchesUnavailable}
        </p>
      )}
    </section>
  );
}

/** One GitHub strip per linked account above the scoring criteria; renders nothing when none or blind. */
export function GithubReviewStrip({ store }: { store: gs.GithubStore | null }) {
  const snapshot = gUi.useGithubSnapshot(store);
  const accounts = linkedAccounts(snapshot);
  if (!store || accounts.length === 0) return null;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      {accounts.map((account) => (
        <GithubAccountStrip
          key={account.toLowerCase()}
          account={account}
          phase={gs.accountPhase(snapshot, account)}
          onFetch={() => {
            store.fetch(account);
          }}
        />
      ))}
    </div>
  );
}

/** Criterion-keyed GitHub matches across ready accounts; null until one finishes with non-null matches. */
export function useReviewGithubMatches(
  store: gs.GithubStore | null,
  criteria: readonly Pick<Criterion, "key">[],
): ReadonlyMap<string, readonly gh.ResolvedGithubMatch[]> | null {
  const snapshot = gUi.useGithubSnapshot(store);
  return useMemo(() => {
    const accounts = linkedAccounts(snapshot);
    if (!snapshot || accounts.length === 0) return null;
    const keys = criteria.map((c) => c.key);
    const byKey = new Map<string, gh.ResolvedGithubMatch[]>(
      keys.map((k) => [k, []]),
    );
    const seen = new Set<string>();
    let ready = false;
    let incomplete = false;
    for (const account of accounts) {
      const p = gs.accountPhase(snapshot, account);
      if (p.kind === "idle") continue;
      if (
        p.kind !== "ready" ||
        p.summary.kind !== "done" ||
        !p.summary.matches
      ) {
        incomplete = true;
        continue;
      }
      ready = true;
      for (const [k, items] of gh.resolveGithubMatches(
        p.report.profile,
        p.summary.matches,
        keys,
      ))
        for (const item of items) {
          const dedup = `${k}\0${item.account.toLowerCase()}\0${item.source}`;
          if (!seen.has(dedup)) {
            seen.add(dedup);
            byKey.get(k)?.push(item);
          }
        }
    }
    if (!ready) return null;
    // An account still being read, or one that failed, may hold the related work.
    if (incomplete)
      for (const [k, items] of byKey) if (items.length === 0) byKey.delete(k);
    return byKey;
  }, [snapshot, criteria]);
}

/** Dashed reference box under one scoring criterion; never proposes a level or changes score. */
export function CriterionGithubMatches({
  matches,
  open = openLink,
}: {
  matches: readonly gh.ResolvedGithubMatch[];
  open?: ((url: string) => Promise<void>) | undefined;
}) {
  const openerKey = matches
    .map((m) => `${m.account.toLowerCase()}:${m.source}:${m.url}`)
    .join("\n");
  const opener = gUi.useLinkOpener(openerKey, open);
  if (matches.length === 0)
    return <p className={gUi.MUTED_TEXT}>{gh.TEXT.matchesEmpty}</p>;
  return (
    <section
      className="grid min-w-0 gap-2 rounded-[var(--radius)] border border-dashed border-border bg-muted/25 px-3 py-2.5"
      aria-label={gh.TEXT.matchesTitle}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-foreground">
          {gh.TEXT.matchesTitle}
        </span>
        <Badge variant="estimate" size="sm">
          {gh.TEXT.matchesBadge}
        </Badge>
      </div>
      <gUi.OpenErrorAlert url={opener.errorUrl} />
      <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {matches.map((item) => (
          <gUi.GithubSourceItem
            key={`${item.account.toLowerCase()}:${item.source}`}
            name={item.source}
            url={item.url}
            onOpen={opener.openUrl}
            compact
          >
            <p className={gUi.MUTED_NUM_TEXT}>{item.subtitle}</p>
            <p className={gUi.MUTED_TEXT}>“{item.quote}”</p>
          </gUi.GithubSourceItem>
        ))}
      </ul>
    </section>
  );
}
