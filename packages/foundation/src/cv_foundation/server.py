"""Strict binding and owner-only stdin shutdown for development API/worker processes."""

import argparse
import socket
import sys
import threading
from collections.abc import Callable
from pathlib import Path

import uvicorn
from fastapi import FastAPI

from cv_foundation import safe_logging
from cv_foundation.settings import Binding, Component, Profile, Settings, load_settings


def uvicorn_config(app: FastAPI, settings: Settings, binding: Binding) -> uvicorn.Config:
    """No access log (URLs carry search text and ids) and no logging configuration of
    uvicorn's own: its error lines reach the `safe_logging` handler on the root logger."""
    return uvicorn.Config(
        app,
        host=binding.host,
        port=binding.port,
        log_level="warning",
        log_config=None,
        access_log=False,
        proxy_headers=False,
        timeout_keep_alive=settings.network.keep_alive_seconds,
        timeout_graceful_shutdown=settings.network.shutdown_timeout_ms // 1000,
    )


def serve(
    app: FastAPI,
    settings: Settings,
    component: Component,
    owned_stdio: bool,
    bound: Callable[[], None] | None = None,
) -> None:
    """Serve on the configured loopback address. `bound` is called once this process holds
    the port, before the first request: an owner that waits for it knows the listener on that
    port is this process and not another program that took the port first.

    Every log line of this process goes through `safe_logging`: uvicorn gets no logging
    configuration of its own, so its 'Exception in ASGI application' reaches the safe handler
    on the root logger and never writes an exception's message (a validation error quotes its
    input) to stderr, which the installed application keeps as logs/api.log."""
    safe_logging.install()
    binding = (
        settings.network.api_binding
        if component == Component.API
        else settings.network.worker_binding
    )
    family = socket.AF_INET6 if binding.host == "::1" else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_STREAM)
    try:
        # Bind once without reuse or a replacement port. The same owned socket reaches uvicorn.
        if sys.platform == "win32":
            # Nobody else may bind this address while it is held, also not with SO_REUSEADDR.
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind((binding.host, binding.port))
        if bound is not None:
            bound()
        server = uvicorn.Server(uvicorn_config(app, settings, binding))
        if owned_stdio:

            def watch_owner() -> None:
                command = sys.stdin.readline()
                if command == "STOP\n" or command == "":
                    server.should_exit = True

            threading.Thread(target=watch_owner, daemon=True).start()
        server.run(sockets=[sock])
    finally:
        sock.close()


def arguments(component: Component) -> tuple[Settings, bool]:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--profile", type=Profile, required=True)
    parser.add_argument("--owned-stdio", action="store_true")
    args = parser.parse_args()
    try:
        settings = load_settings(args.config, args.profile, component)
    except (ValueError, OSError):
        parser.exit(2, "CONFIGURATION_INVALID\n")
    if settings.profile not in {Profile.DEVELOPMENT, Profile.TEST}:
        parser.exit(2, "NATIVE_OR_SERVER_RUNTIME_NOT_QUALIFIED_IN_PHASE_02\n")
    return settings, args.owned_stdio
