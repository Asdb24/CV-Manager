"""POST /auth/v1/bootstrap names its refusal, so the first-run screen can react to it."""

from __future__ import annotations

from conftest import AuthWorkspace


def attempt(workspace: AuthWorkspace, proof: str) -> tuple[int, str]:
    response = workspace.client.post(
        "/auth/v1/bootstrap",
        headers={"X-Bootstrap-Authority": proof},
        json={
            "instance_id": workspace.instance_id,
            "login_name": "synthetic-admin",
            "password": workspace.password,
            "agency_name": "SYNTHETIC authentication agency",
        },
    )
    return response.status_code, response.json().get("code")


def test_a_wrong_proof_and_a_second_bootstrap_are_bootstrap_denied(
    workspace: AuthWorkspace,
) -> None:
    assert attempt(workspace, "synthetic-wrong-proof-" + "x" * 20) == (403, "BOOTSTRAP_DENIED")
    workspace.bootstrap()
    # The proof that just worked is spent, and the workspace has its administrator.
    assert attempt(workspace, workspace.startup) == (403, "BOOTSTRAP_DENIED")
