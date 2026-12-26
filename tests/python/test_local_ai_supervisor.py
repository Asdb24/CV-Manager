"""The model supervisor against a stand-in llama-server. No test loads a real model."""

import json
import os
import socket
import string
import subprocess
import sys
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from cv_foundation.settings import LocalAISettings
from cv_worker.local_ai import supervisor as supervisor_module
from cv_worker.local_ai.manifest import LocalAIManifest
from cv_worker.local_ai.supervisor import (
    CHILD_ENV_NAMES,
    PATH_NAME,
    LocalAIError,
    LocalAIPaths,
    ModelFile,
    ModelRole,
    StopSignal,
    Supervisor,
    listener_owned_by,
    popen_launcher,
)

ROOT = Path(__file__).resolve().parents[2]
FAKE = ROOT / "tests/fakes/fake_llama_server.py"
# The venv python.exe on Windows is a redirector that runs the real interpreter as a child;
# memory is measured on the started process, so start the real interpreter directly.
PYTHON = str(getattr(sys, "_base_executable", sys.executable))
MIB = 1024 * 1024


def settings(**changes: Any) -> LocalAISettings:
    raw = json.loads((ROOT / "infra/config/test.json").read_text(encoding="utf-8"))["local_ai"]
    return LocalAISettings.model_validate({**raw, "startup_timeout_ms": 20000, **changes})


@pytest.fixture
def paths(tmp_path: Path) -> LocalAIPaths:
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    (runtime / "server.exe").write_bytes(b"never started")
    models: dict[ModelRole, ModelFile] = {}
    for role in ModelRole:
        path = tmp_path / f"{role.value}.gguf"
        path.write_bytes(b"synthetic model")
        models[role] = ModelFile(path=path, bytes=16)
    return LocalAIPaths(server=runtime / "server.exe", models=models, log_root=tmp_path / "logs")


class FakeLauncher:
    """Runs the stand-in in place of the runtime and checks no two model processes overlap."""

    def __init__(self, scenario: str = "good", **env: str) -> None:
        self.scenario = scenario
        self.env = env
        self.calls: list[tuple[list[str], dict[str, str]]] = []
        self.processes: list[subprocess.Popen[bytes]] = []

    def __call__(self, argv: list[str], env: dict[str, str]) -> subprocess.Popen[bytes]:
        assert all(p.poll() is not None for p in self.processes), "two model processes alive"
        self.calls.append((argv, env))
        child_env = {**env, "FAKE_LLAMA_SCENARIO": self.scenario, **self.env}
        process = popen_launcher([PYTHON, "-I", str(FAKE), *argv[1:]], child_env)
        self.processes.append(process)
        return process

    def all_exited(self) -> bool:
        return all(p.poll() is not None for p in self.processes)


def option(argv: list[str], name: str) -> str:
    return argv[argv.index(name) + 1]


def logged_env(log: Path) -> set[str]:
    """The variable names the stand-in saw, from its `env:` log line."""
    [line] = [x for x in log.read_text(encoding="utf-8").splitlines() if x.startswith("env: ")]
    return {name for name in line.removeprefix("env: ").split(",") if name}


def chat(user: str) -> dict[str, object]:
    return {
        "messages": [{"role": "user", "content": user}],
        "temperature": 0,
        "chat_template_kwargs": {"enable_thinking": False},
    }


SYSTEMONE: dict[str, object] = {
    "state": "{}",
    "questions": {
        "level": {
            "type": "choice",
            "instructions": "Chọn mức phù hợp nhất.",
            "criteria": {str(n): f"Mức {n}" for n in range(1, 6)},
        }
    },
    "cache_prompt": False,
}


def test_roles_run_one_after_another_with_pinned_flags(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_LOAD_MS="300")
    supervisor = Supervisor(settings(), paths, launcher)
    with supervisor.model(ModelRole.AI1) as client:
        answer = client.post("/v1/chat/completions", chat("Trang 1\n3 năm lập trình Python"), 10)
    first = supervisor.last_run
    with supervisor.model(ModelRole.AI2) as client:
        decision = client.post("/v1/systemone", SYSTEMONE, 10)
        # As the pinned build: no slot actions without --slot-save-path.
        with pytest.raises(LocalAIError):
            client.post("/slots/0?action=erase", {}, 10)
    assert launcher.all_exited() and len(launcher.processes) == 2

    choices = answer["choices"]
    assert isinstance(choices, list)
    content = json.loads(choices[0]["message"]["content"])
    assert content["criteria"][0]["quotes"] == [
        {"page": 1, "text": "3 năm lập trình Python", "kind": "CONTEXTUAL"}
    ]
    answers = decision["answers"]
    assert isinstance(answers, dict) and answers["level"]["choice"] == "4"

    (ai1, _), (ai2, _) = launcher.calls
    assert ai1[0] == str(paths.server) and option(ai1, "-m") == str(
        paths.models[ModelRole.AI1].path
    )
    assert option(ai1, "-c") == "16384" and option(ai2, "-c") == "8192"
    assert option(ai1, "--host") == "127.0.0.1" and option(ai1, "-t") == "8"
    # Generation and prompt threads and flash attention come from the settings.
    for argv in [ai1, ai2]:
        assert (option(argv, "-tb"), option(argv, "-fa")) == ("16", "on")
    other = Supervisor(settings(threads=4, threads_batch=12, flash_attention="off"), paths)
    argv = other.argv(ModelRole.AI1, 1, "k")
    assert (option(argv, "-t"), option(argv, "-tb"), option(argv, "-fa")) == ("4", "12", "off")
    # AI 1 keeps its slot's prompt cache for the next CV; AI 2 stays cold.
    assert "--no-cache-prompt" not in ai1 and "--no-cache-prompt" in ai2
    assert option(ai1, "-np") == "1" and option(ai1, "-ngl") == "0"
    for flag in ["--no-repack", "--no-warmup", "--no-webui", "--offline", "--jinja"]:
        assert flag in ai1
    assert option(ai1, "--cache-ram") == "0" and option(ai1, "--log-colors") == "off"
    assert option(ai1, "--api-key") != option(ai2, "--api-key")
    # Hex: a key starting with "-" would read as an option.
    for argv in [ai1, ai2]:
        key = option(argv, "--api-key")
        assert len(key) == 64 and set(key) <= set(string.hexdigits)
    assert first is not None and first.role == ModelRole.AI1 and first.code is None
    assert first.load_ms is not None and first.load_ms >= 300
    assert first.peak_working_set_bytes is not None and first.peak_working_set_bytes > 0
    # The server's own log, and its console output beside it; nothing goes through a pipe.
    assert option(ai1, "--log-file") == str(paths.log_root / "ai1.log")
    server_log = (paths.log_root / "ai1.log").read_text(encoding="utf-8")
    assert server_log.count("listening") == 1
    allowed = {*CHILD_ENV_NAMES, PATH_NAME, "FAKE_LLAMA_SCENARIO", "FAKE_LLAMA_LOAD_MS"}
    assert {name.upper() for name in logged_env(paths.log_root / "ai1.log")} <= allowed
    assert b"listening" in (paths.log_root / "ai1.console.log").read_bytes()


def test_threads_wait_for_the_running_model(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher()
    supervisor = Supervisor(settings(), paths, launcher)
    errors: list[BaseException] = []

    def use(role: ModelRole) -> None:
        try:
            with supervisor.model(role) as client:
                client.post("/tokenize", {"content": "xin chào"}, 10)
                time.sleep(0.3)
        except BaseException as error:
            errors.append(error)

    threads = [threading.Thread(target=use, args=(role,)) for role in [*ModelRole, *ModelRole]]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == [] and len(launcher.processes) == 4 and launcher.all_exited()


def test_start_timeout_kills_the_loading_process(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher("slow_start")
    supervisor = Supervisor(settings(startup_timeout_ms=1500), paths, launcher)
    started = time.monotonic()
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1):
        pass
    assert caught.value.code == "AI_START_TIMEOUT"
    assert 1.4 < time.monotonic() - started < 10 and launcher.all_exited()
    assert supervisor.last_run is not None and supervisor.last_run.load_ms is None


def test_crash_during_a_request(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher("crash")
    supervisor = Supervisor(settings(), paths, launcher)
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI2) as client:
        client.post("/v1/systemone", SYSTEMONE, 10)
    assert caught.value.code == "AI_CRASHED" and launcher.all_exited()
    assert caught.value.message_vi == "Tiến trình mô hình AI dừng bất thường."
    assert supervisor.last_run is not None and supervisor.last_run.code == "AI_CRASHED"


def test_request_timeout(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_REPLY_DELAY_MS="5000")
    supervisor = Supervisor(settings(), paths, launcher)
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1) as client:
        client.post("/v1/chat/completions", chat("Python"), 0.5)
    assert caught.value.code == "AI_TIMEOUT" and launcher.all_exited()


def test_memory_ceiling_kills_the_model(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher("memory_hog", FAKE_LLAMA_HOG_BYTES=str(400 * MIB))
    supervisor = Supervisor(settings(peak_working_set_bytes=150 * MIB), paths, launcher)
    started = time.monotonic()
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1) as client:
        client.post("/v1/chat/completions", chat("Python"), 30)
    assert caught.value.code == "AI_MEMORY_LIMIT" and launcher.all_exited()
    assert time.monotonic() - started < 20
    report = supervisor.last_run
    assert report is not None and report.code == "AI_MEMORY_LIMIT"
    assert report.peak_working_set_bytes is not None
    assert report.peak_working_set_bytes > 150 * MIB


def test_memory_admission_before_loading(paths: LocalAIPaths) -> None:
    huge = ModelFile(path=paths.models[ModelRole.AI1].path, bytes=2**60)
    paths = paths.model_copy(update={"models": {**paths.models, ModelRole.AI1: huge}})
    launcher = FakeLauncher()
    supervisor = Supervisor(settings(), paths, launcher)
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1):
        pass
    assert caught.value.code == "AI_MEMORY_UNAVAILABLE" and launcher.calls == []
    with supervisor.model(ModelRole.AI2) as client:
        client.post("/tokenize", {"content": "x"}, 10)


def test_exception_inside_the_block_kills_and_releases(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher()
    supervisor = Supervisor(settings(), paths, launcher)
    with pytest.raises(ValueError, match="caller"), supervisor.model(ModelRole.AI1):
        raise ValueError("caller")
    assert launcher.all_exited()
    with supervisor.model(ModelRole.AI1) as client:
        client.post("/tokenize", {"content": "x"}, 10)
    with pytest.raises(RuntimeError):
        client.post("/tokenize", {"content": "x"}, 10)
    assert launcher.all_exited() and len(launcher.processes) == 2


def test_stop_interrupts_the_running_model(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher(FAKE_LLAMA_REPLY_DELAY_MS="20000")
    supervisor = Supervisor(settings(), paths, launcher)
    timer = threading.Timer(1.0, supervisor.stop)
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1) as client:
        timer.start()
        client.post("/v1/chat/completions", chat("Python"), 30)
    timer.join()
    assert caught.value.code == "AI_INTERRUPTED" and launcher.all_exited()


def test_child_environment_is_an_allowlist(
    paths: LocalAIPaths, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    leaks = ["LLAMA_ARG_CTX_SIZE", "HF_TOKEN", "GGML_BACKEND_PATH", "CV_DEV_DATABASE"]
    for name in leaks:
        monkeypatch.setenv(name, "leak")
    launcher = FakeLauncher()
    with Supervisor(settings(), paths, launcher).model(ModelRole.AI1):
        pass
    ((_, env),) = launcher.calls
    assert {name.upper() for name in env} <= {*CHILD_ENV_NAMES, PATH_NAME}
    assert env[PATH_NAME] == str(paths.server.parent)
    assert "SYSTEMROOT" in {name.upper() for name in env}
    seen = {name.upper() for name in logged_env(paths.log_root / "ai1.log")}
    assert not seen & set(leaks)
    assert seen <= {*CHILD_ENV_NAMES, PATH_NAME, "FAKE_LLAMA_SCENARIO"}

    # popen_launcher drops option, credential and backend variables on its own too, and runs
    # the program in its own folder.
    log_path = tmp_path / "env.log"
    script = "import json, os; print(json.dumps([sorted(os.environ), os.getcwd()]))"
    passed = {**env, "LLAMA_ARG_THREADS": "64", "hf_token": "leak", "Ggml_Backend_Path": "x"}
    argv = [PYTHON, "-I", "-c", script, "--log-file", str(log_path)]
    popen_launcher(argv, passed).wait(30)
    names, cwd = json.loads((tmp_path / "env.console.log").read_text(encoding="utf-8"))
    assert PATH_NAME in {name.upper() for name in names}
    assert not [n for n in names if n.upper().startswith(("LLAMA_", "HF_", "GGML_"))]
    assert Path(cwd) == Path(PYTHON).parent


def test_missing_files_never_start_a_process(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher()
    supervisor = Supervisor(settings(), paths, launcher)
    paths.models[ModelRole.AI2].path.unlink()
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI2):
        pass
    assert caught.value.code == "AI_MODEL_MISSING"
    paths.server.unlink()
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1):
        pass
    assert caught.value.code == "AI_RUNTIME_MISSING" and launcher.calls == []


def test_the_preflight_runs_before_every_start_and_can_refuse_it(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher()
    checked: list[tuple[ModelRole, int]] = []
    refused = {ModelRole.AI2}

    def preflight(role: ModelRole, _stop: StopSignal) -> None:
        checked.append((role, len(launcher.calls)))
        if role in refused:
            raise LocalAIError("AI_MODEL_CORRUPT")

    supervisor = Supervisor(settings(), paths, launcher, preflight=preflight)
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI2):
        pass
    assert caught.value.code == "AI_MODEL_CORRUPT" and launcher.calls == []
    assert supervisor.last_run is not None and supervisor.last_run.code == "AI_MODEL_CORRUPT"
    with supervisor.model(ModelRole.AI1):
        pass
    # Each start is checked again, before its process is launched.
    assert checked == [(ModelRole.AI2, 0), (ModelRole.AI1, 0)] and len(launcher.calls) == 1
    assert launcher.all_exited()


def test_a_stop_during_the_preflight_starts_no_process(paths: LocalAIPaths) -> None:
    """Hashing a model takes seconds; a stop asked for meanwhile must not launch it after."""
    launcher = FakeLauncher()
    supervisor: Supervisor

    def preflight(_role: ModelRole, _stop: StopSignal) -> None:
        supervisor.stop()

    supervisor = Supervisor(settings(), paths, launcher, preflight=preflight)
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1):
        pass
    assert caught.value.code == "AI_INTERRUPTED" and launcher.calls == []
    assert supervisor.last_run is not None and supervisor.last_run.code == "AI_INTERRUPTED"


def test_an_unknown_flag_stops_the_stand_in(paths: LocalAIPaths) -> None:
    """The stand-in rejects flags the pinned server would not get, so argv drift is caught."""

    def launcher(argv: list[str], env: dict[str, str]) -> subprocess.Popen[bytes]:
        return popen_launcher([PYTHON, "-I", str(FAKE), *argv[1:], "--no-such-flag"], env)

    with (
        pytest.raises(LocalAIError) as caught,
        Supervisor(settings(), paths, launcher).model(ModelRole.AI1),
    ):
        pass
    assert caught.value.code == "AI_CRASHED"
    assert b"--no-such-flag" in (paths.log_root / "ai1.console.log").read_bytes()


def test_requests_need_the_key(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher()
    with Supervisor(settings(), paths, launcher).model(ModelRole.AI2) as client:
        client._api_key = "wrong"
        with pytest.raises(LocalAIError) as caught:
            client.post("/tokenize", {"content": "x"}, 10)
    assert caught.value.code == "AI_OUTPUT_INVALID"


@pytest.mark.parametrize(
    ("scenario", "check"),
    [
        ("malformed_json", "chat_not_json"),
        ("fabricated_quote", "quote_not_in_input"),
        ("low_margin", "margin_below_threshold"),
        ("argmax_mismatch", "choice_not_argmax"),
    ],
)
def test_fake_scenarios_give_the_documented_defects(
    paths: LocalAIPaths, scenario: str, check: str
) -> None:
    supervisor = Supervisor(settings(), paths, FakeLauncher(scenario))
    user = "Trang 2\nKinh nghiệm 3 năm với PostgreSQL"
    with supervisor.model(ModelRole.AI1) as client:
        answer = client.post("/v1/chat/completions", chat(user), 10)
        decision = client.post("/v1/systemone", SYSTEMONE, 10)
    choices = answer["choices"]
    answers = decision["answers"]
    assert isinstance(choices, list) and isinstance(answers, dict)
    content = choices[0]["message"]["content"]
    level = answers["level"]
    ranked = sorted(level["probabilities"].items(), key=lambda item: -item[1])
    if check == "chat_not_json":
        with pytest.raises(ValueError):
            json.loads(content)
        return
    quotes = json.loads(content)["criteria"][0]["quotes"]
    if check == "quote_not_in_input":
        assert quotes[0]["text"] not in user
    else:
        assert quotes == [
            {"page": 2, "text": "Kinh nghiệm 3 năm với PostgreSQL", "kind": "CONTEXTUAL"}
        ]
    if check == "margin_below_threshold":
        assert ranked[0][1] - ranked[1][1] < 0.10 and level["choice"] == ranked[0][0]
    elif check == "choice_not_argmax":
        assert level["choice"] != ranked[0][0]
    else:
        assert level["choice"] == ranked[0][0] and ranked[0][1] - ranked[1][1] >= 0.10


def manifest_with(names: dict[str, str]) -> LocalAIManifest:
    asset = {"bytes": 1, "sha256": "0" * 64}
    source = {"repo": "synthetic/repo", "revision": "0" * 40, "license": "synthetic"}
    return LocalAIManifest.model_validate(
        {
            "version": "local-ai-v2",
            "runtime_tag": "synthetic",
            "server": names["runtime"],
            "assets": [{"role": role, "path": path, **asset} for role, path in names.items()],
            "models": {
                "ai1": {**source, "file": names["ai1"]},
                "ai2": {**source, "file": names["ai2"]},
            },
            "prompts": {"ai1": "0" * 64, "ai2": "0" * 64},
            "quote_normalization": "NFC+ws-collapse",
        }
    )


def test_paths_resolve_from_the_manifest(tmp_path: Path) -> None:
    names = {"runtime": "bin/server.exe", "ai1": "writer.gguf", "ai2": "scorer.gguf"}
    manifest = manifest_with(names)
    runtime, models, logs = tmp_path / "runtime", tmp_path / "models", tmp_path / "logs"
    with pytest.raises(LocalAIError) as caught:
        LocalAIPaths.resolve(manifest, runtime, models, logs)
    assert caught.value.code == "AI_RUNTIME_MISSING"
    (runtime / "bin").mkdir(parents=True)
    (runtime / "bin/server.exe").write_bytes(b"x")
    models.mkdir()
    (models / "writer.gguf").write_bytes(b"x")
    with pytest.raises(LocalAIError) as caught:
        LocalAIPaths.resolve(manifest, runtime, models, logs)
    assert caught.value.code == "AI_MODEL_MISSING"
    (models / "scorer.gguf").write_bytes(b"x")
    resolved = LocalAIPaths.resolve(manifest, runtime, models, logs)
    assert resolved.server == (runtime / "bin/server.exe").resolve()
    assert resolved.models[ModelRole.AI2] == ModelFile(
        path=(models / "scorer.gguf").resolve(), bytes=1
    )


def test_the_task_deadline_bounds_loading(paths: LocalAIPaths) -> None:
    """Loading stops at the task deadline, not at the longer startup timeout, without grace."""
    launcher = FakeLauncher("slow_start")
    supervisor = Supervisor(settings(startup_timeout_ms=20000), paths, launcher)
    started = time.monotonic()
    with (
        pytest.raises(LocalAIError) as caught,
        supervisor.model(ModelRole.AI1, deadline=started + 1.0),
    ):
        pass
    assert caught.value.code == "AI_TIMEOUT" and launcher.all_exited()
    assert time.monotonic() - started < 4


def test_a_breach_seen_by_the_last_sample_voids_the_run(
    paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    limit = 150 * MIB
    over = threading.Event()
    monkeypatch.setattr(
        supervisor_module._ChildProbe,
        "peak_bytes",
        lambda _self: limit + 1 if over.is_set() else 1,
    )
    supervisor = Supervisor(settings(peak_working_set_bytes=limit), paths, FakeLauncher())
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1):
        over.set()
    assert caught.value.code == "AI_MEMORY_LIMIT"
    report = supervisor.last_run
    assert report is not None and report.code == "AI_MEMORY_LIMIT"


def test_settle_reads_the_peak_at_once_after_an_answer(
    paths: LocalAIPaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The background sampler is slowed down to a minute, so only settle can see the breach:
    the call itself raises, at once and inside the model block, so the request that just
    returned is the one blamed, not the next, and the next request is refused without being
    sent. What the block raises on leaving is a separate check (the last sample)."""
    limit = 150 * MIB
    over = threading.Event()
    monkeypatch.setattr(supervisor_module, "SAMPLE_INTERVAL_S", 60.0)
    monkeypatch.setattr(
        supervisor_module._ChildProbe,
        "peak_bytes",
        lambda _self: limit + 1 if over.is_set() else 1,
    )
    supervisor = Supervisor(settings(peak_working_set_bytes=limit), paths, FakeLauncher())
    # Read inside the block, checked after it: an assertion failing inside would be replaced
    # by the error the block raises on leaving.
    seen: list[object] = []
    with pytest.raises(LocalAIError) as leaving, supervisor.model(ModelRole.AI1) as client:
        client.post("/v1/chat/completions", chat("Python"), 10)
        client.settle()
        seen.append("settled under the ceiling")
        over.set()
        started = time.monotonic()
        try:
            client.settle()
        except LocalAIError as error:
            seen.append(error.code)
        seen.append(time.monotonic() - started < 1)
        try:
            client.post("/v1/chat/completions", chat("Python"), 10)
        except LocalAIError as error:
            seen.append(error.code)
    assert seen == ["settled under the ceiling", "AI_MEMORY_LIMIT", True, "AI_MEMORY_LIMIT"]
    assert leaving.value.code == "AI_MEMORY_LIMIT"
    report = supervisor.last_run
    assert report is not None and report.code == "AI_MEMORY_LIMIT"


def test_stop_between_models_keeps_the_next_from_starting(paths: LocalAIPaths) -> None:
    launcher = FakeLauncher()
    supervisor = Supervisor(settings(), paths, launcher)
    with supervisor.model(ModelRole.AI1):
        pass
    supervisor.stop()
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI2):
        pass
    assert caught.value.code == "AI_INTERRUPTED" and len(launcher.calls) == 1


def test_listener_ownership() -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        assert listener_owned_by(os.getpid(), port)
        assert not listener_owned_by(os.getpid() + 1, port)
    assert not listener_owned_by(os.getpid(), port)


class _Impostor(BaseHTTPRequestHandler):
    keys: list[str | None] = []

    def do_GET(self) -> None:
        self.keys.append(self.headers.get("Authorization"))
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, format: str, *args: Any) -> None:
        pass


@pytest.fixture
def impostor() -> Iterator[list[ThreadingHTTPServer]]:
    servers: list[ThreadingHTTPServer] = []
    yield servers
    for server in servers:
        server.shutdown()
        server.server_close()


def test_a_foreign_listener_never_gets_the_key(
    paths: LocalAIPaths, impostor: list[ThreadingHTTPServer]
) -> None:
    """Another process that won the port answers /health; the model is not trusted."""
    children: list[subprocess.Popen[bytes]] = []

    def launcher(argv: list[str], env: dict[str, str]) -> subprocess.Popen[bytes]:
        server = ThreadingHTTPServer(("127.0.0.1", int(option(argv, "--port"))), _Impostor)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        impostor.append(server)
        child = popen_launcher([PYTHON, "-I", "-c", "import time; time.sleep(30)"], env)
        children.append(child)
        return child

    _Impostor.keys = []
    supervisor = Supervisor(settings(), paths, launcher)
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1):
        pass
    assert caught.value.code == "AI_CRASHED"
    assert _Impostor.keys and set(_Impostor.keys) == {None}
    assert all(child.poll() is not None for child in children)


def test_a_prompt_over_the_context_is_input_too_long(paths: LocalAIPaths) -> None:
    supervisor = Supervisor(settings(), paths, FakeLauncher())
    long_cv = "Kinh nghiệm Python. " * 5000
    with pytest.raises(LocalAIError) as caught, supervisor.model(ModelRole.AI1) as client:
        client.post("/v1/chat/completions", chat(long_cv), 10)
    assert caught.value.code == "AI_INPUT_TOO_LONG"
    assert "quá dài" in caught.value.message_vi
