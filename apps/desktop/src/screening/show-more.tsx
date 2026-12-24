import { Button } from "@cv/ui/components/ui/button";

/** How many rows each screening list or group renders at a time so large batches stay responsive. */
export const GROUP_PAGE_SIZE = 50;

/** Renders "Hiện thêm {step} {unit}" while more rows remain in a paginated list or group. */
export function ShowMoreRows({
  remaining,
  unit = "hồ sơ",
  onMore,
}: {
  remaining: number;
  unit?: string;
  onMore: () => void;
}) {
  if (remaining <= 0) return null;
  const step = Math.min(remaining, GROUP_PAGE_SIZE);
  return (
    <div>
      <Button type="button" variant="outline" size="sm" onClick={onMore}>
        Hiện thêm {String(step)} {unit}
      </Button>
    </div>
  );
}
