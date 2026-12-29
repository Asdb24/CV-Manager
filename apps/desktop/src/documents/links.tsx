import { useCallback, useEffect, useRef, useState } from "react";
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
  openLink,
  openLinkLabel,
  type CvLinksReport,
} from "./links-model";

type LinksState =
  | { kind: "loading" }
  | { kind: "ready"; report: CvLinksReport }
  | { kind: "failed"; message: string };

const SECTION_CLASS =
  "mt-4 grid min-w-0 grid-cols-1 gap-2.5 border-t border-border pt-4";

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

/**
 * "Đường dẫn trong CV": web links scanned on demand from the active CV, never stored or sent to
 * the AI. Changing candidate or CV cancels the previous request and starts blank.
 */
export function CvLinksSection({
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
  const cid = target.candidate_id;
  const rev = target.revision;
  const key = `${cid}:${String(rev)}:${documentId}`;
  const blindOn = useBlindScoring();
  const [loaded, setLoaded] = useState<{
    session: MemorySessionState;
    key: string;
    state: LinksState;
  }>({
    session,
    key,
    state: { kind: "loading" },
  });
  const [openError, setOpenError] = useState<{
    session: MemorySessionState;
    key: string;
    message: string;
  }>({
    session,
    key,
    message: "",
  });
  const [attempt, setAttempt] = useState(0);
  const activeOwner = useRef<{
    session: MemorySessionState | null;
    key: string;
  }>({ session, key });
  const openSeq = useRef(0);

  useEffect(() => {
    activeOwner.current = { session, key };
    openSeq.current += 1;
    setLoaded({ session, key, state: { kind: "loading" } });
    setOpenError({ session, key, message: "" });
    if (blindOn) {
      return () => {
        openSeq.current += 1;
        if (
          activeOwner.current.session === session &&
          activeOwner.current.key === key
        ) {
          activeOwner.current = { session: null, key: "" };
        }
      };
    }
    const controller = new AbortController();
    pdfLinks(
      session,
      { candidate_id: cid, revision: rev },
      documentId,
      controller.signal,
    ).then(
      (report) => {
        if (!controller.signal.aborted) {
          setLoaded({ session, key, state: { kind: "ready", report } });
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({
          session,
          key,
          state: {
            kind: "failed",
            message:
              error instanceof PdfRequestError &&
              error.code !== "PDF_REQUEST_FAILED"
                ? error.message
                : LINKS_FAILED,
          },
        });
      },
    );
    return () => {
      controller.abort();
      openSeq.current += 1;
      if (
        activeOwner.current.session === session &&
        activeOwner.current.key === key
      ) {
        activeOwner.current = { session: null, key: "" };
      }
    };
  }, [session, cid, rev, documentId, key, attempt, blindOn]);

  const retry = useCallback(() => {
    setAttempt((count) => count + 1);
  }, []);

  const handleOpen = useCallback(
    async (url: string): Promise<void> => {
      const seq = ++openSeq.current;
      setOpenError({ session, key, message: "" });
      try {
        await openLink(url);
      } catch {
        if (
          activeOwner.current.session === session &&
          activeOwner.current.key === key &&
          openSeq.current === seq
        ) {
          setOpenError({ session, key, message: LINKS_OPEN_FAILED });
        }
      }
    },
    [session, key],
  );

  if (blindOn) {
    return <CvLinksBlindSection headingLevel={headingLevel} />;
  }

  const state: LinksState =
    loaded.session === session && loaded.key === key
      ? loaded.state
      : { kind: "loading" };
  const activeOpenError =
    openError.session === session && openError.key === key
      ? openError.message
      : "";

  function body() {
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
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Thử lại
          </Button>
        </div>
      );
    }
    const { report } = state;
    if (report.links.length === 0) {
      return <p className="m-0 text-sm text-muted-foreground">{LINKS_EMPTY}</p>;
    }
    const omitted = linksOmittedText(report.omitted);
    const seenGithubAccounts = new Set<string>();
    return (
      <>
        {activeOpenError && (
          <p role="alert" className={LINK_ALERT_CLASS}>
            {activeOpenError}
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
                      session={session}
                      target={target}
                      documentId={documentId}
                      account={githubAccount}
                      headingLevel={deeper(headingLevel)}
                      openLink={handleOpen}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {omitted && (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            {omitted}
          </p>
        )}
      </>
    );
  }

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
      {body()}
    </section>
  );
}
