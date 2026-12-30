import { useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { useBlindScoring } from "../applications/review/blind-pane";
import { deeper, LevelHeading, type HeadingLevel } from "../heading-level";
import { pdfLinks, PdfRequestError, type PdfTarget } from "./client";
import { GithubPanel, LINK_ALERT_CLASS } from "./github";
import {
  LINK_KIND_LABELS,
  LINKS_BLIND_NOTE,
  LINKS_EMPTY,
  LINKS_FAILED,
  LINKS_LOADING,
  LINKS_OPEN_FAILED,
  LINKS_SUBTITLE,
  LINKS_TITLE,
  linksOmittedText,
  linksUnreadPagesText,
  openLink,
  openLinkLabel,
  type CvLinksReport,
} from "./links-model";

type LinksState =
  | { kind: "loading" }
  | { kind: "ready"; report: CvLinksReport }
  | { kind: "failed"; message: string };

const LOADING: LinksState = { kind: "loading" };
const SECTION_CLASS =
  "mt-4 grid min-w-0 grid-cols-1 gap-2.5 border-t border-border pt-4";

const sessionIds = new WeakMap<MemorySessionState, number>();
let nextSessionId = 0;

function sessionId(session: MemorySessionState): number {
  let id = sessionIds.get(session);
  if (id === undefined) {
    id = ++nextSessionId;
    sessionIds.set(session, id);
  }
  return id;
}

/** Shown instead of `CvLinksSection` while blind scoring is on; makes no server request. */
export function CvLinksBlindSection({
  headingLevel,
}: {
  headingLevel: HeadingLevel;
}) {
  return (
    <section className={SECTION_CLASS} aria-label={LINKS_TITLE}>
      <LevelHeading
        level={headingLevel}
        className="m-0 text-base font-bold text-foreground"
      >
        {LINKS_TITLE}
      </LevelHeading>
      <p className="m-0 text-sm text-muted-foreground">{LINKS_BLIND_NOTE}</p>
    </section>
  );
}

function CvLinksBody({
  session,
  target,
  documentId,
  headingLevel,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  headingLevel: HeadingLevel;
}) {
  const { candidate_id: cid, revision: rev } = target;
  const [state, setState] = useState<LinksState>(LOADING);
  const [attempt, setAttempt] = useState(0);
  const [openError, setOpenError] = useState(false);
  const loadAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    loadAbort.current = controller;
    pdfLinks(
      session,
      { candidate_id: cid, revision: rev },
      documentId,
      controller.signal,
    ).then(
      (report) => {
        if (!controller.signal.aborted) {
          setState({ kind: "ready", report });
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          kind: "failed",
          message:
            error instanceof PdfRequestError &&
            error.code !== "PDF_REQUEST_FAILED"
              ? error.message
              : LINKS_FAILED,
        });
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, cid, rev, documentId, attempt]);

  async function handleOpen(url: string): Promise<void> {
    const signal = loadAbort.current?.signal;
    setOpenError(false);
    try {
      await openLink(url);
    } catch {
      if (signal && !signal.aborted) setOpenError(true);
    }
  }

  if (state.kind === "loading") {
    return (
      <p role="status" className="m-0 text-sm text-muted-foreground">
        {LINKS_LOADING}
      </p>
    );
  }
  if (state.kind === "failed") {
    return (
      <div role="alert" className="grid justify-items-start gap-2">
        <p className="m-0 text-sm">{state.message}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setState(LOADING);
            setAttempt((count) => count + 1);
          }}
        >
          Thử lại
        </Button>
      </div>
    );
  }

  const { report } = state;
  const unreadPages = linksUnreadPagesText(report.unread_pages);
  if (report.links.length === 0) {
    return (
      <>
        <p className="m-0 text-sm text-muted-foreground">{LINKS_EMPTY}</p>
        {unreadPages && (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            {unreadPages}
          </p>
        )}
      </>
    );
  }

  const omitted = linksOmittedText(report.omitted);
  const seenGithubAccounts = new Set<string>();
  return (
    <>
      {openError && (
        <p role="alert" className={LINK_ALERT_CLASS}>
          {LINKS_OPEN_FAILED}
        </p>
      )}
      <ul className="m-0 grid min-w-0 list-none grid-cols-1 gap-2 p-0">
        {report.links.map((item) => {
          let githubAccount: string | null = null;
          if (item.kind === "github" && item.account) {
            const normalized = item.account.toLowerCase();
            if (!seenGithubAccounts.has(normalized)) {
              seenGithubAccounts.add(normalized);
              githubAccount = item.account;
            }
          }
          return (
            <li
              key={`${item.kind}:${item.url}:${String(item.page)}`}
              className="grid min-w-0 grid-cols-1 gap-1.5 rounded-[var(--radius)] border border-border bg-muted/35 p-2.5"
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  {LINK_KIND_LABELS[item.kind]}
                </span>
                <div className="flex flex-none items-center gap-2">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    Trang {String(item.page)}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    aria-label={openLinkLabel(item.url)}
                    onClick={() => {
                      void handleOpen(item.url);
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
                  <GithubPanel
                    key={githubAccount.toLowerCase()}
                    session={session}
                    target={target}
                    documentId={documentId}
                    account={githubAccount}
                    headingLevel={deeper(headingLevel)}
                    openLink={openLink}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {omitted && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground">{omitted}</p>
      )}
      {unreadPages && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          {unreadPages}
        </p>
      )}
    </>
  );
}

/**
 * "Đường dẫn trong CV": web links scanned on demand from the active CV, never stored or sent to
 * the AI. Changing candidate, CV, session or blind mode remounts clean and cancels prior work.
 */
export function CvLinksSection({
  session,
  target,
  documentId,
  headingLevel,
  active = true,
  respectBlind = true,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  headingLevel: HeadingLevel;
  active?: boolean;
  respectBlind?: boolean;
}) {
  const blindOn = useBlindScoring();
  const hidden = respectBlind && blindOn;
  const key = `${String(sessionId(session))}:${target.candidate_id}:${String(target.revision)}:${documentId}`;
  const [seenKey, setSeenKey] = useState<string | null>(
    !hidden && active ? key : null,
  );
  const nextSeen = !hidden && (active || seenKey === key) ? key : null;
  if (seenKey !== nextSeen) setSeenKey(nextSeen);

  if (hidden) return <CvLinksBlindSection headingLevel={headingLevel} />;
  return (
    <section className={SECTION_CLASS} aria-label={LINKS_TITLE}>
      <div className="grid gap-0.5">
        <LevelHeading
          level={headingLevel}
          className="m-0 text-base font-bold text-foreground"
        >
          {LINKS_TITLE}
        </LevelHeading>
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          {LINKS_SUBTITLE}
        </p>
      </div>
      {nextSeen !== null && (
        <CvLinksBody
          key={key}
          session={session}
          target={target}
          documentId={documentId}
          headingLevel={headingLevel}
        />
      )}
    </section>
  );
}
