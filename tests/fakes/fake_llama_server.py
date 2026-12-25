"""A stand-in for llama-server, stdlib only, for tests that must never load a real model.

Run as `python fake_llama_server.py <llama-server arguments>`. It accepts exactly the flags the
supervisor passes to the pinned llama-server and exits with status 2 on any other, as the real
server would. It writes its log to --log-file, records there the names of all environment
variables that reached it (`env:`) and exits with status 1 when the -m file is absent. As the
pinned build does, it refuses slot actions (501) unless started with --slot-save-path, and a
prompt longer than -c with 400 exceed_context_size_error (about four bytes per token).

Prompt cache, as the pinned build does it for a hybrid model such as Qwen3.5 (measured on
b11681): the one slot keeps its last chat prompt, a checkpoint END_CHECKPOINT_TOKENS before its
end, and a checkpoint where the last user message of each prompt it read starts, for as long as
the slot's prompt still begins with that text. A chat request with cache_prompt (default: on
unless started with --no-cache-prompt) whose prompt is the same text (the next criterion group
of one CV) reads only those last tokens; any other reads what follows the longest checkpoint its
prompt begins with. So the next CV of the position reads only its own turn, also after a repair
request (one more user turn after the CV turn; r5-batch: cache_n 2570 for the next CV either
way).
`timings.cache_n` says how many tokens it reused and `timings.prompt_n` how many it read.
`timings.prompt_ms` and `predicted_ms` are those counts at fixed rates (PROMPT_TOKENS_PER_S,
GENERATED_TOKENS_PER_S), without waiting.

A chat answer follows the request's `grammar` (ai1.compact_grammar) as the server would: compact
JSON, one criterion per key the grammar pins (status PARTIAL, one CONTEXTUAL quote, what is
missing), a quote cut at the grammar's quote length. An
answer longer than max_tokens (about four bytes per token) is cut there with finish_reason
"length". The scenario comes from FAKE_LLAMA_SCENARIO:

good              well-formed answers
slow_start        /health answers 503 (loading) forever
crash             the process exits on the first model request, without answering
malformed_json    chat content is not JSON
fabricated_quote  chat quotes text that is not in the request
low_margin        systemone: top two probabilities closer than 0.10
argmax_mismatch   systemone: `choice` is not the most probable label
memory_hog        the first model request allocates FAKE_LLAMA_HOG_BYTES and holds it
length            chat: an answer without the closing part (a middle criterion group) is
                  cut off at half its length, finish_reason "length"
unquoted          chat: status PARTIAL with no quote, unless the grammar asks for a quote
                  (a repair request, ai1.repair_request)

FAKE_LLAMA_LOAD_MS adds a 503 loading phase to /health; FAKE_LLAMA_REPLY_DELAY_MS delays every
model answer; FAKE_LLAMA_CRASH_TEXT makes the process exit on a model request that contains it.

Per device, for a process started with -dev (supervisor's GPU backends), each a list such as
`CUDA0,Vulkan1`: FAKE_LLAMA_DEVICE_FAIL exits with status 1 before listening, as a server whose
device cannot be used does; FAKE_LLAMA_DEVICE_CRASH exits on a model request on that device;
FAKE_LLAMA_DEVICE_SLOW_START keeps /health at 503 forever on that device;
FAKE_LLAMA_DEVICE_SLOW delays every model answer by FAKE_LLAMA_SLOW_MS (default 1500), as an
integrated GPU answers; FAKE_LLAMA_DEVICE_SKEW moves 0.05 of systemone probability from the top
label to the one below it; FAKE_LLAMA_DEVICE_JITTER moves 0.001 of it on every second systemone
answer, so two answers in a row are never the same; FAKE_LLAMA_DEVICE_CHAT_HTTP_ERROR answers
HTTP 500 to /v1/chat/completions; FAKE_LLAMA_DEVICE_CHAT_MALFORMED answers invalid JSON to
/v1/chat/completions; FAKE_LLAMA_DEVICE_CHAT_SLOW delays /v1/chat/completions by
FAKE_LLAMA_CHAT_DELAY_MS; FAKE_LLAMA_DEVICE_CHAT_HOG triggers memory_hog on /v1/chat/completions;
FAKE_LLAMA_GPU_CRASH_TEXT exits on a model request containing that text only when started with
-dev.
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
    "length",
    "unquoted",
}
PROMPT_TOKENS_PER_S = 100.0
GENERATED_TOKENS_PER_S = 10.0
END_CHECKPOINT_TOKENS = 4
# How ai1.compact_grammar writes a pinned criterion key and the quote text's string rule.
GRAMMAR_KEY = re.compile(r'\\"criterion_key\\":\\"([a-z][a-z0-9_]*)\\"')
GRAMMAR_QUOTE = re.compile(r'\\"text\\":" quote-string-\d+-(\d+)')
FABRICATED = "Ứng viên có 20 năm kinh nghiệm điều hành dự án vũ trụ."
PAGE_MARKER = re.compile(r"^\W*(?:page|trang)\s+(\d+)\b\W*$", re.IGNORECASE)

_hoard: list[bytes] = []
_log_file: TextIO | None = None


def _env_int(name: str, default: int) -> int:
    return int(os.environ.get(name, str(default)))


def _devices(name: str) -> set[str]:
    return {item for item in os.environ.get(name, "").split(",") if item}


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


def pick_quote(text: str, limit: int) -> dict[str, Any]:
    """A verbatim line of the input, cut at `limit` characters as the grammar cuts it: the
    first with three or more words, else the first."""
    for page, lines in pages_of(text):
        for line in lines:
            if len(line.split()) >= 3 and not line.startswith(("{", "[")):
                return {"page": page, "text": line[:limit], "kind": "CONTEXTUAL"}
    page, lines = pages_of(text)[0]
    return {"page": page, "text": lines[0][:limit], "kind": "CONTEXTUAL"}


def grammar(body: dict[str, Any]) -> str | None:
    value = body.get("grammar")
    return value if isinstance(value, str) else None


def criterion_keys(body: dict[str, Any]) -> list[str]:
    """The criterion keys the grammar pins, in order."""
    return GRAMMAR_KEY.findall(grammar(body) or "") or ["criterion"]


def quote_limit(body: dict[str, Any]) -> int:
    """The quote length of the grammar; 300 without one."""
    found = GRAMMAR_QUOTE.search(grammar(body) or "")
    return int(found.group(1)) if found else 300


def chat_content(body: dict[str, Any], scenario: str) -> str:
    if scenario == "malformed_json":
        return '{"criteria": [ {"criterion_key": '
    user = "\n".join(
        str(m.get("content", "")) for m in body.get("messages", []) if m.get("role") == "user"
    )
    quote = pick_quote(user, quote_limit(body))
    if scenario == "fabricated_quote":
        quote = {"page": 1, "text": FABRICATED, "kind": "CONTEXTUAL"}
    quotes = [] if scenario == "unquoted" and not asks_for_a_quote(body) else [quote]
    criteria = [
        {
            "criterion_key": key,
            "jd_keywords": ["Python"],
            "quotes": quotes,
            "status": "PARTIAL",
            "explanation_vi": "Trích dẫn trên cho thấy ứng viên đáp ứng một phần tiêu chí.",
            "missing_vi": "CV chưa thể hiện quy mô và kết quả của công việc.",
        }
        for key in criterion_keys(body)
    ]
    answer: dict[str, Any] = {"criteria": criteria}
    if closing(body):
        answer |= {
            "summary_vi": "Ứng viên có kinh nghiệm phù hợp với vị trí.",
            "verify_items_vi": ["Xác minh thời gian làm việc tại công ty gần nhất."],
            "interview_questions_vi": ["Bạn đã dùng Python trong dự án nào gần đây?"],
        }
    return json.dumps(answer, ensure_ascii=False, separators=(",", ":"))


def cut_off(body: dict[str, Any], content: str, scenario: str) -> tuple[str, str]:
    """The answer as the server returns it and its finish reason: cut at max_tokens (about
    four bytes per token), or, in the `length` scenario, a middle group's answer at half."""
    data = content.encode("utf-8")
    limit = body.get("max_tokens")
    if isinstance(limit, int) and len(data) // 4 + 1 > limit:
        return data[: max(limit - 1, 0) * 4].decode("utf-8", "ignore"), "length"
    if scenario == "length" and not closing(body):
        return content[: len(content) // 2], "length"
    return content, "stop"


def asks_for_a_quote(body: dict[str, Any]) -> bool:
    """Whether the grammar needs a quote per criterion (ai1.repair_request): its quote list is
    not optional."""
    rules = grammar(body) or ""
    return '"],\\"status\\":"' in rules and ')? "],\\"status\\":"' not in rules


def closing(body: dict[str, Any]) -> bool:
    """Whether the request asks for the closing part; only the last group of a long rubric
    does (ai1.criterion_groups). A request without a grammar gets the whole answer."""
    rules = grammar(body)
    return rules is None or '\\"summary_vi\\":' in rules


def systemone_answers(
    body: dict[str, Any], scenario: str, skewed: bool = False, shift: float = 0.0
) -> dict[str, Any]:
    answers: dict[str, Any] = {}
    for name, question in dict(body.get("questions", {})).items():
        labels = [str(label) for label in dict(question.get("criteria", {}))] or ["1"]
        best = labels[min(3, len(labels) - 1)]
        second = labels[min(2, len(labels) - 1)]
        top, runner_up = (0.40, 0.35) if scenario == "low_margin" else (0.75, 0.10)
        if skewed:
            top, runner_up = top - 0.05, runner_up + 0.05
        top, runner_up = top - shift, runner_up + shift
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


def tokens_of(text: str) -> int:
    return len(text.encode("utf-8")) // 4


def prompt_tokens(body: dict[str, Any]) -> int:
    text = "".join(str(m.get("content", "")) for m in body.get("messages", []))
    return tokens_of(text) + 1


def rendered(body: dict[str, Any]) -> tuple[str, int]:
    """The chat prompt as one text, and where its last user message starts."""
    text, last_user = "", 0
    for message in body.get("messages", []):
        role = str(message.get("role", ""))
        if role == "user":
            last_user = len(text)
        text += f"<{role}>\n{message.get('content', '')}\n"
    return text, last_user


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(
        self, address: tuple[str, int], options: argparse.Namespace, scenario: str
    ) -> None:
        super().__init__(address, Handler)
        self.api_key: str = options.api_key
        self.context: int = options.ctx_size
        self.slots_enabled = options.slot_save_path is not None
        self.cache_default = not options.no_cache_prompt
        # The slot's last chat prompt and its checkpoints: prefixes of it, each where the last
        # user message of a prompt the slot read starts.
        self.last_prompt: str | None = None
        self.checkpoints: list[str] = []
        self.scenario = scenario
        self.started = time.monotonic()
        self.load_s = _env_int("FAKE_LLAMA_LOAD_MS", 0) / 1000
        self.reply_delay_s = _env_int("FAKE_LLAMA_REPLY_DELAY_MS", 0) / 1000
        self.hog_bytes = _env_int("FAKE_LLAMA_HOG_BYTES", 512 * 1024 * 1024)
        self.hog_lock = threading.Lock()
        self.device: str | None = options.device
        if self.device is not None and self.device in _devices("FAKE_LLAMA_DEVICE_SLOW"):
            self.reply_delay_s += _env_int("FAKE_LLAMA_SLOW_MS", 1500) / 1000
        named = set() if self.device is None else {self.device}
        self.device_crash = bool(named & _devices("FAKE_LLAMA_DEVICE_CRASH"))
        self.device_slow_start = bool(named & _devices("FAKE_LLAMA_DEVICE_SLOW_START"))
        self.device_chat_http_error = bool(named & _devices("FAKE_LLAMA_DEVICE_CHAT_HTTP_ERROR"))
        self.device_chat_malformed = bool(named & _devices("FAKE_LLAMA_DEVICE_CHAT_MALFORMED"))
        self.device_chat_delay_s = (
            _env_int("FAKE_LLAMA_CHAT_DELAY_MS", 0) / 1000
            if named & _devices("FAKE_LLAMA_DEVICE_CHAT_SLOW")
            else 0.0
        )
        self.device_chat_hog = bool(named & _devices("FAKE_LLAMA_DEVICE_CHAT_HOG"))
        self.skewed = bool(named & _devices("FAKE_LLAMA_DEVICE_SKEW"))
        self.jitter = bool(named & _devices("FAKE_LLAMA_DEVICE_JITTER"))
        self.answered = 0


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
        return (
            server.scenario == "slow_start"
            or server.device_slow_start
            or (time.monotonic() - server.started < server.load_s)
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

    def model_request(self, body: dict[str, Any], *, chat: bool = False) -> None:
        scenario = self.server.scenario
        serialized = json.dumps(body, ensure_ascii=False)
        trigger = os.environ.get("FAKE_LLAMA_CRASH_TEXT")
        gpu_trigger = os.environ.get("FAKE_LLAMA_GPU_CRASH_TEXT")
        if (
            scenario == "crash"
            or self.server.device_crash
            or (trigger and trigger in serialized)
            or (self.server.device is not None and gpu_trigger and gpu_trigger in serialized)
        ):
            os._exit(3)
        if scenario == "memory_hog" or (chat and self.server.device_chat_hog):
            with self.server.hog_lock:
                if not _hoard:
                    # Written, not just reserved, so the pages count in the working set.
                    _hoard.append(b"\x01" * self.server.hog_bytes)
            time.sleep(60)
        delay = self.server.reply_delay_s + (self.server.device_chat_delay_s if chat else 0.0)
        if delay > 0:
            time.sleep(delay)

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
            text, last_user = rendered(body)
            cached = 0
            last = self.server.last_prompt
            kept = [point for point in self.server.checkpoints if text.startswith(point)]
            if body.get("cache_prompt", self.server.cache_default) and last is not None:
                if text == last:
                    cached = max(tokens - END_CHECKPOINT_TOKENS, 0)
                elif kept:
                    cached = tokens_of(max(kept, key=len))
            # Checkpoints past the point where the new prompt differs are gone.
            here = text[:last_user]
            self.server.last_prompt = text
            self.server.checkpoints = [*(point for point in kept if point != here), here]
            self.model_request(body, chat=True)
            if self.server.device_chat_http_error:
                self.error(500, "Device request failed", "server_error")
                return
            scenario = (
                "malformed_json" if self.server.device_chat_malformed else self.server.scenario
            )
            content, finish = cut_off(body, chat_content(body, scenario), scenario)
            generated = tokens_of(content) + 1
            read = tokens - cached
            self.reply(
                200,
                {
                    "object": "chat.completion",
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": finish,
                            "message": {"role": "assistant", "content": content},
                        }
                    ],
                    "usage": {
                        "prompt_tokens": tokens,
                        "completion_tokens": generated,
                        "total_tokens": tokens + generated,
                    },
                    "timings": {
                        "cache_n": cached,
                        "prompt_n": read,
                        "prompt_ms": read / PROMPT_TOKENS_PER_S * 1000,
                        "predicted_n": generated,
                        "predicted_ms": generated / GENERATED_TOKENS_PER_S * 1000,
                    },
                },
            )
        elif url.path == "/v1/systemone":
            self.model_request(body)
            self.server.answered += 1
            state = str(body.get("state", ""))
            self.reply(
                200,
                {
                    "answers": systemone_answers(
                        body,
                        self.server.scenario,
                        self.server.skewed,
                        0.001 if self.server.jitter and self.server.answered % 2 else 0.0,
                    ),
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
    parser.add_argument("-tb", "--threads-batch", type=int)
    parser.add_argument("-fa", "--flash-attn", choices=["on", "off", "auto"])
    parser.add_argument("-np", "--parallel", type=int, required=True)
    parser.add_argument("-ngl", "--n-gpu-layers", type=int, required=True)
    parser.add_argument("--api-key", required=True)
    parser.add_argument("--log-file")
    parser.add_argument("--log-colors", choices=["on", "off", "auto"])
    parser.add_argument("--cache-ram", type=int)
    parser.add_argument("--slot-save-path")
    parser.add_argument("-dev", "--device")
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
    if options.device is not None and options.device in _devices("FAKE_LLAMA_DEVICE_FAIL"):
        log(f"invalid device: {options.device}")
        return 1
    server = Server((options.host, options.port), options, scenario)
    log(f"listening on {options.host}:{options.port} ({scenario})")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
