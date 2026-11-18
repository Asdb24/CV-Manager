"""Additional synthetic 0040 matrix helpers; existing fixtures remain immutable."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

import httpx2
import psycopg
from conftest import AuthWorkspace
from cv_api.authentication import Authentication, policy_command_payload
from cv_api.candidates import Candidates
from cv_foundation.auth_contracts import PolicyActivate, PolicyDefinition, PolicyRecord
from cv_foundation.candidate_contracts import candidate_constraints
from cv_foundation.database import Database, configured_database
from psycopg import sql
from psycopg.types.json import Jsonb
from pydantic import SecretStr
from role_business_fixture import (
    BusinessFixture,
    LegacyFixture,
    definitions,
    headers,
    policy_body,
)

BUSINESS_TABLES = (
    "candidate",
    "candidate_profile_v2",
    "candidate_legacy_lineage_v2",
    "candidate_change_v2",
    "command_result_v2",
    "privacy_scope",
    "contact_revision",
    "candidate_assertion",
    "candidate_normalization",
    "candidate_change",
    "candidate_command",
    "audit_event",
    "file_intent",
    "document_version",
    "intake",
    "intake_review",
    "application",
    "stage_event",
)


def snapshot(w: AuthWorkspace, tables: tuple[str, ...] = BUSINESS_TABLES) -> dict[str, Any]:
    """Exact logical rows; identifiers are source-owned, never request SQL."""
    result: dict[str, Any] = {}
    with w.connect() as db:
        for table in tables:
            row = db.execute(
                sql.SQL(
                    "SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),"
                    "'[]'::jsonb) FROM {} r"
                ).format(sql.Identifier("cv", table))
            ).fetchone()
            assert row is not None
            result[table] = row[0]
    return result


def report(kind: str, **observations: Any) -> None:
    """Only explicit counts, identifiers and hashes reach retained stdout."""
    print("ROLE0040_MATRIX=" + json.dumps({"kind": kind, **observations}, sort_keys=True))


def digest(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def service(w: AuthWorkspace) -> Candidates:
    return Candidates(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )


def authentication(w: AuthWorkspace) -> Authentication:
    return Authentication(configured_database(w.settings), w.settings)


def bind(db: psycopg.Connection[Any], w: AuthWorkspace, session: dict[str, Any]) -> None:
    db.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, session["token"]))


def finish(db: psycopg.Connection[Any]) -> None:
    db.execute("SET CONSTRAINTS ALL IMMEDIATE")
    db.execute("SELECT cv.auth_validate_transaction()")


def deadline(w: AuthWorkspace, seconds: int = 3) -> datetime:
    # Test-owned deadline, sourced from the real DB clock. No product default.
    with w.connect() as db:
        row = db.execute("SELECT clock_timestamp()+make_interval(secs=>%s)", (seconds,)).fetchone()
    assert row is not None and isinstance(row[0], datetime)
    return row[0]


def wait_until(db: Any, instant: datetime) -> None:
    db.execute("SELECT pg_sleep_until(%s)", (instant,))
    assert db.execute("SELECT clock_timestamp()>=%s", (instant,)).fetchone() == (True,)


def legacy_command(
    w: AuthWorkspace,
    seed: LegacyFixture,
    operation: str,
    *,
    changes: dict[str, Any] | None = None,
) -> LegacyFixture:
    if operation == "edit":
        body = {
            **{k: v for k, v in seed.body.items() if k != "purpose_id"},
            "display_name": "SYNTHETIC corrected legacy",
            "source_kind": "candidate_provided",
            "correction_reason": "SYNTHETIC preserved attributed correction",
            **(changes or {}),
        }
    else:
        assert operation in {"archive", "restore", "withdraw"}
        body = {"reason": "SYNTHETIC legacy " + operation}
    with w.connect("cv_runtime") as db:
        bind(db, w, seed.session)
        row = db.execute(
            "SELECT cv.candidate_write_v1(%s,%s,%s,%s,%s,%s,%s)",
            (
                operation,
                seed.candidate["id"],
                seed.candidate["revision"],
                seed.body["purpose_id"],
                uuid4(),
                Jsonb(body),
                Jsonb(candidate_constraints(w.settings.resources).model_dump()),
            ),
        ).fetchone()
        assert row is not None
        finish(db)
    return LegacyFixture(seed.session, seed.body, dict(row[0]["candidate"]), seed.key)


def second_legacy_receipt(w: AuthWorkspace, seed: LegacyFixture) -> dict[str, Any]:
    """Real frozen SQL writes same actor/key in another purpose for another person."""

    def activate(kind: str, extra: dict[str, Any]) -> str:
        body = policy_body(kind, extra, legacy=True)
        with w.connect("cv_runtime") as db:
            bind(db, w, seed.session)
            row = db.execute(
                "SELECT cv.auth_policy_write('policy-activate',%s,%s,%s)",
                (uuid4(), digest(body), Jsonb(body)),
            ).fetchone()
            assert row is not None
            finish(db)
        return str(row[0]["policy_id"])

    purpose = activate("purpose", {"candidate_enabled": True})
    grant = {
        "user_id": seed.session["identity"]["user_id"],
        "purpose_id": purpose,
        "active": True,
        "expected_revision": 0,
    }
    with w.connect("cv_runtime") as db:
        bind(db, w, seed.session)
        db.execute(
            "SELECT cv.auth_policy_write('purpose-grant',%s,%s,%s)",
            (uuid4(), digest(grant), Jsonb(grant)),
        )
        finish(db)
    pins = {
        kind + "_policy_id": activate(kind, {**extra, "candidate_purpose_ids": [purpose]})
        for kind, extra in definitions(w).items()
    }
    body = {**{k: v for k, v in seed.body.items() if k != "purpose_id"}, **pins}
    with w.connect("cv_runtime") as db:
        bind(db, w, seed.session)
        row = db.execute(
            "SELECT cv.candidate_write_v1('create',NULL,NULL,%s,%s,%s,%s)",
            (
                purpose,
                seed.key,
                Jsonb(body),
                Jsonb(candidate_constraints(w.settings.resources).model_dump()),
            ),
        ).fetchone()
        assert row is not None
        finish(db)
    return dict(row[0]["candidate"])


def employee(
    w: AuthWorkspace, admin: dict[str, Any], role: str = "recruiter"
) -> tuple[dict[str, Any], dict[str, Any]]:
    login = "synthetic-matrix-" + uuid4().hex
    response = w.client.post(
        "/staff/v1/users",
        headers=headers(admin),
        json={"login_name": login, "password": w.password, "role": role},
    )
    assert response.status_code == 200, response.json().get("code")
    return dict(response.json()), w.login(login)


def revoke_policy(w: AuthWorkspace, f: BusinessFixture, kind: str) -> None:
    response = w.client.post(
        "/staff/v1/policies/" + str(f.body[kind + "_policy_id"]) + "/revoke",
        headers=headers(f.admin),
        json={"reason": "SYNTHETIC matrix policy revocation"},
    )
    assert response.status_code == 200, response.json().get("code")


def assert_resource_unavailable(response: httpx2.Response, f: BusinessFixture) -> None:
    """Exact fail-closed contract and actual safe payload, never any-error acceptance."""
    body = response.json()
    report(
        "SOLE_RESOURCE_REVOKED_RESPONSE",
        endpoint=response.request.url.path,
        status=response.status_code,
        safe_code=body.get("code"),
    )
    assert response.status_code == 503
    assert body == {
        "code": "CANDIDATE_CONFIGURATION_INVALID",
        "message": "Cấu hình giới hạn ứng viên chưa phù hợp. Liên hệ quản trị viên.",
        "field": None,
        "action": None,
        "errors": [],
    }
    for name in ("display_name", "email", "phone", "source_description"):
        private = f.body[name]
        if private:
            assert private not in response.text


def activate_replacement_resource(w: AuthWorkspace, f: BusinessFixture) -> str:
    body = policy_body("resource", definitions(w)["resource"])
    response = w.client.post("/staff/v1/policies", headers=headers(f.admin), json=body)
    assert response.status_code == 200, response.json().get("code")
    record = response.json()
    actual_definition = record["definition"]
    assert isinstance(actual_definition, dict)
    allowed = set(PolicyDefinition.model_fields)
    provided = body["definition"]
    # Only policy fields enter retained stdout; unknown values never get logged.
    safe_actual = {k: v for k, v in actual_definition.items() if k in allowed}
    report(
        "ACTUAL_REPLACEMENT_RESOURCE_API_DEFINITION_DIFF",
        status=response.status_code,
        request_definition=provided,
        actual_response_definition=safe_actual,
        added_fields={k: safe_actual[k] for k in sorted(safe_actual.keys() - provided.keys())},
        removed_fields={k: provided[k] for k in sorted(provided.keys() - safe_actual.keys())},
        changed_fields={
            k: {"request": provided[k], "response": safe_actual[k]}
            for k in sorted(provided.keys() & safe_actual.keys())
            if provided[k] != safe_actual[k]
        },
        unknown_response_field_names=sorted(actual_definition.keys() - allowed),
    )
    assert set(actual_definition) <= allowed
    typed_request = PolicyActivate.model_validate(body)
    canonical = typed_request.definition.model_dump(mode="json")
    expected_persisted = policy_command_payload(typed_request)["definition"]
    with w.connect() as db:
        row = db.execute(
            "SELECT tenant_id::text,id::text,kind,version,owner_user_id::text,owner_role,"
            "synthetic_only,expires_at,definition FROM cv.policy_version "
            "WHERE (tenant_id,id)=(%s,%s)",
            (f.admin["identity"]["tenant_id"], record["policy_id"]),
        ).fetchone()
        installation = db.execute(
            "SELECT instance_id::text,tenant_id::text,realm,realm_key "
            "FROM cv.auth_installation WHERE singleton"
        ).fetchone()
        revoked = db.execute(
            "SELECT EXISTS(SELECT 1 FROM cv.policy_revocation WHERE (tenant_id,policy_id)=(%s,%s))",
            (f.admin["identity"]["tenant_id"], record["policy_id"]),
        ).fetchone()
    assert row is not None and installation is not None
    assert isinstance(row[8], dict)
    safe_persisted = {k: v for k, v in row[8].items() if k in allowed}
    report(
        "ACTUAL_REPLACEMENT_RESOURCE_PERSISTED_DEFINITION",
        policy_id=record["policy_id"],
        actual_persisted_definition=safe_persisted,
        persisted_definition_sha256=digest(row[8]),
        response_definition_sha256=digest(actual_definition),
        persisted_identity_sha256=digest(row[:8]),
        expected_canonical_definition=canonical,
        expected_persisted_definition=expected_persisted,
        tenant_matches_current_account=row[0] == f.admin["identity"]["tenant_id"],
        owner_matches_current_admin=row[4] == f.admin["identity"]["user_id"],
        installation_matches_workspace=installation
        == (
            w.instance_id,
            f.admin["identity"]["tenant_id"],
            w.settings.realm,
            w.settings.realm_key,
        ),
        revoked=revoked[0] if revoked else None,
        unknown_persisted_field_names=sorted(row[8].keys() - allowed),
    )
    typed_record = PolicyRecord.model_validate(record)
    assert actual_definition == canonical == typed_record.definition.model_dump(mode="json")
    assert row[8] == expected_persisted
    assert PolicyDefinition.model_validate(row[8]).model_dump(mode="json") == canonical
    for name, value in provided.items():
        assert actual_definition[name] == row[8][name] == value
    assert row[:5] == (
        f.admin["identity"]["tenant_id"],
        str(typed_record.policy_id),
        "resource",
        body["version"],
        f.admin["identity"]["user_id"],
    )
    assert (
        row[5]
        == typed_record.owner_role
        == ("workspace-admin" if w.settings.realm == "local" else "agency-admin")
    )
    assert row[6] is True and row[7] == typed_record.expires_at == typed_request.expires_at
    assert installation == (
        w.instance_id,
        f.admin["identity"]["tenant_id"],
        w.settings.realm,
        w.settings.realm_key,
    )
    assert record["kind"] == "resource" and record["revoked"] is False and revoked == (False,)
    assert record["policy_id"] != f.body["resource_policy_id"]
    return str(record["policy_id"])


@dataclass(repr=False)
class PublicFixture:
    tenant: UUID
    publication: UUID
    snapshot: UUID
    consent: UUID
    position: UUID
    grant: UUID
    proof: str
    expires_at: datetime


def public_fixture(w: AuthWorkspace, f: BusinessFixture) -> PublicFixture:
    """Operator-installed approved synthetic snapshot + validated-grant preconditions.

    Does not claim publication authoring, physical PDF validation or file success.
    Parent fixtures use explicit columns compatible with the current schema.
    """
    company = w.client.post(
        "/staff/v1/companies", headers=headers(f.recruiter), json={"name": "SYNTHETIC public"}
    )
    assert company.status_code == 201, company.json().get("code")
    company_id = company.json()["company"]["id"]
    tenant = UUID(f.admin["identity"]["tenant_id"])
    actor = f.admin["identity"]["user_id"]
    position, jd, snap, publication = (uuid4() for _ in range(4))
    with w.connect() as db:
        expires = db.execute(
            "SELECT min(expires_at) FROM cv.policy_version WHERE tenant_id=%s AND id=ANY(%s)",
            (tenant, [UUID(f.body[k + "_policy_id"]) for k in definitions(w)]),
        ).fetchone()
        assert expires is not None and isinstance(expires[0], datetime)
        db.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
            "VALUES(%s,%s,%s,'SYNTHETIC public role',1)",
            (tenant, position, company_id),
        )
        db.execute(
            "INSERT INTO cv.jd_version(tenant_id,id,position_id,version,content,"
            "content_digest,author_id) VALUES(%s,%s,%s,1,'SYNTHETIC public JD',%s,%s)",
            (tenant, jd, position, digest("SYNTHETIC public JD"), actor),
        )
        db.execute(
            "INSERT INTO cv.publication_snapshot(tenant_id,id,position_id,jd_id,version,"
            "agency_display,role_title,approved_jd,application_instructions,approved_by,"
            "approved_at) VALUES(%s,%s,%s,%s,1,'SYNTHETIC agency','SYNTHETIC role',"
            "'SYNTHETIC approved JD','SYNTHETIC instructions',%s,clock_timestamp())",
            (tenant, snap, position, jd, actor),
        )
        db.execute(
            "INSERT INTO cv.publication VALUES(%s,%s,%s,%s,'published',%s,1,NULL,%s,%s,%s,%s,%s)",
            (
                tenant,
                publication,
                position,
                snap,
                expires[0],
                *[f.body[k + "_policy_id"] for k in definitions(w)],
            ),
        )
    result = PublicFixture(
        tenant,
        publication,
        snap,
        UUID(f.body["consent_policy_id"]),
        position,
        uuid4(),
        str(uuid4()),
        expires[0],
    )
    install_public_grant(w, result)
    return result


def install_public_grant(w: AuthWorkspace, f: PublicFixture) -> None:
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.public_upload_grant VALUES(%s,%s,%s,%s,%s,%s,%s,100,"
            "clock_timestamp(),%s,true,NULL)",
            (
                f.tenant,
                f.grant,
                f.publication,
                f.snapshot,
                hashlib.sha256(f.proof.encode()).hexdigest(),
                uuid4(),
                digest("SYNTHETIC validated PDF precondition"),
                f.expires_at,
            ),
        )


def accept(db: Any, f: PublicFixture, key: UUID, **changes: Any) -> UUID:
    values = {
        "proof": f.proof,
        "publication": f.publication,
        "snapshot": f.snapshot,
        "consent": f.consent,
        "name": "SYNTHETIC public applicant",
        "email": "synthetic-role@example.invalid",
        "phone": None,
        "explicit": True,
        **changes,
    }
    row = db.execute(
        "SELECT cv.accept_intake(%s,%s,%s,%s,%s,%s,%s,%s,%s)",
        (*values.values(), key),
    ).fetchone()
    assert row is not None and isinstance(row[0], UUID)
    return row[0]


def public_database(w: AuthWorkspace) -> Database:
    base = configured_database(w.settings)
    assert base is not None
    return Database(
        base.settings.model_copy(
            update={"user": "cv_public", "password": SecretStr(w.credentials["cv_public"])}
        )
    )


def foreign_profile(w: AuthWorkspace, f: BusinessFixture) -> dict[str, str]:
    """Explicit operator fixture for a second agency; never binds foreign authority."""
    tenant, actor, person, scope, contact = (uuid4() for _ in range(5))
    pins = {kind: uuid4() for kind in definitions(w)}
    with w.connect() as db:
        credential = db.execute(
            "SELECT credential_hash FROM cv.staff_user WHERE (tenant_id,id)=(%s,%s)",
            (f.admin["identity"]["tenant_id"], f.admin["identity"]["user_id"]),
        ).fetchone()
        assert credential is not None
        db.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,'SYNTHETIC foreign agency')",
            (tenant, "synthetic-foreign-" + uuid4().hex),
        )
        db.execute(
            "INSERT INTO cv.staff_user(tenant_id,id,login_name,credential_hash,active) "
            "VALUES(%s,%s,'synthetic-foreign',%s,true)",
            (tenant, actor, credential[0]),
        )
        db.execute("INSERT INTO cv.membership VALUES(%s,%s,'admin',true,1)", (tenant, actor))
        for kind, policy in pins.items():
            db.execute(
                "INSERT INTO cv.policy_version SELECT %s,%s,kind,version,%s,owner_role,"
                "synthetic_only,activated_at,expires_at,definition FROM cv.policy_version "
                "WHERE (tenant_id,id)=(%s,%s)",
                (
                    tenant,
                    policy,
                    actor,
                    f.admin["identity"]["tenant_id"],
                    f.body[kind + "_policy_id"],
                ),
            )
        db.execute("INSERT INTO cv.candidate VALUES(%s,%s,1,NULL)", (tenant, person))
        db.execute(
            "INSERT INTO cv.privacy_scope(tenant_id,id,candidate_id,purpose_id,privacy_epoch,"
            "source_policy_id,consent_policy_id,retention_policy_id,erasure_policy_id,resource_policy_id,"
            "consent_at,consent_expires_at,revoked_at,synthetic) "
            "VALUES(%s,%s,%s,NULL,%s,%s,%s,%s,%s,%s,clock_timestamp(),%s,NULL,true)",
            (tenant, scope, person, uuid4(), *pins.values(), f.body["consent_expires_at"]),
        )
        db.execute(
            "INSERT INTO cv.contact_revision VALUES(%s,%s,%s,1,'SYNTHETIC foreign person',"
            "'foreign@example.invalid',NULL,%s)",
            (tenant, scope, contact, actor),
        )
        db.execute(
            "INSERT INTO cv.candidate_assertion VALUES(%s,%s,%s,'staff_entry',"
            "'SYNTHETIC foreign assertion',%s,clock_timestamp())",
            (tenant, scope, contact, actor),
        )
        db.execute(
            "INSERT INTO cv.candidate_normalization VALUES(%s,%s,%s,'synthetic foreign person',"
            "'foreign@example.invalid',NULL,'candidate-contact-v1')",
            (tenant, scope, contact),
        )
        db.execute(
            "INSERT INTO cv.candidate_profile_v2 VALUES(%s,%s,%s,1,NULL)", (tenant, person, scope)
        )
    return {"tenant": str(tenant), "person": str(person), **{k: str(v) for k, v in pins.items()}}
