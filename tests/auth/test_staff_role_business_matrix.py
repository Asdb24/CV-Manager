"""Additional real 0039->0040 upgrade and current role/privacy/public acceptance.

Collection/static checks do not execute or qualify this matrix. Main assigns the
owned DB fixture and runs it through the evidence coordinator after handoff.
"""

from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from conftest import AuthWorkspace, make_workspace
from cv_api.candidates import CandidateError
from cv_foundation.candidate_contracts import CandidateCreate, CandidateEdit
from cv_foundation.database import SCHEMA_REVISION, PersistenceError
from psycopg import sql
from psycopg.types.json import Jsonb
from role_business_fixture import (
    HEAD,
    PREDECESSOR,
    add_second_legacy_context,
    assert_business_ownership_acl,
    bootstrap_business,
    catalog_snapshot,
    create_candidate,
    failed0040_fixture_files,
    headers,
    legacy_inventory,
    legacy_snapshot,
    policy_body,
    seed_legacy,
    select_head,
    upgrade,
)
from role_business_matrix_fixture import (
    accept,
    activate_replacement_resource,
    assert_resource_unavailable,
    authentication,
    bind,
    deadline,
    digest,
    employee,
    finish,
    foreign_profile,
    install_public_grant,
    legacy_command,
    public_database,
    public_fixture,
    report,
    revoke_policy,
    second_legacy_receipt,
    service,
    snapshot,
    wait_until,
)
from sqlalchemy.exc import DBAPIError

PREFIX = "/staff/v1/candidates"
KINDS = ("source", "consent", "retention", "erasure", "resource")


@pytest.fixture(params=["local", "server"])
def matrix_workspace(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    request: pytest.FixtureRequest,
    tmp_path: Path,
) -> Iterator[AuthWorkspace]:
    with make_workspace(pytestconfig, monkeypatch, str(request.param), tmp_path) as value:
        yield value


@pytest.mark.parametrize("realm", ["local", "server"])
@pytest.mark.parametrize("stored_state", ["active", "archived", "expired", "withdrawn"])
def test_role_upgrade_populated_exact_history_and_states(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    realm: str,
    stored_state: str,
) -> None:
    failed0040_fixture_files()
    with make_workspace(
        pytestconfig, monkeypatch, realm, tmp_path, migration_revision=PREDECESSOR
    ) as w:
        initial = seed_legacy(w)
        expiry = deadline(w) if stored_state == "expired" else None
        seed = legacy_command(
            w,
            initial,
            "edit",
            changes={"consent_expires_at": expiry.isoformat()} if expiry else None,
        )
        if stored_state in {"archived", "withdrawn"}:
            seed = legacy_command(w, seed, "archive" if stored_state == "archived" else "withdraw")
        if expiry:
            with w.connect() as db:
                wait_until(db, expiry)
        shell = uuid4()
        with w.connect() as db:
            db.execute(
                "INSERT INTO cv.candidate VALUES(%s,%s,1,NULL)",
                (seed.session["identity"]["tenant_id"], shell),
            )
        before = legacy_snapshot(w)
        old_head = catalog_snapshot(w)["revision"]
        assert old_head == [(PREDECESSOR,)]
        upgrade(w)
        after = legacy_snapshot(w)
        assert after == before
        assert_business_ownership_acl(w)
        with w.connect() as db:
            assert db.execute("SELECT version_num FROM public.alembic_version").fetchone() == (
                HEAD,
            )
            legacy_current = db.execute(
                "SELECT archived_at FROM cv.candidate_context WHERE candidate_id=%s",
                (seed.candidate["id"],),
            ).fetchone()
            assert legacy_current is not None
            assert db.execute(
                "SELECT current_scope_id::text,revision,archived_at FROM cv.candidate_profile_v2 "
                "WHERE candidate_id=%s",
                (seed.candidate["id"],),
            ).fetchone() == (
                seed.candidate["scope_id"],
                seed.candidate["revision"],
                legacy_current[0],
            )
            assert (
                db.execute(
                    "SELECT scope_id FROM cv.candidate_legacy_lineage_v2 WHERE candidate_id=%s "
                    "ORDER BY scope_id",
                    (seed.candidate["id"],),
                ).fetchall()
                == db.execute(
                    "SELECT DISTINCT scope_id FROM cv.candidate_change WHERE candidate_id=%s "
                    "ORDER BY scope_id",
                    (seed.candidate["id"],),
                ).fetchall()
            )
            assert db.execute(
                "SELECT count(*) FROM cv.candidate_profile_v2 WHERE candidate_id=%s", (shell,)
            ).fetchone() == (0,)
        # The API serves only the current schema, so the old rows are read after the later upgrades.
        upgrade(w, SCHEMA_REVISION)
        path = PREFIX + "/" + seed.candidate["id"]
        result = w.client.get(path, headers=headers(seed.session))
        assert result.status_code == 200, result.json().get("code")
        record = result.json()
        assert "purpose_id" not in record and record["score"] is None
        assert {p["kind"] for p in record["policy_pins"]} == set(KINDS)
        assert record["revision"] == seed.candidate["revision"]
        if stored_state in {"expired", "withdrawn"}:
            assert record["consent_status"] == stored_state
            assert all(record[k] is None for k in ("display_name", "email", "phone"))
            assert w.client.get(path + "/history", headers=headers(seed.session)).status_code == 403
        else:
            history = w.client.get(path + "/history", headers=headers(seed.session))
            assert history.status_code == 200, history.json().get("code")
            items = history.json()["items"]
            assert [h["revision"] for h in items] == list(range(1, record["revision"] + 1))
            for item in items:
                assert "purpose_id" not in item["record"]
                assert {p["kind"] for p in item["record"]["policy_pins"]} == set(KINDS)
            if stored_state == "active":
                body = {k: v for k, v in seed.body.items() if k != "purpose_id"}
                edited = w.client.post(
                    path,
                    headers=headers(seed.session),
                    json={
                        **body,
                        "expected_revision": record["revision"],
                        "correction_reason": "SYNTHETIC first role-era correction",
                    },
                )
                assert edited.status_code == 200, edited.json().get("code")
                assert edited.json()["candidate"]["revision"] == record["revision"] + 1
                assert edited.json()["candidate"]["scope_id"] != record["scope_id"]
                # Immutable old histories/receipts/contact bytes stay intact after the new edit.
                later = legacy_snapshot(w)
                for table in ("candidate_change", "candidate_command", "contact_revision"):
                    if table == "contact_revision":
                        assert all(row in later[table] for row in before[table])
                    else:
                        assert later[table] == before[table]
        report(
            "POPULATED_UPGRADE_EXACT",
            realm=realm,
            stored_state=stored_state,
            before_rows_sha256=digest(before),
            after_rows_sha256=digest(after),
            candidate=record["id"],
            revision=record["revision"],
            unmanaged_shell=str(shell),
        )


@pytest.mark.parametrize("realm", ["local", "server"])
@pytest.mark.parametrize("archived", [False, True])
def test_role_upgrade_refuses_multiple_contexts_exact_rollback(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    realm: str,
    archived: bool,
) -> None:
    with make_workspace(
        pytestconfig, monkeypatch, realm, tmp_path, migration_revision=PREDECESSOR
    ) as w:
        seed = seed_legacy(w)
        add_second_legacy_context(w, seed)
        if archived:
            with w.connect() as db:
                db.execute(
                    "UPDATE cv.candidate_context SET archived_at=clock_timestamp() "
                    "WHERE candidate_id=%s",
                    (seed.candidate["id"],),
                )
        with w.connect("cv_migrator") as db:
            inventory = legacy_inventory(db, after=None, limit=1)
            assert inventory == [
                {
                    "tenant_id": seed.session["identity"]["tenant_id"],
                    "candidate_id": seed.candidate["id"],
                    "context_count": 2,
                }
            ]
            assert (
                legacy_inventory(
                    db,
                    after=(UUID(inventory[0]["tenant_id"]), UUID(inventory[0]["candidate_id"])),
                    limit=1,
                )
                == []
            )
        _assert_refusal(w, "PR001", realm)


@pytest.mark.parametrize("realm", ["local", "server"])
@pytest.mark.parametrize(
    "invalid", ["revision_mismatch", "private_without_context", "missing_assertion"]
)
def test_role_upgrade_refuses_invalid_profile_exact_rollback(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    realm: str,
    invalid: str,
) -> None:
    with make_workspace(
        pytestconfig, monkeypatch, realm, tmp_path, migration_revision=PREDECESSOR
    ) as w:
        seed = seed_legacy(w)
        with w.connect() as db:
            if invalid == "revision_mismatch":
                db.execute(
                    "UPDATE cv.candidate_context SET revision=revision+1 WHERE candidate_id=%s",
                    (seed.candidate["id"],),
                )
            elif invalid == "private_without_context":
                db.execute(
                    "DELETE FROM cv.candidate_context WHERE candidate_id=%s",
                    (seed.candidate["id"],),
                )
            else:
                missing_scope = uuid4()
                db.execute(
                    "INSERT INTO cv.privacy_scope SELECT tenant_id,%s,candidate_id,purpose_id,%s,"
                    "source_policy_id,consent_policy_id,retention_policy_id,erasure_policy_id,"
                    "resource_policy_id,consent_at,consent_expires_at,revoked_at,"
                    "synthetic,created_at "
                    "FROM cv.privacy_scope WHERE id=%s",
                    (missing_scope, uuid4(), seed.candidate["scope_id"]),
                )
                db.execute(
                    "UPDATE cv.candidate_context SET scope_id=%s WHERE candidate_id=%s",
                    (missing_scope, seed.candidate["id"]),
                )
        _assert_refusal(w, "PR002", realm)


def _assert_refusal(w: AuthWorkspace, state: str, realm: str) -> None:
    rows, catalog = legacy_snapshot(w), catalog_snapshot(w)
    with pytest.raises(DBAPIError) as caught:
        upgrade(w)
    assert isinstance(caught.value.orig, psycopg.Error)
    assert caught.value.orig.sqlstate == state
    after_rows, after_catalog = legacy_snapshot(w), catalog_snapshot(w)
    # Readbacks take place before AuthWorkspace cleanup drops the owned database.
    report(
        "UPGRADE_REFUSAL_ROLLBACK",
        realm=realm,
        sqlstate=caught.value.orig.sqlstate,
        before_rows_sha256=digest(rows),
        after_rows_sha256=digest(after_rows),
        before_catalog_sha256=digest(catalog),
        after_catalog_sha256=digest(after_catalog),
    )
    assert after_rows == rows and after_catalog == catalog
    assert after_catalog["revision"] == [(PREDECESSOR,)]
    with w.connect() as db:
        assert db.execute(
            "SELECT to_regclass('cv.candidate_profile_v2'),"
            "to_regprocedure('cv.staff_require_v2(text)')"
        ).fetchone() == (None, None)


@pytest.mark.parametrize("realm", ["local", "server"])
def test_role_legacy_key_requires_reconciliation_without_mutation(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    realm: str,
) -> None:
    with make_workspace(
        pytestconfig, monkeypatch, realm, tmp_path, migration_revision=PREDECESSOR
    ) as w:
        seed = seed_legacy(w)
        upgrade(w)
        select_head(monkeypatch)
        # A retired purpose can be revoked without revoking the five genuine pins.
        with w.connect() as db:
            db.execute(
                "INSERT INTO cv.policy_revocation VALUES(%s,%s,clock_timestamp(),%s,%s)",
                (
                    seed.session["identity"]["tenant_id"],
                    seed.body["purpose_id"],
                    seed.session["identity"]["user_id"],
                    "SYNTHETIC retired-purpose provenance",
                ),
            )
        before = snapshot(w)
        body = {k: v for k, v in seed.body.items() if k != "purpose_id"}
        refused = w.client.post(PREFIX, headers=headers(seed.session, str(seed.key)), json=body)
        assert refused.status_code == 409
        assert refused.json()["code"] == "ROLE_COMMAND_RECONCILIATION_REQUIRED"
        with w.connect("cv_runtime") as db:
            bind(db, w, seed.session)
            row = db.execute(
                "SELECT cv.command_resolve_legacy_v2('candidate','create',%s)", (seed.key,)
            ).fetchone()
            assert row == (
                {
                    "operation": "candidate.create",
                    "result_id": seed.candidate["id"],
                    "reconciled": True,
                },
            )
            finish(db)
        assert snapshot(w) == before
        _, recruit = employee(w, seed.session)
        with pytest.raises(psycopg.Error) as caught:
            with w.connect("cv_runtime") as db:
                bind(db, w, recruit)
                db.execute(
                    "SELECT cv.command_resolve_legacy_v2('candidate','create',%s)", (seed.key,)
                )
        assert caught.value.sqlstate == "PR003"
        # New recruiter has no old grant, but current role can read the converted person.
        result = w.client.get(PREFIX + "/" + seed.candidate["id"], headers=headers(recruit))
        assert result.status_code == 200 and result.json()["email"] == seed.body["email"]
        assert snapshot(w) == before
        report("LEGACY_UNIQUE_RECONCILIATION", realm=realm, business_sha256=digest(before))


@pytest.mark.parametrize("realm", ["local", "server"])
def test_role_legacy_ambiguous_receipt_refuses_resolution(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    realm: str,
) -> None:
    with make_workspace(
        pytestconfig, monkeypatch, realm, tmp_path, migration_revision=PREDECESSOR
    ) as w:
        seed = seed_legacy(w)
        other = second_legacy_receipt(w, seed)
        assert other["id"] != seed.candidate["id"]
        before_upgrade = legacy_snapshot(w)
        upgrade(w)
        select_head(monkeypatch)
        assert legacy_snapshot(w) == before_upgrade
        before = snapshot(w)
        with pytest.raises(psycopg.Error) as caught:
            with w.connect("cv_runtime") as db:
                bind(db, w, seed.session)
                db.execute(
                    "SELECT cv.command_resolve_legacy_v2('candidate','create',%s)", (seed.key,)
                )
        assert caught.value.sqlstate == "PR003"
        assert snapshot(w) == before
        report("LEGACY_AMBIGUOUS_RECEIPT_REFUSAL", realm=realm, person_count=2)


def test_role_current_replay_conflict_and_concurrent_correction(
    matrix_workspace: AuthWorkspace,
) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    api, key = service(w), uuid4()
    body = CandidateCreate.model_validate(f.body)

    def submit(_: int) -> Any:
        return api.command("create", f.recruiter["token"], key, body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(submit, [0, 1]))
    assert len({item.candidate.id for item in results}) == 1
    assert sum(item.replayed for item in results) == 1
    target = results[0].candidate.id
    before = snapshot(w)
    with pytest.raises(CandidateError) as caught:
        api.command(
            "create",
            f.recruiter["token"],
            key,
            CandidateCreate.model_validate({**f.body, "display_name": "SYNTHETIC different body"}),
        )
    assert caught.value.status == 409
    assert snapshot(w) == before
    edit = CandidateEdit.model_validate(
        {**f.body, "expected_revision": 1, "correction_reason": "SYNTHETIC concurrent correction"}
    )

    def correct(_: int) -> int:
        try:
            api.command("edit", f.recruiter["token"], uuid4(), edit, target)
            return 200
        except CandidateError as error:
            return error.status

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(correct, [0, 1])) == [200, 409]
    after = snapshot(w)
    assert len(after["candidate"]) == len(after["candidate_profile_v2"]) == 1
    assert len(after["candidate_change_v2"]) == len(after["command_result_v2"]) == 2
    assert len(after["contact_revision"]) == len(after["privacy_scope"]) == 2
    assert all(row in after["contact_revision"] for row in before["contact_revision"])
    assert after["candidate_profile_v2"][0]["revision"] == 2
    assert after["candidate_change_v2"][-1]["record"]["score"] is None
    assert {r["actor_id"] for r in after["candidate_change_v2"]} == {
        f.recruiter["identity"]["user_id"]
    }


@pytest.mark.parametrize("cutoff", ["logout", "disabled", "membership_inactive"])
def test_role_current_authority_cutoff_denies_business(
    matrix_workspace: AuthWorkspace, cutoff: str
) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    record = create_candidate(w, f)
    before = snapshot(w)
    if cutoff == "logout":
        response = w.client.post("/auth/v1/logout", headers=headers(f.recruiter))
        assert response.status_code == 200
    elif cutoff == "disabled":
        response = w.client.post(
            "/staff/v1/users/" + f.recruiter["identity"]["user_id"],
            headers=headers(f.admin),
            json={"expected_revision": 1, "role": "recruiter", "active": False},
        )
        assert response.status_code == 200, response.json().get("code")
    else:
        with w.connect() as db:
            db.execute(
                "UPDATE cv.membership SET active=false WHERE (tenant_id,user_id)=(%s,%s)",
                (f.recruiter["identity"]["tenant_id"], f.recruiter["identity"]["user_id"]),
            )
    # Each cutoff ends the session: 401 makes the desktop sign out.
    denied = w.client.get(PREFIX + "/" + record["id"], headers=headers(f.recruiter))
    assert denied.status_code == 401
    write = w.client.post(PREFIX, headers=headers(f.recruiter), json=f.body)
    assert write.status_code == 401
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with w.connect("cv_runtime") as db:
            bind(db, w, f.recruiter)
            db.execute("SELECT cv.candidate_get_v2(%s)", (record["id"],))
    assert snapshot(w) == before
    assert w.client.get("/staff/v1/access", headers=headers(f.admin)).status_code == 200


def test_role_staff_management_and_retired_sql_acl(matrix_workspace: AuthWorkspace) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    before = snapshot(w, ("staff_user", "membership", "auth_command", "auth_audit"))
    for path, body in (
        (
            "/staff/v1/users",
            {
                "login_name": "synthetic-forged-" + uuid4().hex,
                "password": w.password,
                "role": "admin",
            },
        ),
        (
            "/staff/v1/users/" + f.admin["identity"]["user_id"],
            {"expected_revision": 1, "role": "recruiter", "active": True},
        ),
    ):
        # A live recruiter session lacking staff.manage is forbidden, not signed out.
        assert w.client.post(path, headers=headers(f.recruiter), json=body).status_code == 403
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with w.connect("cv_runtime") as db:
            bind(db, w, f.recruiter)
            db.execute(
                "SELECT cv.auth_staff_write('staff-update',%s,%s,%s)",
                (
                    uuid4(),
                    digest("SYNTHETIC denied role update"),
                    Jsonb(
                        {
                            "user_id": f.admin["identity"]["user_id"],
                            "expected_revision": 1,
                            "role": "recruiter",
                            "active": True,
                        }
                    ),
                ),
            )
    assert snapshot(w, tuple(before)) == before
    assert_business_ownership_acl(w)
    with w.connect() as db:
        rows = db.execute(
            "SELECT p.oid::regprocedure::text,"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE'),"
            "EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a "
            "WHERE a.grantee=0 AND a.privilege_type='EXECUTE') "
            "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
            "WHERE n.nspname='cv' AND p.proname=ANY(%s) ORDER BY p.oid::regprocedure::text",
            (
                [
                    "company_authorize",
                    "company_purposes_v1",
                    "company_write_v1",
                    "position_write_v1",
                    "rubric_write_v1",
                    "candidate_write_v1",
                    "candidate_write_0036",
                    "candidate_authorize",
                    "candidate_get_v1",
                    "candidate_page_v1",
                    "candidate_history_v1",
                    "candidate_duplicates_v1",
                    "candidate_metadata_v1",
                    "auth_policy_write",
                    "auth_policy_write_0019",
                    "auth_policy_list",
                    "command_begin",
                    "command_finish",
                    "lock_scope",
                ],
            ),
        ).fetchall()
        assert rows and all(r[1:] == (False, False, False, False) for r in rows)
        assert db.execute("SELECT count(*) FROM cv.purpose_grant").fetchone() == (0,)


def test_role_foreign_agency_candidate_and_pins_are_denied(matrix_workspace: AuthWorkspace) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    own = create_candidate(w, f)
    foreign = foreign_profile(w, f)
    before = snapshot(w)
    path = PREFIX + "/" + foreign["person"]
    for suffix in ("", "/history", "/duplicates"):
        response = w.client.get(path + suffix, headers=headers(f.recruiter))
        assert response.status_code == 404
        assert "foreign@example.invalid" not in response.text
    for params in ({}, {"q": "foreign@example.invalid"}):
        page = w.client.get(PREFIX, headers=headers(f.recruiter), params=params)
        assert page.status_code == 200, page.json().get("code")
        assert foreign["person"] not in {r["id"] for r in page.json()["items"]}
    spoof = w.client.get(path, headers={**headers(f.recruiter), "X-Tenant-Id": foreign["tenant"]})
    assert spoof.status_code == 403
    with pytest.raises(psycopg.Error) as caught:
        with w.connect("cv_runtime") as db:
            bind(db, w, f.recruiter)
            db.execute("SELECT cv.candidate_get_v2(%s)", (foreign["person"],))
    assert caught.value.sqlstate == "P1108"
    create = w.client.post(
        PREFIX,
        headers=headers(f.recruiter),
        json={**f.body, "source_policy_id": foreign["source"]},
    )
    assert create.status_code == 422
    assert snapshot(w) == before
    own_read = w.client.get(PREFIX + "/" + own["id"], headers=headers(f.recruiter))
    assert own_read.status_code == 200 and own_read.json()["email"] == f.body["email"]


@pytest.mark.parametrize("kind", KINDS)
def test_role_each_privacy_policy_revocation_denies_private_projection(
    matrix_workspace: AuthWorkspace, kind: str
) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    record = create_candidate(w, f)
    revoke_policy(w, f, kind)
    before = snapshot(w)
    path = PREFIX + "/" + record["id"]
    for suffix in ("", "/history", "/duplicates"):
        response = w.client.get(path + suffix, headers=headers(f.recruiter))
        assert response.status_code == 403
        assert f.body["email"] not in response.text
    for params in ({}, {"q": f.body["email"]}):
        page = w.client.get(PREFIX, headers=headers(f.recruiter), params=params)
        if kind == "resource":
            assert_resource_unavailable(page, f)
        else:
            assert page.status_code == 200 and page.json()["items"] == []
    metadata = w.client.get(PREFIX + "/metadata", headers=headers(f.recruiter))
    assert metadata.status_code == 200, metadata.json().get("code")
    assert f.body[kind + "_policy_id"] not in {p["id"] for p in metadata.json()["policies"]}
    assert {p["kind"] for p in metadata.json()["policies"]} == set(KINDS) - {kind}
    for field in ("display_name", "email", "phone", "source_description"):
        assert f.body[field] not in metadata.text
    edited = w.client.post(
        path,
        headers=headers(f.recruiter),
        json={**f.body, "expected_revision": 1, "correction_reason": "SYNTHETIC denied edit"},
    )
    assert edited.status_code == 403
    assert snapshot(w) == before


def test_role_revoked_resource_excluded_with_healthy_replacement(
    matrix_workspace: AuthWorkspace,
) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    record = create_candidate(w, f)
    replacement = activate_replacement_resource(w, f)
    before_revoke = snapshot(w)
    revoke_policy(w, f, "resource")
    before = snapshot(w)
    assert before == before_revoke
    path = PREFIX + "/" + record["id"]
    for params in ({}, {"q": f.body["email"]}):
        page = w.client.get(PREFIX, headers=headers(f.recruiter), params=params)
        assert page.status_code == 200, page.json().get("code")
        assert page.json()["items"] == []
    metadata = w.client.get(PREFIX + "/metadata", headers=headers(f.recruiter))
    assert metadata.status_code == 200, metadata.json().get("code")
    resources = [p for p in metadata.json()["policies"] if p["kind"] == "resource"]
    assert [p["id"] for p in resources] == [replacement]
    assert f.body["resource_policy_id"] not in {p["id"] for p in metadata.json()["policies"]}
    for suffix in ("", "/history", "/duplicates"):
        denied = w.client.get(path + suffix, headers=headers(f.recruiter))
        assert denied.status_code == 403
        assert f.body["email"] not in denied.text
    edited = w.client.post(
        path,
        headers=headers(f.recruiter),
        json={**f.body, "expected_revision": 1, "correction_reason": "SYNTHETIC revoked pin"},
    )
    assert edited.status_code == 403
    with w.connect() as db:
        assert db.execute(
            "SELECT resource_policy_id::text FROM cv.privacy_scope WHERE id=%s",
            (record["scope_id"],),
        ).fetchone() == (f.body["resource_policy_id"],)
        assert db.execute(
            "SELECT id::text FROM cv.policy_version v WHERE tenant_id=%s AND kind='resource' "
            "AND cv.policy_live(v.tenant_id,v.id,'resource') ORDER BY id",
            (f.admin["identity"]["tenant_id"],),
        ).fetchall() == [(replacement,)]
    assert snapshot(w) == before
    report(
        "HEALTHY_REPLACEMENT_RESOURCE_REVOKED_CANDIDATE_EXCLUDED",
        candidate_id=record["id"],
        original_resource_policy_id=f.body["resource_policy_id"],
        replacement_resource_policy_id=replacement,
        stored_pins_unchanged=True,
    )


def test_role_archive_restore_withdrawal_preserves_provenance(
    matrix_workspace: AuthWorkspace,
) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    record = create_candidate(w, f)
    path = PREFIX + "/" + record["id"]
    consent_expiry, epoch, scope = (
        record["consent_expires_at"],
        record["privacy_epoch"],
        record["scope_id"],
    )
    for revision, op in enumerate(("archive", "restore", "withdraw"), start=1):
        key = str(uuid4())
        body = {"expected_revision": revision, "reason": "SYNTHETIC " + op}
        result = w.client.post(path + "/" + op, headers=headers(f.recruiter, key), json=body)
        assert result.status_code == 200, result.json().get("code")
        changed = result.json()["candidate"]
        assert changed["revision"] == revision + 1
        assert (changed["consent_expires_at"], changed["privacy_epoch"], changed["scope_id"]) == (
            consent_expiry,
            epoch,
            scope,
        )
        before_replay = snapshot(w)
        replay = w.client.post(path + "/" + op, headers=headers(f.recruiter, key), json=body)
        assert replay.status_code == 200 and replay.json()["replayed"] is True
        assert snapshot(w) == before_replay
    shell = w.client.get(path, headers=headers(f.recruiter))
    assert shell.status_code == 200 and shell.json()["consent_status"] == "withdrawn"
    assert all(shell.json()[k] is None for k in ("display_name", "email", "phone", "source_kind"))
    before_denial = snapshot(w)
    assert len(before_denial["contact_revision"]) == 1
    events = sorted(before_denial["candidate_change_v2"], key=lambda row: row["revision"])
    assert [row["action"] for row in events] == ["create", "archive", "restore", "withdraw"]
    assert [row["revision"] for row in events] == [1, 2, 3, 4]
    assert all(row["actor_id"] == f.recruiter["identity"]["user_id"] for row in events)
    for suffix in ("/history", "/duplicates"):
        assert w.client.get(path + suffix, headers=headers(f.recruiter)).status_code == 403
    for op in ("edit", "restore"):
        body = (
            {**f.body, "expected_revision": 4, "correction_reason": "SYNTHETIC denied"}
            if op == "edit"
            else {"expected_revision": 4, "reason": "SYNTHETIC denied"}
        )
        response = w.client.post(
            path if op == "edit" else path + "/restore", headers=headers(f.recruiter), json=body
        )
        assert response.status_code == 403
    assert snapshot(w) == before_denial


def test_role_expired_consent_redacts_all_surfaces(matrix_workspace: AuthWorkspace) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    expires = deadline(w)
    record = create_candidate(w, f, consent_expires_at=expires.isoformat())
    with w.connect() as db:
        wait_until(db, expires)
    before = snapshot(w)
    path = PREFIX + "/" + record["id"]
    detail = w.client.get(path, headers=headers(f.recruiter))
    assert detail.status_code == 200, detail.json().get("code")
    shell = detail.json()
    assert shell["consent_status"] == "expired" and shell["score"] is None
    assert all(
        shell[k] is None
        for k in ("display_name", "email", "phone", "source_kind", "source_description")
    )
    assert not shell["eligibility"]["can_edit"] and not shell["eligibility"]["can_restore"]
    page = w.client.get(PREFIX, headers=headers(f.recruiter))
    assert page.status_code == 200 and page.json()["items"] == [shell]
    # The whole email finds the masked row, so that its consent can be renewed; a part does not.
    for term, found in ((f.body["email"], [shell]), (f.body["email"][:-1], [])):
        search = w.client.get(PREFIX, headers=headers(f.recruiter), params={"q": term})
        assert search.status_code == 200 and search.json()["items"] == found
    for suffix in ("/history", "/duplicates"):
        assert w.client.get(path + suffix, headers=headers(f.recruiter)).status_code == 403
    restore = w.client.post(
        path + "/restore",
        headers=headers(f.recruiter),
        json={"expected_revision": 1, "reason": "SYNTHETIC expired restore denied"},
    )
    assert restore.status_code == 403
    assert snapshot(w) == before


def test_role_erasure_purges_only_authorized_scope_derivations(
    matrix_workspace: AuthWorkspace,
) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    original = create_candidate(w, f)
    other = create_candidate(w, f, email="other@example.invalid", phone=None)
    edited = w.client.post(
        PREFIX + "/" + original["id"],
        headers=headers(f.recruiter),
        json={**f.body, "expected_revision": 1, "correction_reason": "SYNTHETIC new scope"},
    )
    assert edited.status_code == 200, edited.json().get("code")
    current = edited.json()["candidate"]
    before = snapshot(w)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with w.connect("cv_runtime") as db:
            bind(db, w, f.recruiter)
            db.execute("SELECT cv.erase_scope(%s,%s)", (original["scope_id"], uuid4()))
    assert snapshot(w) == before
    request = uuid4()
    with w.connect("cv_runtime") as db:
        bind(db, w, f.admin)
        assert db.execute(
            "SELECT cv.erase_scope(%s,%s)", (original["scope_id"], request)
        ).fetchone() == (request,)
        finish(db)
    with w.connect() as db:
        for table in (
            "privacy_scope",
            "contact_revision",
            "candidate_assertion",
            "candidate_normalization",
            "candidate_change_v2",
            "command_result_v2",
            "candidate_legacy_lineage_v2",
        ):
            column = "id" if table == "privacy_scope" else "scope_id"
            assert db.execute(
                sql.SQL("SELECT count(*) FROM cv.{} WHERE {}=%s").format(
                    sql.Identifier(table), sql.Identifier(column)
                ),
                (original["scope_id"],),
            ).fetchone() == (0,)
        assert db.execute(
            "SELECT current_scope_id::text,revision FROM cv.candidate_profile_v2 "
            "WHERE candidate_id=%s",
            (original["id"],),
        ).fetchone() == (current["scope_id"], 2)
        assert db.execute(
            "SELECT status FROM cv.erasure_request WHERE id=%s", (request,)
        ).fetchone() == ("database_purged",)
    after = snapshot(w)
    for table in ("contact_revision", "candidate_assertion", "candidate_normalization"):
        expected = [r for r in before[table] if r["scope_id"] != original["scope_id"]]
        assert after[table] == expected
    assert w.client.get(PREFIX + "/" + other["id"], headers=headers(f.recruiter)).json() == other
    assert (
        w.client.get(PREFIX + "/" + current["id"], headers=headers(f.recruiter)).json() == current
    )
    report(
        "DATABASE_ONLY_SCOPED_ERASURE",
        erased_scope=original["scope_id"],
        kept_scope=current["scope_id"],
    )


@pytest.mark.parametrize("clock", ["session", "consent", "policy"])
@pytest.mark.parametrize("operation", ["read", "write"])
def test_role_final_commit_rechecks_clock_after_early_checks(
    matrix_workspace: AuthWorkspace, clock: str, operation: str
) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    expires = deadline(w)
    body = dict(f.body)
    if clock == "session":
        with w.connect() as db:
            db.execute(
                "UPDATE cv.staff_session SET expires_at=%s WHERE id=%s",
                (expires, f.recruiter["identity"]["session_id"]),
            )
    elif clock == "consent":
        body["consent_expires_at"] = expires.isoformat()
    else:
        activation = policy_body("source", {"candidate_source_kinds": ["staff_entry"]})
        activation["expires_at"] = expires.isoformat()
        response = w.client.post("/staff/v1/policies", headers=headers(f.admin), json=activation)
        assert response.status_code == 200, response.json().get("code")
        body["source_policy_id"] = response.json()["policy_id"]
        # New consent cannot outlive its newly supplied source policy.
        body["consent_expires_at"] = expires.isoformat()
    api = service(w)
    target = None
    if operation == "read":
        target = api.command(
            "create", f.recruiter["token"], uuid4(), CandidateCreate.model_validate(body)
        ).candidate.id
    before = snapshot(w)
    with pytest.raises(CandidateError) as caught:
        with api.transaction(f.recruiter["token"]) as tx:
            if operation == "read":
                result = tx.execute("SELECT cv.candidate_get_v2(%s)", (target,)).fetchone()
                assert result is not None and result[0]["email"] == body["email"]
            else:
                result = tx.execute(
                    "SELECT cv.candidate_write_v2('create',NULL,NULL,%s,%s,%s)",
                    (uuid4(), Jsonb(body), Jsonb(api.constraints.model_dump())),
                ).fetchone()
                assert result is not None and result[0]["candidate"]["email"] == body["email"]
            tx.validate_constraints()
            tx.execute("SELECT cv.auth_validate_transaction()")
            wait_until(tx, expires)
    # Session expiry ends the session (401); consent or policy expiry is a refusal (403).
    assert caught.value.status == (401 if clock == "session" else 403)
    after = snapshot(w)
    assert after == before
    report(
        "FINAL_COMMIT_CLOCK_ROLLBACK",
        clock=clock,
        operation=operation,
        before_sha256=digest(before),
        after_sha256=digest(after),
    )


def test_role_policy_activation_expiry_rolls_back_receipt(matrix_workspace: AuthWorkspace) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    expires = deadline(w)
    body = policy_body("source", {"candidate_source_kinds": ["staff_entry"]})
    body["expires_at"] = expires.isoformat()
    before = snapshot(w, ("policy_version", "auth_command", "auth_audit"))
    with pytest.raises(PersistenceError, match="ACCESS_DENIED"):
        with authentication(w).staff(f.admin["token"]) as tx:
            row = tx.execute(
                "SELECT cv.auth_policy_write_v2('policy-activate',%s,%s,%s)",
                (uuid4(), digest(body), Jsonb(body)),
            ).fetchone()
            assert row is not None and row[0]["kind"] == "source"
            tx.validate_constraints()
            tx.execute("SELECT cv.auth_validate_transaction()")
            wait_until(tx, expires)
    assert snapshot(w, tuple(before)) == before


def test_role_public_intake_is_capability_scoped_and_never_merges(
    matrix_workspace: AuthWorkspace,
) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    person = create_candidate(w, f)
    publication = public_fixture(w, f)
    with w.connect("cv_public") as db:
        cursor = db.execute("SELECT * FROM cv.public_job(%s)", (publication.publication,))
        assert [d.name for d in cursor.description or []] == [
            "publication",
            "snapshot",
            "agency_name",
            "company_name",
            "title",
            "location",
            "work_arrangement",
            "employment_type",
            "jd",
            "instructions",
            "expires_at",
            "consent_version",
        ]
        rows = cursor.fetchall()
        assert len(rows) == 1 and str(rows[0][0]) == str(publication.publication)
        assert f.body["email"] not in str(rows)
    for statement, params in (
        ("SELECT count(*) FROM cv.contact_revision", ()),
        ("SELECT cv.candidate_get_v2(%s)", (person["id"],)),
        ("SELECT cv.staff_require_v2('candidate.read')", ()),
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with w.connect("cv_public") as db:
                db.execute(statement, params)
    key = uuid4()
    adapter = public_database(w)

    def submit(_: int) -> UUID:
        with adapter.public_transaction() as tx:
            return accept(tx, publication, key)

    with ThreadPoolExecutor(max_workers=2) as pool:
        receipts = list(pool.map(submit, [0, 1]))
    assert receipts[0] == receipts[1]
    other_grant = replace(publication, grant=uuid4(), proof=str(uuid4()))
    install_public_grant(w, other_grant)
    with adapter.public_transaction() as tx:
        second = accept(tx, other_grant, uuid4())
    assert second != receipts[0]
    with w.connect() as db:
        assert db.execute(
            "SELECT s.candidate_id,s.purpose_id,i.state FROM cv.intake i JOIN cv.privacy_scope s "
            "ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id) WHERE i.publication_id=%s",
            (publication.publication,),
        ).fetchall() == [(None, None, "pending"), (None, None, "pending")]
        assert db.execute("SELECT count(*) FROM cv.candidate").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM cv.application").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.evaluation").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.purpose_grant").fetchone() == (0,)
    report(
        "PUBLIC_CAPABILITY_NO_MERGE",
        receipt_count=2,
        existing_person=person["id"],
        application_count=0,
    )


@pytest.mark.parametrize("invalid", ["snapshot", "consent", "withdrawn", "policy"])
def test_role_public_mismatched_or_closed_authority_is_denied(
    matrix_workspace: AuthWorkspace, invalid: str
) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    publication = public_fixture(w, f)
    changes: dict[str, Any] = {}
    if invalid == "snapshot":
        changes["snapshot"] = uuid4()
    elif invalid == "consent":
        changes["explicit"] = False
    elif invalid == "withdrawn":
        with w.connect() as db:
            db.execute(
                "UPDATE cv.publication SET state='withdrawn',revision=revision+1 WHERE id=%s",
                (publication.publication,),
            )
    else:
        revoke_policy(w, f, "source")
    before = snapshot(w)
    with pytest.raises(PersistenceError, match="ACCESS_DENIED"):
        with public_database(w).public_transaction() as tx:
            accept(tx, publication, uuid4(), **changes)
    assert snapshot(w) == before
    with w.connect() as db:
        assert db.execute(
            "SELECT scope_id FROM cv.public_upload_grant WHERE id=%s", (publication.grant,)
        ).fetchone() == (None,)
    if invalid in {"withdrawn", "policy"}:
        with w.connect("cv_public") as db:
            assert (
                db.execute("SELECT * FROM cv.public_job(%s)", (publication.publication,)).fetchall()
                == []
            )


def test_role_public_final_expiry_rolls_back_intake(matrix_workspace: AuthWorkspace) -> None:
    w = matrix_workspace
    f = bootstrap_business(w)
    publication = public_fixture(w, f)
    expires = deadline(w)
    with w.connect() as db:
        db.execute(
            "UPDATE cv.publication SET expires_at=%s WHERE id=%s",
            (expires, publication.publication),
        )
    before = snapshot(w)
    with pytest.raises(PersistenceError, match="ACCESS_DENIED"):
        with public_database(w).public_transaction() as tx:
            accept(tx, publication, uuid4())
            tx.validate_constraints()
            tx.execute("SELECT cv.validate_transaction()")
            wait_until(tx, expires)
    after = snapshot(w)
    assert after == before
    with w.connect() as db:
        assert db.execute(
            "SELECT scope_id FROM cv.public_upload_grant WHERE id=%s", (publication.grant,)
        ).fetchone() == (None,)
    report("PUBLIC_FINAL_CLOCK_ROLLBACK", before_sha256=digest(before), after_sha256=digest(after))


@pytest.fixture(params=["local", "server"])
def legacy_intake_review_workspace(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    request: pytest.FixtureRequest,
    tmp_path: Path,
) -> Iterator[AuthWorkspace]:
    """Exercise the historical 0040 intake command before its runtime revocation."""
    with make_workspace(
        pytestconfig, monkeypatch, str(request.param), tmp_path, migration_revision=HEAD
    ) as workspace:
        select_head(monkeypatch)
        yield workspace


def test_role_public_review_requires_finalized_file_and_explicit_link(
    legacy_intake_review_workspace: AuthWorkspace,
) -> None:
    w = legacy_intake_review_workspace
    f = bootstrap_business(w)
    person = create_candidate(w, f)
    publication = public_fixture(w, f)
    with public_database(w).public_transaction() as tx:
        receipt = accept(tx, publication, uuid4())
    with w.connect() as db:
        row = db.execute(
            "SELECT scope_id,id FROM cv.intake WHERE receipt=%s", (receipt,)
        ).fetchone()
        assert row is not None
    scope, intake = row
    args = (scope, intake, 1, "link", person["id"], "SYNTHETIC explicit human link", uuid4())
    before = snapshot(w)
    with pytest.raises(psycopg.errors.CheckViolation, match="FILE_NOT_FINALIZED"):
        with w.connect("cv_runtime") as db:
            bind(db, w, f.recruiter)
            db.execute("SELECT cv.review_intake(%s,%s,%s,%s,%s,%s,%s)", args)
    assert snapshot(w) == before
    with w.connect() as db:
        # Explicit DB-only fixture condition; no physical file success is claimed.
        db.execute(
            "UPDATE cv.file_intent SET state='finalized',revision=revision+1 WHERE scope_id=%s",
            (scope,),
        )
    with w.connect("cv_runtime") as db:
        bind(db, w, f.recruiter)
        first = db.execute("SELECT cv.review_intake(%s,%s,%s,%s,%s,%s,%s)", args).fetchone()
        assert first is not None
        finish(db)
    before_replay = snapshot(w)
    with w.connect("cv_runtime") as db:
        bind(db, w, f.recruiter)
        assert db.execute("SELECT cv.review_intake(%s,%s,%s,%s,%s,%s,%s)", args).fetchone() == first
        finish(db)
    assert snapshot(w) == before_replay
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.candidate").fetchone() == (1,)
        assert db.execute(
            "SELECT candidate_id,stage FROM cv.application WHERE scope_id=%s", (scope,)
        ).fetchone() == (UUID(person["id"]), "received")
        assert db.execute(
            "SELECT state,revision FROM cv.intake WHERE id=%s", (intake,)
        ).fetchone() == ("linked", 2)
        assert db.execute(
            "SELECT candidate_id,purpose_id FROM cv.privacy_scope WHERE id=%s", (scope,)
        ).fetchone() == (UUID(person["id"]), None)
