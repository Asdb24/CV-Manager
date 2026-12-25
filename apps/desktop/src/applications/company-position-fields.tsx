import { useEffect, useId, useRef, useState } from "react";
import {
  applicationFailure,
  type ApplicationRepository,
  type ApplicationRequestError,
} from "@cv/api-client/application";
import type { CompanyPage } from "@cv/api-client/company";
import type { Position, PositionPage } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { CandidateReadSlot } from "../candidates/lifecycle";
import {
  isPositionReadyForIntake,
  NO_READY_POSITION_MESSAGE,
  OPEN_POSITIONS_LABEL,
  singleReadyPosition,
} from "../positions/all-positions-client";

export function CompanyPositionFields({
  session,
  repository,
  disabled,
  onSelectPosition,
  onOpenPositions,
  hideReadError = false,
}: {
  session: MemorySessionState;
  repository: ApplicationRepository;
  disabled: boolean;
  onSelectPosition: (position: Position | null) => void;
  onOpenPositions?: (() => void) | undefined;
  hideReadError?: boolean | undefined;
}) {
  const id = useId();
  const [companies, setCompanies] = useState<CompanyPage | null>(null);
  const [positions, setPositions] = useState<PositionPage | null>(null);
  const [company, setCompany] = useState("");
  const [position, setPosition] = useState("");
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [loadingPositions, setLoadingPositions] = useState(false);
  const [readError, setReadError] = useState<ApplicationRequestError | null>(
    null,
  );
  const companyReads = useRef(new CandidateReadSlot()).current;
  const positionReads = useRef(new CandidateReadSlot()).current;
  const alive = useRef(true);
  const companyOperation = useRef<object | null>(null);
  const positionOperation = useRef<object | null>(null);
  const onSelectPositionRef = useRef(onSelectPosition);
  onSelectPositionRef.current = onSelectPosition;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      companyReads.clear();
      positionReads.clear();
      companyOperation.current = null;
      positionOperation.current = null;
    };
  }, [companyReads, positionReads]);

  async function loadPositions(companyId: string, after: string | null) {
    const operation = {};
    positionOperation.current = operation;
    setLoadingPositions(true);
    setReadError(null);
    try {
      const result = await positionReads.run(session, (signal) =>
        repository.positions(companyId, after, signal),
      );
      if (!result || !alive.current) return;
      setPositions((previous) => ({
        ...result,
        items:
          after && previous
            ? [
                ...previous.items.filter(
                  (item) => !result.items.some((next) => next.id === item.id),
                ),
                ...result.items,
              ]
            : result.items,
      }));
      if (after === null) {
        const auto = singleReadyPosition(result.items, result.next_after);
        if (auto) {
          setPosition(auto.id);
          onSelectPositionRef.current(auto);
        } else {
          setPosition("");
          onSelectPositionRef.current(null);
        }
      }
    } catch (failure) {
      if (alive.current) {
        setPositions(null);
        setCompanies(null);
        setCompany("");
        setPosition("");
        onSelectPositionRef.current(null);
        setReadError(applicationFailure(failure));
      }
    } finally {
      if (alive.current && positionOperation.current === operation)
        setLoadingPositions(false);
    }
  }

  async function loadCompanies(after: string | null) {
    const operation = {};
    companyOperation.current = operation;
    if (after === null) {
      positionReads.clear();
      setCompanies(null);
      setCompany("");
      setPosition("");
      setPositions(null);
      onSelectPositionRef.current(null);
    }
    setLoadingCompanies(true);
    setReadError(null);
    try {
      const result = await companyReads.run(session, (signal) =>
        repository.companies(after, signal),
      );
      if (!result || !alive.current) return;
      setCompanies((previous) => ({
        ...result,
        items:
          after && previous
            ? [
                ...previous.items.filter(
                  (item) => !result.items.some((next) => next.id === item.id),
                ),
                ...result.items,
              ]
            : result.items,
      }));
      if (
        after === null &&
        result.items.length === 1 &&
        result.next_after === null
      ) {
        const onlyCompany = result.items[0];
        if (onlyCompany) {
          setCompany(onlyCompany.id);
          void loadPositions(onlyCompany.id, null);
        }
      }
    } catch (failure) {
      if (alive.current) {
        setCompanies(null);
        setPositions(null);
        setCompany("");
        setPosition("");
        onSelectPositionRef.current(null);
        setReadError(applicationFailure(failure));
      }
    } finally {
      if (alive.current && companyOperation.current === operation)
        setLoadingCompanies(false);
    }
  }

  useEffect(() => {
    void loadCompanies(null);
  }, [repository, session]);

  const chosen = positions?.items.find((item) => item.id === position);
  const chosenReady = chosen !== undefined && isPositionReadyForIntake(chosen);
  const hasReadyPosition =
    positions?.items.some(isPositionReadyForIntake) ?? false;
  const someNotReady =
    positions?.items.some((item) => !isPositionReadyForIntake(item)) ?? false;
  const noCompanies =
    companies !== null &&
    companies.next_after === null &&
    companies.items.length === 0;
  const noReadyPositionsInCompany =
    positions !== null && positions.next_after === null && !hasReadyPosition;
  const showNoReadyPosition = noCompanies || noReadyPositionsInCompany;

  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid min-w-0 gap-2">
        <Label htmlFor={id + "-company"}>Công ty</Label>
        <Select
          value={company}
          disabled={disabled || loadingCompanies}
          onValueChange={(value) => {
            positionReads.clear();
            setCompany(value);
            setPosition("");
            setPositions(null);
            onSelectPositionRef.current(null);
            void loadPositions(value, null);
          }}
        >
          <SelectTrigger id={id + "-company"}>
            <SelectValue
              placeholder={
                loadingCompanies ? "Đang tải công ty…" : "Chọn công ty"
              }
            />
          </SelectTrigger>
          <SelectContent
            data-cv-screen=""
            position="popper"
            className="max-w-[calc(100vw-2rem)] text-sm [&_[data-slot=cv-select-item]]:whitespace-normal [&_[data-slot=cv-select-item]]:[overflow-wrap:anywhere]"
          >
            {companies?.items.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {companies?.next_after && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || loadingCompanies}
            onClick={() => {
              void loadCompanies(companies.next_after);
            }}
          >
            Xem thêm công ty
          </Button>
        )}
        {companies && !companies.items.length && (
          <p role="status">Chưa có công ty đang hoạt động.</p>
        )}
      </div>
      <div className="grid min-w-0 gap-2">
        <Label htmlFor={id + "-position"}>Vị trí tuyển dụng</Label>
        <Select
          value={position}
          disabled={!company || disabled || loadingPositions}
          onValueChange={(value) => {
            const picked = positions?.items.find((item) => item.id === value);
            if (!picked) return;
            setPosition(picked.id);
            onSelectPositionRef.current(picked);
          }}
        >
          <SelectTrigger id={id + "-position"}>
            <SelectValue
              placeholder={
                loadingPositions ? "Đang tải vị trí…" : "Chọn vị trí"
              }
            />
          </SelectTrigger>
          <SelectContent
            data-cv-screen=""
            position="popper"
            className="max-w-[calc(100vw-2rem)] text-sm [&_[data-slot=cv-select-item]]:whitespace-normal [&_[data-slot=cv-select-item]]:[overflow-wrap:anywhere]"
          >
            {positions?.items.map((item) => {
              const ready = isPositionReadyForIntake(item);
              return (
                <SelectItem key={item.id} value={item.id} disabled={!ready}>
                  {ready
                    ? item.title
                    : `${item.title} (chưa có bộ tiêu chí đã duyệt)`}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
        {positions?.next_after && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || loadingPositions}
            onClick={() => {
              void loadPositions(company, positions.next_after);
            }}
          >
            Xem thêm vị trí
          </Button>
        )}
        {positions && !positions.items.length && (
          <p role="status">Công ty chưa có vị trí đang hoạt động.</p>
        )}
      </div>
      {showNoReadyPosition && (
        <div className="grid justify-items-start gap-2">
          <p
            role="status"
            className="m-0 text-[0.8125rem] text-muted-foreground"
          >
            {NO_READY_POSITION_MESSAGE}
          </p>
          {onOpenPositions && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={onOpenPositions}
            >
              {OPEN_POSITIONS_LABEL}
            </Button>
          )}
        </div>
      )}
      {chosen &&
        (chosenReady ? (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            Hồ sơ mới bắt đầu ở giai đoạn Đã nhận.
          </p>
        ) : (
          <p
            role="status"
            className="m-0 text-[0.8125rem] text-muted-foreground"
          >
            Vị trí này chưa có bộ tiêu chí đã duyệt; chọn vị trí khác hoặc duyệt
            bộ tiêu chí ở màn hình Vị trí tuyển dụng.
          </p>
        ))}
      {!chosen && someNotReady && hasReadyPosition && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          Vị trí ghi “chưa có bộ tiêu chí đã duyệt” chưa nhận hồ sơ mới. Duyệt
          bộ tiêu chí ở màn hình Vị trí tuyển dụng rồi quay lại đây.
        </p>
      )}
      {readError && !hideReadError && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
        >
          {readError.record.message}
        </p>
      )}
      {readError && (
        <Button
          type="button"
          variant="outline"
          disabled={disabled || loadingCompanies || loadingPositions}
          onClick={() => {
            void loadCompanies(null);
          }}
        >
          Tải lại lựa chọn
        </Button>
      )}
    </div>
  );
}
