"""Conservative syntax/import inventory with exact reviewed call-site exceptions."""

from __future__ import annotations

import argparse
import ast
import json
import subprocess
from pathlib import Path
from typing import Any

from .core import EvidenceError, contained, executable, fail, project_root, read_json, sha

WRITES = {
    "write_text",
    "write_bytes",
    "write",
    "writelines",
    "dump",
    "mkdir",
    "makedirs",
    "mkdtemp",
    "NamedTemporaryFile",
    "TemporaryDirectory",
    "copy",
    "copy2",
    "copyfile",
    "rename",
    "replace",
    "remove",
    "unlink",
    "rmdir",
    "rmtree",
    "truncate",
    "link",
    "symlink",
}


def python_writes(root: Path, name: str) -> list[dict[str, Any]]:
    content = (root / name).read_text(encoding="utf-8-sig")
    try:
        tree = ast.parse(content)
    except SyntaxError as error:
        raise EvidenceError("VERIFICATION_SOURCE_SYNTAX_INVALID:" + name) from error
    aliases = {
        alias.asname or alias.name: alias.name
        for node in ast.walk(tree)
        if isinstance(node, (ast.Import, ast.ImportFrom))
        for alias in node.names
    }
    imports = sorted(
        {node.module or "" for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)}
    )
    rows = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        api = (
            node.func.attr
            if isinstance(node.func, ast.Attribute)
            else aliases.get(node.func.id, node.func.id)
            if isinstance(node.func, ast.Name)
            else ""
        )
        # Unknown modes/flags are possible writes, not a reason to skip review.
        modes = [kw.value for kw in node.keywords if kw.arg in {"mode", "flags"}]
        if isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name):
            module_open = aliases.get(node.func.value.id) in {"os", "io", "builtins"}
        else:
            module_open = not isinstance(node.func, ast.Attribute)
        mode_index = 1 if module_open else 0
        if len(node.args) > mode_index:
            modes.append(node.args[mode_index])
        open_write = api in {"open", "fdopen"} and any(
            not isinstance(mode, ast.Constant)
            or not isinstance(mode.value, str)
            or any(char in mode.value for char in "wax+")
            for mode in modes
        )
        shell = api in {
            "run",
            "Popen",
            "call",
            "check_call",
            "check_output",
            "system",
            "popen",
        } and (
            api in {"system", "popen"}
            or any(
                kw.arg == "shell"
                and not (isinstance(kw.value, ast.Constant) and kw.value.value is False)
                for kw in node.keywords
            )
        )
        if api in WRITES or open_write or shell:
            rows.append(
                {
                    "path": name,
                    "api": "shell-process" if shell else api,
                    "line": node.lineno,
                    "call_sha256": sha(ast.dump(node, include_attributes=False).encode()),
                    "source_sha256": sha((root / name).read_bytes()),
                    "imports": imports,
                }
            )
    return rows


def candidates(root: Path, files: list[str] | None = None) -> list[dict[str, Any]]:
    if files is None:
        files = sorted(
            {
                p.relative_to(root).as_posix()
                for directory in ["scripts", "tests", ".github/workflows"]
                for p in (root / directory).rglob("*")
                if p.is_file()
                and p.suffix in {".py", ".mjs", ".ts", ".mts", ".yml", ".yaml"}
                and "__pycache__" not in p.parts
            }
        )
    rows = [row for name in files if name.endswith(".py") for row in python_writes(root, name)]
    node_files = [name for name in files if name.endswith((".mjs", ".ts", ".mts", ".yml", ".yaml"))]
    if node_files:
        response = subprocess.run(  # noqa: S603 - fixed locked syntax parser, no shell
            [executable("node"), str(Path(__file__).with_name("node_writes.mjs"))],
            cwd=root,
            input=json.dumps({"files": node_files}),
            text=True,
            encoding="utf-8",
            capture_output=True,
            check=False,
            timeout=60,
        )
        fail("NODE_WRITE_INVENTORY_FAILED", response.returncode == 0)
        for row in json.loads(response.stdout):
            name = row.pop("file")
            rows.append(
                {
                    "path": name,
                    **row,
                    "source_sha256": sha((root / name).read_bytes()),
                    "imports": [],
                }
            )
    return sorted(rows, key=lambda row: (row["path"], row["line"], row["call_sha256"]))


def validate(
    root: Path, exceptions: dict[str, Any], *, files: list[str] | None = None
) -> dict[str, Any]:
    fail("WRITE_GUARD_SCHEMA_INVALID", exceptions.get("schema") == "cv-write-exceptions/v1")
    rows = candidates(root, files)
    expected = exceptions.get("call_sites", [])
    actual_keys = {(r["path"], r["api"], r["call_sha256"], r["source_sha256"]) for r in rows}
    expected_keys = set()
    for row in expected:
        fail(
            "WRITE_EXCEPTION_NOT_NARROW",
            bool(row.get("path"))
            and bool(row.get("call_sha256"))
            and row.get("category")
            in {"adapter-internal", "private-runtime", "disposable-fixture", "mutable-source"}
            and bool(row.get("reason"))
            and bool(row.get("regression_test")),
        )
        for dependency, expected_digest in row.get("dependencies", {}).items():
            fail(
                "WRITE_HELPER_DEPENDENCY_CHANGED",
                sha(contained(root, dependency).read_bytes()) == expected_digest,
            )
        expected_keys.add((row["path"], row["api"], row["call_sha256"], row["source_sha256"]))
    if files is not None:
        expected_keys = {key for key in expected_keys if key[0] in files}
    fail("EVIDENCE_WRITE_BYPASS_OR_UNREVIEWED_CALL_SITE", actual_keys == expected_keys)
    return {
        "guard": "PASS",
        "syntax_call_sites": len(rows),
        "exceptions": len(expected_keys),
        "scope": (
            "Current Python/Node tooling and tests; exact calls plus source/helper "
            "fingerprints, manual call-path review required. No OS-wide write interception."
        ),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--exceptions", required=True)
    parser.add_argument("--inventory", action="store_true")
    args = parser.parse_args()
    try:
        root = project_root(args.root)
        result = (
            candidates(root)
            if args.inventory
            else validate(root, read_json(contained(root, args.exceptions)))
        )
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (EvidenceError, OSError, ValueError) as error:
        print(
            json.dumps(
                {
                    "guard": "FAIL",
                    "code": str(error)
                    if isinstance(error, EvidenceError)
                    else "WRITE_GUARD_INPUT_INVALID",
                }
            )
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
