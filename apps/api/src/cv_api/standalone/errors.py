"""What a standalone command reports when it cannot finish."""


class StandaloneError(Exception):
    """A stable code for the shell to show. It never carries a secret, and a command that
    raises it has left nothing half-written that the next run cannot continue from."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code
