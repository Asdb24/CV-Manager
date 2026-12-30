import { useEffect, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { useBlindScoring } from "../applications/review/blind-pane";
import { deeper, LevelHeading, type HeadingLevel } from "../heading-level";
import type { PdfTarget } from "./client";
import * as gUi from "./github";
import type { GithubStore } from "./github-store";
import * as lm from "./links-model";

const SECTION_CLASS =
  "mt-4 grid min-w-0 grid-cols-1 gap-2.5 border-t border-border pt-4";
const NOTE_CLASS = "m-0 text-[0.8125rem] text-muted-foreground";
const TITLE_CLASS = "m-0 text-base font-bold text-foreground";

const linksHeading = (level: HeadingLevel) => (
  <LevelHeading level={level} className={TITLE_CLASS}>
    {lm.LINKS_TITLE}
  </LevelHeading>
);

/** Shown instead of `CvLinksSection` while blind scoring is on; makes no server request. */
export function CvLinksBlindSection({
  headingLevel,
}: {
  headingLevel: HeadingLevel;
}) {
  return (
    <section className={SECTION_CLASS} aria-label={lm.LINKS_TITLE}>
      {linksHeading(headingLevel)}
      <p className="m-0 text-sm text-muted-foreground">{lm.LINKS_BLIND_NOTE}</p>
    </section>
  );
}

function CvLinksBody({
  session,
  target,
  documentId,
  store,
  headingLevel,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  store: GithubStore;
  headingLevel: HeadingLevel;
}) {
  const snapshot = gUi.useGithubSnapshot(store);
  const opener = gUi.useLinkOpener(store, lm.openLink);

  useEffect(() => {
    store.loadLinks();
  }, [store]);

  const state = snapshot?.links;
  if (!state || state.kind === "idle" || state.kind === "loading")
    return (
      <p role="status" className="m-0 text-sm text-muted-foreground">
        {lm.LINKS_LOADING}
      </p>
    );
  if (state.kind === "failed")
    return (
      <div role="alert" className="grid justify-items-start gap-2">
        <p className="m-0 text-sm">{state.message}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            store.loadLinks(true);
          }}
        >
          Thử lại
        </Button>
      </div>
    );

  const { report } = state;
  const unreadPages = lm.linksUnreadPagesText(report.unread_pages);
  const omitted = lm.linksOmittedText(report.omitted);
  const firstAccounts = lm.firstGithubAccounts(report.links);
  return (
    <>
      {report.links.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">{lm.LINKS_EMPTY}</p>
      ) : (
        <>
          {opener.errorUrl && (
            <p role="alert" className={gUi.LINK_ALERT_CLASS}>
              {lm.LINKS_OPEN_FAILED}
            </p>
          )}
          <ul className="m-0 grid min-w-0 list-none grid-cols-1 gap-2 p-0">
            {report.links.map((item, index) => {
              const githubAccount = firstAccounts[index] ?? null;
              return (
                <li
                  key={`${item.kind}:${item.url}:${String(item.page)}`}
                  className="grid min-w-0 grid-cols-1 gap-1.5 rounded-[var(--radius)] border border-border bg-muted/35 p-2.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      {lm.LINK_KIND_LABELS[item.kind]}
                    </span>
                    <div className="flex flex-none items-center gap-2">
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Trang {String(item.page)}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        aria-label={lm.openLinkLabel(item.url)}
                        onClick={() => {
                          opener.openUrl(item.url);
                        }}
                      >
                        Mở
                      </Button>
                    </div>
                  </div>
                  <span className="min-w-0 select-text break-all font-mono text-xs text-foreground">
                    {item.url}
                  </span>
                  {githubAccount !== null && (
                    <div className="mt-1 border-t border-border pt-2">
                      <gUi.GithubPanel
                        key={githubAccount.toLowerCase()}
                        session={session}
                        target={target}
                        documentId={documentId}
                        store={store}
                        account={githubAccount}
                        headingLevel={deeper(headingLevel)}
                        openLink={lm.openLink}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {omitted && <p className={NOTE_CLASS}>{omitted}</p>}
        </>
      )}
      {unreadPages && <p className={NOTE_CLASS}>{unreadPages}</p>}
    </>
  );
}

/**
 * "Đường dẫn trong CV": web links scanned on demand from the active CV, never stored or sent to
 * the AI. Changing candidate, CV, session or blind mode disposes the store and cancels prior work.
 */
export function CvLinksSection({
  session,
  target,
  documentId,
  headingLevel,
  active = true,
  respectBlind = true,
  store: externalStore,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  headingLevel: HeadingLevel;
  active?: boolean;
  respectBlind?: boolean;
  store?: GithubStore | null;
}) {
  const blindOn = useBlindScoring();
  const hidden = respectBlind && blindOn;
  const sid = gUi.useSessionKey(session);
  const key =
    sid !== null
      ? `${sid}\0${target.candidate_id}\0${String(target.revision)}\0${documentId}`
      : null;
  const [seen, setSeen] = useState<string | null>(
    !hidden && active ? key : null,
  );
  const live = !hidden && key !== null && (active || seen === key);
  if (live && seen !== key) setSeen(key);
  else if (!live && seen !== null) setSeen(null);

  const ownedStore = gUi.useOwnedGithubStore(
    session,
    externalStore === undefined && live ? { target, documentId } : null,
    true,
  );
  const activeStore = externalStore ?? ownedStore;

  if (hidden) return <CvLinksBlindSection headingLevel={headingLevel} />;
  return (
    <section className={SECTION_CLASS} aria-label={lm.LINKS_TITLE}>
      <div className="grid gap-0.5">
        {linksHeading(headingLevel)}
        <p className={NOTE_CLASS}>{lm.LINKS_SUBTITLE}</p>
      </div>
      {live && activeStore !== null && (
        <CvLinksBody
          session={session}
          target={target}
          documentId={documentId}
          store={activeStore}
          headingLevel={headingLevel}
        />
      )}
    </section>
  );
}
