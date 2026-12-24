import { useEffect, useRef, useState } from "react";
import { CompanyRepository, CompanyRequestError } from "@cv/api-client/company";
import type { Position, Rubric } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import { deduplicateActiveCompanies } from "./quick-create-types";
import { approvedRubricsOf } from "./rubric-clone";
import {
  fetchMoreRubricHistory,
  fetchPositionPage,
  fetchRubricById,
} from "./workspace-commands";
import { RequestFailure } from "./workspace-store";

export type CloneCompanyOption = { id: string; name: string };

const MAX_RUBRIC_PAGES = 10;
const MAX_EMPTY_POSITION_PAGES = 5;

function readErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof CompanyRequestError) return error.record.message;
  if (error instanceof RequestFailure) return error.message;
  return fallback;
}

function deduplicatePositions(
  items: readonly Position[],
  excludePositionId: string,
  seen: Set<string>,
): Position[] {
  const result: Position[] = [];
  for (const item of items) {
    if (item.id === excludePositionId || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

/**
 * Loads companies, source positions (excluding currentPositionId), and approved
 * rubrics for the clone-rubric dialog with AbortController and session-ticket guards.
 */
export function useRubricClonePicker({
  session,
  defaultCompanyId,
  currentPositionId,
}: {
  session: MemorySessionState;
  defaultCompanyId: string;
  currentPositionId: string;
}) {
  const moreCompaniesRef = useRef<AbortController | null>(null);
  const morePositionsRef = useRef<AbortController | null>(null);

  const [companies, setCompanies] = useState<CloneCompanyOption[]>([]);
  const [companiesNextAfter, setCompaniesNextAfter] = useState<string | null>(
    null,
  );
  const [companiesLoading, setCompaniesLoading] = useState(true);
  const [companiesMoreLoading, setCompaniesMoreLoading] = useState(false);
  const [companiesError, setCompaniesError] = useState<string | null>(null);
  const [companiesMoreError, setCompaniesMoreError] = useState<string | null>(
    null,
  );
  const [companiesAttempt, setCompaniesAttempt] = useState(0);
  const [selectedCompanyId, setSelectedCompanyId] = useState("");

  const [positions, setPositions] = useState<Position[]>([]);
  const [positionsCompanyId, setPositionsCompanyId] = useState("");
  const [positionsNextAfter, setPositionsNextAfter] = useState<string | null>(
    null,
  );
  const [positionsLoading, setPositionsLoading] = useState(false);
  const [positionsMoreLoading, setPositionsMoreLoading] = useState(false);
  const [positionsError, setPositionsError] = useState<string | null>(null);
  const [positionsMoreError, setPositionsMoreError] = useState<string | null>(
    null,
  );
  const [positionsAttempt, setPositionsAttempt] = useState(0);
  const [selectedPositionId, setSelectedPositionId] = useState("");

  const [rubrics, setRubrics] = useState<Rubric[]>([]);
  const [rubricsTruncated, setRubricsTruncated] = useState(false);
  const [rubricsLoading, setRubricsLoading] = useState(false);
  const [rubricsError, setRubricsError] = useState<string | null>(null);
  const [rubricsAttempt, setRubricsAttempt] = useState(0);
  const [selectedRubricId, setSelectedRubricId] = useState("");

  const selectedPosition =
    positionsCompanyId === selectedCompanyId
      ? (positions.find((item) => item.id === selectedPositionId) ?? null)
      : null;
  const activeSourceRubricId = selectedPosition?.readiness.rubric_id ?? null;

  function selectCompany(nextCompanyId: string) {
    if (nextCompanyId === selectedCompanyId) return;
    morePositionsRef.current?.abort();
    setSelectedCompanyId(nextCompanyId);
    setPositions([]);
    setPositionsCompanyId("");
    setPositionsNextAfter(null);
    setPositionsError(null);
    setPositionsMoreError(null);
    setPositionsMoreLoading(false);
    setSelectedPositionId("");
    setRubrics([]);
    setRubricsTruncated(false);
    setRubricsError(null);
    setSelectedRubricId("");
  }

  function selectPosition(nextPositionId: string) {
    if (nextPositionId === selectedPositionId) return;
    setSelectedPositionId(nextPositionId);
    setRubrics([]);
    setRubricsTruncated(false);
    setRubricsError(null);
    setSelectedRubricId("");
  }

  useEffect(
    () => () => {
      moreCompaniesRef.current?.abort();
      morePositionsRef.current?.abort();
    },
    [],
  );

  // 1. Load accessible active companies (pre-selecting current company).
  useEffect(() => {
    moreCompaniesRef.current?.abort();
    const controller = new AbortController();
    const ticket = session.ticket();
    const repo = new CompanyRepository(session);
    const isStale = () =>
      controller.signal.aborted || !session.isCurrent(ticket);

    setCompaniesLoading(true);
    setCompaniesError(null);
    setCompaniesMoreError(null);
    setCompaniesMoreLoading(false);

    void (async () => {
      try {
        const page = await repo.list("", false, null, controller.signal);
        if (isStale()) return;
        let active = deduplicateActiveCompanies(page.items);
        if (
          defaultCompanyId &&
          !active.some((item) => item.id === defaultCompanyId)
        ) {
          try {
            const current = await repo.get(defaultCompanyId, controller.signal);
            if (!isStale() && current.archived_at === null) {
              active = deduplicateActiveCompanies([current, ...active]);
            }
          } catch {
            // Current company unavailable or archived; keep listed active companies.
          }
        }
        if (isStale()) return;
        const list: CloneCompanyOption[] = active.map((item) => ({
          id: item.id,
          name: item.name,
        }));
        setCompanies(list);
        setCompaniesNextAfter(page.next_after ?? null);
        setSelectedCompanyId((current) =>
          list.some((item) => item.id === current)
            ? current
            : list.some((item) => item.id === defaultCompanyId)
              ? defaultCompanyId
              : (list[0]?.id ?? ""),
        );
        setCompaniesLoading(false);
      } catch (error: unknown) {
        if (isStale()) return;
        if (
          error instanceof CompanyRequestError &&
          error.status === 403 &&
          defaultCompanyId
        ) {
          setCompanies([{ id: defaultCompanyId, name: "Công ty hiện tại" }]);
          setCompaniesNextAfter(null);
          setSelectedCompanyId(defaultCompanyId);
          setCompaniesLoading(false);
          return;
        }
        setCompanies([]);
        setCompaniesNextAfter(null);
        setSelectedCompanyId("");
        setCompaniesError(
          readErrorMessage(
            error,
            "Chưa tải được danh sách công ty. Kiểm tra kết nối rồi thử lại.",
          ),
        );
        setCompaniesLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [session, defaultCompanyId, companiesAttempt]);

  // 2. Load active positions in the chosen company (excluding current position).
  useEffect(() => {
    morePositionsRef.current?.abort();
    if (!selectedCompanyId) {
      setPositions([]);
      setPositionsCompanyId("");
      setPositionsNextAfter(null);
      setPositionsLoading(false);
      setPositionsError(null);
      setPositionsMoreError(null);
      setSelectedPositionId("");
      return;
    }
    const controller = new AbortController();
    const ticket = session.ticket();
    const isStale = () =>
      controller.signal.aborted || !session.isCurrent(ticket);

    setPositionsLoading(true);
    setPositionsError(null);
    setPositionsMoreError(null);
    setPositionsMoreLoading(false);
    setPositions([]);
    setPositionsCompanyId("");
    setPositionsNextAfter(null);
    setSelectedPositionId("");

    void (async () => {
      try {
        let after: string | null = null;
        let filtered: Position[] = [];
        let nextAfter: string | null = null;
        let pages = 0;
        const seenIds = new Set<string>();
        const visitedCursors = new Set<string>();
        while (pages < MAX_EMPTY_POSITION_PAGES) {
          if (after !== null) {
            if (visitedCursors.has(after)) {
              nextAfter = null;
              break;
            }
            visitedCursors.add(after);
          }
          const page = await fetchPositionPage(
            session,
            selectedCompanyId,
            { after, query: "", includeArchived: false },
            controller.signal,
          );
          if (isStale()) return;
          filtered = deduplicatePositions(
            page.items,
            currentPositionId,
            seenIds,
          );
          nextAfter = page.next_after ?? null;
          pages += 1;
          if (filtered.length > 0 || nextAfter === null) break;
          after = nextAfter;
        }
        setPositions(filtered);
        setPositionsCompanyId(selectedCompanyId);
        setPositionsNextAfter(nextAfter);
        setSelectedPositionId(filtered[0]?.id ?? "");
        setPositionsLoading(false);
      } catch (error: unknown) {
        if (isStale()) return;
        setPositions([]);
        setPositionsCompanyId("");
        setPositionsNextAfter(null);
        setPositionsError(
          readErrorMessage(
            error,
            "Chưa tải được danh sách vị trí. Kiểm tra kết nối rồi thử lại.",
          ),
        );
        setPositionsLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [session, selectedCompanyId, currentPositionId, positionsAttempt]);

  // 3. Load approved rubrics of the chosen source position (auto-picking newest approved).
  useEffect(() => {
    if (!selectedCompanyId || !selectedPositionId || !selectedPosition) {
      setRubrics([]);
      setRubricsTruncated(false);
      setRubricsLoading(false);
      setRubricsError(null);
      setSelectedRubricId("");
      return;
    }
    const controller = new AbortController();
    const ticket = session.ticket();
    const isStale = () =>
      controller.signal.aborted || !session.isCurrent(ticket);

    setRubricsLoading(true);
    setRubricsError(null);
    setRubrics([]);
    setRubricsTruncated(false);
    setSelectedRubricId("");

    void (async () => {
      try {
        const all: Rubric[] = [];
        let afterVersion: number | null = null;
        let pages = 0;
        let truncated = false;
        const visitedVersions = new Set<number>();
        while (pages < MAX_RUBRIC_PAGES) {
          if (afterVersion !== null) {
            if (visitedVersions.has(afterVersion)) break;
            visitedVersions.add(afterVersion);
          }
          const page = await fetchMoreRubricHistory(
            session,
            selectedCompanyId,
            selectedPositionId,
            afterVersion,
            controller.signal,
          );
          if (isStale()) return;
          all.push(...page.items);
          pages += 1;
          if (
            page.next_after_version === null ||
            visitedVersions.has(page.next_after_version) ||
            page.next_after_version === afterVersion
          ) {
            break;
          }
          if (pages >= MAX_RUBRIC_PAGES) {
            truncated = true;
            break;
          }
          afterVersion = page.next_after_version;
        }
        // Server paginates oldest-first; if truncated, ensure the position's current
        // approved rubric is still fetched directly so the newest active template is never missed.
        if (
          truncated &&
          activeSourceRubricId &&
          !all.some((item) => item.id === activeSourceRubricId)
        ) {
          try {
            const activeRubric = await fetchRubricById(
              session,
              selectedCompanyId,
              selectedPositionId,
              activeSourceRubricId,
              controller.signal,
            );
            if (!isStale()) all.push(activeRubric);
          } catch {
            // Keep collected pages; truncation notice still informs staff.
          }
        }
        if (isStale()) return;
        const approved = approvedRubricsOf(all);
        setRubrics(approved);
        setRubricsTruncated(truncated);
        setSelectedRubricId(approved[0]?.id ?? "");
        setRubricsLoading(false);
      } catch (error: unknown) {
        if (isStale()) return;
        setRubrics([]);
        setRubricsTruncated(false);
        setRubricsError(
          readErrorMessage(
            error,
            "Chưa tải được bộ tiêu chí của vị trí này. Thử lại.",
          ),
        );
        setRubricsLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    session,
    selectedCompanyId,
    selectedPositionId,
    selectedPosition,
    activeSourceRubricId,
    rubricsAttempt,
  ]);

  async function loadMoreCompanies() {
    if (!companiesNextAfter || companiesMoreLoading) return;
    moreCompaniesRef.current?.abort();
    const controller = new AbortController();
    moreCompaniesRef.current = controller;
    const ticket = session.ticket();
    const isStale = () =>
      controller.signal.aborted || !session.isCurrent(ticket);
    setCompaniesMoreLoading(true);
    setCompaniesMoreError(null);
    try {
      const page = await new CompanyRepository(session).list(
        "",
        false,
        companiesNextAfter,
        controller.signal,
      );
      if (isStale()) return;
      const added = deduplicateActiveCompanies(page.items).map((item) => ({
        id: item.id,
        name: item.name,
      }));
      setCompanies((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...added.filter((item) => !seen.has(item.id))];
      });
      const firstNewId = added[0]?.id ?? "";
      if (firstNewId) {
        setSelectedCompanyId((current) => current || firstNewId);
      }
      setCompaniesNextAfter(page.next_after ?? null);
    } catch (error: unknown) {
      if (!isStale()) {
        setCompaniesMoreError(
          readErrorMessage(error, "Chưa tải thêm được công ty. Thử lại."),
        );
      }
    } finally {
      if (!isStale()) setCompaniesMoreLoading(false);
    }
  }

  async function loadMorePositions() {
    if (!selectedCompanyId || !positionsNextAfter || positionsMoreLoading)
      return;
    morePositionsRef.current?.abort();
    const controller = new AbortController();
    morePositionsRef.current = controller;
    const ticket = session.ticket();
    const isStale = () =>
      controller.signal.aborted || !session.isCurrent(ticket);
    setPositionsMoreLoading(true);
    setPositionsMoreError(null);
    try {
      let after: string = positionsNextAfter;
      let added: Position[] = [];
      let nextAfter: string | null = positionsNextAfter;
      let pages = 0;
      const seenIds = new Set(positions.map((item) => item.id));
      const visitedCursors = new Set<string>();
      while (pages < MAX_EMPTY_POSITION_PAGES) {
        if (visitedCursors.has(after)) {
          nextAfter = null;
          break;
        }
        visitedCursors.add(after);
        const page = await fetchPositionPage(
          session,
          selectedCompanyId,
          { after, query: "", includeArchived: false },
          controller.signal,
        );
        if (isStale()) return;
        const incoming = deduplicatePositions(
          page.items,
          currentPositionId,
          seenIds,
        );
        added = [...added, ...incoming];
        nextAfter = page.next_after ?? null;
        pages += 1;
        if (added.length > 0 || nextAfter === null) break;
        after = nextAfter;
      }
      if (added.length > 0) {
        setPositions((prev) => {
          const prevSeen = new Set(prev.map((item) => item.id));
          const unique = added.filter((item) => !prevSeen.has(item.id));
          return unique.length > 0 ? [...prev, ...unique] : prev;
        });
        setPositionsCompanyId(selectedCompanyId);
        const firstNewId = added[0]?.id ?? "";
        if (firstNewId) {
          setSelectedPositionId((current) => current || firstNewId);
        }
      }
      setPositionsNextAfter(nextAfter);
    } catch (error: unknown) {
      if (!isStale()) {
        setPositionsMoreError(
          readErrorMessage(error, "Chưa tải thêm được vị trí. Thử lại."),
        );
      }
    } finally {
      if (!isStale()) setPositionsMoreLoading(false);
    }
  }

  return {
    companies,
    companiesNextAfter,
    companiesLoading,
    companiesMoreLoading,
    companiesError,
    companiesMoreError,
    selectedCompanyId,
    setSelectedCompanyId: selectCompany,
    retryCompanies: () => {
      setCompaniesAttempt((n) => n + 1);
    },
    loadMoreCompanies,
    positions,
    positionsNextAfter,
    positionsLoading,
    positionsMoreLoading,
    positionsError,
    positionsMoreError,
    selectedPositionId,
    setSelectedPositionId: selectPosition,
    retryPositions: () => {
      setPositionsAttempt((n) => n + 1);
    },
    loadMorePositions,
    rubrics,
    rubricsTruncated,
    rubricsLoading,
    rubricsError,
    selectedRubricId,
    setSelectedRubricId,
    retryRubrics: () => {
      setRubricsAttempt((n) => n + 1);
    },
    chosenRubric: rubricsLoading
      ? null
      : (rubrics.find((item) => item.id === selectedRubricId) ?? null),
  };
}
