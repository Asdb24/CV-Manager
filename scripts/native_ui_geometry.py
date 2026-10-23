"""Measure or close only the owned development shell PID supplied by UI acceptance."""

import argparse
import ctypes
import json
import platform
from ctypes import wintypes
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--pid", type=int, required=True)
parser.add_argument("--close", action="store_true")
args = parser.parse_args()
if args.pid <= 0 or platform.system() != "Windows":
    raise ValueError("OWNED_WINDOWS_PID_REQUIRED")
root = Path(__file__).resolve().parent.parent
configuration = json.loads(
    (root / "apps/desktop/src-tauri/tauri.conf.json").read_text(encoding="utf-8")
)
expected_title = configuration["app"]["windows"][0]["title"]
user = ctypes.WinDLL("user32", use_last_error=True)
user.SetThreadDpiAwarenessContext.argtypes = [ctypes.c_void_p]
user.SetThreadDpiAwarenessContext.restype = ctypes.c_void_p
if not user.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4)):
    raise OSError("DPI_MEASUREMENT_CONTEXT_UNAVAILABLE")
user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user.IsWindowVisible.argtypes = [wintypes.HWND]
callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
windows: list[int] = []


@callback_type
def visit(hwnd: int, _: int) -> bool:
    pid = wintypes.DWORD()
    user.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if pid.value == args.pid and user.IsWindowVisible(hwnd):
        title = ctypes.create_unicode_buffer(512)
        user.GetWindowTextW(hwnd, title, len(title))
        if title.value == expected_title:
            windows.append(hwnd)
    return True


user.EnumWindows.argtypes = [callback_type, wintypes.LPARAM]
user.EnumWindows(visit, 0)
if len(windows) != 1:
    raise ValueError("ONE_OWNED_VISIBLE_SHELL_REQUIRED")
hwnd = windows[0]
if args.close:
    user.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    if not user.PostMessageW(hwnd, 0x0010, 0, 0):
        raise OSError("OWNED_WINDOW_CLOSE_FAILED")
    print(json.dumps({"pid": args.pid, "hwnd": hwnd, "close_requested": True}))
else:
    user.GetClientRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user.GetDpiForWindow.argtypes = [wintypes.HWND]
    user.GetDpiForWindow.restype = wintypes.UINT
    client = wintypes.RECT()
    outer = wintypes.RECT()
    if not user.GetClientRect(hwnd, ctypes.byref(client)) or not user.GetWindowRect(
        hwnd, ctypes.byref(outer)
    ):
        raise OSError("OWNED_WINDOW_GEOMETRY_UNAVAILABLE")
    dpi = user.GetDpiForWindow(hwnd)
    if not dpi:
        raise OSError("OWNED_WINDOW_DPI_UNAVAILABLE")
    print(
        json.dumps(
            {
                "pid": args.pid,
                "hwnd": hwnd,
                "title": expected_title,
                "visible": True,
                "dpi": dpi,
                "display_scale": dpi / 96,
                "client_physical_pixels": [client.right - client.left, client.bottom - client.top],
                "client_logical_pixels": [
                    (client.right - client.left) * 96 / dpi,
                    (client.bottom - client.top) * 96 / dpi,
                ],
                "outer_physical_pixels": [outer.right - outer.left, outer.bottom - outer.top],
                "windows_version": platform.win32_ver(),
                "method": "Read-only Win32 client rectangle/DPI for own spawned PID and title",
            },
            ensure_ascii=False,
        )
    )
