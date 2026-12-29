"""Export actual app OpenAPI then prune components by reachable schema references."""

import argparse
import copy
import json
import stat
from pathlib import Path
from typing import Any

from cv_api.app import create_app
from cv_foundation.settings import Component, Profile, load_settings


def no_links(path: Path) -> None:
    for current in [path, *path.parents]:
        if current.exists() or current.is_symlink():
            attrs = current.lstat()
            if current.is_symlink() or (
                getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            ):
                raise ValueError("SYMLINK_OR_REPARSE_POINT_FORBIDDEN")


def partition(document: dict[str, Any], tags: set[str]) -> dict[str, Any]:
    result = copy.deepcopy(document)
    result["paths"] = {
        path: {
            method: value for method, value in methods.items() if set(value.get("tags", [])) & tags
        }
        for path, methods in document["paths"].items()
    }
    result["paths"] = {path: methods for path, methods in result["paths"].items() if methods}
    reachable: dict[str, dict[str, Any]] = {}
    visited: set[str] = set()

    def references(value: Any) -> None:
        if isinstance(value, dict):
            ref = value.get("$ref")
            if isinstance(ref, str) and ref.startswith("#/components/") and ref not in visited:
                visited.add(ref)
                _, _, group, key = ref.split("/")
                component = document["components"][group][key]
                reachable.setdefault(group, {})[key] = component
                references(component)
            for child in value.values():
                references(child)
        elif isinstance(value, list):
            for child in value:
                references(child)

    references(result["paths"])
    if "staff" in tags:
        reachable["securitySchemes"] = document.get("components", {}).get("securitySchemes", {})
    result["components"] = reachable
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--profile", required=True, type=Profile)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    no_links(args.output.absolute())
    selected = args.output.resolve()
    if selected != root / "contracts/generated" and not selected.is_relative_to(root / ".local"):
        raise ValueError("CODEGEN_OUTPUT_MUST_BE_GENERATED_SOURCE_OR_PRIVATE_SCRATCH")
    settings = load_settings(args.config, args.profile, Component.API)
    full = create_app(settings).openapi()
    docs = {
        "full": full,
        "staff": partition(full, {"staff", "system"}),
        "public": partition(full, {"public"}),
        "configuration": partition(full, {"contract"}),
    }
    args.output.mkdir(parents=True, exist_ok=True)
    for name, document in docs.items():
        (args.output / f"{name}.openapi.json").write_text(
            json.dumps(document, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    main()
