"""Loopback ports for the private PostgreSQL and API of this installation."""

from __future__ import annotations

import secrets
import socket

from cv_api.standalone.errors import StandaloneError

# Below 49152: Windows (Hyper-V, WSL) reserves blocks of the dynamic range and can take a
# different block after each restart. Above the registered services people usually run.
LOWEST, HIGHEST = 20000, 48999
ATTEMPTS = 200


def free(port: int) -> bool:
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        probe.bind(("127.0.0.1", port))
    except OSError:
        return False
    finally:
        probe.close()
    return True


def choose(preferred: int | None, taken: frozenset[int] = frozenset()) -> int:
    """The port used last time when it can still be bound, otherwise another free one.

    A probe cannot reserve a port: the caller still has to cope with losing it to another
    program before its own server binds.
    """
    if (
        preferred is not None
        and LOWEST <= preferred <= HIGHEST
        and preferred not in taken
        and free(preferred)
    ):
        return preferred
    for _ in range(ATTEMPTS):
        port = LOWEST + secrets.randbelow(HIGHEST - LOWEST + 1)
        if port not in taken and free(port):
            return port
    raise StandaloneError("LOOPBACK_PORT_UNAVAILABLE")
