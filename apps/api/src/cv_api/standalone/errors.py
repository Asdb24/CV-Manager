"""What a standalone command reports when it cannot finish."""

import errno

ERROR_HANDLE_DISK_FULL, ERROR_DISK_FULL = 39, 112


def no_room(error: OSError) -> bool:
    """Whether a write failed because the drive is full. A Windows call says so by its own
    code; a write through Python's file objects has only errno."""
    return error.errno == errno.ENOSPC or getattr(error, "winerror", None) in {
        ERROR_HANDLE_DISK_FULL,
        ERROR_DISK_FULL,
    }


class StandaloneError(Exception):
    """A stable code for the shell to show. It never carries a secret, and a command that
    raises it has left nothing half-written that the next run cannot continue from."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code
