import { useEffect, useId, useState } from "react";
import { IconRefresh, IconSearch } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";

/** Search, archive filter and reload of the list of positions. */
export function PositionListSearch({
  search,
  maxLength,
  loading,
  disabled,
  includeArchived,
  onSearch,
  onArchived,
  onRefresh,
}: {
  /** The search the list shows now; the box may hold a newer text not searched yet. */
  search: string;
  maxLength: number | undefined;
  loading: boolean;
  disabled: boolean;
  includeArchived: boolean;
  onSearch: (value: string) => void;
  onArchived: (value: boolean) => void;
  onRefresh: () => void;
}) {
  const id = useId();
  const [query, setQuery] = useState(search);

  useEffect(() => {
    setQuery(search);
  }, [search]);

  return (
    <div className="grid gap-2.5">
      <form
        className="flex items-center gap-2"
        aria-label="Tìm vị trí tuyển dụng"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) onSearch(query);
        }}
      >
        <Label htmlFor={`${id}-search`} className="sr-only">
          Tìm vị trí tuyển dụng
        </Label>
        <Input
          id={`${id}-search`}
          type="search"
          className="min-w-0 flex-1"
          value={query}
          maxLength={maxLength}
          disabled={disabled}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          placeholder="Nhập tên vị trí"
        />
        <Button
          type="submit"
          variant="outline"
          size="icon"
          aria-label="Tìm"
          title="Tìm"
          disabled={disabled}
        >
          <IconSearch className="size-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Tải lại vị trí"
          title="Tải lại vị trí"
          disabled={disabled || loading}
          onClick={onRefresh}
        >
          <IconRefresh className="size-4" aria-hidden="true" />
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Checkbox
            id={`${id}-archived`}
            checked={includeArchived}
            disabled={disabled}
            onCheckedChange={(checked) => {
              onArchived(checked === true);
            }}
          />
          <Label
            htmlFor={`${id}-archived`}
            className="cursor-pointer font-medium"
          >
            Gồm vị trí đã lưu trữ
          </Label>
        </div>
        {search && (
          <Button
            type="button"
            variant="link"
            size="sm"
            disabled={disabled}
            onClick={() => {
              setQuery("");
              onSearch("");
            }}
          >
            Xóa từ khóa vị trí
          </Button>
        )}
      </div>
    </div>
  );
}
