"""One rule for a point in time a client sends: it names its zone and exists in UTC."""

from datetime import UTC, datetime


def utc_instant(value: datetime) -> datetime:
    """Refuse a time without a zone, and one at the edge of the calendar whose UTC form
    falls outside the years a datetime can hold: neither can be stored and read back."""
    if value.utcoffset() is None:
        raise ValueError("TIMESTAMP_INVALID")
    try:
        value.astimezone(UTC)
    except OverflowError:
        raise ValueError("TIMESTAMP_INVALID") from None
    return value
