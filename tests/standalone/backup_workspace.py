"""What the backup, restore and recover-secrets tests share: an administrator driving a new
installation over HTTP, documents put straight into the store, and superuser reads."""

from __future__ import annotations

import hashlib
import json
import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from cv_api.standalone import cluster
from cv_api.standalone import secrets as sealed
from cv_api.standalone.layout import Layout
from standalone_fixture import Installation, call
from test_supervised_run import Supervised

KINDS_OF_POLICY = ("source", "consent", "retention", "erasure", "resource")
ACCOUNT = "quantri"

# A finalized résumé of a candidate's current scope, as the upload path leaves it.
INTENT = (
    "INSERT INTO cv.file_intent(tenant_id,scope_id,id,object_key,purpose,state,byte_count,"
    "content_digest,expires_at,revision,storage_instance_id,storage_candidate_id,storage_epoch,"
    "storage_candidate_revision,storage_actor_id,storage_operation_key,storage_document_id,"
    "storage_scan_required,storage_integrity_verified_at,storage_removed_at,"
    "storage_invalidated_at) "
    "SELECT s.tenant_id,s.id,%(intent)s,%(key)s,'resume','finalized',%(size)s,%(digest)s,"
    "now()+interval '1 day',1,a.instance_id,s.candidate_id,s.privacy_epoch,1,"
    "(SELECT user_id FROM cv.membership WHERE role='admin' LIMIT 1),%(operation)s,"
    "%(document)s,false,now(),NULL,%(invalidated)s "
    "FROM cv.privacy_scope s JOIN cv.candidate_profile_v2 p "
    "ON (p.tenant_id,p.current_scope_id)=(s.tenant_id,s.id) "
    "CROSS JOIN cv.auth_installation a WHERE p.candidate_id=%(candidate)s"
)
CLEANED = (
    "INSERT INTO cv.storage_cleanup(tenant_id,scope_id,intent_id,cleaned_at,cleaned_by) "
    "SELECT tenant_id,scope_id,id,now(),storage_actor_id FROM cv.file_intent WHERE id=%s"
)

# Owners, access lists, row security and definer rights of everything the schema holds: a
# restored database must match the one it was taken from. Access lists are compared as sets.
FINGERPRINT = """
WITH acl(owner_oid, items, kind, name, extra) AS (
 SELECT c.relowner,c.relacl,'class',n.nspname||'.'||c.relname,
  c.relkind::text||c.relrowsecurity::text||c.relforcerowsecurity::text
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('cv','cv_ext','public') AND c.relkind IN ('r','v','S','m','p','f')
 UNION ALL
 SELECT p.proowner,p.proacl,'function',p.oid::regprocedure::text,p.prosecdef::text
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('cv','cv_ext')
 UNION ALL
 SELECT nspowner,nspacl,'schema',nspname,'' FROM pg_namespace
 WHERE nspname IN ('cv','cv_ext','public')
 UNION ALL
 SELECT extowner,NULL,'extension',extname,extversion||extnamespace::regnamespace::text
 FROM pg_extension
 UNION ALL
 SELECT datdba,datacl,'database','',datcollate FROM pg_database
 WHERE datname=current_database()
)
SELECT kind,name,pg_get_userbyid(owner_oid),extra,
 coalesce((SELECT string_agg(a::text,',' ORDER BY a::text) FROM unnest(items) a),'')
FROM acl
UNION ALL
SELECT 'policy',schemaname||'.'||tablename||'.'||policyname,'',array_to_string(roles,','),
 coalesce(qual,'')||coalesce(with_check,'') FROM pg_policies
UNION ALL
SELECT 'trigger',tgrelid::regclass::text||'.'||tgname,'',tgenabled::text,''
FROM pg_trigger WHERE NOT tgisinternal
ORDER BY 1,2
"""


def layout_of(installation: Installation) -> Layout:
    return Layout.of(installation.payload, installation.data, installation.postgres_bin)


def port_of(installation: Installation) -> int:
    state = json.loads((installation.data / "state.json").read_text(encoding="utf-8"))
    return int(state["postgres"])


def superuser(installation: Installation, database: str = cluster.DATABASE) -> Any:
    owner = sealed.owner(installation.data / "secrets")
    return cluster.connect(port_of(installation), cluster.SUPERUSER, owner.cluster_admin, database)


def fingerprint(installation: Installation) -> list[tuple[object, ...]]:
    with superuser(installation) as db:
        return list(db.execute(FINGERPRINT).fetchall())


def objects_folder(installation: Installation) -> Path:
    [objects] = list((installation.data / "documents").glob("standalone-*/objects"))
    return objects


def stored_keys(installation: Installation) -> set[str]:
    namespace = objects_folder(installation).parent
    return {path.name for path in [*namespace.glob("objects/*"), *namespace.glob("staging/*")]}


def passwords(installation: Installation) -> list[str]:
    owner = sealed.owner(installation.data / "secrets")
    return [owner.cluster_admin, owner.migrator, sealed.runtime(installation.data / "secrets")]


class Admin:
    """The first administrator of a new installation, over HTTP, as the desktop app drives
    it. Every candidate is synthetic."""

    def __init__(self, origin: str, run: Supervised) -> None:
        self.origin = origin
        run.send("PROOF")
        startup = run.expect("proof")["startup"]
        status, instance = call(origin, "/auth/v1/instance")
        assert status == 200, instance
        self.instance = UUID(instance["instance_id"])
        self.account = {
            "instance_id": instance["instance_id"],
            "login_name": ACCOUNT,
            "password": secrets.token_urlsafe(24),
        }
        status, created = call(
            origin,
            "/auth/v1/bootstrap",
            {**self.account, "agency_name": "Cơ quan sao lưu thử (dữ liệu tổng hợp)"},
            X_Bootstrap_Authority=startup,
        )
        assert status == 200, created
        self.token = self.login(origin)
        policies = self.post("/staff/v1/policies/defaults", {})
        self.pins = {f"{kind}_policy_id": policies[kind] for kind in KINDS_OF_POLICY}

    def login(self, origin: str) -> str:
        self.origin = origin
        status, session = call(origin, "/auth/v1/login", self.account)
        assert status == 200, session
        return str(session["token"])

    def post(self, path: str, body: dict[str, Any]) -> Any:
        status, value = call(
            self.origin,
            path,
            body,
            Authorization="Bearer " + self.token,
            Idempotency_Key=str(uuid4()),
        )
        assert status in {200, 201}, (path, status, value)
        return value

    def candidate(self, name: str, email: str) -> UUID:
        created = self.post(
            "/staff/v1/candidates",
            {
                "display_name": name,
                "email": email,
                "phone": None,
                "source_kind": "staff_entry",
                "source_description": "Nhập tay (dữ liệu tổng hợp)",
                **self.pins,
                "consent_confirmed": True,
                "synthetic": True,
                "consent_expires_at": (datetime.now(UTC) + timedelta(minutes=30)).isoformat(),
            },
        )
        return UUID(str(created["candidate"]["id"]))

    def erase(self, candidate: UUID, expected_revision: int = 1) -> None:
        self.post(
            f"/staff/v1/candidates/{candidate}/erasure",
            {"expected_revision": expected_revision},
        )

    def withdraw(self, candidate: UUID) -> None:
        self.post(
            f"/staff/v1/candidates/{candidate}/withdraw",
            {"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )


def add_document(
    installation: Installation,
    candidate: UUID,
    content: bytes,
    *,
    invalidated: bool = False,
    cleaned: bool = False,
    on_disk: bool = True,
) -> UUID:
    """A résumé of the candidate's current scope; its file in the store when `on_disk`."""
    key, intent = uuid4(), uuid4()
    with superuser(installation) as db:
        db.execute(
            INTENT,
            {
                "intent": intent,
                "key": key,
                "size": len(content),
                "digest": hashlib.sha256(content).hexdigest(),
                "operation": uuid4(),
                "document": uuid4(),
                "invalidated": datetime.now(UTC) if invalidated else None,
                "candidate": candidate,
            },
        )
        if cleaned:
            db.execute(CLEANED, (intent,))
    if on_disk:
        (objects_folder(installation) / key.hex).write_bytes(content)
    return key


def stop(run: Supervised) -> None:
    try:
        run.send("STOP")
        while (event := run.next()) is not None and event["event"] != "stopped":
            pass
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
