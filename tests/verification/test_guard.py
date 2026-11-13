"""Known direct and constructed writer bypasses are rejected by actual parsers."""

from pathlib import Path

import pytest

from scripts.verification.core import EvidenceError
from scripts.verification.guard import candidates, validate


@pytest.mark.parametrize(
    "body",
    [
        "from pathlib import Path\nPath('docs/phases/evidence-08/x').write_text('bad')\n",
        (
            "from pathlib import Path\nbase=Path('docs')/'phases'; target=base/"
            "'evidence-07'/'x'\ntarget.write_bytes(b'bad')\n"
        ),
        "import shutil\nshutil.copyfile('new','docs/phases/evidence-04/x')\n",
        "import os\nos.rename('new','docs/phases/evidence-08/x')\n",
        "open('docs/phases/evidence-03/x','a').write('bad')\n",
        "import subprocess\nsubprocess.run('echo bad > docs/phases/evidence-08/x',shell=True)\n",
        "target='docs/phases/evidence-08/x';mode='w';open(target,mode).close()\n",
        (
            "from pathlib import Path\ntarget=Path('docs/phases/evidence-08/x');"
            "mode='w';target.open(mode).close()\n"
        ),
        (
            "import os\ntarget='docs/phases/evidence-08/x';"
            "flags=os.O_WRONLY|os.O_TRUNC;os.open(target,flags)\n"
        ),
        "from os import open as fd\ntarget='docs/phases/evidence-08/x';flags=1;fd(target,flags)\n",
    ],
)
def test_python_direct_bypass_refused(tmp_path: Path, body: str) -> None:
    (tmp_path / "writer.py").write_text(body, encoding="utf-8")
    with pytest.raises(EvidenceError, match="EVIDENCE_WRITE_BYPASS_OR_UNREVIEWED_CALL_SITE"):
        validate(
            tmp_path, {"schema": "cv-write-exceptions/v1", "call_sites": []}, files=["writer.py"]
        )


@pytest.mark.parametrize(
    "body",
    [
        "import {writeFileSync as put} from 'node:fs';put('docs/phases/evidence-08/x','bad');",
        (
            "import fs from 'node:fs';const target=['docs','phases','evidence-"
            "07','x'].join('/');fs.appendFileSync(target,'bad');"
        ),
        "import fs from 'node:fs';fs['truncateSync']('docs/phases/evidence-08/x',0);",
        (
            "import {spawnSync} from 'node:child_process';spawnSync('echo bad "
            "> docs/phases/evidence-08/x',{shell:true});"
        ),
    ],
)
def test_node_alias_constructed_path_and_shell_bypass_refused(tmp_path: Path, body: str) -> None:
    (tmp_path / "writer.mjs").write_text(body, encoding="utf-8")
    with pytest.raises(EvidenceError, match="EVIDENCE_WRITE_BYPASS_OR_UNREVIEWED_CALL_SITE"):
        validate(
            tmp_path, {"schema": "cv-write-exceptions/v1", "call_sites": []}, files=["writer.mjs"]
        )


def test_framework_report_path_bypassing_adapter_is_rejected(tmp_path: Path) -> None:
    (tmp_path / "config.ts").write_text(
        "export default {reporter:[['json',{outputFile:'docs/phases/evidence-08/new.json'}]]};",
        encoding="utf-8",
    )
    with pytest.raises(EvidenceError, match="EVIDENCE_WRITE_BYPASS_OR_UNREVIEWED_CALL_SITE"):
        validate(
            tmp_path, {"schema": "cv-write-exceptions/v1", "call_sites": []}, files=["config.ts"]
        )


def test_reviewed_call_is_invalidated_when_its_constructed_destination_changes(
    tmp_path: Path,
) -> None:
    target = tmp_path / "writer.py"
    target.write_text(
        "from pathlib import Path\np=Path('.local')/'scratch';p.write_text('fixture')\n",
        encoding="utf-8",
    )
    rows = candidates(tmp_path, ["writer.py"])
    exceptions = {
        "schema": "cv-write-exceptions/v1",
        "call_sites": [
            {
                **row,
                "category": "disposable-fixture",
                "reason": "exact disposable fixture path",
                "regression_test": (
                    "test_reviewed_call_is_invalidated_when_its_constructed_destination_changes"
                ),
            }
            for row in rows
        ],
    }
    assert validate(tmp_path, exceptions, files=["writer.py"])["guard"] == "PASS"
    target.write_text(
        (
            "from pathlib import Path\np=Path('docs/phases/evidence-08')/'scrat"
            "ch';p.write_text('fixture')\n"
        ),
        encoding="utf-8",
    )
    with pytest.raises(EvidenceError, match="EVIDENCE_WRITE_BYPASS_OR_UNREVIEWED_CALL_SITE"):
        validate(tmp_path, exceptions, files=["writer.py"])


@pytest.mark.parametrize(
    "body",
    [
        "echo bad > docs/phases/evidence-08/x",
        "Set-Content -LiteralPath docs/phases/evidence-08/x -Value bad",
    ],
)
def test_workflow_redirection_and_cmdlet_writes_are_syntax_inspected(
    tmp_path: Path, body: str
) -> None:
    (tmp_path / "workflow.yml").write_text(
        "jobs:\n  test:\n    steps:\n      - name: unsafe\n        run: |\n          "
        + body
        + "\n",
        encoding="utf-8",
    )
    with pytest.raises(EvidenceError, match="EVIDENCE_WRITE_BYPASS_OR_UNREVIEWED_CALL_SITE"):
        validate(
            tmp_path, {"schema": "cv-write-exceptions/v1", "call_sites": []}, files=["workflow.yml"]
        )
