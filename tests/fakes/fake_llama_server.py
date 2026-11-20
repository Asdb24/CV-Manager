"""A stand-in for llama-server, stdlib only, for tests that must never load a real model.

Run as `python fake_llama_server.py <llama-server arguments>`. It accepts exactly the flags the
supervisor passes to the pinned llama-server and exits with status 2 on any other, as the real
server would. It writes its log to --log-file, records there the names of all environment
variables that reached it (`env:`) and exits with status 1 when the -m file is absent. As the
pinned build does, it refuses slot actions (501) unless started with --slot-save-path, and a
prompt longer than -c with 400 exceed_context_size_error (about four bytes per token). The
scenario comes from FAKE_LLAMA_SCENARIO:

good              well-formed answers
slow_start        /health answers 503 (loading) forever
crash             the process exits on the first model request, without answering
malformed_json    chat content is not JSON
fabricated_quote  chat quotes text that is not in the request
low_margin        systemone: top two probabilities closer than 0.10
argmax_mismatch   systemone: `choice` is not the most probable label
memory_hog        the first model request allocates FAKE_LLAMA_HOG_BYTES and holds it

FAKE_LLAMA_LOAD_MS adds a 503 loading phase to /health; FAKE_LLAMA_REPLY_DELAY_MS delays every
model answer.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, TextIO
from urllib.parse import parse_qs, urlsplit

SCENARIOS = {
    "good",
    "slow_start",
    "crash",
    "malformed_json",
    "fabricated_quote",
    "low_margin",
    "argmax_mismatch",
    "memory_hog",
}
FABRICATED = "Ứng viên có 20 năm kinh nghiệm điều hành dự án vũ trụ."
PAGE_MARKER = re.compile(r"^\W*(?:page|trang)\s+(\d+)\b\W*$", re.IGNORECASE)

_hoard: list[bytes] = []
_log_file: TextIO | None = None


def _env_int(name: str, default: int) -> int:
    return int(os.environ.get(name, str(default)))


def pages_of(text: str) -> list[tuple[int, list[str]]]:
    """Split the user message at lines such as `[Trang 2]` or `--- page 2 ---`."""
    pages: list[tuple[int, list[str]]] = [(1, [])]
    for line in text.splitlines():
        marker = PAGE_MARKER.match(line.strip())
        if marker:
            pages.append((int(marker.group(1)), []))
        elif line.strip():
            pages[-1][1].append(line.strip())
    return [page for page in pages if page[1]] or [(1, [text.strip() or "trống"])]


def pick_quote(text: str) -> dict[str, Any]:
    """A verbatim line of the input: the first with three or more words, else the first."""
    for page, lines in pages_of(text):
        for line in lines:
            if len(line.split()) >= 3 and not line.startswith(("{", "[")):
                return {"page": page, "text": line[:300]}
    page, lines = pages_of(text)[0]
    return {"page": page, "text": lines[0][:300]}


def criterion_keys(body: dict[str, Any]) -> list[str]:
    try:
        schema = body["response_format"]["json_schema"]["schema"]
        keys = schema["properties"]["criteria"]["items"]["properties"]["criterion_key"]["enum"]
    except (KeyError, TypeError):
        return ["criterion"]
    return [str(key) for key in keys] or ["criterion"]


def chat_content(body: dict[str, Any], scenario: str) -> str:
    if scenario == "malformed_json":
        return '{"criteria": [ {"criterion_key": '
    user = "\n".join(
        str(m.get("content", "")) for m in body.get("messages", []) if m.get("role") == "user"
    )
    quote = pick_quote(user)
    if scenario == "fabricated_quote":
        quote = {"page": 1, "text": FABRICATED}
    criteria = [
        {
            "criterion_key": key,
            "jd_keywords": ["Python"],
            "quotes": [quote],
            "explanation_vi": "Trích dẫn trên cho thấy ứng viên đáp ứng một phần tiêu chí.",
        }
        for key in criterion_keys(body)
    ]
    return json.dumps(
        {
            "criteria": criteria,
            "summary_vi": "Ứng viên có kinh nghiệm phù hợp với vị trí.",
            "verify_items_vi": ["Xác minh thời gian làm việc tại công ty gần nhất."],
            "interview_questions_vi": ["Bạn đã dùng Python trong dự án nào gần đây?"],
        },
        ensure_ascii=False,
    )


def systemone_answers(body: dict[str, Any], scenario: str) -> dict[str, Any]:
    answers: dict[str, Any] = {}
    for name, question in dict(body.get("questions", {})).items():
        labels = [str(label) for label in dict(question.get("criteria", {}))] or ["1"]
        best = labels[min(3, len(labels) - 1)]
        second = labels[min(2, len(labels) - 1)]
        top, runner_up = (0.40, 0.35) if scenario == "low_margin" else (0.75, 0.10)
        rest = (1 - top - runner_up) / max(len(labels) - 2, 1)
        probabilities = {label: rest for label in labels}
        probabilities[best], probabilities[second] = top, runner_up
        if len(labels) == 1:
            probabilities = {best: 1.0}
        choice = second if scenario == "argmax_mismatch" else best
        answers[name] = {
            "type": "choice",
            "choice": choice,
            "confidence": probabilities[choice],
            "probabilities": probabilities,
        }
    return answers


def prompt_tokens(body: dict[str, Any]) -> int:
    text = "".join(str(m.get("content", "")) for m in body.get("messages", []))
    return len(text.encode("utf-8")) // 4 + 1


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(
        self, address: tuple[str, int], options: argparse.Namespace, scenario: str
    ) -> None:
        super().__init__(address, Handler)
        self.api_key: str = options.api_key
        self.context: int = options.ctx_size
        self.slots_enabled = options.slot_save_path is not None
        self.scenario = scenario
        self.started = time.monotonic()
        self.load_s = _env_int("FAKE_LLAMA_LOAD_MS", 0) / 1000
        self.reply_delay_s = _env_int("FAKE_LLAMA_REPLY_DELAY_MS", 0) / 1000
        self.hog_bytes = _env_int("FAKE_LLAMA_HOG_BYTES", 512 * 1024 * 1024)
        self.hog_lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    server: Server
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        log(format % args)

    def reply(self, status: int, value: dict[str, Any]) -> None:
        data = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def error(self, status: int, message: str, kind: str) -> None:
        self.reply(status, {"error": {"code": status, "message": message, "type": kind}})

    def authorized(self) -> bool:
        if self.headers.get("Authorization") == "Bearer " + self.server.api_key:
            return True
        self.error(401, "Invalid API Key", "authentication_error")
        return False

    def loading(self) -> bool:
        server = self.server
        return server.scenario == "slow_start" or (
            time.monotonic() - server.started < server.load_s
        )

    def body(self) -> dict[str, Any] | None:
        length = int(self.headers.get("Content-Length", "0"))
        try:
            value = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            return None
        return value if isinstance(value, dict) else None

    def do_GET(self) -> None:
        if urlsplit(self.path).path != "/health":
            self.error(404, "File Not Found", "not_found_error")
        elif self.loading():
            self.error(503, "Loading model", "unavailable_error")
        else:
            self.reply(200, {"status": "ok"})

    def model_request(self) -> None:
        scenario = self.server.scenario
        if scenario == "crash":
            os._exit(3)
        if scenario == "memory_hog":
            with self.server.hog_lock:
                if not _hoard:
                    # Written, not just reserved, so the pages count in the working set.
                    _hoard.append(b"\x01" * self.server.hog_bytes)
            time.sleep(60)
        time.sleep(self.server.reply_delay_s)

    def do_POST(self) -> None:
        if not self.authorized():
            return
        if self.loading():
            self.error(503, "Loading model", "unavailable_error")
            return
        url = urlsplit(self.path)
        body = self.body()
        if body is None:
            self.error(400, "Invalid JSON", "invalid_request_error")
            return
        if url.path == "/v1/chat/completions":
            tokens = prompt_tokens(body)
            if tokens >= self.server.context:
                message = (
                    f"request ({tokens} tokens) exceeds the available context size "
                    f"({self.server.context} tokens), try increasing it"
                )
                self.error(400, message, "exceed_context_size_error")
                return
            self.model_request()
            content = chat_content(body, self.server.scenario)
            self.reply(
                200,
                {
                    "object": "chat.completion",
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": "stop",
                            "message": {"role": "assistant", "content": content},
                        }
                    ],
                    "usage": {
                        "prompt_tokens": tokens,
                        "completion_tokens": 1,
                        "total_tokens": tokens + 1,
                    },
                },
            )
        elif url.path == "/v1/systemone":
            self.model_request()
            state = str(body.get("state", ""))
            self.reply(
                200,
                {
                    "answers": systemone_answers(body, self.server.scenario),
                    "usage": {"input_tokens": len(state.encode("utf-8")) // 4 + 1},
                },
            )
        elif url.path == "/tokenize":
            content = str(body.get("content", ""))
            self.reply(200, {"tokens": list(range(len(content.encode("utf-8")) // 4 + 1))})
        elif url.path.startswith("/slots/") and not self.server.slots_enabled:
            message = "This server does not support slots action. Start it with `--slot-save-path`"
            self.error(501, message, "not_supported_error")
        elif url.path == "/slots/0" and parse_qs(url.query).get("action") == ["erase"]:
            self.reply(200, {"id_slot": 0, "n_erased": 0})
        else:
            self.error(404, "File Not Found", "not_found_error")


def arguments() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    parser.add_argument("-m", "--model", required=True)
    parser.add_argument("--host", required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("-c", "--ctx-size", type=int, required=True)
    parser.add_argument("-t", "--threads", type=int, required=True)
    parser.add_argument("-np", "--parallel", type=int, required=True)
    parser.add_argument("-ngl", "--n-gpu-layers", type=int, required=True)
    parser.add_argument("--api-key", required=True)
    parser.add_argument("--log-file")
    parser.add_argument("--log-colors", choices=["on", "off", "auto"])
    parser.add_argument("--cache-ram", type=int)
    parser.add_argument("--slot-save-path")
    for flag in [
        "--no-repack",
        "--no-warmup",
        "--no-webui",
        "--offline",
        "--no-cache-prompt",
        "--jinja",
    ]:
        parser.add_argument(flag, action="store_true")
    return parser


def log(line: str) -> None:
    sys.stderr.write(f"fake-llama: {line}\n")
    sys.stderr.flush()
    if _log_file is not None:
        _log_file.write(line + "\n")
        _log_file.flush()


def main(argv: list[str]) -> int:
    global _log_file
    options = arguments().parse_args(argv)
    if options.log_file:
        _log_file = open(options.log_file, "w", encoding="utf-8")
    log("env: " + ",".join(sorted(os.environ)))
    if not os.path.isfile(options.model):
        log(f"model not found: {options.model}")
        return 1
    scenario = os.environ.get("FAKE_LLAMA_SCENARIO", "good")
    if scenario not in SCENARIOS:
        log(f"unknown scenario {scenario}")
        return 2
    server = Server((options.host, options.port), options, scenario)
    log(f"listening on {options.host}:{options.port} ({scenario})")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
