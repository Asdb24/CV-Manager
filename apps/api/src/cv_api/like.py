"""The one place that turns what staff typed into a SQL LIKE pattern."""


def like_pattern(text: str) -> str:
    """A pattern for "contains this text": %, _ and the escape character match themselves."""
    literal = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{literal}%"
